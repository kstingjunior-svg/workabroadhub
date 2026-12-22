import { describe, it, expect } from "vitest";
import {
  parseCheckFindings, issuesGuidance, unresolvedFindings, buildCompareRecord, attemptRank,
  TARGET_LIFT, MIN_VISIBLE_LIFT, MAX_ATTEMPTS,
} from "../../server/lib/cv-score-compare";

// Shape stored in cv_checks.findings (real example from production, de-identified).
const stored = JSON.stringify([
  { key: "summary", title: "Weak professional summary", detail: "Professional summary could be more concise", severity: "high" },
  { key: "keywords", title: "Missing relevant keywords", detail: "Limited keyword optimization", severity: "high" },
  { key: "experience", title: "Experience descriptions need work", detail: "Some sections lack measurable achievements", severity: "medium" },
  { key: "formatting", title: "Formatting and structure problems", detail: "Inconsistent formatting", severity: "medium" },
  { key: "other", title: "Other improvements", detail: "Lack of clear career progression", severity: "medium" },
]);

describe("revamp is told and checked against the customer's own check issues", () => {
  const findings = parseCheckFindings(stored);

  it("parses the stored findings and builds a fix-every-issue instruction", () => {
    expect(findings).toHaveLength(5);
    const g = issuesGuidance(findings, 77);
    expect(g).toMatch(/FIX EVERY ONE/);
    expect(g).toMatch(/scored 77\/100/);
    for (const f of findings) expect(g).toContain(f.title);
    expect(g).toMatch(/never invent/i);
  });

  it("reports which issues the engine still flags after the rewrite", () => {
    const after = { score: 84, grade: "Good", missingKeywords: [], weaknesses: ["Some bullets still lack measurable achievements", "Career progression could be clearer"] };
    const remaining = unresolvedFindings(findings, after).map((f) => f.key);
    expect(remaining).toEqual(["experience", "other"]);
    const clean = unresolvedFindings(findings, { ...after, weaknesses: ["Could add a LinkedIn URL"] });
    expect(clean).toEqual([]);
  });

  it("shows 'Fixed: …' for each resolved issue only when the score really rose", () => {
    const before = { score: 77, grade: "Average", missingKeywords: [], weaknesses: [] };
    const after = { score: 85, grade: "Good", missingKeywords: [], weaknesses: ["Some bullets still lack measurable achievements"] };
    const rec = buildCompareRecord("old cv", "new cv", before, after, 2, findings);
    expect(rec.inputAtsScore).toBe(77);
    expect(rec.outputAtsScore).toBe(85);
    expect(rec.issuesTotal).toBe(5);
    expect(rec.issuesRemaining).toEqual(["Experience descriptions need work"]);
    expect(rec.issuesFixed).toHaveLength(4);
    expect(rec.atsImprovements.slice(0, 4).every((i) => i.title.startsWith("Fixed: "))).toBe(true);
    const flat = buildCompareRecord("old", "new", before, { ...after, score: 77 }, 2, findings);
    expect(flat.atsImprovements).toEqual([]); // never claims fixes without a real lift
  });

  it("prefers a clear lift, then fewer unresolved issues; targets stay honest", () => {
    expect(attemptRank(84, 0)).toBeGreaterThan(attemptRank(85, 2));
    expect(TARGET_LIFT).toBeGreaterThanOrEqual(5);
    expect(MIN_VISIBLE_LIFT).toBeGreaterThanOrEqual(2);
    expect(MAX_ATTEMPTS).toBeGreaterThanOrEqual(4);
  });
});
