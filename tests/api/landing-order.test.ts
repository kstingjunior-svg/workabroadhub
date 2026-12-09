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
    // 2026-11-30 polish
    expect(c).toContain("CHECK MY CV — KES 50");
    expect(c).toContain("Discover your CV score and find out what needs improvement.");
    expect(c).toMatch(/href="\/tools\/ats-cv-checker"[\s\S]{0,400}CHECK MY CV — KES 50/);
    expect(c).toContain("md:grid-cols-3");
    expect(c).toContain("Improve your CV's professional wording, ATS formatting, structure and presentation.");
    expect(c).toContain("Don't have a CV? We'll create one professionally using your education, skills and work experience.");
    expect(c).toContain("Get a professionally written cover letter tailored to your job application.");
    expect(c.indexOf("CHECK MY CV — KES 50")).toBeLessThan(c.indexOf("Choose What You Need"));
    expect(read("server/routes/write-from-scratch.ts")).toMatch(/const PRICE_KES = 300;/);
  });
});
