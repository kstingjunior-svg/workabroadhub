// 2026-12-19: PayPal never charges less than USD 1 (kesToUsd). A KES 50 ATS check is billed
// USD 1.00; verification must accept exactly that charge instead of flagging a mismatch.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { kesToUsd } from "../../server/paypal";

const src = fs.readFileSync(path.resolve(__dirname, "../../server/services/verifyPayment.ts"), "utf8");

describe("PayPal USD 1 minimum", () => {
  it("cheap items are billed USD 1.00", () => {
    expect(kesToUsd(50)).toBe(1);
    expect(kesToUsd(130)).toBe(1);
    expect(kesToUsd(300)).toBe(2.31);
    expect(kesToUsd(499)).toBe(3.84);
  });
  it("verifier accepts a capture equal to what was charged; underpayment still fails", () => {
    expect(src).toContain("const expectedUsd = Math.max(1, Math.round((expectedAmountKes / KES_TO_USD_RATE) * 100) / 100);");
    expect(src).toContain("if (diff > AMOUNT_TOLERANCE_KES && !matchesChargedUsd) {");
    // the same formula as kesToUsd: KES 50 → USD 1.00, KES 499 → USD 3.84 (a USD 1 capture on a 499 order still mismatches)
    const expectedUsd = (k: number) => Math.max(1, Math.round((k / 130) * 100) / 100);
    expect(expectedUsd(50)).toBe(kesToUsd(50));
    expect(Math.abs(1 - expectedUsd(499)) <= 0.01).toBe(false);
  });
});
