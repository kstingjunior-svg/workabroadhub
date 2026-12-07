import { describe, it, expect, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn(async () => ({ choices: [{ message: { content: "Short: KES 300 per check — /tools/offer-check. Want the full steps?" } }] })) }));
vi.mock("../../server/lib/openai", () => ({ openai: { chat: { completions: { create } } } }));
vi.mock("../../server/db", () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock("../../server/ai/price-sanitizer", () => ({ sanitizeReply: async (s: string) => s, invalidatePriceWhitelist: () => {} }));

import { needsCondensing, enforceBrevity, tidyCondensed } from "../../server/ai/nanjila";

const long = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");

describe("Nanjila brevity guard", () => {
  it("only condenses long replies when the user didn't ask for detail", () => {
    expect(needsCondensing("Canada it is. What's your profession?", "I want jobs in Canada")).toBe(false);
    expect(needsCondensing(long, "How do I apply for a UK care job?")).toBe(true);
    expect(needsCondensing(long, "Explain step by step please")).toBe(false);
  });

  it("condenses a long reply and keeps the short one untouched", async () => {
    expect(await enforceBrevity("Short answer.", "hi")).toBe("Short answer.");
    const out = await enforceBrevity(long, "How do I apply?");
    expect(out).toContain("KES 300");
    expect(out.split(/\s+/).length).toBeLessThan(30);
  });

  it("fails open — sends the original if condensing errors", async () => {
    create.mockRejectedValueOnce(new Error("down"));
    expect(await enforceBrevity(long, "How do I apply?")).toBe(long);
  });

  it("tidies condensing artefacts", () => {
    expect(tidyCondensed("Do this. Want the full steps? [green]")).toBe("Do this. Want the full steps?");
    expect(tidyCondensed("Steps above.\n\nNeed more details? Want the full steps?")).toBe("Steps above.\n\nWant the full steps?");
    expect(tidyCondensed("[red]Never pay upfront[/red]. Want the full steps?")).toBe("[red]Never pay upfront[/red]. Want the full steps?");
  });
});
