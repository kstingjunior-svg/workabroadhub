/**
 * Live visitors + daily unique visitors — the single source of truth.
 *
 * Three metrics (see server/lib/visitor-analytics.ts for the read side):
 *   LIVE     — browsers with a heartbeat in the last PRESENCE_TTL_MS.
 *              Shared store: Redis sorted sets (Postgres `live_visitors` fallback).
 *   TODAY    — distinct browsers seen since 00:00 Africa/Nairobi.
 *              Stored in Postgres `visitor_daily` (PK day+visitor → exact, no dupes).
 *   REGISTERED — from the users table (platform-stats MEMBER_SQL), not tracked here.
 *
 * Identity: every browser gets a server-SIGNED visitor id
 * ("v1.<uuid>.<hmac>") from GET /api/public/visitor-id and keeps it in
 * localStorage, so tabs, refreshes, navigation and return visits are the same
 * visitor. Forged/random ids are rejected (HMAC). Legacy unsigned UUIDs from
 * already-open old tabs are accepted until LEGACY_ID_CUTOFF so the deploy
 * doesn't drop live visitors. A per-IP cap limits how many distinct ids one
 * address can register per TTL window.
 *
 * Signed-in visitors are recognised server-side from their session (never from
 * a client claim) and linked to their account id.
 */
import crypto from "node:crypto";
import { redisConnection, isRedisEnabled } from "./redis";
import { pool } from "../db";

export const PRESENCE_TTL_MS = 60_000;   // gone ≤ 60 s after the last heartbeat
export const HEARTBEAT_MS = 20_000;      // client heartbeat (3 chances per TTL)
export const MAX_VISITORS_PER_IP = 60;   // generous: Kenyan carriers share IPs (CGNAT)
export const MAX_ID_ISSUES_PER_IP_HOUR = 300;
export const TIMEZONE = "Africa/Nairobi";
const LEGACY_ID_CUTOFF = Date.parse("2027-01-06T00:00:00Z");

export const SECTIONS = ["jobs", "cv", "visa", "agencies", "other"] as const;
export type Section = typeof SECTIONS[number];

const ZKEY = "live:visitors";
const ZAUTH = "live:auth";
const zsec = (s: Section) => `live:sec:${s}`;

// ── Identity ─────────────────────────────────────────────────────────────────
const SIGNED_RE = /^v1\.([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{22})$/;
const LEGACY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function idSecret(): string {
  return process.env.VISITOR_ID_SECRET || process.env.SESSION_SECRET || "dev-visitor-secret";
}
function sign(uuid: string): string {
  return crypto.createHmac("sha256", idSecret()).update(`visitor:${uuid}`).digest("base64url").slice(0, 22);
}
/** Issue a new signed visitor id. */
export function issueVisitorId(): string {
  const uuid = crypto.randomUUID();
  return `v1.${uuid}.${sign(uuid)}`;
}
export function isValidVisitorId(v: unknown, now = Date.now()): v is string {
  if (typeof v !== "string") return false;
  const m = SIGNED_RE.exec(v);
  if (m) {
    const expected = sign(m[1]);
    return expected.length === m[2].length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(m[2]));
  }
  return now < LEGACY_ID_CUTOFF && LEGACY_UUID_RE.test(v);
}

/** Map a page path to a reporting section. */
export function sectionForPath(path: unknown): Section {
  const p = String(path ?? "").toLowerCase().split("?")[0];
  if (/^\/(tools\/(ats-cv-checker|write-from-scratch|cv-templates|linkedin-optimize)|upload-cv|cv|services\/order\/(cv|cover|sop|write)|my-documents)/.test(p)) return "cv";
  if (/^\/(visa|visa-guides|visit-visas|green-card|student-visas|tools\/visa-check|tools\/offer-check|tools\/ielts-verify)/.test(p)) return "visa";
  if (/^\/(nea-agencies|agencies|agency|agency-map|agencies-reported|scam|scam-lookup|scam-wall|report-fraud|report-scam|verify|tools\/job-scam-checker|tools\/bulk-agency-verify|compliance-index)/.test(p)) return "agencies";
  if (/^\/(jobs|job|kazi-karibu|local-jobs|country|dashboard\/job|job-destinations|autoapply|career-match|kenya-careers)/.test(p)) return "jobs";
  return "other";
}

/** Calendar date (YYYY-MM-DD) in Africa/Nairobi for a timestamp. */
export function nairobiDate(ms = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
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

export interface TouchOptions { userId?: string | null; path?: string | null }

// ── Redis presence ───────────────────────────────────────────────────────────
async function redisTouch(vid: string, ip: string, now: number, userId: string | null, section: Section): Promise<{ ok: boolean; newToday: boolean }> {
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
  if (!known && perIp >= MAX_VISITORS_PER_IP) return { ok: false, newToday: false };

  const dayKey = `live:day:${nairobiDate(now)}`;
  const m = r.multi()
    .zadd(ipKey, now, vid)
    .pexpire(ipKey, PRESENCE_TTL_MS * 2)
    .zadd(ZKEY, now, vid);
  if (userId) m.zadd(ZAUTH, now, vid); else m.zrem(ZAUTH, vid);
  for (const s of SECTIONS) { if (s === section) m.zadd(zsec(s), now, vid); else m.zrem(zsec(s), vid); }
  m.sadd(dayKey, vid).expire(dayKey, 3 * 86400);
  const out = await m.exec();
  const saddResult = Number(out?.[out.length - 2]?.[1] ?? 0);
  return { ok: true, newToday: saddResult === 1 };
}

async function redisCounts(now: number): Promise<LiveBreakdown> {
  const r: any = redisConnection;
  const cutoff = now - PRESENCE_TTL_MS;
  const m = r.multi();
  const keys = [ZKEY, ZAUTH, ...SECTIONS.map(zsec)];
  for (const k of keys) m.zremrangebyscore(k, 0, cutoff).zcard(k);
  const res = await m.exec();
  const card = (i: number) => Number(res?.[i * 2 + 1]?.[1] ?? 0);
  const total = card(0);
  const authenticated = Math.min(card(1), total);
  const sections = Object.fromEntries(SECTIONS.map((s, i) => [s, card(i + 2)])) as Record<Section, number>;
  return { total, authenticated, anonymous: total - authenticated, sections, store: "redis" };
}

// ── Postgres presence (fallback) ─────────────────────────────────────────────
async function pgTouch(vid: string, ip: string, now: number, userId: string | null, section: Section): Promise<{ ok: boolean; newToday: boolean }> {
  const cutoff = now - PRESENCE_TTL_MS;
  const { rows } = await pool.query<{ n: number; mine: boolean }>(
    `SELECT COUNT(*) FILTER (WHERE visitor_id <> $3)::int AS n,
            bool_or(visitor_id = $3) AS mine
       FROM live_visitors WHERE ip = $1 AND last_seen_ms > $2`,
    [ip, cutoff, vid],
  );
  if (!rows[0]?.mine && Number(rows[0]?.n ?? 0) >= MAX_VISITORS_PER_IP) return { ok: false, newToday: false };
  await pool.query(
    `INSERT INTO live_visitors (visitor_id, ip, last_seen_ms, user_id, section) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (visitor_id) DO UPDATE SET ip = EXCLUDED.ip, last_seen_ms = EXCLUDED.last_seen_ms,
       user_id = EXCLUDED.user_id, section = EXCLUDED.section`,
    [vid, ip, now, userId, section],
  );
  return { ok: true, newToday: true }; // daily insert is idempotent anyway
}

async function pgCounts(now: number): Promise<LiveBreakdown> {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE user_id IS NOT NULL)::int AS authenticated,
            COUNT(*) FILTER (WHERE section = 'jobs')::int AS jobs,
            COUNT(*) FILTER (WHERE section = 'cv')::int AS cv,
            COUNT(*) FILTER (WHERE section = 'visa')::int AS visa,
            COUNT(*) FILTER (WHERE section = 'agencies')::int AS agencies,
            COUNT(*) FILTER (WHERE section = 'other')::int AS other
       FROM live_visitors WHERE last_seen_ms > $1`,
    [now - PRESENCE_TTL_MS],
  );
  const r = rows[0] ?? {};
  const total = Number(r.total ?? 0), authenticated = Number(r.authenticated ?? 0);
  return {
    total, authenticated, anonymous: total - authenticated,
    sections: { jobs: Number(r.jobs ?? 0), cv: Number(r.cv ?? 0), visa: Number(r.visa ?? 0), agencies: Number(r.agencies ?? 0), other: Number(r.other ?? 0) },
    store: "postgres",
  };
}

// ── Daily unique visitors (Postgres, exact) ──────────────────────────────────
// Per-process memo of rows already written today, only to skip redundant
// INSERTs — correctness comes from the table's primary key, not this memo.
const writtenToday = new Set<string>();
let writtenDay = "";
async function recordDaily(vid: string, now: number, userId: string | null, section: Section, maybeNew: boolean): Promise<void> {
  const day = nairobiDate(now);
  if (day !== writtenDay) { writtenToday.clear(); writtenDay = day; }
  const memoKey = `${vid}|${userId ? 1 : 0}`;
  if (writtenToday.has(memoKey) && !maybeNew) return;
  await pool.query(
    `INSERT INTO visitor_daily (day, visitor_id, user_id, first_seen, first_section)
     VALUES ($1::date, $2, $3, to_timestamp($4 / 1000.0), $5)
     ON CONFLICT (day, visitor_id) DO UPDATE
       SET user_id = COALESCE(visitor_daily.user_id, EXCLUDED.user_id)
     WHERE visitor_daily.user_id IS NULL AND EXCLUDED.user_id IS NOT NULL`,
    [day, vid, userId, now, section],
  );
  writtenToday.add(memoKey);
  if (writtenToday.size > 200_000) writtenToday.clear();
}

// ── Public API ───────────────────────────────────────────────────────────────
export interface LiveBreakdown {
  total: number;
  authenticated: number;
  anonymous: number;
  sections: Record<Section, number>;
  store: "redis" | "postgres";
}

/**
 * Record a heartbeat. Returns false when the id is invalid or the per-IP cap
 * rejected a NEW id. Never throws.
 */
export async function touchVisitor(visitorId: string, ip: string, opts: TouchOptions = {}): Promise<boolean> {
  if (!isValidVisitorId(visitorId)) return false;
  const now = Date.now();
  const safeIp = String(ip || "unknown").slice(0, 64);
  const userId = opts.userId ? String(opts.userId).slice(0, 64) : null;
  const section = sectionForPath(opts.path);
  let result: { ok: boolean; newToday: boolean } | null = null;
  if (redisReady()) {
    try { result = await redisTouch(visitorId, safeIp, now, userId, section); }
    catch (e) { warnStore("redis touch", e); }
  }
  if (!result) {
    try { result = await pgTouch(visitorId, safeIp, now, userId, section); }
    catch (e) { warnStore("postgres touch", e); return false; }
  }
  if (!result.ok) return false;
  try { await recordDaily(visitorId, now, userId, section, result.newToday); }
  catch (e) { warnStore("daily record", e); }
  return true;
}

/** Explicit leave. Never throws. */
export async function removeVisitor(visitorId: string): Promise<void> {
  if (!isValidVisitorId(visitorId)) return;
  if (redisReady()) {
    try {
      const m = (redisConnection as any).multi().zrem(ZKEY, visitorId).zrem(ZAUTH, visitorId);
      for (const s of SECTIONS) m.zrem(zsec(s), visitorId);
      await m.exec();
      return;
    } catch (e) { warnStore("redis remove", e); }
  }
  try { await pool.query(`DELETE FROM live_visitors WHERE visitor_id = $1`, [visitorId]); }
  catch (e) { warnStore("postgres remove", e); }
}

// 1 s read cache per process — a burst of page loads shares one store read.
let cached: { at: number; data: LiveBreakdown } | null = null;

/** Live visitors with breakdown. Never throws; on total store failure returns
 *  the last value read from shared storage (flagged stale). */
export async function getLiveBreakdown(): Promise<LiveBreakdown & { stale?: boolean }> {
  const now = Date.now();
  if (cached && now - cached.at < 1000) return cached.data;
  let data: LiveBreakdown | null = null;
  if (redisReady()) {
    try { data = await redisCounts(now); } catch (e) { warnStore("redis count", e); }
  }
  if (!data) {
    try { data = await pgCounts(now); } catch (e) { warnStore("postgres count", e); }
  }
  if (!data) {
    if (cached) return { ...cached.data, stale: true };
    return { total: 0, authenticated: 0, anonymous: 0, sections: { jobs: 0, cv: 0, visa: 0, agencies: 0, other: 0 }, store: "postgres", stale: true };
  }
  cached = { at: now, data };
  return data;
}

/** The ONE global live-visitor count. */
export async function getLiveVisitorCount(): Promise<number> {
  return (await getLiveBreakdown()).total;
}

/** Issue-rate guard for /api/public/visitor-id (per IP per hour). */
export async function allowIdIssue(ip: string): Promise<boolean> {
  if (!redisReady()) return true;
  try {
    const key = `live:vidissue:${String(ip || "unknown").slice(0, 64)}`;
    const n = Number(await (redisConnection as any).incr(key));
    if (n === 1) await (redisConnection as any).expire(key, 3600);
    return n <= MAX_ID_ISSUES_PER_IP_HOUR;
  } catch { return true; }
}

// ── Background jobs: minute sampler + cleanup ────────────────────────────────
let jobsStarted = false;
export function startLiveVisitorJobs(): void {
  if (jobsStarted) return;
  jobsStarted = true;
  const sample = async () => {
    try {
      const b = await getLiveBreakdown();
      if ((b as any).stale) return;
      await pool.query(
        `INSERT INTO live_visitor_samples (sampled_at, live, authenticated, anonymous, jobs, cv, visa, agencies, other)
         VALUES (date_trunc('minute', now()), $1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (sampled_at) DO NOTHING`,
        [b.total, b.authenticated, b.anonymous, b.sections.jobs, b.sections.cv, b.sections.visa, b.sections.agencies, b.sections.other],
      );
    } catch (e) { warnStore("sample", e); }
  };
  const cleanup = async () => {
    try {
      await pool.query(`DELETE FROM live_visitors WHERE last_seen_ms <= $1`, [Date.now() - PRESENCE_TTL_MS]);
      await pool.query(`DELETE FROM live_visitor_samples WHERE sampled_at < now() - interval '400 days'`);
    } catch { /* table may not exist in dev */ }
  };
  const t1 = setInterval(sample, 60_000); (t1 as any).unref?.();
  const t2 = setInterval(cleanup, 60_000); (t2 as any).unref?.();
}
/** Back-compat name used by websocket.ts. */
export const startLiveVisitorSweeper = startLiveVisitorJobs;

/** Test hook: drop the 1 s read cache and the per-process daily memo. */
export function __resetLiveVisitorCache(): void { cached = null; writtenToday.clear(); writtenDay = ""; }
