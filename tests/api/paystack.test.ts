import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "crypto";
import { verifyPaystackWebhook, initializePaystack, isPaystackConfigured } from "../../server/paystack";

const SK = "sk_test_unit_only_not_real";
const WHSEC = "whsec_unit_only_not_real";
const body = JSON.stringify({ event: "charge.success", data: { reference: "pid-1", amount: 5000, currency: "KES" } });

describe("Paystack is off until switched on", () => {
  afterEach(() => { delete process.env.PAYSTACK_ENABLED; delete process.env.PAYSTACK_SECRET_KEY; });
  it("needs both PAYSTACK_ENABLED=1 and a secret key", () => {
    expect(isPaystackConfigured()).toBe(false);
    process.env.PAYSTACK_SECRET_KEY = SK;
    expect(isPaystackConfigured()).toBe(false);
    process.env.PAYSTACK_ENABLED = "1";
    expect(isPaystackConfigured()).toBe(true);
  });
});

describe("Paystack webhook signatures", () => {
  beforeEach(() => { process.env.PAYSTACK_SECRET_KEY = SK; process.env.PAYSTACK_WEBHOOK_SECRET = WHSEC; });
  afterEach(() => { delete process.env.PAYSTACK_SECRET_KEY; delete process.env.PAYSTACK_WEBHOOK_SECRET; });

  it("accepts a valid Paystack-Signature and rejects tampering, wrong secret and old timestamps", () => {
    const t = 1_800_000_000;
    const sig = crypto.createHmac("sha512", WHSEC).update(`${t}.${body}`).digest("hex");
    const header = `t=${t},v1=whk_test:${sig}`;
    expect(verifyPaystackWebhook(body, { "paystack-signature": header }, t)).toBe(true);
    expect(verifyPaystackWebhook(body.replace("5000", "500000"), { "paystack-signature": header }, t)).toBe(false);
    const bad = crypto.createHmac("sha512", "whsec_other").update(`${t}.${body}`).digest("hex");
    expect(verifyPaystackWebhook(body, { "paystack-signature": `t=${t},v1=whk_test:${bad}` }, t)).toBe(false);
    expect(verifyPaystackWebhook(body, { "paystack-signature": header }, t + 301)).toBe(false); // replay window
  });

  it("falls back to the legacy X-Paystack-Signature (HMAC of the body with the secret key)", () => {
    delete process.env.PAYSTACK_WEBHOOK_SECRET;
    const legacy = crypto.createHmac("sha512", SK).update(body).digest("hex");
    expect(verifyPaystackWebhook(body, { "x-paystack-signature": legacy })).toBe(true);
    expect(verifyPaystackWebhook(body, { "x-paystack-signature": "0".repeat(128) })).toBe(false);
    expect(verifyPaystackWebhook(body, {})).toBe(false);
  });
});

describe("Paystack initialize sends the trusted KES price in the subunit", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.PAYSTACK_SECRET_KEY; });
  it("KES 50 → amount '5000', currency KES, our payment id as reference", async () => {
    process.env.PAYSTACK_SECRET_KEY = SK;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: true, data: { authorization_url: "https://checkout.paystack.com/abc", reference: "pid-1" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await initializePaystack({ amountKes: 50, email: "a@b.co", reference: "pid-1", callbackUrl: "https://workabroadhub.tech/tools/ats-cv-checker?paystackReturn=1&toolPid=pid-1" });
    expect(r.authorizationUrl).toBe("https://checkout.paystack.com/abc");
    const [url, init] = fetchMock.mock.calls[0] as any[];
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ amount: "5000", currency: "KES", reference: "pid-1", email: "a@b.co" });
    expect(init.headers.Authorization).toBe(`Bearer ${SK}`);
  });
});
