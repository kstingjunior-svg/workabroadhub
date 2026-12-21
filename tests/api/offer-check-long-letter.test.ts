// 2026-12-21: paid offer check returned nothing (long PDF letter: AI re-typed the whole text
// and ran out of room twice; then the page crashed on the empty result).
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("offer check: long PDF letters", () => {
  const a = read("server/offer-verify/analyzer.ts");
  it("PDF/Word input does not ask the AI to re-type the letter; our extracted text is used instead", () => {
    expect(a).toContain('"fullText": null (the letter text is already available — do NOT copy it),');
    expect(a).toContain('input.kind === "text" ? TEXT_INPUT_PROMPT : SYSTEM_PROMPT');
    expect(a).toContain('fullText: input.kind === "text" ? input.text.slice(0, 30_000)');
    // the replace target must exist in the prompt, otherwise the switch silently does nothing
    expect(a).toContain('"fullText": every word of visible text, keeping line breaks,');
  });
  it("pages never render a report without findings", () => {
    for (const p of ["client/src/pages/tools/offer-check.tsx", "client/src/pages/tools/visa-check.tsx"]) {
      expect(read(p), p).toContain("if (!data || !Array.isArray((data as any).findings)) {");
    }
    expect(read("client/src/components/verifyx-report.tsx")).toContain("for (const f of report.findings ?? [])");
  });
});
