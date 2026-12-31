/**
 * WhatsApp Cloud API (Meta) — Nanjila answers WhatsApp clients 24/7.
 * 2026-12-31 (Tony: "are you able to be responding to my messages on WhatsApp,
 * especially when clients reach out … guided … correctly?").
 *
 * The business number stays in the WhatsApp Business app ("coexistence"):
 * catalogue, statuses, greeting/away messages and quick replies keep working
 * on Tony's phone. This module only answers 1-to-1 text messages.
 *
 * OFF until ALL of these are set in Render (Tony adds them himself):
 *   WA_CLOUD_ENABLED=1
 *   WA_CLOUD_TOKEN=…            (system-user access token, whatsapp_business_messaging)
 *   WA_CLOUD_PHONE_NUMBER_ID=…  (from WhatsApp Manager / Embedded Signup)
 *   WA_CLOUD_VERIFY_TOKEN=…     (any secret string; typed into the Meta webhook form)
 *   WA_CLOUD_APP_SECRET=…       (Meta app secret; signs X-Hub-Signature-256)
 * Optional:
 *   WA_CLOUD_GRAPH_VERSION=v23.0
 *   WA_CLOUD_ALERT_EMAIL=…      (who gets "a client needs a person" emails)
 *   WA_CLOUD_DRY_RUN=1          (log the reply instead of sending — for the test week)
 *
 * Webhook URL to save in the Meta app (subscribe to "messages" and
 * "smb_message_echoes"):
 *   https://workabroadhub.tech/api/webhooks/whatsapp-cloud
 *
 * Safety rules (Tony):
 *   • Prices only from the live catalogue the site charges; links only from
 *     WA_LINKS below. Never promises jobs, visas or outcomes.
 *   • Refunds, complaints, payment problems, threats, anything unclear →
 *     a person (Tony) is alerted and the bot stops in that chat.
 *   • When Tony replies from his phone, the bot stays quiet in that chat.
 */
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { pool } from "./db";

// ── Config ────────────────────────────────────────────────────────────────
export function waCloudConfig() {
  const e = process.env;
  return {
    enabled: e.WA_CLOUD_ENABLED === "1",
    token: (e.WA_CLOUD_TOKEN ?? "").trim(),
    phoneNumberId: (e.WA_CLOUD_PHONE_NUMBER_ID ?? "").trim(),
    verifyToken: (e.WA_CLOUD_VERIFY_TOKEN ?? "").trim(),
    appSecret: (e.WA_CLOUD_APP_SECRET ?? "").trim(),
    graphVersion: (e.WA_CLOUD_GRAPH_VERSION ?? "v23.0").trim(),
    alertEmail: (e.WA_CLOUD_ALERT_EMAIL ?? "").trim(),
    dryRun: e.WA_CLOUD_DRY_RUN === "1",
  };
}
export function waCloudReady(c = waCloudConfig()): boolean {
  return c.enabled && !!c.token && !!c.phoneNumberId && !!c.verifyToken && !!c.appSecret;
}

/** Tracked links (server/lib/campaign-links.ts) — the ONLY links the bot may send. */
export const WA_LINKS: Record<string, string> = {
  "All services and prices": "https://workabroadhub.tech/go/whatsapp/services",
  "CV Check (ATS score)": "https://workabroadhub.tech/go/whatsapp/cv",
  "CV Revamp": "https://workabroadhub.tech/go/whatsapp/revamp",
  "Write My CV (for a specific job)": "https://workabroadhub.tech/go/whatsapp/write-cv",
  "CV + Cover Letter Bundle": "https://workabroadhub.tech/go/whatsapp/cover-letter",
  "Motivation Letter": "https://workabroadhub.tech/go/whatsapp/motivation",
  "Statement of Purpose": "https://workabroadhub.tech/go/whatsapp/sop",
  "Job Offer Letter Check": "https://workabroadhub.tech/go/whatsapp/offer",
  "Job Scam Check": "https://workabroadhub.tech/go/whatsapp/scam-check",
  "Visa Check": "https://workabroadhub.tech/go/whatsapp/visa",
  "IELTS Result Check": "https://workabroadhub.tech/go/whatsapp/ielts",
  "Visit Visa Help (18 countries)": "https://workabroadhub.tech/go/whatsapp/visit-visa",
  "Scam Wall (free)": "https://workabroadhub.tech/go/whatsapp/scam-wall",
  "Report a scam (free)": "https://workabroadhub.tech/go/whatsapp/report",
  "Check an agency licence (free)": "https://workabroadhub.tech/go/whatsapp/agency",
};

export const HANDOFF_REPLY =
  "Thanks for letting us know. A member of the WorkAbroad Hub team will reply to you here personally as soon as possible. " +
  "If it's about a payment, please send the M-Pesa message (code and amount) so we can trace it quickly.";

export const NON_TEXT_REPLY =
  "Thanks! I can only read text messages here. Please type your question, or see all our services and prices here 👉 https://workabroadhub.tech/go/whatsapp/services";

// ── Pure helpers (unit tested) ────────────────────────────────────────────

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(appSecret, rawBody). */
export function verifyMetaSignature(rawBody: string, header: string | undefined, appSecret: string): boolean {
  if (!rawBody || !header || !appSecret || !header.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const got = header.slice(7);
  if (got.length !== expected.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(expected, "hex")); } catch { return false; }
}

export interface WaInbound { id: string; from: string; name: string | null; type: string; text: string | null; timestamp: number; phoneNumberId: string | null }
export interface WaEcho { id: string; to: string; timestamp: number; text: string | null }

/** Pull customer messages and "business replied from the app" echoes out of a webhook payload. */
export function parseWaWebhook(body: any): { inbound: WaInbound[]; echoes: WaEcho[] } {
  const inbound: WaInbound[] = [];
  const echoes: WaEcho[] = [];
  if (!body || body.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) return { inbound, echoes };
  for (const entry of body.entry) {
    for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
      const v = ch?.value ?? {};
      const pnid = v?.metadata?.phone_number_id ?? null;
      if (ch?.field === "messages") {
        const names = new Map<string, string>();
        for (const c of Array.isArray(v.contacts) ? v.contacts : []) if (c?.wa_id) names.set(String(c.wa_id), String(c?.profile?.name ?? ""));
        for (const m of Array.isArray(v.messages) ? v.messages : []) {
          if (!m?.id || !m?.from) continue;
          const text = m.type === "text" ? String(m.text?.body ?? "")
            : m.type === "button" ? String(m.button?.text ?? "")
            : m.type === "interactive" ? String(m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "")
            : null;
          inbound.push({ id: String(m.id), from: String(m.from), name: names.get(String(m.from)) || null, type: String(m.type ?? "unknown"), text: text && text.trim() ? text.trim().slice(0, 2000) : null, timestamp: Number(m.timestamp) || 0, phoneNumberId: pnid });
        }
      } else if (ch?.field === "smb_message_echoes") {
        for (const m of Array.isArray(v.message_echoes) ? v.message_echoes : []) {
          if (!m?.id || !m?.to) continue;
          echoes.push({ id: String(m.id), to: String(m.to), timestamp: Number(m.timestamp) || 0, text: m.type === "text" ? String(m.text?.body ?? "").slice(0, 2000) : null });
        }
      }
    }
  }
  return { inbound, echoes };
}

/** Messages a person must handle: money problems, complaints, threats, legal, account issues. */
const HUMAN_PATTERNS: RegExp[] = [
  /\b(refund|money back|rudisha pesa|nirudishie|reversal|reverse (the )?(payment|transaction))\b/i,
  /\b(paid|nimelipa|i have paid|i've paid|already paid)\b.*\b(not|no|haija\w*|sija\w*|bado|didn'?t|haven'?t|never|still)\b/i,
  /\b(not|didn'?t|haven'?t|never|still)\b.{0,40}\b(receive[d]?|delivered|download(ed)?|get my|got my)\b/i,
  /\b(complain|complaint|disappointed|unhappy|not happy|wrong (cv|document)|mistake in my)\b/i,
  // Accusations against US (not "is this offer a scam?", which Nanjila should answer).
  /\b(you|you people|you guys|nyinyi|workabroad\s?hub|this site)\b.{0,15}\b(are|is|r|ni)\b.{0,10}\b(scam\w*|fraud\w*|thie(f|ves)|wezi|con ?men)\b/i,
  /\b(stole|steal\w*|took|mmekula|kula)\b.{0,10}\bmy money\b/i,
  /\b(police|lawyer|advocate|court|sue|legal action|dci)\b/i,
  /\b(charged twice|double charge|deducted twice|imekatwa mara mbili)\b/i,
  /\b(delete my (data|account)|privacy|my data)\b/i,
  /\b(speak|talk|chat) (to|with) (a )?(human|person|agent|someone|tony|manager|admin)\b/i,
  // An M-Pesa receipt pasted in (codes are 10 upper-case letters/digits) = a payment query.
  /\b(?=[A-Z0-9]*\d)[A-Z0-9]{10}\b.*\b([Mm]-?[Pp][Ee][Ss][Aa]|[Cc]onfirmed)\b/,
  /\b([Mm]-?[Pp][Ee][Ss][Aa])\b.*\b(?=[A-Z0-9]*\d)[A-Z0-9]{10}\b/,
];
export function needsHuman(text: string | null | undefined): boolean {
  const t = String(text ?? "");
  return HUMAN_PATTERNS.some((r) => r.test(t));
}

/** Only links from WA_LINKS survive; anything else is replaced with the services page. */
export function keepOnlyAllowedLinks(reply: string): string {
  const allowed = new Set(Object.values(WA_LINKS));
  return reply.replace(/https?:\/\/[^\s)\]]+/gi, (u) => {
    const clean = u.replace(/[.,!?;:]+$/, "");
    const tail = u.slice(clean.length);
    return (allowed.has(clean) ? clean : WA_LINKS["All services and prices"]) + tail;
  });
}

/** WhatsApp text: no markdown links, no headings, max ~900 chars. */
export function toWhatsAppText(reply: string): string {
  let t = String(reply ?? "")
    .replace(/\[(red|green|amber)\]|\[\/(red|green|amber)\]/gi, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1: $2")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .trim();
  if (t.length > 900) t = t.slice(0, 880).replace(/\s+\S*$/, "") + "…";
  return t;
}

export function buildWaSystemPrompt(catalogue: string): string {
  const links = Object.entries(WA_LINKS).map(([k, v]) => `• ${k}: ${v}`).join("\n");
  return `You are Nanjila, WorkAbroad Hub's assistant, replying to a client on WhatsApp.
WorkAbroad Hub (workabroadhub.tech) helps Kenyans work abroad SAFELY: CV checks and writing, scam checks for job offers, visas, job adverts and IELTS results, and visit-visa guidance. Payment is on the website by M-Pesa or card.

STRICT RULES
1. WorkAbroad Hub is NOT a recruitment agency. It does not sell, find or guarantee jobs or visas. Never promise a job, visa, approval or outcome.
2. Only quote prices that appear in the PRICE LIST below, exactly. If a price isn't listed, say you'll check and send the "All services and prices" link.
3. Only send links from the LINKS list below, copied exactly. One link per reply is best, at most two.
4. All services are done on the website — never ask the client to pay by M-Pesa to a person, number or till in this chat, and never ask for passwords, PINs or ID numbers.
5. Be short: 1–4 short sentences, WhatsApp style, warm and professional. Reply in the client's language (English or Kiswahili). No markdown headings or tables.
6. For immigration rules, say they must confirm on the official government site; give no legal advice.
7. If you don't know, or the question is about a specific order, payment or refund, say a team member will reply here personally.
8. Never invent facts about the client, their CV, or past orders.

HOW TO GUIDE
• "I need a CV" → ask if they have one: yes → CV Revamp (or CV Check first); no → Write My CV.
• Job offer / agent asking for money → Job Offer Letter Check or Job Scam Check, and the free Scam Wall.
• Visa document → Visa Check. Planning a visit → Visit Visa Help.
• "How do I pay?" → open the link, fill the form, pay by M-Pesa (a prompt comes to your phone) or card; the result shows on the page.

PRICE LIST (live from the site)
${catalogue}

LINKS (the only ones you may send)
${links}`;
}

// ── Storage (self-creating, like lib/cv-fingerprint.ts) ──────────────────
let schemaReady = false;
async function ensureSchema(): Promise<void> {
  if (schemaReady) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS wa_cloud_events (
      id          TEXT PRIMARY KEY,
      contact     TEXT NOT NULL,
      direction   TEXT NOT NULL,      -- in | bot | human
      kind        TEXT NOT NULL,      -- text | non_text | handoff | echo
      body        TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_wa_cloud_events_contact ON wa_cloud_events (contact, created_at DESC)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS wa_cloud_contacts (
      contact          TEXT PRIMARY KEY,
      name             TEXT,
      human_until      TIMESTAMPTZ,   -- bot stays quiet until then (Tony replied from his phone)
      needs_human      BOOLEAN NOT NULL DEFAULT FALSE,
      bot_replies_today INTEGER NOT NULL DEFAULT 0,
      day              DATE,
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  schemaReady = true;
}

const HUMAN_QUIET_HOURS = 4;
const MAX_BOT_REPLIES_PER_DAY = 25;

async function recordEvent(id: string, contact: string, direction: string, kind: string, body: string | null): Promise<boolean> {
  const r = await pool.query(`INSERT INTO wa_cloud_events (id, contact, direction, kind, body) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING RETURNING id`, [id, contact, direction, kind, body]);
  return r.rowCount === 1;
}

// ── Sending ───────────────────────────────────────────────────────────────
export async function sendWaText(to: string, body: string): Promise<string | null> {
  const c = waCloudConfig();
  if (c.dryRun) { console.log(`[wa-cloud] DRY RUN → ${to.slice(0, 5)}…: ${body.slice(0, 160)}`); return `dry-${Date.now()}`; }
  const r = await fetch(`https://graph.facebook.com/${c.graphVersion}/${c.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body, preview_url: true } }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(`[wa-cloud] send failed ${r.status}:`, j?.error?.message ?? ""); return null; }
  return j?.messages?.[0]?.id ?? null;
}

async function alertTeam(contact: string, name: string | null, text: string): Promise<void> {
  const to = waCloudConfig().alertEmail;
  if (!to) return;
  try {
    const { sendEmail } = await import("./email");
    const masked = contact.length > 6 ? `${contact.slice(0, 6)}…${contact.slice(-2)}` : contact;
    const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]!));
    await sendEmail({
      to,
      subject: `WhatsApp: a client needs a person (${name || masked})`,
      html: `<p>Nanjila handed this WhatsApp chat to you and will stay quiet in it until you reply from the WhatsApp Business app.</p><p><b>Client:</b> ${esc(name || "")} (+${esc(contact)})</p><p><b>Message:</b><br>${esc(text).slice(0, 1500)}</p>`,
    });
  } catch (e: any) { console.warn("[wa-cloud] alert email failed:", e?.message); }
}

// ── Reply generation ──────────────────────────────────────────────────────
async function generateReply(contact: string, text: string): Promise<string> {
  const { getPriceCatalogue, formatCatalogueForPrompt } = await import("./ai/nanjila-catalogue");
  const { sanitizeReply } = await import("./ai/price-sanitizer");
  const { openai } = await import("./lib/openai");
  const catalogue = formatCatalogueForPrompt(await getPriceCatalogue());
  const { rows } = await pool.query<{ direction: string; body: string | null }>(
    `SELECT direction, body FROM wa_cloud_events WHERE contact = $1 AND body IS NOT NULL AND created_at > NOW() - INTERVAL '2 days' ORDER BY created_at DESC LIMIT 8`, [contact]);
  const history = rows.reverse().slice(0, -1).map((r) => ({ role: (r.direction === "in" ? "user" : "assistant") as "user" | "assistant", content: String(r.body).slice(0, 800) }));
  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.3,
    max_tokens: 300,
    messages: [{ role: "system", content: buildWaSystemPrompt(catalogue) }, ...history, { role: "user", content: text }],
  });
  const raw = completion.choices[0]?.message?.content?.trim() || "";
  if (!raw) return `Thanks for your message! See all our services and prices here 👉 ${WA_LINKS["All services and prices"]}`;
  return toWhatsAppText(keepOnlyAllowedLinks(await sanitizeReply(raw)));
}

// ── Webhook processing ────────────────────────────────────────────────────
export async function handleWaWebhook(body: any): Promise<void> {
  const c = waCloudConfig();
  await ensureSchema();
  const { inbound, echoes } = parseWaWebhook(body);

  // Tony replied from the app → the bot steps back in that chat.
  for (const e of echoes) {
    if (!(await recordEvent(e.id, e.to, "human", "echo", e.text))) continue;
    await pool.query(
      `INSERT INTO wa_cloud_contacts (contact, human_until, needs_human, updated_at) VALUES ($1, NOW() + ($2::int * INTERVAL '1 hour'), FALSE, NOW())
       ON CONFLICT (contact) DO UPDATE SET human_until = NOW() + ($2::int * INTERVAL '1 hour'), needs_human = FALSE, updated_at = NOW()`,
      [e.to, HUMAN_QUIET_HOURS]);
  }

  for (const m of inbound) {
    if (m.phoneNumberId && c.phoneNumberId && m.phoneNumberId !== c.phoneNumberId) continue;
    if (!(await recordEvent(m.id, m.from, "in", m.text ? "text" : "non_text", m.text))) continue; // duplicate delivery
    const { rows: [ct] } = await pool.query<{ human_until: Date | null; needs_human: boolean; bot_replies_today: number; day: string | null }>(
      `INSERT INTO wa_cloud_contacts (contact, name, day, updated_at) VALUES ($1, $2, CURRENT_DATE, NOW())
       ON CONFLICT (contact) DO UPDATE SET name = COALESCE(EXCLUDED.name, wa_cloud_contacts.name),
         bot_replies_today = CASE WHEN wa_cloud_contacts.day = CURRENT_DATE THEN wa_cloud_contacts.bot_replies_today ELSE 0 END,
         day = CURRENT_DATE, updated_at = NOW()
       RETURNING human_until, needs_human, bot_replies_today, day`, [m.from, m.name]);
    if (ct?.needs_human) continue;                                         // waiting for Tony
    if (ct?.human_until && new Date(ct.human_until) > new Date()) continue; // Tony is chatting
    if ((ct?.bot_replies_today ?? 0) >= MAX_BOT_REPLIES_PER_DAY) continue;  // loop / spam guard

    let reply: string;
    let kind = "text";
    if (!m.text) {
      reply = NON_TEXT_REPLY; kind = "non_text";
    } else if (needsHuman(m.text)) {
      reply = HANDOFF_REPLY; kind = "handoff";
      await pool.query(`UPDATE wa_cloud_contacts SET needs_human = TRUE, updated_at = NOW() WHERE contact = $1`, [m.from]);
      void alertTeam(m.from, m.name, m.text);
    } else {
      try { reply = await generateReply(m.from, m.text); }
      catch (e: any) {
        console.error("[wa-cloud] reply generation failed:", e?.message);
        reply = HANDOFF_REPLY; kind = "handoff";
        await pool.query(`UPDATE wa_cloud_contacts SET needs_human = TRUE, updated_at = NOW() WHERE contact = $1`, [m.from]);
        void alertTeam(m.from, m.name, m.text);
      }
    }
    const sentId = await sendWaText(m.from, reply);
    if (sentId) {
      await recordEvent(sentId, m.from, "bot", kind, reply);
      await pool.query(`UPDATE wa_cloud_contacts SET bot_replies_today = bot_replies_today + 1, updated_at = NOW() WHERE contact = $1`, [m.from]);
    }
  }
}

export function registerWhatsAppCloud(app: Express): void {
  // Meta's one-time verification handshake.
  app.get("/api/webhooks/whatsapp-cloud", (req: Request, res: Response) => {
    const c = waCloudConfig();
    if (!c.verifyToken) return res.sendStatus(404);
    if (req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === c.verifyToken) {
      return res.status(200).type("text/plain").send(String(req.query["hub.challenge"] ?? ""));
    }
    return res.sendStatus(403);
  });

  app.post("/api/webhooks/whatsapp-cloud", (req: Request, res: Response) => {
    const c = waCloudConfig();
    if (!waCloudReady(c)) return res.sendStatus(404);
    const raw: string = (req as any).rawBody ?? "";
    if (!verifyMetaSignature(raw, req.headers["x-hub-signature-256"] as string | undefined, c.appSecret)) return res.sendStatus(401);
    res.sendStatus(200); // Meta retries anything slower than a few seconds — answer first, work after.
    handleWaWebhook(req.body).catch((e: any) => console.error("[wa-cloud] webhook processing failed:", e?.message));
  });

  console.log(`[wa-cloud] webhook registered (${waCloudReady() ? "ON" : "off — set WA_CLOUD_* in Render to enable"})`);
}
