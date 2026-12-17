// 2026-12-17 Visit Visa Assistance — acceptance tests (brief §Testing 1-15).
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";

vi.mock("../../server/db", () => ({ pool: { query: vi.fn(), connect: vi.fn() }, db: {} }));

import {
  buildVisitVisaSeed, canCheckout, paidServiceDecision, PAID_VISIT_VISA_SERVICES, classifyLinkCheck, decideRoute, DEFAULT_PROFILE, kitDecision, lastCheckedLabel, normalizeCountry,
  SCHENGEN_CODES, SCHENGEN_EXPLAINER, validateAssistanceRequest, channelOf, isOverdue,
  type VisitVisaDataset, type VVDestination, type VVServiceRule,
} from "../../shared/visit-visas";
import { seedSql } from "../../scripts/build-visit-visa-seed";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const dataset: VisitVisaDataset = JSON.parse(read("shared/data/visit-visa-directory.json"));
const seed = buildVisitVisaSeed(dataset);

/** Seed → the public API shape (what GET /api/visit-visas returns for published rows). */
function asDestinations(): VVDestination[] {
  return seed.map((d) => ({
    id: d.code, code: d.code, name: d.name, slug: d.slug, region: d.region, flag: d.flag, isSchengen: d.isSchengen, active: true, displayOrder: d.displayOrder,
    category: { id: `${d.code}-c`, ...d.category, staySummary: null },
    routes: [{
      id: `${d.code}-r`, categoryId: `${d.code}-c`, nationality: d.route.nationality, passportType: d.route.passportType, residence: d.route.residence,
      routeType: d.route.routeType, applicationUrl: d.route.applicationUrl, requirementsUrl: d.route.requirementsUrl, appointmentUrl: d.route.appointmentUrl,
      extraLinks: d.route.extraLinks, applicantRoute: d.route.applicantRoute, eligibilityNote: d.route.eligibilityNote, extraCaveat: d.route.extraCaveat,
      steps: d.route.steps, actions: d.route.actions, status: "published", lastVerifiedAt: d.route.lastVerifiedAt, verifiedBy: null, sourceUrls: d.route.sourceUrls,
      checklist: d.checklist.map((c, i) => ({ id: `${d.code}-${i}`, item: c.item, requirement: c.requirement, notes: null, sourceUrl: c.sourceUrl, lastVerifiedAt: d.route.lastVerifiedAt })),
    }],
  }));
}
const dests = asDestinations();
const byCode = (c: string) => dests.find((d) => d.code === c)!;
const rules: VVServiceRule[] = seed.flatMap((d) => d.serviceRules.map((s) => ({
  destinationCode: d.code, serviceType: s.serviceType, mode: s.mode, authorisedProvider: null, approvedBy: s.approvedBy, approvedAt: s.approvedAt,
})));
const allText = (d: VVDestination) => JSON.stringify(decideRoute(d, DEFAULT_PROFILE, "tourism"));

describe("1-2. 18 destinations, once each", () => {
  const EXPECTED = ["United Kingdom", "United Arab Emirates", "Canada", "Australia", "Saudi Arabia", "Germany", "United States", "Qatar", "Türkiye", "Ireland", "Netherlands", "New Zealand", "Luxembourg", "Bahrain", "Kuwait", "Oman", "Malta", "Poland"];
  it("loads exactly 18 entries with unique codes and slugs", () => {
    expect(seed).toHaveLength(18);
    expect(new Set(seed.map((d) => d.code)).size).toBe(18);
    expect(new Set(seed.map((d) => d.slug)).size).toBe(18);
  });
  it("contains every dataset country and nothing extra", () => {
    expect(seed.map((d) => d.name).sort()).toEqual([...EXPECTED].sort());
    expect(seed.map((d) => d.code).sort()).toEqual(dataset.destinations.map((d) => d.country_code).sort());
  });
  it("copies official URLs and notes verbatim from the dataset", () => {
    for (const src of dataset.destinations) {
      const d = seed.find((x) => x.code === src.country_code)!;
      expect(d.route.applicationUrl).toBe(src.application_url);
      expect(d.route.requirementsUrl).toBe(src.requirements_url);
      expect(d.route.applicantRoute).toBe(src.kenyan_applicant_route);
      expect(d.route.eligibilityNote).toBe(src.eligibility_note);
      expect(d.route.sourceUrls).toEqual(src.source_urls);
    }
  });
  it("the generated seed SQL is up to date and has 18 idempotent blocks", () => {
    const sql = seedSql(dataset);
    expect(read("migrations/0078_visit_visa_seed.sql")).toBe(sql);
    expect((sql.match(/IF EXISTS \(SELECT 1 FROM visit_visa_destinations WHERE country_code = /g) || [])).toHaveLength(18);
  });
  it("the dataset is not hard-coded in components", () => {
    for (const f of ["client/src/pages/visit-visas.tsx", "client/src/pages/visit-visa-detail.tsx"]) {
      const s = read(f);
      expect(s).toContain('queryKey: ["/api/visit-visas"');
      expect(s).not.toMatch(/gov\.uk|vfsglobal|tlscontact\.com/);
    }
  });
});

describe("3-4. Schengen", () => {
  it("Germany, Netherlands, Luxembourg, Malta, Poland are Schengen; UK and Ireland are not", () => {
    for (const c of ["DEU", "NLD", "LUX", "MLT", "POL"]) expect(byCode(c).isSchengen).toBe(true);
    for (const c of ["GBR", "IRL"]) expect(byCode(c).isSchengen).toBe(false);
    expect(seed.filter((d) => d.isSchengen).map((d) => d.code).sort()).toEqual([...SCHENGEN_CODES].sort());
  });
  it("main-destination / equal-duration rule is on Schengen detail pages; non-Schengen note on UK/IE", () => {
    expect(SCHENGEN_EXPLAINER.mainDestinationRule).toMatch(/longest time/);
    expect(SCHENGEN_EXPLAINER.mainDestinationRule).toMatch(/equal.*first Schengen country you enter/);
    const page = read("client/src/pages/visit-visa-detail.tsx");
    expect(page).toContain("{dest.isSchengen && <SchengenExplainer");
    expect(page).toContain("NON_SCHENGEN_EUROPE.has(dest.code) && <NonSchengenNote />");
    const ui = read("client/src/components/visit-visa/visit-visa-ui.tsx");
    expect(ui).toContain("SCHENGEN_EXPLAINER.mainDestinationRule");
  });
  it("each Schengen country keeps its own Kenya submission channel", () => {
    expect(JSON.stringify(byCode("DEU").routes[0].actions)).toMatch(/videx\.diplo\.de/);
    expect(JSON.stringify(byCode("DEU").routes[0].actions)).toMatch(/tlscontact/);
    expect(JSON.stringify(byCode("NLD").routes[0].actions)).toMatch(/vfsglobal\.com\/ken\/en\/nld/);
    expect(JSON.stringify(byCode("LUX").routes[0].actions)).toMatch(/visas-be\.tlscontact/);
    expect(JSON.stringify(byCode("MLT").routes[0].actions)).toMatch(/vfsglobal\.com\/ken\/en\/aut/);
    expect(JSON.stringify(byCode("POL").routes[0].actions)).toMatch(/e-konsulat/);
  });
});

describe("5-10. destination-specific rules for the default Kenyan profile", () => {
  it("5. Türkiye: no eVisa action — embassy / pre-application route", () => {
    const d = decideRoute(byCode("TUR"), DEFAULT_PROFILE, "tourism");
    expect(d.outcome).toBe("route");
    expect(d.actions.some((a) => a.url.includes("visa.gov.tr"))).toBe(false);
    expect(d.actions.some((a) => /evisa/i.test(a.label))).toBe(false);
    expect(d.actions[0].kind).toBe("embassy");
    expect(d.actions[0].url).toContain("nairobi-emb.mfa.gov.tr");
  });
  it("6. Saudi: standard eVisa never shown as available", () => {
    const d = decideRoute(byCode("SAU"), DEFAULT_PROFILE, "tourism");
    expect(d.actions.some((a) => a.url.includes("visa.visitsaudi.com"))).toBe(false);
    expect(d.actions.some((a) => a.kind === "apply_online")).toBe(false);
    expect(d.actions[0].kind).toBe("embassy");
    expect(byCode("SAU").routes[0].steps[0]).toMatch(/not available to ordinary Kenyan passports/);
  });
  it("7. UAE sponsor, Kuwait sponsor/MOI, Oman live ROP wizard", () => {
    expect(channelOf(byCode("ARE").routes[0].routeType)).toBe("sponsor");
    expect(decideRoute(byCode("ARE"), DEFAULT_PROFILE, "tourism").actions[0].kind).toBe("sponsor");
    expect(allText(byCode("ARE"))).toMatch(/embassy does not issue tourist visas/);
    expect(channelOf(byCode("KWT").routes[0].routeType)).toBe("sponsor");
    const kw = decideRoute(byCode("KWT"), DEFAULT_PROFILE, "tourism");
    expect(kw.actions.map((a) => a.kind)).toEqual(["sponsor", "requirements"]);
    expect(kw.actions[1].url).toContain("kuwaitvisa.moi.gov.kw");
    expect(channelOf(byCode("OMN").routes[0].routeType)).toBe("eligibility_check");
    const om = decideRoute(byCode("OMN"), DEFAULT_PROFILE, "tourism");
    expect(om.actions[0]).toMatchObject({ kind: "check_eligibility", url: "https://evisa.rop.gov.om/visa-eligibility" });
  });
  it("8. Bahrain: eligibility check, payment does not guarantee approval", () => {
    const d = decideRoute(byCode("BHR"), DEFAULT_PROFILE, "tourism");
    expect(d.actions[0].kind).toBe("check_eligibility");
    expect(byCode("BHR").routes[0].steps.join(" ")).toMatch(/does not guarantee approval/);
    expect(byCode("BHR").routes[0].eligibilityNote).toMatch(/payment does not guarantee approval/);
  });
  it("9. USA: DS-160 is not the whole process; interview scheduling is its own step", () => {
    const steps = byCode("USA").routes[0].steps;
    expect(steps[0]).toMatch(/DS-160 is only one step/);
    expect(steps.some((s) => /Schedule your interview yourself/.test(s))).toBe(true);
    expect(steps.findIndex((s) => /interview/i.test(s))).toBeGreaterThan(0);
  });
  it("10. Canada: biometrics only after IRCC instruction; VFS does not approve", () => {
    const r = byCode("CAN").routes[0];
    expect(r.checklist!.find((c) => /Biometrics/.test(c.item))!.requirement).toBe("conditional");
    expect(r.steps.join(" ")).toMatch(/does not approve visas/);
    expect(r.actions.find((a) => a.kind === "visa_centre")!.label).toMatch(/only after an IRCC instruction letter/);
  });
  it("no action anywhere is labelled 'Apply now'", () => {
    for (const d of dests) for (const a of d.routes[0].actions) expect(a.label).not.toMatch(/^apply now$/i);
    expect(read("client/src/pages/visit-visa-detail.tsx")).not.toMatch(/>\s*Apply now\s*</i);
    expect(read("client/src/pages/visit-visas.tsx")).not.toMatch(/>\s*Apply now\s*</i);
  });
  it("other profiles never get an apply action, only official requirements", () => {
    const d = decideRoute(byCode("GBR"), { nationality: "UGA", passportType: "ordinary", residence: "UGA" }, "tourism");
    expect(d.outcome).toBe("profile_not_covered");
    expect(d.actions.map((a) => a.kind)).toEqual(["requirements"]);
    const dip = decideRoute(byCode("TUR"), { ...DEFAULT_PROFILE, passportType: "diplomatic" }, "tourism");
    expect(dip.outcome).toBe("profile_not_covered");
  });
  it("a purpose the category doesn't cover never gets an apply action", () => {
    const d = decideRoute(byCode("QAT"), DEFAULT_PROFILE, "business");
    expect(d.outcome).toBe("purpose_not_covered");
    expect(d.actions.every((a) => a.kind === "requirements")).toBe(true);
    expect(d.message).toMatch(/never gives permission to work/);
  });
});

describe("11. regulated paid assistance cannot be checked out until approved", () => {
  it("UK / Canada / Australia / USA kit is blocked; other destinations follow their rule", () => {
    for (const t of ["UK", "United Kingdom", "Canada", "australia", "USA", "United States of America"]) expect(kitDecision(t, rules).allowed).toBe(false);
    expect(kitDecision("Türkiye", rules).allowed).toBe(true);
    expect(kitDecision("Dubai", rules).allowed).toBe(true);
    expect(kitDecision("France", rules)).toMatchObject({ allowed: true, code: null }); // not one of the 18 — unchanged
  });
  it("fails closed for regulated destinations when rules can't be loaded", () => {
    expect(kitDecision("UK", null).allowed).toBe(false);
    expect(kitDecision("Malta", null).allowed).toBe(true);
  });
  it("a price or mode alone never unlocks checkout", () => {
    expect(canCheckout(null).allowed).toBe(false);
    expect(canCheckout({ destinationCode: "GBR", serviceType: "visit_visa_kit", mode: "regulated_partner_required", authorisedProvider: "X", approvedBy: "a", approvedAt: "2026-01-01" }).allowed).toBe(false);
    expect(canCheckout({ destinationCode: "GBR", serviceType: "visit_visa_kit", mode: "paid_support_approved", authorisedProvider: null, approvedBy: "a", approvedAt: "2026-01-01" }).allowed).toBe(false);
    expect(canCheckout({ destinationCode: "GBR", serviceType: "visit_visa_kit", mode: "paid_support_approved", authorisedProvider: "IAA-registered adviser Ltd", approvedBy: "a", approvedAt: "2026-01-01" }).allowed).toBe(true);
    expect(canCheckout({ destinationCode: "DEU", serviceType: "visit_visa_kit", mode: "paid_support_approved", authorisedProvider: null, approvedBy: null, approvedAt: null }).allowed).toBe(false);
    expect(canCheckout({ destinationCode: "DEU", serviceType: "application_preparation", mode: "directory_only", authorisedProvider: null, approvedBy: null, approvedAt: null }).allowed).toBe(false);
  });
  it("every destination defaults application preparation / representation to non-sale modes", () => {
    for (const d of seed) for (const s of d.serviceRules.filter((x) => ["application_preparation", "representation"].includes(x.serviceType))) {
      expect(["directory_only", "regulated_partner_required"]).toContain(s.mode);
    }
  });
  it("the kit gate runs before the order exists and again before payment", () => {
    const src = read("server/service-order-routes.ts");
    const gate = src.indexOf('if (slug === "visit_visa_kit" || slug === "visit_visa_done_for_you" || slug === "visit_visa_assessment" || slug === "visit_visa_document_review") {');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(src.indexOf("const { id: orderId, downloadToken } = await createOrder({"));
    expect(src).toContain('["visit_visa_kit", "visit_visa_done_for_you", "visit_visa_assessment", "visit_visa_document_review"].includes(order.service_slug)');
    expect(src).not.toMatch(/Your applications get approved|realistic approval odds/);
  });
  it("done-for-you: sold only for the 14 non-regulated destinations, never for unknown countries", () => {
    for (const t of ["UK", "Canada", "Australia", "USA"]) expect(paidServiceDecision("done_for_you", t, rules).allowed).toBe(false);
    for (const t of ["Germany", "Dubai", "Türkiye", "Malta", "Poland", "Qatar"]) expect(paidServiceDecision("done_for_you", t, rules).allowed).toBe(true);
    expect(paidServiceDecision("done_for_you", "France", rules).allowed).toBe(false);
    expect(paidServiceDecision("done_for_you", "UK", null).allowed).toBe(false);
    expect(seed.filter((d) => d.serviceRules.find((r) => r.serviceType === "done_for_you")!.mode === "paid_support_approved")).toHaveLength(14);
  });
  it("approved prices: document pack KES 499, done-for-you KES 3,500; names say which countries are excluded", () => {
    expect(PAID_VISIT_VISA_SERVICES.visit_visa_kit.price).toBe(499);
    expect(PAID_VISIT_VISA_SERVICES.visit_visa_done_for_you.price).toBe(3500);
    for (const v of Object.values(PAID_VISIT_VISA_SERVICES)) {
      expect(v.name).toMatch(/not UK\/Canada\/Australia\/USA/);
      expect(v.description).toMatch(/Government fees are separate/);
    }
    expect(PAID_VISIT_VISA_SERVICES.visit_visa_done_for_you.description).toContain("no refund if the embassy refuses");
    const srv = read("server/routes/visit-visas.ts");
    expect(srv).toContain("WHERE NOT EXISTS (SELECT 1 FROM services WHERE slug = $5::varchar OR code = $6::text)"); // never overwrites an admin price; explicit casts (prod: "inconsistent types deduced")
  });
  it("done-for-you is human-delivered and the order page knows both services", () => {
    const so = read("server/service-order-routes.ts");
    const cfg = so.slice(so.indexOf("visit_visa_done_for_you: {"), so.indexOf("visit_visa_done_for_you: {") + 300);
    expect(cfg).toContain("manualOnly: true");
    expect(cfg).toContain("needsCountry: true");
    expect(so).toContain("manual: !!(SERVICE_CONFIGS as any)[order.service_slug]?.manualOnly");
    const flow = read("client/src/pages/service-order-flow.tsx");
    expect(flow).toContain("visit_visa_kit: {");
    expect(flow).toContain("visit_visa_done_for_you: {");
    expect(flow).toContain("!REGULATED_CODES.has(d.code)");
    expect(flow).toContain("data-testid={`checkbox-visit-visa-${k}`}");
    expect(flow).toContain('setStage("manual")');
  });
  it("normalises common country spellings", () => {
    expect(normalizeCountry("U.K.")).toBe("GBR");
    expect(normalizeCountry("Visit USA")).toBe("USA");
    expect(normalizeCountry("Turkey")).toBe("TUR");
    expect(normalizeCountry("Holland")).toBe("NLD");
    expect(normalizeCountry("Kenya")).toBeNull();
  });
});

describe("12. authorisation", () => {
  const src = read("server/routes/visit-visas.ts");
  it("every admin endpoint is behind isAuthenticated + isAdmin", () => {
    const admin = [...src.matchAll(/app\.(get|post|patch|put|delete)\("\/api\/admin\/visit-visas[^"]*"/g)];
    expect(admin.length).toBeGreaterThanOrEqual(14);
    for (const m of admin) expect(src.slice(m.index!, m.index! + 160)).toMatch(/isAuthenticated, isAdmin, async/);
  });
  it("the only public write is the help request; public reads are published-only", () => {
    const publicWrites = [...src.matchAll(/app\.(post|patch|put|delete)\("(\/api\/visit-visas[^"]*)"/g)].map((m) => m[2]);
    expect(publicWrites).toEqual(["/api/visit-visas/requests"]);
    expect(src).toContain(`WHERE status = 'published'`);
    expect(src).toMatch(/visit_visa_destinations \$\{admin \? "" : "WHERE active"\}/);
  });
  it("tables are RLS-on with no policies; migration is reversible", () => {
    const m = read("migrations/0077_visit_visa_module.sql");
    expect((m.match(/ENABLE ROW LEVEL SECURITY/g) || []).length).toBe(9);
    expect(m).not.toMatch(/CREATE POLICY/);
    expect(m).not.toMatch(/passport_scan|bank_statement/i);
    const down = read("migrations/0077_visit_visa_module.down.sql");
    expect((down.match(/DROP TABLE IF EXISTS visit_visa_/g) || []).length).toBe(9);
  });
  it("admin writes are audited with a reason", () => {
    expect(src).toContain("INSERT INTO visit_visa_audit_log");
    expect((src.match(/reason: reasonField/g) || []).length).toBeGreaterThanOrEqual(8);
  });
  it("help requests need consent + valid contact, and never take documents", () => {
    const ok = { destinationSlug: "germany", purpose: "tourism", supportType: "checklist", contactName: "Amina", contactPhone: "+254712345678", preferredChannel: "whatsapp", consent: true };
    expect(validateAssistanceRequest(ok).ok).toBe(true);
    expect(validateAssistanceRequest({ ...ok, consent: false }).ok).toBe(false);
    expect(validateAssistanceRequest({ ...ok, contactPhone: "123" }).ok).toBe(false);
    expect(validateAssistanceRequest({ ...ok, purpose: "work" }).ok).toBe(false);
    const v = validateAssistanceRequest({ ...ok, passportScan: "data:..." });
    expect(v.ok && JSON.stringify(v.value)).not.toMatch(/passportScan/);
    expect(src).toMatch(/help request \$\{reference\} for \$\{input\.destinationSlug\}`\); \/\/ no personal data/);
  });
});

describe("13. link checks warn, never auto-publish", () => {
  it("classifies broken, off-site redirects and errors as warnings", () => {
    expect(classifyLinkCheck("https://www.gov.uk/x", 404, null).result).toBe("broken");
    expect(classifyLinkCheck("https://www.gov.uk/x", 200, "https://scam-visas.example.com/").result).toBe("redirect_off_site");
    expect(classifyLinkCheck("https://www.gov.uk/x", 200, "https://www.gov.uk/y").warning).toBeNull();
    expect(classifyLinkCheck("https://visa.vfsglobal.com/ken/en/can/", 200, "https://www.vfsglobal.com/x").result).toBe("redirect_same_site");
    expect(classifyLinkCheck("https://x.gov.uk/", null, null).warning).toBeTruthy();
    expect(classifyLinkCheck("https://x.gov.uk/", 403, null).warning).toBeNull();
  });
  it("the checker only inserts results — it never updates routes", () => {
    const src = read("server/routes/visit-visas.ts");
    const fn = src.slice(src.indexOf("export async function runVisitVisaLinkCheck"), src.indexOf("// ─── Routes"));
    expect(fn).toContain("INSERT INTO visit_visa_link_checks");
    expect(fn).not.toMatch(/UPDATE visit_visa_routes|status\s*=\s*'published'/);
  });
  it("overdue + 'Last checked' only for verified/published routes", () => {
    expect(isOverdue("2026-10-01T00:00:00Z", 30, new Date("2026-12-17"))).toBe(true);
    expect(isOverdue("2026-12-10T00:00:00Z", 30, new Date("2026-12-17"))).toBe(false);
    expect(isOverdue(null, 30)).toBe(true);
    expect(lastCheckedLabel({ status: "draft", lastVerifiedAt: "2026-12-17T00:00:00Z" })).toBe("Not yet verified");
    expect(lastCheckedLabel({ status: "published", lastVerifiedAt: "2026-12-17T00:00:00+03:00" })).toMatch(/Last checked 17 Dec 2026/);
  });
  it("public cards never use a misleading 'Active' label", () => {
    expect(read("client/src/pages/visit-visas.tsx")).not.toMatch(/>\s*Active\s*</);
  });
});

describe("14. existing Jobs / Job Destinations untouched", () => {
  it("dashboard still renders Job Destinations; visit visas is a separate link", () => {
    const dash = read("client/src/pages/dashboard.tsx");
    expect(dash).toContain("<DashboardJobDestinations />");
    expect(dash).toContain('href="/visit-visas"');
    const app = read("client/src/App.tsx");
    expect(app).toContain('<Route path="/visit-visas/request" component={LazyVisitVisaRequest} />');
    expect(app.indexOf('path="/visit-visas/request"')).toBeLessThan(app.indexOf('path="/visit-visas/:slug"'));
  });
});

describe("15. mobile + keyboard accessibility smoke", () => {
  const ui = read("client/src/components/visit-visa/visit-visa-ui.tsx");
  const detail = read("client/src/pages/visit-visa-detail.tsx");
  const list = read("client/src/pages/visit-visas.tsx");
  const form = read("client/src/pages/visit-visa-request.tsx");
  it("external official links open safely in a new tab", () => {
    for (const f of [ui, detail, list, form, read("client/src/pages/admin/visit-visas.tsx")]) {
      const blanks = [...f.matchAll(/target="_blank"/g)];
      for (const m of blanks) expect(f.slice(m.index!, m.index! + 80)).toMatch(/target="_blank"\s+rel="noopener noreferrer"/);
    }
    expect(ui).toContain('rel="noopener noreferrer"');
    expect(ui).toContain("opens the official site in a new tab");
  });
  it("controls are labelled, focusable and thumb-sized", () => {
    for (const id of ["vv-nat", "vv-pt", "vv-res"]) { expect(ui).toContain(`htmlFor="${id}"`); expect(ui).toContain(`id="${id}"`); }
    expect(detail).toContain('htmlFor="vv-purpose"');
    expect(list).toContain('aria-label="Filter by region"');
    expect(list).toContain('aria-label="Search destinations"');
    for (const s of [ui, list, detail, form]) expect(s).toMatch(/focus-visible:ring-2/);
    expect(ui).toContain("min-h-11");
    expect(form).toContain('role="alert"');
    expect(list).toMatch(/grid gap-3 sm:grid-cols-2 lg:grid-cols-3/);
  });
  it("the disclosure is shown on every public page", () => {
    for (const s of [list, detail, form]) expect(s).toContain("<Disclosure");
    expect(ui).toContain("{DISCLOSURE}");
  });
});
