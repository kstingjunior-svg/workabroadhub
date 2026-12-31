// 2026-12-31 (Tony): Nanjila on WhatsApp (Meta Cloud API, coexistence).
import { describe, it, expect, vi } from "vitest";
import crypto from "crypto";
vi.mock("../../server/db", () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
import {
  verifyMetaSignature, parseWaWebhook, needsHuman, keepOnlyAllowedLinks, toWhatsAppText,
  buildWaSystemPrompt, waCloudReady, WA_LINKS,
} from "../../server/whatsapp-cloud";

describe("webhook signature", () => {
  const secret = "app-secret";
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const sig = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  it("accepts Meta's HMAC-SHA256 signature", () => expect(verifyMetaSignature(raw, sig, secret)).toBe(true));
  it("rejects a tampered body, wrong secret or missing header", () => {
    expect(verifyMetaSignature(raw + " ", sig, secret)).toBe(false);
    expect(verifyMetaSignature(raw, sig, "other")).toBe(false);
    expect(verifyMetaSignature(raw, undefined, secret)).toBe(false);
    expect(verifyMetaSignature(raw, "sha1=abc", secret)).toBe(false);
  });
});

describe("parseWaWebhook", () => {
  const payload = {
    object: "whatsapp_business_account",
    entry: [{ changes: [
      { field: "messages", value: { metadata: { phone_number_id: "PN1" },
        contacts: [{ wa_id: "254700000001", profile: { name: "Amina" } }],
        messages: [
          { id: "wamid.1", from: "254700000001", timestamp: "1767000000", type: "text", text: { body: "  Hi, I need a CV  " } },
          { id: "wamid.2", from: "254700000001", timestamp: "1767000001", type: "image", image: { id: "x" } },
        ] } },
      { field: "smb_message_echoes", value: { metadata: { phone_number_id: "PN1" },
        message_echoes: [{ id: "wamid.3", from: "254111467601", to: "254700000001", timestamp: "1767000002", type: "text", text: { body: "Hi Amina, Tony here" } }] } },
      { field: "messages", value: { statuses: [{ id: "wamid.9", status: "read" }] } },
    ] }],
  };
  it("extracts customer messages with name and trimmed text", () => {
    const { inbound } = parseWaWebhook(payload);
    expect(inbound).toHaveLength(2);
    expect(inbound[0]).toMatchObject({ id: "wamid.1", from: "254700000001", name: "Amina", type: "text", text: "Hi, I need a CV", phoneNumberId: "PN1" });
    expect(inbound[1]).toMatchObject({ type: "image", text: null });
  });
  it("extracts replies Tony sent from the Business app", () => {
    expect(parseWaWebhook(payload).echoes).toEqual([{ id: "wamid.3", to: "254700000001", timestamp: 1767000002, text: "Hi Amina, Tony here" }]);
  });
  it("ignores other objects and status-only updates", () => {
    expect(parseWaWebhook({ object: "page", entry: [] })).toEqual({ inbound: [], echoes: [] });
    expect(parseWaWebhook(null)).toEqual({ inbound: [], echoes: [] });
  });
});

describe("needsHuman", () => {
  it.each([
    "I want a refund",
    "Nimelipa lakini sijapata CV",
    "I paid but I have not received my CV",
    "I still haven't received the document",
    "This is a complaint, the CV has mistakes",
    "You people are scammers, you stole my money",
    "I will take this to the police",
    "I was charged twice",
    "Can I talk to a human please",
    "UH35FIVZ3C Confirmed. Ksh200.00 sent to WORKABROAD",
  ])("hands '%s' to a person", (t) => expect(needsHuman(t)).toBe(true));
  it.each([
    "Hi, I need a CV",
    "No CV, how can I get one?",
    "How much is the CV revamp?",
    "Is this job offer from Dubai real?",
    "Can you check my visa?",
    "How do I pay with M-Pesa?",
    "Is this a scam? Can you help me check this agent?",
    "An agent wants KES 50,000, are they scammers?",
  ])("lets Nanjila answer '%s'", (t) => expect(needsHuman(t)).toBe(false));
});

describe("reply cleaning", () => {
  it("keeps only approved links", () => {
    const out = keepOnlyAllowedLinks(`Order here: ${WA_LINKS["CV Revamp"]}. Or pay at https://evil.example/pay now.`);
    expect(out).toContain(WA_LINKS["CV Revamp"] + ".");
    expect(out).not.toContain("evil.example");
    expect(out).toContain(WA_LINKS["All services and prices"]);
  });
  it("turns markdown into WhatsApp text and caps the length", () => {
    expect(toWhatsAppText("## Hi\n**Bold** [Revamp](https://workabroadhub.tech/go/whatsapp/revamp) [red]careful[/red]"))
      .toBe("Hi\n*Bold* Revamp: https://workabroadhub.tech/go/whatsapp/revamp careful");
    expect(toWhatsAppText("word ".repeat(400)).length).toBeLessThanOrEqual(900);
  });
});

describe("system prompt", () => {
  const p = buildWaSystemPrompt("• CV Revamp: KES 200");
  it("forbids job/visa promises and off-site payments, and carries prices and links", () => {
    expect(p).toMatch(/NOT a recruitment agency/);
    expect(p).toMatch(/never ask the client to pay by M-Pesa to a person/);
    expect(p).toContain("CV Revamp: KES 200");
    for (const url of Object.values(WA_LINKS)) expect(p).toContain(url);
  });
});

describe("off by default", () => {
  it("is not ready without the WA_CLOUD_* settings", () => {
    expect(waCloudReady({ enabled: false, token: "", phoneNumberId: "", verifyToken: "", appSecret: "", graphVersion: "v23.0", alertEmail: "", dryRun: false })).toBe(false);
    expect(waCloudReady({ enabled: true, token: "t", phoneNumberId: "p", verifyToken: "v", appSecret: "s", graphVersion: "v23.0", alertEmail: "", dryRun: false })).toBe(true);
  });
});
