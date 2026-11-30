// 2026-11-30 (Tony): paid career documents come before the free toolkit on the landing page.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("landing page order + career services cards", () => {
  it("Career Services sits right after the agency/report section and above the toolkit", () => {
    const s = read("client/src/pages/landing.tsx");
    const report = s.indexOf("Report a fake or fraudulent agency");
    const services = s.indexOf("<LandingCareerServices />");
    const toolkit = s.indexOf("<LandingToolkit />");
    expect(report).toBeGreaterThan(0);
    expect(services).toBeGreaterThan(report);
    expect(toolkit).toBeGreaterThan(services);
  });
  it("Part 1: new heading + three cards with live routes; SoP no longer a headline card", () => {
    const c = read("client/src/components/landing-career-services.tsx");
    expect(c).toContain("Get Your CV Professionally Prepared in");
    expect(c).toMatch(/title: "REVAMP YOUR CV", price: 200[\s\S]*?cta: "IMPROVE MY CV", to: "\/services\/order\/cv_fix_lite"/);
    expect(c).toMatch(/title: "WRITE MY CV FROM SCRATCH", price: 300[\s\S]*?cta: "CREATE MY CV", to: "\/tools\/write-from-scratch\?type=cv"/);
    expect(c).toMatch(/title: "WRITE MY COVER LETTER", price: 300[\s\S]*?cta: "GET MY COVER LETTER", to: "\/tools\/write-from-scratch\?type=cover_letter"/);
    expect(c).not.toContain("sop_writing");
    expect(read("server/routes/write-from-scratch.ts")).toMatch(/const PRICE_KES = 300;/);
  });
});
