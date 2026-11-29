// 2026-11-29 Job Destinations redesign — honest numbers, all 18 destinations kept.
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "../..");
const comp = fs.readFileSync(path.join(ROOT, "client/src/components/dashboard-job-destinations.tsx"), "utf8");

const query = vi.fn(async (sql: string) => {
  if (/FROM countries c/.test(sql)) return { rows: [
    { code: "uk", portals: 8, last_checked: new Date("2026-06-13") },
    { code: "luxembourg", portals: 4, last_checked: new Date("2026-11-29") },
    { code: "lithuania", portals: 0, last_checked: null },
  ] };
  return { rows: [{ n: 0 }] };
});
vi.mock("../../server/db", () => ({ pool: { query: (sql: string) => query(sql) } }));
import { loadDestinationStats } from "../../server/routes/destination-stats";

describe("job destinations", () => {
  it("keeps all 18 destinations with their existing /country/ slugs and Job Scout link", () => {
    const slugs = [...comp.matchAll(/\{ slug: "([a-z-]+)", iso:/g)].map((m) => m[1]);
    expect(slugs.sort()).toEqual(["australia","bahrain","canada","europe","ireland","kuwait","luxembourg","malta","netherlands","new-zealand","oman","poland","qatar","saudi-arabia","turkey","uae","uk","usa"]);
    expect(comp).toContain('href={`/country/${d.slug}`}');
    expect(comp).toContain('href="/scout-jobs"');
  });

  it("never invents job counts — shows real portal counts only", () => {
    expect(comp).not.toMatch(/Verified Jobs|\d{3,},?\d*\+|10,000|500K/);
    expect(comp).toContain("Verified job portals");
  });

  it("aggregates real active portals and real last-checked dates in one query", async () => {
    const s = await loadDestinationStats(true);
    expect(s.countries.uk).toEqual({ portals: 8, lastChecked: new Date("2026-06-13").toISOString() });
    expect(s.totals).toEqual({ destinations: 2, portals: 12 });
    expect(s.scoutActive).toBe(0);
    const sql = String(query.mock.calls[0][0]);
    expect(sql).toMatch(/FILTER \(WHERE j\.is_active\)/);
    expect(String(query.mock.calls[1][0])).toMatch(/status = 'active' AND \(expires_at IS NULL OR expires_at > NOW\(\)\)/);
  });
});
