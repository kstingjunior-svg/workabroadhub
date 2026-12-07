/**
 * Scout Jobs routes — 2026-07 (Tony's Job Scout feature).
 *
 * Individuals already living in destination countries who know of real job
 * openings (a chef friend at a Dubai hotel, a nurse at a UK care home, a
 * farm manager in Ontario) can pay KES 200 to list them here. They are NOT
 * registered recruitment agents, hence "scout".
 *
 * Lifecycle:
 *   1. POST /api/scout-jobs/init         → create row status='pending_payment',
 *                                          fire M-Pesa STK for KES 200
 *   2. POST /api/scout-jobs/mpesa-callback → Safaricom flips row to
 *                                            'pending_review' when paid
 *   3. Admin approves via POST /api/admin/scout-jobs/:id/approve → 'active'
 *   4. Seekers see it on GET /api/scout-jobs and contact via WhatsApp/email
 *   5. Auto-expiry after 60 days (handled by a scheduled job elsewhere)
 *
 * PayPal parity: POST /api/scout-jobs/paypal-init + /:id/paypal-capture
 * covers scouts outside Kenya (which is most of them — they're overseas).
 */

import type { Express, Request, Response } from "express";
import { pool } from "../db";
import { storage } from "../storage";
import { stkPush, isMpesaAvailable, getCallbackBaseUrl } from "../mpesa";
import { createPayPalOrder, capturePayPalOrder, isPayPalConfigured, safePayPalUrl } from "../paypal";
import { stripHtml } from "../lib/html-sanitizer";
import { safaricomIpGuard } from "../middleware/safaricomIpGuard";

// 2026-08 SECURITY (Tony's fake-email report): every payment initiator
// must confirm the caller's users.email_verified = true. Users signing up
// with junk emails and paying to access the portal now hit a 403.
async function assertEmailVerified(req: Request, res: Response, userId: string): Promise<boolean> {
  try {
    const { rows } = await pool.query<{ email_verified: boolean; is_admin: boolean; role: string }>(
      `SELECT email_verified, is_admin, role FROM users WHERE id = $1`,
      [userId],
    );
    const u = rows[0];
    if (!u) { res.status(401).json({ error: "User not found" }); return false; }
    if (u.is_admin || u.role === "ADMIN" || u.role === "SUPER_ADMIN") return true;
    if (!u.email_verified) {
      res.status(403).json({
        error: "Please verify your email before paying.",
        verificationRequired: true,
        verificationStep: "email",
      });
      return false;
    }
    return true;
  } catch (err: any) {
    console.error("[scout-jobs] verify check failed:", err?.message);
    res.status(500).json({ error: "Verification check failed." });
    return false;
  }
}

export const PRICE_KES = 200;
const VALID_INDUSTRIES = [
  "hospitality", "care", "nursing", "farming", "driving", "construction",
  "cleaning", "chef", "trade", "security", "office", "other",
];
const VALID_COUNTRIES = [
  "UK", "UAE", "Canada", "Australia", "Saudi Arabia", "Qatar", "Bahrain",
  "Germany", "USA", "Luxembourg", "Kuwait", "Oman", "Ireland", "Netherlands",
  "Turkey", "Other",
];

function currentUserId(req: any): string | null {
  return (
    req.user?.claims?.sub ??
    req.user?.id ??
    req.session?.customUserId ??
    null
  );
}

function validateBody(body: any): { ok: true; data: any } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Body required" };
  const req = [
    "scoutName", "scoutCountry", "scoutWhatsapp",
    "jobTitle", "jobCountry", "jobIndustry", "jobDescription",
  ];
  for (const f of req) {
    if (!body[f] || typeof body[f] !== "string" || body[f].trim().length < 2) {
      return { ok: false, error: `${f} is required` };
    }
  }
  if (!VALID_COUNTRIES.includes(body.jobCountry)) {
    return { ok: false, error: `jobCountry must be one of: ${VALID_COUNTRIES.join(", ")}` };
  }
  if (!VALID_INDUSTRIES.includes(String(body.jobIndustry).toLowerCase())) {
    return { ok: false, error: `jobIndustry must be one of: ${VALID_INDUSTRIES.join(", ")}` };
  }
  if (body.jobDescription.length > 4000) {
    return { ok: false, error: "jobDescription too long (4000 char max)" };
  }
  // 2026-07 XSS defense: strip HTML from every user-supplied string before
  // it reaches the DB. React auto-escapes in the UI, but this guarantees
  // that any future render surface (email, PDF, admin panel) never sees
  // raw <script> or event-handler attrs.
  return {
    ok: true,
    data: {
      scoutName:      stripHtml(String(body.scoutName)).slice(0, 150),
      scoutCountry:   stripHtml(String(body.scoutCountry)).slice(0, 100),
      scoutWhatsapp:  String(body.scoutWhatsapp).trim().slice(0, 30),
      scoutEmail:     body.scoutEmail ? String(body.scoutEmail).trim().slice(0, 200) : null,
      jobTitle:       stripHtml(String(body.jobTitle)).slice(0, 200),
      jobCountry:     String(body.jobCountry).trim(),
      jobCity:        body.jobCity ? stripHtml(String(body.jobCity)).slice(0, 100) : null,
      jobIndustry:    String(body.jobIndustry).toLowerCase().trim(),
      jobDescription: stripHtml(String(body.jobDescription)),
      salaryText:     body.salaryText ? stripHtml(String(body.salaryText)).slice(0, 120) : null,
      howToApply:     body.howToApply ? stripHtml(String(body.howToApply)).slice(0, 1000) : null,
    },
  };
}

export function registerScoutJobsRoutes(app: Express): void {
  /* ─── GET /api/scout-jobs — public listing (active only) ───────────────── */
  app.get("/api/scout-jobs", async (req: Request, res: Response) => {
    try {
      const country  = (req.query.country  as string | undefined)?.trim();
      const industry = (req.query.industry as string | undefined)?.trim().toLowerCase();
      const limit    = Math.min(100, Math.max(1, Number(req.query.limit ?? 40)));

      const filters: string[] = [`status = 'active'`, `(expires_at IS NULL OR expires_at > NOW())`];
      const params: any[] = [];
      if (country && VALID_COUNTRIES.includes(country)) {
        params.push(country);
        filters.push(`job_country = $${params.length}`);
      }
      if (industry && VALID_INDUSTRIES.includes(industry)) {
        params.push(industry);
        filters.push(`job_industry = $${params.length}`);
      }
      params.push(limit);
      const { rows } = await pool.query(
        `SELECT id, scout_name, scout_country, job_title, job_country, job_city,
                job_industry, job_description, salary_text, view_count,
                approved_at, created_at
           FROM scout_jobs
          WHERE ${filters.join(" AND ")}
          ORDER BY approved_at DESC NULLS LAST, created_at DESC
          LIMIT $${params.length}`,
        params,
      );
      // Contact details deliberately excluded — /:id endpoint gates them.
      res.json({ jobs: rows });
    } catch (err: any) {
      console.error("[scout-jobs] list error:", err?.message);
      res.status(500).json({ error: "Could not load scout jobs" });
    }
  });

  /* ─── GET /api/scout-jobs/:id — public detail (contact for authed users) ─ */
  app.get("/api/scout-jobs/:id", async (req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT * FROM scout_jobs WHERE id = $1 LIMIT 1`,
        [req.params.id],
      );
      const row = rows[0];
      if (!row) return res.status(404).json({ error: "Not found" });
      if (row.status !== "active") return res.status(404).json({ error: "Not available" });

      const userId = currentUserId(req);
      const contactVisible = !!userId; // any signed-in user sees contact — grow demand

      // Bump view count, best-effort
      pool.query(`UPDATE scout_jobs SET view_count = view_count + 1 WHERE id = $1`, [row.id])
        .catch(() => { /* non-critical */ });

      res.json({
        id:             row.id,
        scoutName:      row.scout_name,
        scoutCountry:   row.scout_country,
        scoutWhatsapp:  contactVisible ? row.scout_whatsapp : null,
        scoutEmail:     contactVisible ? row.scout_email    : null,
        contactLocked:  !contactVisible,
        jobTitle:       row.job_title,
        jobCountry:     row.job_country,
        jobCity:        row.job_city,
        jobIndustry:    row.job_industry,
        jobDescription: row.job_description,
        salaryText:     row.salary_text,
        howToApply:     contactVisible ? row.how_to_apply : null,
        viewCount:      row.view_count,
        approvedAt:     row.approved_at,
        createdAt:      row.created_at,
      });
    } catch (err: any) {
      console.error("[scout-jobs] get error:", err?.message);
      res.status(500).json({ error: "Could not load scout job" });
    }
  });

  /* ─── POST /api/scout-jobs/:id/contact — bump the interest counter ────── */
  app.post("/api/scout-jobs/:id/contact", async (req: Request, res: Response) => {
    try {
      const userId = currentUserId(req);
      if (!userId) return res.status(401).json({ error: "Sign in to contact scouts." });
      await pool.query(
        `UPDATE scout_jobs SET contact_count = contact_count + 1 WHERE id = $1 AND status = 'active'`,
        [req.params.id],
      );
      res.json({ ok: true });
    } catch (err: any) {
      console.error("[scout-jobs] contact-bump error:", err?.message);
      res.status(500).json({ error: "Could not record contact click" });
    }
  });

  /* ─── POST /api/scout-jobs/init — create draft + M-Pesa STK ──────────── */
  app.post("/api/scout-jobs/init", async (req: Request, res: Response) => {
    try {
      const userId = currentUserId(req);
      if (!userId) return res.status(401).json({ error: "Please sign in to post a scout job." });
      if (!(await assertEmailVerified(req, res, userId))) return;

      const check = validateBody(req.body);
      if (check.ok === false) return res.status(400).json({ error: check.error });
      const d = check.data;

      const phone = String(req.body?.phone ?? "").trim();
      if (!phone || phone.length < 9) {
        return res.status(400).json({
          error: "We need an M-Pesa phone number to send the KES 200 prompt.",
          needsPhone: true,
        });
      }

      // Insert draft row
      const { rows: created } = await pool.query(
        `INSERT INTO scout_jobs
           (posted_by_user_id, scout_name, scout_country, scout_whatsapp, scout_email,
            job_title, job_country, job_city, job_industry, job_description, salary_text,
            how_to_apply, amount_paid, currency, status)
         VALUES ($1,$2,$3,$4,$5, $6,$7,$8,$9,$10,$11, $12, $13, 'KES', 'pending_payment')
         RETURNING id`,
        [
          userId, d.scoutName, d.scoutCountry, d.scoutWhatsapp, d.scoutEmail,
          d.jobTitle, d.jobCountry, d.jobCity, d.jobIndustry, d.jobDescription, d.salaryText,
          d.howToApply, PRICE_KES,
        ],
      );
      const scoutJobId = created[0].id as string;

      if (!isMpesaAvailable()) {
        await pool.query(`DELETE FROM scout_jobs WHERE id = $1`, [scoutJobId]);
        return res.status(503).json({ error: "M-Pesa temporarily unavailable. Try PayPal or try again in a moment." });
      }

      // STK push, isolated callback path
      let stkResponse;
      try {
        stkResponse = await stkPush(
          phone,
          PRICE_KES,
          `WorkAbroad Hub — Scout Job listing`,
          `WAH-SCOUT-${scoutJobId.slice(0, 8)}`,
          `${getCallbackBaseUrl()}/api/scout-jobs/mpesa-callback`,
        );
      } catch (err: any) {
        console.error("[scout-jobs] STK push failed:", err?.message);
        await pool.query(`DELETE FROM scout_jobs WHERE id = $1`, [scoutJobId]);
        return res.status(502).json({ error: "Could not send the M-Pesa prompt. Please try again." });
      }

      // Save the CheckoutRequestID so callback can match
      await pool.query(
        `UPDATE scout_jobs
            SET payment_id = $1
          WHERE id = $2`,
        [stkResponse.CheckoutRequestID, scoutJobId],
      );

      return res.json({
        scoutJobId,
        mpesaCheckoutId: stkResponse.CheckoutRequestID,
        message: "M-Pesa prompt sent. Enter your PIN on your phone.",
      });
    } catch (err: any) {
      console.error("[scout-jobs] init error:", err?.message);
      res.status(500).json({ error: "Could not start the scout job listing. Please try again." });
    }
  });

  /* ─── POST /api/scout-jobs/mpesa-callback — Safaricom result ─────────── */
  // 2026-09 SECURITY: safaricomIpGuard blocks forged callbacks from non-
  // Safaricom IPs. See server/middleware/safaricomIpGuard.ts.
  app.post("/api/scout-jobs/mpesa-callback", safaricomIpGuard, async (req: Request, res: Response) => {
    try {
      const cb = req.body?.Body?.stkCallback;
      if (!cb) return res.json({ ResultCode: 0, ResultDesc: "no callback body" });

      const checkoutId = cb.CheckoutRequestID;
      const resultCode = cb.ResultCode;

      const { rows } = await pool.query(
        `SELECT id FROM scout_jobs WHERE payment_id = $1 LIMIT 1`,
        [checkoutId],
      );
      const scoutJobId = rows[0]?.id;
      if (!scoutJobId) {
        console.warn(`[scout-jobs/callback] no scout job matches CheckoutRequestID ${checkoutId}`);
        return res.json({ ResultCode: 0, ResultDesc: "no matching draft" });
      }

      if (resultCode === 0) {
        const { confirmStkSuccess } = await import("../lib/stk-verify");
        const conf = await confirmStkSuccess(checkoutId, 2);
        if (conf.result === "rejected") {
          console.warn(`[scout-jobs/callback][Security] success callback contradicted by Safaricom for ${checkoutId}: ${conf.detail} — ignored`);
          return res.json({ ResultCode: 0, ResultDesc: "ignored" });
        }
        await pool.query(
          `UPDATE scout_jobs SET status = 'pending_review', updated_at = NOW() WHERE id = $1`,
          [scoutJobId],
        );
        console.log(`[scout-jobs/callback] Scout job ${scoutJobId} paid → pending_review`);
      } else {
        await pool.query(
          `UPDATE scout_jobs SET status = 'flagged', moderation_notes = $2, updated_at = NOW() WHERE id = $1`,
          [scoutJobId, `M-Pesa result ${resultCode}: ${cb.ResultDesc ?? "unknown"}`],
        );
        console.warn(`[scout-jobs/callback] Scout job ${scoutJobId} payment failed (${resultCode})`);
      }
      return res.json({ ResultCode: 0, ResultDesc: "handled" });
    } catch (err: any) {
      console.error("[scout-jobs] callback error:", err?.message);
      return res.json({ ResultCode: 0, ResultDesc: "internal, handled" });
    }
  });

  /* ─── GET /api/scout-jobs/:id/status — poll for the client ───────────── */
  app.get("/api/scout-jobs/:id/status", async (req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT status, moderation_notes FROM scout_jobs WHERE id = $1 LIMIT 1`,
        [req.params.id],
      );
      const row = rows[0];
      if (!row) return res.status(404).json({ error: "Not found" });
      res.json({ status: row.status, note: row.moderation_notes ?? null });
    } catch (err: any) {
      console.error("[scout-jobs] status error:", err?.message);
      res.status(500).json({ error: "Could not fetch status" });
    }
  });

  /* ─── POST /api/scout-jobs/paypal-init ───────────────────────────────── */
  app.post("/api/scout-jobs/paypal-init", async (req: Request, res: Response) => {
    try {
      const userId = currentUserId(req);
      if (!userId) return res.status(401).json({ error: "Please sign in to post a scout job." });
      if (!(await assertEmailVerified(req, res, userId))) return;

      if (!isPayPalConfigured()) {
        return res.status(503).json({ error: "PayPal is temporarily unavailable. Try M-Pesa." });
      }

      const check = validateBody(req.body);
      if (check.ok === false) return res.status(400).json({ error: check.error });
      const d = check.data;

      const { rows: created } = await pool.query(
        `INSERT INTO scout_jobs
           (posted_by_user_id, scout_name, scout_country, scout_whatsapp, scout_email,
            job_title, job_country, job_city, job_industry, job_description, salary_text,
            how_to_apply, amount_paid, currency, status)
         VALUES ($1,$2,$3,$4,$5, $6,$7,$8,$9,$10,$11, $12, $13, 'KES', 'pending_payment')
         RETURNING id`,
        [
          userId, d.scoutName, d.scoutCountry, d.scoutWhatsapp, d.scoutEmail,
          d.jobTitle, d.jobCountry, d.jobCity, d.jobIndustry, d.jobDescription, d.salaryText,
          d.howToApply, PRICE_KES,
        ],
      );
      const scoutJobId = created[0].id as string;

      let order;
      try {
        order = await createPayPalOrder(
          PRICE_KES,
          `WorkAbroad Hub, Scout Job listing`,
          `WAH-SCOUT-${scoutJobId.slice(0, 8)}`,
          {
            returnUrl: safePayPalUrl("/scout-jobs/post", "/scout-jobs/post", { paypalReturn: "1" }),
            cancelUrl: safePayPalUrl("/scout-jobs/post", "/scout-jobs/post", { paypalCancel: "1" }),
          },
        );
      } catch (err: any) {
        console.error("[scout-jobs] PayPal order create failed:", err?.message);
        await pool.query(`DELETE FROM scout_jobs WHERE id = $1`, [scoutJobId]);
        return res.status(502).json({ error: "Could not start the PayPal payment. Please try again." });
      }

      await pool.query(
        `UPDATE scout_jobs SET payment_id = $1 WHERE id = $2`,
        [order.id, scoutJobId],
      );

      res.json({ scoutJobId, paypalOrderId: order.id, approvalUrl: order.approvalUrl });
    } catch (err: any) {
      console.error("[scout-jobs] paypal-init error:", err?.message);
      res.status(500).json({ error: "Could not start PayPal payment. Please try again." });
    }
  });

  /* ─── POST /api/scout-jobs/:id/paypal-capture ────────────────────────── */
  app.post("/api/scout-jobs/:id/paypal-capture", async (req: Request, res: Response) => {
    try {
      const { paypalOrderId } = req.body ?? {};
      if (!paypalOrderId) return res.status(400).json({ error: "paypalOrderId required" });

      const { rows } = await pool.query(
        `SELECT id, status, payment_id FROM scout_jobs WHERE id = $1 LIMIT 1`,
        [req.params.id],
      );
      const row = rows[0];
      if (!row) return res.status(404).json({ error: "Scout job not found" });
      if (row.status === "pending_review" || row.status === "active") {
        return res.json({ status: row.status, note: "Payment already captured." });
      }
      // 2026-11-28 AUDIT: the order must be the one WE created for this listing.
      // Before, any completed PayPal order id (e.g. a cheaper purchase) would do.
      if (!row.payment_id || String(row.payment_id) !== String(paypalOrderId)) {
        return res.status(400).json({ error: "PayPal order does not match this listing." });
      }

      let capture;
      try {
        capture = await capturePayPalOrder(paypalOrderId);
      } catch (err: any) {
        console.error("[scout-jobs] PayPal capture failed:", err?.message);
        return res.status(502).json({ error: "Could not confirm PayPal payment. Please try again." });
      }

      if (capture.status !== "COMPLETED") {
        return res.status(400).json({ error: `PayPal status ${capture.status}. Cannot proceed.` });
      }

      await pool.query(
        `UPDATE scout_jobs SET status = 'pending_review', updated_at = NOW() WHERE id = $1`,
        [row.id],
      );
      res.json({ status: "pending_review", capture: capture.transactionId });
    } catch (err: any) {
      console.error("[scout-jobs] paypal-capture error:", err?.message);
      res.status(500).json({ error: "Could not capture PayPal payment." });
    }
  });

  /* ─── Admin: queue + approve/reject ──────────────────────────────────── */
  app.get("/api/admin/scout-jobs/queue", async (req: any, res: Response) => {
    try {
      const userId = currentUserId(req);
      if (!userId) return res.status(401).json({ error: "Unauthorized" });
      const user = await storage.getUserById(userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Admin only" });

      const { rows } = await pool.query(
        `SELECT * FROM scout_jobs WHERE status = 'pending_review' ORDER BY updated_at ASC LIMIT 100`,
      );
      res.json({ jobs: rows });
    } catch (err: any) {
      console.error("[scout-jobs] admin queue error:", err?.message);
      res.status(500).json({ error: "Queue fetch failed" });
    }
  });

  app.post("/api/admin/scout-jobs/:id/approve", async (req: any, res: Response) => {
    try {
      const userId = currentUserId(req);
      if (!userId) return res.status(401).json({ error: "Unauthorized" });
      const user = await storage.getUserById(userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Admin only" });

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 60);
      await pool.query(
        `UPDATE scout_jobs
            SET status = 'active', approved_at = NOW(), expires_at = $2, updated_at = NOW()
          WHERE id = $1 AND status = 'pending_review'`,
        [req.params.id, expiresAt],
      );
      res.json({ ok: true, expiresAt });
    } catch (err: any) {
      console.error("[scout-jobs] approve error:", err?.message);
      res.status(500).json({ error: "Approve failed" });
    }
  });

  app.post("/api/admin/scout-jobs/:id/reject", async (req: any, res: Response) => {
    try {
      const userId = currentUserId(req);
      if (!userId) return res.status(401).json({ error: "Unauthorized" });
      const user = await storage.getUserById(userId);
      if (!user?.isAdmin) return res.status(403).json({ error: "Admin only" });

      const note = String(req.body?.note ?? "Rejected by moderator").slice(0, 500);
      await pool.query(
        `UPDATE scout_jobs
            SET status = 'flagged', moderation_notes = $2, updated_at = NOW()
          WHERE id = $1`,
        [req.params.id, note],
      );
      res.json({ ok: true });
    } catch (err: any) {
      console.error("[scout-jobs] reject error:", err?.message);
      res.status(500).json({ error: "Reject failed" });
    }
  });
}
