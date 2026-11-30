// 2026-11-30 health sweep fixes.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("health sweep 2026-11-30", () => {
  it("order page remounts per service (no React #310 when switching service in one tab)", () => {
    const s = read("client/src/pages/service-order-flow.tsx");
    expect(s).toContain("function ServiceOrderFlowInner()");
    expect(s).toContain("<ServiceOrderFlowInner key={slug} />");
    // Retired notice lives in the wrapper, before the inner page's hooks.
    const wrapper = s.slice(s.indexOf("export default function ServiceOrderFlow()"));
    expect(wrapper).toContain('data-testid="service-retired"');
    const inner = s.slice(s.indexOf("function ServiceOrderFlowInner()"), s.indexOf("export default function ServiceOrderFlow()"));
    expect(inner).not.toContain("isRetiredService(");
  });

  it("scanned PDFs skip Tesseract (can't read PDFs) and go to the PDF-capable extractor", () => {
    const s = read("server/utils/extract-text.ts");
    const calls = s.match(/await tryOCR\(/g) ?? [];
    expect(calls.length).toBe(1); // only the photo/image path
    expect(s).toMatch(/isImageFile\(mime, name\)\) \{\s*const ocrText = await tryOCR\(/);
  });
});
