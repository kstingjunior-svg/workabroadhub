/**
 * Placeholder clean-up for delivered documents (2026-11-30).
 *
 * Audit of the last 60 days: 23 of 27 Write-My-CV documents, 3 of 4 cover
 * letters and 7 of 76 CV Revamps reached customers with template gaps such as
 * "[Add employer]", "[Add certifications here]", "[Dates]", "[add number]",
 * "[Company address]". Prompts now say "omit, never placeholder"; this is the
 * deterministic safety net applied to every document before delivery.
 *
 * Rules:
 *   - Instruction-style placeholders ("[Add …]", "[Insert …]", "[Your …]",
 *     "[TBD]", "[Dates]", "[Location]", "[Company address]"…) are removed.
 *   - A line that becomes empty (or only a bullet / label) is dropped.
 *   - A "## Section" left with no content is dropped.
 *   - Brackets around real content (e.g. "[linkedin.com/in/x]") are unwrapped.
 *   - "[Hiring Manager]" becomes "Hiring Manager".
 * Never invents anything — it only removes gaps.
 */

// Starts like an instruction to the customer → placeholder.
const INSTRUCTION = /^(add|insert|enter|include|your|my|tbd|tbc|n\/a|confirm|fill|x+|\.\.\.|…)\b/i;
// Reads like a note about missing input → placeholder.
const MISSING_NOTE = /\b(not (provided|given|specified)|were provided|if (any|available|applicable)|none specified|here)\b/i;
// Generic template vocabulary. A bracket made ONLY of these words (plus small
// numbers, e.g. "Skill 4") is a gap; anything with a real name, year, URL or
// unusual word ("[DB Schenker Careers]", "[2014 – 2015]", "[Fluent]") is real
// content and is kept (brackets removed).
const GENERIC = new Set((
  "a an the of or and to in with for if any applicable available specific relevant most recent previous current future other " +
  "additional strongest measurable main key type kind name full company employer organization organisation institution institute " +
  "provider university college school high educational education degree degrees certificate certification certifications certifying " +
  "issuing body field study position title role job date dates start end year years month months graduation completion city country " +
  "province state postal code address location phone telephone mobile number email e-mail linkedin url profile portfolio github personal " +
  "website signature skill skills language languages nationality metric metrics percentage percent result results outcome outcomes " +
  "benefit benefits impact achievement achievements task tasks process processes strategy initiative aspect stakeholders stakeholder " +
  "team department industry responsibility responsibilities goal goals coursework details detail needed quality efficiency project " +
  "accomplish achieve membership grade status none specified candidate hiring manager reference referee contact confirm " +
  "kenyan licensed recruitment agency"
).split(" "));
const KEEP_WORDS: Record<string, string> = { "hiring manager": "Hiring Manager", "hiring team": "Hiring Team" };

function isGenericPlaceholder(t: string): boolean {
  const words = t.toLowerCase().replace(/[(),/:;.&+–—-]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length || words.every((w) => /^\d+$/.test(w))) return false;
  return words.every((w) => GENERIC.has(w) || /^\d{1,2}$/.test(w));
}

function replaceBracket(inner: string): string {
  const t = inner.trim();
  const lower = t.toLowerCase();
  if (KEEP_WORDS[lower]) return KEEP_WORDS[lower];
  if (INSTRUCTION.test(t) || MISSING_NOTE.test(t) || isGenericPlaceholder(t)) return "";
  return t; // real content someone wrapped in brackets → unwrap
}

/** Tidy separators/punctuation left behind after removing a placeholder. */
function tidyLine(line: string): string {
  return line
    .replace(/\*\*\s*\*\*/g, "")                                   // empty bold left by "**[Add employer]**"
    .replace(/\(\s*\)/g, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/([—–\-|·,])\s*(?=[—–\-|·,]\s*)/g, "")      // collapse doubled separators
    .replace(/^\s*([*\-•]\s*)?[—–|·,:]\s*/, (m, b) => (b ?? ""))  // separator right after bullet
    .replace(/\s*[—–|·:]\s*$/, "")                          // trailing separator (commas kept: "Dear Hiring Manager,")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+$/, "")
    .replace(/,$/, (m) => (/^\s*(dear|hi|hello|good (morning|afternoon))\b/i.test(line) ? m : ""));
}

export function cleanPlaceholders(text: string): { text: string; removed: number } {
  if (!text) return { text, removed: 0 };
  let removed = 0;
  const lines = text.split("\n").map((line) => {
    if (!/\[[^\]\n]{1,160}\]/.test(line)) return line;
    // "increased sales by [add number]%" → "increased sales" (drop the whole quantity phrase).
    line = line.replace(/\s*\b(?:by|of|to|over|around|about|approximately|nearly|up to)?\s*\[(?:(?:add|insert|enter)[^\]]*)?(?:number|figure|%|percent(?:age)?|amount|metric)(?: or (?:metric|percentage|number))?\]\s*(?:%|percent)?/gi, () => { removed++; return " "; });
    // Leave markdown links "[label](url)" alone.
    const out = line.replace(/\[([^\]\n]{1,160})\](?!\()/g, (_m, inner) => {
      const r = replaceBracket(inner);
      if (r !== inner.trim()) removed++;
      return r;
    });
    return tidyLine(out);
  });

  // Drop lines that are now only a bullet marker or a dangling "Label:".
  const kept = lines.filter((l, i) => {
    const orig = text.split("\n")[i] ?? "";
    if (l === orig) return true;
    const t = l.trim();
    if (!t) return false;
    if (/^[*\-•]\s*$/.test(t)) return false;
    if (/^[*\-•]?\s*[A-Za-z][A-Za-z /&]{0,30}:\s*$/.test(t)) return false;
    return true;
  });

  // Drop "## Heading" sections that are now empty.
  const result: string[] = [];
  for (let i = 0; i < kept.length; i++) {
    const l = kept[i];
    const h = /^(#{2,3})\s/.exec(l);
    if (h && removed > 0) {
      let j = i + 1;
      while (j < kept.length && !kept[j].trim()) j++;
      const next = j < kept.length ? /^(#{1,3})\s/.exec(kept[j]) : null;
      // Empty only if the next thing is a heading at the same or higher level
      // ("## A" then "### a" is a parent with children, not empty).
      if (j >= kept.length || (next && next[1].length <= h[1].length)) { continue; }
    }
    result.push(l);
  }
  return { text: result.join("\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}
