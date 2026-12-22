// ─────────────────────────────────────────────────────────────────────────────
// tool-pay.ts — KES 100 pay-per-scan for the verification tools.
//
// 2026-09 (Tony's monetisation directive): the AI verification tools are no
// longer free. Every scan of the four paid tools costs KES 100, paid via
// M-Pesa STK push, one payment = exactly ONE scan. The ATS CV checker stays
// free (top-of-funnel), and browsing (jobs, templates) stays free.
//
//   Paid tools:  offer_check  · visa_check · ielts_verify · job_scam_check
//
// FLOW
//   1. POST /api/tools/pay { tool, phone }  → creates a payments row
//      (service_id = "tool_<tool>", amount = 100) and fires the STK push
//      with AccountReference = paymentId, so the existing unified callback
//      (/api/payments/mpesa/callback) marks it success — a fast-path branch
//      there skips the plan/service pipeline for isToolScan payments.
//   2. Client polls GET /api/tools/pay/:id/status until "success".
//   3. Client calls the tool endpoint with header  x-scan-token: <paymentId>.
//      requireToolCredit() consumes the credit ATOMICALLY (single UPDATE with
//      a WHERE guard), so one payment can never fund two scans — even two
//      parallel requests racing with the same token.
//
// SECURITY
//   · Price is hard-coded server-side; the client never sends an amount.
//   · The credit is bound to the tool it was bought for (service_id match),
//     so an offer-check credit can't be spent on a visa scan.
//   · Consumption is a compare-and-set UPDATE … WHERE delivery_status IS
//     DISTINCT FROM 'consumed' RETURNING — first request wins, second gets
//     402 CREDIT_ALREADY_USED.
//   · Status endpoint only ever exposes tool-scan payment rows (service_id
//     LIKE 'tool_%'), never plan or service payments.
// ─────────────────────────────────────────────────────────────────────────────

import type { Express, Request, Response, NextFunction } from "express";
import { pool } from "../db";
import { storage } from "../storage";
import { stkPush } from "../mpesa";
import { registerPaystackWebhook } from "../paystack";

// 2026-11 (Tony): KES 100 → KES 300 per check, on M-Pesa AND PayPal.
export const TOOL_SCAN_PRICE_KES = 300;
// Credits already bought at the old KES 100 price stay valid.
const TOOL_SCAN_MIN_ACCEPTED_KES = 100;

// 2026-12-09 (Tony): the ATS CV check is no longer free — KES 50 per check
// (each check costs us roughly KES 4–8 in GPT-4o usage). Tools listed here
// override the default per-check price above.
export const TOOL_PRICES_KES: Record<string, number> = {
  ats_check: 50,
};
export function toolPriceKes(tool: string): number {
  return TOOL_PRICES_KES[tool] ?? TOOL_SCAN_PRICE_KES;
}
function minAcceptedKes(tool: string): number {
  return tool in TOOL_PRICES_KES ? toolPriceKes(tool) : TOOL_SCAN_MIN_ACCEPTED_KES;
}

export const PAID_TOOLS: Record<string, string> = {
  offer_check:    "Offer Letter Screening",
  visa_check:     "Visa Screening",
  ielts_verify:   "IELTS Verification",
  job_scam_check: "Job Scam Check",
  ats_check:      "ATS CV Check",
};
export type PaidTool = keyof typeof PAID_TOOLS;

/** 07XXXXXXXX / 01XXXXXXXX / +2547… / 2547… → 2547XXXXXXXX (or null if invalid). */
function normaliseKenyanPhone(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  let p = digits;
  if (p.startsWith("0") && p.length === 10) p = "254" + p.slice(1);
  if ((p.startsWith("7") || p.startsWith("1")) && p.length === 9) p = "254" + p;
  if (!/^254(7|1)\d{8}$/.test(p)) return null;
  return p;
}

export function registerToolPayRoutes(app: Express): void {
  // ── 1. Initiate a KES 100 scan payment ────────────────────────────────────
  app.post("/api/tools/pay", async (req: any, res: Response) => {
    try {
      const tool = String(req.body?.tool ?? "").trim();
      if (!PAID_TOOLS[tool]) {
        return res.status(400).json({ message: "Unknown tool.", code: "INVALID_TOOL" });
      }
      const phone = normaliseKenyanPhone(req.body?.phone);
      if (!phone) {
        return res.status(400).json({
          message: "Enter a valid Safaricom number (07XX… or 2547XX…).",
          code: "INVALID_PHONE",
        });
      }

      // 2026-11: stop the "pressed Pay 20 times, phone unreachable" loop.
      {
        const { checkUnreachable } = await import("../lib/mpesa-retry-guard");
        const g = await checkUnreachable(phone);
        if (g.blocked) return res.status(429).json({ message: g.message, code: "MPESA_PHONE_UNREACHABLE", retryAfterMin: g.retryAfterMin });
      }

      const userId: string =
        req.user?.claims?.sub ?? req.user?.id ?? "guest_tool_scan";

      const payment = await storage.createPayment({
        userId,
        amount:      toolPriceKes(tool),
        currency:    "KES",
        method:      "mpesa",
        phone,
        status:      "pending",
        serviceId:   `tool_${tool}`,
        serviceName: `${PAID_TOOLS[tool]} (per-scan)`,
        metadata:    JSON.stringify({ isToolScan: true, tool }),
      } as any);

      const stk = await stkPush(
        phone,
        toolPriceKes(tool),
        `${PAID_TOOLS[tool]} — WorkAbroad Hub`,
        String(payment.id),
      );

      if (String(stk?.ResponseCode) !== "0") {
        await storage.updatePayment(payment.id, {
          status: "failed",
          failReason: `stk_rejected:${stk?.ResponseDescription ?? "unknown"}`,
        } as any).catch(() => {});
        return res.status(502).json({
          message: "M-Pesa did not accept the payment request. Please try again.",
          code: "STK_REJECTED",
        });
      }

      await storage.updatePayment(payment.id, {
        transactionRef:    stk.CheckoutRequestID,
        checkoutRequestId: stk.CheckoutRequestID,
      } as any);

      console.log(
        `[ToolPay] STK sent: tool=${tool} phone=${phone} paymentId=${payment.id} ` +
        `checkoutRequestId=${stk.CheckoutRequestID}`,
      );
      return res.json({
        paymentId: String(payment.id),
        amount: toolPriceKes(tool),
        message: `Enter your M-Pesa PIN on your phone to complete the KES ${toolPriceKes(tool)} payment.`,
      });
    } catch (err: any) {
      console.error("[ToolPay] initiation failed:", err?.message);
      return res.status(500).json({ message: "Could not start the payment. Please try again.", code: "PAY_INIT_FAILED" });
    }
  });

  // ── 2. Poll payment status ────────────────────────────────────────────────
  app.get("/api/tools/pay/:id/status", async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? "").trim();
      if (!id) return res.status(400).json({ message: "Missing payment id." });
      const { rows } = await pool.query(
        `SELECT id, status, delivery_status, service_id, fail_reason
           FROM payments
          WHERE id::text = $1 AND service_id LIKE 'tool_%'`,
        [id],
      );
      if (!rows.length) return res.status(404).json({ message: "Payment not found." });
      const row = rows[0];
      return res.json({
        status:   row.status,
        consumed: row.delivery_status === "consumed",
        paid:     row.status === "success" || row.status === "completed",
        // Safaricom's ResultDesc (e.g. "No response from user.") so the client
        // can tell the customer WHY it failed instead of a generic message.
        failReason: row.status === "failed" ? (row.fail_reason ?? null) : null,
      });
    } catch (err: any) {
      console.error("[ToolPay] status check failed:", err?.message);
      return res.status(500).json({ message: "Status check failed." });
    }
  });

  // ── 4. PayPal: pay for one check by card / PayPal balance (2026-11) ──────
  // Same credit model as M-Pesa: a payments row (service_id tool_<tool>,
  // amount toolPriceKes(tool)) becomes the scan token once PayPal confirms.
  // Charged at the tool's own price (≈ USD 2.31), not the flat portal fee.
  app.post("/api/tools/pay/paypal", async (req: any, res: Response) => {
    try {
      const tool = String(req.body?.tool ?? "").trim();
      if (!PAID_TOOLS[tool]) return res.status(400).json({ message: "Unknown tool.", code: "INVALID_TOOL" });
      const { isPayPalConfigured, createPayPalOrder, safePayPalUrl, kesToUsd } = await import("../paypal");
      if (!isPayPalConfigured()) return res.status(503).json({ message: "PayPal is not available right now. Please use M-Pesa." });
      const userId: string = req.user?.claims?.sub ?? req.user?.id ?? "guest_tool_scan";
      const payment = await storage.createPayment({
        userId,
        amount:      toolPriceKes(tool),
        currency:    "KES",
        method:      "paypal",
        status:      "pending",
        serviceId:   `tool_${tool}`,
        serviceName: `${PAID_TOOLS[tool]} (per-scan)`,
        metadata:    JSON.stringify({ isToolScan: true, tool, paypalFlatFee: false, chargedKes: toolPriceKes(tool) }),
      } as any);
      const pid = String(payment.id);
      const order = await createPayPalOrder(
        toolPriceKes(tool),
        `${PAID_TOOLS[tool]} (1 check)`,
        pid,
        {
          returnUrl: safePayPalUrl(req.body?.returnUrl, "/tools", { paypalReturn: "1", toolPid: pid }),
          cancelUrl: safePayPalUrl(req.body?.returnUrl, "/tools", { paypalCancel: "1" }),
        },
        { exactPrice: true },
      );
      await storage.updatePayment(payment.id, { checkoutRequestId: order.id } as any);
      console.log(`[ToolPay] PayPal order: tool=${tool} paymentId=${pid} order=${order.id}`);
      return res.json({ paymentId: pid, approvalUrl: order.approvalUrl, amountKes: toolPriceKes(tool), amountUSD: kesToUsd(toolPriceKes(tool)).toFixed(2) });
    } catch (err: any) {
      console.error("[ToolPay] PayPal init failed:", err?.message);
      return res.status(500).json({ message: "Could not start PayPal. Please try again or use M-Pesa.", code: "PAY_INIT_FAILED" });
    }
  });

  // Capture after the buyer returns from PayPal. Knowing the paymentId (a
  // random UUID) is the same proof of possession the status endpoint uses.
  // completePayPalCapture verifies amount + currency with PayPal and marks
  // the credit paid exactly once.
  app.post("/api/tools/pay/paypal/capture", async (req: any, res: Response) => {
    try {
      const pid = String(req.body?.paymentId ?? "").trim();
      const { rows } = await pool.query<{ id: string; user_id: string; checkout_request_id: string | null; status: string }>(
        `SELECT id, user_id, checkout_request_id, status FROM payments
          WHERE id::text = $1 AND method = 'paypal' AND service_id LIKE 'tool_%'`,
        [pid],
      );
      const row = rows[0];
      if (!row || !row.checkout_request_id) return res.status(404).json({ message: "Payment not found." });
      if (row.status === "completed" || row.status === "success") return res.json({ paid: true, paymentId: pid });
      const { completePayPalCapture } = await import("../services/paypalCapture");
      const result = await completePayPalCapture({
        paypalOrderId: row.checkout_request_id, paymentId: pid, userId: row.user_id, clientIp: String(req.ip || ""), source: "client",
      });
      if (result.status === 200) return res.json({ paid: true, paymentId: pid });
      return res.status(result.status).json({ paid: false, ...result.body });
    } catch (err: any) {
      console.error("[ToolPay] PayPal capture failed:", err?.message);
      return res.status(500).json({ message: "Couldn't confirm the PayPal payment yet. If PayPal took the money it will be confirmed automatically." });
    }
  });

  // ── 5. Paystack: Airtel Money, local cards, PesaLink, Apple/Google Pay (2026-12-22) ──
  // OFF unless PAYSTACK_ENABLED=1 + PAYSTACK_SECRET_KEY are set. Same pattern as
  // PayPal: our payments.id is the Paystack reference; the server verifies with
  // Paystack (KES, exact amount) before the credit counts.
  app.get("/api/tools/pay/options", async (_req: any, res: Response) => {
    const { isPaystackConfigured } = await import("../paystack");
    res.json({ paystack: isPaystackConfigured() });
  });

  app.post("/api/tools/pay/paystack", async (req: any, res: Response) => {
    try {
      const tool = String(req.body?.tool ?? "").trim();
      if (!PAID_TOOLS[tool]) return res.status(400).json({ message: "Unknown tool.", code: "INVALID_TOOL" });
      const { isPaystackConfigured, initializePaystack } = await import("../paystack");
      if (!isPaystackConfigured()) return res.status(503).json({ message: "This payment option isn't available right now. Please use M-Pesa." });
      const { safePayPalUrl } = await import("../paypal");
      const userId: string = req.user?.claims?.sub ?? req.user?.id ?? "guest_tool_scan";
      const payment = await storage.createPayment({
        userId,
        amount:      toolPriceKes(tool),
        currency:    "KES",
        method:      "paystack",
        status:      "pending",
        serviceId:   `tool_${tool}`,
        serviceName: `${PAID_TOOLS[tool]} (per-scan)`,
        metadata:    JSON.stringify({ isToolScan: true, tool, chargedKes: toolPriceKes(tool) }),
      } as any);
      const pid = String(payment.id);
      // Paystack requires an email. Use the signed-in customer's, or the one they
      // typed; guests without one get a receipt address on our own domain.
      const typed = String(req.body?.email ?? "").trim().toLowerCase();
      const sessionEmail = String(req.user?.claims?.email ?? req.user?.email ?? "").trim().toLowerCase();
      const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(typed) ? typed
        : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sessionEmail) ? sessionEmail
        : `checks+${pid.slice(0, 8)}@workabroadhub.tech`;
      const init = await initializePaystack({
        amountKes: toolPriceKes(tool),
        email,
        reference: pid,
        callbackUrl: safePayPalUrl(req.body?.returnUrl, "/tools", { paystackReturn: "1", toolPid: pid }),
        metadata: { tool, paymentId: pid },
      });
      console.log(`[ToolPay] Paystack init: tool=${tool} paymentId=${pid}`);
      return res.json({ paymentId: pid, authorizationUrl: init.authorizationUrl, amountKes: toolPriceKes(tool) });
    } catch (err: any) {
      console.error("[ToolPay] Paystack init failed:", err?.message);
      return res.status(500).json({ message: "Could not start this payment. Please try again or use M-Pesa.", code: "PAY_INIT_FAILED" });
    }
  });

  app.post("/api/tools/pay/paystack/verify", async (req: any, res: Response) => {
    try {
      const pid = String(req.body?.paymentId ?? "").trim();
      const { rows } = await pool.query(`SELECT 1 FROM payments WHERE id::text = $1 AND method = 'paystack' AND service_id LIKE 'tool_%'`, [pid]);
      if (!rows.length) return res.status(404).json({ message: "Payment not found." });
      const { completePaystackPayment } = await import("../paystack");
      const r = await completePaystackPayment(pid, "client");
      return r.paid ? res.json({ paid: true, paymentId: pid }) : res.status(402).json({ paid: false, message: r.message });
    } catch (err: any) {
      console.error("[ToolPay] Paystack verify failed:", err?.message);
      return res.status(500).json({ message: "Couldn't confirm the payment yet. If you were charged it will be confirmed automatically." });
    }
  });

  registerPaystackWebhook(app);

  console.log(`[ToolPay] ✓ /api/tools/pay (M-Pesa + PayPal) registered (KES ${TOOL_SCAN_PRICE_KES}/scan; ATS KES ${toolPriceKes("ats_check")})`);
}

// ── 3. The gate: consume exactly one paid credit per scan ────────────────────
export function requireToolCredit(tool: PaidTool) {
  return async (req: any, res: Response, next: NextFunction) => {
    try {
      const token = String(
        req.headers["x-scan-token"] ?? req.body?.scanToken ?? req.query?.scanToken ?? "",
      ).trim();

      if (!token) {
        return res.status(402).json({
          message: `This check costs KES ${toolPriceKes(tool)}. Pay by M-Pesa or PayPal to run it.`,
          code: "PAYMENT_REQUIRED",
          priceKes: toolPriceKes(tool),
          tool,
        });
      }

      // Atomic consume: only ever succeeds ONCE per paid credit, and only for
      // the tool the credit was bought for.
      const { rows } = await pool.query(
        `UPDATE payments
            SET delivery_status = 'consumed',
                delivered_at    = NOW()
          WHERE id::text = $1
            AND service_id = $2
            AND amount >= $3
            AND status IN ('success', 'completed')
            AND delivery_status IS DISTINCT FROM 'consumed'
        RETURNING id`,
        [token, `tool_${tool}`, minAcceptedKes(tool)],
      );
      if (rows.length) {
        (req as any).toolPaymentId = token;
        return next();
      }

      // Explain WHY it failed, without consuming anything.
      const { rows: existing } = await pool.query(
        `SELECT status, delivery_status, service_id FROM payments WHERE id::text = $1 AND service_id LIKE 'tool_%'`,
        [token],
      );
      if (!existing.length) {
        return res.status(402).json({ message: `Payment not found. Please pay KES ${toolPriceKes(tool)} to run this check.`, code: "PAYMENT_REQUIRED", priceKes: toolPriceKes(tool), tool });
      }
      const row = existing[0];
      if (row.delivery_status === "consumed") {
        return res.status(402).json({ message: "That payment was already used for a scan. Each payment covers one check.", code: "CREDIT_ALREADY_USED", priceKes: toolPriceKes(tool), tool });
      }
      if (row.service_id !== `tool_${tool}`) {
        return res.status(402).json({ message: "That payment was for a different tool.", code: "WRONG_TOOL_CREDIT", priceKes: toolPriceKes(tool), tool });
      }
      return res.status(402).json({ message: "Payment not confirmed yet. Complete the M-Pesa or PayPal payment, then try again.", code: "PAYMENT_PENDING", priceKes: toolPriceKes(tool), tool });
    } catch (err: any) {
      console.error(`[ToolPay] credit check failed (tool=${tool}):`, err?.message);
      // Fail CLOSED — this gate exists to stop free scans.
      return res.status(402).json({ message: "Could not verify your payment. Please try again.", code: "CREDIT_CHECK_FAILED", priceKes: toolPriceKes(tool), tool });
    }
  };
}

/**
 * 2026-09 (Tony's "customers pay but get no result, then have to pay
 * again" fix). When the AI scan fails AFTER the credit was consumed —
 * Render cold start timing out the OpenAI call, PDF extraction throwing,
 * network blip mid-analysis — return the credit so the customer can
 * retry the same scan without paying another KES 100.
 *
 * Guarded on age: only rolls back if the consume happened within the
 * last 15 minutes (matches the AI job soft-timeout). A stale consume
 * from an hour ago stays consumed — that scan already completed.
 *
 * Idempotent + safe to double-call. Returns true when this call was
 * the one that released.
 *
 * IMPORTANT: called by tool handlers on ERROR only. On success, the
 * credit was already consumed by requireToolCredit and stays that way.
 */
export async function releaseToolCredit(
  toolPaymentId: string,
  tool: PaidTool,
): Promise<boolean> {
  try {
    const { rows } = await pool.query(
      // 2026-11 (refund bug): the age guard used to read updated_at, but the
      // consume above never touched updated_at — it still held the PAYMENT
      // time. So a customer who scanned more than 15 min after paying (every
      // recovery-link customer) was told "No charge has been kept" while the
      // credit stayed used, and their retry was asked to pay again. The
      // consume now stamps delivered_at; the guard reads that.
      `UPDATE payments
          SET delivery_status = NULL,
              delivered_at    = NULL
        WHERE id::text = $1
          AND service_id = $2
          AND delivery_status = 'consumed'
          AND COALESCE(delivered_at, updated_at) > NOW() - INTERVAL '15 minutes'
      RETURNING id`,
      [toolPaymentId, `tool_${tool}`],
    );
    if (rows.length) {
      console.log(`[ToolPay] released credit paymentId=${toolPaymentId} tool=${tool} (scan failed, customer can retry)`);
    }
    return rows.length > 0;
  } catch (err: any) {
    console.error(`[ToolPay] releaseToolCredit failed (paymentId=${toolPaymentId}, tool=${tool}):`, err?.message);
    return false;
  }
}

/**
 * 2026-09: alias kept for compatibility — some handlers explicitly call
 * consumeToolCredit() thinking they need to commit the consume. Now that
 * requireToolCredit consumes up-front again, this is a no-op that just
 * confirms the credit is still consumed. Safe to leave in place.
 */
export async function consumeToolCredit(
  _toolPaymentId: string,
  _tool: PaidTool,
): Promise<boolean> {
  return true;
}
