/**
 * paystack.ts — Paystack (Kenya) for the paid checks: Airtel Money, local
 * Visa/Mastercard, PesaLink bank transfer, Apple Pay / Google Pay.
 *
 * 2026-12-22 (Tony: "what other method of payment can we add?" → Paystack).
 * OFF unless PAYSTACK_ENABLED=1 and PAYSTACK_SECRET_KEY are set on Render, so
 * nothing changes for customers until the Paystack account is approved.
 *
 * Flow (per Paystack's own docs):
 *   1. Server initializes the transaction with the TRUSTED price (KES × 100,
 *      Paystack amounts are in the currency's subunit) → authorization_url.
 *   2. Customer pays on Paystack Checkout, comes back to callback_url.
 *   3. Server verifies the reference with Paystack (status "success", KES,
 *      amount ≥ price) before marking the payment completed.
 *   4. The charge.success webhook does the same, so closing the tab is safe.
 *
 * Env:
 *   PAYSTACK_ENABLED=1
 *   PAYSTACK_SECRET_KEY=sk_test_… / sk_live_…   (server only — never in the client)
 *   PAYSTACK_WEBHOOK_SECRET=whsec_…              (optional; signs "Paystack-Signature")
 * Webhook URL to save in the Paystack dashboard:
 *   https://workabroadhub.tech/api/webhooks/paystack
 */
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { pool } from "./db";

const API = "https://api.paystack.co";

export function isPaystackConfigured(): boolean {
  return process.env.PAYSTACK_ENABLED === "1" && !!process.env.PAYSTACK_SECRET_KEY;
}

async function call(path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<any> {
  const res = await fetch(`${API}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.status !== true) {
    throw new Error(`Paystack ${init.method} ${path} failed: ${res.status} ${String(data?.message ?? "").slice(0, 200)}`);
  }
  return data.data;
}

/** Start a Paystack Checkout for an exact KES amount. `reference` = our payments.id. */
export async function initializePaystack(opts: {
  amountKes: number;
  email: string;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
}): Promise<{ authorizationUrl: string; reference: string }> {
  const d = await call("/transaction/initialize", {
    method: "POST",
    body: {
      amount: String(Math.round(opts.amountKes * 100)),
      currency: "KES",
      email: opts.email,
      reference: opts.reference,
      callback_url: opts.callbackUrl,
      metadata: JSON.stringify(opts.metadata ?? {}),
    },
  });
  return { authorizationUrl: String(d.authorization_url), reference: String(d.reference) };
}

export type PaystackVerification = {
  paid: boolean;
  status: string;
  amountKes: number;
  currency: string;
  channel: string | null;
  transactionId: string | null;
};

export async function verifyPaystack(reference: string): Promise<PaystackVerification> {
  const d = await call(`/transaction/verify/${encodeURIComponent(reference)}`, { method: "GET" });
  return {
    paid: d?.status === "success",
    status: String(d?.status ?? "unknown"),
    amountKes: Number(d?.amount ?? 0) / 100,
    currency: String(d?.currency ?? ""),
    channel: d?.channel ? String(d.channel) : null,
    transactionId: d?.id != null ? String(d.id) : null,
  };
}

/**
 * Webhook signature check (Paystack docs, "Verify webhook signatures"):
 *  - "Paystack-Signature: t=<unix>,v1=<kid>:<hex>" = HMAC-SHA512 over `${t}.${rawBody}`
 *    keyed with PAYSTACK_WEBHOOK_SECRET (whsec_…), ±300 s;
 *  - otherwise the deprecated "X-Paystack-Signature" = HMAC-SHA512 of the raw
 *    body keyed with the secret key.
 */
export function verifyPaystackWebhook(rawBody: string, headers: Record<string, any>, now = Math.floor(Date.now() / 1000)): boolean {
  const raw = Buffer.from(rawBody ?? "", "utf8");
  const newHeader = headers["paystack-signature"];
  const whsec = process.env.PAYSTACK_WEBHOOK_SECRET;
  if (typeof newHeader === "string" && whsec) {
    let t: number | null = null;
    const sigs: string[] = [];
    for (const part of newHeader.split(",")) {
      const i = part.indexOf("=");
      if (i === -1) continue;
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      if (k === "t" && /^[0-9]+$/.test(v)) t = Number(v);
      else if (k === "v1") { const j = v.indexOf(":"); if (j !== -1) sigs.push(v.slice(j + 1)); }
    }
    if (t === null || !sigs.length || Math.abs(now - t) > 300) return false;
    const expected = crypto.createHmac("sha512", whsec).update(`${t}.`).update(raw).digest();
    return sigs.some((h) => /^[0-9a-f]{128}$/.test(h) && crypto.timingSafeEqual(expected, Buffer.from(h, "hex")));
  }
  const legacy = headers["x-paystack-signature"];
  const sk = process.env.PAYSTACK_SECRET_KEY;
  if (typeof legacy === "string" && sk && /^[0-9a-f]{128}$/.test(legacy)) {
    const expected = crypto.createHmac("sha512", sk).update(raw).digest();
    return crypto.timingSafeEqual(expected, Buffer.from(legacy, "hex"));
  }
  return false;
}

/**
 * Mark a pending Paystack payment completed — only if Paystack itself says it
 * was paid in KES for at least the amount we asked for. Idempotent.
 */
export async function completePaystackPayment(paymentId: string, source: "client" | "webhook"): Promise<{ paid: boolean; message?: string }> {
  const { rows } = await pool.query<{ id: string; amount: number; status: string; method: string }>(
    `SELECT id, amount, status, method FROM payments WHERE id::text = $1`,
    [paymentId],
  );
  const p = rows[0];
  if (!p || p.method !== "paystack") return { paid: false, message: "Payment not found." };
  if (p.status === "completed" || p.status === "success") return { paid: true };
  const v = await verifyPaystack(paymentId);
  if (!v.paid) {
    if (["failed", "abandoned", "reversed"].includes(v.status)) {
      await pool.query(`UPDATE payments SET status = 'failed', fail_reason = $2, updated_at = NOW() WHERE id = $1 AND status = 'pending'`, [p.id, `paystack_${v.status}`]);
    }
    return { paid: false, message: v.status === "abandoned" ? "The payment wasn't completed." : `Payment ${v.status}.` };
  }
  if (v.currency !== "KES" || v.amountKes + 0.001 < Number(p.amount)) {
    console.error(`[Paystack] AMOUNT/CURRENCY MISMATCH payment=${p.id} expected KES ${p.amount} got ${v.currency} ${v.amountKes}`);
    await pool.query(`UPDATE payments SET needs_review = true, fail_reason = 'paystack_amount_mismatch', updated_at = NOW() WHERE id = $1`, [p.id]);
    return { paid: false, message: "The amount paid didn't match. Our team will check it." };
  }
  const { rows: claimed } = await pool.query(
    `UPDATE payments SET status = 'completed', processed = true, processed_at = NOW(),
            transaction_ref = $2, payment_source = $3, updated_at = NOW()
      WHERE id = $1 AND status = 'pending' RETURNING id`,
    [p.id, v.transactionId, `paystack_${v.channel ?? "unknown"}`],
  );
  console.info(`[Payment][COMPLETE] Paystack ${claimed[0] ? "" : "(already) "}| paymentId=${p.id} | KES=${v.amountKes} | channel=${v.channel} | source=${source}`);
  return { paid: true };
}

export function registerPaystackWebhook(app: Express): void {
  // Under /api/webhooks/ so server/index.ts keeps the raw body for the signature.
  app.post("/api/webhooks/paystack", async (req: Request, res: Response) => {
    const raw: string = (req as any).rawBody ?? "";
    if (!verifyPaystackWebhook(raw, req.headers as any)) return res.sendStatus(401);
    res.sendStatus(200); // acknowledge first, then process (Paystack docs)
    try {
      const evt = JSON.parse(raw);
      if (evt?.event !== "charge.success") return;
      const ref = String(evt?.data?.reference ?? "");
      if (ref) await completePaystackPayment(ref, "webhook");
    } catch (err: any) {
      console.error("[Paystack] webhook processing failed:", err?.message);
    }
  });
}
