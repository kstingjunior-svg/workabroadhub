/**
 * 2026-12-21 audit (Tony: "audit each service"): the AI's own single
 * "overall" number clustered on 78 for almost every CV (9 of 21 paid checks,
 * including very different CVs), while its 11 ATS sub-scores did vary.
 * The overall score is now calculated from those sub-scores, so two different
 * CVs get two different, explainable numbers. Same CV text + temperature 0 →
 * same sub-scores → same overall.
 */

const WEIGHTS: Record<string, number> = {
  atsFormatting: 1.5,
  atsParsing: 1.5,
  keywordOptimisation: 1.5,
  sectionCompleteness: 1.2,
  experienceQuality: 1.2,
  skillsRelevance: 1.2,
  professionalSummary: 1.0,
  education: 0.8,
  readability: 1.0,
  grammar: 0.8,
  consistency: 0.8,
};

/** Weighted mean of report.atsCompatibility.subscores, or null if too few valid sub-scores. */
export function overallFromSubscores(report: any): number | null {
  const subs = report?.atsCompatibility?.subscores;
  if (!subs || typeof subs !== "object") return null;
  let sum = 0;
  let wsum = 0;
  let n = 0;
  for (const [key, w] of Object.entries(WEIGHTS)) {
    const raw = subs?.[key]?.score ?? subs?.[key];
    const v = typeof raw === "number" ? raw : parseInt(String(raw ?? ""), 10);
    if (!Number.isFinite(v)) continue;
    sum += Math.max(0, Math.min(100, v)) * w;
    wsum += w;
    n++;
  }
  if (n < 6 || wsum === 0) return null;
  return Math.round(sum / wsum);
}

export function gradeForScore(score: number): string {
  return score >= 90 ? "Excellent" : score >= 80 ? "Good" : score >= 65 ? "Average" : score >= 50 ? "Below Average" : "Poor";
}
