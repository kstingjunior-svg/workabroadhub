import { describe, it, expect } from "vitest";
import { overallFromSubscores, gradeForScore } from "../../server/lib/ats-score";
import { detectFraudPatterns } from "../../server/offer-verify/fraud-patterns";
import { parseMrz } from "../../server/tools/visa-screening";

describe("ATS overall score comes from the sub-scores", () => {
  const sub = (o: Record<string, number>) => ({ atsCompatibility: { overall: 78, subscores: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { score: v, note: "" }])) } });
  it("two different CVs get two different scores (AI said 78 for both)", () => {
    const a = overallFromSubscores(sub({ atsFormatting: 85, atsParsing: 80, sectionCompleteness: 85, keywordOptimisation: 70, professionalSummary: 70, experienceQuality: 80, skillsRelevance: 85, education: 75, readability: 85, grammar: 90, consistency: 85 }));
    const b = overallFromSubscores(sub({ atsFormatting: 70, atsParsing: 80, sectionCompleteness: 75, keywordOptimisation: 65, professionalSummary: 70, experienceQuality: 75, skillsRelevance: 80, education: 70, readability: 65, grammar: 90, consistency: 70 }));
    expect(a).not.toBeNull(); expect(b).not.toBeNull();
    expect(a).not.toBe(b);
    expect(a!).toBeGreaterThan(b!);
  });
  it("falls back to the AI score when sub-scores are missing", () => {
    expect(overallFromSubscores(null)).toBeNull();
    expect(overallFromSubscores(sub({ grammar: 90, education: 70 }))).toBeNull();
  });
  it("grades follow the score", () => {
    expect(gradeForScore(92)).toBe("Excellent"); expect(gradeForScore(81)).toBe("Good"); expect(gradeForScore(70)).toBe("Average"); expect(gradeForScore(40)).toBe("Poor");
  });
});

describe("scam red flags catch common wording variations", () => {
  const ids = (text: string) => detectFraudPatterns({ fullText: text } as any).map((f: any) => f.id);
  it("guaranteed visa / no interview needed / only 3 slots left / pay today", () => {
    const got = ids("URGENT: No interview needed, 100% guaranteed visa in 7 days. Pay KES 25,000 processing fee via M-Pesa today, only 3 slots left!");
    expect(got).toContain("overpromise_language");
    expect(got).toContain("pressure_tactics");
    expect(got).toContain("upfront_fee_requested");
  });
  it("a normal offer does not trigger them", () => {
    const got = ids("We are pleased to offer you the role of Warehouse Operative. Start date 2 February 2027. Salary EUR 2,400 gross per month. Interview completed on 1 December.");
    expect(got).not.toContain("overpromise_language");
    expect(got).not.toContain("pressure_tactics");
  });
});

describe("visa MRZ with surplus '<' filler is still checked", () => {
  it("47-char lines (AI added filler) are decoded and wrong check digits are caught", () => {
    const l1 = "VCDEUTESTER<<AMINA<WAMBUI<<<<<<<<<<<<<<<<<<<<<<<"; // 47
    const l2 = "AK00000000KEN9001014F2702041<<<<<<<<<<<<<<<<<<<"; // 47, DOB/expiry digits wrong
    const r = parseMrz(`${l1}\n${l2}`);
    expect(r.present).toBe(true);
    expect(r.checksumValid).toBe(false);
    expect(r.checkDetails).toMatch(/date-of-birth checksum: FAIL/);
  });
  it("correct check digits pass", () => {
    const r = parseMrz("VCDEUTESTER<<AMINA<WAMBUI<<<<<<<<<<<<<<<<<<<<\nAK00000000KEN9001011F2702043<<<<<<<<<<<<<<<<");
    expect(r.present).toBe(true);
    expect(r.checksumValid).toBe(true);
  });
});
