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
