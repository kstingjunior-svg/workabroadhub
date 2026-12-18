// 2026-12-18 Visit Visa pre-customer tasks — payment scenarios, PayPal block, terms record, legal flags.
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import fs from "fs";
import path from "path";
import { checkOrderPaymentBinding, checkVisitVisaPayPal, paidAmountCoversOrder } from "../../server/lib/order-payment-guard";
import { PAID_VISIT_VISA_SERVICES } from "../../shared/visit-visas";
import { DEFAULT_PACKAGES, isPublishedTermsVersion, LEGAL_REVIEW_FLAGS, VV_TERMS_HISTORY, VV_TERMS_VERSION, FACTS } from "../../shared/visit-visa-facts";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

const PRICES: Record<string, number> = { visit_visa_kit: 499, visit_visa_assessment: 499, visit_visa_document_review: 999, visit_visa_done_for_you: 3500 };
const order = (slug: string, o: Partial<{ userId: string; status: string; amount: number }> = {}) =>
  ({ userId: "alice", status: "pending_payment", amount: PRICES[slug], serviceSlug: slug, ...o });

describe("all four package prices", () => {
  it("code catalogue matches the approved prices", () => {
    for (const [slug, price] of Object.entries(PRICES)) expect((PAID_VISIT_VISA_SERVICES as any)[slug].price, slug).toBe(price);
    expect(DEFAULT_PACKAGES.map((p) => p.slug).sort()).toEqual(Object.keys(PRICES).sort());
  });
});

describe.each(Object.keys(PRICES))("M-Pesa start for %s", (slug) => {
  const price = PRICES[slug];
  it("successful: owner, awaiting payment, same service, full price", () => {
    expect(checkOrderPaymentBinding(order(slug), "alice", slug, price)).toMatchObject({ ok: true });
  });
  it("wrong amount: charging less than the order is refused", () => {
    const r = checkOrderPaymentBinding(order(slug), "alice", slug, price - 1);
    expect(r).toMatchObject({ ok: false, status: 400, code: "ORDER_PAYMENT_MISMATCH" });
    expect(checkOrderPaymentBinding(order(slug), "alice", slug, 0)).toMatchObject({ ok: false });
  });
  it("wrong customer: someone else's order looks like it doesn't exist", () => {
    expect(checkOrderPaymentBinding(order(slug), "mallory", slug, price)).toMatchObject({ ok: false, status: 404, code: "ORDER_NOT_FOUND" });
    expect(checkOrderPaymentBinding(null, "alice", slug, price)).toMatchObject({ ok: false, status: 404 });
  });
  it("wrong service: paying a cheaper slug against this order is refused", () => {
    expect(checkOrderPaymentBinding(order(slug), "alice", "ats_cv_check", price)).toMatchObject({ ok: false, code: "ORDER_PAYMENT_MISMATCH" });
  });
  it("duplicate charge: an order already paid / processing / completed can't be paid again", () => {
    for (const status of ["paid", "processing", "completed", "awaiting_review"]) {
      expect(checkOrderPaymentBinding(order(slug, { status }), "alice", slug, price), status).toMatchObject({ ok: false, status: 409, code: "ORDER_NOT_PAYABLE" });
    }
  });
  it("failed, cancelled and expired orders can't be paid (start a new order)", () => {
    for (const status of ["failed", "cancelled", "expired"]) {
      expect(checkOrderPaymentBinding(order(slug, { status }), "alice", slug, price), status).toMatchObject({ ok: false, code: "ORDER_NOT_PAYABLE" });
    }
  });
  it("after payment: only a covering amount advances the order", () => {
    expect(paidAmountCoversOrder(price, price)).toBe(true);
    expect(paidAmountCoversOrder(price - 1, price)).toBe(false);
    expect(paidAmountCoversOrder(NaN, price)).toBe(false);
  });
  it("PayPal: off by default; when on, exact current package price only", () => {
    expect(checkVisitVisaPayPal(false, order(slug), { price, active: true })).toMatchObject({ ok: false, status: 403, code: "PAYPAL_NOT_AVAILABLE_FOR_VISIT_VISA" });
    expect(checkVisitVisaPayPal(true, order(slug), { price, active: true })).toMatchObject({ ok: true });
    expect(checkVisitVisaPayPal(true, order(slug), { price: price + 100, active: true })).toMatchObject({ ok: false, code: "PACKAGE_PRICE_CHANGED" });
    expect(checkVisitVisaPayPal(true, order(slug), { price, active: false })).toMatchObject({ ok: false, code: "PACKAGE_PRICE_CHANGED" });
    expect(checkVisitVisaPayPal(true, order(slug, { status: "paid" }), { price, active: true })).toMatchObject({ ok: false, code: "ORDER_NOT_PAYABLE" });
  });
});

// ── Real onPaymentSuccessForServiceOrder with a mocked database ─────────────
const q = vi.fn();
vi.mock("../../server/db", () => ({ pool: { query: (...a: any[]) => q(...a), connect: vi.fn() }, db: {} }));

describe("payment confirmation → order (real function, mocked DB)", () => {
  let mod: any;
  beforeAll(async () => { mod = await import("../../server/service-order-routes"); }, 240_000);
  beforeEach(() => { q.mockReset(); });
  it("underpayment never runs the UPDATE that marks the order paid", async () => {
    q.mockResolvedValueOnce({ rows: [{ amount: "3500" }] });
    await mod.onPaymentSuccessForServiceOrder("o1", { amount: 499, method: "mpesa" });
    expect(q).toHaveBeenCalledTimes(1);
    expect(String(q.mock.calls[0][0])).toContain("SELECT amount FROM service_orders");
  });
  it("full payment marks the order paid only from pending/expired/failed/paid states (idempotent SQL)", async () => {
    q.mockResolvedValueOnce({ rows: [{ amount: "999" }] }).mockResolvedValueOnce({ rows: [] });
    await mod.onPaymentSuccessForServiceOrder("o2", { amount: 999, method: "mpesa" });
    const sql = String(q.mock.calls[1][0]);
    expect(sql).toContain("SET status = 'paid'");
    expect(sql).toContain("status IN ('pending_payment', 'expired', 'failed', 'paid')");
    expect(sql).toContain("(output_text IS NULL OR output_text = '')");
  });
});

describe("PayPal is off for visit-visa checkout only", () => {
  const routes = read("server/routes.ts");
  it("server refuses visit-visa PayPal orders unless enabled; other services unchanged", () => {
    expect(read("server/paypal.ts")).toContain('String(process.env.VISIT_VISA_PAYPAL_ENABLED || "").trim() === "1"');
    expect(routes).toContain("checkVisitVisaPayPal(visitVisaPayPalEnabled()");
    expect(routes).toContain('code: "ORDER_REQUIRED"');
    expect(routes).toContain('exactPriceSlugs: ["cv_fix_lite", ...(vvPaypalOn');
    expect(read("server/paypal.ts")).toContain('PAYPAL_EXACT_PRICE_SLUGS = new Set<string>(["cv_fix_lite"])');
  });
  it("checkout hides PayPal for visit visas", () => {
    const flow = read("client/src/pages/service-order-flow.tsx");
    expect(flow).toContain("isVisitVisa && !paypalCfg?.visitVisaPaypal");
    expect(flow).toContain('data-testid="text-paypal-unavailable-vv"');
    expect(flow).not.toMatch(/within 24 hours/);
  });
  it("PayPal capture passes the paid amount to the underpayment guard", () => {
    expect(read("server/services/paypalCapture.ts")).toContain('onPaymentSuccessForServiceOrder(serviceOrderId, { amount: Number(payment.amount), method: "paypal" })');
  });
});

describe("terms versioning + legal review", () => {
  const vv = read("server/routes/visit-visas.ts");
  it("current version is published; packages can only require a published version", () => {
    expect(VV_TERMS_HISTORY[0].version).toBe(VV_TERMS_VERSION);
    expect(isPublishedTermsVersion(VV_TERMS_VERSION)).toBe(true);
    expect(isPublishedTermsVersion("vv-made-up-v9")).toBe(false);
    expect(vv).toContain("That terms version isn't published.");
  });
  it("admin terms record lists versions, package requirements and acceptance counts", () => {
    expect(vv).toContain('app.get("/api/admin/visit-visas/terms", isAuthenticated, isAdmin');
    expect(vv).toContain("GROUP BY 1 ORDER BY 1");
    expect(read("client/src/components/visit-visa/admin-packages.tsx")).toContain('data-testid="vv-admin-terms"');
  });
  it("accepted consent is written once (INSERT) and never updated", () => {
    const cases = read("server/routes/visit-visa-cases.ts");
    expect(cases).not.toMatch(/SET[^`]*\bconsent\s*=/);
    expect(cases).toContain("ON CONFLICT (service_order_id) DO NOTHING");
  });
  it("every package carries a legal-review flag; the three tailored services are 'high'", () => {
    for (const p of DEFAULT_PACKAGES) expect(LEGAL_REVIEW_FLAGS[p.slug], p.slug).toBeTruthy();
    expect(["visit_visa_assessment", "visit_visa_document_review", "visit_visa_done_for_you"].every((s) => LEGAL_REVIEW_FLAGS[s].level === "high")).toBe(true);
  });
});

describe("Qatar + Türkiye data in code", () => {
  it("no third-party affiliate tracking; QAR 100 is the tourist (A1) fee with official source", () => {
    // Facts in code carry no affiliate tracking (the original dataset file is kept as imported; production rows were cleaned with an audited update).
    expect(read("shared/visit-visa-facts.ts")).not.toContain("affiliateId");
    const q = FACTS.QAT.fees![0];
    expect(q).toMatchObject({ amount: 100, currency: "QAR", label: "Hayya Tourist Visa (A1)", sourceUrl: "https://visitqatar.com/intl-en/plan-your-trip/visas" });
    expect(q.text).toMatch(/tourist visa \(A1\) only|tourist visa only/i);
  });
});

describe("only verified payments can make a visit-visa order paid", () => {
  it("admin retry and force-process can't flip an unpaid visit-visa order to paid", () => {
    expect(read("server/routes.ts")).toContain("This visit-visa order has no confirmed payment — it can't be retried as paid.");
    expect(read("server/service-order-routes.ts")).toContain("Visit-visa orders can only be paid through M-Pesa or PayPal.");
  });
  it("paybill reconciler never unlocks an order with a smaller payment", () => {
    const r = read("server/lib/service-order-reconciler.ts");
    expect(r).toContain("!paidAmountCoversOrder(Number(row.amount), due[0].amount)");
    expect(r.indexOf("UNDERPAID")).toBeLessThan(r.indexOf("SET status = 'paid', paid_at = COALESCE(paid_at, NOW())"));
  });
});
