// 2026-11-29 (Tony): only services that sell / are advertised stay on /services.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { RETIRED_SERVICE_SLUGS, isRetiredService } from "../../shared/retired-services";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const KEPT = ["cv_check", "cv_fix_lite", "ats_cover_bundle", "motivation_letter", "sop_writing"];

describe("services storefront cleanup", () => {
  const seed = read("server/seed.ts");
  const canonical = seed.slice(seed.indexOf("const CANONICAL_SERVICES"), seed.indexOf("export async function syncServicePrices"));
  const activeIn = (slug: string) => {
    const line = canonical.split("\n").find((l) => l.includes(`slug: "${slug}"`));
    expect(line, slug).toBeTruthy();
    return /isActive:\s*true/.test(line!);
  };

  it("keeps exactly the selling services active in the canonical catalogue", () => {
    for (const s of KEPT) expect(activeIn(s), s).toBe(true);
    for (const s of RETIRED_SERVICE_SLUGS) expect(activeIn(s), s).toBe(false);
    const activeSlugs = [...canonical.matchAll(/slug:\s*"([^"]+)"[^\n]*isActive:\s*true/g)].map((m) => m[1]).sort();
    expect(activeSlugs).toEqual([...KEPT].sort());
  });

  it("retired list: 28 services, kept ones never retired, boot enforcer uses it", () => {
    expect(RETIRED_SERVICE_SLUGS.length).toBe(28);
    for (const s of KEPT) expect(isRetiredService(s)).toBe(false);
    expect(isRetiredService("work_permit_qatar_pro")).toBe(true);
    expect(read("server/lib/ensure-services-deactivated.ts")).toContain("...RETIRED_SERVICE_SLUGS");
  });

  it("new orders for retired services are refused (410) — server and order page", () => {
    const routes = read("server/service-order-routes.ts");
    expect(routes).toContain("SERVICE_RETIRED");
    expect(routes).toMatch(/is_active === false[\s\S]{0,80}status\(410\)/);
    expect(read("client/src/pages/service-order-flow.tsx")).toContain('data-testid="service-retired"');
  });

  it("services page shows the KES 300 Write-from-Scratch products and hides empty tabs", () => {
    const page = read("client/src/pages/services.tsx");
    expect(page).toContain('write_cv:            "/tools/write-from-scratch?type=cv"');
    expect(page).toContain('write_cover_letter:  "/tools/write-from-scratch?type=cover_letter"');
    expect(page).toContain("visibleCategories");
    expect(page).not.toContain("agency verification —");
    expect(read("server/routes/write-from-scratch.ts")).toMatch(/const PRICE_KES = 300;/);
  });

  it("guides and country page don't link to retired services", () => {
    expect(read("client/src/pages/guides/guide-page.tsx")).toContain("!isRetiredService(s.slug)");
    const country = read("client/src/pages/country.tsx");
    const featured = country.slice(country.indexOf("const FEATURED_SLUGS"), country.indexOf("];", country.indexOf("const FEATURED_SLUGS")));
    for (const s of RETIRED_SERVICE_SLUGS) expect(featured).not.toContain(`"${s}"`);
  });
});
