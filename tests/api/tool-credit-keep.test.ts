// 2026-12-21: a failed paid check must never make the customer pay again.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
const src = fs.readFileSync(path.resolve(__dirname, "../../client/src/hooks/use-tool-payment.tsx"), "utf8");
describe("paid tool credit survives a failed check", () => {
  it("consumeToken no longer forgets the paid credit", () => {
    const fn = src.slice(src.indexOf("const consumeToken = useCallback("), src.indexOf("}, [tool]);", src.indexOf("const consumeToken = useCallback(")));
    expect(fn).not.toContain("clearPending(tool)");
  });
  it("support link ?credit=<paymentId> restores a credit; server still verifies it", () => {
    expect(src).toContain('const credit = sp.get("credit");');
    expect(src).toContain("/^[0-9a-f-]{20,64}$/i.test(credit)");
    expect(src).toContain("if (s.paid && !s.consumed) {");
  });
});
