/**
 * Visit Visa Assistance — shared rules (2026-12-17).
 *
 * Pure functions + types used by the server API, the React pages, the seed
 * script, the staging preview and the tests. No I/O here.
 *
 * Source data: shared/data/visit-visa-directory.json (Tony's research pack,
 * researched 2026-12-17). The seed (buildVisitVisaSeed) copies its official
 * URLs, route descriptions and eligibility notes VERBATIM — they are never
 * rewritten. The only things added on top are:
 *   • numbered steps / action buttons that restate the dataset's own route text
 *     (CURATED below), so the UI never shows "Apply now" where an official site
 *     does not take a direct application;
 *   • checklist items only where the dataset itself names the document/step;
 *   • the purposes each listed visa category covers.
 *
 * WorkAbroad Hub is an independent information service — not a government
 * agency, embassy, visa centre or decision-maker. Nothing here estimates
 * approval odds or quotes a government fee.
 */

// ─── Applicant profile ──────────────────────────────────────────────────────

export type PassportType = "ordinary" | "diplomatic" | "official" | "service" | "special" | "other";

export interface ApplicantProfile {
  nationality: string;   // ISO-3166 alpha-3
  passportType: PassportType;
  residence: string;     // ISO-3166 alpha-3 (country of LEGAL residence)
}

/** Default audience: ordinary Kenyan passport holder living in Kenya. Never inferred from IP. */
export const DEFAULT_PROFILE: ApplicantProfile = { nationality: "KEN", passportType: "ordinary", residence: "KEN" };

export const PASSPORT_TYPES: { value: PassportType; label: string }[] = [
  { value: "ordinary", label: "Ordinary passport" },
  { value: "diplomatic", label: "Diplomatic passport" },
  { value: "official", label: "Official passport" },
  { value: "service", label: "Service passport" },
  { value: "special", label: "Special passport" },
  { value: "other", label: "Other travel document" },
];

/** Countries offered in the nationality / residence pickers. "OTH" = any other. */
export const PROFILE_COUNTRIES: { code: string; name: string }[] = [
  { code: "KEN", name: "Kenya" },
  { code: "UGA", name: "Uganda" },
  { code: "TZA", name: "Tanzania" },
  { code: "RWA", name: "Rwanda" },
  { code: "BDI", name: "Burundi" },
  { code: "ETH", name: "Ethiopia" },
  { code: "SOM", name: "Somalia" },
  { code: "SSD", name: "South Sudan" },
  { code: "COD", name: "DR Congo" },
  { code: "NGA", name: "Nigeria" },
  { code: "GHA", name: "Ghana" },
  { code: "ZAF", name: "South Africa" },
  { code: "ARE", name: "United Arab Emirates" },
  { code: "SAU", name: "Saudi Arabia" },
  { code: "QAT", name: "Qatar" },
  { code: "KWT", name: "Kuwait" },
  { code: "OMN", name: "Oman" },
  { code: "BHR", name: "Bahrain" },
  { code: "OTH", name: "Other country" },
];

export const GCC_CODES = new Set(["ARE", "SAU", "QAT", "KWT", "OMN", "BHR"]);

export function profileLabel(p: ApplicantProfile): string {
  const n = PROFILE_COUNTRIES.find((c) => c.code === p.nationality)?.name ?? p.nationality;
  const r = PROFILE_COUNTRIES.find((c) => c.code === p.residence)?.name ?? p.residence;
  const t = PASSPORT_TYPES.find((x) => x.value === p.passportType)?.label.toLowerCase() ?? p.passportType;
  return `${n} ${t}, living in ${r}`;
}

export function sanitizeProfile(raw: Partial<Record<keyof ApplicantProfile, unknown>> | null | undefined): ApplicantProfile {
  const code = (v: unknown, d: string) => {
    const s = String(v ?? "").toUpperCase();
    return PROFILE_COUNTRIES.some((c) => c.code === s) ? s : d;
  };
  const pt = String(raw?.passportType ?? "");
  return {
    nationality: code(raw?.nationality, DEFAULT_PROFILE.nationality),
    passportType: (PASSPORT_TYPES.some((x) => x.value === pt) ? pt : DEFAULT_PROFILE.passportType) as PassportType,
    residence: code(raw?.residence, DEFAULT_PROFILE.residence),
  };
}

// ─── Purposes ───────────────────────────────────────────────────────────────

export type Purpose = "tourism" | "family_friends" | "business" | "event" | "medical";
export const PURPOSES: { value: Purpose; label: string }[] = [
  { value: "tourism", label: "Tourism / holiday" },
  { value: "family_friends", label: "Visiting family or friends" },
  { value: "business", label: "Business visitor" },
  { value: "event", label: "Event / conference" },
  { value: "medical", label: "Medical visit" },
];
export const purposeLabel = (p: string) => PURPOSES.find((x) => x.value === p)?.label ?? p;

// ─── Route types, actions ───────────────────────────────────────────────────

/** What kind of channel the applicant must use — the card's route label. */
export type ChannelKind = "online" | "visa_centre" | "sponsor" | "embassy" | "eligibility_check";
export const CHANNEL_LABELS: Record<ChannelKind, string> = {
  online: "Apply online",
  visa_centre: "Online + visa centre",
  sponsor: "Sponsor required",
  embassy: "Through the embassy",
  eligibility_check: "Live eligibility check",
};

/** dataset route_type → channel kind */
export const ROUTE_TYPE_CHANNEL: Record<string, ChannelKind> = {
  online_application_then_visa_application_centre: "visa_centre",
  sponsor_or_approved_channel: "sponsor",
  online_application_then_biometrics_at_vac: "online",
  online_application_immiaccount: "online",
  embassy_route_for_kenyan_ordinary_passport: "embassy",
  online_form_then_tlscontact_nairobi: "visa_centre",
  ds160_then_embassy_interview_appointment: "embassy",
  online_hayya_application_with_nationality_checks: "eligibility_check",
  online_preapplication_then_embassy_process: "embassy",
  avats_online_application_then_document_submission: "online",
  vfs_global_nairobi: "visa_centre",
  online_immigration_new_zealand_application: "online",
  belgium_representation_tlscontact_nairobi: "visa_centre",
  official_online_eligibility_check_and_application: "eligibility_check",
  sponsor_or_hotel_route_for_nonlisted_nationalities: "sponsor",
  rop_live_eligibility_wizard: "eligibility_check",
  austria_representation_vfs_nairobi: "visa_centre",
  polish_embassy_nairobi_e_konsulat: "embassy",
};
export function channelOf(routeType: string): ChannelKind {
  return ROUTE_TYPE_CHANNEL[routeType] ?? "embassy";
}

export type ActionKind = "apply_online" | "check_eligibility" | "visa_centre" | "sponsor" | "embassy" | "requirements" | "submission";

/** Button wording per action. There is deliberately NO plain "Apply now". */
export const ACTION_LABELS: Record<ActionKind, string> = {
  apply_online: "Apply on official government portal",
  check_eligibility: "Check eligibility",
  visa_centre: "Book/continue with official visa centre",
  sponsor: "Contact the required sponsor",
  embassy: "Contact the embassy",
  requirements: "Read official requirements",
  submission: "Official submission instructions",
};

export interface RouteAction { kind: ActionKind; label: string; url: string; note?: string }
export interface RouteLink { label: string; url: string }

// ─── Statuses ───────────────────────────────────────────────────────────────

export const ROUTE_STATUSES = ["draft", "verified", "published", "needs_review", "disabled"] as const;
export type RouteStatus = (typeof ROUTE_STATUSES)[number];

export const SERVICE_MODES = ["directory_only", "administrative_support_only", "regulated_partner_required", "paid_support_approved"] as const;
export type ServiceMode = (typeof SERVICE_MODES)[number];

export const SERVICE_TYPES = ["visit_visa_kit", "done_for_you", "document_assessment", "document_review", "application_preparation", "representation", "checklist_callback"] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];

// ─── Paid services (prices approved by Tony, 17 Dec 2026) ───────────────────
// Prices live in the `services` table (the order flow charges what is there);
// these are only the values inserted when the row doesn't exist yet.
export const PAID_VISIT_VISA_SERVICES = {
  visit_visa_kit: {
    slug: "visit_visa_kit",
    name: "Visit Visa Document Pack (not UK/Canada/Australia/USA)",
    price: 499,
    description: "Personal document checklist, cover-letter draft, trip budget, sample itinerary and interview practice for your visit visa. You apply yourself on the official site. Government fees are separate and paid to the embassy or visa centre. Not available for the UK, Canada, Australia or the USA.",
    features: ["Personal document checklist", "Cover letter draft to the consulate", "Trip budget and funds to show", "Sample day-by-day itinerary", "Interview questions to practise", "Official channels only — no approval promises"],
  },
  visit_visa_done_for_you: {
    slug: "visit_visa_done_for_you",
    name: "Visit Visa Done-for-You (not UK/Canada/Australia/USA)",
    price: 3500,
    description: "Our team fills in the official visa form with you, checks every document, books your appointment and does a WhatsApp prep call. One fee per application (one Schengen visa covers the trip). Government fees are separate and paid to the embassy or visa centre. Full refund if we fail to submit; no refund if the embassy refuses — no one can guarantee a visa. Not available for the UK, Canada, Australia or the USA.",
    features: ["Official form filled in together with you", "Every document checked before you submit", "Appointment booked on the official system", "WhatsApp prep call before your appointment", "Full refund if we fail to submit", "Government fees paid by you directly to the official recipient"],
  },
  // 2026-12-18 (Tony): document assessment KES 499, supporting-document review KES 999.
  visit_visa_assessment: {
    slug: "visit_visa_assessment",
    name: "Visit Visa Document Assessment (not UK/Canada/Australia/USA)",
    price: 499,
    description: "A team member reviews your trip and situation and tells you exactly which documents the official checklist needs from you, and what is missing. General guidance only — you apply yourself on the official site. Government fees are separate and paid to the embassy or visa centre. Not available for the UK, Canada, Australia or the USA.",
    features: ["Personal review of your trip and situation", "List of documents you need, based on the official checklist", "What's missing and how to get it", "Answers through your private case page", "Government fees paid separately to the official recipient"],
  },
  visit_visa_document_review: {
    slug: "visit_visa_document_review",
    name: "Visit Visa Supporting-Document Review (not UK/Canada/Australia/USA)",
    price: 999,
    description: "Upload your supporting documents to your private case page and a team member checks them against the official checklist and sends written feedback. We never alter documents and never accept false ones. Government fees are separate. Not available for the UK, Canada, Australia or the USA.",
    features: ["Secure private upload (files deleted 90 days after your case closes)", "Every document checked against the official checklist", "Written feedback on gaps and weak points", "Re-check after you fix issues", "Government fees paid separately to the official recipient"],
  },
} as const;
export type PaidVisitVisaSlug = keyof typeof PAID_VISIT_VISA_SERVICES;
export const SLUG_TO_SERVICE_TYPE: Record<PaidVisitVisaSlug, ServiceType> = {
  visit_visa_kit: "visit_visa_kit", visit_visa_done_for_you: "done_for_you",
  visit_visa_assessment: "document_assessment", visit_visa_document_review: "document_review",
};
export const REFUND_POLICY =
  "Full refund if we fail to submit your application. No refund if the embassy refuses — no one can guarantee a visa.";

/** Destinations where paid immigration assistance is regulated (brief §70 6-9). */
export const REGULATED_CODES = new Set(["GBR", "CAN", "AUS", "USA"]);

// ─── Schengen ───────────────────────────────────────────────────────────────

export const SCHENGEN_CODES = new Set(["DEU", "NLD", "LUX", "MLT", "POL"]);
export const NON_SCHENGEN_EUROPE = new Set(["GBR", "IRL"]);

export const SCHENGEN_EXPLAINER = {
  title: "One Schengen visa, not five",
  body:
    "Germany, the Netherlands, Luxembourg, Malta and Poland all use the same Schengen short-stay (Type C) visa. " +
    "One visa can cover a trip to several of them — you do not need five visas.",
  mainDestinationRule:
    "Apply to the country where you will spend the longest time. If your stays are equal, apply to the first Schengen country you enter.",
};
export const NON_SCHENGEN_NOTE =
  "The United Kingdom and Ireland are not in the Schengen area. A Schengen visa does not let you visit them — each needs its own visitor permission.";

// ─── Records (API shapes, camelCase) ────────────────────────────────────────

export interface VVCategory {
  id: string;
  name: string;
  purposes: Purpose[];
  staySummary: string | null;
  conditionsSummary: string | null;
  schengenGroup: string | null;
}

export interface VVChecklistItem {
  id: string;
  item: string;
  requirement: "required" | "conditional" | "suggestion";
  notes: string | null;
  sourceUrl: string | null;
  lastVerifiedAt: string | null;
}

export interface VVRoute {
  id: string;
  categoryId: string;
  nationality: string;
  passportType: PassportType;
  residence: string;
  routeType: string;
  applicationUrl: string | null;
  requirementsUrl: string | null;
  appointmentUrl: string | null;
  extraLinks: RouteLink[];
  applicantRoute: string;
  eligibilityNote: string | null;
  extraCaveat: string | null;
  steps: string[];
  actions: RouteAction[];
  status: RouteStatus;
  lastVerifiedAt: string | null;
  verifiedBy: string | null;
  sourceUrls: string[];
  checklist?: VVChecklistItem[];
}

export interface VVDestination {
  id: string;
  code: string;
  name: string;
  slug: string;
  region: string;
  flag: string;
  isSchengen: boolean;
  active: boolean;
  displayOrder: number;
  category: VVCategory | null;
  routes: VVRoute[];
}

// ─── Route decision ─────────────────────────────────────────────────────────

export type DecisionOutcome = "route" | "purpose_not_covered" | "profile_not_covered" | "no_route";

export interface RouteDecision {
  outcome: DecisionOutcome;
  route: VVRoute | null;
  actions: RouteAction[];
  headline: string;
  message: string;
}

export function profileMatches(r: Pick<VVRoute, "nationality" | "passportType" | "residence">, p: ApplicantProfile): boolean {
  return r.nationality === p.nationality && r.passportType === p.passportType && r.residence === p.residence;
}

/**
 * Pick what to show for this destination + applicant + purpose.
 * Only PUBLISHED routes are considered. If our checked route doesn't match the
 * applicant's profile or purpose, we never show an apply action — only the
 * official requirements page, so the official site decides.
 */
export function decideRoute(dest: Pick<VVDestination, "name" | "category" | "routes">, profile: ApplicantProfile, purpose: Purpose | null): RouteDecision {
  const published = dest.routes.filter((r) => r.status === "published");
  const anyReq = published.find((r) => r.requirementsUrl)?.requirementsUrl ?? null;
  const reqOnly: RouteAction[] = anyReq ? [{ kind: "requirements", label: ACTION_LABELS.requirements, url: anyReq }] : [];

  if (published.length === 0) {
    return {
      outcome: "no_route", route: null, actions: [],
      headline: "Route not yet checked",
      message: `We have not published a checked route for ${dest.name} yet. Use the official government website.`,
    };
  }
  const route = published.find((r) => profileMatches(r, profile)) ?? null;
  if (!route) {
    const covered = published.map((r) => profileLabel({ nationality: r.nationality, passportType: r.passportType, residence: r.residence })).join("; ");
    return {
      outcome: "profile_not_covered", route: null, actions: reqOnly,
      headline: "Your passport or residence may follow a different route",
      message:
        `The route we have checked is for: ${covered}. Visa rules depend on nationality, passport type and where you legally live, ` +
        `so start with the official requirements and use the official site's own eligibility check.`,
    };
  }
  const purposes = dest.category?.purposes ?? [];
  if (purpose && purposes.length > 0 && !purposes.includes(purpose)) {
    return {
      outcome: "purpose_not_covered", route, actions: reqOnly,
      headline: `${purposeLabel(purpose)} may need a different visa`,
      message:
        `The category listed here is "${dest.category?.name}", which covers: ${purposes.map(purposeLabel).join(", ").toLowerCase()}. ` +
        `For ${purposeLabel(purpose).toLowerCase()}, check the official requirements — a different category may apply. ` +
        `A visitor visa never gives permission to work, study long-term or immigrate.`,
    };
  }
  return {
    outcome: "route", route, actions: route.actions.filter((a) => isSafeHttpUrl(a.url)),
    headline: `How to apply from ${PROFILE_COUNTRIES.find((c) => c.code === profile.residence)?.name ?? "your country"}`,
    message: route.applicantRoute,
  };
}

// ─── Verification freshness ─────────────────────────────────────────────────

export const DEFAULT_REVIEW_THRESHOLD_DAYS = 30;

export function daysSince(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / 86_400_000);
}

export function isOverdue(iso: string | null | undefined, thresholdDays: number, now: Date = new Date()): boolean {
  const d = daysSince(iso, now);
  return d === null || d > thresholdDays;
}

/** Public "Last checked" text — only claimed for verified/published routes with a date. */
export function lastCheckedLabel(r: Pick<VVRoute, "status" | "lastVerifiedAt">): string {
  if ((r.status === "published" || r.status === "verified") && r.lastVerifiedAt) {
    const d = new Date(r.lastVerifiedAt);
    return `Last checked ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" })}`;
  }
  return "Not yet verified";
}

// ─── Service compliance gate ────────────────────────────────────────────────

export interface VVServiceRule {
  destinationCode: string;
  serviceType: ServiceType;
  mode: ServiceMode;
  authorisedProvider: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}

/**
 * Can a PAID service be checked out for this destination?
 * - only `paid_support_approved` with approval metadata;
 * - regulated destinations (UK, Canada, Australia, USA) additionally need a
 *   named authorised provider (licensed adviser / migration agent / attorney);
 * - anything else (no rule, directory_only, partner-required…) → blocked.
 * A configured price never unlocks checkout on its own.
 */
export function canCheckout(rule: VVServiceRule | null | undefined): { allowed: boolean; reason: string } {
  if (!rule) return { allowed: false, reason: "This service has not been approved for this destination." };
  if (rule.mode !== "paid_support_approved") {
    return {
      allowed: false,
      reason: rule.mode === "regulated_partner_required"
        ? "Paid help for this country must come from a licensed immigration adviser. We don't offer it yet."
        : "This paid service is not offered for this destination.",
    };
  }
  if (!rule.approvedBy || !rule.approvedAt) return { allowed: false, reason: "This service is awaiting approval for this destination." };
  if (REGULATED_CODES.has(rule.destinationCode) && !(rule.authorisedProvider && rule.authorisedProvider.trim())) {
    return { allowed: false, reason: "Paid help for this country must come from a licensed immigration adviser. We don't offer it yet." };
  }
  return { allowed: true, reason: "" };
}

/** Free-text country (service-order form) → ISO3 of one of the 18 destinations. */
const COUNTRY_ALIASES: Record<string, string> = {
  "uk": "GBR", "u.k.": "GBR", "gb": "GBR", "gbr": "GBR", "united kingdom": "GBR", "great britain": "GBR", "britain": "GBR", "england": "GBR", "scotland": "GBR", "wales": "GBR", "london": "GBR",
  "uae": "ARE", "u.a.e.": "ARE", "are": "ARE", "united arab emirates": "ARE", "dubai": "ARE", "abu dhabi": "ARE", "sharjah": "ARE", "emirates": "ARE",
  "canada": "CAN", "can": "CAN", "ca": "CAN",
  "australia": "AUS", "aus": "AUS", "au": "AUS",
  "saudi arabia": "SAU", "saudi": "SAU", "ksa": "SAU", "sau": "SAU",
  "germany": "DEU", "deu": "DEU", "de": "DEU", "deutschland": "DEU",
  "usa": "USA", "u.s.a.": "USA", "us": "USA", "u.s.": "USA", "united states": "USA", "united states of america": "USA", "america": "USA",
  "qatar": "QAT", "qat": "QAT", "doha": "QAT",
  "turkey": "TUR", "türkiye": "TUR", "turkiye": "TUR", "tur": "TUR", "istanbul": "TUR",
  "ireland": "IRL", "irl": "IRL", "ie": "IRL", "republic of ireland": "IRL",
  "netherlands": "NLD", "the netherlands": "NLD", "holland": "NLD", "nld": "NLD", "nl": "NLD",
  "new zealand": "NZL", "nz": "NZL", "nzl": "NZL",
  "luxembourg": "LUX", "lux": "LUX", "lu": "LUX",
  "bahrain": "BHR", "bhr": "BHR",
  "kuwait": "KWT", "kwt": "KWT",
  "oman": "OMN", "omn": "OMN", "muscat": "OMN",
  "malta": "MLT", "mlt": "MLT", "mt": "MLT",
  "poland": "POL", "pol": "POL", "pl": "POL",
};
export function normalizeCountry(text: string | null | undefined): string | null {
  const s = String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[()]/g, "");
  if (!s) return null;
  if (COUNTRY_ALIASES[s]) return COUNTRY_ALIASES[s];
  // "UK (Standard Visitor)", "Visit USA", "United Kingdom - London"
  for (const [alias, code] of Object.entries(COUNTRY_ALIASES)) {
    if (alias.length >= 4 && new RegExp(`(^|[^a-z])${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(s)) return code;
  }
  if (/(^|[^a-z])(uk|usa|uae)([^a-z]|$)/.test(s)) return COUNTRY_ALIASES[s.match(/(uk|usa|uae)/)![1]];
  return null;
}

/**
 * Visit Visa Kit (existing KES 999 AI product) gate.
 * Fail-closed for regulated destinations even if the rules table can't be read.
 */
export function kitDecision(countryText: string | null | undefined, rules: VVServiceRule[] | null): { allowed: boolean; code: string | null; reason: string } {
  return paidServiceDecision("visit_visa_kit", countryText, rules);
}

/**
 * Gate for a paid visit-visa service. The kit keeps its old behaviour for
 * countries outside the 18; done-for-you is only sold for destinations we
 * have a checked route for (one of the 18) whose rule approves it.
 */
export function paidServiceDecision(serviceType: ServiceType, countryText: string | null | undefined, rules: VVServiceRule[] | null): { allowed: boolean; code: string | null; reason: string } {
  const code = normalizeCountry(countryText);
  if (!code) {
    return serviceType === "visit_visa_kit"
      ? { allowed: true, code: null, reason: "" } // not one of the 18 → unchanged behaviour
      : { allowed: false, code: null, reason: "Choose one of the destinations we cover." };
  }
  const rule = rules?.find((r) => r.destinationCode === code && r.serviceType === serviceType) ?? null;
  if (!rules) {
    return REGULATED_CODES.has(code)
      ? { allowed: false, code, reason: "Paid help for this country must come from a licensed immigration adviser. We don't offer it yet." }
      : { allowed: true, code, reason: "" };
  }
  const g = canCheckout(rule);
  return { allowed: g.allowed, code, reason: g.reason };
}

// ─── Links ──────────────────────────────────────────────────────────────────

export function isSafeHttpUrl(u: string | null | undefined): boolean {
  if (!u) return false;
  try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:"; } catch { return false; }
}

export function hostOf(u: string): string | null {
  try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
}

/** Registrable-ish site of a host: last two labels, or three for gov.xx / co.xx style suffixes. */
export function siteOf(host: string): string {
  const p = host.split(".");
  if (p.length <= 2) return host;
  const two = p.slice(-2).join(".");
  if (/^(gov|go|gv|co|com|org|ac|net)\.[a-z]{2}$/.test(two) || /^(gov|gouv)\.[a-z]{2,3}$/.test(two)) return p.slice(-3).join(".");
  return two;
}

export type LinkCheckResult = "ok" | "redirect_same_site" | "redirect_off_site" | "blocked" | "broken" | "error";

/**
 * Classify a link check. A redirect to a DIFFERENT site is a warning for an
 * admin — the stored public URL is never replaced automatically.
 */
export function classifyLinkCheck(originalUrl: string, http: number | null, finalUrl: string | null): { result: LinkCheckResult; warning: string | null } {
  if (http === null) return { result: "error", warning: "No response (timeout, DNS or TLS error)." };
  if (http === 404 || http === 410) return { result: "broken", warning: `Page not found (HTTP ${http}).` };
  if ([401, 403, 405, 406, 429, 999].includes(http)) return { result: "blocked", warning: null };
  if (http >= 500) return { result: "error", warning: `Server error (HTTP ${http}).` };
  const a = hostOf(originalUrl), b = finalUrl ? hostOf(finalUrl) : a;
  if (a && b && a !== b) {
    return siteOf(a) === siteOf(b)
      ? { result: "redirect_same_site", warning: null }
      : { result: "redirect_off_site", warning: `Redirects to a different site (${b}). Check it is still the official page before changing anything.` };
  }
  return { result: "ok", warning: null };
}

// ─── Disclosures & help requests ────────────────────────────────────────────

export const DISCLOSURE =
  "WorkAbroadHub is an independent information and assistance service, not a government agency, embassy, visa centre or visa decision-maker.";
export const RULES_CHANGE_NOTE =
  "Official authorities can change visa rules, fees and channels at any time. Always confirm on the official website before you pay or apply.";
export const FEES_NOTE =
  "Government and visa-centre fees are paid directly to the official government or visa centre — never to WorkAbroad Hub. See the official page for the current amount.";
export const NO_GUARANTEE_NOTE =
  "No one can guarantee a visa. Never submit false documents or fake bookings.";

export const SUPPORT_TYPES = [
  { value: "checklist", label: "Free general travel-document checklist" },
  { value: "callback", label: "Free callback to explain the official steps" },
] as const;
export type SupportType = (typeof SUPPORT_TYPES)[number]["value"];

export const REQUEST_CONSENT_TEXT =
  "I agree that WorkAbroad Hub may contact me by the channel I chose about this request. I understand this is general information, not immigration advice, and that WorkAbroad Hub cannot guarantee a visa.";

export interface AssistanceRequestInput {
  destinationSlug: string;
  purpose: Purpose;
  supportType: SupportType;
  profile: ApplicantProfile;
  contactName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  preferredChannel: "whatsapp" | "phone" | "email";
  message: string | null;
  consent: boolean;
}

/** Validates a public help request. Returns the cleaned input or a user-facing error. */
export function validateAssistanceRequest(raw: any): { ok: true; value: AssistanceRequestInput } | { ok: false; error: string } {
  const str = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
  const destinationSlug = str(raw?.destinationSlug, 80);
  const purpose = str(raw?.purpose, 20) as Purpose;
  const supportType = str(raw?.supportType, 20) as SupportType;
  const contactName = str(raw?.contactName, 120);
  const phone = str(raw?.contactPhone, 32).replace(/[^\d+]/g, "");
  const email = str(raw?.contactEmail, 160).toLowerCase();
  const channel = str(raw?.preferredChannel, 10) as AssistanceRequestInput["preferredChannel"];
  const message = str(raw?.message, 1000) || null;
  if (!/^[a-z0-9-]{2,80}$/.test(destinationSlug)) return { ok: false, error: "Choose a destination." };
  if (!PURPOSES.some((p) => p.value === purpose)) return { ok: false, error: "Choose the purpose of your trip." };
  if (!SUPPORT_TYPES.some((s) => s.value === supportType)) return { ok: false, error: "Choose the help you want." };
  if (contactName.length < 2) return { ok: false, error: "Enter your name." };
  const phoneOk = /^\+?\d{9,15}$/.test(phone);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  if (!["whatsapp", "phone", "email"].includes(channel)) return { ok: false, error: "Choose how we should contact you." };
  if ((channel === "email" && !emailOk) || (channel !== "email" && !phoneOk)) {
    return { ok: false, error: channel === "email" ? "Enter a valid email address." : "Enter a valid phone number, e.g. +254712345678." };
  }
  if (raw?.consent !== true) return { ok: false, error: "Please tick the consent box so we can contact you." };
  return {
    ok: true,
    value: {
      destinationSlug, purpose, supportType, profile: sanitizeProfile(raw?.profile), contactName,
      contactPhone: phoneOk ? phone : null, contactEmail: emailOk ? email : null, preferredChannel: channel, message, consent: true,
    },
  };
}

// ─── Seed from the research dataset ─────────────────────────────────────────

export interface VisitVisaDataset {
  dataset_name: string;
  version: number;
  last_researched_at: string;
  default_applicant_profile: { passport_nationality: string; passport_type: string; country_of_residence: string; note: string };
  important_rules: string[];
  destinations: Array<Record<string, any> & {
    country_code: string; country_name: string; region: string; visa_category: string; route_type: string;
    application_url: string; requirements_url: string; kenyan_applicant_route: string; eligibility_note: string;
    verification_status: string; source_urls: string[];
  }>;
  service_compliance_flags: { destination: string; rule: string; source_url: string }[];
}

interface Curated {
  flag: string;
  slug: string;
  purposes: Purpose[];
  steps: string[];
  /** [kind, dataset url field, optional custom label] */
  actions: [ActionKind, string, string?][];
  checklist?: [string, "required" | "conditional", string?][];
  extraCaveat?: string;
}

const C = (x: Curated) => x;

/** Restates the dataset's own route text as steps/buttons. Keyed by ISO3. */
export const CURATED: Record<string, Curated> = {
  GBR: C({ flag: "🇬🇧", slug: "united-kingdom", purposes: ["tourism", "family_friends", "business", "event", "medical"],
    steps: [
      "Check on GOV.UK whether your nationality needs a visitor visa.",
      "Apply online for the Standard Visitor visa on GOV.UK before you travel.",
      "Attend the visa application centre you choose through the GOV.UK process for identity checks, biometrics and supporting documents.",
      "UK Visas and Immigration decides your application.",
    ],
    actions: [["apply_online", "application_url"], ["visa_centre", "appointment_or_submission_url", "Find the official visa application centre"], ["requirements", "requirements_url"]],
    checklist: [["Identity check and biometrics at the visa application centre", "required", "application_url"], ["Supporting documents for your visit", "required", "requirements_url"]] }),
  ARE: C({ flag: "🇦🇪", slug: "united-arab-emirates", purposes: ["tourism", "family_friends"],
    steps: [
      "Tourist visas are arranged through a UAE-based airline, licensed travel agency or hotel that acts as your sponsor/host.",
      "Check that the provider is licensed and how its sponsorship works before you pay anything.",
      "The sponsor applies for the visa. The UAE embassy does not issue tourist visas.",
    ],
    actions: [["sponsor", "application_url", "Official rules: tourist visa through a sponsor"]] }),
  CAN: C({ flag: "🇨🇦", slug: "canada", purposes: ["tourism", "family_friends", "business"],
    steps: [
      "Create or sign in to your IRCC online account and apply for a visitor visa (TRV) online.",
      "Only if IRCC sends you a Biometric Instruction Letter, book biometrics at the Canada Visa Application Centre in Nairobi (VFS Global).",
      "IRCC decides your application. The visa application centre only collects biometrics and documents — it does not approve visas.",
    ],
    actions: [["apply_online", "application_url"], ["visa_centre", "appointment_or_submission_url", "Book biometrics (only after an IRCC instruction letter)"], ["requirements", "requirements_url"]],
    checklist: [["Online application in your IRCC account", "required", "account_url"], ["Biometrics — only if IRCC sends you a Biometric Instruction Letter", "conditional", "appointment_or_submission_url"]] }),
  AUS: C({ flag: "🇦🇺", slug: "australia", purposes: ["tourism", "family_friends"],
    steps: [
      "Create an ImmiAccount.",
      "Apply online for the Visitor visa (subclass 600) — Tourist stream, applying from outside Australia. This is not the sponsored family stream or the business visitor stream.",
      "Give biometrics or have health examinations only if the department asks after you lodge.",
    ],
    actions: [["apply_online", "account_url", "Apply on official government portal (ImmiAccount)"], ["requirements", "requirements_url"]],
    checklist: [["Biometrics or health examinations — only if the department asks after lodgement", "conditional", "application_url"]] }),
  SAU: C({ flag: "🇸🇦", slug: "saudi-arabia", purposes: ["tourism"],
    steps: [
      "Kenya is not on the current standard tourist eVisa nationality list, so the standard eVisa is not available to ordinary Kenyan passports.",
      "Contact the Royal Saudi Embassy in Nairobi for the current tourist-visa route and supporting documents.",
      "Re-check the official nationality selector and the embassy's instructions at the time you apply.",
    ],
    actions: [["embassy", "appointment_or_submission_url", "Contact the embassy (Royal Saudi Embassy, Nairobi)"], ["requirements", "requirements_url"]],
    extraCaveat: "WorkAbroad Hub's 7 Dec 2026 check found that Saudi visas were reported suspended for travellers from Kenya from 30 Oct 2026. Confirm with the Embassy before paying anyone." }),
  DEU: C({ flag: "🇩🇪", slug: "germany", purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Germany is your main Schengen destination (longest stay; if equal, the first Schengen country you enter).",
      "Complete the VIDEX application form online.",
      "Submit your application through TLScontact in Nairobi.",
      "The German Embassy in Nairobi decides when Germany is the main destination.",
    ],
    actions: [["apply_online", "form_url", "Fill the official form (VIDEX)"], ["visa_centre", "appointment_or_submission_url"], ["requirements", "requirements_url"]],
    checklist: [["VIDEX application form", "required", "form_url"]] }),
  USA: C({ flag: "🇺🇸", slug: "united-states", purposes: ["tourism", "family_friends", "business", "event", "medical"],
    steps: [
      "Complete the DS-160 online and keep the confirmation barcode. The DS-160 is only one step — it is not the whole application.",
      "Pay the visa application fee using the current U.S. Embassy Nairobi instructions.",
      "Schedule your interview yourself — the embassy does not schedule it for you.",
      "Attend the interview. A consular officer assesses your application.",
    ],
    actions: [["apply_online", "application_url", "Start the DS-160 on the official portal"], ["requirements", "requirements_url", "Official steps: fee, interview scheduling"]],
    checklist: [["DS-160 confirmation page with barcode", "required", "application_url"], ["Visa application fee paid as the U.S. Embassy Nairobi instructs", "required", "requirements_url"], ["Interview appointment that you schedule yourself", "required", "requirements_url"]] }),
  QAT: C({ flag: "🇶🇦", slug: "qatar", purposes: ["tourism"],
    steps: [
      "Open Hayya and start the nationality-led journey.",
      "Choose the Tourist Visa (A1) only if the portal offers it for your nationality. Do not assume visa on arrival.",
      "Prepare the documents Hayya's A1 FAQ lists.",
    ],
    actions: [["check_eligibility", "application_url", "Check eligibility on Hayya"], ["requirements", "requirements_url", "Official A1 requirements (Hayya FAQ)"]],
    checklist: [["Passport valid for at least 3 months from arrival", "required", "requirements_url"], ["Accommodation evidence or host details", "required", "requirements_url"], ["Return ticket", "required", "requirements_url"]] }),
  TUR: C({ flag: "🇹🇷", slug: "turkiye", purposes: ["tourism"],
    steps: [
      "The Turkish Ministry of Foreign Affairs says ordinary Kenyan passport holders need a visa.",
      "Do not use the eVisa payment flow unless the official nationality check explicitly allows it for you.",
      "Follow the sticker-visa pre-application and the Turkish Embassy in Nairobi's current instructions.",
    ],
    actions: [["embassy", "appointment_or_submission_url", "Contact the embassy (sticker visa)"], ["requirements", "requirements_url"]] }),
  IRL: C({ flag: "🇮🇪", slug: "ireland", purposes: ["tourism", "family_friends"],
    steps: [
      "Create your application in AVATS and choose Short Stay (C) → Visit Tourist.",
      "Print the application summary sheet.",
      "Follow the summary sheet and the Embassy of Ireland Kenya instructions to submit your documents and passport.",
    ],
    actions: [["apply_online", "application_url", "Apply on official government portal (AVATS)"], ["submission", "local_instructions_url", "Embassy of Ireland, Kenya — submission instructions"], ["requirements", "requirements_url"]],
    checklist: [["AVATS application summary sheet", "required", "application_url"], ["Passport and supporting documents, sent as the summary sheet and embassy instruct", "required", "local_instructions_url"]] }),
  NLD: C({ flag: "🇳🇱", slug: "netherlands", purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure the Netherlands is your main Schengen destination.",
      "Follow the NetherlandsWorldwide steps for applicants living in Kenya.",
      "Lodge your Schengen application at the VFS Global application centre in Nairobi.",
    ],
    actions: [["apply_online", "application_url", "Follow the official application steps"], ["visa_centre", "appointment_or_submission_url"]] }),
  NZL: C({ flag: "🇳🇿", slug: "new-zealand", purposes: ["tourism", "family_friends"],
    steps: [
      "Check on the official Visitor Visa page whether your passport needs a Visitor Visa (this is different from an NZeTA).",
      "If a Visitor Visa is needed, apply online with Immigration New Zealand.",
      "Upload the evidence requested: identity, purpose of travel, funds, accommodation and onward travel.",
    ],
    actions: [["apply_online", "application_url"]],
    checklist: [["Identity evidence", "required", "application_url"], ["Evidence of your travel purpose", "required", "application_url"], ["Evidence of funds", "required", "application_url"], ["Accommodation evidence", "required", "application_url"], ["Onward travel evidence", "required", "application_url"]] }),
  LUX: C({ flag: "🇱🇺", slug: "luxembourg", purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Luxembourg is your main Schengen destination.",
      "The Embassy of Belgium in Nairobi handles short-stay visas for Luxembourg.",
      "Use Belgium's TLScontact Nairobi process and confirm you can select Luxembourg as the destination.",
    ],
    actions: [["visa_centre", "application_url", "Book/continue with official visa centre (Belgium for Luxembourg)"], ["requirements", "requirements_url"]] }),
  BHR: C({ flag: "🇧🇭", slug: "bahrain", purposes: ["tourism"],
    steps: [
      "Use Bahrain's official eVisa website — it is the only official Bahrain visa application site.",
      "Complete the nationality-specific eligibility check and review the visa types offered to you.",
      "Apply only if the portal offers you a visa. Paying the fee does not guarantee approval.",
    ],
    actions: [["check_eligibility", "application_url", "Check eligibility on the official portal"], ["requirements", "eligibility_url", "Official list of countries that can apply online"]] }),
  KWT: C({ flag: "🇰🇼", slug: "kuwait", purposes: ["tourism"],
    steps: [
      "Kenya is not on Kuwait's published list of nationalities for the direct tourist eVisa or visa on arrival.",
      "Use the sponsor-based or hotel-issued Tourist Visit route, with your passport and the sponsor's or hotel's documents.",
      "Confirm your route with the Ministry of Interior or the hotel/sponsor before paying anyone.",
    ],
    actions: [["sponsor", "application_url", "Contact the required sponsor/hotel — official rules"], ["requirements", "alternative_eligibility_url", "Official tourist-visa instructions (MOI)"]],
    checklist: [["Passport", "required", "application_url"], ["Sponsor or hotel documentation", "required", "application_url"]] }),
  OMN: C({ flag: "🇴🇲", slug: "oman", purposes: ["tourism"],
    steps: [
      "Kenya is not on Oman's lists for the 14-day visa exemption.",
      "Run the Royal Oman Police eligibility wizard with your nationality and any GCC residency.",
      "The wizard shows which unsponsored or sponsored visa types you can use — not every Kenyan applicant qualifies for an unsponsored visa.",
    ],
    actions: [["check_eligibility", "application_url", "Check eligibility (Royal Oman Police wizard)"], ["requirements", "requirements_url"]] }),
  MLT: C({ flag: "🇲🇹", slug: "malta", purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Malta is your main Schengen destination. This route is for short stays (Type C) only.",
      "Austria's Embassy in Kenya represents Malta for Schengen C visas.",
      "Use the Austria VFS Kenya process and select Malta as the destination where offered.",
    ],
    actions: [["visa_centre", "application_url", "Book/continue with official visa centre (Austria for Malta)"], ["requirements", "requirements_url"]] }),
  POL: C({ flag: "🇵🇱", slug: "poland", purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Poland is your main Schengen destination.",
      "Register for an appointment on e-Konsulat.",
      "Submit your application in person at the Polish Embassy in Nairobi, following its instructions.",
    ],
    actions: [["visa_centre", "appointment_or_submission_url", "Book an appointment on e-Konsulat (official)"], ["requirements", "requirements_url"]],
    checklist: [["e-Konsulat appointment registration", "required", "appointment_or_submission_url"]] }),
};

const EXTRA_LINK_FIELDS: [string, string][] = [
  ["form_url", "Official application form"],
  ["account_url", "Official online account"],
  ["eligibility_url", "Official eligibility list"],
  ["alternative_eligibility_url", "Official eligibility instructions"],
  ["local_instructions_url", "Local (Kenya) instructions"],
  ["authority_information_url", "Official authority information"],
];

export interface SeedDestination {
  code: string; name: string; slug: string; region: string; flag: string; isSchengen: boolean; displayOrder: number;
  category: { name: string; purposes: Purpose[]; conditionsSummary: string | null; schengenGroup: string | null };
  route: {
    nationality: string; passportType: PassportType; residence: string; routeType: string;
    applicationUrl: string | null; requirementsUrl: string | null; appointmentUrl: string | null;
    extraLinks: RouteLink[]; applicantRoute: string; eligibilityNote: string; extraCaveat: string | null;
    steps: string[]; actions: RouteAction[]; datasetStatus: string; sourceUrls: string[];
    lastVerifiedAt: string; verifiedBy: string;
  };
  checklist: { item: string; requirement: "required" | "conditional" | "suggestion"; sourceUrl: string | null }[];
  serviceRules: { serviceType: ServiceType; mode: ServiceMode; legalBasis: string; sourceUrl: string | null; approvedBy: string | null; approvedAt: string | null; note: string | null }[];
}

const NATIONALITY_CODES: Record<string, string> = { Kenya: "KEN" };

export function buildVisitVisaSeed(ds: VisitVisaDataset): SeedDestination[] {
  const prof = ds.default_applicant_profile;
  const nationality = NATIONALITY_CODES[prof.passport_nationality] ?? "KEN";
  const residence = NATIONALITY_CODES[prof.country_of_residence] ?? "KEN";
  const verifiedAt = `${ds.last_researched_at}T00:00:00+03:00`;
  const verifiedBy = `WorkAbroadHub research dataset v${ds.version} (researched ${ds.last_researched_at})`;
  return ds.destinations.map((d, i) => {
    const cur = CURATED[d.country_code];
    if (!cur) throw new Error(`No curated steps for ${d.country_code}`);
    const field = (f: string): string | null => (typeof d[f] === "string" && d[f] ? d[f] : null);
    const actions: RouteAction[] = cur.actions
      .map(([kind, f, label]) => ({ kind, label: label ?? ACTION_LABELS[kind], url: field(f) ?? "" }))
      .filter((a) => isSafeHttpUrl(a.url));
    const extraLinks: RouteLink[] = EXTRA_LINK_FIELDS.filter(([f]) => field(f)).map(([f, label]) => ({ label, url: field(f)! }));
    for (const u of (d.alternative_authority_portals as string[] | undefined) ?? []) extraLinks.push({ label: "Official authority portal", url: u });
    const flag = ds.service_compliance_flags.find((f) => f.destination === d.country_name);
    const regulated = REGULATED_CODES.has(d.country_code);
    const schengen = SCHENGEN_CODES.has(d.country_code);
    return {
      code: d.country_code, name: d.country_name, slug: cur.slug, region: d.region, flag: cur.flag,
      isSchengen: schengen, displayOrder: i + 1,
      category: { name: d.visa_category, purposes: cur.purposes, conditionsSummary: d.eligibility_note, schengenGroup: schengen ? "schengen_c" : null },
      route: {
        nationality, passportType: "ordinary", residence, routeType: d.route_type,
        applicationUrl: field("application_url"), requirementsUrl: field("requirements_url"), appointmentUrl: field("appointment_or_submission_url"),
        extraLinks, applicantRoute: d.kenyan_applicant_route, eligibilityNote: d.eligibility_note, extraCaveat: cur.extraCaveat ?? null,
        steps: cur.steps, actions, datasetStatus: d.verification_status, sourceUrls: d.source_urls ?? [],
        lastVerifiedAt: verifiedAt, verifiedBy,
      },
      checklist: (cur.checklist ?? []).map(([item, requirement, f]) => ({ item, requirement, sourceUrl: f ? field(f) : null })),
      serviceRules: [
        regulated
          ? { serviceType: "visit_visa_kit" as const, mode: "regulated_partner_required" as const, legalBasis: flag?.rule ?? "Paid immigration assistance is regulated in this country.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: "Blocked until a licensed adviser/partner is named (Tony, 17 Dec 2026)." }
          : { serviceType: "visit_visa_kit" as const, mode: "paid_support_approved" as const, legalBasis: "Visit Visa Document Pack, KES 499 (checklist, cover-letter draft, itinerary). Owner kept it on sale for non-regulated destinations.", sourceUrl: null, approvedBy: "Tony (owner) — chat decision 17 Dec 2026", approvedAt: "2026-12-17T00:00:00+03:00", note: "Confirm local licensing rules for paid help before scaling." },
        regulated
          ? { serviceType: "done_for_you" as const, mode: "regulated_partner_required" as const, legalBasis: flag?.rule ?? "Paid immigration assistance is regulated in this country.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: "Not offered until a licensed adviser/partner is named." }
          : { serviceType: "done_for_you" as const, mode: "paid_support_approved" as const, legalBasis: "Visit Visa Done-for-You, KES 3,500 per application: staff fill in the official form with the client, check documents, book the appointment and give a prep call. Government fees paid separately by the client. Full refund if we fail to submit; none if the embassy refuses.", sourceUrl: null, approvedBy: "Tony (owner) — chat decision 17 Dec 2026", approvedAt: "2026-12-17T00:00:00+03:00", note: "Owner to confirm with an advocate whether this needs any Kenyan licence beyond NEA." },
        ...(["document_assessment", "document_review"] as const).map((t) => regulated
          ? { serviceType: t, mode: "regulated_partner_required" as const, legalBasis: flag?.rule ?? "Paid immigration assistance is regulated in this country.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: "Not offered until a licensed adviser/partner is named." }
          : { serviceType: t, mode: "paid_support_approved" as const, legalBasis: t === "document_assessment" ? "Document assessment, KES 499: general guidance on which official-checklist documents the customer needs." : "Supporting-document review, KES 999: staff check uploaded documents against the official checklist and give written feedback. No alteration of documents.", sourceUrl: null, approvedBy: "Tony (owner) — chat decision 18 Dec 2026", approvedAt: "2026-12-18T00:00:00+03:00", note: "Owner to confirm with an advocate whether paid help needs any Kenyan licence beyond NEA." }),
        { serviceType: "application_preparation", mode: regulated ? "regulated_partner_required" : "directory_only", legalBasis: flag?.rule ?? "Not offered — directory only until the business verifies scope and local rules.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: null },
        { serviceType: "representation", mode: regulated ? "regulated_partner_required" : "directory_only", legalBasis: flag?.rule ?? "Not offered.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: null },
        { serviceType: "checklist_callback", mode: "administrative_support_only", legalBasis: "Free general travel-document checklist / callback. No fee, no immigration advice, no application preparation.", sourceUrl: null, approvedBy: "Default (free service)", approvedAt: "2026-12-17T00:00:00+03:00", note: null },
      ],
    };
  });
}
