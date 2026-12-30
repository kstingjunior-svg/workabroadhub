/**
 * CV check → revenue funnel (2026-11-30, Tony's CV-conversion brief).
 *
 * - Every free ATS check gets a cv_checks row. The uploaded file is kept for
 *   7 days so "Revamp my CV" can reuse it without a second upload.
 * - Access to a stored CV needs a "cvRef" = `${checkId}.${secret}`. Only the
 *   browser that uploaded the CV ever sees the secret; we store sha256(secret).
 * - Funnel events go to cv_funnel_events. Payments, delivery and revenue are
 *   NEVER stored here — the admin report reads the real order/payment tables.
 * - Reminders are consent-only (Part 8): email works today; WhatsApp is sent
 *   only when CV_REMINDER_WHATSAPP=on (production currently uses Twilio's
 *   sandbox sender, which cannot reach normal customers).
 */
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { pool } from "../db";
import { bandFor, categorizeFindings, type Variant } from "@shared/cv-score-bands";

const BASE = (process.env.APP_URL || "https://workabroadhub.tech").replace(/\/$/, "");
const FILE_TTL_DAYS = 7;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function hashIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  return sha(`${process.env.SESSION_SECRET ?? "wah"}|ip|${ip}`).slice(0, 32);
}

/** A/B assignment. CV_AB_TEST=off → everyone sees variant A (the brief's copy). */
export function assignVariant(): Variant {
  if ((process.env.CV_AB_TEST ?? "on").toLowerCase() === "off") return "A";
  return Math.random() < 0.5 ? "A" : "B";
}

export function parseRef(ref: unknown): { id: string; secret: string } | null {
  const s = String(ref ?? "").trim();
  if (/^r_[A-Za-z0-9_-]{20,80}$/.test(s)) return { id: "", secret: s }; // reminder resume token
  const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{20,80})$/.exec(s);
  return m ? { id: m[1], secret: m[2] } : null;
}

function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function createCheck(args: {
  id: string;
  file: { buffer: Buffer; mimetype?: string; originalname?: string; size?: number } | null;
  userId?: string | null;
  visitorId?: string | null;
  ip?: string | null;
}): Promise<{ cvRef: string; variant: Variant }> {
  const secret = randomBytes(24).toString("base64url");
  const variant = assignVariant();
  const visitor = String(args.visitorId ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || null;
  await pool.query(
    `INSERT INTO cv_checks (id, ref_hash, user_id, visitor_id, ip_hash, file_data, file_mime, file_name, file_size, file_expires_at, variant)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, NOW() + ($10 || ' days')::interval, $11)`,
    [
      args.id, sha(secret), args.userId ?? null, visitor, hashIp(args.ip),
      args.file?.buffer ?? null,
      (args.file?.mimetype || "application/octet-stream").slice(0, 120),
      (args.file?.originalname || "cv").slice(0, 255),
      args.file?.size ?? args.file?.buffer?.length ?? null,
      String(FILE_TTL_DAYS), variant,
    ],
  );
  return { cvRef: `${args.id}.${secret}`, variant };
}

/** Load a check by ref, verifying the secret. Null when unknown / wrong secret. */
export async function getCheckByRef(ref: unknown, opts: { withFile?: boolean } = {}): Promise<any | null> {
  const p = parseRef(ref);
  if (!p) return null;
  const cols = `id, ref_hash, user_id, status, score, band, findings, issues_count, variant, delivered_cv, revamp_order_id,
                file_name, file_mime, file_size, file_expires_at, (file_data IS NOT NULL AND file_expires_at > NOW()) AS has_file,
                reminder_consent_at, reminder_opt_out_at, created_at${opts.withFile ? ", file_data" : ""}`;
  if (!p.id) {
    // Reminder link: bearer resume token (sent only to the address that opted in).
    const { rows } = await pool.query(`SELECT ${cols} FROM cv_checks WHERE resume_token = $1 AND reminder_opt_out_at IS NULL`, [p.secret]);
    return rows[0] ?? null;
  }
  const { rows } = await pool.query(`SELECT ${cols} FROM cv_checks WHERE id = $1`, [p.id]);
  const row = rows[0];
  if (!row || !safeEq(row.ref_hash, sha(p.secret))) return null;
  return row;
}

export async function loadFileForRef(ref: unknown): Promise<{ buffer: Buffer; mimetype: string; originalname: string; checkId: string } | null> {
  const row = await getCheckByRef(ref, { withFile: true });
  if (!row || !row.has_file || !row.file_data) return null;
  return { buffer: Buffer.from(row.file_data), mimetype: row.file_mime, originalname: row.file_name, checkId: row.id };
}

/** Called when the ATS analysis finishes. Stores score, band and honest findings. */
export async function finalizeCheck(id: string, ai: { score?: number; weaknesses?: unknown; missingKeywords?: unknown }, opts: { deliveredCv?: boolean; userId?: string | null } = {}): Promise<{ band: string; findings: any[]; issuesCount: number; variant: Variant } | null> {
  const score = Math.max(0, Math.min(100, Math.round(Number(ai.score) || 0)));
  const band = bandFor(score).key;
  // 2026-12-30 (Tony): a CV we revamped is not re-listed as "N issues" — its
  // fixes are shown instead; any further ideas are optional polish.
  const { findings, issuesCount } = opts.deliveredCv
    ? { findings: [] as any[], issuesCount: 0 }
    : categorizeFindings(ai.weaknesses, ai.missingKeywords);
  const { rows } = await pool.query(
    `UPDATE cv_checks SET status='done', score=$2, band=$3, findings=$4, issues_count=$5, delivered_cv=$6,
            user_id = COALESCE(user_id, $7), updated_at=NOW()
      WHERE id=$1 RETURNING variant`,
    [id, score, band, JSON.stringify(findings), issuesCount, !!opts.deliveredCv, opts.userId ?? null],
  );
  if (!rows[0]) return null;
  const variant = (rows[0].variant === "B" ? "B" : "A") as Variant;
  await recordEvent(id, "check_completed", { score }).catch(() => {});
  return { band, findings, issuesCount, variant };
}

export async function markCheckError(id: string): Promise<void> {
  await pool.query(`UPDATE cv_checks SET status='error', updated_at=NOW() WHERE id=$1`, [id]).catch(() => {});
}

export const CLIENT_EVENTS = new Set([
  "recommendation_shown", "revamp_click", "secondary_click", "cover_letter_click",
  "benefits_viewed", "reminder_click",
]);
const ONCE_PER_CHECK = new Set(["check_completed", "recommendation_shown", "benefits_viewed", "checkout_started", "reminder_optin"]);

export async function recordEvent(checkId: string, event: string, meta: Record<string, unknown> = {}): Promise<boolean> {
  if (ONCE_PER_CHECK.has(event)) {
    const { rows } = await pool.query(`SELECT 1 FROM cv_funnel_events WHERE check_id=$1 AND event=$2 LIMIT 1`, [checkId, event]);
    if (rows[0]) return false;
  }
  const safeMeta = JSON.stringify(meta ?? {}).slice(0, 2000);
  await pool.query(
    `INSERT INTO cv_funnel_events (check_id, event, variant, band, meta)
     SELECT id, $2, variant, band, $3::jsonb FROM cv_checks WHERE id = $1`,
    [checkId, event.slice(0, 40), safeMeta],
  );
  return true;
}

/** Order created from a stored CV → remember it (attribution) + funnel event. */
export async function linkOrder(checkId: string, orderId: string): Promise<void> {
  await pool.query(`UPDATE cv_checks SET revamp_order_id=$2, updated_at=NOW() WHERE id=$1`, [checkId, orderId]);
  await recordEvent(checkId, "checkout_started", { orderId }).catch(() => {});
}

/** Revamp link used in reminders — reopens the order page with the stored CV. */
function revampLink(resumeToken: string, reminderNo: number): string {
  return `${BASE}/services/order/cv_fix_lite?cvRef=${encodeURIComponent(resumeToken)}&from=reminder${reminderNo + 1}`;
}

// ── Reminders (Part 8) ────────────────────────────────────────────────────────
export function normalizeKePhone(raw: string): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (/^0[17]\d{8}$/.test(d)) return "254" + d.slice(1);
  if (/^[17]\d{8}$/.test(d)) return "254" + d;
  if (/^254[17]\d{8}$/.test(d)) return d;
  return null;
}

export function whatsappRemindersEnabled(): boolean {
  return (process.env.CV_REMINDER_WHATSAPP ?? "off").toLowerCase() === "on";
}

const REMINDER_COPY = [
  { // 0 — immediate, right after opt-in
    subject: "Your CV check result — fix it in 3 minutes",
    line: (score: number, n: number) => `Your CV scored ${score}/100${n ? ` and we found ${n} thing${n === 1 ? "" : "s"} to fix` : ""}. When you're ready, we can revamp it for KES 200 — no need to upload it again.`,
  },
  { // 1 — after 24 h
    subject: "Still want to fix your CV?",
    line: (score: number) => `Yesterday your CV scored ${score}/100. Your revamp is still one tap away — KES 200, delivered in about 3 minutes as Word + PDF.`,
  },
  { // 2 — final, after 3 days
    subject: "Last reminder: your saved CV is deleted soon",
    line: () => `This is our last reminder. We keep your uploaded CV for 7 days so you don't have to upload it again — after that it's deleted for your privacy.`,
  },
];

async function sendReminder(row: any, n: number): Promise<boolean> {
  const copy = REMINDER_COPY[n];
  const link = revampLink(row.resume_token, n);
  const unsub = `${BASE}/api/cv-funnel/unsubscribe/${row.unsubscribe_token}`;
  let sent = false;
  if (row.reminder_email) {
    try {
      const { sendEmail } = await import("../email");
      const r = await sendEmail({
        to: row.reminder_email,
        subject: copy.subject,
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#0f172a">
          <p>Hi,</p><p>${copy.line(row.score ?? 0, row.issues_count ?? 0)}</p>
          <p><a href="${link}" style="display:inline-block;background:#059669;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Revamp my CV — KES 200</a></p>
          <p style="font-size:12px;color:#64748b">You asked us to remind you about your CV check on WorkAbroad Hub. <a href="${unsub}">Stop these reminders</a>.</p></div>`,
        text: `${copy.line(row.score ?? 0, row.issues_count ?? 0)}\n\nRevamp my CV: ${link}\n\nStop these reminders: ${unsub}`,
      });
      sent = sent || !!(r as any)?.success;
    } catch (e: any) { console.warn("[cv-funnel] reminder email failed:", e?.message); }
  }
  if (row.reminder_phone && whatsappRemindersEnabled()) {
    try {
      const { sendWhatsApp } = await import("../services/whatsapp");
      await sendWhatsApp(row.reminder_phone, `${copy.line(row.score ?? 0, row.issues_count ?? 0)}\n\nRevamp my CV: ${link}\n\nReply STOP or open ${unsub} to stop reminders.`);
      sent = true;
    } catch (e: any) { console.warn("[cv-funnel] reminder WhatsApp failed:", e?.message); }
  }
  if (sent) {
    await pool.query(`UPDATE cv_checks SET reminders_sent = $2, last_reminder_at = NOW(), updated_at = NOW() WHERE id = $1`, [row.id, n + 1]);
    await recordEvent(row.id, "reminder_sent", { n: n + 1 }).catch(() => {});
  }
  return sent;
}

export async function optInReminders(ref: unknown, input: { phone?: string; email?: string; consent?: boolean }): Promise<{ ok: boolean; message: string }> {
  if (input.consent !== true) return { ok: false, message: "Please tick the box to agree to reminders." };
  const row = await getCheckByRef(ref);
  if (!row) return { ok: false, message: "We couldn't find your CV check. Please run it again." };
  if (row.reminder_consent_at && !row.reminder_opt_out_at) return { ok: true, message: "You're already set up for reminders." };
  const email = String(input.email ?? "").trim().toLowerCase();
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 255;
  const phone = input.phone ? normalizeKePhone(input.phone) : null;
  if (!emailOk && !phone) return { ok: false, message: "Enter a valid email address or Kenyan WhatsApp number." };
  const token = randomBytes(24).toString("base64url");
  const resume = "r_" + randomBytes(24).toString("base64url");
  const { rows } = await pool.query(
    `UPDATE cv_checks SET reminder_email=$2, reminder_phone=$3, reminder_consent_at=NOW(), reminder_opt_out_at=NULL,
            reminders_sent=0, unsubscribe_token=$4, resume_token=$5, updated_at=NOW()
      WHERE id=$1 RETURNING id, score, issues_count, reminder_email, reminder_phone, unsubscribe_token, resume_token`,
    [row.id, emailOk ? email : null, phone, token, resume],
  );
  await recordEvent(row.id, "reminder_optin", { email: emailOk, whatsapp: !!phone }).catch(() => {});
  // Immediate follow-up (reminder #1). Skipped if they already bought.
  if (!(await hasPaidRevamp(row.id))) await sendReminder(rows[0], 0).catch(() => {});
  const wNote = phone && !whatsappRemindersEnabled() && !emailOk ? " (WhatsApp reminders start once our WhatsApp line is live.)" : "";
  return { ok: true, message: `Done — we'll remind you about your CV.${wNote}` };
}

export async function optOutByToken(token: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return false;
  const { rowCount } = await pool.query(
    `UPDATE cv_checks SET reminder_opt_out_at = NOW(), updated_at = NOW() WHERE unsubscribe_token = $1 AND reminder_opt_out_at IS NULL`,
    [token],
  );
  return (rowCount ?? 0) > 0;
}

async function hasPaidRevamp(checkId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM cv_checks c JOIN service_orders o ON o.id::text = c.revamp_order_id
      WHERE c.id = $1 AND o.paid_at IS NOT NULL LIMIT 1`,
    [checkId],
  );
  return !!rows[0];
}

/** Sends reminder #2 (24 h) and #3 (3 days). Stops after #3, on purchase or opt-out. */
export async function runReminderSweep(): Promise<{ sent: number }> {
  const { rows } = await pool.query(
    `SELECT c.id, c.score, c.issues_count, c.reminder_email, c.reminder_phone, c.unsubscribe_token, c.resume_token, c.reminders_sent
       FROM cv_checks c
      WHERE c.reminder_consent_at IS NOT NULL AND c.reminder_opt_out_at IS NULL
        AND c.reminders_sent BETWEEN 1 AND 2
        AND ((c.reminders_sent = 1 AND c.reminder_consent_at < NOW() - INTERVAL '24 hours')
          OR (c.reminders_sent = 2 AND c.reminder_consent_at < NOW() - INTERVAL '3 days'))
        AND c.created_at > NOW() - INTERVAL '8 days'
        AND NOT EXISTS (SELECT 1 FROM service_orders o WHERE o.id::text = c.revamp_order_id AND o.paid_at IS NOT NULL)
      LIMIT 200`,
  );
  let sent = 0;
  for (const r of rows) if (await sendReminder(r, r.reminders_sent)) sent++;
  return { sent };
}

/** Wipes stored CV files past their 7-day window (analytics rows stay). */
export async function runFileCleanup(): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE cv_checks SET file_data = NULL, updated_at = NOW() WHERE file_data IS NOT NULL AND file_expires_at < NOW()`,
  );
  return rowCount ?? 0;
}

let started = false;
export function startCvFunnelJobs(): void {
  if (started) return;
  if (process.env.NODE_ENV !== "production" && process.env.CV_FUNNEL_JOBS !== "on") return;
  started = true;
  const tick = async () => {
    try {
      const wiped = await runFileCleanup();
      const { sent } = await runReminderSweep();
      if (wiped || sent) console.log(`[cv-funnel] cleanup wiped=${wiped} reminders sent=${sent}`);
    } catch (e: any) { console.warn("[cv-funnel] sweep failed:", e?.message); }
  };
  setTimeout(tick, 2 * 60 * 1000).unref?.();
  setInterval(tick, 15 * 60 * 1000).unref?.();
}
