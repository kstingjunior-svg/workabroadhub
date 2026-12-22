/**
 * Job-description CV intelligence — acceptance scenarios A–F (Tony's brief, 2026-12-22).
 * The model calls are replaced by fixed outputs so the safety logic (evidence
 * verification, gap questions, claim guard, honest scoring) is tested deterministically.
 */
import { describe, it, expect } from "vitest";
import {
  validateAnalysis, verifyMapping, gapQuestions, tailoringPrompt, findUnsupportedClaims,
  atsLint, buildJobMatchReport, sanitizeAnswers, answerFor, type ConfirmedAnswer,
} from "../../server/services/writeFromScratch/jd-intelligence";

// A warehouse supervisor job (Scenario A / F) as the model would analyse it.
const warehouseRaw = {
  jobTitle: "Warehouse Supervisor", seniority: "mid", employer: "Gulf Logistics LLC", location: "Dubai",
  summary: "Someone to run day-to-day warehouse operations, keep stock accurate and lead a shift team.",
  keywords: ["inventory management", "warehouse operations", "stock reconciliation", "team supervision", "ERP", "SAP", "forklift"],
  requirements: [
    { text: "Inventory management experience", category: "experience", importance: "must", competencies: ["monitor stock movement", "keep inventory records"], keywords: ["inventory management", "stock control"], yearsRequired: null },
    { text: "Warehouse operations", category: "experience", importance: "must", competencies: ["receiving", "dispatch"], keywords: ["warehouse operations", "warehouse"], yearsRequired: 3 },
    { text: "Stock reconciliation", category: "responsibility", importance: "must", competencies: ["reconcile discrepancies"], keywords: ["stock reconciliation", "stock counts"], yearsRequired: null },
    { text: "Supervise a team of warehouse staff", category: "leadership", importance: "must", competencies: ["lead shifts"], keywords: ["team supervision", "supervisor"], yearsRequired: null },
    { text: "Experience with SAP or another ERP", category: "technical", importance: "must", competencies: ["use inventory software"], keywords: ["SAP", "ERP"], yearsRequired: null },
    { text: "Valid forklift licence", category: "licence", importance: "must", competencies: [], keywords: ["forklift licence", "forklift"], yearsRequired: null },
    { text: "Good communication skills", category: "soft_skill", importance: "nice", competencies: [], keywords: ["communication"], yearsRequired: null },
    { text: "Arabic language", category: "language", importance: "nice", competencies: [], keywords: ["Arabic"], yearsRequired: null },
  ],
};
const longJd = "x".repeat(1500);
const analysis = validateAnalysis(warehouseRaw, longJd.length);

// Applicant 1: supermarket stock work, described in their own words (Scenario B).
const amina = {
  fullName: "Amina Tester", role: "Warehouse Supervisor", yearsExperience: 4,
  keySkills: "stock counts, receiving deliveries, leading the night shift",
  workHistory: "Naivas Supermarket, Store Assistant, 2020-2024, helped manage stock and did weekly stock counts, led the night shift of 5 staff, received and checked deliveries",
  education: "KCSE 2019", extras: "Swahili, English",
};
// Model output for Amina (includes one fake evidence quote it must not be allowed to keep).
const aminaRawMatches = { matches: [
  { id: "r1", status: "transferable", evidence: "helped manage stock", reframe: "Supported inventory management, monitored stock movement and kept accurate stock records", question: null },
  { id: "r2", status: "transferable", evidence: "received and checked deliveries", reframe: "Handled receiving and checking of incoming deliveries", question: null },
  { id: "r3", status: "met", evidence: "did weekly stock counts", reframe: "Carried out weekly stock counts and reconciliation", question: null },
  { id: "r4", status: "met", evidence: "led the night shift of 5 staff", reframe: "Led a night-shift team of 5 staff", question: null },
  { id: "r5", status: "met", evidence: "5 years using SAP S/4HANA", reframe: "Used SAP daily", question: null }, // ← not in her details
  { id: "r6", status: "not_shown", evidence: null, reframe: null, question: "Do you hold a valid forklift licence? If yes, which class and since when?" },
  { id: "r7", status: "met", evidence: "Swahili, English", reframe: null, question: null },
  { id: "r8", status: "not_shown", evidence: null, reframe: null, question: "Do you speak Arabic?" },
] };

describe("Scenario A — warehouse supervisor job is understood", () => {
  it("extracts the key requirements, must-haves first, with underlying competencies", () => {
    const texts = analysis.requirements.map((r) => r.text.toLowerCase());
    for (const k of ["inventory management", "warehouse operations", "stock reconciliation", "supervise"]) {
      expect(texts.some((t) => t.includes(k))).toBe(true);
    }
    const firstNice = analysis.requirements.findIndex((r) => r.importance === "nice");
    expect(analysis.requirements.slice(0, firstNice).every((r) => r.importance === "must")).toBe(true);
    expect(analysis.requirements[0].competencies.length).toBeGreaterThan(0);
    expect(analysis.requirements[1].yearsRequired).toBe(3);
  });

  it("uses the requirements the applicant's history supports", () => {
    const m = verifyMapping(aminaRawMatches, analysis, amina);
    const st = Object.fromEntries(m.map((x) => [x.id, x.status]));
    expect(st.r1).toBe("transferable"); expect(st.r3).toBe("met"); expect(st.r4).toBe("met");
    const brief = tailoringPrompt(analysis, m, [], amina);
    expect(brief).toContain("Inventory management experience");
    expect(brief).toContain("led the night shift of 5 staff");
  });
});

describe("Scenario B — different wording, same facts", () => {
  it("keeps a truthful reframe in the employer's language, backed by her own words", () => {
    const m = verifyMapping(aminaRawMatches, analysis, amina);
    const r1 = m.find((x) => x.id === "r1")!;
    expect(r1.evidence).toBe("helped manage stock");
    expect(r1.reframe).toMatch(/inventory management/i);
  });
  it("rejects evidence the applicant never wrote (fake SAP quote → not shown)", () => {
    const m = verifyMapping(aminaRawMatches, analysis, amina);
    expect(m.find((x) => x.id === "r5")!.status).toBe("not_shown");
  });
});

describe("Scenario C — a required licence/certification is asked about, never invented", () => {
  const m = verifyMapping(aminaRawMatches, analysis, amina);
  it("asks a gap question for the forklift licence and SAP, most important first", () => {
    const q = gapQuestions(analysis, m);
    const reqs = q.map((x) => x.requirement);
    expect(reqs).toContain("Valid forklift licence");
    expect(reqs).toContain("Experience with SAP or another ERP");
    expect(q.length).toBeLessThanOrEqual(5);
    expect(q.every((x) => x.category !== "soft_skill")).toBe(true);
    expect(reqs.indexOf("Valid forklift licence")).toBeLessThan(reqs.indexOf("Arabic language") === -1 ? 99 : reqs.indexOf("Arabic language"));
  });
  it("tells the writer not to claim it, and the claim guard catches it if it slips in", () => {
    const brief = tailoringPrompt(analysis, m, [], amina);
    expect(brief).toMatch(/DO NOT CLAIM[\s\S]*Valid forklift licence/);
    const badCv = "## Professional Summary\nWarehouse supervisor with SAP experience and a forklift licence.\n## Work Experience\n...\n## Education\nKCSE";
    const claims = findUnsupportedClaims(badCv, analysis, m, amina);
    expect(claims).toEqual(expect.arrayContaining(["SAP"]));
    expect(claims.some((c) => /forklift/i.test(c))).toBe(true);
  });
  it("a 'yes' answer becomes evidence; a 'no' answer is never claimed or asked again", () => {
    const answers: ConfirmedAnswer[] = sanitizeAnswers([
      { id: "r6", requirement: "Valid forklift licence", answer: "yes", detail: "Kenya forklift licence, class G, since 2022" },
      { id: "r5", requirement: "Experience with SAP or another ERP", answer: "no", detail: "" },
    ]);
    const m2 = verifyMapping(aminaRawMatches, analysis, amina, answers);
    expect(m2.find((x) => x.id === "r6")!.status).toBe("met");
    expect(m2.find((x) => x.id === "r5")!.status).toBe("not_shown");
    expect(gapQuestions(analysis, m2, answers).map((q) => q.id)).not.toContain("r5");
    const cv = "## Professional Summary\nHolds a forklift licence (class G).\n## Work Experience\n## Education";
    expect(findUnsupportedClaims(cv, analysis, m2, amina, answers).some((c) => /forklift/i.test(c))).toBe(false);
  });
  it("answers survive a re-analysis that renumbers requirements", () => {
    const a: ConfirmedAnswer = { id: "r9", requirement: "Valid forklift licence", answer: "yes", detail: "class G" };
    expect(answerFor({ id: "r6", text: "Valid forklift licence" }, [a])).toBeTruthy();
    expect(answerFor({ id: "r6", text: "Arabic language" }, [a])).toBeUndefined();
  });
});

describe("Scenario D — limited experience is never inflated", () => {
  it("flags a CV that claims more years than the applicant gave", () => {
    const junior = { ...amina, yearsExperience: 1 };
    const m = verifyMapping(aminaRawMatches, analysis, junior);
    const cv = "## Professional Summary\nWarehouse professional with 5 years of experience.\n## Work Experience\n## Education";
    expect(findUnsupportedClaims(cv, analysis, m, junior).some((c) => /5 years/.test(c))).toBe(true);
    expect(tailoringPrompt(analysis, m, [], junior)).toContain("1 years");
  });
});

describe("Scenario E — two applicants, same job, different CV briefs", () => {
  it("builds each brief from that applicant's own evidence", () => {
    const brian = { fullName: "Brian Tester", role: "Warehouse Supervisor", yearsExperience: 6, keySkills: "SAP MM, forklift operation", workHistory: "Bidco Kenya, Warehouse Clerk, 2018-2024, used SAP to post goods receipts, operated forklifts daily", extras: "Forklift licence class G" };
    const brianRaw = { matches: [
      { id: "r5", status: "met", evidence: "used SAP to post goods receipts", reframe: "Posted goods receipts in SAP", question: null },
      { id: "r6", status: "met", evidence: "Forklift licence class G", reframe: null, question: null },
    ] };
    const bA = tailoringPrompt(analysis, verifyMapping(aminaRawMatches, analysis, amina), [], amina);
    const bB = tailoringPrompt(analysis, verifyMapping(brianRaw, analysis, brian), [], brian);
    expect(bA).not.toEqual(bB);
    expect(bA).toContain("led the night shift");
    expect(bB).toContain("used SAP to post goods receipts");
    expect(bA).not.toContain("used SAP to post goods receipts");
  });
});

describe("Scenario F — long job description: prioritised and capped", () => {
  it("keeps must-haves even when the model lists many preferred items first", () => {
    const many = { requirements: [
      ...Array.from({ length: 20 }, (_, i) => ({ text: `Preferred thing ${i}`, category: "experience", importance: "nice", keywords: [] })),
      { text: "Valid forklift licence", category: "licence", importance: "must", keywords: ["forklift"] },
      { text: "Valid forklift licence", category: "licence", importance: "must", keywords: ["forklift"] }, // duplicate
    ] };
    const a = validateAnalysis(many, 7000);
    expect(a.requirements[0].text).toBe("Valid forklift licence");
    expect(a.requirements.filter((r) => r.text === "Valid forklift licence")).toHaveLength(1);
    expect(a.requirements.length).toBeLessThanOrEqual(16);
    expect(a.requirements.map((r) => r.id)).toEqual(a.requirements.map((_, i) => `r${i + 1}`));
  });
  it("flags a too-short job description", () => {
    expect(validateAnalysis({ requirements: [{ text: "Driver", importance: "must" }] }, 60).tooShort).toBe(true);
  });
});

describe("Job Match Report is evidence-based, not keyword-based", () => {
  const m = verifyMapping(aminaRawMatches, analysis, amina);
  it("separates demonstrated from 'mentioned only', and keywords don't raise the score", () => {
    const cvHonest = "## Professional Summary\nInventory management and stock reconciliation; led a night-shift team.\n## Work Experience\nNaivas\n## Education\nKCSE";
    const cvStuffed = cvHonest + "\nSAP ERP forklift licence Arabic";
    const a = buildJobMatchReport(cvHonest, analysis, m);
    const b = buildJobMatchReport(cvStuffed, analysis, m);
    expect(b.score).toBe(a.score);
    expect(b.items.find((i) => i.id === "r5")!.status).toBe("mentioned_only");
    expect(a.items.find((i) => i.id === "r4")!.status).toBe("demonstrated");
    expect(a.items.find((i) => i.id === "r1")!.status).toBe("transferable");
    expect(a.essentials.total).toBe(6);
    expect(a.scoreReasons.join(" ")).toMatch(/essential/);
    expect(a.missing).toEqual(expect.arrayContaining(["Valid forklift licence"]));
  });
  it("score is lower when essentials are missing", () => {
    const strong = verifyMapping({ matches: analysis.requirements.map((r) => ({ id: r.id, status: "met", evidence: "helped manage stock" })) }, analysis, amina);
    expect(buildJobMatchReport("", analysis, strong).score).toBeGreaterThan(buildJobMatchReport("", analysis, m).score);
  });
});

describe("ATS validation", () => {
  it("flags missing headings, tables and keyword stuffing", () => {
    const bad = "Summary\n| a | b | c |\n" + "inventory management ".repeat(7);
    const r = atsLint(bad, analysis);
    expect(r.issues.join(" ")).toMatch(/Professional Summary/);
    expect(r.issues.join(" ")).toMatch(/table/);
    expect(r.issues.join(" ")).toMatch(/stuffing/);
    const good = "## Professional Summary\nx\n## Work Experience\ny\n## Education\nz";
    expect(atsLint(good, analysis).issues).toEqual([]);
  });
});

import { normalizeMatchList } from "../../server/services/writeFromScratch/jd-intelligence";
describe("model answer format variations are read correctly (live-test fix)", () => {
  it("accepts matches/requirements/object-by-id, numeric ids and capitalised statuses", () => {
    const shapes = [
      { matches: [{ id: "r4", status: "Met", evidence: "led the night shift of 5 staff" }] },
      { requirements: [{ requirementId: "4", status: "partly", evidence: "led the night shift of 5 staff" }] },
      { r4: { status: "met", evidence: "led the night shift of 5 staff" } },
      [{ id: "R4", status: "MET", quote: "led the night shift of 5 staff" }],
    ];
    for (const raw of shapes) {
      const m = normalizeMatchList(raw, analysis);
      expect(m.get("r4")).toBeTruthy();
      expect(["met", "transferable"]).toContain(m.get("r4").status);
      const v = verifyMapping(raw, analysis, amina);
      expect(v.find((x) => x.id === "r4")!.status).not.toBe("not_shown");
    }
  });
});

import { reframeIsSupported } from "../../server/services/writeFromScratch/jd-intelligence";
describe("reframes may not add facts (live-test fix)", () => {
  const hay = "led the night shift of 5 staff helped manage stock and did weekly stock counts received and checked deliveries";
  const sup = analysis.requirements.find((r) => r.id === "r4")!; // supervise a team
  const inv = analysis.requirements.find((r) => r.id === "r1")!; // inventory management
  it("drops a reframe that invents training and performance management", () => {
    expect(reframeIsSupported("Led a team, trained staff, and managed performance during night shifts.", sup, hay)).toBe(false);
  });
  it("keeps a reframe that only restates her facts in the employer's language", () => {
    expect(reframeIsSupported("Led a night-shift team of 5 staff.", sup, hay)).toBe(true);
    expect(reframeIsSupported("Supported inventory management, monitored stock movement and kept accurate stock records", inv, hay)).toBe(true);
  });
});

import { stripTemplateLines, buildJdCvPrompt, applicantFacts } from "../../server/services/writeFromScratch/jd-intelligence";
describe("strict job-tailored brief + template cleanup (live-test fixes)", () => {
  it("removes 'Label: Label' lines, [Add …] gaps and notes to the candidate, keeps real details", () => {
    const cv = "# Amina\n## Personal Details\nNationality: Kenyan\nDate of Birth: Date of Birth\nVisa Status: Visa Status\nPassport: Passport Details\nDriving Licence: Kenya forklift class G\nEmail: [Add email]\n\n(Note: The placeholders should be filled in by the candidate.)\n## Education\nKCSE 2019";
    const out = stripTemplateLines(cv);
    expect(out).toContain("Nationality: Kenyan");
    expect(out).toContain("Driving Licence: Kenya forklift class G");
    expect(out).not.toMatch(/Date of Birth|Visa Status|Passport: Passport|\[Add|Note:/);
    expect(out).toContain("KCSE 2019");
  });
  it("the brief forbids backstory, title upgrades and invented duties, and lists only her facts", () => {
    const m = verifyMapping(aminaRawMatches, analysis, amina);
    const p = buildJdCvPrompt(amina, analysis, m, [], "");
    expect(p).toMatch(/No life story, no "I"/);
    expect(p).toMatch(/Keep every job title exactly/);
    expect(p).toMatch(/do not add duties/i);
    expect(p).toContain("Naivas Supermarket, Store Assistant");
    expect(p).not.toMatch(/Open with a specific fact from the candidate's life/);
    expect(applicantFacts(amina, [{ id: "r5", requirement: "Experience with SAP or another ERP", answer: "no", detail: "" }])).toMatch(/does NOT have: Experience with SAP/);
  });
});

describe("years required vs years stated", () => {
  it("a requirement for more years than stated is at most 'related experience'", () => {
    const junior = { ...amina, yearsExperience: 2 };
    const raw = { matches: [{ id: "r2", status: "met", evidence: "received and checked deliveries" }] }; // r2 needs 3 years
    expect(verifyMapping(raw, analysis, junior).find((x) => x.id === "r2")!.status).toBe("transferable");
    expect(verifyMapping(raw, analysis, amina).find((x) => x.id === "r2")!.status).toBe("met"); // 4 ≥ 3
  });
});
