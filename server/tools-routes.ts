// @ts-nocheck
/**
 * Growth Tools Suite — API Routes
 * ATS CV Checker, Job Scam Checker, Visa Sponsorship Jobs, CV Templates
 */
import { Router, Request, Response } from "express";
import multer from "multer";
import { storage } from "./storage";
import { insertJobSchema } from "../shared/schema";
import { openai } from "./lib/openai";
import { extractTextFromBuffer, MIN_CV_LENGTH } from "./utils/extract-text";
import { classifyDocument, checkDocumentType } from "./tools/document-classifier";
import { reportRejection } from "./lib/sentry";
import { pool } from "./db";
import { randomUUID } from "crypto";
import { requireToolCredit, releaseToolCredit } from "./tools/tool-pay";

// ── Multer config (memory storage, 5 MB limit, PDF/DOCX only) ─────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];
    cb(null, allowed.includes(file.mimetype));
  },
});

// ── Multer config for scam checker — accept any image/doc up to 15 MB ────────
const scamUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    // Accept any image type, PDFs, and common document scans
    const isImage = file.mimetype.startsWith("image/");
    const isPdf   = file.mimetype === "application/pdf";
    const isDoc   = [
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ].includes(file.mimetype);
    cb(null, isImage || isPdf || isDoc);
  },
});

// ── Middleware: optional auth tracking ────────────────────────────────────────
// 2026-11 AUTHENTIC DATA POLICY: record a tool use only once the request has
// COMPLETED successfully (2xx), so public activity ("Someone checked their CV
// against ATS filters") and counts never include failed or abandoned attempts.
// `finish` fires once per response, so a request can't be counted twice.
function maybeTrack(toolName: string) {
  return (req: any, res: Response, next: any) => {
    res.once("finish", () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      const userId = req.user?.id ?? null;
      storage.recordToolUsage({ userId, toolName, metadata: null }).catch(() => {});
    });
    next();
  };
}

// ── Scam detection rule engine — weighted regex pattern table ─────────────────
interface ScamPattern {
  pattern: RegExp;
  weight: number;   // contribution to ruleScore (raw, summed then normalised to 100)
  label: string;    // shown in warningSignals
}

const SCAM_PATTERNS: ScamPattern[] = [
  // ── Payment demands ───────────────────────────────────────────────────────────
  { pattern: /western union|money\s*gram|moneygram/i,                          weight: 30, label: "Western Union / MoneyGram payment requested — hallmark of advance-fee fraud" },
  { pattern: /visa processing fee|visa application fee|pay.*visa fee/i,        weight: 28, label: "Visa processing fee demanded — illegal under Kenyan recruitment law" },
  { pattern: /pay upfront|advance fee|advance payment|pay.*before/i,           weight: 27, label: "Upfront advance payment requested — legitimate employers never charge job seekers" },
  { pattern: /registration fee|training fee|clearance fee|medical fee upfront/i, weight: 27, label: "Illegal recruitment fee (registration/training/clearance) detected" },
  { pattern: /send money|money transfer|send.*ksh|send.*kes|pay.*ksh|pay.*kes|mpesa.*payment|m-pesa.*fee/i, weight: 27, label: "M-Pesa / KES money transfer requested before employment" },
  { pattern: /deposit required|security deposit|caution fee|refundable deposit/i, weight: 25, label: "Upfront security deposit / caution fee demanded" },
  { pattern: /easy money|make money fast|guaranteed income|earn millions/i,     weight: 22, label: "Unrealistic income promise — a classic scam lure" },

  // ── Salary / pay red flags ────────────────────────────────────────────────────
  { pattern: /\$\d{2,}[\d,]*k?\s*(?:per month|monthly|\/month|a month)/i,     weight: 15, label: "Suspiciously high monthly salary claim — verify independently" },
  { pattern: /\$\d{4,}\s*(?:weekly|per week|\/week)/i,                         weight: 15, label: "Suspiciously high weekly salary claim" },
  { pattern: /ksh\.?\s*[\d,]{5,}\s*(?:daily|per day|a day)/i,                 weight: 12, label: "Unrealistically high daily KES pay claimed" },
  { pattern: /per day earnings?|part[- ]?time earn|earn from home|earn big/i,  weight:  9, label: "Part-time / work-from-home earnings scheme language detected" },

  // ── Lure tactics ──────────────────────────────────────────────────────────────
  { pattern: /free\s+(?:ticket|flight|accommodation|housing|meals?)/i,         weight: 14, label: '"Free ticket + accommodation" lure — commonly used to trap victims' },
  { pattern: /guaranteed visa|100%\s*(?:visa|job|placement|success)|assured visa/i, weight: 18, label: 'Guaranteed visa / 100% placement promise — impossible to legally guarantee' },
  { pattern: /work from home.*abroad|remote.*overseas.*earn/i,                 weight: 16, label: '"Work from home abroad" — contradictory and suspicious claim' },
  { pattern: /immediate deployment|deploy.*immediately|deployed within \d+\s*days?/i, weight: 11, label: '"Immediate deployment" — not how legitimate licensed overseas hiring works' },

  // ── No-barrier hiring ────────────────────────────────────────────────────────
  { pattern: /no experience required|no experience needed|no cv required|no qualifications/i, weight: 16, label: '"No experience required" — legitimate skilled roles require documented qualifications' },
  { pattern: /no interview|skip.*interview|bypass.*interview|without.*interview/i, weight: 20, label: 'No interview process — every legitimate employer conducts interviews' },

  // ── Urgency / pressure tactics ────────────────────────────────────────────────
  { pattern: /urgent hiring|immediate start|immediate hiring|urgently needed/i, weight: 11, label: 'Urgency hiring pressure — scammers use time pressure to prevent verification' },
  { pattern: /limited slots?|slots? (?:available|remaining)|only \d+ (?:positions?|spots?) left/i, weight: 9, label: 'Artificial scarcity ("limited slots") pressure tactic' },
  { pattern: /apply immediately|respond immediately|reply asap|hurry|closing soon/i, weight: 8, label: 'ASAP / "closing soon" pressure language' },

  // ── Contact & communication red flags ────────────────────────────────────────
  { pattern: /gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|ymail\.com/i,    weight: 13, label: 'Free personal email domain (Gmail/Yahoo/Hotmail) — not a corporate address' },
  { pattern: /whatsapp only|contact.*via whatsapp|apply.*via whatsapp/i,       weight: 14, label: 'WhatsApp-only recruitment — legitimate companies use official business channels' },
  { pattern: /contact only via|respond.*via sms only|sms.*only/i,              weight: 10, label: 'Recruitment restricted to unofficial channels only' },
  { pattern: /\+254[0-9]{9}.*(?:gmail|yahoo|hotmail)/i,                        weight: 22, label: 'Kenyan mobile number combined with free email — classic scam contact pattern' },

  // ── Document & identity risk ──────────────────────────────────────────────────
  { pattern: /send.*(?:passport|national id|id number|bank details|pin number) before|before.*(?:offer|contract)/i, weight: 22, label: 'Requesting sensitive documents before any formal employment offer' },
  { pattern: /no formal contract|without contract|verbal agreement|no written offer/i, weight: 20, label: 'No formal written employment contract mentioned' },
];

// Maximum possible raw score (all patterns match) — used to normalise to 0-100
const MAX_RAW_SCORE = SCAM_PATTERNS.reduce((sum, p) => sum + p.weight, 0);

interface ScamAnalysisResult {
  riskLevel: "low" | "medium" | "high";
  riskScore: number;
  warningSignals: string[];
  recommendations: string[];
  aiVerdict?: "SAFE" | "SUSPICIOUS" | "LIKELY SCAM";
  aiExplanation?: string;
  aiFlags?: string[];
  aiConfidence?: number;
}

function runRuleEngine(text: string): { ruleScore: number; warningSignals: string[] } {
  const warningSignals: string[] = [];
  let rawScore = 0;

  for (const { pattern, weight, label } of SCAM_PATTERNS) {
    if (pattern.test(text)) {
      rawScore += weight;
      // Deduplicate signals with very similar wording
      if (!warningSignals.some((s) => s.slice(0, 30) === label.slice(0, 30))) {
        warningSignals.push(label);
      }
    }
  }

  // Normalise to 0–100: multiplier 4.0 means one high-risk match (weight ≥25) → MEDIUM;
  // two or more high-risk matches → HIGH. Soft-caps at 100.
  const ruleScore = Math.min(100, Math.round((rawScore / MAX_RAW_SCORE) * 100 * 4.0));
  return { ruleScore, warningSignals };
}

async function runAIEngine(text: string): Promise<{
  aiScore: number;
  aiVerdict: "SAFE" | "SUSPICIOUS" | "LIKELY SCAM";
  aiExplanation: string;
  aiFlags: string[];
  aiConfidence: number;
} | null> {
  try {
    const prompt = `You are a fraud detection expert specializing in job scams targeting Kenyan workers seeking overseas employment in UAE, Qatar, Saudi Arabia, UK, Canada, and Malaysia.

Analyze the following job advertisement and determine the likelihood of it being a scam.

Look specifically for:
- Upfront payment requests (visa processing fees, registration fees, training fees, M-Pesa/Western Union/MoneyGram payments)
- Free email domains (Gmail, Yahoo, Hotmail) used as company contact instead of a corporate domain
- WhatsApp-only or SMS-only communication with no official website or business address
- Unrealistic salary figures (e.g. "$10k monthly", very high daily KES pay)
- "Free ticket + accommodation" lures — a common trap to recruit victims
- "Work from home abroad" claims — contradictory and suspicious
- Urgency pressure tactics ("limited slots", "apply immediately", "urgent hiring", "immediate start")
- No interview described, or "no experience required" for skilled overseas roles
- Guaranteed visa or "100% placement" promises — legally impossible to guarantee
- Requesting passports, national IDs, or bank details before any formal offer
- No mention of a formal written employment contract
- Known Kenyan recruitment scam phrases and patterns

Return ONLY valid JSON — no markdown, no explanation outside the JSON:
{
  "risk_score": <integer 0-100>,
  "verdict": "<SAFE|SUSPICIOUS|LIKELY SCAM>",
  "explanation": "<1-2 sentence plain English explanation>",
  "flags": ["<specific flag>", "<specific flag>"],
  "confidence": <integer 0-100>
}

Job Advertisement:
"""
${text.slice(0, 3000)}
"""`;

    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 600,
      temperature: 0.1,
    });

    const raw = response.choices[0]?.message?.content?.trim() ?? "";
    // Strip markdown code fences if present
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
    const parsed = JSON.parse(cleaned);

    return {
      aiScore: Math.min(100, Math.max(0, Number(parsed.risk_score) || 0)),
      aiVerdict: (["SAFE", "SUSPICIOUS", "LIKELY SCAM"].includes(parsed.verdict) ? parsed.verdict : "SUSPICIOUS") as "SAFE" | "SUSPICIOUS" | "LIKELY SCAM",
      aiExplanation: typeof parsed.explanation === "string" ? parsed.explanation : "",
      aiFlags: Array.isArray(parsed.flags) ? parsed.flags.filter((f: any) => typeof f === "string") : [],
      aiConfidence: Math.min(100, Math.max(0, Number(parsed.confidence) || 70)),
    };
  } catch (err: any) {
    console.error("[ScamAI] Failed:", err.message);
    return null;
  }
}

async function analyzeScamHybrid(text: string): Promise<ScamAnalysisResult> {
  const { ruleScore, warningSignals } = runRuleEngine(text);
  const ai = await runAIEngine(text);

  // Hybrid score: rule 40% + AI 60%; fallback to rule-only if AI fails
  const hybridScore = ai
    ? Math.round(ruleScore * 0.4 + ai.aiScore * 0.6)
    : ruleScore;

  const riskScore = Math.min(100, hybridScore);
  const riskLevel: "low" | "medium" | "high" =
    riskScore >= 60 ? "high" : riskScore >= 25 ? "medium" : "low";

  // Merge AI flags into warning signals (deduplicate)
  const allSignals = [...warningSignals];
  if (ai?.aiFlags) {
    for (const f of ai.aiFlags) {
      if (!allSignals.some((s) => s.toLowerCase().includes(f.toLowerCase().slice(0, 20)))) {
        allSignals.push(f);
      }
    }
  }

  const recommendations: string[] = [];
  if (riskLevel === "high") {
    recommendations.push("Do NOT pay any fees — legitimate employers never charge job seekers.");
    recommendations.push("Report this advert to the National Employment Authority (NEA).");
    recommendations.push("Verify the company on NEA's official registry before proceeding.");
    recommendations.push("Block and report the contact number/email to the relevant authority.");
  } else if (riskLevel === "medium") {
    recommendations.push("Proceed with caution — verify the employer's official website and company registration.");
    recommendations.push("Never share personal documents before a formal, signed offer letter.");
    recommendations.push("Cross-check the job on the company's official careers page.");
  } else {
    recommendations.push("This advert shows low risk indicators, but always verify before sharing documents.");
    recommendations.push("Check NEA's registry to confirm the recruiting agency is licensed.");
  }

  return {
    riskLevel,
    riskScore,
    warningSignals: allSignals,
    recommendations,
    ...(ai && {
      aiVerdict: ai.aiVerdict,
      aiExplanation: ai.aiExplanation,
      aiFlags: ai.aiFlags,
      aiConfidence: ai.aiConfidence,
    }),
  };
}

// Kept for backward compatibility — synchronous rule-only (used internally where AI not needed)
function analyzeScam(text: string): ScamAnalysisResult {
  const { ruleScore, warningSignals } = runRuleEngine(text);
  const riskScore = Math.min(100, ruleScore);
  const riskLevel: "low" | "medium" | "high" =
    riskScore >= 60 ? "high" : riskScore >= 25 ? "medium" : "low";
  const recommendations = riskLevel === "high"
    ? ["Do NOT pay any fees.", "Report to NEA.", "Verify company registration."]
    : riskLevel === "medium"
    ? ["Proceed with caution.", "Verify employer website.", "Never pay before a signed offer."]
    : ["Low risk detected — still verify before sharing documents.", "Check NEA registry."];
  return { riskLevel, riskScore, warningSignals, recommendations };
}

// ── CV Template registry ───────────────────────────────────────────────────────
export const CV_TEMPLATES = [
  {
    id: "uk-cv",
    name: "UK CV Template",
    country: "United Kingdom",
    flag: "🇬🇧",
    description: "2-page professional CV format preferred by UK employers and NHS. ATS-optimised.",
    category: "Healthcare & General",
    format: "DOCX",
    fileUrl: null, // served as in-memory generated file
  },
  {
    id: "canada-resume",
    name: "Canada Resume Template",
    country: "Canada",
    flag: "🇨🇦",
    description: "1–2 page resume matching Canadian employer expectations. Suitable for Express Entry applicants.",
    category: "General & Tech",
    format: "DOCX",
    fileUrl: null,
  },
  {
    id: "dubai-cv",
    name: "Dubai / UAE CV Template",
    country: "United Arab Emirates",
    flag: "🇦🇪",
    description: "Gulf-region CV with photo placeholder and objective section. Used across UAE and KSA.",
    category: "Construction, Hospitality & Engineering",
    format: "DOCX",
    fileUrl: null,
  },
  {
    id: "australia-resume",
    name: "Australia Resume Template",
    country: "Australia",
    flag: "🇦🇺",
    description: "Skills-based resume for Australia's skills shortage programs and 482 visa applicants.",
    category: "Healthcare & Trades",
    format: "DOCX",
    fileUrl: null,
  },
];

// Simple DOCX-like text generation for demo (in production, use real templates)
function generateTemplatePlaceholder(template: typeof CV_TEMPLATES[0]): string {
  return `${template.name}
${template.country} — ${template.category}

[FULL NAME]
[Phone] | [Email] | [City, ${template.country}]

PROFESSIONAL SUMMARY
---------------------
Experienced professional seeking opportunities in ${template.country}. 
[Write 2-3 sentences about your background and key strengths.]

WORK EXPERIENCE
---------------
[Job Title] | [Company Name] | [Start Date] – [End Date]
• [Key achievement or responsibility]
• [Key achievement or responsibility]
• [Key achievement or responsibility]

EDUCATION
---------
[Degree] | [Institution] | [Year]

SKILLS
------
• [Skill 1]   • [Skill 2]   • [Skill 3]

REFERENCES
----------
Available upon request.
`;
}

export function registerToolsRoutes(
  app: any,
  isAuthenticated: any,
  isAdmin: any
) {
  // ════════════════════════════════════════════════════════════════════════════
  // STEP 1: ATS CV CHECKER
  // POST /api/tools/ats-check
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/tools/ats-check",
    // 2026-12-09 (Tony): KES 50 per check — one paid credit per check,
    // consumed atomically here (server/tools/tool-pay.ts). Any failure before
    // a result is produced gives the credit back so the visitor can retry.
    requireToolCredit("ats_check"),
    upload.single("cv"),
    maybeTrack("ats_cv_checker"),
    async (req: any, res: Response) => {
      const toolPaymentId: string | undefined = (req as any).toolPaymentId;
      const giveCreditBack = () => { if (toolPaymentId) void releaseToolCredit(toolPaymentId, "ats_check"); };
      try {
        if (!req.file) {
          giveCreditBack();
          return res.status(400).json({ message: "No file uploaded. Please upload a PDF or DOCX." });
        }

        const { text: cvText, method: extractMethod } = await extractTextFromBuffer(
          req.file.buffer,
          req.file.mimetype,
          req.file.originalname,
        );
        console.log(`[ATS Check] Extracted ${cvText.length} chars via ${extractMethod}`);

        // ── Document-type gate ──────────────────────────────────────────────
        // Refuse to analyse a visa / job advert / offer letter as a CV; point
        // the user at the correct tool. Only run when we have enough text to
        // classify (below the floor we fall through to the base64-PDF path
        // which will fail its own sanity checks if the doc isn't a CV).
        if (cvText.trim().length >= 200) {
          const classification = classifyDocument({ text: cvText });
          const wrongDoc = checkDocumentType(classification, "cv");
          // 2026-07: forceAnalyze bypass — user can proceed past wrong-doc
          // detection if they're confident this IS the right document type.
          const forceAnalyzeRaw = (req.body as any)?.forceAnalyze ?? (req.query as any)?.forceAnalyze;
          const forceAnalyze = forceAnalyzeRaw === true || forceAnalyzeRaw === "true" || forceAnalyzeRaw === "1";
          if (wrongDoc && !forceAnalyze) {
            console.log(`[ATS Check] Rejected: detected=${classification.type} conf=${classification.confidence} for "${req.file.originalname}"`);
            giveCreditBack();
            return res.status(422).json(wrongDoc);
          }
        }

        if (cvText.trim().length < MIN_CV_LENGTH) {
          // ── All local extraction methods exhausted ───────────────────────
          // The base64-file GPT-4o path is not supported by all AI proxies and
          // causes "Internal Server Error" responses — use a clear 422 instead.
          console.warn(`[ATS Check] Text extraction failed (method=${extractMethod}) — returning 422`);
          giveCreditBack();
          const { lockedPdfMessage } = await import("./lib/pdf-password");
          const lockedMsg = /^pdf-password-/.test(extractMethod)
            ? "This CV PDF is locked with a password. Open it, use Print → Save as PDF to save an unlocked copy (or upload the Word file), then try again. No charge has been kept."
            : lockedPdfMessage(extractMethod);
          return res.status(422).json({
            message: lockedMsg ??
              "We couldn't extract text from your CV. " +
              "Please ensure it is a text-based PDF (not scanned) or upload a Word (.docx) file instead.",
          });
        }

        // ── Determine if user is logged in for full results gating ────────────
        const isLoggedIn = !!req.user?.id;
        const userId = req.user?.claims?.sub ?? req.user?.id;

        // 2026-12-30 (Tony: "once a CV has been revamped, checking it again
        // must not look like we're stealing"): if this is a CV we revamped —
        // or the ORIGINAL CV we revamped — the KES 50 credit goes back to the
        // customer. They already paid for that work.
        let recognition: import("./lib/cv-fingerprint").RevampRecognition | null = null;
        try {
          const { recogniseRevampedCv } = await import("./lib/cv-fingerprint");
          recognition = await recogniseRevampedCv(cvText, userId ?? null);
        } catch (e: any) {
          console.warn("[ATS Check] revamp recognition failed:", e?.message);
        }
        let freeCheck = false;
        if (recognition && toolPaymentId) {
          freeCheck = await releaseToolCredit(toolPaymentId, "ats_check").catch(() => false);
          console.log(`[ATS Check] Recognised ${recognition.kind} CV from order ${recognition.orderId} (sim ${recognition.similarity}) — credit returned: ${freeCheck}`);
        }

        // 2026-09 (Tony: "CV checker has an issue — make sure any CV, they
        // can see their score"): the gpt-4o analysis below routinely takes
        // 20-35s for the full 20-phase/18-section report. Render's edge
        // proxy kills any request around ~30s regardless of what our own
        // OpenAI SDK timeout is set to — production logs showed roughly
        // 60% of real checks dying to a mystery 502 because of this, and
        // rising. Fix (this is Render's own recommended pattern for exactly
        // this situation): respond immediately with a job id, run the slow
        // analysis in the background, and let the client poll
        // /api/tools/ats-check/status/:jobId for the result instead of
        // holding one long request open.
        const jobId = randomUUID();
        await pool.query(
          `INSERT INTO ats_check_jobs (id, user_id, status) VALUES ($1, $2, 'processing')`,
          [jobId, userId ?? null],
        );
        // Best-effort housekeeping — never blocks the response.
        pool.query(`DELETE FROM ats_check_jobs WHERE created_at < NOW() - INTERVAL '24 hours'`).catch(() => {});

        // 2026-11-30 (CV conversion brief, Part 5): keep the uploaded CV for 7
        // days behind a secret ref so "Revamp my CV" never asks for it again.
        let cvRef: string | null = null;
        try {
          const { createCheck } = await import("./lib/cv-funnel");
          ({ cvRef } = await createCheck({
            id: jobId,
            file: req.file,
            userId: userId ?? null,
            visitorId: (req.body as any)?.visitorId ?? null,
            ip: req.ip,
          }));
        } catch (e: any) {
          console.warn("[ATS Check] cv_checks insert failed (funnel only):", e?.message);
        }

        res.status(202).json({ jobId, status: "processing", cvRef });

        // Everything below runs AFTER the response has already been sent.
        // It writes its outcome to ats_check_jobs instead of to `res`.
        runAtsAnalysis({ jobId, cvText, userId, isLoggedIn, req, paidCheck: Boolean(toolPaymentId), recognition, freeCheck }).catch((err: any) => {
          if (!freeCheck) giveCreditBack();
          import("./lib/cv-funnel").then((m) => m.markCheckError(jobId)).catch(() => {});
          const { message } = categorizeAtsError(err);
          pool.query(
            `UPDATE ats_check_jobs SET status = 'error', error_message = $2, updated_at = NOW() WHERE id = $1`,
            [jobId, message],
          ).catch(() => {});
        });
      } catch (err: any) {
        giveCreditBack();
        const { status, message } = categorizeAtsError(err);
        res.status(status).json({
          message,
          diag: `err:${err?.name ?? "unknown"}${err?.status ? `/${err.status}` : ""}`,
        });
      }
    }
  );

  // ════════════════════════════════════════════════════════════════════════════
  // GET /api/tools/ats-check/status/:jobId
  //
  // 2026-09: the client polls this instead of holding the original POST
  // open — see the long comment above the POST handler for why.
  // ════════════════════════════════════════════════════════════════════════════
  app.get("/api/tools/ats-check/status/:jobId", async (req: any, res: Response) => {
    try {
      const { jobId } = req.params;
      const { rows } = await pool.query(
        `SELECT status, result, error_message FROM ats_check_jobs WHERE id = $1`,
        [jobId],
      );
      const job = rows[0];
      if (!job) {
        return res.status(404).json({ status: "error", message: "We couldn't find that check — please upload your CV again." });
      }
      if (job.status === "processing") {
        return res.json({ status: "processing" });
      }
      if (job.status === "error") {
        return res.json({ status: "error", message: job.error_message ?? "ATS check failed. Please try again." });
      }
      // status === "done" — result already carries the exact shape the
      // client expects (score/grade/locked/report/etc.), same as the old
      // synchronous 200 response used to.
      return res.json({ status: "done", ...(job.result ?? {}) });
    } catch (err: any) {
      console.error("[ATS Check status] error:", err?.message);
      res.status(500).json({ status: "error", message: "Could not check your result right now. Please try again." });
    }
  });

  // 2026-08 (Tony's "free tools broken" report): categorise an ATS-check
  // failure so users see a useful message instead of a generic "please try
  // again" when the real problem is our OpenAI key/billing/timeout. Shared
  // between the synchronous fast-path errors above and the background
  // analysis below so both surfaces stay consistent.
  function categorizeAtsError(err: any): { status: number; message: string } {
    const status = err?.status ?? err?.response?.status;
    const code = err?.code ?? err?.error?.code;
    const name = err?.name;
    console.error(`[ATS Check] status=${status} code=${code} name=${name} msg=${err?.message}`, err?.stack?.split("\n").slice(0, 4).join(" | "));
    if (status === 401 || status === 403) {
      return { status: 503, message: "Our AI service is temporarily offline. Our team has been alerted — please try again in a few minutes." };
    }
    if (status === 429) {
      return { status: 503, message: "Our AI service is at capacity right now. Please wait a minute and try again." };
    }
    if (name === "APIConnectionTimeoutError" || code === "ETIMEDOUT" || /timeout/i.test(err?.message ?? "")) {
      return { status: 504, message: "Analysis is taking longer than usual — the AI service is slow right now. Please try again in a moment." };
    }
    if (/pdf-parse|extract|OCR|tesseract/i.test(err?.message ?? "")) {
      return { status: 422, message: "We couldn't read the text inside your CV. Please try a Word (.docx) file, or ensure the PDF is text-based (not a scanned image)." };
    }
    return { status: 500, message: "ATS check failed. Please try again." };
  }

  // ════════════════════════════════════════════════════════════════════════════
  // Runs the actual gpt-4o analysis in the background (see the POST handler
  // above) and writes the outcome to ats_check_jobs. This is the exact same
  // logic that used to run inline inside the request — only the "where does
  // the result go" part changed (pool.query instead of res.json).
  // ════════════════════════════════════════════════════════════════════════════
  async function runAtsAnalysis({ jobId, cvText, userId, isLoggedIn, req, paidCheck = false, recognition = null, freeCheck = false }: {
    jobId: string;
    cvText: string;
    userId: string | undefined;
    isLoggedIn: boolean;
    req: any;
    /** 2026-12-09: the visitor paid KES 50 for this check → full report, no gate. */
    paidCheck?: boolean;
    /** 2026-12-30: this upload is a CV we revamped (or its original). */
    recognition?: import("./lib/cv-fingerprint").RevampRecognition | null;
    /** 2026-12-30: the KES 50 credit was returned because it's our revamp. */
    freeCheck?: boolean;
  }): Promise<void> {
    // 2026-08 v3.0 (Tony's ATS Career Intelligence Engine spec): replaced
    // the earlier 12-line recruiter prompt with a comprehensive 20-phase
    // analysis emitting an 18-section report. Uses gpt-4o (not mini) for
    // depth. Response shape is backward-compatible — top-level fields
    // stay identical so the existing UI keeps working; new deep analysis
    // lives under `report.*` and is rendered progressively as UI ships.
    const { ATS_ANALYSIS_ENGINE } = await import("./lib/ats-analysis-engine");

    // 2026-08: raised truncation cap 4000 → 12000 chars. Long / technical
    // CVs (e.g. David Gathoni's 5081-char plumbing CV) used to lose
    // content mid-analysis. 12k covers ~99th percentile of real CVs.
    const truncated = cvText.slice(0, 12_000);

    // ── 2026-08 Phase 2 optional inputs — Job Match + Country Readiness ─
    // Accept two optional form fields from the client:
    //   jobDescription: pastes a full JD → engine returns rich report.jobMatch
    //   targetCountry:  ISO name (e.g. "Canada") → engine returns report.countryReadiness
    // Both are OPTIONAL — falls back to the existing general-scan behaviour.
    const jobDescription = String((req.body as any)?.jobDescription ?? "")
      .trim()
      .slice(0, 8000);   // JDs longer than 8k chars are outliers; truncate
    const targetCountry = String((req.body as any)?.targetCountry ?? "")
      .trim()
      .slice(0, 40) || null;

    let userPromptParts = [`Analyse the following CV. Emit the full JSON report per the schema.`];
    if (targetCountry) {
      userPromptParts.push(`\nTARGET COUNTRY: ${targetCountry}\n(Populate report.countryReadiness with a real readinessScore and country-specific improvements. Country conventions live in your systemPrompt.)`);
    }
    if (jobDescription.length >= 40) {
      userPromptParts.push(`\nJOB DESCRIPTION (compare CV against this):\n${jobDescription}\n(Populate report.jobMatch — set to null only if the pasted text is not actually a job description.)`);
    } else {
      userPromptParts.push(`\n(No job description provided — set report.jobMatch to null.)`);
    }
    userPromptParts.push(`\nCV TEXT:\n\n${truncated}`);

    const aiMessages = [
      { role: "system", content: ATS_ANALYSIS_ENGINE },
      { role: "user",   content: userPromptParts.join("\n") },
    ];

    // Force JSON output on the text path so we never have to strip markdown fences.
    // 2026-08: raised max_tokens 800 → 6000 to fit the 18-section report.
    const completionOptions: any = {
      model: "gpt-4o",
      messages: aiMessages,
      // 2026-11: 0 (was 0.3) so the same CV gets the same score every time,
      // and matches the CV Revamp before/after scorer (lib/cv-ai/ats-scorer).
      temperature: 0,
      max_tokens: 6000,
      response_format: { type: "json_object" },
    };

    // 2026-09: now running in the background instead of inline in the HTTP
    // request, so this no longer has to race Render's ~30s proxy timeout.
    // 90s is a generous ceiling for a genuinely stalled upstream.
    const completion = await openai.chat.completions.create(completionOptions, {
      timeout: 90_000,
    } as any);

    let aiResult: any = {};
    try {
      const raw = completion.choices[0]?.message?.content ?? "{}";

      // Strip markdown code fences (GPT often adds these despite "return ONLY JSON")
      const cleaned = raw
        .replace(/^```(?:json)?\s*/im, "")
        .replace(/\s*```\s*$/m, "")
        .trim();

      // Try direct parse first; if that fails, hunt for the first {...} block
      try {
        aiResult = JSON.parse(cleaned);
      } catch {
        const jsonBlock = cleaned.match(/\{[\s\S]*\}/);
        if (jsonBlock) {
          aiResult = JSON.parse(jsonBlock[0]);
        } else {
          throw new Error("No JSON object found in response");
        }
      }

      // Validate the score is a sensible integer 0-100
      if (typeof aiResult.score !== "number") {
        aiResult.score = parseInt(String(aiResult.score ?? "0"), 10) || 0;
      }
      aiResult.score = Math.max(0, Math.min(100, aiResult.score));
      if (!aiResult.grade) aiResult.grade = "Average";

      // 2026-12-21: overall = weighted mean of the ATS sub-scores (the AI's own
      // overall number sat on 78 for most CVs). See server/lib/ats-score.ts.
      try {
        const { overallFromSubscores, gradeForScore } = await import("./lib/ats-score");
        const computed = overallFromSubscores(aiResult.report);
        if (computed !== null) {
          if (computed !== aiResult.score) console.log(`[ATS] Overall from sub-scores: ${computed} (AI said ${aiResult.score})`);
          aiResult.score = computed;
          aiResult.grade = gradeForScore(computed);
          if (aiResult.report?.atsCompatibility) aiResult.report.atsCompatibility.overall = computed;
        }
      } catch (e: any) {
        console.warn("[ATS] sub-score overall failed, keeping AI score:", e?.message);
      }

      console.log(`[ATS] GPT result: score=${aiResult.score} grade=${aiResult.grade} model=gpt-4o`);
    } catch (parseErr) {
      console.error("[ATS] JSON parse failed:", parseErr, "| raw:", completion.choices[0]?.message?.content?.slice(0, 300));
      // A paid check must not end in an empty report — fail so the KES 50
      // credit is given back and the visitor can retry for free.
      if (paidCheck) throw new Error("ATS check failed: the analysis could not be read. Please try again — no charge has been kept.");
      aiResult = {
        score: 0,
        grade: "Average",
        strengths: [],
        weaknesses: ["Could not fully parse your CV — please ensure it is not scanned/image-based"],
        missingKeywords: [],
        suggestions: ["Upload a text-based PDF or DOCX for best results"],
        summary: "CV parsing encountered issues.",
        report: null,  // 2026-08 v3.0: no deep report available when parse failed
      };
    }

    // ── Delivered-CV guarantee ─────────────────────────────────────────
    // If THIS exact CV (or a structurally identical one) was previously
    // delivered to a user via a paid CV service, the score we promised
    // them is binding. Honour it now — overrides the raw AI score so
    // we never tell a customer "the CV we sold you is still bad".
    // Lookup is content-only so it works for any user, even logged-out.
    let deliveryMatch: { deliveredScore: number; deliveredAt: Date; serviceSlug: string; matchType: "exact"|"structural" } | null = null;
    try {
      const { lookupDeliveredCv } = await import("./lib/cv-fingerprint");
      deliveryMatch = await lookupDeliveredCv(cvText);
    } catch (e: any) {
      console.warn("[ATS] Delivered-CV lookup failed:", e?.message);
    }
    // 2026-12-30: the hash misses after a PDF re-export / re-save. When the
    // words are (almost) all the same as the CV we delivered, it IS that CV —
    // show the score we measured for it. A CV the customer has since edited
    // (similarity below 0.97) keeps this run's own score: nothing is inflated.
    if (!deliveryMatch && recognition?.kind === "revamped" && recognition.deliveredScore && recognition.similarity >= 0.97) {
      deliveryMatch = { deliveredScore: recognition.deliveredScore, deliveredAt: recognition.completedAt, serviceSlug: recognition.serviceSlug, matchType: "structural" };
    }
    // 2026-11 (no fake scores): this used to RAISE the score to a promised
    // floor. Now, for the exact CV we delivered, we show the score our engine
    // MEASURED for that same text at delivery — up or down — so the same file
    // never gets two different numbers. Nothing is inflated.
    if (deliveryMatch && deliveryMatch.deliveredScore > 0 && deliveryMatch.deliveredScore !== aiResult.score) {
      console.log(`[ATS] Same delivered CV — showing measured score ${deliveryMatch.deliveredScore} (this run ${aiResult.score}, ${deliveryMatch.serviceSlug}, ${deliveryMatch.matchType})`);
      aiResult.score = deliveryMatch.deliveredScore;
      aiResult.grade = aiResult.score >= 90 ? "Excellent" : aiResult.score >= 80 ? "Good" : aiResult.score >= 65 ? "Average" : aiResult.score >= 50 ? "Below Average" : "Poor";
    }

    // 2026-11-30 (CV conversion brief, Parts 2-4): score band, A/B variant and
    // honest findings (grouped from the REAL weaknesses / missing keywords)
    // for EVERY user — anonymous and free users included — so the results page
    // can say exactly what's wrong and what the revamp fixes.
    let funnel: { band: string; findings: any[]; issuesCount: number; variant: string } | null = null;
    try {
      const { finalizeCheck } = await import("./lib/cv-funnel");
      funnel = await finalizeCheck(jobId, aiResult, { deliveredCv: !!deliveryMatch || recognition?.kind === "revamped", userId: userId ?? null });
    } catch (e: any) {
      console.warn("[ATS] finalizeCheck failed (funnel only):", e?.message);
    }
    const funnelFields = funnel
      ? { checkId: jobId, band: funnel.band, variant: funnel.variant, findings: funnel.findings, issuesCount: funnel.issuesCount }
      : {};

    let finalResult: any;

    // 2026-12-09: a paid (KES 50) check always gets the full report.
    if (paidCheck) {
      if (userId && cvText.trim().length >= MIN_CV_LENGTH) {
        storage.upsertUserCareerProfile(userId, {
          parsedCvText: cvText.slice(0, 12_000),
          cvLastParsed: new Date(),
          atsScore: aiResult.score ?? null,
          atsGrade: aiResult.grade ?? null,
          atsScoredAt: new Date(),
        } as any).catch((err: any) => console.warn("[ATS] Failed to save parsed CV text:", err?.message));
      }
      finalResult = {
        ...aiResult,
        locked: false,
        ...(deliveryMatch ? { deliveredCv: { score: deliveryMatch.deliveredScore, at: deliveryMatch.deliveredAt, slug: deliveryMatch.serviceSlug } } : {}),
      };
    // Gate: unauthenticated users get score + summary only
    } else if (!isLoggedIn) {
      finalResult = {
        score: aiResult.score ?? 0,
        grade: aiResult.grade ?? "N/A",
        summary: aiResult.summary ?? "",
        locked: true,
        message: "Sign in to see your full ATS report including strengths, weaknesses, missing keywords, and suggestions.",
        ...(deliveryMatch ? { deliveredCv: { score: deliveryMatch.deliveredScore, at: deliveryMatch.deliveredAt, slug: deliveryMatch.serviceSlug } } : {}),
      };
    } else {
      // Gate: free-plan users get score + summary + grade only; paid tiers get full report.
      // 2026-06: was strict (basic | pro) check, denying trial/monthly/yearly/pro_referral.
      // Now uses the unified PAID_TIERS allowlist matching server/visa-jobs-routes.ts.
      const atsPlanId = userId ? (await storage.getUserPlan(userId) || "free").toLowerCase() : "free";
      const ATS_PAID_TIERS = new Set(["trial", "basic", "monthly", "yearly", "pro", "pro_referral"]);
      const atsIsPaid = ATS_PAID_TIERS.has(atsPlanId);

      // Persist parsed CV text to career profile (fire-and-forget) so every
      // subsequent application generation has access to the user's real CV content.
      // Only save when we have clean extracted text — not for the base64 GPT path.
      //
      // 2026-09 (Tony: "Nanjila says 68%, the CV checker says 45%"): also save
      // the score/grade here. This is now the ONE place a numeric ATS score is
      // written — Nanjila's chat prompt reads it back instead of guessing her
      // own number, so the two surfaces can never disagree again.
      if (userId && cvText.trim().length >= MIN_CV_LENGTH) {
        storage.upsertUserCareerProfile(userId, {
          parsedCvText: cvText.slice(0, 12_000), // cap at ~12k chars — ample for any CV
          cvLastParsed: new Date(),
          atsScore: aiResult.score ?? null,
          atsGrade: aiResult.grade ?? null,
          atsScoredAt: new Date(),
        } as any).catch((err: any) => {
          console.warn("[ATS] Failed to save parsed CV text:", err?.message);
        });
      }

      if (!atsIsPaid) {
        finalResult = {
          score: aiResult.score ?? 0,
          grade: aiResult.grade ?? "N/A",
          summary: aiResult.summary ?? "",
          strengths: [],
          weaknesses: [],
          missingKeywords: [],
          suggestions: [],
          locked: true,
          planGated: true,
          message: "Upgrade to Basic or Pro to unlock your full ATS report — strengths, weaknesses, missing keywords, and actionable suggestions.",
          ...(deliveryMatch ? { deliveredCv: { score: deliveryMatch.deliveredScore, at: deliveryMatch.deliveredAt, slug: deliveryMatch.serviceSlug } } : {}),
        };
      } else {
        // Trigger CV email drip + funnel tracking for logged-in paid users (fire-and-forget)
        try {
          const webUser = await storage.getUserById(userId!);
          if (webUser?.email) {
            const { scheduleCvEmailSequence } = await import("./cv-email-sequence");
            scheduleCvEmailSequence({
              email:      webUser.email,
              firstName:  webUser.firstName ?? null,
              jobCount:   null,   // ATS endpoint doesn't run job matching
              topCountry: null,
              profession: null,
              topJobs:    [],
            }).catch((err) => reportRejection(err, 'tools-routes'));
          }
          // Track uploaded + analyzed for web flow
          const { trackCvFunnelEvent } = await import("./services/firebaseRtdb");
          trackCvFunnelEvent(userId!, "uploaded", { source: "web" }).catch((err) => reportRejection(err, 'tools-routes'));
          trackCvFunnelEvent(userId!, "analyzed", {
            source: "web",
            atsScore: aiResult.score ?? null,
            atsGrade: aiResult.grade ?? null,
          }).catch((err) => reportRejection(err, 'tools-routes'));
        } catch { /* non-critical */ }

        finalResult = {
          ...aiResult,
          locked: false,
          ...(deliveryMatch ? { deliveredCv: { score: deliveryMatch.deliveredScore, at: deliveryMatch.deliveredAt, slug: deliveryMatch.serviceSlug } } : {}),
        };
      }
    }

    finalResult = { ...finalResult, ...funnelFields };
    if (recognition) {
      finalResult.revampRecognition = {
        kind: recognition.kind,
        revampedAt: recognition.completedAt,
        deliveredScore: recognition.deliveredScore,
        originalScore: recognition.originalScore,
        fixed: recognition.fixed,
        freeCheck,
      };
    }

    await pool.query(
      `UPDATE ats_check_jobs SET status = 'done', result = $2, updated_at = NOW() WHERE id = $1`,
      [jobId, JSON.stringify(finalResult)],
    );
  }

  // ════════════════════════════════════════════════════════════════════════════
  // UTIL: Extract plain text from an uploaded CV file
  // POST /api/util/extract-cv-text
  //
  // 2026-08 (Tony's UX ask): the AutoApply setup form previously required
  // users to paste plain text from their Word/PDF CV. Way too much friction
  // on mobile — most users have PDFs and can't cleanly copy them. This
  // endpoint accepts a PDF/DOCX file and returns { text: string } so the
  // client can upload → auto-populate → user tweaks → submit. Public, no
  // auth, no scoring — just fast text extraction. Uses the same cascade
  // as the ATS checker so all the OCR fallbacks apply.
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/util/extract-cv-text",
    upload.single("cv"),
    async (req: any, res: Response) => {
      try {
        if (!req.file) {
          return res.status(400).json({ message: "No file uploaded. Please upload a PDF or DOCX." });
        }
        const { text, method } = await extractTextFromBuffer(
          req.file.buffer,
          req.file.mimetype,
          req.file.originalname,
        );
        if (!text || text.trim().length < 50) {
          return res.status(422).json({
            message: "We couldn't read enough text from this file. It may be a scanned image PDF. Please upload a text-based PDF or paste manually.",
            text: text ?? "",
            extractMethod: method,
          });
        }
        return res.json({ text: text.trim(), extractMethod: method });
      } catch (err: any) {
        console.error("[extract-cv-text] error:", err?.message);
        return res.status(500).json({ message: "Could not read this file. Please try a different PDF or paste the text manually." });
      }
    },
  );

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 3: JOB SCAM CHECKER
  // POST /api/tools/scam-check
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/tools/scam-check",
    maybeTrack("job_scam_checker"),
    async (req: Request, res: Response) => {
      try {
        const { text } = req.body;
        if (!text || typeof text !== "string" || text.trim().length < 10) {
          return res.status(400).json({ message: "Please paste a job advert (minimum 10 characters)." });
        }
        const result = await analyzeScamHybrid(text.slice(0, 5000));
        res.json(result);
      } catch (err: any) {
        console.error("[ScamCheck]", err.message);
        res.status(500).json({ message: "Scam check failed." });
      }
    }
  );

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 3b: JOB SCAM CHECKER — FILE UPLOAD (image or PDF)
  // POST /api/tools/scam-check-file
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/tools/scam-check-file",
    // Multer error → JSON (prevents "Internal Server Error" plain-text responses)
    (req: any, res: Response, next: any) => {
      scamUpload.single("file")(req, res, (err: any) => {
        if (err) {
          const msg = err.code === "LIMIT_FILE_SIZE"
            ? "File too large — maximum is 15 MB."
            : "Unsupported file type. Please upload an image or PDF.";
          return res.status(400).json({ message: msg });
        }
        next();
      });
    },
    maybeTrack("job_scam_checker"),
    async (req: any, res: Response) => {
      try {
        if (!req.file) {
          return res.status(400).json({ message: "No file uploaded. Please upload an image, screenshot, PDF, or document scan." });
        }

        const { mimetype, buffer } = req.file;
        let extractedText = "";

        // ── PDF / DOCX path ───────────────────────────────────────────────────
        if (
          mimetype === "application/pdf" ||
          mimetype === "application/msword" ||
          mimetype === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ) {
          const extracted = await extractTextFromBuffer(buffer, mimetype).catch(() => ({ text: "", method: "error" }));
          extractedText = extracted.text?.trim() ?? "";
          if (!extractedText || extractedText.length < 10) {
            return res.status(422).json({ message: "Could not read text from this file. Try pasting the text manually." });
          }

        // ── Image path — OpenAI Vision → Tesseract fallback ──────────────────
        } else if (mimetype.startsWith("image/")) {
          // Attempt 1: OpenAI Vision (gpt-4o)
          try {
            const base64    = buffer.toString("base64");
            const safeType  = mimetype.includes("gif") ? "image/gif"
                            : mimetype.includes("png") ? "image/png"
                            : mimetype.includes("webp") ? "image/webp"
                            : "image/jpeg";
            const visionRes = await openai.chat.completions.create({
              model: "gpt-4o",
              messages: [
                {
                  role: "user",
                  content: [
                    {
                      type: "text",
                      text: "Extract ALL visible text from this image exactly as it appears. Include every word, phone number, email, salary, and fee mention. Return only the extracted text with no commentary.",
                    },
                    {
                      type: "image_url",
                      image_url: { url: `data:${safeType};base64,${base64}`, detail: "high" },
                    },
                  ],
                },
              ],
              max_tokens: 2000,
            });
            extractedText = visionRes.choices[0]?.message?.content?.trim() ?? "";
          } catch (visionErr: any) {
            console.warn("[ScamFileCheck] Vision API failed, trying Tesseract:", visionErr.message);
          }

          // Attempt 2: Tesseract OCR fallback
          if (!extractedText || extractedText.length < 10) {
            try {
              const Tesseract = (await import("tesseract.js")).default;
              const { data: { text } } = await Tesseract.recognize(buffer, "eng", { logger: () => {} });
              extractedText = text?.trim() ?? "";
              if (extractedText) console.log("[ScamFileCheck] Tesseract OCR succeeded:", extractedText.length, "chars");
            } catch (ocrErr: any) {
              console.warn("[ScamFileCheck] Tesseract failed:", ocrErr.message);
            }
          }

          if (!extractedText || extractedText.length < 10) {
            return res.status(422).json({
              message: "Could not read text from this image. Make sure the image is clear and contains readable text, or paste the text manually.",
            });
          }
        } else {
          return res.status(415).json({ message: "Unsupported file type. Please upload an image (JPG, PNG, WEBP, screenshot), PDF, or Word document." });
        }

        // ── Document-type gate ──────────────────────────────────────────────
        // Refuse to analyse a CV / visa / offer letter as a job advert;
        // point the user at the correct tool. Only when we have enough text
        // to classify meaningfully.
        if (extractedText.trim().length >= 150) {
          const classification = classifyDocument({ text: extractedText });
          const wrongDoc = checkDocumentType(classification, "job_advert");
          // 2026-07: forceAnalyze bypass
          const forceAnalyzeJARaw = (req.body as any)?.forceAnalyze ?? (req.query as any)?.forceAnalyze;
          const forceAnalyzeJA = forceAnalyzeJARaw === true || forceAnalyzeJARaw === "true" || forceAnalyzeJARaw === "1";
          if (wrongDoc && !forceAnalyzeJA) {
            console.log(`[ScamFileCheck] Rejected: detected=${classification.type} conf=${classification.confidence}`);
            return res.status(422).json(wrongDoc);
          }
        }

        const result = await analyzeScamHybrid(extractedText.slice(0, 5000));
        res.json({ ...result, extractedText: extractedText.slice(0, 3000) });
      } catch (err: any) {
        console.error("[ScamFileCheck]", err.message);
        res.status(500).json({ message: "File analysis failed. Please try pasting the text manually." });
      }
    }
  );

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 3c: SCAM CHECKER USER FEEDBACK
  // POST /api/tools/scam-feedback
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/tools/scam-feedback",
    async (req: any, res: Response) => {
      try {
        const { reportId, wasScam, advertText } = req.body;
        if (typeof wasScam !== "boolean") {
          return res.status(400).json({ message: "wasScam must be a boolean." });
        }
        // If user confirms it was a scam, create a scam report entry
        if (wasScam && advertText && typeof advertText === "string") {
          try {
            await storage.createScamReport({
              agencyName: "Unknown — reported via Scam Checker",
              description: `[Scam Checker feedback]\n\n${advertText.slice(0, 1800)}`,
              reportedBy: req.user?.id ?? null,
              status: "pending",
            } as any);
          } catch (_e) {
            // Silently continue — feedback stored even if report creation fails
          }
        }
        res.json({ success: true });
      } catch (err: any) {
        res.status(500).json({ message: "Could not save feedback." });
      }
    }
  );

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 6: AI JOB APPLICATION ASSISTANT
  // POST /api/tools/job-assistant
  // Free users: 1 generation. Premium (paid): unlimited.
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/tools/job-assistant",
    upload.single("cv"),
    maybeTrack("job_assistant"),
    async (req: any, res: Response) => {
      try {
        const userId: string | null = req.user?.id ?? null;

        if (!userId) {
          return res.status(401).json({
            locked: true,
            message: "Sign in to use the AI Job Application Assistant.",
          });
        }

        const usageCount = await storage.getUserToolUsageCount(userId, "job_assistant");
        // 2026-07 LEAK FIX: userHasSuccessfulPayment returned true for ANY
        // historical successful payment. So a user who paid KES 99 for a 1-day
        // trial six months ago (or KES 300 for a single Write-from-Scratch doc)
        // was getting unlimited AI generations forever. Now uses the same
        // fresh, expiry-aware plan check as requireAnyPaidPlan.
        const currentPlan = await storage.getUserPlan(userId);
        const PAID_PLANS = new Set(["trial", "monthly", "pro", "pro_referral", "basic", "yearly"]);
        const isPremium = PAID_PLANS.has(currentPlan);

        if (usageCount >= 1 && !isPremium) {
          return res.status(402).json({
            locked: true,
            upgradeRequired: true,
            usageCount,
            message:
              "You've used your 1 free generation. Upgrade to WorkAbroad Hub Premium for unlimited AI-powered applications.",
          });
        }

        let cvText = "";
        if (req.file) {
          if (req.file.mimetype === "application/pdf") {
            const { PDFParse } = await import("pdf-parse") as any;
            const parser = new PDFParse({ data: new Uint8Array(req.file.buffer), verbosity: 0 });
            const parsed = await parser.getText();
            cvText = parsed.text;
          } else {
            const mammoth = await import("mammoth");
            const result = await mammoth.extractRawText({ buffer: req.file.buffer });
            cvText = result.value;
          }
        } else if (typeof req.body.cvText === "string") {
          cvText = req.body.cvText;
        }

        const jobDescription: string = req.body.jobDescription ?? "";
        const toolType: string = req.body.toolType ?? "cover_letter";

        if (!jobDescription || jobDescription.trim().length < 30) {
          return res.status(400).json({
            message: "Please paste a job description (minimum 30 characters).",
          });
        }
        if (!cvText || cvText.trim().length < 50) {
          return res.status(400).json({
            message: "Please upload your CV or paste CV text (minimum 50 characters).",
          });
        }

        const truncatedCv = cvText.slice(0, 3000);
        const truncatedJd = jobDescription.slice(0, 2000);

        type ToolType = "cover_letter" | "cv_optimize" | "application_answers";
        const PROMPTS: Record<ToolType, { system: string; user: string }> = {
          cover_letter: {
            system: `You are a professional career advisor specialising in overseas job applications for East African professionals.
Write a tailored, compelling cover letter for the job using the candidate's CV.
The letter must be professional, specific to the role and company, highlight quantified achievements, use a formal letter structure, and be suitable for international employers.
Return ONLY this JSON (no markdown): { "content": "<full cover letter text with paragraphs separated by \\n\\n>", "suggestions": ["<personalisation tip>", "<follow-up tip>", "<formatting tip>"] }`,
            user: `Candidate CV:\n${truncatedCv}\n\nJob Description:\n${truncatedJd}`,
          },
          cv_optimize: {
            system: `You are an expert CV writer and ATS specialist helping overseas job seekers.
Rewrite the candidate's CV to match the job description using ATS-friendly keywords, strong action verbs, and quantified achievements.
Preserve all factual experience and qualifications — do not fabricate anything.
Return ONLY this JSON (no markdown): { "content": "<full rewritten CV text with sections separated by \\n\\n>", "suggestions": ["<keyword tip>", "<formatting tip>", "<content improvement>"] }`,
            user: `Candidate CV:\n${truncatedCv}\n\nTarget Job Description:\n${truncatedJd}`,
          },
          application_answers: {
            system: `You are a career coach helping overseas job seekers craft honest, compelling application answers.
Based on the CV and job description, write strong answers to these common questions:
1. Why do you want this role?
2. What makes you the best candidate?
3. Describe a relevant achievement using the STAR method.
4. Why are you looking to work overseas?
5. What are your salary expectations?
Return ONLY this JSON (no markdown): { "content": "<numbered Q&A with each question and answer, sections separated by \\n\\n>", "suggestions": ["<tone tip>", "<STAR method tip>", "<salary negotiation tip>"] }`,
            user: `Candidate CV:\n${truncatedCv}\n\nJob Description:\n${truncatedJd}`,
          },
        };

        const validTypes: ToolType[] = ["cover_letter", "cv_optimize", "application_answers"];
        const selectedType: ToolType = validTypes.includes(toolType as ToolType)
          ? (toolType as ToolType)
          : "cover_letter";
        const prompt = PROMPTS[selectedType];

        const completion = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
          temperature: 0.4,
          max_tokens: 1600,
        });

        let aiResult: { content: string; suggestions: string[] } = { content: "", suggestions: [] };
        try {
          const raw = completion.choices[0]?.message?.content ?? "{}";
          aiResult = JSON.parse(raw);
        } catch {
          aiResult = {
            content: completion.choices[0]?.message?.content ?? "Generation failed. Please try again.",
            suggestions: ["Review and personalise the content before submitting."],
          };
        }

        await storage.recordToolUsage({
          userId,
          toolName: "job_assistant",
          metadata: { toolType: selectedType },
        });

        return res.json({
          content: aiResult.content ?? "",
          suggestions: aiResult.suggestions ?? [],
          toolType: selectedType,
          usageCount: usageCount + 1,
          isPremium,
        });
      } catch (err: any) {
        console.error("[Job Assistant]", err.message);
        res.status(500).json({ message: "AI generation failed. Please try again." });
      }
    }
  );

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 4: VISA SPONSORSHIP JOBS
  // GET /api/jobs/sponsorship
  // ════════════════════════════════════════════════════════════════════════════
  app.get("/api/jobs/sponsorship", async (req: Request, res: Response) => {
    try {
      const { country, category } = req.query as Record<string, string>;
      const jobs = await storage.getVisaJobs({ country, category });
      res.json(jobs);
    } catch (err: any) {
      res.status(500).json({ message: "Failed to fetch jobs." });
    }
  });

  // Admin: create job listing
  app.post("/api/admin/jobs", isAuthenticated, isAdmin, async (req: Request, res: Response) => {
    try {
      const data = insertJobSchema.parse(req.body);
      const job = await storage.createJob(data);
      res.status(201).json(job);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // Admin: update job listing
  app.patch("/api/admin/jobs/:id", isAuthenticated, isAdmin, async (req: Request, res: Response) => {
    try {
      const job = await storage.updateJob(req.params.id, req.body);
      res.json(job);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // Admin: delete job listing
  app.delete("/api/admin/jobs/:id", isAuthenticated, isAdmin, async (req: Request, res: Response) => {
    try {
      await storage.deleteJob(req.params.id);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 5: CV TEMPLATES
  // GET /api/templates
  // GET /api/templates/download/:templateId
  // ════════════════════════════════════════════════════════════════════════════
  app.get("/api/templates", (_req: Request, res: Response) => {
    res.json(CV_TEMPLATES.map(({ fileUrl: _, ...t }) => t));
  });

  app.get("/api/templates/download/:templateId", async (req: any, res: Response) => {
    try {
      const template = CV_TEMPLATES.find((t) => t.id === req.params.templateId);
      if (!template) return res.status(404).json({ message: "Template not found." });

      // Track download (Step 5 & 6)
      const userId = req.user?.id ?? null;
      await storage.recordTemplateDownload({ templateId: template.id, userId }).catch((err) => reportRejection(err, 'tools-routes'));
      await storage.recordToolUsage({ userId, toolName: "cv_templates", metadata: { templateId: template.id } }).catch((err) => reportRejection(err, 'tools-routes'));

      // Serve plain-text CV skeleton as downloadable file
      const content = generateTemplatePlaceholder(template);
      const filename = `${template.id}.txt`;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err: any) {
      res.status(500).json({ message: "Download failed." });
    }
  });

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 7b: AI JOB MATCHING — FILE UPLOAD VARIANT
  // POST /api/jobs/match-upload
  // Auth required. Accepts multipart/form-data with field "cv" (PDF or DOCX).
  // Server extracts text from the file via extractTextFromBuffer and then
  // runs the same matching logic as /api/jobs/match. Lets users upload from
  // their phone/laptop instead of pasting CV text.
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/jobs/match-upload",
    isAuthenticated,
    (req: any, res: Response, next: any) => {
      upload.single("cv")(req, res, (err: any) => {
        if (err) {
          if (err.code === "LIMIT_FILE_SIZE") {
            return res.status(413).json({ message: "File too large. CV must be under 5 MB." });
          }
          console.error("[job_match_upload] multer error:", err?.code, err?.message);
          return res.status(400).json({ message: err?.message ?? "Upload failed." });
        }
        next();
      });
    },
    async (req: any, res: Response) => {
      try {
        const matchUserId = req.user?.claims?.sub ?? req.user?.id;
        if (!matchUserId) return res.status(401).json({ message: "Unauthorised" });

        const matchPlanId = (await storage.getUserPlan(matchUserId) || "free").toLowerCase();
        if (matchPlanId === "free") {
          return res.status(403).json({
            message: "AI Job Matching is available on Basic and Pro plans. Upgrade to find the best overseas jobs for your profile.",
            upgradeRequired: true,
          });
        }

        if (!req.file || !req.file.buffer) {
          return res.status(400).json({ message: "No CV file received. Please pick a PDF or Word (.docx) file." });
        }

        console.log("[job_match_upload] userId=" + matchUserId + " fileName=" + req.file.originalname + " size=" + req.file.size + "B mime=" + req.file.mimetype);

        const extracted: any = await extractTextFromBuffer(req.file.buffer, req.file.mimetype, req.file.originalname).catch((e: any) => {
          console.error("[job_match_upload] extract error:", e?.message);
          return { text: "", method: "error" };
        });
        const cvTextU = extracted?.text || "";
        const extractMethod = extracted?.method || "unknown";
        if (!cvTextU || cvTextU.trim().length < MIN_CV_LENGTH) {
          console.warn("[job_match_upload] extracted only " + cvTextU.trim().length + " chars (method=" + extractMethod + ")");
          return res.status(422).json({
            message: "We couldn't read enough text from your CV. Try a different file (text-based PDF or .docx) or paste the text instead.",
          });
        }

        const matchModule = await import("./services/jobMatchingService");
        const matchesUp = await matchModule.getJobMatches(cvTextU.slice(0, 5000));

        await storage
          .recordToolUsage({
            userId: matchUserId,
            toolName: "job_match_upload",
            metadata: { matchCount: matchesUp.length, extractMethod, fileName: req.file.originalname },
          })
          .catch((e: any) => { console.warn("[job_match_upload] usage record:", e?.message); });

        return res.json({ jobs: matchesUp, totalJobs: matchesUp.length });
      } catch (err: any) {
        console.error("[job_match_upload] handler error:", err?.message, err?.stack);
        return res.status(500).json({ message: "We couldn't process your CV. Please try again." });
      }
    },
  );

  // ════════════════════════════════════════════════════════════════════════════
  // STEP 7: AI JOB MATCHING — PASTE TEXT VARIANT
  // POST /api/jobs/match
  // ════════════════════════════════════════════════════════════════════════════
  app.post(
    "/api/jobs/match",
    isAuthenticated,
    async (req: any, res: Response) => {
      try {
        const matchUserId = req.user?.claims?.sub ?? req.user?.id;
        if (!matchUserId) return res.status(401).json({ message: "Unauthorised" });

        const matchPlanId = (await storage.getUserPlan(matchUserId) || "free").toLowerCase();
        if (matchPlanId === "free") {
          return res.status(403).json({
            message: "AI Job Matching is available on Basic and Pro plans. Upgrade to find the best overseas jobs for your profile.",
            upgradeRequired: true,
          });
         }

        const { cvText } = req.body;

        if (!cvText || typeof cvText !== "string" || cvText.trim().length < 50) {
          return res.status(400).json({
            message: "Please paste your CV text (minimum 50 characters).",
          });
        }

        const { getJobMatches } = await import("./services/jobMatchingService");
        const matches = await getJobMatches(cvText.slice(0, 5000));

        await storage
          .recordToolUsage({
            userId: req.user?.id ?? null,
            toolName: "job_match",
            metadata: { matchCount: matches.length },
          })
          .catch((err) => reportRejection(err, 'tools-routes'));

        return res.json({
          jobs: matches,
          totalJobs: matches.length,
        });
      } catch (err: any) {
      res.status(500).json({ message: "Failed to fetch tools analytics." });
    }
  });
}
