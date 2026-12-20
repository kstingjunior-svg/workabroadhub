// 2026-12-18 Visit Visa Assistance platform — Phase 6 tests (facts, checker, paid cases, uploads, admin).
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";

vi.mock("../../server/db", () => ({ pool: { query: vi.fn(), connect: vi.fn() }, db: {} }));

import {
  effectiveCaseStatus, evaluateEligibility, factBadge, FACTS, formatFee, OFFICIAL_CHECKLISTS, questionsFor, safeDocLabel, sniffFileType,
  ASSISTANCE_SLUGS, FILE_RETENTION_DAYS_AFTER_CLOSE, type FeeLine,
} from "../../shared/visit-visa-facts";
import { buildVisitVisaSeed, DEFAULT_PROFILE, PAID_VISIT_VISA_SERVICES, paidServiceDecision, type VisitVisaDataset, type VVDestination, type VVServiceRule } from "../../shared/visit-visas";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const ds: VisitVisaDataset = JSON.parse(read("shared/data/visit-visa-directory.json"));
const seed = buildVisitVisaSeed(ds);
const dest = (code: string): VVDestination => {
  const d = seed.find((x) => x.code === code)!;
  return {
    id: code, code, name: d.name, slug: d.slug, region: d.region, flag: d.flag, isSchengen: d.isSchengen, active: true, displayOrder: 1,
    category: { id: "c", ...d.category, staySummary: null },
    routes: [{ id: "r", categoryId: "c", nationality: "KEN", passportType: "ordinary", residence: "KEN", routeType: d.route.routeType, applicationUrl: d.route.applicationUrl,
      requirementsUrl: d.route.requirementsUrl, appointmentUrl: d.route.appointmentUrl, extraLinks: d.route.extraLinks, applicantRoute: d.route.applicantRoute,
      eligibilityNote: d.route.eligibilityNote, extraCaveat: d.route.extraCaveat, steps: d.route.steps, actions: d.route.actions, status: "published",
      lastVerifiedAt: d.route.lastVerifiedAt, verifiedBy: null, sourceUrls: d.route.sourceUrls }],
  };
};

/** Official government / embassy / appointed visa-centre hosts only — no blogs or agents. */
const OFFICIAL = [/\.gov\.uk$/, /^gov\.uk$/, /canada\.ca$/, /vfsglobal\.com$/, /homeaffairs\.gov\.au$/, /immi\.gov\.au$/, /u\.ae$/, /visitsaudi\.com$/, /saudiembassy\.sa$/,
  /diplo\.de$/, /tlscontact\.com$/, /state\.gov$/, /hayya\.qa$/, /mfa\.gov\.tr$/, /irishimmigration\.ie$/, /ireland\.ie$/, /netherlandsworldwide\.nl$/,
  /mfaservices\.nl$/, /immigration\.govt\.nz$/, /gouvernement\.lu$/, /ec\.europa\.eu$/, /evisa\.gov\.bh$/, /e\.gov\.kw$/, /moi\.gov\.kw$/, /rop\.gov\.om$/, /gov\.pl$/,
  /visitqatar\.com$/ /* Qatar Tourism — the state tourism authority (2026-12-18 Qatar fee) */];
const isOfficial = (u: string) => { const h = new URL(u).hostname.replace(/^www\./, ""); return u.startsWith("https://") && OFFICIAL.some((r) => r.test(h)); };

describe("Phase 1 — official facts for all 18 destinations", () => {
  it("every destination has facts: Kenyan requirement, fees, biometrics, visa centre, appointment", () => {
    expect(Object.keys(FACTS).sort()).toEqual(seed.map((d) => d.code).sort());
    for (const [code, f] of Object.entries(FACTS)) {
      expect(f.kenyaRequirement, code).toBeTruthy();
      expect(f.fees?.length, code).toBeGreaterThan(0);
      expect(f.biometrics, code).toBeTruthy();
      expect(f.visaCentre, code).toBeTruthy();
      expect(f.appointment, code).toBeTruthy();
    }
  });
  it("verified facts have an official source + date; awaiting ones never show a number", () => {
    for (const [code, f] of Object.entries(FACTS)) {
      const all = [...(f.fees ?? []), f.kenyaRequirement, f.biometrics, f.visaCentre, f.appointment, f.maxStay].filter(Boolean) as any[];
      for (const x of all) {
        if (x.status === "verified") {
          expect(x.sourceUrl, `${code}: ${x.text || x.label}`).toBeTruthy();
          expect(isOfficial(x.sourceUrl), `${code} source not official: ${x.sourceUrl}`).toBe(true);
          expect(x.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        } else {
          expect(x.amount ?? null).toBeNull();
          if (x.sourceUrl) expect(isOfficial(x.sourceUrl), `${code} source not official: ${x.sourceUrl}`).toBe(true);
        }
      }
    }
  });
  it("fees researched from official pages (18 Dec 2026)", () => {
    const fee = (c: string, i = 0) => FACTS[c].fees![i];
    expect([fee("GBR").amount, fee("GBR").currency]).toEqual([135, "GBP"]);
    expect([fee("CAN").amount, fee("CAN", 1).amount, fee("CAN").currency]).toEqual([100, 85, "CAD"]);
    expect([fee("USA").amount, fee("USA").currency]).toEqual([185, "USD"]);
    for (const c of ["DEU", "NLD", "POL", "LUX", "MLT"]) expect([fee(c).amount, fee(c).currency]).toEqual([90, "EUR"]);
    expect(fee("DEU", 1)).toMatchObject({ amount: 28.5, payTo: "visa_centre" });
    expect([fee("NZL").amount, fee("NZL").currency]).toEqual([441, "NZD"]);
    expect([fee("IRL").amount, fee("IRL", 1).amount]).toEqual([60, 100]);
    expect(fee("QAT")).toMatchObject({ amount: 100, currency: "QAR", label: "Hayya Tourist Visa (A1)" }); // 2026-12-18, tourist visa (A1) only
    for (const c of ["AUS", "ARE", "SAU", "TUR", "BHR", "KWT", "OMN"]) expect(fee(c).status, c).toBe("awaiting_verification");
  });
  it("'Verified' is shown only after a named staff review; imported facts say 'source checked — awaiting staff review'", () => {
    const imported = FACTS.GBR.fees![0];
    expect(imported.reviewedBy ?? null).toBeNull();
    expect(factBadge(imported)).toMatchObject({ kind: "source_checked" });
    expect(factBadge(imported).text).toMatch(/^Official source checked 18 Dec 2026 — awaiting staff review$/);
    expect(factBadge({ ...imported, reviewedBy: "Jane (admin)", reviewedAt: "2026-12-19" }).text).toMatch(/^Verified by WorkAbroad Hub staff 19 Dec 2026$/);
    expect(factBadge({ ...imported, status: "awaiting_verification" }).kind).toBe("awaiting");
    for (const f of Object.values(FACTS)) for (const x of [...(f.fees ?? []), f.kenyaRequirement, f.biometrics, f.visaCentre, f.appointment, f.maxStay]) if (x) expect(x.reviewedBy ?? null).toBeNull();
    const ui = read("client/src/components/visit-visa/official-facts.tsx");
    expect(ui).toContain("factBadge(f)");
    expect(ui).not.toMatch(/> Verified \{fmtDate/);
  });
  it("formats fees and never shows an unverified amount", () => {
    const l = FACTS.GBR.fees![0];
    expect(formatFee(l)).toBe("£135");
    expect(formatFee({ ...l, status: "awaiting_verification" } as FeeLine)).toBe("Awaiting verification");
    expect(formatFee(FACTS.DEU.fees![1])).toBe("€28.50");
  });
  it("official checklists only cite official pages", () => {
    for (const [code, items] of Object.entries(OFFICIAL_CHECKLISTS)) for (const i of items) expect(isOfficial(i.sourceUrl), `${code}: ${i.sourceUrl}`).toBe(true);
  });
  it("detail page shows the facts block and a link to the checker; fees separate from our prices", () => {
    const page = read("client/src/pages/visit-visa-detail.tsx");
    expect(page).toContain("<OfficialFacts");
    expect(page).toContain("/visit-visas/check?country=");
    const facts = read("client/src/components/visit-visa/official-facts.tsx");
    expect(facts).toContain("never to WorkAbroad Hub");
    expect(facts).toContain("Awaiting verification");
  });
  it("the facts seed never overwrites admin edits and adds checklist items once", () => {
    const src = read("server/routes/visit-visas.ts");
    expect(src).toContain(`WHERE id = $1 AND facts = '{}'::jsonb`);
    expect(src).toContain("ON CONFLICT (seed_key) WHERE seed_key IS NOT NULL DO NOTHING");
    expect(src).toContain("A verified fee needs an amount, currency, official source URL and verified date.");
  });
});

describe("Phase 2 — eligibility checker", () => {
  const run = (code: string, o: Partial<Parameters<typeof evaluateEligibility>[1]> = {}) =>
    evaluateEligibility(dest(code), { profile: DEFAULT_PROFILE, destinationCode: code, purpose: "tourism", durationDays: 14, answers: {}, ...o });
  it("default Kenyan profile, Schengen main destination → route applies (not a visa decision)", () => {
    const r = run("DEU", { answers: { schengenMain: "yes" } });
    expect(r.routeApplies).toBe(true);
    expect(r.summary).toMatch(/not a visa decision/);
  });
  it("Schengen: over 90 days, or not the main destination → stop", () => {
    expect(run("NLD", { durationDays: 120 }).routeApplies).toBe(false);
    expect(run("POL", { answers: { schengenMain: "no" } }).notes.some((n) => n.level === "stop")).toBe(true);
  });
  it("when the route doesn't fit, only 'Read official requirements' is offered — never apply/book buttons", () => {
    for (const r of [run("DEU", { durationDays: 120, answers: { schengenMain: "yes" } }), run("POL", { answers: { schengenMain: "no" } }), run("GBR", { durationDays: 400 })]) {
      expect(r.routeApplies).toBe(false);
      expect(r.decision.actions.every((a) => a.kind === "requirements")).toBe(true);
    }
    expect(run("DEU", { answers: { schengenMain: "yes" } }).decision.actions.some((a) => a.kind === "apply_online")).toBe(true);
  });
  it("UK: more than 6 months → stop; NZ: more than 9 months → stop", () => {
    expect(run("GBR", { durationDays: 200 }).routeApplies).toBe(false);
    expect(run("NZL", { durationDays: 300 }).routeApplies).toBe(false);
    expect(run("GBR", { durationDays: 30 }).routeApplies).toBe(true);
  });
  it("nationality-based: other nationalities or passport types never get an apply action", () => {
    const r = run("GBR", { profile: { nationality: "UGA", passportType: "ordinary", residence: "UGA" } });
    expect(r.routeApplies).toBe(false);
    expect(r.decision.actions.every((a) => a.kind === "requirements")).toBe(true);
    expect(run("TUR", { profile: { ...DEFAULT_PROFILE, passportType: "diplomatic" } }).routeApplies).toBe(false);
  });
  it("purpose not covered → no route", () => {
    expect(run("QAT", { purpose: "business" }).routeApplies).toBe(false);
  });
  it("asks only relevant extra questions", () => {
    expect(questionsFor("DEU", DEFAULT_PROFILE).map((q) => q.key)).toContain("schengenMain");
    expect(questionsFor("ARE", DEFAULT_PROFILE).map((q) => q.key)).toContain("sponsor");
    expect(questionsFor("OMN", DEFAULT_PROFILE).map((q) => q.key)).toContain("gccResident");
    expect(questionsFor("GBR", DEFAULT_PROFILE).map((q) => q.key)).toEqual(["refusedBefore"]);
  });
  it("never promises approval", () => {
    for (const d of seed) {
      const r = run(d.code, { answers: { schengenMain: "yes", sponsor: "yes" } });
      const text = JSON.stringify(r);
      expect(text).not.toMatch(/will be approved|guaranteed approval|you qualify for the visa|approval odds/i);
      expect(r.notes.some((n) => /No one can guarantee a visa/.test(n.text))).toBe(true);
    }
  });
});

describe("Phase 3 — paid assistance services and payments", () => {
  const rules: VVServiceRule[] = seed.flatMap((d) => d.serviceRules.map((s) => ({ destinationCode: d.code, serviceType: s.serviceType, mode: s.mode, authorisedProvider: null, approvedBy: s.approvedBy, approvedAt: s.approvedAt })));
  it("approved prices: assessment KES 499, document review KES 999", () => {
    expect(PAID_VISIT_VISA_SERVICES.visit_visa_assessment.price).toBe(499);
    expect(PAID_VISIT_VISA_SERVICES.visit_visa_document_review.price).toBe(999);
  });
  it("new services blocked for UK/Canada/Australia/USA, allowed for the other 14", () => {
    for (const t of ["document_assessment", "document_review"] as const) {
      for (const c of ["UK", "Canada", "Australia", "USA"]) expect(paidServiceDecision(t, c, rules).allowed).toBe(false);
      for (const c of ["Germany", "Malta", "Türkiye"]) expect(paidServiceDecision(t, c, rules).allowed).toBe(true);
      expect(paidServiceDecision(t, "UK", null).allowed).toBe(false);
    }
  });
  it("order flow: sign-in required, gate for all four services, case opened per order", () => {
    const so = read("server/service-order-routes.ts");
    expect(so).toContain('code: "LOGIN_REQUIRED"');
    expect(so).toContain('slug === "visit_visa_assessment" || slug === "visit_visa_document_review"');
    expect(so).toContain("orderId: String(orderId), userId: sessionUserId, slug: slug as any, targetCountry, intake,");
    for (const s of ["visit_visa_assessment", "visit_visa_document_review"]) {
      const cfg = so.slice(so.indexOf(`${s}: {`), so.indexOf(`${s}: {`) + 260);
      expect(cfg).toContain("manualOnly: true");
    }
  });
  it("payment state comes only from the verified order record — never set by the case module", () => {
    expect(effectiveCaseStatus("awaiting_payment", "pending_payment")).toBe("awaiting_payment");
    expect(effectiveCaseStatus("awaiting_payment", "paid")).toBe("paid");
    expect(effectiveCaseStatus("awaiting_payment", "processing")).toBe("paid");
    expect(effectiveCaseStatus("in_review", "paid")).toBe("in_review");
    const src = read("server/routes/visit-visa-cases.ts");
    expect(src).not.toMatch(/UPDATE\s+service_orders/i);
    expect(src).not.toMatch(/INSERT\s+INTO\s+payments/i);
    expect(src).toMatch(/Payment status comes only from|payment state comes from service_orders\.status/i);
  });
  it("existing M-Pesa / PayPal pay paths are reused and gated", () => {
    const so = read("server/service-order-routes.ts");
    expect(so).toContain('["visit_visa_kit", "visit_visa_done_for_you", "visit_visa_assessment", "visit_visa_document_review"].includes(order.service_slug)');
  });
});

describe("Phase 4 — customer dashboard and document security", () => {
  const src = read("server/routes/visit-visa-cases.ts");
  it("file type is checked from the bytes, not the declared type", () => {
    const pdf = new TextEncoder().encode("%PDF-1.7\n........");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
    expect([sniffFileType(pdf), sniffFileType(png), sniffFileType(jpg), sniffFileType(webp)]).toEqual(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
    expect(sniffFileType(new TextEncoder().encode("MZ\x90\0this is an exe"))).toBeNull();
    expect(sniffFileType(new TextEncoder().encode("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffFileType(new TextEncoder().encode("GIF89a........"))).toBeNull();
  });
  it("labels are sanitised", () => {
    expect(safeDocLabel("<script>alert(1)</script> Bank stmt")).not.toMatch(/[<>]/);
    expect(safeDocLabel("")).toBe("Document");
  });
  it("private bucket, random paths, 60-second signed links, access logged", () => {
    expect(src).toContain('createBucket(CASE_BUCKET, { public: false');
    expect(src).toContain("is PUBLIC — uploads disabled until fixed");
    expect(src).toContain("crypto.randomBytes(16).toString(\"hex\")");
    expect(src).toContain("createSignedUrl(rows[0].storage_path, 60)");
    expect(src).toContain("document_link_${who}");
  });
  it("customers can only reach their own cases (404 otherwise) and cannot change status or payment", () => {
    expect(src).toContain("SELECT * FROM visit_visa_cases WHERE id = $1 AND user_id = $2");
    const customer = [...src.matchAll(/app\.(get|post|patch|delete)\("(\/api\/visit-visa-cases[^"]*)",\s*([^,]+),/g)];
    expect(customer.length).toBe(8); // + upload-consent, delete-all (2026-12-18)
    for (const m of customer) expect(m[3].trim()).toBe("isAuthenticated");
    expect(customer.some((m) => m[1] === "patch")).toBe(false);
  });
  it("uploads only after payment, size + count limits, deleted 90 days after closing", () => {
    expect(src).toContain("You can upload documents once your payment is confirmed.");
    expect(src).toContain("UPLOAD_MAX_PER_CASE");
    expect(src).toContain("limits: { fileSize: UPLOAD_MAX_BYTES, files: 1 }");
    expect(FILE_RETENTION_DAYS_AFTER_CLOSE).toBe(90);
    expect(src).toContain("closed_at < now() - make_interval(days => $1)");
  });
  it("dashboard shows services, progress, uploads, messages, downloads, payment history; sign-in required", () => {
    const page = read("client/src/pages/visit-visa-cases.tsx");
    for (const t of ['data-testid="vv-case-progress"', 'data-testid="vv-upload-btn"', 'data-testid="vv-messages"', 'data-testid="vv-reviewed-docs"', 'data-testid="vv-payment-history"', "SignInGate"]) {
      expect(page).toContain(t);
    }
    expect(ASSISTANCE_SLUGS.length).toBe(4);
  });
  it("migration: RLS on, no policies, reversible", () => {
    const m = read("migrations/0079_visit_visa_assistance.sql");
    expect((m.match(/ENABLE ROW LEVEL SECURITY/g) || []).length).toBe(3);
    expect(m).not.toMatch(/CREATE POLICY/);
    expect(read("migrations/0079_visit_visa_assistance.down.sql")).toContain("DROP TABLE IF EXISTS visit_visa_cases");
  });
});

describe("Phase 5 — admin", () => {
  const src = read("server/routes/visit-visa-cases.ts");
  it("every admin case endpoint is behind isAuthenticated + isAdmin", () => {
    const admin = [...src.matchAll(/app\.(get|post|patch|delete)\("\/api\/admin\/visit-visa-cases[^"]*"/g)];
    expect(admin.length).toBe(7);
    for (const m of admin) expect(src.slice(m.index!, m.index! + 140)).toMatch(/isAuthenticated, isAdmin, async/);
  });
  it("status / assignment changes need a reason and are audited", () => {
    expect(src).toContain('reason: z.string().trim().min(3, "Give a short reason.")');
    expect(src).toContain('auditCase(req, req.params.id, "update", before');
  });
  it("admin UI: cases + payments tab, facts editor, unverified flags", () => {
    const page = read("client/src/pages/admin/visit-visas.tsx");
    expect(page).toContain("<AdminCasesTab />");
    expect(page).toContain("<FactsEditor");
    expect(page).toContain("awaiting verification");
  });
});

describe("Regression — directory and job features untouched", () => {
  it("directory list unchanged apart from two entry links", () => {
    const list = read("client/src/pages/visit-visas.tsx");
    expect(list).toContain('data-testid={`vv-card-${d.slug}`}');
    expect(list).toContain('href="/visit-visas/check"');
    expect(read("client/src/pages/dashboard.tsx")).toContain("<DashboardJobDestinations />");
  });
  it("new routes are registered before /visit-visas/:slug", () => {
    const app = read("client/src/App.tsx");
    for (const r of ["/visit-visas/check", "/visit-visas/my-cases/:id", "/visit-visas/my-cases"]) {
      expect(app.indexOf(`path="${r}"`)).toBeGreaterThan(-1);
      expect(app.indexOf(`path="${r}"`)).toBeLessThan(app.indexOf('path="/visit-visas/:slug"'));
    }
  });
});
