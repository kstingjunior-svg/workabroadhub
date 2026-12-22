/**
 * Write-from-Scratch generator.
 *
 * Given a doc type and the user's short-form input, produces a plain-text
 * body ready to hand to server/services/document-renderer.ts for .docx or
 * .pdf conversion.
 *
 * Design notes:
 * - We use askGPT() (server/lib/openai.ts) which is the existing wrapper
 *   already used by CV Checker, offer-letter screener, and other AI tools.
 *   Consistent temperature (0.4) keeps output stable across regenerations.
 * - Errors from OpenAI are caught + surfaced with a friendly message so the
 *   route layer can save error_message on the draft row without leaking the
 *   OpenAI error shape to the client.
 */

import { askGPT } from "../../lib/openai";
import { cleanPlaceholders } from "../../lib/document-placeholders";
import { stripAiTells } from "../../ai/human-voice";
import {
  buildCvPrompt,
  buildCoverLetterPrompt,
  buildRecruitmentCvPrompt,
  buildReferenceLetterPrompt,
  type CvInput,
  type CoverLetterInput,
  type RecruitmentCvInput,
  type ReferenceLetterInput,
} from "./prompts";
import { tailoringBlock } from "./job-match";
import type { JobMatchReport, JobAnalysis, RequirementMatch } from "./jd-intelligence";

export type WriteFromScratchDocType =
  | "cv"
  | "cover_letter"
  | "recruitment_cv"
  | "reference_letter";

export type WriteFromScratchInput =
  | { docType: "cv"; input: CvInput }
  | { docType: "cover_letter"; input: CoverLetterInput }
  | { docType: "recruitment_cv"; input: RecruitmentCvInput }
  | { docType: "reference_letter"; input: ReferenceLetterInput };

export interface GenerationResult {
  body: string;             // plain text, "# " / "## " heading markers
  title: string;            // used as the docx/pdf filename
  wordCount: number;
  /** 2026-12-22: present when the CV was tailored to a job description. */
  matchReport?: JobMatchReport;
  intelligence?: { analysis: JobAnalysis; matches: RequirementMatch[] };
}

const SYSTEM_WRITER = "You are a senior international recruiter and professional CV writer with 15+ years placing candidates in the UK, Europe, North America, Australia and the Gulf. You write polished, complete, employer-ready documents in current hiring conventions. You never leave template gaps or placeholders and never invent facts.";

/**
 * 2026-12-22 (Tony's JD-based CV brief): when a job description is supplied for
 * a CV / recruitment CV / cover letter, run the job-intelligence stages first
 * (analyse job → map applicant evidence → build a truthful brief), then check
 * the generated document for unsupported claims (one correction pass) and ATS
 * layout, and build an evidence-based Job Match Report.
 * Returns null when there is no job description (old path is used unchanged).
 */
async function generateWithJobIntelligence(request: WriteFromScratchInput): Promise<GenerationResult | null> {
  if (request.docType === "reference_letter") return null;
  const input: any = request.input;
  const jd = String(input?.jobDescription ?? "").trim();
  if (jd.length < 80) return null;
  // Release switch: the new engine runs for requests from the new page
  // (input.jobIntelligence === true) or for everyone once WFS_JD_INTELLIGENCE=1.
  if (input?.jobIntelligence !== true && process.env.WFS_JD_INTELLIGENCE !== "1") return null;
  const ji = await import("./jd-intelligence");
  const answers = ji.sanitizeAnswers(input?.confirmedAnswers);
  let analysis: JobAnalysis, matches: RequirementMatch[];
  try {
    analysis = await ji.analyzeJob(jd);
    matches = await ji.mapApplicant(analysis, input, answers);
  } catch (err: any) {
    console.warn("[write-from-scratch] job intelligence failed — using basic tailoring:", err?.message);
    return null;
  }
  if (!analysis.requirements.length) return null;

  let prompt: string;
  if (request.docType === "cover_letter") {
    const work = input?.workHistory ? `\n\nWORK HISTORY (from user, use these real employers and roles; do not add others):\n${String(input.workHistory).slice(0, 3000)}` : "";
    prompt = `${basePromptFor(request)}${work}\n\nTHE APPLICANT'S FACTS (the only facts you may use):\n${ji.applicantFacts(input, answers)}\n\n${ji.tailoringPrompt(analysis, matches, answers, input)}\n\nNo invented duties, numbers or life story. Output the document only.`;
  } else {
    const { countryConventionsBlock } = await import("../../lib/country-cv-conventions");
    const country = request.docType === "recruitment_cv" ? input.destinationCountry : input.targetCountry;
    prompt = ji.buildJdCvPrompt(input, analysis, matches, answers, countryConventionsBlock(country, "cv"));
  }
  const write = async (p: string) => ji.stripTemplateLines(cleanPlaceholders(stripAiTells((await askGPT(p, { model: "gpt-4o", temperature: 0.2, maxTokens: 3400, system: SYSTEM_WRITER })).trim())).text);

  let body = await write(prompt);
  // Independent fact-check: a second reader lists anything the applicant didn't say.
  try {
    const unsupported = await ji.factCheckCv(body, input, answers);
    if (unsupported.length) {
      console.warn(`[write-from-scratch] fact-check found ${unsupported.length} unsupported statement(s); correcting`);
      body = await write(`${prompt}\n\nFACT-CHECK CORRECTION — a reviewer found these statements in your previous draft are NOT supported by the applicant's facts. Rewrite the CV so none of them appear (reword to only what the facts say, or remove):\n${unsupported.map((u) => `- "${u.text}" (${u.reason})`).join("\n")}`);
    }
  } catch (err: any) {
    console.warn("[write-from-scratch] fact-check failed (continuing with code checks):", err?.message);
  }
  // Quality control: never ship a claim the applicant didn't make.
  let claims = ji.findUnsupportedClaims(body, analysis, matches, input, answers);
  if (claims.length) {
    console.warn(`[write-from-scratch] unsupported claims, correcting: ${claims.join(" | ")}`);
    body = await write(`${prompt}\n\nCORRECTION: your previous draft claimed things the applicant never stated: ${claims.join("; ")}. Write the document again WITHOUT these claims (do not mention them at all).`);
    claims = ji.findUnsupportedClaims(body, analysis, matches, input, answers);
    if (claims.length) console.warn(`[write-from-scratch] claims still present after correction: ${claims.join(" | ")}`);
  }
  if (request.docType !== "cover_letter") {
    const lint = ji.atsLint(body, analysis);
    if (lint.issues.some((i) => /Missing a|stuffing|table/.test(i))) {
      body = await write(`${prompt}\n\nATS FIX: ${lint.issues.join("; ")}. Fix these while keeping every fact.`);
    }
  }
  if (!body || body.length < 40) throw new WriteFromScratchGenerationError("The AI returned an empty document. Please try again.", "EMPTY_OUTPUT");
  const matchReport = ji.buildJobMatchReport(body, analysis, matches);
  const remaining = ji.findUnsupportedClaims(body, analysis, matches, input, answers);
  if (remaining.length) matchReport.recommendations.unshift(`Please check these lines before sending — they are not backed by your details: ${remaining.join(", ")}.`);
  return { body, title: buildTitleFor(request), wordCount: body.split(/\s+/).filter(Boolean).length, matchReport, intelligence: { analysis, matches } };
}

export class WriteFromScratchGenerationError extends Error {
  constructor(message: string, public code: string) {
    super(message);
    this.name = "WriteFromScratchGenerationError";
  }
}

export async function generateDocument(
  request: WriteFromScratchInput,
): Promise<GenerationResult> {
  // 2026-12-22: job-description intelligence path (falls back to the classic path).
  try {
    const smart = await generateWithJobIntelligence(request);
    if (smart) return smart;
  } catch (err: any) {
    if (err instanceof WriteFromScratchGenerationError) throw err;
    console.warn("[write-from-scratch] smart path failed, using classic:", err?.message);
  }

  const prompt = buildPromptFor(request);

  let body: string;
  try {
    // 2026-07: stripAiTells scrubs em-dashes, "delve into", "leverage",
    // "Furthermore", and the marketing filler GPT still slips in even
    // when told not to. Post-processor is deliberately lightweight so
    // it can't damage user-supplied specifics.
    // 2026-11-30 (Tony: "high-end, professional documents"): paid documents
    // are written by gpt-4o (was gpt-4o-mini), as a senior recruiter, and
    // every template gap ("[Add employer]", "[Dates]"…) is stripped before
    // delivery — 23 of 27 recent CVs had shipped with them.
    const raw = await askGPT(prompt, {
      model: "gpt-4o",
      temperature: 0.45,
      maxTokens: 3000,
      system: SYSTEM_WRITER,
    });
    body = cleanPlaceholders(stripAiTells(raw.trim())).text;
  } catch (err: any) {
    // OpenAI errors have distinctive shapes; boil them down to friendly codes.
    const msg = String(err?.message ?? err ?? "");
    if (/rate.?limit|429/i.test(msg)) {
      throw new WriteFromScratchGenerationError(
        "The AI is temporarily rate-limited. Please try again in a minute.",
        "RATE_LIMIT",
      );
    }
    if (/timeout|timed out|network/i.test(msg)) {
      throw new WriteFromScratchGenerationError(
        "The AI didn't respond in time. Please try again.",
        "TIMEOUT",
      );
    }
    if (/auth|invalid.?key|401/i.test(msg)) {
      throw new WriteFromScratchGenerationError(
        "The AI service is not configured. Support has been notified.",
        "AUTH",
      );
    }
    throw new WriteFromScratchGenerationError(
      "The AI could not generate this document right now. Please try again.",
      "UNKNOWN",
    );
  }

  if (!body || body.length < 40) {
    // Empty / near-empty output is a silent failure mode of gpt-4o-mini.
    throw new WriteFromScratchGenerationError(
      "The AI returned an empty document. Please try again.",
      "EMPTY_OUTPUT",
    );
  }

  const title = buildTitleFor(request);
  return {
    body,
    title,
    wordCount: body.split(/\s+/).filter(Boolean).length,
  };
}

function buildPromptFor(request: WriteFromScratchInput): string {
  // 2026-11: job-description tailoring + real work history (CV, recruitment CV, cover letter).
  if (request.docType !== "reference_letter") {
    const extra = tailoringBlock(request.input as any);
    if (extra) return `${basePromptFor(request)}${extra}\n\nFollow the tailoring rules above. Output the document only.`;
  }
  return basePromptFor(request);
}

function basePromptFor(request: WriteFromScratchInput): string {
  switch (request.docType) {
    case "cv":
      return buildCvPrompt(request.input);
    case "cover_letter":
      return buildCoverLetterPrompt(request.input);
    case "recruitment_cv":
      return buildRecruitmentCvPrompt(request.input);
    case "reference_letter":
      return buildReferenceLetterPrompt(request.input);
  }
}

function buildTitleFor(request: WriteFromScratchInput): string {
  const safe = (s: string) =>
    s.replace(/[^a-zA-Z0-9\-_\s]/g, "").trim().replace(/\s+/g, "_");
  switch (request.docType) {
    case "cv":
      return `CV_${safe(request.input.fullName)}`;
    case "cover_letter": {
      const emp = request.input.employerName;
      return `Cover_Letter_${safe(request.input.fullName)}${emp ? "_" + safe(emp) : ""}`;
    }
    case "recruitment_cv":
      return `Recruitment_CV_${safe(request.input.fullName)}_${safe(request.input.destinationCountry)}`;
    case "reference_letter":
      return `Reference_Letter_${safe(request.input.candidateName)}`;
  }
}
