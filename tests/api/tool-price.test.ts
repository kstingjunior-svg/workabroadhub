import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { TOOL_SCAN_PRICE_KES } from "../../server/tools/tool-pay";
import { kesToUsd } from "../../server/paypal";

describe("screening tool price (2026-11: KES 300)", () => {
  it("server charges KES 300 per check", () => {
    expect(TOOL_SCAN_PRICE_KES).toBe(300);
  });
  it("client shows the same price", () => {
    const src = readFileSync("client/src/hooks/use-tool-payment.tsx", "utf8");
    expect(src).toMatch(/export const TOOL_SCAN_PRICE_KES = 300;/);
  });
  it("PayPal converts to about USD 2.31 and back within tolerance", () => {
    const usd = kesToUsd(300);
    expect(usd).toBe(2.31);
    expect(Math.abs(Math.round(usd * 130) - 300)).toBeLessThanOrEqual(5);
  });
});

describe("ATS CV check price (2026-12-09: KES 50, Tony)", () => {
  it("server charges KES 50 for the ATS check and KES 300 for the others", async () => {
    const { toolPriceKes, PAID_TOOLS } = await import("../../server/tools/tool-pay");
    expect(PAID_TOOLS.ats_check).toBeTruthy();
    expect(toolPriceKes("ats_check")).toBe(50);
    expect(toolPriceKes("offer_check")).toBe(300);
    expect(toolPriceKes("visa_check")).toBe(300);
  });
  it("client shows the same ATS price", () => {
    const src = readFileSync("client/src/hooks/use-tool-payment.tsx", "utf8");
    expect(src).toMatch(/TOOL_PRICES_KES: Record<string, number> = \{ ats_check: 50 \}/);
  });
  it("the ATS endpoint is gated by a paid credit and gives it back on failure", () => {
    const src = readFileSync("server/tools-routes.ts", "utf8");
    const i = src.indexOf('"/api/tools/ats-check",');
    expect(src.slice(i, i + 400)).toContain('requireToolCredit("ats_check")');
    expect(src).toContain('releaseToolCredit(toolPaymentId, "ats_check")');
  });
});
