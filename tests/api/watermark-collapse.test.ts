import { describe, it, expect } from "vitest";
import { collapseRepeatedText, wrapUntrusted } from "../../server/verifyx/guards";

// Synthetic offer letter whose PDF text layer starts with a tiled name watermark
// (real case: ~17k chars of "Jane Doe Mwangi" before the letter, so the 12k cap
// meant the model saw only the watermark and every field came back null).
const tile = Array.from({ length: 1500 }, (_, i) => (i % 9 === 0 ? "Jane Do Mwangi" : "Jane Doe Mwangi")).join("   ");
const letter = "ACME Sp. z o.o.  Ul. Testowa 1, 60-000 Poznań  hr@acme.example  15 December 2026  " +
  "We are delighted to offer a contract to Jane Doe Mwangi for the position of Warehouse Operative. " +
  "Start Date will be determined later. Minimal salary: 15,50 EUR/h gross.";
const doc = `=== Page 1 ===\n${tile}  ${letter}\n\n=== Page 2 ===\n${tile}  I, Jane Doe Mwangi accept the job offer.`;

describe("collapseRepeatedText (tiled watermark)", () => {
  it("keeps the real letter inside the model's text window", () => {
    expect(doc.length).toBeGreaterThan(40_000);
    const block = wrapUntrusted(doc).block;
    for (const k of ["ACME Sp. z o.o.", "Testowa 1", "hr@acme.example", "15 December 2026", "Start Date", "15,50 EUR", "=== Page 2 ===", "I, Jane Doe Mwangi accept"]) {
      expect(block).toContain(k);
    }
    expect(block).toMatch(/tiled watermark/);
  });
  it("keeps short genuine mentions of the name", () => {
    const out = collapseRepeatedText(doc);
    expect(out).toContain("contract to Jane Doe Mwangi for the position");
  });
  it("leaves normal documents untouched", () => {
    const normal = Array.from({ length: 200 }, (_, i) => `Clause ${i}: the employee shall work ${i % 40} hours per week at site ${i}.`).join("\n");
    expect(collapseRepeatedText(normal)).toBe(normal);
    expect(collapseRepeatedText("short text")).toBe("short text");
  });
});

import { isExtractionRefusal } from "../../server/utils/extract-text";
describe("isExtractionRefusal", () => {
  it("spots model refusals (real 24 Nov case) and keeps real text", () => {
    expect(isExtractionRefusal("I'm unable to extract text verbatim from the document as it contains images of text. However, I can provide a summary or answer questions about the document. If you need specific information, please let me know!")).toBe(true);
    expect(isExtractionRefusal("Sorry, I can't read this document.")).toBe(true);
    expect(isExtractionRefusal("ACME Ltd\nOffer of employment\nWe are unable to offer relocation, but salary is EUR 2,000.")).toBe(false);
    expect(isExtractionRefusal("")).toBe(false);
  });
});
