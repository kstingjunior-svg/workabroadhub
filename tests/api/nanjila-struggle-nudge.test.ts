import { describe, it, expect, vi } from "vitest";
vi.mock("wouter", () => ({ useLocation: () => ["/", () => {}] }));
import { onNavigate, struggleSignal, openerFor, STRUGGLE_MIN_ACTIVE_MS, type VisitState } from "../../client/src/hooks/use-nanjila-idle-nudge";

const fresh = (): VisitState => ({ activeMs: 0, pageActiveMs: 0, page: "", counts: {}, lastDecision: null, decisionSwitches: 0, payAbandoned: false, formAbandoned: false, formPath: null });
const visit = (paths: string[]) => paths.reduce((s, p) => onNavigate(s, p), fresh());
const after3min = (s: VisitState): VisitState => ({ ...s, activeMs: STRUGGLE_MIN_ACTIVE_MS });

describe("Nanjila struggle nudge", () => {
  it("never steps in before ~3 active minutes", () => {
    const s = visit(["/pricing", "/services", "/pricing", "/services"]);
    expect(struggleSignal(s)).toBeNull();
    expect(struggleSignal(after3min(s))).toBe("compare");
  });

  it("spots a payment page left without paying", () => {
    const s = after3min(visit(["/services", "/services/order/cv_fix_lite", "/dashboard"]));
    expect(struggleSignal(s)).toBe("pay");
    expect(openerFor("pay", s.page)).toMatch(/payment/i);
  });

  it("spots an unfinished form", () => {
    let s = visit(["/tools/offer-check"]);
    s = { ...s, formPath: "/tools/offer-check" };
    s = after3min(onNavigate(s, "/"));
    expect(struggleSignal(s)).toBe("form");
  });

  it("spots the same page opened again and again", () => {
    expect(struggleSignal(after3min(visit(["/country/uk", "/", "/country/uk", "/jobs", "/country/uk"])))).toBe("repeat");
  });

  it("spots long time stuck on one page, but not while reading a guide", () => {
    const stuck = { ...after3min(visit(["/country/canada"])), pageActiveMs: STRUGGLE_MIN_ACTIVE_MS };
    expect(struggleSignal(stuck)).toBe("dwell");
    expect(openerFor("dwell", stuck.page)).toContain("Canada");
    const reading = { ...after3min(visit(["/guides/uk-visa"])), pageActiveMs: STRUGGLE_MIN_ACTIVE_MS };
    expect(struggleSignal(reading)).toBeNull();
  });

  it("stays quiet on payment, sign-up and admin pages", () => {
    for (const p of ["/payment", "/checkout", "/signup", "/admin/users"]) {
      const s = { ...after3min(visit(["/pricing", "/services", "/pricing", "/services", p])), pageActiveMs: STRUGGLE_MIN_ACTIVE_MS };
      expect(struggleSignal(s)).toBeNull();
    }
  });

  it("openers never quote prices or say she's watching", () => {
    for (const sig of ["pay", "form", "compare", "repeat", "dwell"] as const) {
      for (const p of ["/", "/pricing", "/tools/visa-check", "/country/uae", "/nea-agencies", "/jobs"]) {
        const o = openerFor(sig, p);
        expect(o).not.toMatch(/KES|\d{2,}|watching/i);
      }
    }
  });
});
