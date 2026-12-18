/**
 * Visit Visa Assistance — official facts, eligibility checker, case model (2026-12-18).
 *
 * FACTS: researched 18 Dec 2026 from official government / embassy pages only.
 * Every fact carries its own status. "verified" = read on the cited official
 * page on that date. "awaiting_verification" = we could not confirm it on an
 * official page — the UI shows "Awaiting verification" and NO number, and
 * points to the official site. Third-party figures are never shown publicly.
 *
 * Stored per route in visit_visa_routes.facts (JSONB). The boot seed only
 * fills facts that are still empty, so admin edits are never overwritten.
 */
import {
  channelOf, decideRoute, GCC_CODES, PROFILE_COUNTRIES, purposeLabel, SCHENGEN_CODES,
  type ApplicantProfile, type Purpose, type RouteDecision, type VVDestination,
} from "./visit-visas";

// ─── Facts ──────────────────────────────────────────────────────────────────

export type FactStatus = "verified" | "awaiting_verification";

export interface Fact {
  text: string;
  status: FactStatus;
  sourceUrl?: string | null;
  verifiedAt?: string | null; // YYYY-MM-DD — date the official source was checked
  /** Staff member who reviewed the official source. Only then may the UI say "Verified". */
  reviewedBy?: string | null;
  reviewedAt?: string | null; // YYYY-MM-DD
}

/** Public verification label. "Verified" only after a named staff review (2026-12-18 brief §11). */
export function factBadge(f: Pick<Fact, "status" | "verifiedAt" | "reviewedBy" | "reviewedAt">): { kind: "staff_verified" | "source_checked" | "awaiting"; text: string } {
  const d = (x?: string | null) => (x ? new Date(`${x}T12:00:00+03:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
  if (f.status !== "verified") return { kind: "awaiting", text: "Awaiting verification" };
  if (f.reviewedBy && f.reviewedAt) return { kind: "staff_verified", text: `Verified by WorkAbroad Hub staff ${d(f.reviewedAt)}` };
  return { kind: "source_checked", text: `Official source checked ${d(f.verifiedAt)} — awaiting staff review` };
}

export interface FeeLine extends Fact {
  label: string;
  amount?: number | null;     // only for verified lines
  currency?: string | null;   // ISO 4217
  payTo: "government" | "visa_centre" | "sponsor";
}

export interface RouteFacts {
  kenyaRequirement?: Fact;
  fees?: FeeLine[];
  biometrics?: Fact;
  visaCentre?: Fact;
  appointment?: Fact;
  maxStay?: Fact;
  /** Official links, each with its own type, provider, status and review (seeded once, then admin-managed). */
  links?: OfficialLinkRec[];
  /** Bumped when the seed's content changes; lets the boot seed add new official items once. */
  seedVersion?: number;
}

export const FACTS_SEED_VERSION = 1;
const D = "2026-12-18";
const v = (text: string, sourceUrl: string): Fact => ({ text, status: "verified", sourceUrl, verifiedAt: D });
const a = (text: string, sourceUrl: string | null): Fact => ({ text, status: "awaiting_verification", sourceUrl, verifiedAt: null });
const fee = (label: string, amount: number, currency: string, payTo: FeeLine["payTo"], sourceUrl: string, text = ""): FeeLine =>
  ({ label, amount, currency, payTo, text, status: "verified", sourceUrl, verifiedAt: D });
const feeAwaiting = (label: string, payTo: FeeLine["payTo"], sourceUrl: string | null, text: string): FeeLine =>
  ({ label, amount: null, currency: null, payTo, text, status: "awaiting_verification", sourceUrl, verifiedAt: null });

const SCHENGEN_STAY = (src: string) => v("Up to 90 days in any 180-day period across the Schengen area.", src);
const SCHENGEN_BIOMETRICS = (src: string) =>
  v("Fingerprints are taken when you apply, unless yours were taken for a Schengen visa in the last 59 months (and in a few other exceptions).", src);
const EU_FEE = "https://home-affairs.ec.europa.eu/news/schengen-visa-fee-increased-11-june-2024-2024-06-13_en";

export const FACTS: Record<string, RouteFacts> = {
  GBR: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a Standard Visitor visa. Confirm with the official GOV.UK visa checker.", "https://www.gov.uk/check-uk-visa"),
    fees: [fee("Standard Visitor visa (up to 6 months)", 135, "GBP", "government", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa",
      "Longer visas cost more (2, 5 or 10 years). Not refunded if refused.")],
    biometrics: v("At your appointment you prove your identity and have your fingerprints and photo taken.", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa"),
    visaCentre: v("You choose and book the visa application centre as part of the online GOV.UK application.", "https://www.gov.uk/find-a-visa-application-centre"),
    appointment: v("Apply online no earlier than 3 months before you travel, then book the centre appointment during the application. Decisions usually take about 3 weeks.", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa"),
    maxStay: v("Up to 6 months per visit.", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa"),
  },
  ARE: {
    kenyaRequirement: v("Tourist visas are arranged by a UAE-based airline, licensed travel agency or hotel acting as sponsor. The UAE embassy does not issue tourist visas.", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa"),
    fees: [feeAwaiting("Tourist visa", "sponsor", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa", "Set by the sponsoring airline, agency or hotel. Get the price in writing from the sponsor before paying.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre — the sponsor applies for you.", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa"),
    appointment: v("No appointment — contact a licensed sponsor (airline, agency or hotel).", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa"),
  },
  CAN: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a visitor visa (temporary resident visa).", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/about-visitor-visa.html"),
    fees: [
      fee("Visitor visa processing fee", 100, "CAD", "government", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html", "Family of 5 or more: CAD 500."),
      fee("Biometrics fee", 85, "CAD", "government", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html", "First-time applicants pay it when they submit the application (unless exempt)."),
    ],
    biometrics: v("Wait for your biometrics instruction letter, then book biometrics as soon as possible.", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html"),
    visaCentre: v("Biometrics are given at the Canada Visa Application Centre in Nairobi (VFS Global) after IRCC instructs you. VFS does not decide visas.", "https://visa.vfsglobal.com/ken/en/can/"),
    appointment: v("Apply online in the IRCC Portal and pay by card. Book a biometrics appointment only after you receive the instruction letter.", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html"),
  },
  AUS: {
    kenyaRequirement: v("Apply for the Visitor visa (subclass 600) Tourist stream from outside Australia.", "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/visitor-600/tourist-stream-overseas"),
    fees: [feeAwaiting("Visitor visa (subclass 600) — Tourist stream", "government", "https://immi.homeaffairs.gov.au/visas/getting-a-visa/fees-and-charges", "Not yet confirmed on the official page. Check the current charge on Home Affairs before applying.")],
    biometrics: v("The department may ask for biometrics or health examinations after you lodge.", "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/visitor-600/tourist-stream-overseas"),
    visaCentre: a("Only if the department asks you to give biometrics.", null),
    appointment: v("Apply online through ImmiAccount. No appointment unless the department asks.", "https://online.immi.gov.au/lusc/login"),
  },
  SAU: {
    kenyaRequirement: v("Kenya is not on the standard tourist eVisa nationality list. Contact the Royal Saudi Embassy in Nairobi.", "https://visa.visitsaudi.com/Registration/Verify?lang=en"),
    fees: [feeAwaiting("Tourist visa (embassy route)", "government", "https://ke.saudiembassy.sa/en/Pages/default.aspx", "Ask the Royal Saudi Embassy in Nairobi for the current fee.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: a("Ask the Royal Saudi Embassy in Nairobi.", "https://ke.saudiembassy.sa/en/Pages/default.aspx"),
    appointment: a("Ask the Royal Saudi Embassy in Nairobi.", "https://ke.saudiembassy.sa/en/Pages/default.aspx"),
  },
  DEU: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa. The German Embassy Nairobi handles it only if Germany is your main destination.", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146"),
    fees: [
      fee("Schengen visa fee", 90, "EUR", "government", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146", "Children 6–12: €45; under 6: free. Paid in Kenyan shillings at the embassy's exchange rate."),
      fee("TLScontact service fee", 28.5, "EUR", "visa_centre", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146", "Paid in Kenyan shillings."),
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("Submit at TLScontact in Nairobi. Documents in original with 1 copy, in the order listed by the embassy.", "https://visas-de.tlscontact.com/visa/ke/keNBO2de/home"),
    appointment: v("Apply no more than 6 months and, as a rule, no later than 15 days before travel. Processing is about 2 weeks for complete applications (up to 45 days if incomplete).", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146"),
    maxStay: SCHENGEN_STAY("https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146"),
  },
  USA: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a B-1/B-2 visitor visa.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html"),
    fees: [fee("Visa application (MRV) fee", 185, "USD", "government", "https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/fees/fees-visa-services.html",
      "Non-refundable. A separate US 'visa integrity fee' has been legislated; check the official fee page for whether it is being charged.")],
    biometrics: a("Not confirmed on an official page — follow the embassy's interview instructions.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html"),
    visaCentre: v("No visa centre: you attend an interview at the U.S. Embassy in Nairobi.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html"),
    appointment: v("Complete the DS-160, pay the fee, then schedule your interview yourself using the U.S. Embassy Nairobi instructions.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html"),
  },
  QAT: {
    kenyaRequirement: v("Use Hayya's nationality check. Do not assume visa on arrival.", "https://hayya.qa/"),
    // 2026-12-18: fee from Qatar Tourism's official visa page (Kenya listed among nationalities that pay). Tourist visa (A1) only.
    fees: [fee("Hayya Tourist Visa (A1)", 100, "QAR", "government", "https://visitqatar.com/intl-en/plan-your-trip/visas",
      "The tourist visa (A1) fee Qatar Tourism states for nationalities that must pay, which includes Kenya. Applies to the Hayya tourist visa only; other Hayya visa types can cost differently, and Hayya shows the final fee before you pay.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre — apply online on Hayya.", "https://hayya.qa/"),
    appointment: v("No appointment — online application.", "https://hayya.qa/"),
  },
  TUR: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a visa (sticker visa through the embassy, not the eVisa).", "https://www.mfa.gov.tr/visa-information-for-foreigners.en.mfa"),
    fees: [feeAwaiting("Sticker visa", "government", "https://nairobi-emb.mfa.gov.tr/Mission/Index", "Ask the Turkish Embassy in Nairobi for the current fee.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: a("Turkish Embassy in Nairobi — confirm the current submission process with the embassy.", "https://nairobi-emb.mfa.gov.tr/Mission/Index"),
    appointment: a("Online pre-application and appointment — confirm with the embassy.", "https://nairobi-emb.mfa.gov.tr/Mission/Index"),
  },
  IRL: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a Short Stay (C) visa. Ireland is not in the Schengen area.", "https://www.irishimmigration.ie/coming-to-visit-ireland/how-to-apply-for-a-short-stay-c-visit-tourist-visa/"),
    fees: [
      fee("Single-entry visa", 60, "EUR", "government", "https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/", "Some applicants are exempt. Not refunded if refused or withdrawn."),
      fee("Multiple-entry visa", 100, "EUR", "government", "https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/"),
    ],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("Send documents to the Embassy of Ireland in Nairobi as your AVATS summary sheet instructs.", "https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/"),
    appointment: v("Apply online in AVATS no more than 3 months before travel, then follow the summary sheet.", "https://www.irishimmigration.ie/coming-to-visit-ireland/how-to-apply-for-a-short-stay-c-visit-tourist-visa/"),
  },
  NLD: {
    kenyaRequirement: v("Kenyan residents apply for a Schengen visa at VFS Global Nairobi when the Netherlands is the main destination.", "https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    fees: [
      fee("Schengen visa fee", 90, "EUR", "government", "https://www.netherlandsworldwide.nl/consular-fees/kenya", "Children 6–11: €45; under 6: free. Paid in Kenyan shillings at the current exchange rate."),
      feeAwaiting("VFS Global service charge", "visa_centre", "https://visa.vfsglobal.com/ken/en/nld/", "Always payable to VFS Global; see VFS for the amount."),
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("VFS Global application centre, Nairobi. Book the appointment yourself — not through an intermediary.", "https://visa.vfsglobal.com/ken/en/nld/"),
    appointment: v("Apply up to 6 months and at least 15 days before travel. Each person needs their own appointment.", "https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    maxStay: SCHENGEN_STAY("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
  },
  NZL: {
    kenyaRequirement: v("Check on the official page whether your passport needs a Visitor Visa or an NZeTA.", "https://www.immigration.govt.nz/visas/visitor-visa/"),
    fees: [fee("Visitor Visa", 441, "NZD", "government", "https://www.immigration.govt.nz/visas/visitor-visa/", "Shown as 'from NZD 441' — the exact charge depends on your circumstances.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre — apply online.", "https://www.immigration.govt.nz/visas/visitor-visa/"),
    appointment: v("Apply online. 80% of applications are decided within 2.5 weeks. Medicals or police certificates only if asked.", "https://www.immigration.govt.nz/visas/visitor-visa/"),
    maxStay: v("Up to 6 or 9 months.", "https://www.immigration.govt.nz/visas/visitor-visa/"),
  },
  LUX: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa. Luxembourg is represented by the Embassy of Belgium in Nairobi.", "https://mae.gouvernement.lu/en/missions-diplomatiques/missions-diplomatiques-et-consulaires-luxembourgeoises/kenya.html"),
    fees: [
      fee("Schengen visa fee (set EU-wide)", 90, "EUR", "government", EU_FEE, "Children 6–12: €45."),
      feeAwaiting("TLScontact (Belgium) service fee", "visa_centre", "https://visas-be.tlscontact.com/en-us/country/ke/vac/keNBO2be", "See TLScontact for the amount."),
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("TLScontact (Belgium) in Nairobi — confirm Luxembourg can be selected.", "https://visas-be.tlscontact.com/en-us/country/ke/vac/keNBO2be"),
    appointment: a("Book through TLScontact (Belgium) — confirm the current steps there.", "https://visas-be.tlscontact.com/en-us/country/ke/vac/keNBO2be"),
    maxStay: SCHENGEN_STAY(EU_FEE),
  },
  BHR: {
    kenyaRequirement: v("Kenya is on Bahrain's official list of countries that can apply online. Run the eligibility check first.", "https://www.evisa.gov.bh/list-of-online-visa-country.html"),
    fees: [feeAwaiting("eVisa", "government", "https://www.evisa.gov.bh/", "Shown on the official eVisa site for the visa type you choose. Payment does not guarantee approval.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre — apply on the official eVisa site.", "https://www.evisa.gov.bh/"),
    appointment: v("No appointment — online application after the eligibility check.", "https://www.evisa.gov.bh/"),
  },
  KWT: {
    kenyaRequirement: v("Kenya is not on the list for the direct tourist eVisa / visa on arrival. Use the sponsor or hotel route.", "https://kuwaitvisa.moi.gov.kw/tourist-visa-instructions"),
    fees: [feeAwaiting("Tourist visit visa", "government", "https://www.e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/TouristVisitVisa.aspx", "Confirm with the Ministry of Interior or your sponsor/hotel.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre — the sponsor or hotel applies.", "https://www.e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/TouristVisitVisa.aspx"),
    appointment: v("No appointment — through your sponsor or hotel.", "https://www.e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/TouristVisitVisa.aspx"),
  },
  OMN: {
    kenyaRequirement: v("Kenya is not on Oman's 14-day visa-exemption lists. Use the Royal Oman Police eligibility wizard.", "https://evisa.rop.gov.om/visa-eligibility"),
    fees: [feeAwaiting("eVisa", "government", "https://evisa.rop.gov.om/visa-eligibility", "Shown by the ROP eVisa system for the visa type it offers you.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre — apply on the Royal Oman Police eVisa site if eligible.", "https://evisa.rop.gov.om/visa-eligibility"),
    appointment: v("No appointment — online, after the eligibility wizard.", "https://evisa.rop.gov.om/visa-eligibility"),
  },
  MLT: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa. Austria's Embassy in Kenya represents Malta for Schengen C visas.", "https://visa.vfsglobal.com/ken/en/aut/"),
    fees: [
      fee("Schengen visa fee (set EU-wide)", 90, "EUR", "government", EU_FEE, "Children 6–12: €45."),
      feeAwaiting("VFS Global (Austria) service fee", "visa_centre", "https://visa.vfsglobal.com/ken/en/aut/", "See VFS Global for the amount."),
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("VFS Global (Austria) in Nairobi — select Malta as the destination.", "https://visa.vfsglobal.com/ken/en/aut/"),
    appointment: a("Book through VFS Global (Austria) — confirm the current steps there.", "https://visa.vfsglobal.com/ken/en/aut/"),
    maxStay: SCHENGEN_STAY(EU_FEE),
  },
  POL: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa from the Polish Embassy in Nairobi when Poland is the main destination.", "https://www.gov.pl/web/kenya/c-type-schengen-visa"),
    fees: [fee("Schengen visa fee", 90, "EUR", "government", "https://www.gov.pl/web/kenya/c-type-schengen-visa", "Children 6–12: €45; 6 and under: free. Cash only, paid at the counter. Not returned if refused.")],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("No visa centre: submit in person at the Polish Embassy consular section, Red Hill Road 58 (off Limuru Road), Nairobi — Tue–Thu, 9:30–12:30.", "https://www.gov.pl/web/kenya/c-type-schengen-visa"),
    appointment: v("Book on e-Konsulat at least 2 months ahead (new slots are released in batches and go quickly). Apply no earlier than 3 months before travel. Decision usually within 15 days.", "https://www.gov.pl/web/kenya/c-type-schengen-visa"),
    maxStay: SCHENGEN_STAY("https://www.gov.pl/web/kenya/c-type-schengen-visa"),
  },
};

/** Official document lists copied from embassy pages (added to the checklist once, tagged with seed keys). */
export const OFFICIAL_CHECKLISTS: Record<string, { item: string; requirement: "required" | "conditional"; sourceUrl: string }[]> = {
  DEU: [
    "Completed and signed application form (VIDEX)",
    "One recent biometric colour photo (white background)",
    "Passport + 1 copy of the data page (2 blank pages; valid 3+ months after you leave the Schengen area)",
    "Detailed travel programme / itinerary",
    "Proof of accommodation for the whole stay (no cancelled bookings)",
    "Employer letter with position and approved leave + last 3 months' salary slips certified by the employer (employees)",
    "Last 3 months' bank statements (incl. M-Pesa) stamped by the bank or Safaricom — M-Pesa alone is not enough",
    "Travel health insurance, minimum €30,000, valid in all Schengen countries (Kenyan insurers only if on the approved list)",
    "Proof of family ties and other ties to Kenya (e.g. children's birth certificates, title deeds)",
  ].map((item) => ({ item, requirement: "required" as const, sourceUrl: "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146" })),
  POL: [
    "Visa application form filled in e-Konsulat, printed and signed",
    "One 3.5 x 4.5 cm colour photo, white background, under 6 months old",
    "Passport issued within 10 years, valid 3+ months after return, 2 blank pages + copy of the data page",
    "Travel medical insurance, minimum €30,000 (approved insurers list)",
    "Copy of ID confirming you live in the consular district",
    "Proof of funds: bank statement, or credit card with certificate, or 3 months' income certificate",
    "Proof of accommodation (invitation or hotel booking)",
    "Document confirming the purpose of your stay",
    "Return flight reservation",
  ].map((item) => ({ item, requirement: "required" as const, sourceUrl: "https://www.gov.pl/web/kenya/c-type-schengen-visa" })),
  NLD: [
    { item: "Schengen application form completed online (with its unique code), printed and signed", requirement: "required", sourceUrl: "https://consular.mfaservices.nl/schengen-visa/short-stay?lang=en" },
    { item: "All documents on the VFS Global checklist for your travel purpose", requirement: "required", sourceUrl: "https://visa.vfsglobal.com/one-pager/netherlands/kenya/english/#short-stay-schengen-visa" },
  ],
  CAN: [
    { item: "Digital copy of your passport (valid at least 6 months from travel), incl. pages with stamps or visas", requirement: "required", sourceUrl: "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html" },
    { item: "Documents on your personalised checklist in the IRCC Portal", requirement: "required", sourceUrl: "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html" },
    { item: "Recommended: travel history, itinerary, 6 months of bank statements, employer letter", requirement: "conditional", sourceUrl: "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html" },
  ],
  NZL: [
    { item: "Proof of funds: at least NZD 1,000 a month (NZD 400 if accommodation is prepaid) or an acceptable sponsor", requirement: "required", sourceUrl: "https://www.immigration.govt.nz/visas/visitor-visa/" },
    { item: "Passport valid 3+ months after you leave New Zealand; one acceptable photo", requirement: "required", sourceUrl: "https://www.immigration.govt.nz/visas/visitor-visa/" },
  ],
  GBR: [
    { item: "Passport valid for your whole stay", requirement: "required", sourceUrl: "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa" },
    { item: "Travel dates, where you'll stay, trip cost, annual income and address details for the online form", requirement: "required", sourceUrl: "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa" },
    { item: "Certified English translations of documents not in English or Welsh", requirement: "conditional", sourceUrl: "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa" },
  ],
};

// ─── Money display (government fees only — never mixed with our prices) ────

export function formatFee(l: FeeLine): string {
  if (l.status !== "verified" || l.amount == null || !l.currency) return "Awaiting verification";
  const n = Number.isInteger(l.amount) ? l.amount.toLocaleString("en-GB") : l.amount.toFixed(2);
  const sym: Record<string, string> = { GBP: "£", EUR: "€", USD: "US$", CAD: "CAD ", NZD: "NZD ", AUD: "AUD " };
  return `${sym[l.currency] ?? `${l.currency} `}${n}`;
}

export const PAY_TO_LABEL: Record<FeeLine["payTo"], string> = {
  government: "Paid to the government / embassy",
  visa_centre: "Paid to the official visa centre",
  sponsor: "Paid to the sponsor",
};

// ─── Eligibility checker ────────────────────────────────────────────────────

export interface EligibilityInput {
  profile: ApplicantProfile;
  destinationCode: string;
  /** "other" = a purpose not listed → always manual review. */
  purpose: Purpose | "other";
  durationDays: number;
  /** Answers to destination-specific questions (keys from QUESTIONS). */
  answers: Record<string, string>;
}

export interface Question { key: string; text: string; options: { value: string; label: string }[] }

/** Extra questions, only where the official route depends on them. */
/** Default answer for a question, derived from the profile where possible. */
export function defaultAnswer(key: string, profile: ApplicantProfile): string {
  if (key === "gccResident") return GCC_CODES.has(profile.residence) ? "yes" : "no";
  return "";
}

export function questionsFor(destinationCode: string, _profile: ApplicantProfile): Question[] {
  const q: Question[] = [];
  if (SCHENGEN_CODES.has(destinationCode)) {
    q.push({
      key: "schengenMain", text: "Will you spend the most nights of your Schengen trip in this country (or enter the Schengen area here first, if your stays are equal)?",
      options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No — another Schengen country" }, { value: "unsure", label: "Not sure yet" }],
    });
  }
  if (destinationCode === "ARE" || destinationCode === "KWT") {
    q.push({
      key: "sponsor", text: "Do you have a sponsor (licensed agency, airline, hotel or a host who can sponsor you)?",
      options: [{ value: "yes", label: "Yes" }, { value: "no", label: "Not yet" }],
    });
  }
  if (destinationCode === "OMN" || destinationCode === "QAT" || destinationCode === "BHR") {
    q.push({
      key: "gccResident", text: "Do you hold a residence permit in a Gulf (GCC) country?",
      options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }],
    });
  }
  q.push({
    key: "refusedBefore", text: "Have you ever been refused a visa or entry to any country?",
    options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }],
  });
  return q;
}

/** Maximum visitor stay we can state from an OFFICIAL source (days). Others: unknown → no claim. */
const MAX_DAYS: Record<string, { days: number; text: string }> = {
  GBR: { days: 183, text: "The Standard Visitor visa allows up to 6 months per visit." },
  NZL: { days: 274, text: "The Visitor Visa allows up to 6 or 9 months." },
  ...Object.fromEntries([...SCHENGEN_CODES].map((c) => [c, { days: 90, text: "A Schengen short-stay visa allows up to 90 days in any 180-day period." }])),
};

export type CheckLevel = "info" | "warning" | "stop";
export interface CheckNote { level: CheckLevel; text: string }

/** The six transparent result states (brief §4). Route guidance only — never a visa decision. */
export type CheckOutcome = "direct_online" | "embassy_or_centre" | "sponsor" | "more_info" | "manual_review" | "official_confirmation";
export const CHECK_OUTCOME_LABEL: Record<CheckOutcome, string> = {
  direct_online: "Direct online route appears to apply",
  embassy_or_centre: "Embassy or visa-centre route required",
  sponsor: "Sponsor, host or approved-channel route required",
  more_info: "More information needed",
  manual_review: "Manual review required",
  official_confirmation: "Official authority confirmation required",
};

export interface EligibilityResult {
  decision: RouteDecision;
  outcome: CheckOutcome;
  /** Date and official sources of the route rules used for this result. */
  rulesCheckedAt: string | null;
  sources: string[];
  notes: CheckNote[];
  /** True only when our checked route applies (profile + purpose + duration + answers). Never means "approved". */
  routeApplies: boolean;
  summary: string;
}

export function evaluateEligibility(dest: Pick<VVDestination, "code" | "name" | "category" | "routes">, input: EligibilityInput): EligibilityResult {
  const isOther = input.purpose === "other";
  const decision = decideRoute(dest, input.profile, isOther ? null : (input.purpose as Purpose));
  const notes: CheckNote[] = [];
  let ok = decision.outcome === "route";
  if (decision.outcome !== "route") notes.push({ level: "warning", text: decision.message });

  const days = Math.max(0, Math.floor(Number(input.durationDays) || 0));
  const max = MAX_DAYS[dest.code];
  if (days <= 0) notes.push({ level: "warning", text: "Enter how many days you plan to stay." });
  else if (max && days > max.days) {
    ok = false;
    notes.push({ level: "stop", text: `${max.text} A ${days}-day stay needs a different (long-stay) visa — check the official site.` });
  }
  const ans = input.answers ?? {};
  if (SCHENGEN_CODES.has(dest.code) && ans.schengenMain === "no") {
    ok = false;
    notes.push({ level: "stop", text: `Apply to the Schengen country where you'll spend the most time — not ${dest.name}. Open that country's page instead.` });
  } else if (SCHENGEN_CODES.has(dest.code) && ans.schengenMain === "unsure") {
    notes.push({ level: "warning", text: "Decide your main Schengen country first: the one with the most nights (or the first you enter, if equal)." });
  }
  if ((dest.code === "ARE" || dest.code === "KWT") && ans.sponsor === "no") {
    notes.push({ level: "warning", text: "You need a sponsor first. Only use licensed agencies, airlines or hotels, and get the price in writing." });
  }
  if (ans.gccResident === "yes" && (dest.code === "OMN" || dest.code === "QAT" || dest.code === "BHR")) {
    notes.push({ level: "info", text: "GCC residents may have different options — answer the official eligibility check with your residence details." });
  }
  if (isOther) {
    ok = false;
    notes.push({ level: "warning", text: "Your purpose isn't one of the listed visitor purposes. A team member or the official authority needs to look at it — visitor visas never allow work." });
  }
  if (ans.refusedBefore === "yes") {
    notes.push({ level: "info", text: "Declare any previous refusal honestly on the official form. Hiding it is a common reason for refusal or bans." });
  }
  const resName = PROFILE_COUNTRIES.find((c) => c.code === input.profile.residence)?.name ?? "your country";
  const needsInfo = days <= 0 || (SCHENGEN_CODES.has(dest.code) && ans.schengenMain === "unsure");
  const channel = decision.route ? channelOf(decision.route.routeType) : null;
  const outcome: CheckOutcome = isOther ? "manual_review"
    : needsInfo ? "more_info"
    : !ok ? "official_confirmation"
    : channel === "online" ? "direct_online"
    : channel === "visa_centre" || channel === "embassy" ? "embassy_or_centre"
    : channel === "sponsor" ? "sponsor"
    : "official_confirmation"; // live eligibility checks: the official site decides
  if (ok && needsInfo) ok = false;
  const summary = ok
    ? `The official route below applies to your answers (${purposeLabel(input.purpose).toLowerCase()}, ${days} days, applying from ${resName}). This is not a visa decision — only the official authority decides.`
    : "Your answers don't match the route we've checked. Use the official site for your situation before paying anyone.";
  notes.push({ level: "info", text: "No one can guarantee a visa. WorkAbroad Hub is not a government agency or visa decision-maker." });
  // When our checked route doesn't fit the answers, never show apply / book buttons — only the official requirements.
  const shown = ok ? decision : { ...decision, actions: decision.actions.filter((x) => x.kind === "requirements") };
  return {
    decision: shown, outcome, notes, routeApplies: ok, summary,
    rulesCheckedAt: decision.route?.lastVerifiedAt ?? null, sources: decision.route?.sourceUrls ?? [],
  };
}

// ─── Cases (paid assistance) ────────────────────────────────────────────────

export const CASE_STATUSES = ["awaiting_payment", "paid", "in_review", "action_needed", "in_progress", "guidance_delivered", "completed", "closed", "cancelled", "refunded"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  awaiting_payment: "Awaiting payment",
  paid: "Received",
  in_review: "Under review",
  action_needed: "Awaiting your information",
  in_progress: "In progress",
  guidance_delivered: "Guidance delivered",
  completed: "Completed",
  closed: "Closed",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/** The customer-visible progress steps. */
export const CASE_STEPS: CaseStatus[] = ["awaiting_payment", "paid", "in_review", "guidance_delivered", "completed"];
/** These statuses track only WorkAbroad Hub's assistance — never the embassy application. */
export const CASE_STATUS_DISCLAIMER = "This tracks WorkAbroad Hub's assistance only — not your visa application. Only the embassy or immigration authority can tell you the status of your visa application.";

/** Case status as the customer should see it, given the server-side payment status of its order. */
export function effectiveCaseStatus(caseStatus: CaseStatus, orderStatus: string | null | undefined): CaseStatus {
  const ps = paymentState(orderStatus);
  if (ps === "refunded") return "refunded";
  if (caseStatus === "awaiting_payment" && ps === "successful") return "paid";
  return caseStatus;
}

export type PaymentState = "pending" | "successful" | "failed" | "cancelled" | "expired" | "refunded";
/** Payment state from the server-side order record only (set by the verified M-Pesa / PayPal pipeline). */
export function paymentState(orderStatus: string | null | undefined): PaymentState {
  const s = String(orderStatus ?? "").toLowerCase();
  if (["paid", "processing", "completed", "awaiting_review", "success"].includes(s)) return "successful";
  if (["refunded", "refund_processed"].includes(s)) return "refunded";
  if (["failed", "payment_failed"].includes(s)) return "failed";
  if (["cancelled", "canceled"].includes(s)) return "cancelled";
  if (["expired", "abandoned"].includes(s)) return "expired";
  return "pending";
}
export const PAYMENT_STATE_LABEL: Record<PaymentState, string> = {
  pending: "Payment pending", successful: "Paid", failed: "Payment failed", cancelled: "Payment cancelled", expired: "Payment expired", refunded: "Refunded",
};

// ─── Packages, terms and consent (2026-12-18 next phase §5) ────────────────

/** Version customers accept before paying. Bump when the terms page text changes. */
export const VV_TERMS_VERSION = "vv-assistance-terms-2026-12-18-v1";

/**
 * Published terms versions (newest first). A package can only point at a version
 * listed here, so the text customers read on /visit-visas/terms always matches the
 * version they accept. To change the terms: edit the terms page, add a NEW version
 * here and bump VV_TERMS_VERSION — earlier acceptances keep their own version.
 */
export const VV_TERMS_HISTORY: { version: string; publishedAt: string; status: string; summary: string }[] = [
  { version: VV_TERMS_VERSION, publishedAt: "2026-12-18", status: "Draft v1 — live, pending legal review",
    summary: "Scope (what we do / don't do), service fees vs government fees, cancellations and refunds, documents and data (90-day deletion, no AI training), status updates, no work on a visitor visa." },
];
export const isPublishedTermsVersion = (v: string) => VV_TERMS_HISTORY.some((h) => h.version === v);

/** Packages that may amount to regulated immigration advice somewhere — for legal review (2026-12-18). */
export const LEGAL_REVIEW_FLAGS: Record<string, { level: "review" | "high"; reason: string }> = {
  visit_visa_kit: { level: "review", reason: "General guidance pack tailored to a destination. Lowest risk, but it is AI-written for the customer's trip — confirm it stays general information, not advice." },
  visit_visa_assessment: { level: "high", reason: "Tells a customer which documents THEY need based on their situation — tailored advice. Licensed-only in the UK, Canada, Australia, USA and New Zealand; other destinations and Kenya not yet confirmed." },
  visit_visa_document_review: { level: "high", reason: "Reviews a customer's own documents and advises on gaps — tailored advice. Same licensing questions as the assessment." },
  visit_visa_done_for_you: { level: "high", reason: "Helps complete official forms and book appointments — 'preparing an application' is regulated in several countries. Needs a Kenyan advocate's opinion (Advocates Act) and destination checks before scaling." },
};

export interface PackageContent {
  slug: AssistanceSlug; title: string; summary: string; inclusions: string[]; exclusions: string[];
  regulatedNote: string; turnaround: string | null; termsVersion: string; sortOrder: number; active: boolean;
}
const COMMON_EXCLUSIONS = [
  "Government and visa-centre fees (you pay these directly to the official recipient)",
  "Any guarantee of visa approval, processing time or outcome",
  "Signing or submitting the application on your behalf",
];
const REGULATED_NOTE = "Not regulated immigration or legal advice. For the UK, Canada, Australia and the USA, paid help must come from a licensed adviser — we don't sell it there.";

/** Initial package content (inserted once; then edited in admin). Prices live in the services table. */
export const DEFAULT_PACKAGES: PackageContent[] = [
  { slug: "visit_visa_kit", title: "Application Guidance", summary: "Your official checklist, route walkthrough and general process guidance as a personal document pack.",
    inclusions: ["Personal checklist based on the official requirements", "Walkthrough of the official route for your destination", "Cover-letter draft and sample itinerary for you to adapt", "Common interview questions to practise"],
    exclusions: [...COMMON_EXCLUSIONS, "Review of your actual documents"], regulatedNote: REGULATED_NOTE, turnaround: null, termsVersion: VV_TERMS_VERSION, sortOrder: 10, active: true },
  { slug: "visit_visa_assessment", title: "Document Assessment", summary: "A team member reviews your trip and tells you which documents the official checklist needs from you, and what's missing.",
    inclusions: ["Review of your trip details and situation", "Personal list of documents required by the official checklist", "What's missing and how to get it", "Answers through your private request page"],
    exclusions: [...COMMON_EXCLUSIONS, "Checking the documents themselves (see Document Review)"], regulatedNote: REGULATED_NOTE, turnaround: null, termsVersion: VV_TERMS_VERSION, sortOrder: 20, active: true },
  { slug: "visit_visa_document_review", title: "Document Review", summary: "Upload your supporting documents privately; we check them against the published checklist and point out missing or inconsistent items.",
    inclusions: ["Private, secure upload", "Each document checked against the published checklist", "Written feedback on missing or inconsistent items", "One re-check after you fix issues"],
    exclusions: [...COMMON_EXCLUSIONS, "An official assessment — only the authority assesses your application", "Creating or altering documents"], regulatedNote: REGULATED_NOTE, turnaround: null, termsVersion: VV_TERMS_VERSION, sortOrder: 30, active: true },
  { slug: "visit_visa_done_for_you", title: "Application Preparation Assistance", summary: "Guided help completing the official form and organising your information and documents. You review and approve everything before you submit.",
    inclusions: ["Guided session to complete the official form with you", "Document organisation and a final check", "Help booking the official appointment", "WhatsApp prep call before your appointment"],
    exclusions: [...COMMON_EXCLUSIONS], regulatedNote: REGULATED_NOTE, turnaround: null, termsVersion: VV_TERMS_VERSION, sortOrder: 40, active: true },
];

export interface ConsentInput { scope: boolean; terms: boolean; privacy: boolean; refund: boolean; termsVersion: string }
/** All four acceptances are required, for the current terms version. */
export function validateConsent(raw: unknown, expectedVersion: string): { ok: true; value: ConsentInput } | { ok: false; error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.scope !== true || r.terms !== true || r.privacy !== true || r.refund !== true) {
    return { ok: false, error: "Please accept the service scope, terms, privacy notice and refund policy before paying." };
  }
  if (r.termsVersion !== expectedVersion) return { ok: false, error: "The terms were updated — please review and accept them again." };
  return { ok: true, value: { scope: true, terms: true, privacy: true, refund: true, termsVersion: expectedVersion } };
}

export const UPLOAD_CONSENT_TEXT =
  "I agree that WorkAbroad Hub staff may view the documents I upload, only to provide the service I bought. They are stored privately, never shared or used to train AI, and deleted 90 days after my request closes (or sooner if I delete them).";

export const ASSISTANCE_SERVICES = {
  visit_visa_kit: { title: "Application guidance pack", short: "Guidance" },
  visit_visa_assessment: { title: "Document assessment", short: "Assessment" },
  visit_visa_document_review: { title: "Supporting-document review", short: "Document review" },
  visit_visa_done_for_you: { title: "Application preparation (done-for-you)", short: "Preparation" },
} as const;
export type AssistanceSlug = keyof typeof ASSISTANCE_SERVICES;
export const ASSISTANCE_SLUGS = Object.keys(ASSISTANCE_SERVICES) as AssistanceSlug[];

// ─── Document upload rules ──────────────────────────────────────────────────

export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOAD_MAX_PER_CASE = 25;
export const UPLOAD_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const FILE_RETENTION_DAYS_AFTER_CLOSE = 90;

/** Checks the file's real type from its first bytes — the declared MIME type alone is not trusted. */
export function sniffFileType(buf: Uint8Array): (typeof UPLOAD_MIME)[number] | null {
  if (buf.length < 12) return null;
  const s = (i: number, n: number) => String.fromCharCode(...buf.slice(i, i + n));
  if (s(0, 5) === "%PDF-") return "application/pdf";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && s(1, 3) === "PNG") return "image/png";
  if (s(0, 4) === "RIFF" && s(8, 4) === "WEBP") return "image/webp";
  return null;
}

export function safeDocLabel(raw: unknown): string {
  return String(raw ?? "").replace(/[^\p{L}\p{N} ,.()'&/-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Document";
}

// ─── Official links (2026-12-18 next-phase brief §3D, §7, §11) ──────────────
// Each official link is its own record: type, provider kind, status, checked
// date, staff review and notes. Government sites are kept visually distinct
// from private visa-application centres and commercial sponsors.

export const LINK_TYPES = ["requirements", "application", "appointment", "fees", "contact"] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export const LINK_TYPE_LABEL: Record<LinkType, string> = {
  requirements: "Official requirements",
  application: "Official application / form",
  appointment: "Appointment, biometrics or submission",
  fees: "Official fees",
  contact: "Embassy / consular contact",
};
export type LinkProvider = "government" | "visa_centre" | "sponsor";
export const PROVIDER_LABEL: Record<LinkProvider, string> = {
  government: "Government website",
  visa_centre: "Official visa centre (private company appointed by the government)",
  sponsor: "Sponsor / intermediary",
};
export const LINK_STATUSES = ["draft", "pending_verification", "verified", "stale", "broken", "disabled"] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

export interface OfficialLinkRec {
  type: LinkType;
  label: string;
  url: string;
  provider: LinkProvider;
  status: LinkStatus;
  checkedAt?: string | null;   // YYYY-MM-DD the source was last checked
  reviewedBy?: string | null;  // staff member who reviewed it
  reviewedAt?: string | null;
  notes?: string | null;
}

export function providerOf(url: string): LinkProvider {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (/vfsglobal\.com$|tlscontact\.com$/.test(h)) return "visa_centre";
  } catch { /* fall through */ }
  return "government";
}

/**
 * Status shown to the public: a stored status, downgraded to "stale" when the
 * check is older than the review threshold, or "broken" when the latest link
 * check failed. Only "verified" and "pending_verification" (source checked,
 * awaiting staff review) links may be shown as active official actions.
 */
export function effectiveLinkStatus(l: Pick<OfficialLinkRec, "status" | "checkedAt" | "reviewedAt">, opts: { now?: Date; thresholdDays?: number; broken?: boolean } = {}): LinkStatus {
  if (l.status === "disabled" || l.status === "draft") return l.status;
  if (opts.broken || l.status === "broken") return "broken";
  const last = l.reviewedAt || l.checkedAt;
  const t = last ? Date.parse(`${last}T12:00:00+03:00`) : NaN;
  const days = Number.isNaN(t) ? Infinity : ((opts.now ?? new Date()).getTime() - t) / 86_400_000;
  if (days > (opts.thresholdDays ?? 30) || l.status === "stale") return "stale";
  return l.status;
}
export const isActiveLinkStatus = (s: LinkStatus) => s === "verified" || s === "pending_verification";

export const LINK_STATUS_LABEL: Record<LinkStatus, string> = {
  draft: "Draft",
  pending_verification: "Official source checked — awaiting staff review",
  verified: "Verified by WorkAbroad Hub staff",
  stale: "Needs re-checking — use with care",
  broken: "Link not working — check the official requirements page",
  disabled: "Not for this applicant profile",
};

/** Builds the initial link records for a destination from the research dataset (status: pending staff review). */
export function seedOfficialLinks(code: string, d: Record<string, any>, checkedAt: string): OfficialLinkRec[] {
  const out: OfficialLinkRec[] = [];
  const add = (type: LinkType, label: string, url: unknown, extra: Partial<OfficialLinkRec> = {}) => {
    if (typeof url !== "string" || !/^https:\/\//.test(url) || out.some((x) => x.url === url && x.type === type)) return;
    out.push({ type, label, url, provider: providerOf(url), status: "pending_verification", checkedAt, reviewedBy: null, reviewedAt: null, notes: null, ...extra });
  };
  add("requirements", "Official visitor visa requirements", d.requirements_url);
  if (code === "TUR") add("application", "Turkish eVisa site", d.application_url, { status: "disabled", notes: "The Turkish MFA says ordinary Kenyan passport holders need a sticker visa through the embassy — not the eVisa." });
  else if (code === "SAU") add("application", "Saudi tourist eVisa", d.application_url, { status: "disabled", notes: "Kenya is not on the standard tourist eVisa nationality list." });
  else if (code === "DEU") add("application", "VIDEX application form", d.form_url);
  else if (code === "AUS") add("application", "ImmiAccount (apply online)", d.account_url);
  else if (code !== "LUX" && code !== "MLT") add("application", "Official application portal", d.application_url);
  if (code === "CAN") add("application", "IRCC online account", d.account_url);
  if (code === "SAU" || code === "TUR") add("contact", code === "SAU" ? "Royal Saudi Embassy, Nairobi" : "Turkish Embassy, Nairobi", d.appointment_or_submission_url);
  else add("appointment", code === "POL" ? "e-Konsulat appointment booking" : "Appointment / submission", d.appointment_or_submission_url);
  if (code === "IRL") add("contact", "Embassy of Ireland, Kenya — submission instructions", d.local_instructions_url);
  if (code === "BHR") add("requirements", "Countries that can apply online", d.eligibility_url);
  if (code === "KWT") add("requirements", "MOI tourist visa instructions", d.alternative_eligibility_url);
  if (code === "QAT") add("contact", "Ministry of Interior — visa information", d.authority_information_url);
  if (code === "LUX") add("contact", "Luxembourg MFA — Kenya representation", d.requirements_url);
  const fee = FACTS[code]?.fees?.find((f) => f.sourceUrl)?.sourceUrl;
  if (fee) add("fees", "Official fee information", fee);
  return out;
}

/** Plain-language definitions (brief §11). */
export const GLOSSARY: { term: string; meaning: string }[] = [
  { term: "Schengen Type C visa", meaning: "A short-stay visa for the Schengen area (incl. Germany, Netherlands, Luxembourg, Malta, Poland): up to 90 days in any 180 days. One visa covers the whole area; apply to your main destination." },
  { term: "TRV", meaning: "Temporary Resident Visa — Canada's visitor visa." },
  { term: "B-1/B-2", meaning: "US visitor visas: B-1 for short business visits, B-2 for tourism, family visits or medical treatment." },
  { term: "Standard Visitor visa", meaning: "The UK's main visitor visa, usually up to 6 months per visit." },
  { term: "Subclass 600", meaning: "Australia's Visitor visa. The Tourist stream covers holidays and visiting family or friends." },
  { term: "eVisa", meaning: "A visa you apply for and receive online. Only some nationalities can use each country's eVisa." },
  { term: "NZeTA / ETA", meaning: "An electronic travel authority for visa-free nationalities — not a visa, and not available to every passport." },
  { term: "Visa application centre (VFS Global, TLScontact)", meaning: "Private companies appointed by governments to take documents and biometrics. They do not decide visas." },
  { term: "Biometrics", meaning: "Fingerprints and a photo taken for your application." },
  { term: "Sponsor", meaning: "A person, hotel, airline or licensed agency that applies for or supports your visa (common in the Gulf)." },
];

/** Removes action buttons whose link is not active (stale, broken, disabled, draft). */
export function activeActionsOnly<T extends { url: string }>(actions: T[], links: (OfficialLinkRec & { effective?: LinkStatus })[]): T[] {
  const inactive = new Set(links.filter((l) => !isActiveLinkStatus(l.effective ?? l.status)).map((l) => l.url));
  return actions.filter((a) => !inactive.has(a.url));
}
