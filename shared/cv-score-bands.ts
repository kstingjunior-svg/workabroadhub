/**
 * CV score bands + honest findings (2026-11-30, Tony's CV-conversion brief).
 *
 * Shared by the server (stored on cv_checks for analytics) and the client
 * (results page copy + colours). Two copy variants for the A/B test:
 *   A = the brief's exact wording
 *   B = an issue-led alternative ("Fix the N issues we found")
 * Both variants point at the same service and price; only wording differs.
 *
 * Honesty rules (brief, Part 4): findings come ONLY from the real analysis
 * (weaknesses / missing keywords). Nothing is invented, no score is lowered,
 * and the 80–100 band never manufactures problems.
 */

export type BandKey = "critical" | "high_risk" | "serious" | "needs_improvement" | "retouch" | "good";
export type Variant = "A" | "B";

export interface BandCopy {
  key: BandKey;
  min: number;
  max: number;
  label: string;                      // badge text
  tone: "red" | "orange" | "amber" | "blue" | "green";
  headline: string;
  description: string;
  cta: string;                        // primary button (variant A)
}

export const BANDS: BandCopy[] = [
  { key: "critical", min: 0, max: 49, label: "CRITICAL", tone: "red",
    headline: "Your CV Needs Urgent Improvement.",
    description: "Your assessment has identified significant weaknesses that should be addressed before using this CV for applications.",
    cta: "REVAMP MY CV — KES 200" },
  { key: "high_risk", min: 50, max: 59, label: "HIGH RISK", tone: "orange",
    headline: "Your CV Has Major Gaps.",
    description: "Several important areas need improvement to strengthen your CV.",
    cta: "IMPROVE MY CV — KES 200" },
  { key: "serious", min: 60, max: 65, label: "SERIOUS ACTION NEEDED", tone: "orange",
    headline: "Your CV Still Needs Professional Attention.",
    description: "Your CV has a foundation, but important improvements are still recommended.",
    cta: "GET MY CV PROFESSIONALLY REVAMPED — KES 200" },
  { key: "needs_improvement", min: 66, max: 69, label: "NEEDS IMPROVEMENT", tone: "amber",
    headline: "You're Getting There, But There's Room to Improve.",
    description: "Improve your CV structure, wording and relevant keywords to strengthen your presentation.",
    cta: "IMPROVE MY CV — KES 200" },
  { key: "retouch", min: 70, max: 79, label: "PROFESSIONAL RETOUCH RECOMMENDED", tone: "blue",
    headline: "Your CV Is Improving. Let's Make It Even Better.",
    description: "Your CV has potential. A professional retouch can improve its wording, formatting and job-relevant keywords.",
    cta: "POLISH MY CV PROFESSIONALLY — KES 200" },
  { key: "good", min: 80, max: 100, label: "GOOD SCORE", tone: "green",
    headline: "Your CV Has a Strong Assessment Score.",
    description: "Your CV has achieved a strong assessment result. Consider tailoring it to your target job for greater relevance.",
    cta: "POLISH MY CV — KES 200" },  // revamp has no job-description input → no "tailoring" claim
];

export function bandFor(score: number): BandCopy {
  const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  return BANDS.find((b) => s >= b.min && s <= b.max) ?? BANDS[0];
}

/** Variant B — issue-led wording. Same service, same price. */
export function copyFor(score: number, variant: Variant, issuesCount: number): { headline: string; description: string; cta: string } {
  const b = bandFor(score);
  if (variant === "A" || b.key === "good") return { headline: b.headline, description: b.description, cta: b.cta };
  const n = issuesCount > 0 ? issuesCount : null;
  return {
    headline: n ? `We found ${n} thing${n === 1 ? "" : "s"} holding your CV back.` : b.headline,
    description: b.description,
    cta: n ? `FIX ${n === 1 ? "IT" : `ALL ${n}`} FOR ME — KES 200` : b.cta,
  };
}

export const TONE_CLASSES: Record<BandCopy["tone"], { text: string; badge: string; bar: string; ring: string }> = {
  red:    { text: "text-red-600 dark:text-red-400",       badge: "bg-red-100 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-900",             bar: "bg-red-500",    ring: "#ef4444" },
  orange: { text: "text-orange-600 dark:text-orange-400", badge: "bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-900", bar: "bg-orange-500", ring: "#f97316" },
  amber:  { text: "text-amber-600 dark:text-amber-400",   badge: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900",     bar: "bg-amber-500",  ring: "#f59e0b" },
  blue:   { text: "text-sky-600 dark:text-sky-400",       badge: "bg-sky-100 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-900",                 bar: "bg-sky-500",    ring: "#0ea5e9" },
  green:  { text: "text-emerald-600 dark:text-emerald-400", badge: "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900", bar: "bg-emerald-500", ring: "#10b981" },
};

// ── Findings ───────────────────────────────────────────────────────────────
export type FindingKey = "summary" | "keywords" | "formatting" | "experience" | "missing_sections" | "other";

export interface Finding {
  key: FindingKey;
  title: string;
  detail: string;          // taken from the real analysis text
  severity: "high" | "medium";
  fix: string;             // what the revamp does about it
}

const FINDING_META: Record<FindingKey, { title: string; fix: string; severity: "high" | "medium"; rx?: RegExp }> = {
  summary:          { title: "Weak professional summary",   severity: "high",   fix: "We rewrite your professional summary so it sells your experience in the first lines.",
                      rx: /\b(summary|profile|objective|personal statement|introduction)\b/i },
  keywords:         { title: "Missing relevant keywords",   severity: "high",   fix: "We add the skills and keywords recruiters and ATS systems search for in your field.",
                      rx: /\b(keyword|key words|ats terms|industry terms|buzzword)/i },
  formatting:       { title: "Formatting and structure problems", severity: "medium", fix: "We restructure your CV into a clean, readable, ATS-friendly layout.",
                      rx: /\b(format|layout|font|table|column|header|footer|graphic|image|design|structure|spacing|alignment|length|page)/i },
  experience:       { title: "Experience descriptions need work", severity: "medium", fix: "We rewrite your experience as clear, achievement-based bullet points.",
                      rx: /\b(experience|achievement|accomplishment|responsibilit|quantif|metric|result|impact|bullet|duties)/i },
  missing_sections: { title: "Missing sections",            severity: "high",   fix: "We add the missing sections so your CV is complete.",
                      rx: /\b(missing|lacks?|no|absent|without)\b[^.]{0,40}\b(section|contact|education|skills|certification|reference|dates?)\b/i },
  other:            { title: "Other improvements",          severity: "medium", fix: "We correct these as part of the revamp." },
};

const ORDER: FindingKey[] = ["missing_sections", "summary", "keywords", "experience", "formatting", "other"];

function clean(s: string, max = 160): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : t;
}

/**
 * Group the analysis' real weaknesses into plain-language findings.
 * Returns at most one finding per category, in priority order, plus the
 * honest issue count (number of distinct weaknesses, +1 for missing keywords
 * when no weakness already mentions keywords).
 */
export function categorizeFindings(weaknesses: unknown, missingKeywords: unknown): { findings: Finding[]; issuesCount: number } {
  const ws = (Array.isArray(weaknesses) ? weaknesses : []).map((w) => clean(String(w ?? ""), 400)).filter((w) => w.length > 3);
  const kws = (Array.isArray(missingKeywords) ? missingKeywords : []).map((k) => String(k ?? "").trim()).filter(Boolean);
  const byKey = new Map<FindingKey, string>();
  for (const w of ws) {
    // missing_sections first: "No contact details" is a missing section, not "other".
    const key = (ORDER.find((k) => k !== "other" && FINDING_META[k].rx?.test(w)) ?? "other") as FindingKey;
    if (!byKey.has(key)) byKey.set(key, w);
  }
  let issuesCount = ws.length;
  if (kws.length > 0 && !byKey.has("keywords")) {
    const sample = kws.slice(0, 4).join(", ");
    byKey.set("keywords", `${kws.length} relevant keyword${kws.length === 1 ? "" : "s"} not found in your CV${sample ? ` (e.g. ${sample})` : ""}.`);
    issuesCount += 1;
  }
  const findings: Finding[] = ORDER.filter((k) => byKey.has(k)).map((k) => ({
    key: k,
    title: FINDING_META[k].title,
    detail: clean(byKey.get(k)!),
    severity: FINDING_META[k].severity,
    fix: FINDING_META[k].fix,
  }));
  return { findings, issuesCount };
}

export const REVAMP_BENEFITS = [
  { key: "wording",   title: "Professional wording",                 body: "Improve how your qualifications, work experience and achievements are presented." },
  { key: "structure", title: "Better CV structure and formatting",   body: "Organize your CV into a professional, readable and properly structured document." },
  { key: "keywords",  title: "Relevant keyword optimization",        body: "Improve the inclusion of relevant skills and keywords based on your target role." },
] as const;
