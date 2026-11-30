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

const INSTRUCTION = /^(add|insert|enter|include|your|tbd|tbc|n\/a|dates?|month|year|location|city|company( name| address)?|employer( name)?|institute( name)?|institution( name)?|school( name)?|candidate( name)?|phone( number)?|email( address)?|address|name|number|x+|\.\.\.|…)\b/i;
const KEEP_WORDS: Record<string, string> = { "hiring manager": "Hiring Manager", "hiring team": "Hiring Team" };

function replaceBracket(inner: string): string {
  const t = inner.trim();
  const lower = t.toLowerCase();
  if (KEEP_WORDS[lower]) return KEEP_WORDS[lower];
  if (INSTRUCTION.test(t)) return "";
  // Real content someone wrapped in brackets (URL, email, a name) → unwrap.
  if (/[@.\/]|https?:/.test(t) || /^[A-Z][a-z]+(?: [A-Z][a-z]+)*$/.test(t)) return t;
  // Anything else that reads like an instruction to the user → drop.
  if (/\b(here|if (any|available|applicable)|details|optional|e\.g\.)\b/i.test(t)) return "";
  return t;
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
    if (!/\[[^\]\n]{1,80}\]/.test(line)) return line;
    // "increased sales by [add number]%" → "increased sales" (drop the whole quantity phrase).
    line = line.replace(/\s*\b(?:by|of|to|over|around|about|approximately|nearly|up to)?\s*\[(?:add|insert|enter)[^\]]*(?:number|figure|%|percent|amount)[^\]]*\]\s*(?:%|percent)?/gi, () => { removed++; return ""; });
    // Leave markdown links "[label](url)" alone.
    const out = line.replace(/\[([^\]\n]{1,80})\](?!\()/g, (_m, inner) => {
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
