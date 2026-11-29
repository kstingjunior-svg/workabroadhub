// 2026-11-29 approved dashboard redesign — guard the agreed content and prices.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const comp = read("client/src/components/dashboard-career-documents.tsx");
const dash = read("client/src/pages/dashboard.tsx");

describe("dashboard redesign", () => {
  it("hero headline is exact and the old three-card block and old grid are gone", () => {
    expect(comp).toContain("Get Your Documents in");
    expect(comp).toContain("3 Minutes Only.");
    expect(dash).toContain("<DashboardCareerDocuments />");
    expect(dash).not.toContain("<DashboardHeroCTA />");
    expect(dash).not.toContain("<DashboardServicesGrid />");
  });

  it("exactly six document cards with the agreed titles, CTAs and links", () => {
    const ids = [...comp.matchAll(/^\s+id: "([a-z-]+)", title:/gm)].map((m) => m[1]);
    expect(ids).toEqual(["cv-revamp", "write-cv", "bundle", "cover-letter", "motivation", "health-check"]);
    for (const [title, cta, href] of [
      ["CV Revamp", "Revamp My CV", "/services/order/cv_fix_lite"],
      ["Write My CV", "Create My CV", "/tools/write-from-scratch?type=cv"],
      ["ATS CV + Cover Letter Bundle", "Get the Bundle", "/services/order/ats_cover_bundle"],
      ["Cover Letter", "Create My Cover Letter", "/tools/write-from-scratch?type=cover_letter"],
      ["Motivation Letter", "Create My Letter", "/services/order/motivation_letter"],
      ["CV Health Check", "Check My CV Now", "/tools/ats-cv-checker"],
    ]) {
      expect(comp).toContain(`title: "${title}"`);
      expect(comp).toContain(`cta: "${cta}", href: "${href}"`);
    }
    expect(comp).not.toMatch(/SOP|Personal Statement|LinkedIn/);
  });

  it("bundle is KES 700 at the source the server charges from", () => {
    const seed = read("server/seed.ts");
    expect(seed).toMatch(/slug: "ats_cover_bundle",[\s\S]{0,200}?price: 700,/);
    expect(seed).toMatch(/\{ slug: "ats_cover_bundle",\s+name: "ATS \+ Cover Letter Bundle",\s+price: 700,/);
    expect(seed).not.toMatch(/ats_cover_bundle[^\n]*price: 799/);
    expect(comp).toContain('price("ats_cover_bundle", 700)');
  });

  it("interview coaching shows the real price and links to its order flow", () => {
    expect(comp).toContain('price("interview_coaching", 1500)');
    expect(comp).toContain('href="/services/order/interview_coaching"');
    expect(comp).not.toMatch(/From KES 500/);
  });

  it("Write-from-Scratch opens directly on the requested document type", () => {
    expect(read("client/src/pages/tools/write-from-scratch.tsx")).toMatch(/searchParams\.get\("type"\)/);
  });

  it("does not share the ['/api/services'] cache slot (it crashed other pages)", () => {
    expect(comp).not.toMatch(/queryKey:\s*\["\/api\/services"\]/);
  });
});
