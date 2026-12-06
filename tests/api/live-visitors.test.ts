/**
 * 2026-12-06 — visitor analytics write side (server/lib/live-visitors.ts).
 *
 * Fake Redis + fake Postgres are SHARED across module loads, which is how
 * separate server instances / restarts see the same store in production.
 * These are logic simulations of N visitors through the real code paths —
 * NOT a network load test against the live site.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── Shared fake Redis ────────────────────────────────────────────────────────
const zsets = new Map<string, Map<string, number>>();
const sets = new Map<string, Set<string>>();
const kv = new Map<string, number>();
const fakeRedis: any = {
  status: "ready",
  down: false,
  z(key: string) { if (!zsets.has(key)) zsets.set(key, new Map()); return zsets.get(key)!; },
  s(key: string) { if (!sets.has(key)) sets.set(key, new Set()); return sets.get(key)!; },
  multi() {
    const ops: Array<() => unknown> = [];
    const self: any = {
      zremrangebyscore: (k: string, min: number, max: number) => { ops.push(() => { let n = 0; for (const [m, sc] of fakeRedis.z(k)) if (sc >= min && sc <= max) { fakeRedis.z(k).delete(m); n++; } return n; }); return self; },
      zscore: (k: string, m: string) => { ops.push(() => fakeRedis.z(k).get(m) ?? null); return self; },
      zcard: (k: string) => { ops.push(() => fakeRedis.z(k).size); return self; },
      zadd: (k: string, sc: number, m: string) => { ops.push(() => { fakeRedis.z(k).set(m, sc); return 1; }); return self; },
      zrem: (k: string, m: string) => { ops.push(() => (fakeRedis.z(k).delete(m) ? 1 : 0)); return self; },
      sadd: (k: string, m: string) => { ops.push(() => { const st = fakeRedis.s(k); const had = st.has(m); st.add(m); return had ? 0 : 1; }); return self; },
      expire: () => { ops.push(() => 1); return self; },
      pexpire: () => { ops.push(() => 1); return self; },
      exec: async () => { if (fakeRedis.down) throw new Error("ECONNRESET"); return ops.map((f) => [null, f()]); },
    };
    return self;
  },
  async incr(k: string) { const v = (kv.get(k) ?? 0) + 1; kv.set(k, v); return v; },
  async expire() { return 1; },
};
vi.mock("../../server/lib/redis", () => ({ redisConnection: fakeRedis, isRedisEnabled: () => true }));

// ── Shared fake Postgres ─────────────────────────────────────────────────────
const live = new Map<string, { ip: string; last: number; user: string | null; section: string }>();
const daily = new Map<string, { day: string; vid: string; user: string | null; section: string }>();
vi.mock("../../server/db", () => ({
  pool: {
    query: async (sql: string, p: any[] = []) => {
      if (/bool_or\(visitor_id = \$3\)/.test(sql)) {
        const [ip, cutoff, vid] = p;
        const rows = [...live].filter(([, r]) => r.ip === ip && r.last > cutoff);
        return { rows: [{ n: rows.filter(([id]) => id !== vid).length, mine: rows.some(([id]) => id === vid) }] };
      }
      if (/INSERT INTO live_visitors/.test(sql)) { live.set(p[0], { ip: p[1], last: p[2], user: p[3], section: p[4] }); return { rows: [] }; }
      if (/FROM live_visitors WHERE last_seen_ms > \$1/.test(sql)) {
        const act = [...live.values()].filter((r) => r.last > p[0]);
        const c = (s: string) => act.filter((r) => r.section === s).length;
        return { rows: [{ total: act.length, authenticated: act.filter((r) => r.user).length, jobs: c("jobs"), cv: c("cv"), visa: c("visa"), agencies: c("agencies"), other: c("other") }] };
      }
      if (/INSERT INTO visitor_daily/.test(sql)) {
        const key = `${p[0]}|${p[1]}`;
        const ex = daily.get(key);
        if (!ex) daily.set(key, { day: p[0], vid: p[1], user: p[2], section: p[4] });
        else if (!ex.user && p[2]) ex.user = p[2];
        return { rows: [] };
      }
      if (/DELETE FROM live_visitors/.test(sql)) { return { rows: [] }; }
      return { rows: [] };
    },
  },
}));

async function instance() {
  vi.resetModules();
  const m = await import("../../server/lib/live-visitors");
  m.__resetLiveVisitorCache();
  return m;
}
const dailyFor = (day: string) => [...daily.values()].filter((r) => r.day === day);
const NAIROBI_NOON = new Date("2026-12-06T09:00:00Z"); // 12:00 EAT

beforeEach(() => {
  zsets.clear(); sets.clear(); kv.clear(); live.clear(); daily.clear(); fakeRedis.down = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NAIROBI_NOON);
});
afterEach(() => { vi.useRealTimers(); });

describe("live + daily unique visitors", () => {
  for (const N of [1, 2, 10, 50, 100, 500]) {
    it(`${N} distinct visitors → live = ${N}, today = ${N}`, async () => {
      const lv = await instance();
      const ids = Array.from({ length: N }, () => lv.issueVisitorId());
      // spread over many IPs (under the per-IP cap), 3 heartbeats each
      for (let round = 0; round < 3; round++) {
        for (let i = 0; i < N; i++) expect(await lv.touchVisitor(ids[i], `10.0.${i % 250}.${Math.floor(i / 250)}`, { path: "/" })).toBe(true);
      }
      lv.__resetLiveVisitorCache();
      const b = await lv.getLiveBreakdown();
      expect(b.total).toBe(N);
      expect(b.anonymous).toBe(N);
      expect(dailyFor("2026-12-06")).toHaveLength(N);
    }, 120_000);
  }

  it("tabs, refreshes and navigation by one browser count once (live and today)", async () => {
    const lv = await instance();
    const id = lv.issueVisitorId();
    for (const path of ["/", "/jobs", "/tools/ats-cv-checker", "/visa-guides", "/", "/nea-agencies"]) {
      await lv.touchVisitor(id, "1.1.1.1", { path });
    }
    lv.__resetLiveVisitorCache();
    const b = await lv.getLiveBreakdown();
    expect(b.total).toBe(1);
    expect(b.sections.agencies).toBe(1);           // current page wins
    expect(Object.values(b.sections).reduce((a, c) => a + c, 0)).toBe(1);
    expect(dailyFor("2026-12-06")).toHaveLength(1);
  }, 120_000);

  it("browser closed → gone after the TTL; returning the same day is still 1 unique", async () => {
    const lv = await instance();
    const id = lv.issueVisitorId();
    await lv.touchVisitor(id, "2.2.2.2");
    vi.setSystemTime(Date.now() + lv.PRESENCE_TTL_MS + 1000);
    lv.__resetLiveVisitorCache();
    expect((await lv.getLiveBreakdown()).total).toBe(0);
    vi.setSystemTime(Date.now() + 3 * 3600_000);   // comes back 3 h later
    await lv.touchVisitor(id, "2.2.2.2");
    lv.__resetLiveVisitorCache();
    expect((await lv.getLiveBreakdown()).total).toBe(1);
    expect(dailyFor("2026-12-06")).toHaveLength(1);
  }, 120_000);

  it("a short internet drop (< TTL) does not remove the visitor", async () => {
    const lv = await instance();
    const id = lv.issueVisitorId();
    await lv.touchVisitor(id, "3.3.3.3");
    vi.setSystemTime(Date.now() + 40_000);           // two missed heartbeats
    lv.__resetLiveVisitorCache();
    expect((await lv.getLiveBreakdown()).total).toBe(1);
    await lv.touchVisitor(id, "3.3.3.3");            // reconnect
    vi.setSystemTime(Date.now() + 40_000);
    lv.__resetLiveVisitorCache();
    expect((await lv.getLiveBreakdown()).total).toBe(1);
  }, 120_000);

  it("signed-in visitors are split from anonymous and linked to the account for the day", async () => {
    const lv = await instance();
    const a = lv.issueVisitorId(), b = lv.issueVisitorId();
    await lv.touchVisitor(a, "4.4.4.4");                        // anonymous first …
    await lv.touchVisitor(a, "4.4.4.4", { userId: "user-1" });  // … then signs in
    await lv.touchVisitor(b, "4.4.4.5");
    lv.__resetLiveVisitorCache();
    const br = await lv.getLiveBreakdown();
    expect(br).toMatchObject({ total: 2, authenticated: 1, anonymous: 1 });
    const rows = dailyFor("2026-12-06");
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.vid === a)?.user).toBe("user-1");
  }, 120_000);

  it("midnight (Africa/Nairobi) starts a new day without touching yesterday's rows", async () => {
    const lv = await instance();
    const id = lv.issueVisitorId(), other = lv.issueVisitorId();
    vi.setSystemTime(new Date("2026-12-06T20:59:50Z"));          // 23:59:50 EAT
    await lv.touchVisitor(id, "5.5.5.5");
    await lv.touchVisitor(other, "5.5.5.6");
    expect(lv.nairobiDate()).toBe("2026-12-06");
    vi.setSystemTime(new Date("2026-12-06T21:00:10Z"));          // 00:00:10 EAT next day
    expect(lv.nairobiDate()).toBe("2026-12-07");
    await lv.touchVisitor(id, "5.5.5.5");
    expect(dailyFor("2026-12-06")).toHaveLength(2);              // history intact
    expect(dailyFor("2026-12-07")).toHaveLength(1);              // only the returning visitor so far
  }, 120_000);

  it("survives restarts and is identical across instances", async () => {
    const a = await instance();
    await a.touchVisitor(a.issueVisitorId(), "6.6.6.6");
    const b = await instance();                                   // second instance / after restart
    await b.touchVisitor(b.issueVisitorId(), "6.6.6.7");
    a.__resetLiveVisitorCache(); b.__resetLiveVisitorCache();
    expect((await a.getLiveBreakdown()).total).toBe(2);
    expect((await b.getLiveBreakdown()).total).toBe(2);
  }, 120_000);

  it("rejects forged ids; accepts legacy UUIDs only until the cutoff", async () => {
    const lv = await instance();
    const good = lv.issueVisitorId();
    const forged = good.slice(0, -4) + "AAAA";
    expect(lv.isValidVisitorId(good)).toBe(true);
    expect(lv.isValidVisitorId(forged)).toBe(false);
    expect(lv.isValidVisitorId("v1.not-a-uuid.xxxxxxxxxxxxxxxxxxxxxx")).toBe(false);
    expect(await lv.touchVisitor(forged, "7.7.7.7")).toBe(false);
    const legacy = "3f2b8c1e-9d4a-4b6e-8f10-2a3b4c5d6e7f";
    expect(lv.isValidVisitorId(legacy, Date.parse("2026-12-20T00:00:00Z"))).toBe(true);
    expect(lv.isValidVisitorId(legacy, Date.parse("2027-01-07T00:00:00Z"))).toBe(false);
  }, 120_000);

  it("caps how many new ids one IP can add (counter inflation)", async () => {
    const lv = await instance();
    const ids = Array.from({ length: lv.MAX_VISITORS_PER_IP + 1 }, () => lv.issueVisitorId());
    for (let i = 0; i < lv.MAX_VISITORS_PER_IP; i++) expect(await lv.touchVisitor(ids[i], "8.8.8.8")).toBe(true);
    expect(await lv.touchVisitor(ids[lv.MAX_VISITORS_PER_IP], "8.8.8.8")).toBe(false);
    expect(await lv.touchVisitor(ids[0], "8.8.8.8")).toBe(true);   // existing visitor keeps heartbeating
    lv.__resetLiveVisitorCache();
    expect((await lv.getLiveBreakdown()).total).toBe(lv.MAX_VISITORS_PER_IP);
  }, 120_000);

  it("falls back to Postgres when Redis is down — still counted live and daily", async () => {
    const lv = await instance();
    fakeRedis.down = true;
    const id = lv.issueVisitorId();
    expect(await lv.touchVisitor(id, "9.9.9.9", { userId: "u-9", path: "/kazi-karibu" })).toBe(true);
    lv.__resetLiveVisitorCache();
    const b = await lv.getLiveBreakdown();
    expect(b).toMatchObject({ total: 1, authenticated: 1, store: "postgres" });
    expect(b.sections.jobs).toBe(1);
    expect(dailyFor("2026-12-06")).toHaveLength(1);
  }, 120_000);

  it("maps pages to sections", async () => {
    const lv = await instance();
    expect(lv.sectionForPath("/tools/ats-cv-checker")).toBe("cv");
    expect(lv.sectionForPath("/services/order/cv_fix_lite")).toBe("cv");
    expect(lv.sectionForPath("/visa/uk")).toBe("visa");
    expect(lv.sectionForPath("/kazi-karibu/browse")).toBe("jobs");
    expect(lv.sectionForPath("/country/canada")).toBe("jobs");
    expect(lv.sectionForPath("/nea-agencies")).toBe("agencies");
    expect(lv.sectionForPath("/pricing")).toBe("other");
  }, 120_000);
});
