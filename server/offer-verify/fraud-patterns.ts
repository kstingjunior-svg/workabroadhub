/**
 * fraud-patterns.ts — universal + country-general offer-letter fraud detection.
 *
 * The analyzer runs every extracted field through these detectors. Each detector
 * returns a finding with severity ("hard" / "soft" / "info") and a human
 * explanation the user can read + act on.
 *
 * Sources: Kenya MFA overseas-jobs scam registry (2026), UK Home Office
 * modern-slavery indicators, MOHRE fraud advisories, IOM anti-trafficking
 * red-flag list. Cross-checked with real complaints Tony has received.
 */

export interface ExtractedOfferFields {
  employerName?: string | null;
  companyRegistrationNumber?: string | null;
  companyAddress?: string | null;
  country?: string | null;
  jobTitle?: string | null;
  salaryText?: string | null;
  /** Salary parsed into a monthly gross figure in local currency. */
  salaryMonthly?: number | null;
  currency?: string | null;
  workingHours?: string | null;
  benefits?: string[];
  accommodation?: string | null;
  medicalInsurance?: string | null;
  visaSponsorship?: string | null;
  probationPeriod?: string | null;
  contractDuration?: string | null;
  leaveDays?: string | null;
  reportingManager?: string | null;
  startDate?: string | null;
  workLocation?: string | null;
  recruitmentAgency?: string | null;
  recruiterName?: string | null;
  recruiterEmail?: string | null;
  recruiterPhone?: string | null;
  companyWebsite?: string | null;
  hasSignature?: boolean;
  hasStamp?: boolean;
  hasLetterhead?: boolean;
  dateIssued?: string | null;
  referenceNumber?: string | null;
  /** Raw text extracted from the letter — used for keyword scanning. */
  fullText?: string | null;
}

export interface FraudFinding {
  id: string;
  label: string;
  severity: "hard" | "soft" | "info";
  detail: string;
  /** How the user can independently verify or address this specific concern. */
  actionable?: string;
}

// ── Universal detectors — run against every letter ───────────────────

/**
 * Free / disposable email domains — legitimate employers should almost never
 * use these for HR communication. Rare exceptions (micro-businesses) are
 * flagged as "soft" not "hard".
 */
const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "yahoo.co.in",
  "hotmail.com", "outlook.com", "live.com", "aol.com", "icloud.com",
  "protonmail.com", "proton.me", "yandex.com", "mail.com", "zoho.com",
  // Common disposable / one-time providers
  "10minutemail.com", "guerrillamail.com", "mailinator.com", "temp-mail.org",
  "tempmail.com", "throwawaymail.com",
]);

/**
 * Phrases that strongly indicate an advance-fee / recruitment-fee scam.
 * Case-insensitive substring match against the letter's full text.
 */
const UPFRONT_FEE_PHRASES = [
  "visa fee",
  "visa processing fee",
  "processing fee",
  "medical fee",
  "medical clearance fee",
  "training fee",
  "orientation fee",
  "registration fee",
  "recruitment fee",
  "agency fee",
  "placement fee",
  "administrative fee",
  "security deposit",
  "refundable deposit",
  "advance payment",
  "wire the amount",
  "western union",
  "moneygram",
  "bitcoin",
  "cryptocurrency",
  "usdt",
  "kes only",           // asking for KES (payment sent from Kenya) for overseas fee
];

/**
 * Phrases that promise unrealistic outcomes — hallmark of overseas job scams
 * targeting Kenyan workers.
 */
const OVERPROMISE_PHRASES = [
  "guaranteed permanent residency",
  "guaranteed pr",
  "citizenship guaranteed",
  "no interview required",
  "no experience needed",
  "hire immediately",
  "start next week",
  "start immediately",
  "unlimited overtime pay",
  "double salary",
  "salary + tips + commission",
  "no qualifications required",
];

/**
 * 2026-12-21 audit: the phrase lists above only matched exact wording, so
 * "No interview needed", "100% guaranteed visa" and "only 3 slots left" were
 * missed. These patterns catch the common variations.
 */
const OVERPROMISE_PATTERNS: RegExp[] = [
  /\bguaranteed\s+(?:visa|job|jobs|employment|placement|work\s*permit|pr\b|permanent\s+residency|residency|citizenship)/,
  /\b(?:visa|job|placement|employment|work\s*permit)\s+(?:is\s+)?(?:100\s*%\s*)?guaranteed/,
  /\b100\s*%\s*(?:guaranteed|guarantee|success|visa|approval)/,
  /\bno\s+interview(?:s)?\s*(?:needed|required|necessary)?\b/,
  /\bno\s+(?:experience|qualifications?|papers?|ielts)\s+(?:needed|required|necessary)\b/,
];
const PRESSURE_PATTERNS: RegExp[] = [
  /\bonly\s+\d+\s+(?:slots?|positions?|places?|seats?|vacanc(?:y|ies)|chances?)\s+(?:left|remaining|available)\b/,
  /\blimited\s+(?:slots?|positions?|places?|seats?|vacancies)\b/,
  /\b(?:pay|send|deposit|transfer)\b[^.!?\n]{0,80}\b(?:today|tonight|within\s+\d+\s*(?:hours?|hrs?|days?)|immediately|asap|right\s+away)\b/,
  /\b(?:last|final)\s+(?:chance|opportunity|day|call)\b/,
  /\bdeadline\s+(?:is\s+)?today\b/,
];
function matchPatterns(text: string, patterns: RegExp[]): string[] {
  const out: string[] = [];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) out.push(m[0].replace(/\s+/g, " ").trim().slice(0, 60));
  }
  return out;
}

/**
 * Pressure / social-engineering red flags — urgency = coercion tell.
 */
const PRESSURE_PHRASES = [
  "pay within 24 hours",
  "pay today",
  "limited slots",
  "final chance",
  "final opportunity",
  "reply immediately or lose",
  "seat expires",
  "position closes today",
  "act now",
];

/**
 * Personal bank account / non-corporate payment indicators.
 */
const PERSONAL_ACCOUNT_PHRASES = [
  "personal account",
  "my personal m-pesa",
  "send to my number",
  "till number",     // suspicious for a foreign employer
  "paybill",         // suspicious for a foreign employer
  "buy goods",       // M-Pesa "buy goods" instead of employer's corporate account
];

/**
 * Vague / evasive-language indicators — usually paired with pressure.
 */
const VAGUE_LANGUAGE_PHRASES = [
  "duties as assigned",
  "salary based on performance",
  "salary tbd",
  "salary to be discussed",
  "flexible work location",
  "various locations",
  "as needed",
];

// ── Main detector ─────────────────────────────────────────────────────

export function detectFraudPatterns(fields: ExtractedOfferFields): FraudFinding[] {
  const findings: FraudFinding[] = [];
  const fullText = (fields.fullText || "").toLowerCase();

  // ── 1. Email verification ─────────────────────────────────────────
  if (fields.recruiterEmail) {
    const email = fields.recruiterEmail.toLowerCase().trim();
    const domain = email.split("@")[1] ?? "";
    if (domain && FREE_EMAIL_DOMAINS.has(domain)) {
      findings.push({
        id: "email_free_provider",
        label: "Recruiter uses free email service",
        severity: "soft",
        detail: `Recruiter's email (${maskEmail(email)}) is on a free provider like Gmail or Yahoo. Larger employers usually email from their own domain (e.g. @company.com); small businesses sometimes use free email, so treat this as a reason to double-check.`,
        actionable: `Ask the recruiter to email you from the company's official domain. Cross-check that domain with the company's official website.`,
      });
    } else if (domain && fields.employerName && fields.companyWebsite) {
      // Corporate email should match company website domain (roughly).
      const siteDomain = extractDomain(fields.companyWebsite);
      if (siteDomain && !domain.includes(siteDomain) && !siteDomain.includes(domain.split(".")[0])) {
        findings.push({
          id: "email_domain_mismatch",
          label: "Email domain doesn't match company website",
          severity: "soft",
          detail: `The recruiter's email domain (${domain}) doesn't match the company website (${siteDomain}). This could be a subsidiary, or it could be a spoofed identity.`,
          actionable: `Look up the company website independently and email the HR address listed there — don't reply to the offer email.`,
        });
      }
    }
  } else {
    findings.push({
      id: "email_missing",
      label: "No recruiter email provided",
      severity: "soft",
      detail: "No recruiter or HR email address could be found in the document.",
    });
  }

  // ── 2. Upfront-fee scam ──────────────────────────────────────────
  const feeMatches = UPFRONT_FEE_PHRASES.filter((p) => fullText.includes(p));
  if (feeMatches.length > 0) {
    findings.push({
      id: "upfront_fee_requested",
      label: "Upfront fee request detected",
      severity: "hard",
      detail: `The document mentions: ${feeMatches.slice(0, 3).map((s) => `"${s}"`).join(", ")}. Requests for money before you start work are the most common pattern in overseas job fraud reported to WorkAbroadHub. Some government fees are legitimately paid by applicants, so ask exactly what the fee is for and who receives it.`,
      actionable: "Do not send money until you have confirmed what the fee is, who receives it, and that the recruiter is licensed on the NEA register (neaims.go.ke).",
    });
  }

  // ── 3. Over-promise indicators ───────────────────────────────────
  const overMatches = Array.from(new Set([...OVERPROMISE_PHRASES.filter((p) => fullText.includes(p)), ...matchPatterns(fullText, OVERPROMISE_PATTERNS)]));
  if (overMatches.length > 0) {
    findings.push({
      id: "overpromise_language",
      label: "Unrealistic promises detected",
      severity: "hard",
      detail: `Promises like ${overMatches.slice(0, 2).map((s) => `"${s}"`).join(", ")} are commonly used to lure job seekers. Visas, permits and residency are decided by governments, so no employer or agent can guarantee them.`,
    });
  }

  // ── 4. Pressure / urgency ────────────────────────────────────────
  const pressureMatches = Array.from(new Set([...PRESSURE_PHRASES.filter((p) => fullText.includes(p)), ...matchPatterns(fullText, PRESSURE_PATTERNS)]));
  if (pressureMatches.length > 0) {
    findings.push({
      id: "pressure_tactics",
      label: "High-pressure urgency language",
      severity: "soft",
      detail: `Phrases like "${pressureMatches[0]}" are used to stop you thinking or verifying independently. Pressure to act quickly reduces the time you have to verify an offer.`,
      actionable: "Take time to verify the employer independently before you pay or sign anything.",
    });
  }

  // ── 5. Personal bank / non-corporate account ────────────────────
  const personalMatches = PERSONAL_ACCOUNT_PHRASES.filter((p) => fullText.includes(p));
  if (personalMatches.length > 0) {
    findings.push({
      id: "personal_payment_account",
      label: "Payment to personal account requested",
      severity: "hard",
      detail: "The document mentions a personal M-Pesa number, till/paybill number or a private account. Payments for overseas jobs routed to personal or Kenyan mobile-money accounts are frequently reported in job fraud.",
      actionable: "Do not pay until you have confirmed, through the employer's official website or the NEA, who the money is for.",
    });
  }

  // ── 6. Vague language ────────────────────────────────────────────
  const vagueMatches = VAGUE_LANGUAGE_PHRASES.filter((p) => fullText.includes(p));
  if (vagueMatches.length >= 2) {
    findings.push({
      id: "vague_terms",
      label: "Contract terms are unusually vague",
      severity: "soft",
      detail: `Multiple vague phrases like "${vagueMatches[0]}" and "${vagueMatches[1]}" appear in the offer. Clear contracts normally state duties, salary and location precisely.`,
      actionable: "Request a revised contract with specific duties, exact salary, work address, and hours.",
    });
  }

  // ── 7. Missing employer identity fields ─────────────────────────
  if (!fields.employerName) {
    findings.push({
      id: "employer_name_missing",
      label: "Employer name missing",
      severity: "hard",
      detail: "The employing company's name could not be found in the document, so the employer cannot be checked.",
    });
  }
  if (!fields.companyAddress) {
    findings.push({
      id: "company_address_missing",
      label: "Company address missing",
      severity: "soft",
      detail: "No company address could be found in the document, so it cannot be compared with official records.",
      actionable: "Google the company name + city and confirm the address matches.",
    });
  }
  if (!fields.jobTitle) {
    findings.push({
      id: "job_title_missing",
      label: "Job title unclear",
      severity: "soft",
      detail: "The job title could not be found in the document.",
    });
  }
  if (!fields.startDate) {
    findings.push({
      id: "start_date_missing",
      label: "Start date not specified",
      severity: "soft",
      detail: "No start date could be found in the document.",
    });
  }
  if (!fields.salaryText && !fields.salaryMonthly) {
    findings.push({
      id: "salary_missing",
      label: "Salary not specified",
      severity: "hard",
      detail: "No salary could be found in the document. Pay should be stated in writing before you accept.",
    });
  }

  // ── 8. Document authenticity ────────────────────────────────────
  const authCount = [fields.hasLetterhead, fields.hasSignature, fields.hasStamp].filter(Boolean).length;
  if (authCount === 0) {
    findings.push({
      id: "no_authenticity_elements",
      label: "No letterhead, signature, or stamp",
      severity: "soft",
      detail: "No letterhead, signature or company stamp was detected. Their presence or absence proves nothing on its own, but most formal offers carry at least a signature.",
    });
  } else if (authCount === 1) {
    findings.push({
      id: "weak_authenticity",
      label: "Only one authenticity element present",
      severity: "soft",
      detail: "Only one of letterhead / signature / stamp was detected.",
    });
  }

  // ── 9. Contract detail depth (positive signal → info) ───────────
  const contractDepth = [
    fields.probationPeriod, fields.contractDuration, fields.leaveDays,
    fields.workingHours, fields.reportingManager, fields.medicalInsurance,
  ].filter(Boolean).length;
  if (contractDepth >= 4) {
    findings.push({
      id: "contract_detail_strong",
      label: "Contract terms are detailed",
      severity: "info",
      detail: `The offer specifies ${contractDepth} of 6 standard contract clauses (probation, duration, leave, hours, manager, insurance) .`,
    });
  }

  return findings;
}

// ── Helpers ─────────────────────────────────────────────────────────

function extractDomain(url: string): string {
  try {
    const clean = url.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
    return clean.toLowerCase().split(".").slice(-2).join(".");
  } catch { return ""; }
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  const masked = local.length > 2 ? local.slice(0, 2) + "***" : local + "***";
  return `${masked}@${domain}`;
}
