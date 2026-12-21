// 2026-12-21 document-check audit (offer, visa, IELTS, job-scam): no paid check may fail
// silently, keep the customer's money, or crash the page.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("IELTS and job-scam checks give the credit back on every failure", () => {
  for (const [file, tool] of [["server/tools/ielts-verify-endpoint.ts", "ielts_verify"], ["server/scam-check/endpoint.ts", "job_scam_check"]] as const) {
    const s = read(file);
    it(`${tool}: rejected upload, bad/unreadable file, AI failure and crash all release the credit`, () => {
      expect(s).toContain(`releaseToolCredit(req.toolPaymentId, "${tool}")`);
      expect(s).toContain(`releaseToolCredit(paymentToken, "${tool}")`);
      // every return of a 4xx/5xx after the credit was taken calls giveBack first
      const handler = s.slice(s.indexOf("const giveBack"));
      const failures = handler.match(/return res\.status\((4|5)\d\d\)/g) ?? [];
      const giveBacks = handler.match(/await giveBack\(\);/g) ?? [];
      expect(giveBacks.length).toBeGreaterThanOrEqual(failures.length + 2);
      expect(s).not.toContain("use the classic verifier at /api/tools/ielts-verify");
    });
  }
  it("pages restore the credit and never render a report without findings", () => {
    for (const p of ["client/src/pages/tools/ielts-verify.tsx", "client/src/pages/tools/job-scam-checker.tsx"]) {
      const s = read(p);
      expect(s, p).toContain("if (/no charge has been kept/i.test(err.message)) pay.restoreToken(token);");
      expect(s, p).toContain("if (!data || !Array.isArray((data as any).findings)) {");
    }
  });
});

describe("AI output cut-offs are retried", () => {
  it("IELTS and scam analysers retry with more room on finish_reason=length", () => {
    expect(read("server/ielts-verify/analyzer.ts")).toContain('if (completion.choices[0]?.finish_reason === "length")');
    const scam = read("server/scam-check/analyzer.ts");
    expect(scam).toContain("completion = await askV(4500)");
    expect(scam).toContain("completion = await askT(3500)");
  });
});

describe("old Word .doc files can be read", () => {
  it("legacy .doc text is extracted and Word's internal names are dropped", async () => {
    const { extractLegacyDocText } = await import("../../server/utils/extract-text");
    const utf16 = Buffer.from("Root Entry\u0000WordDocument\u0000EMPLOYMENT OFFER LETTER Dear John, monthly salary AED 2,500. Please pay a processing fee of KES 45,000.", "utf16le");
    const doc = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(24), utf16]);
    const t = extractLegacyDocText(doc);
    expect(t).toContain("EMPLOYMENT OFFER LETTER");
    expect(t).toContain("processing fee of KES 45,000");
    expect(t).not.toMatch(/^Root Entry$|^WordDocument$/m);
    expect(extractLegacyDocText(Buffer.from("not a doc"))).toBe("");
  }, 120_000);
});
