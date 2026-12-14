const SCAM_CATEGORIES = [
  { id: "all", label: "All Reports" },
  { id: "job", label: "Job Scams" },
  { id: "visa", label: "Visa Scams" },
  { id: "recruitment", label: "Recruitment Fraud" },
  { id: "agency", label: "Agency Scams" },
  { id: "fake_employer", label: "Fake Employers" },
  { id: "document", label: "Document Scams" },
  { id: "investment", label: "Investment Scams" }
];
const VERIFICATION_LABELS = {
  verified: "Verified Report",
  user_submitted: "User-Submitted Report",
  disputed: "Disputed Report"
};
const AMOUNT_BANDS = [
  { id: "", label: "Any amount" },
  { id: "lt10k", label: "Under KES 10,000" },
  { id: "10k-50k", label: "KES 10,000 \u2013 50,000" },
  { id: "50k-200k", label: "KES 50,000 \u2013 200,000" },
  { id: "gt200k", label: "Over KES 200,000" },
  { id: "none", label: "No amount given" }
];
const SINCE_OPTIONS = [
  { id: "", label: "Any time" },
  { id: "7", label: "Last 7 days" },
  { id: "30", label: "Last 30 days" },
  { id: "90", label: "Last 3 months" },
  { id: "365", label: "Last 12 months" }
];
const SORT_OPTIONS = [
  { id: "latest", label: "Latest reports" },
  { id: "loss", label: "Highest loss" },
  { id: "views", label: "Most viewed" }
];
function reportRef(id) {
  return "SW-" + String(id).replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase();
}
const has = (t, rx) => rx.test(t);
function categorize(r) {
  const name = (r.agencyName || "").toLowerCase();
  const text = `${r.agencyName} ${r.jobApplied ?? ""} ${r.employerName ?? ""} ${r.description}`.toLowerCase();
  if (has(text, /\b(invest(ment)?|crypto|bitcoin|forex|trading|watching (videos|ads)|earn (daily|per day)|profit zone|pyramid)\b/)) return "investment";
  if (has(text, /\b(fake|forged|counterfeit)\b.{0,30}\b(certificate|passport|document|good conduct|degree|ielts|trf)\b|\b(good conduct|attest(ed|ation)?|birth certificate|police clearance)\b/)) return "document";
  if (has(text, /\b(offer letter|employment contract|employment offer|job offer letter|costs split|employer)\b|\binc\.|\bllc\b/) && !has(name, /\b(agency|agencies|travel|tours?|consult)/)) return "fake_employer";
  if (has(text, /\b(visa|work permit|lmia|e-?visa|embassy|immigration|express entry|iqama)\b/) && !has(name, /\b(agency|agencies|travel|tours?)\b/)) return "visa";
  if (has(name, /\b(agency|agencies|travel|tours?|consult\w*|manpower|placement|recruit\w*|limited|ltd|services|solutions?|voyage\w*|adventures?|connect)\b/)) return "agency";
  if (has(text, /\b(agent|recruiter|commission|placement fee|processing fee|registration fee)\b/)) return "recruitment";
  return "job";
}
function categoryLabel(c) {
  return SCAM_CATEGORIES.find((x) => x.id === c)?.label ?? "Job Scams";
}
function verificationOf(r) {
  if (r.hasOpenDispute) return "disputed";
  if (r.status === "blacklisted") return "verified";
  return "user_submitted";
}
function summarize(text, max = 220) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return `${cut.slice(0, sp > 120 ? sp : max).replace(/[,.;:!\s]+$/, "")}\u2026`;
}
function toCard(r) {
  const category = categorize(r);
  return {
    id: r.id,
    ref: reportRef(r.id),
    agencyName: (r.agencyName || "Unnamed").trim(),
    summary: summarize(r.description),
    country: r.country,
    destinationCountry: r.destinationCountry,
    createdAt: r.createdAt,
    incidentDate: r.incidentDate,
    amountLost: r.amountLost != null && Number(r.amountLost) > 0 ? Number(r.amountLost) : null,
    currency: (r.currency || "KES").toUpperCase(),
    category,
    categoryLabel: categoryLabel(category),
    verification: verificationOf(r),
    viewsCount: Number(r.viewsCount) || 0
  };
}
function clampInt(v, def, min, max) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}
function inAmountBand(c, band) {
  if (!band) return true;
  if (band === "none") return c.amountLost == null;
  if (c.amountLost == null || c.currency !== "KES") return false;
  const a = c.amountLost;
  if (band === "lt10k") return a < 1e4;
  if (band === "10k-50k") return a >= 1e4 && a < 5e4;
  if (band === "50k-200k") return a >= 5e4 && a < 2e5;
  if (band === "gt200k") return a >= 2e5;
  return true;
}
function queryScamWall(rows, query, now = Date.now()) {
  const pageSize = clampInt(query.pageSize, 12, 1, 24);
  const q = String(query.q ?? "").trim().toLowerCase().slice(0, 100);
  const category = String(query.category ?? "");
  const country = String(query.country ?? "").trim().toLowerCase();
  const status = String(query.status ?? "");
  const sinceDays = clampInt(query.since, 0, 0, 3650);
  const amount = String(query.amount ?? "");
  const sort = String(query.sort ?? "latest");
  const terms = q.split(/\s+/).filter(Boolean);
  const qRef = q.replace(/^sw-/, "").replace(/[^a-z0-9]/g, "");
  let items = rows.map((r) => ({ row: r, card: toCard(r) })).filter(({ row, card }) => {
    if (terms.length) {
      const hay = `${row.agencyName} ${row.description} ${row.country ?? ""} ${row.destinationCountry ?? ""} ${row.employerName ?? ""} ${row.jobApplied ?? ""} ${card.ref}`.toLowerCase();
      const refHit = qRef.length >= 4 && row.id.replace(/[^a-z0-9]/gi, "").toLowerCase().startsWith(qRef);
      if (!refHit && !terms.every((t) => hay.includes(t))) return false;
    }
    if (category && category !== "all" && card.category !== category) return false;
    if (country) {
      const cs = [row.country, row.destinationCountry].filter(Boolean).map((x) => String(x).toLowerCase());
      if (!cs.includes(country)) return false;
    }
    if (status && card.verification !== status) return false;
    if (sinceDays && now - new Date(row.createdAt).getTime() > sinceDays * 864e5) return false;
    if (!inAmountBand(card, amount)) return false;
    return true;
  }).map((x) => x.card);
  const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const byDate = (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || byId(a, b);
  if (sort === "loss") {
    items.sort((a, b) => (b.currency === "KES" ? b.amountLost ?? -1 : -1) - (a.currency === "KES" ? a.amountLost ?? -1 : -1) || byDate(a, b));
  } else if (sort === "views") {
    items.sort((a, b) => b.viewsCount - a.viewsCount || byDate(a, b));
  } else {
    items.sort(byDate);
  }
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = clampInt(query.page, 1, 1, pages);
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    pages,
    from: total ? start + 1 : 0,
    to: Math.min(start + pageSize, total)
  };
}
function scamWallStats(rows) {
  const kes = rows.filter((r) => (r.currency || "KES").toUpperCase() === "KES" && r.amountLost && r.amountLost > 0);
  const countries = /* @__PURE__ */ new Set();
  for (const r of rows) for (const c of [r.country, r.destinationCountry]) if (c && c.trim()) countries.add(c.trim().toLowerCase());
  return {
    totalReports: rows.length,
    reportedLossKes: kes.reduce((s, r) => s + Number(r.amountLost), 0),
    reportsWithLoss: kes.length,
    countries: countries.size,
    verifiedReports: rows.filter((r) => r.status === "blacklisted" && !r.hasOpenDispute).length
  };
}
function scamWallCountries(rows) {
  const m = /* @__PURE__ */ new Map();
  for (const r of rows) for (const c of [r.country, r.destinationCountry]) if (c && c.trim()) m.set(c.trim().toLowerCase(), c.trim());
  return [...m.values()].sort((a, b) => a.localeCompare(b));
}
export {
  AMOUNT_BANDS,
  SCAM_CATEGORIES,
  SINCE_OPTIONS,
  SORT_OPTIONS,
  VERIFICATION_LABELS,
  categorize,
  categoryLabel,
  queryScamWall,
  reportRef,
  scamWallCountries,
  scamWallStats,
  toCard,
  verificationOf
};
