// 2026-12-18 Visit Visa production-readiness audit — regression tests for the fixes.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { normalizeCountry } from "../../shared/visit-visas";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const routes = read("server/routes.ts");
const so = read("server/service-order-routes.ts");
const cases = read("server/routes/visit-visa-cases.ts");
const pipeline = read("server/services/paymentPipeline.ts");

describe("payments — an order can only be paid at its own price, by its owner", () => {
  const init = routes.slice(routes.indexOf('app.post("/api/payments/initiate"'), routes.indexOf('app.post("/api/payments/initiate"') + 20000);
  it("initiate binds serviceOrderId to user, status, service and amount (rules in order-payment-guard)", () => {
    expect(init).toContain("const linked = await storage.getServiceOrderById(bodyServiceOrderId)");
    expect(init).toContain("checkOrderPaymentBinding(");
    expect(init).toContain("userId, String(serviceId), mpesaAmount)");
    const guard = read("server/lib/order-payment-guard.ts");
    for (const x of ['order.userId !== payerUserId', '!== "pending_payment"', "!(chargeKes >= due)", 'code: "ORDER_PAYMENT_MISMATCH"']) expect(guard).toContain(x);
    // the check runs before the payment row is created
    expect(init.indexOf("checkOrderPaymentBinding(")).toBeLessThan(init.indexOf("storage.createPayment("));
  });
  it("pipeline passes the paid amount; underpayments never advance an order", () => {
    expect(pipeline).toContain("onPaymentSuccessForServiceOrder(orderId, { amount: Number(payment.amount)");
    expect(so).toContain("if (chk[0] && !paidAmountCoversOrder(paid.amount, due))");
  });
  it("self-heal sweep requires the M-Pesa amount to cover the order", () => {
    expect(so).toContain("AND (p.method IS DISTINCT FROM 'mpesa' OR p.amount >= COALESCE(o.amount, 0))");
  });
});

describe("visit-visa orders — fail closed", () => {
  it("needs a covered destination (free text can't dodge the regulated block)", () => {
    expect(so).toContain('message: "Choose one of the destinations we cover."');
    for (const x of ["Toronto", "the States", "Sydney", "Aussie"]) expect(normalizeCountry(x)).toBeNull();
  });
  it("switched-off package, missing price, or missing case/consent → no order to pay", () => {
    expect(so).toContain("SELECT active FROM visit_visa_packages WHERE slug = $1");
    expect(so).toContain('slug.startsWith("visit_visa_") && !(Number(price) > 0)');
    expect(so).toContain('code: "CASE_NOT_CREATED"');
    expect(so).toContain("SET status = 'cancelled'");
  });
});

describe("cases — payment drives work, not staff clicks", () => {
  it("staff can't move an unpaid case to a working status", () => {
    expect(cases).toContain('code: "NOT_PAID"');
    expect(cases).toContain('paymentState(before.order_status) !== "successful"');
  });
  it("uploads need a confirmed payment on the server-side order", () => {
    expect(cases).toContain('if (paymentState(row?.order_status) !== "successful")');
  });
  it("completed cases start the 90-day retention clock; purge never fakes deletion", () => {
    expect(cases).toContain("status IN ('completed','closed','cancelled','refunded') AND files_purged_at IS NULL");
    expect(cases).toContain('["completed", "closed", "cancelled", "refunded"].includes(b.status)');
    expect(cases).toContain("if (docs.length && !c) {");
  });
});

describe("terms — a version change forces fresh acceptance", () => {
  it("checkout unticks and reloads the package on CONSENT_REQUIRED", () => {
    const flow = read("client/src/pages/service-order-flow.tsx");
    expect(flow).toContain('if (data?.code === "CONSENT_REQUIRED") {');
    expect(flow).toContain("setVvConsent({ scope: false, terms: false, privacy: false, refund: false })");
  });
});
