// 2026-11-29: portal link checker classification + admin guard.
import { describe, it, expect, vi } from "vitest";
vi.mock("../../server/db", () => ({ pool: { query: vi.fn() } }));
import { classify, isBotStallHost } from "../../server/lib/portal-link-checker";
import fs from "fs";
import path from "path";

describe("portal link checker", () => {
  it("classifies responses honestly", () => {
    expect(classify(200)).toBe("ok");
    expect(classify(301)).toBe("ok");
    expect(classify(403)).toBe("blocked");   // site up, blocks bots
    expect(classify(999)).toBe("blocked");   // LinkedIn
    expect(classify(404)).toBe("broken");
    expect(classify(410)).toBe("broken");
    expect(classify(503)).toBe("error");
    expect(classify(null)).toBe("error");
  });
  it("only moves last_verified when the link answered, never deletes/deactivates", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../server/lib/portal-link-checker.ts"), "utf8");
    expect(src).toMatch(/last_verified = CASE WHEN \$5 THEN NOW\(\) ELSE last_verified END/);
    expect(src).not.toMatch(/DELETE FROM job_links|SET is_active = false/i);
  });
  it("admin endpoints are admin-only", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../server/routes/portal-health.ts"), "utf8");
    expect((src.match(/isAuthenticated, isAdmin/g) || []).length).toBe(2);
  });

  it("dead portals found on 2026-11-29 never return via the boot-time catalogue seed", () => {
    const cat = fs.readFileSync(path.resolve(__dirname, "../../server/lib/country-portals.ts"), "utf8");
    for (const dead of ["jobs.laimoon.com", "mt.indeed.com", "manpower.com.kw", "oteljobs.com.tr", "tr.neuvoo.com",
      "countryCodes=TR", "tiptopjob.com", "www.lmra.bh", "manpower.gov.om", "musaned.hrsd.gov.sa", "ec.europa.eu/eures"]) {
      expect(cat, dead).not.toContain(dead);
    }
  });

  it("2026-11-30: bot-stalling hosts tolerated; Kenya-blocked / non-job sites removed; moved URLs updated", () => {
    expect(isBotStallHost("https://www.naukrigulf.com/jobs-in-qatar")).toBe(true);
    expect(isBotStallHost("https://eures.praca.gov.pl")).toBe(true);
    expect(isBotStallHost("https://www.bayt.com/en/qatar/")).toBe(false);
    const cat = fs.readFileSync(path.resolve(__dirname, "../../server/lib/country-portals.ts"), "utf8");
    for (const dead of ["irishjobs.ie", "www.jobs.ie", "paci.gov.kw", "mol.gov.qa", "kiwihealthjobs.com", "werk.nl/werkzoekenden"]) {
      expect(cat, dead).not.toContain(dead);
    }
    for (const live of ["https://www.publicjobs.ie", "https://www.werk.nl/nl/werk-zoeken", "https://jobs.tewhatuora.govt.nz"]) {
      expect(cat, live).toContain(live);
    }
  });
});

describe("admin portal health page (2026-11-30)", () => {
  const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");
  it("Country Job Portals tab is the default and uses the admin endpoints", () => {
    const page = read("client/src/pages/admin/portal-health.tsx");
    expect(page).toContain('useState<"country" | "verified" | "submissions">("country")');
    expect(page).toContain("<CountryPortalCheck />");
    const comp = read("client/src/components/admin/country-portal-check.tsx");
    expect(comp).toContain('queryKey: ["/api/admin/portal-health"]');
    expect(comp).toContain('"/api/admin/portal-health/run"');
  });
  it("endpoints stay admin-only and refuse a second concurrent run", () => {
    const r = read("server/routes/portal-health.ts");
    expect(r).toMatch(/app\.get\("\/api\/admin\/portal-health", isAuthenticated, isAdmin/);
    expect(r).toMatch(/app\.post\("\/api\/admin\/portal-health\/run", isAuthenticated, isAdmin/);
    expect(r).toContain("isPortalCheckRunning()) return res.status(409)");
  });
});
