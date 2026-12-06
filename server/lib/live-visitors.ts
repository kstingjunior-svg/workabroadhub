/**
 * Live visitors — ONE global "people browsing now" count for the whole site.
 *
 * 2026-12-06 rewrite. The old counter lived in each server process's memory
 * (a Map of open WebSockets), so:
 *   • every deploy/restart reset it to 0 and it re-grew as clients reconnected;
 *   • during Render's zero-downtime deploys two instances run side by side and
 *     each counted only its own sockets → visitors saw different numbers;
 *   • some pages fell back to a different metric entirely (signed-in users in
 *     active_sessions, or the Firebase activeVisitors list) when the socket
 *     was down → different numbers on different pages.
 *
 * Now presence lives in SHARED storage with a TTL:
 *   Primary  — Redis sorted set  live:visitors  (member = visitorId,
 *              score = last heartbeat in ms). Count = members with
 *              score > now − TTL. Expired members are trimmed on every read
 *              and by a 10 s sweeper, so nothing piles up.
 *   Fallback — Postgres table live_visitors (same shape) when Redis is
 *              unreachable. There is NO in-memory counter.
 *
 * Every instance reads the same store, so every page, tab, route and
 * instance shows the same number, and it survives restarts and deploys.
 *
 * Identity: one visitorId per browser (localStorage UUID, validated here), so
 * several tabs of the same browser count once. A visitor disappears at most
 * PRESENCE_TTL_MS after its last heartbeat (tab closed, phone locked, crash).
 */
import { redisConnection, isRedisEnabled } from "./redis";
import { pool } from "../db";

export const PRESENCE_TTL_MS = 45_000;   // gone ≤ 45 s after the last heartbeat
export const HEARTBEAT_MS = 15_000;      // clients refresh every 15 s (3 chances per TTL)
// Abuse guard: max distinct visitorIds per IP inside one TTL window. Kept
// generous because Kenyan mobile carriers put many real users behind one
// shared (CGNAT) IP address.
export const MAX_VISITORS_PER_IP = 60;

const ZKEY = "live:visitors";
const VID_RE = /^[A-Za-z0-9_-]{8,100}$/;

export function isValidVisitorId(v: unknown): v is string {
  return typeof v === "string" && VID_RE.test(v);
}

function redisReady(): boolean {
  return isRedisEnabled() && (redisConnection as any)?.status === "ready";
}

let lastStoreWarn = 0;
function warnStore(where: string, err: unknown) {
  if (Date.now() - lastStoreWarn < 60_000) return;
  lastStoreWarn = Date.now();
  console.warn(`[live-visitors] ${where} failed: ${(err as any)?.message ?? err}`);
}

// ── Redis store ──────────────────────────────────────────────────────────────
async function redisTouch(vid: string, ip: string, now: number): Promise<boolean> {
  const r: any = redisConnection;
  const ipKey = `live:ip:${ip}`;
  const cutoff = now - PRESENCE_TTL_MS;
  const res = await r.multi()
    .zremrangebyscore(ipKey, 0, cutoff)
    .zscore(ipKey, vid)
    .zcard(ipKey)
    .exec();
  const known = res?.[1]?.[1] != null;
  const perIp = Number(res?.[2]?.[1] ?? 0);
  if (!known && perIp >= MAX_VISITORS_PER_IP) return false;
  await r.multi()
    .zadd(ipKey, now, vid)
    .pexpire(ipKey, PRESENCE_TTL_MS * 2)
    .zadd(ZKEY, now, vid)
    .exec();
  return true;
}

async function redisCount(now: number): Promise<number> {
  const r: any = redisConnection;
  const res = await r.multi()
    .zremrangebyscore(ZKEY, 0, now - PRESENCE_TTL_MS)
    .zcard(ZKEY)
    .exec();
  return Number(res?.[1]?.[1] ?? 0);
}

async function redisRemove(vid: string): Promise<void> {
  await (redisConnection as any).zrem(ZKEY, vid);
}

// ── Postgres fallback store ──────────────────────────────────────────────────
async function pgTouch(vid: string, ip: string, now: number): Promise<boolean> {
  const cutoff = now - PRESENCE_TTL_MS;
  const { rows } = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM live_visitors
      WHERE ip = $1 AND last_seen_ms > $2 AND visitor_id <> $3`,
    [ip, cutoff, vid],
  );
  if (Number(rows[0]?.n ?? 0) >= MAX_VISITORS_PER_IP) {
    const { rows: mine } = await pool.query(`SELECT 1 FROM live_visitors WHERE visitor_id = $1 AND last_seen_ms > $2`, [vid, cutoff]);
    if (!mine.length) return false;
  }
  await pool.query(
    `INSERT INTO live_visitors (visitor_id, ip, last_seen_ms) VALUES ($1, $2, $3)
     ON CONFLICT (visitor_id) DO UPDATE SET ip = EXCLUDED.ip, last_seen_ms = EXCLUDED.last_seen_ms`,
    [vid, ip, now],
  );
  return true;
}

async function pgCount(now: number): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM live_visitors WHERE last_seen_ms > $1`,
    [now - PRESENCE_TTL_MS],
  );
  return Number(rows[0]?.n ?? 0);
}

async function pgSweep(now: number): Promise<void> {
  await pool.query(`DELETE FROM live_visitors WHERE last_seen_ms <= $1`, [now - PRESENCE_TTL_MS]);
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Record a heartbeat for this browser. Returns false only when the per-IP
 * abuse cap rejected a NEW visitorId. Never throws.
 */
export async function touchVisitor(visitorId: string, ip: string): Promise<boolean> {
  if (!isValidVisitorId(visitorId)) return false;
  const now = Date.now();
  const safeIp = String(ip || "unknown").slice(0, 64);
  if (redisReady()) {
    try { return await redisTouch(visitorId, safeIp, now); }
    catch (e) { warnStore("redis touch", e); }
  }
  try { return await pgTouch(visitorId, safeIp, now); }
  catch (e) { warnStore("postgres touch", e); return false; }
}

/** Explicit leave (e.g. the last tab sent a pagehide beacon). Never throws. */
export async function removeVisitor(visitorId: string): Promise<void> {
  if (!isValidVisitorId(visitorId)) return;
  if (redisReady()) {
    try { await redisRemove(visitorId); return; } catch (e) { warnStore("redis remove", e); }
  }
  try { await pool.query(`DELETE FROM live_visitors WHERE visitor_id = $1`, [visitorId]); }
  catch (e) { warnStore("postgres remove", e); }
}

// Short read cache (per process) so a burst of page loads doesn't issue one
// Redis round-trip each. 1 s staleness is invisible to people.
let cached: { at: number; total: number } | null = null;

/** The ONE global live-visitor count. Never throws; on total store failure
 *  returns the last value read from shared storage (or 0 before any read). */
export async function getLiveVisitorCount(): Promise<number> {
  const now = Date.now();
  if (cached && now - cached.at < 1000) return cached.total;
  let total: number | null = null;
  if (redisReady()) {
    try { total = await redisCount(now); } catch (e) { warnStore("redis count", e); }
  }
  if (total === null) {
    try { total = await pgCount(now); } catch (e) { warnStore("postgres count", e); }
  }
  if (total === null) return cached?.total ?? 0;
  cached = { at: now, total };
  return total;
}

/** Which shared store is answering right now — for diagnostics/tests. */
export function liveVisitorStore(): "redis" | "postgres" {
  return redisReady() ? "redis" : "postgres";
}

/** Periodic cleanup of expired entries in the fallback table. Redis is
 *  trimmed on every read, so it needs nothing extra. */
let sweeper: NodeJS.Timeout | null = null;
export function startLiveVisitorSweeper(): void {
  if (sweeper) return;
  sweeper = setInterval(() => {
    pgSweep(Date.now()).catch(() => { /* table may not exist yet in dev */ });
  }, 30_000);
  (sweeper as any).unref?.();
}

/** Test hook: drop the 1 s read cache. */
export function __resetLiveVisitorCache(): void { cached = null; }
