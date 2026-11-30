/**
 * Country CV conventions (2026-11-30, Tony: "professional, up-to-date CVs for
 * every country we offer jobs in").
 *
 * Injected into CV Revamp, Write-My-CV, Recruitment CV and Cover Letter
 * prompts when the customer names a destination. Conventions describe FORMAT
 * and WHAT TO INCLUDE/OMIT — never permission to invent facts: personal
 * details (date of birth, nationality, marital status, visa status) are only
 * written when the customer supplied them.
 */

type Conv = { label: string; doc: string; rules: string[] };

const GULF = (country: string): Conv => ({
  label: country,
  doc: "CV",
  rules: [
    "2 pages maximum, British English, reverse-chronological.",
    "A short Personal Details block near the top is normal in the Gulf: nationality, date of birth, visa status / availability to travel, passport held, driving licence (GCC or home licence). Include ONLY the details the candidate provided; never invent any.",
    "A professional photo is common; the document itself does not need a photo placeholder.",
    "List languages with level (e.g. English: fluent; Arabic: basic). Arabic of any level is worth stating if given.",
    "Name employers and their country; highlight any GCC / international experience and recognised certifications (e.g. DHA/DOH/MOH/QCHP/SCFHS licensing for healthcare, City & Guilds, NEBOSH) if present.",
    "State notice period / availability to join if the candidate gave it.",
  ],
});

const CONVENTIONS: Record<string, Conv> = {
  uk: { label: "United Kingdom", doc: "CV", rules: [
    "2 pages, British English, reverse-chronological; title it with the candidate's name, not 'Curriculum Vitae'.",
    "No photo, no date of birth, no marital status, no religion (UK equality law). Nationality is not needed; a one-line right-to-work / visa sponsorship note is fine if the candidate gave it.",
    "Open with a 3-4 line Personal Profile. Achievement bullets with measurable outcomes.",
    "Healthcare: show NMC/HCPC/GMC registration status or progress (e.g. OSCE, CBT, IELTS/OET scores) if provided.",
    "Do not add a References section; 'References available on request' is unnecessary.",
  ]},
  ireland: { label: "Ireland", doc: "CV", rules: [
    "2 pages, Irish/British English, reverse-chronological, no photo, no date of birth or marital status.",
    "Short Profile at the top; mention work permit / Critical Skills eligibility only if the candidate gave it.",
    "Healthcare: NMBI registration status if provided.",
  ]},
  canada: { label: "Canada", doc: "resume", rules: [
    "Call it a resume. 2 pages, Canadian English spelling (colour, centre), reverse-chronological.",
    "No photo, no date of birth, age, marital status, religion or SIN.",
    "Include a Summary and a skills section aligned to the NOC duties for the role; quantify achievements.",
    "Mention work authorization / Express Entry or LMIA status only if the candidate gave it. Education credentials: note an ECA (WES) if provided.",
  ]},
  usa: { label: "United States", doc: "resume", rules: [
    "Call it a resume. 1 page (2 for 10+ years' experience), US English spelling, reverse-chronological.",
    "No photo, no date of birth, age, marital status or nationality.",
    "Strong summary line, achievement bullets with numbers, skills section matched to the job ad.",
  ]},
  australia: { label: "Australia", doc: "resume", rules: [
    "2-3 pages, Australian/British English, reverse-chronological, no photo, no date of birth.",
    "Career Objective/Summary, Key Skills, then Experience. State visa / work rights only if given.",
    "A Referees section with two referees is customary ONLY if the candidate supplied referee names; otherwise omit the section.",
    "Healthcare: AHPRA registration status if provided.",
  ]},
  "new-zealand": { label: "New Zealand", doc: "CV", rules: [
    "2-3 pages, NZ/British English, no photo, no date of birth.",
    "Personal Statement, Skills, Experience; state work visa / Green List occupation relevance if given.",
    "Referees section only if the candidate supplied them.",
  ]},
  uae: GULF("United Arab Emirates"),
  "saudi-arabia": GULF("Saudi Arabia"),
  qatar: GULF("Qatar"),
  kuwait: GULF("Kuwait"),
  oman: GULF("Oman"),
  bahrain: GULF("Bahrain"),
  germany: { label: "Germany", doc: "CV (Lebenslauf)", rules: [
    "1-2 pages, clear tabular reverse-chronological layout with month/year dates (MM/YYYY).",
    "A Personal Details block (address, phone, email; date of birth and nationality are common but optional) — include only what the candidate provided.",
    "List languages with CEFR levels (A1-C2), especially German. Mention recognised qualifications (Anerkennung) or visa status if given.",
    "Concise and factual; avoid marketing tone. A photo is common but optional.",
  ]},
  europe: { label: "Europe (EU)", doc: "CV", rules: [
    "1-2 pages; the Europass structure is widely accepted.",
    "Languages with CEFR levels (A1-C2). Month/year dates. Personal details only if provided.",
    "Concise, factual tone; highlight EU work permit / Blue Card eligibility only if given.",
  ]},
  netherlands: { label: "Netherlands", doc: "CV", rules: [
    "1-2 pages, direct and factual tone, reverse-chronological.",
    "Languages with CEFR levels. Photo optional; date of birth not required.",
    "Mention highly-skilled-migrant (kennismigrant) eligibility only if given.",
  ]},
  poland: { label: "Poland", doc: "CV", rules: [
    "1-2 pages, reverse-chronological, languages with CEFR levels.",
    "Polish employers expect a GDPR (RODO) consent line at the bottom: \"I consent to the processing of my personal data for the purposes of the recruitment process.\"",
  ]},
  malta: { label: "Malta", doc: "CV", rules: [
    "2 pages, British English, Europass-style structure accepted.",
    "Languages with CEFR levels; work permit (single permit) status only if given.",
  ]},
  luxembourg: { label: "Luxembourg", doc: "CV", rules: [
    "1-2 pages; languages are critical: list French, German, Luxembourgish, English with CEFR levels if given.",
    "Concise, factual; Europass accepted.",
  ]},
  turkey: { label: "Turkey", doc: "CV", rules: [
    "1-2 pages, reverse-chronological; personal details (date of birth, nationality) are common — include only if provided.",
    "Languages with levels; a professional photo is common.",
  ]},
};

const ALIASES: Array<[RegExp, string]> = [
  [/\b(uk|u\.k\.|united kingdom|england|scotland|wales|britain)\b/i, "uk"],
  [/\bireland\b/i, "ireland"],
  [/\bcanada\b/i, "canada"],
  [/\b(usa|u\.s\.a?\.?|united states|america)\b/i, "usa"],
  [/\baustralia\b/i, "australia"],
  [/\bnew zealand|\bnz\b/i, "new-zealand"],
  [/\b(uae|u\.a\.e|emirates|dubai|abu dhabi|sharjah)\b/i, "uae"],
  [/\b(saudi|ksa|riyadh|jeddah)\b/i, "saudi-arabia"],
  [/\b(qatar|doha)\b/i, "qatar"],
  [/\bkuwait\b/i, "kuwait"],
  [/\b(oman|muscat)\b/i, "oman"],
  [/\bbahrain\b/i, "bahrain"],
  [/\b(germany|deutschland|berlin|munich)\b/i, "germany"],
  [/\b(netherlands|holland|amsterdam)\b/i, "netherlands"],
  [/\bpoland\b/i, "poland"],
  [/\bmalta\b/i, "malta"],
  [/\bluxembourg\b/i, "luxembourg"],
  [/\b(turkey|t[üu]rkiye|istanbul)\b/i, "turkey"],
  [/\b(europe|eu|european union|schengen)\b/i, "europe"],
];

export function resolveCountryKey(country: string | null | undefined): string | null {
  const c = String(country ?? "").trim();
  if (!c) return null;
  for (const [re, key] of ALIASES) if (re.test(c)) return key;
  return null;
}

/** Prompt block with the destination's CV conventions, or "" when unknown/absent. */
export function countryConventionsBlock(country: string | null | undefined, docKind: "cv" | "cover_letter" = "cv"): string {
  const key = resolveCountryKey(country);
  if (!key) return "";
  const c = CONVENTIONS[key];
  if (docKind === "cover_letter") {
    return `\n\nDESTINATION: ${c.label}. Write the letter in the conventions of ${c.label}: ${
      ["usa", "canada"].includes(key) ? "US/Canadian spelling, one page, confident and concise" :
      ["uk", "ireland", "australia", "new-zealand", "malta"].includes(key) ? "British spelling, one page, warm but professional" :
      key in { uae: 1, "saudi-arabia": 1, qatar: 1, kuwait: 1, oman: 1, bahrain: 1 } ? "British spelling, one page, respectful and formal, mention availability to travel/join if given" :
      "one page, formal and factual"
    }. Never invent facts.`;
  }
  return `\n\nDESTINATION CV CONVENTIONS — ${c.label} (current hiring norms; follow them):\n${c.rules.map((r) => `- ${r}`).join("\n")}\n- The document type is a "${c.doc}". Never invent personal details, licences, visa status or credentials to satisfy these conventions; include them only if the candidate provided them.`;
}
