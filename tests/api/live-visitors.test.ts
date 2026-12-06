/**
 * 2026-12-06 — global live-visitor counter (server/lib/live-visitors.ts).
 * Uses an in-test fake Redis and fake Postgres that are SHARED between
 * module loads, which is how separate server instances / restarts see the
 * same store in production.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── Shared fake Redis (sorted sets) ─────────────────────────────────────────
const zsets = new Map<string, Map<string, number>>();
const fakeRedis = {
  status: "ready",
  down: false,
  z(key: string) { if (!zsets.has(key)) zsets.set(key, new Map()); return zsets.get(key)!; },
  multi() {
    const ops: Array<() => unknown> = [];
    const self: any = {
      zremrangebyscore: (k: string, min: number, max: number) => { ops.push(() => { let n = 0; for (const [m, s] of fakeRedis.z(k)) if (s >= min && s <= max) { fakeRedis.z(k).delete(m); n++; } return n; }); return self; },
      zscore: (k: string, m: string) => { ops.push(() => fakeRedis.z(k).get(m) ?? null); return self; },
      zcard: (k: string) => { ops.push(() => fakeRedis.z(k).size); return self; },
      zadd: (k: string, s: number, m: string) => { ops.push(() => { fakeRedis.z(k).set(m, s); return 1; }); return self; },
      pexpire: () => { ops.push(() => 1); return self; },
      exec: async () => { if (fakeRedis.down) throw new Error("ECONNRESET"); return ops.map((f) => [null, f()]); },
    };
    return self;
  },
  async zrem(k: string, m: string) { if (fakeRedis.down) throw new Error("down"); return fakeRedis.z(k).delete(m) ? 1 : 0; },
};
vi.mock("../../server/lib/redis", () => ({
  redisConnection: fakeRedis,
  isRedisEnabled: () => true,
}));

// ── Shared fake Postgres (live_visitors table) ──────────────────────────────
const pgRows = new Map<string, { ip: string; last: number }>();
vi.mock("../../server/db", () => ({
  pool: {
    query: async (sql: string, params: any[]) => {
      if (/SELECT COUNT\(\*\)::int AS n FROM live_visitors\s+WHERE ip/.test(sql)) {
        const [ip, cutoff, vid] = params;
        return { rows: [{ n: [...pgRows].filter(([id, r]) => r.ip === ip && r.last > cutoff && id !== vid).length }] };
      }
      if (/SELECT COUNT\(\*\)::int AS n FROM live_visitors WHERE last_seen_ms/.test(sql)) {
        return { rows: [{ n: [...pgRows.values()].filter((r) => r.last > params[0]).length }] };
      }
      if (/INSERT INTO live_visitors/.test(sql)) { pgRows.set(params[0], { ip: params[1], last: params[2] }); return { rows: [] }; }
      if (/DELETE FROM live_visitors WHERE visitor_id/.test(sql)) { pgRows.delete(params[0]); return { rows: [] }; }
      if (/DELETE FROM live_visitors WHERE last_seen_ms/.test(sql)) { for (const [k, r] of pgRows) if (r.last <= params[0]) pgRows.delete(k); return { rows: [] }; }
      if (/SELECT 1 FROM live_visitors/.test(sql)) { const r = pgRows.get(params[0]); return { rows: r && r.last > params[1] ? [1] : [] }; }
      return { rows: [] };
    },
  },
}));

async function freshInstance() {
  vi.resetModules();
  return await import("../../server/lib/live-visitors");
}

beforeEach(() => {
  zsets.clear(); pgRows.clear(); fakeRedis.down = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T12:00:00Z"));
});
afterEach(() => { vi.useRealTimers(); });

describe("global live visitor counter", () => {
  it("counts several tabs of the same browser as one visitor", async () => {
    const lv = await freshInstance();
    await lv.touchVisitor("browser-aaaa-1111", "1.1.1.1");
    await lv.touchVisitor("browser-aaaa-1111", "1.1.1.1");
    await lv.touchVisitor("browser-bbbb-2222", "2.2.2.2");
    lv.__resetLiveVisitorCache();
    expect(await lv.getLiveVisitorCount()).toBe(2);
  }, 120_000);

  it("two server instances report the same number", async () => {
    const a = await freshInstance();
    await a.touchVisitor("visitor-on-a-0001", "1.1.1.1");
    const b = await freshInstance();
    await b.touchVisitor("visitor-on-b-0002", "2.2.2.2");
    a.__resetLiveVisitorCache(); b.__resetLiveVisitorCache();
    expect(await a.getLiveVisitorCount()).toBe(2);
    expect(await b.getLiveVisitorCount()).toBe(2);
  }, 120_000);

  it("survives a restart (count comes from shared storage)", async () => {
    const before = await freshInstance();
    await before.touchVisitor("persist-visitor-01", "3.3.3.3");
    const after = await freshInstance(); // simulated deploy / restart
    expect(await after.getLiveVisitorCount()).toBe(1);
  }, 120_000);

  it("drops a visitor after the TTL without a heartbeat", async () => {
    const lv = await freshInstance();
    await lv.touchVisitor("leaving-visitor-01", "4.4.4.4");
    vi.setSystemTime(Date.now() + lv.PRESENCE_TTL_MS + 1000);
    lv.__resetLiveVisitorCache();
    expect(await lv.getLiveVisitorCount()).toBe(0);
  }, 120_000);

  it("a heartbeat keeps a visitor counted past the TTL", async () => {
    const lv = await freshInstance();
    await lv.touchVisitor("staying-visitor-01", "5.5.5.5");
    vi.setSystemTime(Date.now() + lv.HEARTBEAT_MS);
    await lv.touchVisitor("staying-visitor-01", "5.5.5.5");
    vi.setSystemTime(Date.now() + lv.HEARTBEAT_MS * 2);
    lv.__resetLiveVisitorCache();
    expect(await lv.getLiveVisitorCount()).toBe(1);
  }, 120_000);

  it("falls back to Postgres when Redis is down (no in-memory counter)", async () => {
    const lv = await freshInstance();
    fakeRedis.down = true;
    await lv.touchVisitor("pg-fallback-0001", "6.6.6.6");
    lv.__resetLiveVisitorCache();
    expect(pgRows.has("pg-fallback-0001")).toBe(true);
    expect(await lv.getLiveVisitorCount()).toBe(1);
  }, 120_000);

  it("rejects invalid visitor ids and caps new ids per IP", async () => {
    const lv = await freshInstance();
    expect(await lv.touchVisitor("bad id!", "7.7.7.7")).toBe(false);
    for (let i = 0; i < lv.MAX_VISITORS_PER_IP; i++) {
      expect(await lv.touchVisitor(`cap-visitor-${String(i).padStart(4, "0")}`, "8.8.8.8")).toBe(true);
    }
    expect(await lv.touchVisitor("cap-visitor-over-limit", "8.8.8.8")).toBe(false);
    // an already-counted visitor can still heartbeat
    expect(await lv.touchVisitor("cap-visitor-0000", "8.8.8.8")).toBe(true);
  }, 120_000);
});
