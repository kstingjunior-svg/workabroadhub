// 2026-12-19: Nanjila's voice buttons are hidden while ElevenLabs has no credits.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
const src = fs.readFileSync(path.resolve(__dirname, "../../client/src/components/NanjilaChatWidget.tsx"), "utf8");
describe("Nanjila voice hidden", () => {
  it("one switch, off, gates every voice button; typing untouched", () => {
    expect(src).toContain("const NANJILA_VOICE_UI_ENABLED = false;");
    expect(src).toContain("setMicSupported(NANJILA_VOICE_UI_ENABLED && (canRecord() || Boolean(browserRecognizer())));");
    for (const id of ["nanjila-mic-btn", "nanjila-talk-btn", "nanjila-intro-talk"]) {
      const at = src.indexOf(`data-testid="${id}"`);
      expect(src.lastIndexOf("{micSupported && (", at), id).toBeGreaterThan(-1);
    }
    expect(src).toContain('data-testid="nanjila-message-input"');
  });
});
