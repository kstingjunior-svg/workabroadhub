// shared/visit-visas.ts
var DEFAULT_PROFILE = { nationality: "KEN", passportType: "ordinary", residence: "KEN" };
var PASSPORT_TYPES = [
  { value: "ordinary", label: "Ordinary passport" },
  { value: "diplomatic", label: "Diplomatic passport" },
  { value: "official", label: "Official passport" },
  { value: "service", label: "Service passport" },
  { value: "special", label: "Special passport" },
  { value: "other", label: "Other travel document" }
];
var PROFILE_COUNTRIES = [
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
  { code: "OTH", name: "Other country" }
];
var GCC_CODES = /* @__PURE__ */ new Set(["ARE", "SAU", "QAT", "KWT", "OMN", "BHR"]);
function profileLabel(p) {
  const n = PROFILE_COUNTRIES.find((c) => c.code === p.nationality)?.name ?? p.nationality;
  const r = PROFILE_COUNTRIES.find((c) => c.code === p.residence)?.name ?? p.residence;
  const t = PASSPORT_TYPES.find((x) => x.value === p.passportType)?.label.toLowerCase() ?? p.passportType;
  return `${n} ${t}, living in ${r}`;
}
function sanitizeProfile(raw) {
  const code = (v2, d) => {
    const s = String(v2 ?? "").toUpperCase();
    return PROFILE_COUNTRIES.some((c) => c.code === s) ? s : d;
  };
  const pt = String(raw?.passportType ?? "");
  return {
    nationality: code(raw?.nationality, DEFAULT_PROFILE.nationality),
    passportType: PASSPORT_TYPES.some((x) => x.value === pt) ? pt : DEFAULT_PROFILE.passportType,
    residence: code(raw?.residence, DEFAULT_PROFILE.residence)
  };
}
var PURPOSES = [
  { value: "tourism", label: "Tourism / holiday" },
  { value: "family_friends", label: "Visiting family or friends" },
  { value: "business", label: "Business visitor" },
  { value: "event", label: "Event / conference" },
  { value: "medical", label: "Medical visit" }
];
var purposeLabel = (p) => PURPOSES.find((x) => x.value === p)?.label ?? p;
var CHANNEL_LABELS = {
  online: "Apply online",
  visa_centre: "Online + visa centre",
  sponsor: "Sponsor required",
  embassy: "Through the embassy",
  eligibility_check: "Live eligibility check"
};
var ROUTE_TYPE_CHANNEL = {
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
  polish_embassy_nairobi_e_konsulat: "embassy"
};
function channelOf(routeType) {
  return ROUTE_TYPE_CHANNEL[routeType] ?? "embassy";
}
var ACTION_LABELS = {
  apply_online: "Apply on official government portal",
  check_eligibility: "Check eligibility",
  visa_centre: "Book/continue with official visa centre",
  sponsor: "Contact the required sponsor",
  embassy: "Contact the embassy",
  requirements: "Read official requirements",
  submission: "Official submission instructions"
};
var ROUTE_STATUSES = ["draft", "verified", "published", "needs_review", "disabled"];
var SERVICE_MODES = ["directory_only", "administrative_support_only", "regulated_partner_required", "paid_support_approved"];
var SERVICE_TYPES = ["visit_visa_kit", "done_for_you", "document_assessment", "document_review", "application_preparation", "representation", "checklist_callback"];
var PAID_VISIT_VISA_SERVICES = {
  visit_visa_kit: {
    slug: "visit_visa_kit",
    name: "Visit Visa Document Pack (not UK/Canada/Australia/USA)",
    price: 499,
    description: "Personal document checklist, cover-letter draft, trip budget, sample itinerary and interview practice for your visit visa. You apply yourself on the official site. Government fees are separate and paid to the embassy or visa centre. Not available for the UK, Canada, Australia or the USA.",
    features: ["Personal document checklist", "Cover letter draft to the consulate", "Trip budget and funds to show", "Sample day-by-day itinerary", "Interview questions to practise", "Official channels only \u2014 no approval promises"]
  },
  visit_visa_done_for_you: {
    slug: "visit_visa_done_for_you",
    name: "Visit Visa Done-for-You (not UK/Canada/Australia/USA)",
    price: 3500,
    description: "Our team fills in the official visa form with you, checks every document, books your appointment and does a WhatsApp prep call. One fee per application (one Schengen visa covers the trip). Government fees are separate and paid to the embassy or visa centre. Full refund if we fail to submit; no refund if the embassy refuses \u2014 no one can guarantee a visa. Not available for the UK, Canada, Australia or the USA.",
    features: ["Official form filled in together with you", "Every document checked before you submit", "Appointment booked on the official system", "WhatsApp prep call before your appointment", "Full refund if we fail to submit", "Government fees paid by you directly to the official recipient"]
  },
  // 2026-12-18 (Tony): document assessment KES 499, supporting-document review KES 999.
  visit_visa_assessment: {
    slug: "visit_visa_assessment",
    name: "Visit Visa Document Assessment (not UK/Canada/Australia/USA)",
    price: 499,
    description: "A team member reviews your trip and situation and tells you exactly which documents the official checklist needs from you, and what is missing. General guidance only \u2014 you apply yourself on the official site. Government fees are separate and paid to the embassy or visa centre. Not available for the UK, Canada, Australia or the USA.",
    features: ["Personal review of your trip and situation", "List of documents you need, based on the official checklist", "What's missing and how to get it", "Answers through your private case page", "Government fees paid separately to the official recipient"]
  },
  visit_visa_document_review: {
    slug: "visit_visa_document_review",
    name: "Visit Visa Supporting-Document Review (not UK/Canada/Australia/USA)",
    price: 999,
    description: "Upload your supporting documents to your private case page and a team member checks them against the official checklist and sends written feedback. We never alter documents and never accept false ones. Government fees are separate. Not available for the UK, Canada, Australia or the USA.",
    features: ["Secure private upload (files deleted 90 days after your case closes)", "Every document checked against the official checklist", "Written feedback on gaps and weak points", "Re-check after you fix issues", "Government fees paid separately to the official recipient"]
  }
};
var SLUG_TO_SERVICE_TYPE = {
  visit_visa_kit: "visit_visa_kit",
  visit_visa_done_for_you: "done_for_you",
  visit_visa_assessment: "document_assessment",
  visit_visa_document_review: "document_review"
};
var REFUND_POLICY = "Full refund if we fail to submit your application. No refund if the embassy refuses \u2014 no one can guarantee a visa.";
var REGULATED_CODES = /* @__PURE__ */ new Set(["GBR", "CAN", "AUS", "USA"]);
var SCHENGEN_CODES = /* @__PURE__ */ new Set(["DEU", "NLD", "LUX", "MLT", "POL"]);
var NON_SCHENGEN_EUROPE = /* @__PURE__ */ new Set(["GBR", "IRL"]);
var SCHENGEN_EXPLAINER = {
  title: "One Schengen visa, not five",
  body: "Germany, the Netherlands, Luxembourg, Malta and Poland all use the same Schengen short-stay (Type C) visa. One visa can cover a trip to several of them \u2014 you do not need five visas.",
  mainDestinationRule: "Apply to the country where you will spend the longest time. If your stays are equal, apply to the first Schengen country you enter."
};
var NON_SCHENGEN_NOTE = "The United Kingdom and Ireland are not in the Schengen area. A Schengen visa does not let you visit them \u2014 each needs its own visitor permission.";
function profileMatches(r, p) {
  return r.nationality === p.nationality && r.passportType === p.passportType && r.residence === p.residence;
}
function decideRoute(dest, profile, purpose) {
  const published = dest.routes.filter((r) => r.status === "published");
  const anyReq = published.find((r) => r.requirementsUrl)?.requirementsUrl ?? null;
  const reqOnly = anyReq ? [{ kind: "requirements", label: ACTION_LABELS.requirements, url: anyReq }] : [];
  if (published.length === 0) {
    return {
      outcome: "no_route",
      route: null,
      actions: [],
      headline: "Route not yet checked",
      message: `We have not published a checked route for ${dest.name} yet. Use the official government website.`
    };
  }
  const route = published.find((r) => profileMatches(r, profile)) ?? null;
  if (!route) {
    const covered = published.map((r) => profileLabel({ nationality: r.nationality, passportType: r.passportType, residence: r.residence })).join("; ");
    return {
      outcome: "profile_not_covered",
      route: null,
      actions: reqOnly,
      headline: "Your passport or residence may follow a different route",
      message: `The route we have checked is for: ${covered}. Visa rules depend on nationality, passport type and where you legally live, so start with the official requirements and use the official site's own eligibility check.`
    };
  }
  const purposes = dest.category?.purposes ?? [];
  if (purpose && purposes.length > 0 && !purposes.includes(purpose)) {
    return {
      outcome: "purpose_not_covered",
      route,
      actions: reqOnly,
      headline: `${purposeLabel(purpose)} may need a different visa`,
      message: `The category listed here is "${dest.category?.name}", which covers: ${purposes.map(purposeLabel).join(", ").toLowerCase()}. For ${purposeLabel(purpose).toLowerCase()}, check the official requirements \u2014 a different category may apply. A visitor visa never gives permission to work, study long-term or immigrate.`
    };
  }
  return {
    outcome: "route",
    route,
    actions: route.actions.filter((a2) => isSafeHttpUrl(a2.url)),
    headline: `How to apply from ${PROFILE_COUNTRIES.find((c) => c.code === profile.residence)?.name ?? "your country"}`,
    message: route.applicantRoute
  };
}
var DEFAULT_REVIEW_THRESHOLD_DAYS = 30;
function daysSince(iso, now = /* @__PURE__ */ new Date()) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / 864e5);
}
function isOverdue(iso, thresholdDays, now = /* @__PURE__ */ new Date()) {
  const d = daysSince(iso, now);
  return d === null || d > thresholdDays;
}
function lastCheckedLabel(r) {
  if ((r.status === "published" || r.status === "verified") && r.lastVerifiedAt) {
    const d = new Date(r.lastVerifiedAt);
    return `Last checked ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" })}`;
  }
  return "Not yet verified";
}
function canCheckout(rule) {
  if (!rule) return { allowed: false, reason: "This service has not been approved for this destination." };
  if (rule.mode !== "paid_support_approved") {
    return {
      allowed: false,
      reason: rule.mode === "regulated_partner_required" ? "Paid help for this country must come from a licensed immigration adviser. We don't offer it yet." : "This paid service is not offered for this destination."
    };
  }
  if (!rule.approvedBy || !rule.approvedAt) return { allowed: false, reason: "This service is awaiting approval for this destination." };
  if (REGULATED_CODES.has(rule.destinationCode) && !(rule.authorisedProvider && rule.authorisedProvider.trim())) {
    return { allowed: false, reason: "Paid help for this country must come from a licensed immigration adviser. We don't offer it yet." };
  }
  return { allowed: true, reason: "" };
}
var COUNTRY_ALIASES = {
  "uk": "GBR",
  "u.k.": "GBR",
  "gb": "GBR",
  "gbr": "GBR",
  "united kingdom": "GBR",
  "great britain": "GBR",
  "britain": "GBR",
  "england": "GBR",
  "scotland": "GBR",
  "wales": "GBR",
  "london": "GBR",
  "uae": "ARE",
  "u.a.e.": "ARE",
  "are": "ARE",
  "united arab emirates": "ARE",
  "dubai": "ARE",
  "abu dhabi": "ARE",
  "sharjah": "ARE",
  "emirates": "ARE",
  "canada": "CAN",
  "can": "CAN",
  "ca": "CAN",
  "australia": "AUS",
  "aus": "AUS",
  "au": "AUS",
  "saudi arabia": "SAU",
  "saudi": "SAU",
  "ksa": "SAU",
  "sau": "SAU",
  "germany": "DEU",
  "deu": "DEU",
  "de": "DEU",
  "deutschland": "DEU",
  "usa": "USA",
  "u.s.a.": "USA",
  "us": "USA",
  "u.s.": "USA",
  "united states": "USA",
  "united states of america": "USA",
  "america": "USA",
  "qatar": "QAT",
  "qat": "QAT",
  "doha": "QAT",
  "turkey": "TUR",
  "t\xFCrkiye": "TUR",
  "turkiye": "TUR",
  "tur": "TUR",
  "istanbul": "TUR",
  "ireland": "IRL",
  "irl": "IRL",
  "ie": "IRL",
  "republic of ireland": "IRL",
  "netherlands": "NLD",
  "the netherlands": "NLD",
  "holland": "NLD",
  "nld": "NLD",
  "nl": "NLD",
  "new zealand": "NZL",
  "nz": "NZL",
  "nzl": "NZL",
  "luxembourg": "LUX",
  "lux": "LUX",
  "lu": "LUX",
  "bahrain": "BHR",
  "bhr": "BHR",
  "kuwait": "KWT",
  "kwt": "KWT",
  "oman": "OMN",
  "omn": "OMN",
  "muscat": "OMN",
  "malta": "MLT",
  "mlt": "MLT",
  "mt": "MLT",
  "poland": "POL",
  "pol": "POL",
  "pl": "POL"
};
function normalizeCountry(text) {
  const s = String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[()]/g, "");
  if (!s) return null;
  if (COUNTRY_ALIASES[s]) return COUNTRY_ALIASES[s];
  for (const [alias, code] of Object.entries(COUNTRY_ALIASES)) {
    if (alias.length >= 4 && new RegExp(`(^|[^a-z])${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(s)) return code;
  }
  if (/(^|[^a-z])(uk|usa|uae)([^a-z]|$)/.test(s)) return COUNTRY_ALIASES[s.match(/(uk|usa|uae)/)[1]];
  return null;
}
function kitDecision(countryText, rules) {
  return paidServiceDecision("visit_visa_kit", countryText, rules);
}
function paidServiceDecision(serviceType, countryText, rules) {
  const code = normalizeCountry(countryText);
  if (!code) {
    return serviceType === "visit_visa_kit" ? { allowed: true, code: null, reason: "" } : { allowed: false, code: null, reason: "Choose one of the destinations we cover." };
  }
  const rule = rules?.find((r) => r.destinationCode === code && r.serviceType === serviceType) ?? null;
  if (!rules) {
    return REGULATED_CODES.has(code) ? { allowed: false, code, reason: "Paid help for this country must come from a licensed immigration adviser. We don't offer it yet." } : { allowed: true, code, reason: "" };
  }
  const g = canCheckout(rule);
  return { allowed: g.allowed, code, reason: g.reason };
}
function isSafeHttpUrl(u) {
  if (!u) return false;
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:";
  } catch {
    return false;
  }
}
function hostOf(u) {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}
function siteOf(host) {
  const p = host.split(".");
  if (p.length <= 2) return host;
  const two = p.slice(-2).join(".");
  if (/^(gov|go|gv|co|com|org|ac|net)\.[a-z]{2}$/.test(two) || /^(gov|gouv)\.[a-z]{2,3}$/.test(two)) return p.slice(-3).join(".");
  return two;
}
function classifyLinkCheck(originalUrl, http, finalUrl) {
  if (http === null) return { result: "error", warning: "No response (timeout, DNS or TLS error)." };
  if (http === 404 || http === 410) return { result: "broken", warning: `Page not found (HTTP ${http}).` };
  if ([401, 403, 405, 406, 429, 999].includes(http)) return { result: "blocked", warning: null };
  if (http >= 500) return { result: "error", warning: `Server error (HTTP ${http}).` };
  const a2 = hostOf(originalUrl), b = finalUrl ? hostOf(finalUrl) : a2;
  if (a2 && b && a2 !== b) {
    return siteOf(a2) === siteOf(b) ? { result: "redirect_same_site", warning: null } : { result: "redirect_off_site", warning: `Redirects to a different site (${b}). Check it is still the official page before changing anything.` };
  }
  return { result: "ok", warning: null };
}
var DISCLOSURE = "WorkAbroadHub is an independent information and assistance service, not a government agency, embassy, visa centre or visa decision-maker.";
var RULES_CHANGE_NOTE = "Official authorities can change visa rules, fees and channels at any time. Always confirm on the official website before you pay or apply.";
var FEES_NOTE = "Government and visa-centre fees are paid directly to the official government or visa centre \u2014 never to WorkAbroad Hub. See the official page for the current amount.";
var NO_GUARANTEE_NOTE = "No one can guarantee a visa. Never submit false documents or fake bookings.";
var SUPPORT_TYPES = [
  { value: "checklist", label: "Free general travel-document checklist" },
  { value: "callback", label: "Free callback to explain the official steps" }
];
var REQUEST_CONSENT_TEXT = "I agree that WorkAbroad Hub may contact me by the channel I chose about this request. I understand this is general information, not immigration advice, and that WorkAbroad Hub cannot guarantee a visa.";
function validateAssistanceRequest(raw) {
  const str = (v2, max) => String(v2 ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
  const destinationSlug = str(raw?.destinationSlug, 80);
  const purpose = str(raw?.purpose, 20);
  const supportType = str(raw?.supportType, 20);
  const contactName = str(raw?.contactName, 120);
  const phone = str(raw?.contactPhone, 32).replace(/[^\d+]/g, "");
  const email = str(raw?.contactEmail, 160).toLowerCase();
  const channel = str(raw?.preferredChannel, 10);
  const message = str(raw?.message, 1e3) || null;
  if (!/^[a-z0-9-]{2,80}$/.test(destinationSlug)) return { ok: false, error: "Choose a destination." };
  if (!PURPOSES.some((p) => p.value === purpose)) return { ok: false, error: "Choose the purpose of your trip." };
  if (!SUPPORT_TYPES.some((s) => s.value === supportType)) return { ok: false, error: "Choose the help you want." };
  if (contactName.length < 2) return { ok: false, error: "Enter your name." };
  const phoneOk = /^\+?\d{9,15}$/.test(phone);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  if (!["whatsapp", "phone", "email"].includes(channel)) return { ok: false, error: "Choose how we should contact you." };
  if (channel === "email" && !emailOk || channel !== "email" && !phoneOk) {
    return { ok: false, error: channel === "email" ? "Enter a valid email address." : "Enter a valid phone number, e.g. +254712345678." };
  }
  if (raw?.consent !== true) return { ok: false, error: "Please tick the consent box so we can contact you." };
  return {
    ok: true,
    value: {
      destinationSlug,
      purpose,
      supportType,
      profile: sanitizeProfile(raw?.profile),
      contactName,
      contactPhone: phoneOk ? phone : null,
      contactEmail: emailOk ? email : null,
      preferredChannel: channel,
      message,
      consent: true
    }
  };
}
var C = (x) => x;
var CURATED = {
  GBR: C({
    flag: "\u{1F1EC}\u{1F1E7}",
    slug: "united-kingdom",
    purposes: ["tourism", "family_friends", "business", "event", "medical"],
    steps: [
      "Check on GOV.UK whether your nationality needs a visitor visa.",
      "Apply online for the Standard Visitor visa on GOV.UK before you travel.",
      "Attend the visa application centre you choose through the GOV.UK process for identity checks, biometrics and supporting documents.",
      "UK Visas and Immigration decides your application."
    ],
    actions: [["apply_online", "application_url"], ["visa_centre", "appointment_or_submission_url", "Find the official visa application centre"], ["requirements", "requirements_url"]],
    checklist: [["Identity check and biometrics at the visa application centre", "required", "application_url"], ["Supporting documents for your visit", "required", "requirements_url"]]
  }),
  ARE: C({
    flag: "\u{1F1E6}\u{1F1EA}",
    slug: "united-arab-emirates",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Tourist visas are arranged through a UAE-based airline, licensed travel agency or hotel that acts as your sponsor/host.",
      "Check that the provider is licensed and how its sponsorship works before you pay anything.",
      "The sponsor applies for the visa. The UAE embassy does not issue tourist visas."
    ],
    actions: [["sponsor", "application_url", "Official rules: tourist visa through a sponsor"]]
  }),
  CAN: C({
    flag: "\u{1F1E8}\u{1F1E6}",
    slug: "canada",
    purposes: ["tourism", "family_friends", "business"],
    steps: [
      "Create or sign in to your IRCC online account and apply for a visitor visa (TRV) online.",
      "Only if IRCC sends you a Biometric Instruction Letter, book biometrics at the Canada Visa Application Centre in Nairobi (VFS Global).",
      "IRCC decides your application. The visa application centre only collects biometrics and documents \u2014 it does not approve visas."
    ],
    actions: [["apply_online", "application_url"], ["visa_centre", "appointment_or_submission_url", "Book biometrics (only after an IRCC instruction letter)"], ["requirements", "requirements_url"]],
    checklist: [["Online application in your IRCC account", "required", "account_url"], ["Biometrics \u2014 only if IRCC sends you a Biometric Instruction Letter", "conditional", "appointment_or_submission_url"]]
  }),
  AUS: C({
    flag: "\u{1F1E6}\u{1F1FA}",
    slug: "australia",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Create an ImmiAccount.",
      "Apply online for the Visitor visa (subclass 600) \u2014 Tourist stream, applying from outside Australia. This is not the sponsored family stream or the business visitor stream.",
      "Give biometrics or have health examinations only if the department asks after you lodge."
    ],
    actions: [["apply_online", "account_url", "Apply on official government portal (ImmiAccount)"], ["requirements", "requirements_url"]],
    checklist: [["Biometrics or health examinations \u2014 only if the department asks after lodgement", "conditional", "application_url"]]
  }),
  SAU: C({
    flag: "\u{1F1F8}\u{1F1E6}",
    slug: "saudi-arabia",
    purposes: ["tourism"],
    steps: [
      "Kenya is not on the current standard tourist eVisa nationality list, so the standard eVisa is not available to ordinary Kenyan passports.",
      "Contact the Royal Saudi Embassy in Nairobi for the current tourist-visa route and supporting documents.",
      "Re-check the official nationality selector and the embassy's instructions at the time you apply."
    ],
    actions: [["embassy", "appointment_or_submission_url", "Contact the embassy (Royal Saudi Embassy, Nairobi)"], ["requirements", "requirements_url"]],
    extraCaveat: "WorkAbroad Hub's 7 Dec 2026 check found that Saudi visas were reported suspended for travellers from Kenya from 30 Oct 2026. Confirm with the Embassy before paying anyone."
  }),
  DEU: C({
    flag: "\u{1F1E9}\u{1F1EA}",
    slug: "germany",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Germany is your main Schengen destination (longest stay; if equal, the first Schengen country you enter).",
      "Complete the VIDEX application form online.",
      "Submit your application through TLScontact in Nairobi.",
      "The German Embassy in Nairobi decides when Germany is the main destination."
    ],
    actions: [["apply_online", "form_url", "Fill the official form (VIDEX)"], ["visa_centre", "appointment_or_submission_url"], ["requirements", "requirements_url"]],
    checklist: [["VIDEX application form", "required", "form_url"]]
  }),
  USA: C({
    flag: "\u{1F1FA}\u{1F1F8}",
    slug: "united-states",
    purposes: ["tourism", "family_friends", "business", "event", "medical"],
    steps: [
      "Complete the DS-160 online and keep the confirmation barcode. The DS-160 is only one step \u2014 it is not the whole application.",
      "Pay the visa application fee using the current U.S. Embassy Nairobi instructions.",
      "Schedule your interview yourself \u2014 the embassy does not schedule it for you.",
      "Attend the interview. A consular officer assesses your application."
    ],
    actions: [["apply_online", "application_url", "Start the DS-160 on the official portal"], ["requirements", "requirements_url", "Official steps: fee, interview scheduling"]],
    checklist: [["DS-160 confirmation page with barcode", "required", "application_url"], ["Visa application fee paid as the U.S. Embassy Nairobi instructs", "required", "requirements_url"], ["Interview appointment that you schedule yourself", "required", "requirements_url"]]
  }),
  QAT: C({
    flag: "\u{1F1F6}\u{1F1E6}",
    slug: "qatar",
    purposes: ["tourism"],
    steps: [
      "Open Hayya and start the nationality-led journey.",
      "Choose the Tourist Visa (A1) only if the portal offers it for your nationality. Do not assume visa on arrival.",
      "Prepare the documents Hayya's A1 FAQ lists."
    ],
    actions: [["check_eligibility", "application_url", "Check eligibility on Hayya"], ["requirements", "requirements_url", "Official A1 requirements (Hayya FAQ)"]],
    checklist: [["Passport valid for at least 3 months from arrival", "required", "requirements_url"], ["Accommodation evidence or host details", "required", "requirements_url"], ["Return ticket", "required", "requirements_url"]]
  }),
  TUR: C({
    flag: "\u{1F1F9}\u{1F1F7}",
    slug: "turkiye",
    purposes: ["tourism"],
    steps: [
      "The Turkish Ministry of Foreign Affairs says ordinary Kenyan passport holders need a visa.",
      "Do not use the eVisa payment flow unless the official nationality check explicitly allows it for you.",
      "Follow the sticker-visa pre-application and the Turkish Embassy in Nairobi's current instructions."
    ],
    actions: [["embassy", "appointment_or_submission_url", "Contact the embassy (sticker visa)"], ["requirements", "requirements_url"]]
  }),
  IRL: C({
    flag: "\u{1F1EE}\u{1F1EA}",
    slug: "ireland",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Create your application in AVATS and choose Short Stay (C) \u2192 Visit Tourist.",
      "Print the application summary sheet.",
      "Follow the summary sheet and the Embassy of Ireland Kenya instructions to submit your documents and passport."
    ],
    actions: [["apply_online", "application_url", "Apply on official government portal (AVATS)"], ["submission", "local_instructions_url", "Embassy of Ireland, Kenya \u2014 submission instructions"], ["requirements", "requirements_url"]],
    checklist: [["AVATS application summary sheet", "required", "application_url"], ["Passport and supporting documents, sent as the summary sheet and embassy instruct", "required", "local_instructions_url"]]
  }),
  NLD: C({
    flag: "\u{1F1F3}\u{1F1F1}",
    slug: "netherlands",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure the Netherlands is your main Schengen destination.",
      "Follow the NetherlandsWorldwide steps for applicants living in Kenya.",
      "Lodge your Schengen application at the VFS Global application centre in Nairobi."
    ],
    actions: [["apply_online", "application_url", "Follow the official application steps"], ["visa_centre", "appointment_or_submission_url"]]
  }),
  NZL: C({
    flag: "\u{1F1F3}\u{1F1FF}",
    slug: "new-zealand",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Check on the official Visitor Visa page whether your passport needs a Visitor Visa (this is different from an NZeTA).",
      "If a Visitor Visa is needed, apply online with Immigration New Zealand.",
      "Upload the evidence requested: identity, purpose of travel, funds, accommodation and onward travel."
    ],
    actions: [["apply_online", "application_url"]],
    checklist: [["Identity evidence", "required", "application_url"], ["Evidence of your travel purpose", "required", "application_url"], ["Evidence of funds", "required", "application_url"], ["Accommodation evidence", "required", "application_url"], ["Onward travel evidence", "required", "application_url"]]
  }),
  LUX: C({
    flag: "\u{1F1F1}\u{1F1FA}",
    slug: "luxembourg",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Luxembourg is your main Schengen destination.",
      "The Embassy of Belgium in Nairobi handles short-stay visas for Luxembourg.",
      "Use Belgium's TLScontact Nairobi process and confirm you can select Luxembourg as the destination."
    ],
    actions: [["visa_centre", "application_url", "Book/continue with official visa centre (Belgium for Luxembourg)"], ["requirements", "requirements_url"]]
  }),
  BHR: C({
    flag: "\u{1F1E7}\u{1F1ED}",
    slug: "bahrain",
    purposes: ["tourism"],
    steps: [
      "Use Bahrain's official eVisa website \u2014 it is the only official Bahrain visa application site.",
      "Complete the nationality-specific eligibility check and review the visa types offered to you.",
      "Apply only if the portal offers you a visa. Paying the fee does not guarantee approval."
    ],
    actions: [["check_eligibility", "application_url", "Check eligibility on the official portal"], ["requirements", "eligibility_url", "Official list of countries that can apply online"]]
  }),
  KWT: C({
    flag: "\u{1F1F0}\u{1F1FC}",
    slug: "kuwait",
    purposes: ["tourism"],
    steps: [
      "Kenya is not on Kuwait's published list of nationalities for the direct tourist eVisa or visa on arrival.",
      "Use the sponsor-based or hotel-issued Tourist Visit route, with your passport and the sponsor's or hotel's documents.",
      "Confirm your route with the Ministry of Interior or the hotel/sponsor before paying anyone."
    ],
    actions: [["sponsor", "application_url", "Contact the required sponsor/hotel \u2014 official rules"], ["requirements", "alternative_eligibility_url", "Official tourist-visa instructions (MOI)"]],
    checklist: [["Passport", "required", "application_url"], ["Sponsor or hotel documentation", "required", "application_url"]]
  }),
  OMN: C({
    flag: "\u{1F1F4}\u{1F1F2}",
    slug: "oman",
    purposes: ["tourism"],
    steps: [
      "Kenya is not on Oman's lists for the 14-day visa exemption.",
      "Run the Royal Oman Police eligibility wizard with your nationality and any GCC residency.",
      "The wizard shows which unsponsored or sponsored visa types you can use \u2014 not every Kenyan applicant qualifies for an unsponsored visa."
    ],
    actions: [["check_eligibility", "application_url", "Check eligibility (Royal Oman Police wizard)"], ["requirements", "requirements_url"]]
  }),
  MLT: C({
    flag: "\u{1F1F2}\u{1F1F9}",
    slug: "malta",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Malta is your main Schengen destination. This route is for short stays (Type C) only.",
      "Austria's Embassy in Kenya represents Malta for Schengen C visas.",
      "Use the Austria VFS Kenya process and select Malta as the destination where offered."
    ],
    actions: [["visa_centre", "application_url", "Book/continue with official visa centre (Austria for Malta)"], ["requirements", "requirements_url"]]
  }),
  POL: C({
    flag: "\u{1F1F5}\u{1F1F1}",
    slug: "poland",
    purposes: ["tourism", "family_friends"],
    steps: [
      "Make sure Poland is your main Schengen destination.",
      "Register for an appointment on e-Konsulat.",
      "Submit your application in person at the Polish Embassy in Nairobi, following its instructions."
    ],
    actions: [["visa_centre", "appointment_or_submission_url", "Book an appointment on e-Konsulat (official)"], ["requirements", "requirements_url"]],
    checklist: [["e-Konsulat appointment registration", "required", "appointment_or_submission_url"]]
  })
};
var EXTRA_LINK_FIELDS = [
  ["form_url", "Official application form"],
  ["account_url", "Official online account"],
  ["eligibility_url", "Official eligibility list"],
  ["alternative_eligibility_url", "Official eligibility instructions"],
  ["local_instructions_url", "Local (Kenya) instructions"],
  ["authority_information_url", "Official authority information"]
];
var NATIONALITY_CODES = { Kenya: "KEN" };
function buildVisitVisaSeed(ds) {
  const prof = ds.default_applicant_profile;
  const nationality = NATIONALITY_CODES[prof.passport_nationality] ?? "KEN";
  const residence = NATIONALITY_CODES[prof.country_of_residence] ?? "KEN";
  const verifiedAt = `${ds.last_researched_at}T00:00:00+03:00`;
  const verifiedBy = `WorkAbroadHub research dataset v${ds.version} (researched ${ds.last_researched_at})`;
  return ds.destinations.map((d, i) => {
    const cur = CURATED[d.country_code];
    if (!cur) throw new Error(`No curated steps for ${d.country_code}`);
    const field = (f) => typeof d[f] === "string" && d[f] ? d[f] : null;
    const actions = cur.actions.map(([kind, f, label]) => ({ kind, label: label ?? ACTION_LABELS[kind], url: field(f) ?? "" })).filter((a2) => isSafeHttpUrl(a2.url));
    const extraLinks = EXTRA_LINK_FIELDS.filter(([f]) => field(f)).map(([f, label]) => ({ label, url: field(f) }));
    for (const u of d.alternative_authority_portals ?? []) extraLinks.push({ label: "Official authority portal", url: u });
    const flag = ds.service_compliance_flags.find((f) => f.destination === d.country_name);
    const regulated = REGULATED_CODES.has(d.country_code);
    const schengen = SCHENGEN_CODES.has(d.country_code);
    return {
      code: d.country_code,
      name: d.country_name,
      slug: cur.slug,
      region: d.region,
      flag: cur.flag,
      isSchengen: schengen,
      displayOrder: i + 1,
      category: { name: d.visa_category, purposes: cur.purposes, conditionsSummary: d.eligibility_note, schengenGroup: schengen ? "schengen_c" : null },
      route: {
        nationality,
        passportType: "ordinary",
        residence,
        routeType: d.route_type,
        applicationUrl: field("application_url"),
        requirementsUrl: field("requirements_url"),
        appointmentUrl: field("appointment_or_submission_url"),
        extraLinks,
        applicantRoute: d.kenyan_applicant_route,
        eligibilityNote: d.eligibility_note,
        extraCaveat: cur.extraCaveat ?? null,
        steps: cur.steps,
        actions,
        datasetStatus: d.verification_status,
        sourceUrls: d.source_urls ?? [],
        lastVerifiedAt: verifiedAt,
        verifiedBy
      },
      checklist: (cur.checklist ?? []).map(([item, requirement, f]) => ({ item, requirement, sourceUrl: f ? field(f) : null })),
      serviceRules: [
        regulated ? { serviceType: "visit_visa_kit", mode: "regulated_partner_required", legalBasis: flag?.rule ?? "Paid immigration assistance is regulated in this country.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: "Blocked until a licensed adviser/partner is named (Tony, 17 Dec 2026)." } : { serviceType: "visit_visa_kit", mode: "paid_support_approved", legalBasis: "Visit Visa Document Pack, KES 499 (checklist, cover-letter draft, itinerary). Owner kept it on sale for non-regulated destinations.", sourceUrl: null, approvedBy: "Tony (owner) \u2014 chat decision 17 Dec 2026", approvedAt: "2026-12-17T00:00:00+03:00", note: "Confirm local licensing rules for paid help before scaling." },
        regulated ? { serviceType: "done_for_you", mode: "regulated_partner_required", legalBasis: flag?.rule ?? "Paid immigration assistance is regulated in this country.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: "Not offered until a licensed adviser/partner is named." } : { serviceType: "done_for_you", mode: "paid_support_approved", legalBasis: "Visit Visa Done-for-You, KES 3,500 per application: staff fill in the official form with the client, check documents, book the appointment and give a prep call. Government fees paid separately by the client. Full refund if we fail to submit; none if the embassy refuses.", sourceUrl: null, approvedBy: "Tony (owner) \u2014 chat decision 17 Dec 2026", approvedAt: "2026-12-17T00:00:00+03:00", note: "Owner to confirm with an advocate whether this needs any Kenyan licence beyond NEA." },
        ...["document_assessment", "document_review"].map((t) => regulated ? { serviceType: t, mode: "regulated_partner_required", legalBasis: flag?.rule ?? "Paid immigration assistance is regulated in this country.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: "Not offered until a licensed adviser/partner is named." } : { serviceType: t, mode: "paid_support_approved", legalBasis: t === "document_assessment" ? "Document assessment, KES 499: general guidance on which official-checklist documents the customer needs." : "Supporting-document review, KES 999: staff check uploaded documents against the official checklist and give written feedback. No alteration of documents.", sourceUrl: null, approvedBy: "Tony (owner) \u2014 chat decision 18 Dec 2026", approvedAt: "2026-12-18T00:00:00+03:00", note: "Owner to confirm with an advocate whether paid help needs any Kenyan licence beyond NEA." }),
        { serviceType: "application_preparation", mode: regulated ? "regulated_partner_required" : "directory_only", legalBasis: flag?.rule ?? "Not offered \u2014 directory only until the business verifies scope and local rules.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: null },
        { serviceType: "representation", mode: regulated ? "regulated_partner_required" : "directory_only", legalBasis: flag?.rule ?? "Not offered.", sourceUrl: flag?.source_url ?? null, approvedBy: null, approvedAt: null, note: null },
        { serviceType: "checklist_callback", mode: "administrative_support_only", legalBasis: "Free general travel-document checklist / callback. No fee, no immigration advice, no application preparation.", sourceUrl: null, approvedBy: "Default (free service)", approvedAt: "2026-12-17T00:00:00+03:00", note: null }
      ]
    };
  });
}

// shared/visit-visa-facts.ts
function factBadge(f) {
  const d = (x) => x ? (/* @__PURE__ */ new Date(`${x}T12:00:00+03:00`)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
  if (f.status !== "verified") return { kind: "awaiting", text: "Awaiting verification" };
  if (f.reviewedBy && f.reviewedAt) return { kind: "staff_verified", text: `Verified by WorkAbroad Hub staff ${d(f.reviewedAt)}` };
  return { kind: "source_checked", text: `Official source checked ${d(f.verifiedAt)} \u2014 awaiting staff review` };
}
var FACTS_SEED_VERSION = 1;
var D = "2026-12-18";
var v = (text, sourceUrl) => ({ text, status: "verified", sourceUrl, verifiedAt: D });
var a = (text, sourceUrl) => ({ text, status: "awaiting_verification", sourceUrl, verifiedAt: null });
var fee = (label, amount, currency, payTo, sourceUrl, text = "") => ({ label, amount, currency, payTo, text, status: "verified", sourceUrl, verifiedAt: D });
var feeAwaiting = (label, payTo, sourceUrl, text) => ({ label, amount: null, currency: null, payTo, text, status: "awaiting_verification", sourceUrl, verifiedAt: null });
var SCHENGEN_STAY = (src) => v("Up to 90 days in any 180-day period across the Schengen area.", src);
var SCHENGEN_BIOMETRICS = (src) => v("Fingerprints are taken when you apply, unless yours were taken for a Schengen visa in the last 59 months (and in a few other exceptions).", src);
var EU_FEE = "https://home-affairs.ec.europa.eu/news/schengen-visa-fee-increased-11-june-2024-2024-06-13_en";
var FACTS = {
  GBR: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a Standard Visitor visa. Confirm with the official GOV.UK visa checker.", "https://www.gov.uk/check-uk-visa"),
    fees: [fee(
      "Standard Visitor visa (up to 6 months)",
      135,
      "GBP",
      "government",
      "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa",
      "Longer visas cost more (2, 5 or 10 years). Not refunded if refused."
    )],
    biometrics: v("At your appointment you prove your identity and have your fingerprints and photo taken.", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa"),
    visaCentre: v("You choose and book the visa application centre as part of the online GOV.UK application.", "https://www.gov.uk/find-a-visa-application-centre"),
    appointment: v("Apply online no earlier than 3 months before you travel, then book the centre appointment during the application. Decisions usually take about 3 weeks.", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa"),
    maxStay: v("Up to 6 months per visit.", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa")
  },
  ARE: {
    kenyaRequirement: v("Tourist visas are arranged by a UAE-based airline, licensed travel agency or hotel acting as sponsor. The UAE embassy does not issue tourist visas.", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa"),
    fees: [feeAwaiting("Tourist visa", "sponsor", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa", "Set by the sponsoring airline, agency or hotel. Get the price in writing from the sponsor before paying.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre \u2014 the sponsor applies for you.", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa"),
    appointment: v("No appointment \u2014 contact a licensed sponsor (airline, agency or hotel).", "https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/tourist-visa")
  },
  CAN: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a visitor visa (temporary resident visa).", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/about-visitor-visa.html"),
    fees: [
      fee("Visitor visa processing fee", 100, "CAD", "government", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html", "Family of 5 or more: CAD 500."),
      fee("Biometrics fee", 85, "CAD", "government", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html", "First-time applicants pay it when they submit the application (unless exempt).")
    ],
    biometrics: v("Wait for your biometrics instruction letter, then book biometrics as soon as possible.", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html"),
    visaCentre: v("Biometrics are given at the Canada Visa Application Centre in Nairobi (VFS Global) after IRCC instructs you. VFS does not decide visas.", "https://visa.vfsglobal.com/ken/en/can/"),
    appointment: v("Apply online in the IRCC Portal and pay by card. Book a biometrics appointment only after you receive the instruction letter.", "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html")
  },
  AUS: {
    kenyaRequirement: v("Apply for the Visitor visa (subclass 600) Tourist stream from outside Australia.", "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/visitor-600/tourist-stream-overseas"),
    fees: [feeAwaiting("Visitor visa (subclass 600) \u2014 Tourist stream", "government", "https://immi.homeaffairs.gov.au/visas/getting-a-visa/fees-and-charges", "Not yet confirmed on the official page. Check the current charge on Home Affairs before applying.")],
    biometrics: v("The department may ask for biometrics or health examinations after you lodge.", "https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/visitor-600/tourist-stream-overseas"),
    visaCentre: a("Only if the department asks you to give biometrics.", null),
    appointment: v("Apply online through ImmiAccount. No appointment unless the department asks.", "https://online.immi.gov.au/lusc/login")
  },
  SAU: {
    kenyaRequirement: v("Kenya is not on the standard tourist eVisa nationality list. Contact the Royal Saudi Embassy in Nairobi.", "https://visa.visitsaudi.com/Registration/Verify?lang=en"),
    fees: [feeAwaiting("Tourist visa (embassy route)", "government", "https://ke.saudiembassy.sa/en/Pages/default.aspx", "Ask the Royal Saudi Embassy in Nairobi for the current fee.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: a("Ask the Royal Saudi Embassy in Nairobi.", "https://ke.saudiembassy.sa/en/Pages/default.aspx"),
    appointment: a("Ask the Royal Saudi Embassy in Nairobi.", "https://ke.saudiembassy.sa/en/Pages/default.aspx")
  },
  DEU: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa. The German Embassy Nairobi handles it only if Germany is your main destination.", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146"),
    fees: [
      fee("Schengen visa fee", 90, "EUR", "government", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146", "Children 6\u201312: \u20AC45; under 6: free. Paid in Kenyan shillings at the embassy's exchange rate."),
      fee("TLScontact service fee", 28.5, "EUR", "visa_centre", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146", "Paid in Kenyan shillings.")
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("Submit at TLScontact in Nairobi. Documents in original with 1 copy, in the order listed by the embassy.", "https://visas-de.tlscontact.com/visa/ke/keNBO2de/home"),
    appointment: v("Apply no more than 6 months and, as a rule, no later than 15 days before travel. Processing is about 2 weeks for complete applications (up to 45 days if incomplete).", "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146"),
    maxStay: SCHENGEN_STAY("https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146")
  },
  USA: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a B-1/B-2 visitor visa.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html"),
    fees: [fee(
      "Visa application (MRV) fee",
      185,
      "USD",
      "government",
      "https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/fees/fees-visa-services.html",
      "Non-refundable. A separate US 'visa integrity fee' has been legislated; check the official fee page for whether it is being charged."
    )],
    biometrics: a("Not confirmed on an official page \u2014 follow the embassy's interview instructions.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html"),
    visaCentre: v("No visa centre: you attend an interview at the U.S. Embassy in Nairobi.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html"),
    appointment: v("Complete the DS-160, pay the fee, then schedule your interview yourself using the U.S. Embassy Nairobi instructions.", "https://travel.state.gov/content/travel/en/us-visas/tourism-visit/visitor.html")
  },
  QAT: {
    kenyaRequirement: v("Use Hayya's nationality check. Do not assume visa on arrival.", "https://hayya.qa/"),
    fees: [feeAwaiting("Hayya Tourist Visa (A1)", "government", "https://hayya.qa/en/faq?affiliateId=sherpa&tab=a1", "Not yet confirmed on the official page. Hayya shows the fee during the application.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre \u2014 apply online on Hayya.", "https://hayya.qa/"),
    appointment: v("No appointment \u2014 online application.", "https://hayya.qa/")
  },
  TUR: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a visa (sticker visa through the embassy, not the eVisa).", "https://www.mfa.gov.tr/visa-information-for-foreigners.en.mfa"),
    fees: [feeAwaiting("Sticker visa", "government", "https://nairobi-emb.mfa.gov.tr/Mission/Index", "Ask the Turkish Embassy in Nairobi for the current fee.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: a("Turkish Embassy in Nairobi \u2014 confirm the current submission process with the embassy.", "https://nairobi-emb.mfa.gov.tr/Mission/Index"),
    appointment: a("Online pre-application and appointment \u2014 confirm with the embassy.", "https://nairobi-emb.mfa.gov.tr/Mission/Index")
  },
  IRL: {
    kenyaRequirement: v("Ordinary Kenyan passport holders need a Short Stay (C) visa. Ireland is not in the Schengen area.", "https://www.irishimmigration.ie/coming-to-visit-ireland/how-to-apply-for-a-short-stay-c-visit-tourist-visa/"),
    fees: [
      fee("Single-entry visa", 60, "EUR", "government", "https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/", "Some applicants are exempt. Not refunded if refused or withdrawn."),
      fee("Multiple-entry visa", 100, "EUR", "government", "https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/")
    ],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("Send documents to the Embassy of Ireland in Nairobi as your AVATS summary sheet instructs.", "https://www.ireland.ie/en/kenya/nairobi/services/visas/visas-for-ireland/"),
    appointment: v("Apply online in AVATS no more than 3 months before travel, then follow the summary sheet.", "https://www.irishimmigration.ie/coming-to-visit-ireland/how-to-apply-for-a-short-stay-c-visit-tourist-visa/")
  },
  NLD: {
    kenyaRequirement: v("Kenyan residents apply for a Schengen visa at VFS Global Nairobi when the Netherlands is the main destination.", "https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    fees: [
      fee("Schengen visa fee", 90, "EUR", "government", "https://www.netherlandsworldwide.nl/consular-fees/kenya", "Children 6\u201311: \u20AC45; under 6: free. Paid in Kenyan shillings at the current exchange rate."),
      feeAwaiting("VFS Global service charge", "visa_centre", "https://visa.vfsglobal.com/ken/en/nld/", "Always payable to VFS Global; see VFS for the amount.")
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("VFS Global application centre, Nairobi. Book the appointment yourself \u2014 not through an intermediary.", "https://visa.vfsglobal.com/ken/en/nld/"),
    appointment: v("Apply up to 6 months and at least 15 days before travel. Each person needs their own appointment.", "https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    maxStay: SCHENGEN_STAY("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya")
  },
  NZL: {
    kenyaRequirement: v("Check on the official page whether your passport needs a Visitor Visa or an NZeTA.", "https://www.immigration.govt.nz/visas/visitor-visa/"),
    fees: [fee("Visitor Visa", 441, "NZD", "government", "https://www.immigration.govt.nz/visas/visitor-visa/", "Shown as 'from NZD 441' \u2014 the exact charge depends on your circumstances.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre \u2014 apply online.", "https://www.immigration.govt.nz/visas/visitor-visa/"),
    appointment: v("Apply online. 80% of applications are decided within 2.5 weeks. Medicals or police certificates only if asked.", "https://www.immigration.govt.nz/visas/visitor-visa/"),
    maxStay: v("Up to 6 or 9 months.", "https://www.immigration.govt.nz/visas/visitor-visa/")
  },
  LUX: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa. Luxembourg is represented by the Embassy of Belgium in Nairobi.", "https://mae.gouvernement.lu/en/missions-diplomatiques/missions-diplomatiques-et-consulaires-luxembourgeoises/kenya.html"),
    fees: [
      fee("Schengen visa fee (set EU-wide)", 90, "EUR", "government", EU_FEE, "Children 6\u201312: \u20AC45."),
      feeAwaiting("TLScontact (Belgium) service fee", "visa_centre", "https://visas-be.tlscontact.com/en-us/country/ke/vac/keNBO2be", "See TLScontact for the amount.")
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("TLScontact (Belgium) in Nairobi \u2014 confirm Luxembourg can be selected.", "https://visas-be.tlscontact.com/en-us/country/ke/vac/keNBO2be"),
    appointment: a("Book through TLScontact (Belgium) \u2014 confirm the current steps there.", "https://visas-be.tlscontact.com/en-us/country/ke/vac/keNBO2be"),
    maxStay: SCHENGEN_STAY(EU_FEE)
  },
  BHR: {
    kenyaRequirement: v("Kenya is on Bahrain's official list of countries that can apply online. Run the eligibility check first.", "https://www.evisa.gov.bh/list-of-online-visa-country.html"),
    fees: [feeAwaiting("eVisa", "government", "https://www.evisa.gov.bh/", "Shown on the official eVisa site for the visa type you choose. Payment does not guarantee approval.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre \u2014 apply on the official eVisa site.", "https://www.evisa.gov.bh/"),
    appointment: v("No appointment \u2014 online application after the eligibility check.", "https://www.evisa.gov.bh/")
  },
  KWT: {
    kenyaRequirement: v("Kenya is not on the list for the direct tourist eVisa / visa on arrival. Use the sponsor or hotel route.", "https://kuwaitvisa.moi.gov.kw/tourist-visa-instructions"),
    fees: [feeAwaiting("Tourist visit visa", "government", "https://www.e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/TouristVisitVisa.aspx", "Confirm with the Ministry of Interior or your sponsor/hotel.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre \u2014 the sponsor or hotel applies.", "https://www.e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/TouristVisitVisa.aspx"),
    appointment: v("No appointment \u2014 through your sponsor or hotel.", "https://www.e.gov.kw/sites/kgoEnglish/Pages/Services/MOI/TouristVisitVisa.aspx")
  },
  OMN: {
    kenyaRequirement: v("Kenya is not on Oman's 14-day visa-exemption lists. Use the Royal Oman Police eligibility wizard.", "https://evisa.rop.gov.om/visa-eligibility"),
    fees: [feeAwaiting("eVisa", "government", "https://evisa.rop.gov.om/visa-eligibility", "Shown by the ROP eVisa system for the visa type it offers you.")],
    biometrics: a("Not confirmed on an official page.", null),
    visaCentre: v("No visa centre \u2014 apply on the Royal Oman Police eVisa site if eligible.", "https://evisa.rop.gov.om/visa-eligibility"),
    appointment: v("No appointment \u2014 online, after the eligibility wizard.", "https://evisa.rop.gov.om/visa-eligibility")
  },
  MLT: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa. Austria's Embassy in Kenya represents Malta for Schengen C visas.", "https://visa.vfsglobal.com/ken/en/aut/"),
    fees: [
      fee("Schengen visa fee (set EU-wide)", 90, "EUR", "government", EU_FEE, "Children 6\u201312: \u20AC45."),
      feeAwaiting("VFS Global (Austria) service fee", "visa_centre", "https://visa.vfsglobal.com/ken/en/aut/", "See VFS Global for the amount.")
    ],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("VFS Global (Austria) in Nairobi \u2014 select Malta as the destination.", "https://visa.vfsglobal.com/ken/en/aut/"),
    appointment: a("Book through VFS Global (Austria) \u2014 confirm the current steps there.", "https://visa.vfsglobal.com/ken/en/aut/"),
    maxStay: SCHENGEN_STAY(EU_FEE)
  },
  POL: {
    kenyaRequirement: v("Kenyan residents need a Schengen visa from the Polish Embassy in Nairobi when Poland is the main destination.", "https://www.gov.pl/web/kenya/c-type-schengen-visa"),
    fees: [fee("Schengen visa fee", 90, "EUR", "government", "https://www.gov.pl/web/kenya/c-type-schengen-visa", "Children 6\u201312: \u20AC45; 6 and under: free. Cash only, paid at the counter. Not returned if refused.")],
    biometrics: SCHENGEN_BIOMETRICS("https://www.netherlandsworldwide.nl/visa-the-netherlands/schengen-visa/apply-kenya"),
    visaCentre: v("No visa centre: submit in person at the Polish Embassy consular section, Red Hill Road 58 (off Limuru Road), Nairobi \u2014 Tue\u2013Thu, 9:30\u201312:30.", "https://www.gov.pl/web/kenya/c-type-schengen-visa"),
    appointment: v("Book on e-Konsulat at least 2 months ahead (new slots are released in batches and go quickly). Apply no earlier than 3 months before travel. Decision usually within 15 days.", "https://www.gov.pl/web/kenya/c-type-schengen-visa"),
    maxStay: SCHENGEN_STAY("https://www.gov.pl/web/kenya/c-type-schengen-visa")
  }
};
var OFFICIAL_CHECKLISTS = {
  DEU: [
    "Completed and signed application form (VIDEX)",
    "One recent biometric colour photo (white background)",
    "Passport + 1 copy of the data page (2 blank pages; valid 3+ months after you leave the Schengen area)",
    "Detailed travel programme / itinerary",
    "Proof of accommodation for the whole stay (no cancelled bookings)",
    "Employer letter with position and approved leave + last 3 months' salary slips certified by the employer (employees)",
    "Last 3 months' bank statements (incl. M-Pesa) stamped by the bank or Safaricom \u2014 M-Pesa alone is not enough",
    "Travel health insurance, minimum \u20AC30,000, valid in all Schengen countries (Kenyan insurers only if on the approved list)",
    "Proof of family ties and other ties to Kenya (e.g. children's birth certificates, title deeds)"
  ].map((item) => ({ item, requirement: "required", sourceUrl: "https://nairobi.diplo.de/ke-en/service/visa-entry/2743146-2743146" })),
  POL: [
    "Visa application form filled in e-Konsulat, printed and signed",
    "One 3.5 x 4.5 cm colour photo, white background, under 6 months old",
    "Passport issued within 10 years, valid 3+ months after return, 2 blank pages + copy of the data page",
    "Travel medical insurance, minimum \u20AC30,000 (approved insurers list)",
    "Copy of ID confirming you live in the consular district",
    "Proof of funds: bank statement, or credit card with certificate, or 3 months' income certificate",
    "Proof of accommodation (invitation or hotel booking)",
    "Document confirming the purpose of your stay",
    "Return flight reservation"
  ].map((item) => ({ item, requirement: "required", sourceUrl: "https://www.gov.pl/web/kenya/c-type-schengen-visa" })),
  NLD: [
    { item: "Schengen application form completed online (with its unique code), printed and signed", requirement: "required", sourceUrl: "https://consular.mfaservices.nl/schengen-visa/short-stay?lang=en" },
    { item: "All documents on the VFS Global checklist for your travel purpose", requirement: "required", sourceUrl: "https://visa.vfsglobal.com/one-pager/netherlands/kenya/english/#short-stay-schengen-visa" }
  ],
  CAN: [
    { item: "Digital copy of your passport (valid at least 6 months from travel), incl. pages with stamps or visas", requirement: "required", sourceUrl: "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html" },
    { item: "Documents on your personalised checklist in the IRCC Portal", requirement: "required", sourceUrl: "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html" },
    { item: "Recommended: travel history, itinerary, 6 months of bank statements, employer letter", requirement: "conditional", sourceUrl: "https://www.canada.ca/en/immigration-refugees-citizenship/services/visit-canada/apply-visitor-visa.html" }
  ],
  NZL: [
    { item: "Proof of funds: at least NZD 1,000 a month (NZD 400 if accommodation is prepaid) or an acceptable sponsor", requirement: "required", sourceUrl: "https://www.immigration.govt.nz/visas/visitor-visa/" },
    { item: "Passport valid 3+ months after you leave New Zealand; one acceptable photo", requirement: "required", sourceUrl: "https://www.immigration.govt.nz/visas/visitor-visa/" }
  ],
  GBR: [
    { item: "Passport valid for your whole stay", requirement: "required", sourceUrl: "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa" },
    { item: "Travel dates, where you'll stay, trip cost, annual income and address details for the online form", requirement: "required", sourceUrl: "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa" },
    { item: "Certified English translations of documents not in English or Welsh", requirement: "conditional", sourceUrl: "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa" }
  ]
};
function formatFee(l) {
  if (l.status !== "verified" || l.amount == null || !l.currency) return "Awaiting verification";
  const n = Number.isInteger(l.amount) ? l.amount.toLocaleString("en-GB") : l.amount.toFixed(2);
  const sym = { GBP: "\xA3", EUR: "\u20AC", USD: "US$", CAD: "CAD ", NZD: "NZD ", AUD: "AUD " };
  return `${sym[l.currency] ?? `${l.currency} `}${n}`;
}
var PAY_TO_LABEL = {
  government: "Paid to the government / embassy",
  visa_centre: "Paid to the official visa centre",
  sponsor: "Paid to the sponsor"
};
function defaultAnswer(key, profile) {
  if (key === "gccResident") return GCC_CODES.has(profile.residence) ? "yes" : "no";
  return "";
}
function questionsFor(destinationCode, _profile) {
  const q = [];
  if (SCHENGEN_CODES.has(destinationCode)) {
    q.push({
      key: "schengenMain",
      text: "Will you spend the most nights of your Schengen trip in this country (or enter the Schengen area here first, if your stays are equal)?",
      options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No \u2014 another Schengen country" }, { value: "unsure", label: "Not sure yet" }]
    });
  }
  if (destinationCode === "ARE" || destinationCode === "KWT") {
    q.push({
      key: "sponsor",
      text: "Do you have a sponsor (licensed agency, airline, hotel or a host who can sponsor you)?",
      options: [{ value: "yes", label: "Yes" }, { value: "no", label: "Not yet" }]
    });
  }
  if (destinationCode === "OMN" || destinationCode === "QAT" || destinationCode === "BHR") {
    q.push({
      key: "gccResident",
      text: "Do you hold a residence permit in a Gulf (GCC) country?",
      options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]
    });
  }
  q.push({
    key: "refusedBefore",
    text: "Have you ever been refused a visa or entry to any country?",
    options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]
  });
  return q;
}
var MAX_DAYS = {
  GBR: { days: 183, text: "The Standard Visitor visa allows up to 6 months per visit." },
  NZL: { days: 274, text: "The Visitor Visa allows up to 6 or 9 months." },
  ...Object.fromEntries([...SCHENGEN_CODES].map((c) => [c, { days: 90, text: "A Schengen short-stay visa allows up to 90 days in any 180-day period." }]))
};
var CHECK_OUTCOME_LABEL = {
  direct_online: "Direct online route appears to apply",
  embassy_or_centre: "Embassy or visa-centre route required",
  sponsor: "Sponsor, host or approved-channel route required",
  more_info: "More information needed",
  manual_review: "Manual review required",
  official_confirmation: "Official authority confirmation required"
};
function evaluateEligibility(dest, input) {
  const isOther = input.purpose === "other";
  const decision = decideRoute(dest, input.profile, isOther ? null : input.purpose);
  const notes = [];
  let ok = decision.outcome === "route";
  if (decision.outcome !== "route") notes.push({ level: "warning", text: decision.message });
  const days = Math.max(0, Math.floor(Number(input.durationDays) || 0));
  const max = MAX_DAYS[dest.code];
  if (days <= 0) notes.push({ level: "warning", text: "Enter how many days you plan to stay." });
  else if (max && days > max.days) {
    ok = false;
    notes.push({ level: "stop", text: `${max.text} A ${days}-day stay needs a different (long-stay) visa \u2014 check the official site.` });
  }
  const ans = input.answers ?? {};
  if (SCHENGEN_CODES.has(dest.code) && ans.schengenMain === "no") {
    ok = false;
    notes.push({ level: "stop", text: `Apply to the Schengen country where you'll spend the most time \u2014 not ${dest.name}. Open that country's page instead.` });
  } else if (SCHENGEN_CODES.has(dest.code) && ans.schengenMain === "unsure") {
    notes.push({ level: "warning", text: "Decide your main Schengen country first: the one with the most nights (or the first you enter, if equal)." });
  }
  if ((dest.code === "ARE" || dest.code === "KWT") && ans.sponsor === "no") {
    notes.push({ level: "warning", text: "You need a sponsor first. Only use licensed agencies, airlines or hotels, and get the price in writing." });
  }
  if (ans.gccResident === "yes" && (dest.code === "OMN" || dest.code === "QAT" || dest.code === "BHR")) {
    notes.push({ level: "info", text: "GCC residents may have different options \u2014 answer the official eligibility check with your residence details." });
  }
  if (isOther) {
    ok = false;
    notes.push({ level: "warning", text: "Your purpose isn't one of the listed visitor purposes. A team member or the official authority needs to look at it \u2014 visitor visas never allow work." });
  }
  if (ans.refusedBefore === "yes") {
    notes.push({ level: "info", text: "Declare any previous refusal honestly on the official form. Hiding it is a common reason for refusal or bans." });
  }
  const resName = PROFILE_COUNTRIES.find((c) => c.code === input.profile.residence)?.name ?? "your country";
  const needsInfo = days <= 0 || SCHENGEN_CODES.has(dest.code) && ans.schengenMain === "unsure";
  const channel = decision.route ? channelOf(decision.route.routeType) : null;
  const outcome = isOther ? "manual_review" : needsInfo ? "more_info" : !ok ? "official_confirmation" : channel === "online" ? "direct_online" : channel === "visa_centre" || channel === "embassy" ? "embassy_or_centre" : channel === "sponsor" ? "sponsor" : "official_confirmation";
  if (ok && needsInfo) ok = false;
  const summary = ok ? `The official route below applies to your answers (${purposeLabel(input.purpose).toLowerCase()}, ${days} days, applying from ${resName}). This is not a visa decision \u2014 only the official authority decides.` : "Your answers don't match the route we've checked. Use the official site for your situation before paying anyone.";
  notes.push({ level: "info", text: "No one can guarantee a visa. WorkAbroad Hub is not a government agency or visa decision-maker." });
  const shown = ok ? decision : { ...decision, actions: decision.actions.filter((x) => x.kind === "requirements") };
  return {
    decision: shown,
    outcome,
    notes,
    routeApplies: ok,
    summary,
    rulesCheckedAt: decision.route?.lastVerifiedAt ?? null,
    sources: decision.route?.sourceUrls ?? []
  };
}
var CASE_STATUSES = ["awaiting_payment", "paid", "in_review", "action_needed", "in_progress", "guidance_delivered", "completed", "closed", "cancelled", "refunded"];
var CASE_STATUS_LABEL = {
  awaiting_payment: "Awaiting payment",
  paid: "Received",
  in_review: "Under review",
  action_needed: "Awaiting your information",
  in_progress: "In progress",
  guidance_delivered: "Guidance delivered",
  completed: "Completed",
  closed: "Closed",
  cancelled: "Cancelled",
  refunded: "Refunded"
};
var CASE_STEPS = ["awaiting_payment", "paid", "in_review", "guidance_delivered", "completed"];
var CASE_STATUS_DISCLAIMER = "This tracks WorkAbroad Hub's assistance only \u2014 not your visa application. Only the embassy or immigration authority can tell you the status of your visa application.";
function effectiveCaseStatus(caseStatus, orderStatus) {
  const ps = paymentState(orderStatus);
  if (ps === "refunded") return "refunded";
  if (caseStatus === "awaiting_payment" && ps === "successful") return "paid";
  return caseStatus;
}
function paymentState(orderStatus) {
  const s = String(orderStatus ?? "").toLowerCase();
  if (["paid", "processing", "completed", "awaiting_review", "success"].includes(s)) return "successful";
  if (["refunded", "refund_processed"].includes(s)) return "refunded";
  if (["failed", "payment_failed"].includes(s)) return "failed";
  if (["cancelled", "canceled"].includes(s)) return "cancelled";
  if (["expired", "abandoned"].includes(s)) return "expired";
  return "pending";
}
var PAYMENT_STATE_LABEL = {
  pending: "Payment pending",
  successful: "Paid",
  failed: "Payment failed",
  cancelled: "Payment cancelled",
  expired: "Payment expired",
  refunded: "Refunded"
};
var VV_TERMS_VERSION = "vv-assistance-terms-2026-12-18-v1";
var COMMON_EXCLUSIONS = [
  "Government and visa-centre fees (you pay these directly to the official recipient)",
  "Any guarantee of visa approval, processing time or outcome",
  "Signing or submitting the application on your behalf"
];
var REGULATED_NOTE = "Not regulated immigration or legal advice. For the UK, Canada, Australia and the USA, paid help must come from a licensed adviser \u2014 we don't sell it there.";
var DEFAULT_PACKAGES = [
  {
    slug: "visit_visa_kit",
    title: "Application Guidance",
    summary: "Your official checklist, route walkthrough and general process guidance as a personal document pack.",
    inclusions: ["Personal checklist based on the official requirements", "Walkthrough of the official route for your destination", "Cover-letter draft and sample itinerary for you to adapt", "Common interview questions to practise"],
    exclusions: [...COMMON_EXCLUSIONS, "Review of your actual documents"],
    regulatedNote: REGULATED_NOTE,
    turnaround: null,
    termsVersion: VV_TERMS_VERSION,
    sortOrder: 10,
    active: true
  },
  {
    slug: "visit_visa_assessment",
    title: "Document Assessment",
    summary: "A team member reviews your trip and tells you which documents the official checklist needs from you, and what's missing.",
    inclusions: ["Review of your trip details and situation", "Personal list of documents required by the official checklist", "What's missing and how to get it", "Answers through your private request page"],
    exclusions: [...COMMON_EXCLUSIONS, "Checking the documents themselves (see Document Review)"],
    regulatedNote: REGULATED_NOTE,
    turnaround: null,
    termsVersion: VV_TERMS_VERSION,
    sortOrder: 20,
    active: true
  },
  {
    slug: "visit_visa_document_review",
    title: "Document Review",
    summary: "Upload your supporting documents privately; we check them against the published checklist and point out missing or inconsistent items.",
    inclusions: ["Private, secure upload", "Each document checked against the published checklist", "Written feedback on missing or inconsistent items", "One re-check after you fix issues"],
    exclusions: [...COMMON_EXCLUSIONS, "An official assessment \u2014 only the authority assesses your application", "Creating or altering documents"],
    regulatedNote: REGULATED_NOTE,
    turnaround: null,
    termsVersion: VV_TERMS_VERSION,
    sortOrder: 30,
    active: true
  },
  {
    slug: "visit_visa_done_for_you",
    title: "Application Preparation Assistance",
    summary: "Guided help completing the official form and organising your information and documents. You review and approve everything before you submit.",
    inclusions: ["Guided session to complete the official form with you", "Document organisation and a final check", "Help booking the official appointment", "WhatsApp prep call before your appointment"],
    exclusions: [...COMMON_EXCLUSIONS],
    regulatedNote: REGULATED_NOTE,
    turnaround: null,
    termsVersion: VV_TERMS_VERSION,
    sortOrder: 40,
    active: true
  }
];
function validateConsent(raw, expectedVersion) {
  const r = raw ?? {};
  if (r.scope !== true || r.terms !== true || r.privacy !== true || r.refund !== true) {
    return { ok: false, error: "Please accept the service scope, terms, privacy notice and refund policy before paying." };
  }
  if (r.termsVersion !== expectedVersion) return { ok: false, error: "The terms were updated \u2014 please review and accept them again." };
  return { ok: true, value: { scope: true, terms: true, privacy: true, refund: true, termsVersion: expectedVersion } };
}
var UPLOAD_CONSENT_TEXT = "I agree that WorkAbroad Hub staff may view the documents I upload, only to provide the service I bought. They are stored privately, never shared or used to train AI, and deleted 90 days after my request closes (or sooner if I delete them).";
var ASSISTANCE_SERVICES = {
  visit_visa_kit: { title: "Application guidance pack", short: "Guidance" },
  visit_visa_assessment: { title: "Document assessment", short: "Assessment" },
  visit_visa_document_review: { title: "Supporting-document review", short: "Document review" },
  visit_visa_done_for_you: { title: "Application preparation (done-for-you)", short: "Preparation" }
};
var ASSISTANCE_SLUGS = Object.keys(ASSISTANCE_SERVICES);
var UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
var UPLOAD_MAX_PER_CASE = 25;
var UPLOAD_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
var FILE_RETENTION_DAYS_AFTER_CLOSE = 90;
function sniffFileType(buf) {
  if (buf.length < 12) return null;
  const s = (i, n) => String.fromCharCode(...buf.slice(i, i + n));
  if (s(0, 5) === "%PDF-") return "application/pdf";
  if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return "image/jpeg";
  if (buf[0] === 137 && s(1, 3) === "PNG") return "image/png";
  if (s(0, 4) === "RIFF" && s(8, 4) === "WEBP") return "image/webp";
  return null;
}
function safeDocLabel(raw) {
  return String(raw ?? "").replace(/[^\p{L}\p{N} ,.()'&/-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Document";
}
var LINK_TYPES = ["requirements", "application", "appointment", "fees", "contact"];
var LINK_TYPE_LABEL = {
  requirements: "Official requirements",
  application: "Official application / form",
  appointment: "Appointment, biometrics or submission",
  fees: "Official fees",
  contact: "Embassy / consular contact"
};
var PROVIDER_LABEL = {
  government: "Government website",
  visa_centre: "Official visa centre (private company appointed by the government)",
  sponsor: "Sponsor / intermediary"
};
var LINK_STATUSES = ["draft", "pending_verification", "verified", "stale", "broken", "disabled"];
function providerOf(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (/vfsglobal\.com$|tlscontact\.com$/.test(h)) return "visa_centre";
  } catch {
  }
  return "government";
}
function effectiveLinkStatus(l, opts = {}) {
  if (l.status === "disabled" || l.status === "draft") return l.status;
  if (opts.broken || l.status === "broken") return "broken";
  const last = l.reviewedAt || l.checkedAt;
  const t = last ? Date.parse(`${last}T12:00:00+03:00`) : NaN;
  const days = Number.isNaN(t) ? Infinity : ((opts.now ?? /* @__PURE__ */ new Date()).getTime() - t) / 864e5;
  if (days > (opts.thresholdDays ?? 30) || l.status === "stale") return "stale";
  return l.status;
}
var isActiveLinkStatus = (s) => s === "verified" || s === "pending_verification";
var LINK_STATUS_LABEL = {
  draft: "Draft",
  pending_verification: "Official source checked \u2014 awaiting staff review",
  verified: "Verified by WorkAbroad Hub staff",
  stale: "Needs re-checking \u2014 use with care",
  broken: "Link not working \u2014 check the official requirements page",
  disabled: "Not for this applicant profile"
};
function seedOfficialLinks(code, d, checkedAt) {
  const out = [];
  const add = (type, label, url, extra = {}) => {
    if (typeof url !== "string" || !/^https:\/\//.test(url) || out.some((x) => x.url === url && x.type === type)) return;
    out.push({ type, label, url, provider: providerOf(url), status: "pending_verification", checkedAt, reviewedBy: null, reviewedAt: null, notes: null, ...extra });
  };
  add("requirements", "Official visitor visa requirements", d.requirements_url);
  if (code === "TUR") add("application", "Turkish eVisa site", d.application_url, { status: "disabled", notes: "The Turkish MFA says ordinary Kenyan passport holders need a sticker visa through the embassy \u2014 not the eVisa." });
  else if (code === "SAU") add("application", "Saudi tourist eVisa", d.application_url, { status: "disabled", notes: "Kenya is not on the standard tourist eVisa nationality list." });
  else if (code === "DEU") add("application", "VIDEX application form", d.form_url);
  else if (code === "AUS") add("application", "ImmiAccount (apply online)", d.account_url);
  else if (code !== "LUX" && code !== "MLT") add("application", "Official application portal", d.application_url);
  if (code === "CAN") add("application", "IRCC online account", d.account_url);
  if (code === "SAU" || code === "TUR") add("contact", code === "SAU" ? "Royal Saudi Embassy, Nairobi" : "Turkish Embassy, Nairobi", d.appointment_or_submission_url);
  else add("appointment", code === "POL" ? "e-Konsulat appointment booking" : "Appointment / submission", d.appointment_or_submission_url);
  if (code === "IRL") add("contact", "Embassy of Ireland, Kenya \u2014 submission instructions", d.local_instructions_url);
  if (code === "BHR") add("requirements", "Countries that can apply online", d.eligibility_url);
  if (code === "KWT") add("requirements", "MOI tourist visa instructions", d.alternative_eligibility_url);
  if (code === "QAT") add("contact", "Ministry of Interior \u2014 visa information", d.authority_information_url);
  if (code === "LUX") add("contact", "Luxembourg MFA \u2014 Kenya representation", d.requirements_url);
  const fee2 = FACTS[code]?.fees?.find((f) => f.sourceUrl)?.sourceUrl;
  if (fee2) add("fees", "Official fee information", fee2);
  return out;
}
var GLOSSARY = [
  { term: "Schengen Type C visa", meaning: "A short-stay visa for the Schengen area (incl. Germany, Netherlands, Luxembourg, Malta, Poland): up to 90 days in any 180 days. One visa covers the whole area; apply to your main destination." },
  { term: "TRV", meaning: "Temporary Resident Visa \u2014 Canada's visitor visa." },
  { term: "B-1/B-2", meaning: "US visitor visas: B-1 for short business visits, B-2 for tourism, family visits or medical treatment." },
  { term: "Standard Visitor visa", meaning: "The UK's main visitor visa, usually up to 6 months per visit." },
  { term: "Subclass 600", meaning: "Australia's Visitor visa. The Tourist stream covers holidays and visiting family or friends." },
  { term: "eVisa", meaning: "A visa you apply for and receive online. Only some nationalities can use each country's eVisa." },
  { term: "NZeTA / ETA", meaning: "An electronic travel authority for visa-free nationalities \u2014 not a visa, and not available to every passport." },
  { term: "Visa application centre (VFS Global, TLScontact)", meaning: "Private companies appointed by governments to take documents and biometrics. They do not decide visas." },
  { term: "Biometrics", meaning: "Fingerprints and a photo taken for your application." },
  { term: "Sponsor", meaning: "A person, hotel, airline or licensed agency that applies for or supports your visa (common in the Gulf)." }
];
function activeActionsOnly(actions, links) {
  const inactive = new Set(links.filter((l) => !isActiveLinkStatus(l.effective ?? l.status)).map((l) => l.url));
  return actions.filter((a2) => !inactive.has(a2.url));
}
export {
  ACTION_LABELS,
  ASSISTANCE_SERVICES,
  ASSISTANCE_SLUGS,
  CASE_STATUSES,
  CASE_STATUS_DISCLAIMER,
  CASE_STATUS_LABEL,
  CASE_STEPS,
  CHANNEL_LABELS,
  CHECK_OUTCOME_LABEL,
  CURATED,
  DEFAULT_PACKAGES,
  DEFAULT_PROFILE,
  DEFAULT_REVIEW_THRESHOLD_DAYS,
  DISCLOSURE,
  FACTS,
  FACTS_SEED_VERSION,
  FEES_NOTE,
  FILE_RETENTION_DAYS_AFTER_CLOSE,
  GCC_CODES,
  GLOSSARY,
  LINK_STATUSES,
  LINK_STATUS_LABEL,
  LINK_TYPES,
  LINK_TYPE_LABEL,
  NON_SCHENGEN_EUROPE,
  NON_SCHENGEN_NOTE,
  NO_GUARANTEE_NOTE,
  OFFICIAL_CHECKLISTS,
  PAID_VISIT_VISA_SERVICES,
  PASSPORT_TYPES,
  PAYMENT_STATE_LABEL,
  PAY_TO_LABEL,
  PROFILE_COUNTRIES,
  PROVIDER_LABEL,
  PURPOSES,
  REFUND_POLICY,
  REGULATED_CODES,
  REQUEST_CONSENT_TEXT,
  ROUTE_STATUSES,
  ROUTE_TYPE_CHANNEL,
  RULES_CHANGE_NOTE,
  SCHENGEN_CODES,
  SCHENGEN_EXPLAINER,
  SERVICE_MODES,
  SERVICE_TYPES,
  SLUG_TO_SERVICE_TYPE,
  SUPPORT_TYPES,
  UPLOAD_CONSENT_TEXT,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_PER_CASE,
  UPLOAD_MIME,
  VV_TERMS_VERSION,
  activeActionsOnly,
  buildVisitVisaSeed,
  canCheckout,
  channelOf,
  classifyLinkCheck,
  daysSince,
  decideRoute,
  defaultAnswer,
  effectiveCaseStatus,
  effectiveLinkStatus,
  evaluateEligibility,
  factBadge,
  formatFee,
  hostOf,
  isActiveLinkStatus,
  isOverdue,
  isSafeHttpUrl,
  kitDecision,
  lastCheckedLabel,
  normalizeCountry,
  paidServiceDecision,
  paymentState,
  profileLabel,
  profileMatches,
  providerOf,
  purposeLabel,
  questionsFor,
  safeDocLabel,
  sanitizeProfile,
  seedOfficialLinks,
  siteOf,
  sniffFileType,
  validateAssistanceRequest,
  validateConsent
};
