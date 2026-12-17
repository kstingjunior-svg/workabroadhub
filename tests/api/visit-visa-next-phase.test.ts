// 2026-12-18 Visit Visa next phase (brief: country pages + paid assistance checkout) — tests.
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";

vi.mock("../../server/db", () => ({ pool: { query: vi.fn(), connect: vi.fn() }, db: {} }));

import {
  activeActionsOnly, effectiveLinkStatus, GLOSSARY, isActiveLinkStatus, providerOf, seedOfficialLinks, type OfficialLinkRec,
} from "../../shared/visit-visa-facts";
import { applyStaffReview } from "../../server/routes/visit-visas";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const ds = JSON.parse(read("shared/data/visit-visa-directory.json"));

describe("C1 — official links: separate records, provider, status, staff review", () => {
  const all = ds.destinations.map((d: any) => [d.country_code, seedOfficialLinks(d.country_code, d, "2026-12-18")] as const);
  it("every destination gets separate typed links, https only, awaiting staff review", () => {
    expect(all).toHaveLength(18);
    for (const [code, links] of all) {
      expect(links.length, code).toBeGreaterThan(0);
      expect(links.some((l) => l.type === "requirements"), code).toBe(true);
      for (const l of links) {
        expect(l.url.startsWith("https://"), `${code} ${l.url}`).toBe(true);
        expect(l.reviewedBy ?? null).toBeNull();
        expect(["pending_verification", "disabled"]).toContain(l.status);
        expect(l.checkedAt).toBe("2026-12-18");
      }
    }
  });
  it("eVisa links that don't apply to ordinary Kenyan passports are disabled, not active", () => {
    const tur = all.find(([c]) => c === "TUR")![1].find((l) => l.type === "application")!;
    const sau = all.find(([c]) => c === "SAU")![1].find((l) => l.type === "application")!;
    expect([tur.status, sau.status]).toEqual(["disabled", "disabled"]);
    expect(isActiveLinkStatus("disabled")).toBe(false);
  });
  it("government sites are distinguished from visa centres", () => {
    expect(providerOf("https://visa.vfsglobal.com/ken/en/nld/")).toBe("visa_centre");
    expect(providerOf("https://visas-de.tlscontact.com/")).toBe("visa_centre");
    expect(providerOf("https://www.gov.uk/standard-visitor")).toBe("government");
    const nld = all.find(([c]) => c === "NLD")![1];
    expect(nld.find((l) => l.type === "appointment")!.provider).toBe("visa_centre");
  });
  it("stale and broken links are never active; stale after the review threshold", () => {
    const l: OfficialLinkRec = { type: "application", label: "x", url: "https://a.gov/x", provider: "government", status: "pending_verification", checkedAt: "2026-10-01" };
    expect(effectiveLinkStatus(l, { now: new Date("2026-12-18"), thresholdDays: 30 })).toBe("stale");
    expect(effectiveLinkStatus({ ...l, checkedAt: "2026-12-10" }, { now: new Date("2026-12-18"), thresholdDays: 30 })).toBe("pending_verification");
    expect(effectiveLinkStatus({ ...l, checkedAt: "2026-12-10" }, { now: new Date("2026-12-18"), broken: true })).toBe("broken");
    const actions = [{ kind: "apply_online", url: "https://a.gov/x" }, { kind: "requirements", url: "https://a.gov/req" }];
    expect(activeActionsOnly(actions, [{ ...l, effective: "broken" as const }]).map((a) => a.url)).toEqual(["https://a.gov/req"]);
  });
  it("staff review: only the server records who reviewed; edits clear the review; names can't be forged", () => {
    const old = { fees: [{ label: "Fee", amount: 90, currency: "EUR", status: "verified", text: "", payTo: "government" }], links: [{ type: "requirements", url: "https://a.gov", label: "Req", provider: "government", status: "pending_verification" }] };
    const marked = applyStaffReview(old, { ...old, fees: [{ ...old.fees[0], markReviewed: true }], links: [{ ...old.links[0], markReviewed: true }] }, "jane@workabroadhub.tech", "2026-12-19");
    expect(marked.fees[0]).toMatchObject({ reviewedBy: "jane@workabroadhub.tech", reviewedAt: "2026-12-19" });
    expect(marked.fees[0].markReviewed).toBeUndefined();
    expect(marked.links[0]).toMatchObject({ status: "verified", reviewedBy: "jane@workabroadhub.tech", checkedAt: "2026-12-19" });
    const forged = applyStaffReview(old, { ...old, fees: [{ ...old.fees[0], reviewedBy: "Fake", reviewedAt: "2026-12-19" }] }, "x");
    expect(forged.fees[0].reviewedBy).toBeNull();
    const edited = applyStaffReview(marked, { ...marked, fees: [{ ...marked.fees[0], amount: 95 }] }, "x");
    expect(edited.fees[0].reviewedBy).toBeNull();
    const kept = applyStaffReview(marked, marked, "x");
    expect(kept.fees[0].reviewedBy).toBe("jane@workabroadhub.tech");
  });
  it("public API hides staff names and removes inactive links from action buttons", () => {
    const src = read("server/routes/visit-visas.ts");
    expect(src).toContain('reviewedBy: x.reviewedBy ? "staff" : null');
    expect(src).toContain("actions: activeActionsOnly(r.actions, links)");
    expect(src).toContain(`NOT (facts ? 'links')`);
  });
  it("country page: links panel, glossary (TRV, B-1/B-2, Schengen Type C), scope, policies, cross-navigation", () => {
    for (const t of ["TRV", "B-1/B-2", "Schengen Type C visa"]) expect(GLOSSARY.some((g) => g.term === t)).toBe(true);
    const page = read("client/src/pages/visit-visa-detail.tsx");
    for (const t of ["<OfficialLinksPanel", "<Glossary />", "Get professional application assistance", 'data-testid="vv-scope"', "/visit-visas/terms", "/privacy-policy", "/refund-policy", "Looking for work instead? Job Destinations", "A visitor visa does not allow you to work."]) {
      expect(page).toContain(t);
    }
    const ui = read("client/src/components/visit-visa/official-facts.tsx");
    expect(ui).toContain('data-testid="vv-link-inactive"');
    expect(ui).toContain("PROVIDER_LABEL[l.provider]");
  });
});

// ── C2–C4: packages, terms + consent, payment states, upload consent ─────────
import {
  CASE_STATUSES, CASE_STEPS, DEFAULT_PACKAGES, effectiveCaseStatus, paymentState, UPLOAD_CONSENT_TEXT, validateConsent, VV_TERMS_VERSION,
} from "../../shared/visit-visa-facts";

describe("C2 — admin-managed packages", () => {
  const routes = read("server/routes/visit-visas.ts");
  it("four packages with inclusions, exclusions and the regulated note; no invented turnaround", () => {
    expect(DEFAULT_PACKAGES.map((p) => p.slug).sort()).toEqual(["visit_visa_assessment", "visit_visa_document_review", "visit_visa_done_for_you", "visit_visa_kit"]);
    for (const p of DEFAULT_PACKAGES) {
      expect(p.inclusions.length).toBeGreaterThan(0);
      expect(p.exclusions.some((x) => /government/i.test(x))).toBe(true);
      expect(p.exclusions.some((x) => /guarantee/i.test(x))).toBe(true);
      expect(p.regulatedNote).toMatch(/licensed adviser/);
      expect(p.turnaround).toBeNull();
      expect(p.termsVersion).toBe(VV_TERMS_VERSION);
      expect(JSON.stringify(p)).not.toMatch(/KES|\d{3,} ?bob/); // price lives in services, not content
    }
  });
  it("public list shows only packages on sale; admin edit is admin-only, audited and needs a reason", () => {
    expect(routes).toContain('app.get("/api/visit-visas/packages", async');
    expect(routes).toContain('app.get("/api/admin/visit-visas/packages", isAuthenticated, isAdmin');
    expect(routes).toContain('app.patch("/api/admin/visit-visas/packages/:slug", isAuthenticated, isAdmin');
    expect(routes).toContain('await audit(client, req, "package", slug, "update"');
    expect(read("client/src/components/visit-visa/admin-packages.tsx")).toContain("Reason (required)");
    expect(read("client/src/pages/admin/visit-visas.tsx")).toContain("<AdminPackagesTab />");
  });
  it("a package price alone never enables checkout — the destination service rule still decides", () => {
    expect(routes).toContain('reason: "This package is not offered right now."');
    expect(read("client/src/components/visit-visa/admin-packages.tsx")).toContain("a price alone never enables checkout");
  });
});

describe("C3 — terms v1 and recorded consent before payment", () => {
  const ok = { scope: true, terms: true, privacy: true, refund: true, termsVersion: VV_TERMS_VERSION };
  it("all four boxes and the current terms version are required", () => {
    expect(validateConsent(ok, VV_TERMS_VERSION).ok).toBe(true);
    for (const k of ["scope", "terms", "privacy", "refund"]) expect(validateConsent({ ...ok, [k]: false }, VV_TERMS_VERSION).ok, k).toBe(false);
    expect(validateConsent({ ...ok, scope: "true" }, VV_TERMS_VERSION).ok).toBe(false);
    expect(validateConsent({ ...ok, termsVersion: "old" }, VV_TERMS_VERSION).ok).toBe(false);
    expect(validateConsent(null, VV_TERMS_VERSION).ok).toBe(false);
  });
  it("order endpoint rejects without consent and stores it on the case", () => {
    const so = read("server/service-order-routes.ts");
    expect(so).toContain('code: "CONSENT_REQUIRED"');
    expect(so).toContain("consent: { ...(req as any).vvConsent, acceptedAt: new Date().toISOString(), price, currency: \"KES\" }");
    const flow = read("client/src/pages/service-order-flow.tsx");
    expect(flow).toContain("data-testid={`checkbox-visit-visa-${k}`}");
    expect(flow).toContain('data-testid="visit-visa-package-scope"');
  });
  it("terms page exists, is versioned and routed before /:slug", () => {
    const t = read("client/src/pages/visit-visa-terms.tsx");
    expect(t).toContain('data-testid="vv-terms-version"');
    expect(t).not.toMatch(/guarantee(d|s)? (your )?approval/i);
    const app = read("client/src/App.tsx");
    expect(app.indexOf('"/visit-visas/terms"')).toBeGreaterThan(-1);
    expect(app.indexOf('"/visit-visas/terms"')).toBeLessThan(app.indexOf('"/visit-visas/:slug"'));
  });
  it("migration 0080 adds packages + consent columns and has a down file", () => {
    const up = read("migrations/0080_visit_visa_packages_consent.sql");
    expect(up).toContain("visit_visa_packages");
    expect(up).toContain("upload_consent_at");
    expect(up).toContain("guidance_delivered");
    expect(read("migrations/0080_visit_visa_packages_consent.down.sql").length).toBeGreaterThan(20);
  });
});

describe("C4 — case statuses and payment states come only from the server order", () => {
  it("payment state mapping", () => {
    expect(paymentState("paid")).toBe("successful");
    expect(paymentState("completed")).toBe("successful");
    expect(paymentState("pending")).toBe("pending");
    expect(paymentState(null)).toBe("pending");
    expect(paymentState("failed")).toBe("failed");
    expect(paymentState("cancelled")).toBe("cancelled");
    expect(paymentState("expired")).toBe("expired");
    expect(paymentState("refunded")).toBe("refunded");
  });
  it("effective status: paid only after verified payment; refund overrides", () => {
    expect(effectiveCaseStatus("awaiting_payment", "pending")).toBe("awaiting_payment");
    expect(effectiveCaseStatus("awaiting_payment", "paid")).toBe("paid");
    expect(effectiveCaseStatus("in_review", "refunded")).toBe("refunded");
    expect(CASE_STATUSES).toContain("guidance_delivered");
    expect(CASE_STEPS[0]).toBe("awaiting_payment");
    expect(CASE_STEPS[CASE_STEPS.length - 1]).toBe("completed");
  });
});

describe("C4 — upload consent and delete-all", () => {
  const src = read("server/routes/visit-visa-cases.ts");
  it("uploads blocked until the customer consents; consent text promises no AI training / sharing", () => {
    expect(src).toContain('code: "UPLOAD_CONSENT_REQUIRED"');
    expect(src.indexOf('code: "UPLOAD_CONSENT_REQUIRED"')).toBeLessThan(src.indexOf("document_upload_customer"));
    expect(UPLOAD_CONSENT_TEXT).toMatch(/never shared or used to train AI/);
    expect(src).toContain('if (req.body?.accept !== true)');
  });
  it("delete-all only touches the owner's own customer uploads and is audited", () => {
    expect(src).toContain('app.delete("/api/visit-visa-cases/:id/documents", isAuthenticated');
    expect(src).toContain("WHERE case_id = $1 AND uploaded_by = 'customer' AND deleted_at IS NULL");
    expect(src).toContain('"documents_delete_all_customer"');
    expect(src).toContain('["awaiting_payment", "closed", "cancelled", "refunded"].includes(status)');
  });
  it("customer page shows consent gate, receipt and delete-all", () => {
    const p = read("client/src/pages/visit-visa-cases.tsx");
    for (const id of ["vv-upload-consent", "checkbox-vv-upload-consent", "vv-delete-all", "vv-receipt"]) expect(p).toContain(id);
  });
});

// ── C5: checker result states ────────────────────────────────────────────────
import { CHECK_OUTCOME_LABEL, evaluateEligibility } from "../../shared/visit-visa-facts";
import { buildVisitVisaSeed, DEFAULT_PROFILE } from "../../shared/visit-visas";

describe("C5 — eligibility checker: six transparent result states", () => {
  const seed = buildVisitVisaSeed(ds);
  const dest = (code: string): any => {
    const d = seed.find((x) => x.code === code)!;
    return {
      id: code, code, name: d.name, slug: d.slug, region: d.region, flag: d.flag, isSchengen: d.isSchengen, active: true, displayOrder: 1,
      category: { id: "c", ...d.category, staySummary: null },
      routes: [{ id: "r", categoryId: "c", nationality: "KEN", passportType: "ordinary", residence: "KEN", ...d.route, status: "published", verifiedBy: null }],
    };
  };
  const run = (code: string, o: any = {}) => evaluateEligibility(dest(code), { profile: DEFAULT_PROFILE, destinationCode: code, purpose: "tourism", durationDays: 14, answers: {}, ...o });
  it("labels exist for all six states and none promises approval", () => {
    expect(Object.keys(CHECK_OUTCOME_LABEL)).toHaveLength(6);
    for (const l of Object.values(CHECK_OUTCOME_LABEL)) expect(l).not.toMatch(/approval|you are eligible|guarantee/i);
  });
  it("route type drives the state; other purpose → manual review; missing info → more info", () => {
    expect(run("NZL").outcome).toBe("direct_online");
    expect(run("GBR").outcome).toBe("embassy_or_centre"); // online form + biometrics at the visa centre
    expect(run("DEU", { answers: { schengenMain: "yes" } }).outcome).toBe("embassy_or_centre");
    expect(run("DEU", { answers: { schengenMain: "unsure" } }).outcome).toBe("more_info");
    expect(run("DEU", { answers: { schengenMain: "no" } }).outcome).toBe("official_confirmation");
    expect(run("GBR", { durationDays: 0 }).outcome).toBe("more_info");
    expect(run("GBR", { durationDays: 400 }).outcome).toBe("official_confirmation");
    const other = run("GBR", { purpose: "other" });
    expect(other.outcome).toBe("manual_review");
    expect(other.decision.actions.every((a: any) => a.kind === "requirements")).toBe(true);
  });
  it("result carries the rules' source; page offers correction and human review", () => {
    expect(run("GBR").sources.length).toBeGreaterThan(0);
    const p = read("client/src/pages/visit-visa-check.tsx");
    for (const id of ["vv-check-outcome", "vv-check-rules", "vv-check-edit", "vv-check-human-review", 'value="other"']) expect(p).toContain(id);
  });
});
