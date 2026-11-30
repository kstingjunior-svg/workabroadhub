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
  it("cards: CV Revamp 200, Write My CV 300, Cover Letter 300, SoP 999 with live routes", () => {
    const c = read("client/src/components/landing-career-services.tsx");
    expect(c).toMatch(/title: "CV Revamp", price: 200[\s\S]*?to: "\/services\/order\/cv_fix_lite"/);
    expect(c).toMatch(/title: "Write My CV", price: 300[\s\S]*?to: "\/tools\/write-from-scratch\?type=cv"/);
    expect(c).toMatch(/title: "Cover Letter", price: 300[\s\S]*?to: "\/tools\/write-from-scratch\?type=cover_letter"/);
    expect(c).toMatch(/title: "SoP \/ Personal Statement", price: 999[\s\S]*?to: "\/services\/order\/sop_writing"/);
    expect(read("server/routes/write-from-scratch.ts")).toMatch(/const PRICE_KES = 300;/);
  });
});
