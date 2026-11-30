/**
 * CV check → revenue funnel routes (2026-11-30, Tony's CV-conversion brief).
 *
 *   POST /api/cv-check/lookup                 { cvRef } → stored-CV summary (for the order page)
 *   POST /api/cv-funnel/event                 { cvRef, event, meta } → funnel event
 *   POST /api/cv-funnel/reminders             { cvRef, email?, phone?, consent } → consent-based reminders
 *   GET  /api/cv-funnel/unsubscribe/:token    → stop reminders
 *   GET  /api/cv-funnel/cover-letter-prefill  ?orderId&token → cover-letter form prefill from a revamped CV
 *   GET  /api/admin/cv-funnel                 ?from&to → "CV CHECK TO REVENUE" analytics (admin only)
 *
 * The cvRef secret travels in request BODIES (not URLs) so it never lands in
 * access logs. Revenue only ever counts paid orders (paid_at set) — pending,
 * failed and refunded payments are excluded.
 */
import type { Express, RequestHandler, Response } from "express";
import { pool } from "../db";
import {
  getCheckByRef, recordEvent, CLIENT_EVENTS, optInReminders, optOutByToken, whatsappRemindersEnabled,
} from "../lib/cv-funnel";

const DAY = 24 * 60 * 60 * 1000;

function parseRange(q: any): { from: Date; to: Date } {
  const to = q?.to ? new Date(String(q.to)) : new Date();
  const from = q?.from ? new Date(String(q.from)) : new Date(to.getTime() - 30 * DAY);
  const okTo = isNaN(to.getTime()) ? new Date() : to;
  const okFrom = isNaN(from.getTime()) ? new Date(okTo.getTime() - 30 * DAY) : from;
  // `to` is inclusive of that whole day when a plain date is passed.
  const toEnd = /^\d{4}-\d{2}-\d{2}$/.test(String(q?.to ?? "")) ? new Date(okTo.getTime() + DAY) : okTo;
  return { from: okFrom, to: toEnd };
}

export function registerCvFunnelRoutes(app: Express, isAuthenticated: RequestHandler, isAdmin: RequestHandler): void {
  // ── Stored CV summary for the order page ────────────────────────────────
  app.post("/api/cv-check/lookup", async (req: any, res: Response) => {
    const row = await getCheckByRef(req.body?.cvRef);
    if (!row) return res.status(404).json({ found: false });
    res.json({
      found: true,
      checkId: row.id,
      hasFile: !!row.has_file,
      fileName: row.file_name,
      fileSize: row.file_size,
      score: row.score,
      band: row.band,
      issuesCount: row.issues_count,
      findings: row.findings ?? [],
      expiresAt: row.file_expires_at,
    });
  });

  // ── Client funnel events (whitelisted, need the cvRef secret) ───────────
  app.post("/api/cv-funnel/event", async (req: any, res: Response) => {
    const event = String(req.body?.event ?? "");
    if (!CLIENT_EVENTS.has(event)) return res.status(400).json({ ok: false });
    const row = await getCheckByRef(req.body?.cvRef);
    if (!row) return res.status(404).json({ ok: false });
    const meta = req.body?.meta && typeof req.body.meta === "object" ? req.body.meta : {};
    const recorded = await recordEvent(row.id, event, meta).catch(() => false);
    res.json({ ok: true, recorded });
  });

  // ── Consent-based reminders (Part 8) ─────────────────────────────────────
  app.post("/api/cv-funnel/reminders", async (req: any, res: Response) => {
    const r = await optInReminders(req.body?.cvRef, {
      email: req.body?.email, phone: req.body?.phone, consent: req.body?.consent === true,
    });
    res.status(r.ok ? 200 : 400).json({ ...r, whatsappLive: whatsappRemindersEnabled() });
  });

  app.get("/api/cv-funnel/unsubscribe/:token", async (req: any, res: Response) => {
    const ok = await optOutByToken(String(req.params.token ?? "")).catch(() => false);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reminders stopped</title>
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:60px auto;padding:0 16px;color:#0f172a;text-align:center">
      <h2>${ok ? "Done — no more CV reminders." : "You're already unsubscribed."}</h2>
      <p>We won't send you any more reminders about your CV check.</p>
      <p><a href="/" style="color:#059669">Back to WorkAbroad Hub</a></p></div>`);
  });

  // ── Cover-letter prefill from a revamped CV (Part 6) ────────────────────
  app.get("/api/cv-funnel/cover-letter-prefill", async (req: any, res: Response) => {
    const orderId = String(req.query?.orderId ?? "");
    const token = String(req.query?.token ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return res.status(400).json({ message: "Bad order id" });
    const { rows } = await pool.query(
      `SELECT id, user_id, download_token, guest_name, guest_email, guest_phone, output_text, cv_text, target_country, status, paid_at
         FROM service_orders WHERE id = $1`,
      [orderId],
    );
    const o = rows[0];
    const sessionUserId = req.user?.claims?.sub ?? req.user?.id;
    const owns = o && ((sessionUserId && o.user_id === sessionUserId) || (token && o.download_token && token === o.download_token));
    if (!o || !owns || !o.paid_at) return res.status(404).json({ message: "Order not found" });

    const source = String(o.output_text || o.cv_text || "").slice(0, 9000);
    let fields: Record<string, string> = {};
    if (source.length > 200) {
      try {
        const { openai } = await import("../lib/openai");
        const r = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          temperature: 0,
          max_tokens: 900,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Extract facts from a CV. Return JSON with string fields: fullName, role (their main job title), yearsExperience (digits only), keySkills (comma-separated, max 10), location, phone, email, workHistory (one job per line: employer, role, years, one-line summary), education (one per line), extras (certifications, languages). Use ONLY what is in the CV; leave a field empty if absent. Never invent." },
            { role: "user", content: source },
          ],
        } as any, { timeout: 30_000 } as any);
        const j = JSON.parse(r.choices?.[0]?.message?.content ?? "{}");
        for (const k of ["fullName", "role", "yearsExperience", "keySkills", "location", "phone", "email", "workHistory", "education", "extras"]) {
          if (typeof j[k] === "string" && j[k].trim()) fields[k] = j[k].trim().slice(0, 2000);
          else if (typeof j[k] === "number") fields[k] = String(j[k]);
        }
      } catch (e: any) {
        console.warn("[cv-funnel] prefill extract failed:", e?.message);
      }
    }
    // Contact details we already hold for the order win over extracted ones.
    if (o.guest_name) fields.fullName = fields.fullName || o.guest_name;
    if (o.guest_email) fields.email = fields.email || o.guest_email;
    if (o.guest_phone) fields.phone = fields.phone || o.guest_phone;
    if (o.target_country) fields.targetCountry = o.target_country;
    if (fields.yearsExperience) fields.yearsExperience = String(fields.yearsExperience).replace(/\D/g, "").slice(0, 2);
    res.json({ fields });
  });

  // ── Admin: CV CHECK TO REVENUE analytics (Part 7) ───────────────────────
  app.get("/api/admin/cv-funnel", isAuthenticated, isAdmin, async (req: any, res: Response) => {
    const { from, to } = parseRange(req.query);
    const gran = ["day", "week", "month"].includes(String(req.query?.granularity)) ? String(req.query.granularity) : "day";
    const P = [from, to];

    // A "unique checker" = signed-in user id, else browser visitor id, else hashed IP.
    const who = `COALESCE(c.user_id, 'v:' || c.visitor_id, 'i:' || c.ip_hash, c.id::text)`;

    const [totals, bands, variants, series, revenue, payFail, legacyChecks] = await Promise.all([
      pool.query(
        `WITH c AS (SELECT * FROM cv_checks c WHERE c.created_at >= $1 AND c.created_at < $2),
              ev AS (SELECT e.* FROM cv_funnel_events e JOIN c ON c.id = e.check_id),
              o AS (SELECT so.* FROM service_orders so JOIN c ON so.id::text = c.revamp_order_id)
         SELECT
           (SELECT COUNT(*) FROM c)::int                                                  AS total_checks,
           (SELECT COUNT(DISTINCT ${who}) FROM c)::int                                    AS unique_users,
           (SELECT COUNT(*) FROM c WHERE status = 'done')::int                            AS completed,
           (SELECT COUNT(*) FROM c WHERE status = 'error')::int                           AS failed_checks,
           (SELECT COUNT(DISTINCT check_id) FROM ev WHERE event = 'recommendation_shown')::int AS recommendations_shown,
           (SELECT COUNT(DISTINCT check_id) FROM ev WHERE event = 'revamp_click')::int    AS revamp_clicks,
           (SELECT COUNT(*) FROM o)::int                                                  AS checkouts_started,
           (SELECT COUNT(*) FROM o WHERE o.paid_at IS NOT NULL)::int                      AS paid,
           (SELECT COUNT(*) FROM o WHERE o.paid_at IS NULL AND o.created_at < NOW() - INTERVAL '1 hour')::int AS abandoned,
           (SELECT COUNT(*) FROM o WHERE o.paid_at IS NOT NULL AND o.output_text IS NOT NULL AND o.output_text <> '')::int AS generated,
           (SELECT COUNT(*) FROM o WHERE o.status IN ('completed','delivered'))::int      AS delivered,
           (SELECT COUNT(*) FROM o WHERE o.paid_at IS NOT NULL AND o.status = 'failed')::int AS delivery_failed,
           (SELECT COALESCE(SUM(o.amount),0) FROM o WHERE o.paid_at IS NOT NULL AND o.refund_processed_at IS NULL)::int AS attributed_revenue,
           (SELECT COUNT(DISTINCT check_id) FROM ev WHERE event = 'reminder_optin')::int  AS reminder_optins,
           (SELECT COUNT(*) FROM ev WHERE event = 'reminder_sent')::int                   AS reminders_sent`,
        P,
      ),
      pool.query(
        `SELECT c.band,
                COUNT(*)::int AS checks,
                COUNT(DISTINCT e.check_id) FILTER (WHERE e.event = 'revamp_click')::int AS clicks,
                COUNT(DISTINCT o.id)::int AS checkouts,
                COUNT(DISTINCT o.id) FILTER (WHERE o.paid_at IS NOT NULL)::int AS paid
           FROM cv_checks c
           LEFT JOIN cv_funnel_events e ON e.check_id = c.id
           LEFT JOIN service_orders o ON o.id::text = c.revamp_order_id
          WHERE c.created_at >= $1 AND c.created_at < $2 AND c.status = 'done'
          GROUP BY c.band`,
        P,
      ),
      pool.query(
        `SELECT COALESCE(c.variant,'A') AS variant,
                COUNT(*)::int AS checks,
                COUNT(DISTINCT e.check_id) FILTER (WHERE e.event = 'revamp_click')::int AS clicks,
                COUNT(DISTINCT o.id) FILTER (WHERE o.paid_at IS NOT NULL)::int AS paid
           FROM cv_checks c
           LEFT JOIN cv_funnel_events e ON e.check_id = c.id
           LEFT JOIN service_orders o ON o.id::text = c.revamp_order_id
          WHERE c.created_at >= $1 AND c.created_at < $2 AND c.status = 'done' AND NOT c.delivered_cv
          GROUP BY 1 ORDER BY 1`,
        P,
      ),
      pool.query(
        `SELECT date_trunc('${gran}', c.created_at)::date AS period,
                COUNT(*)::int AS checks,
                COUNT(DISTINCT ${who})::int AS unique_users,
                COUNT(DISTINCT o.id) FILTER (WHERE o.paid_at IS NOT NULL)::int AS paid,
                COALESCE(SUM(o.amount) FILTER (WHERE o.paid_at IS NOT NULL),0)::int AS revenue
           FROM cv_checks c LEFT JOIN service_orders o ON o.id::text = c.revamp_order_id
          WHERE c.created_at >= $1 AND c.created_at < $2
          GROUP BY 1 ORDER BY 1`,
        P,
      ),
      // ALL CV Revamp + cover-letter revenue in the period (not just attributed), paid only.
      pool.query(
        `SELECT
           (SELECT COALESCE(SUM(amount),0) FROM service_orders WHERE service_slug = 'cv_fix_lite' AND paid_at >= $1 AND paid_at < $2 AND refund_processed_at IS NULL)::int AS cv_revamp_revenue,
           (SELECT COUNT(*) FROM service_orders WHERE service_slug = 'cv_fix_lite' AND paid_at >= $1 AND paid_at < $2 AND refund_processed_at IS NULL)::int AS cv_revamp_orders,
           (SELECT COALESCE(SUM(mpesa_amount),0) FROM write_from_scratch_drafts WHERE doc_type = 'cover_letter' AND paid_at >= $1 AND paid_at < $2)::int AS cover_letter_revenue,
           (SELECT COUNT(*) FROM write_from_scratch_drafts WHERE doc_type = 'cover_letter' AND paid_at >= $1 AND paid_at < $2)::int AS cover_letter_orders,
           (SELECT COUNT(*) FROM write_from_scratch_drafts WHERE doc_type = 'cover_letter' AND paid_at >= $1 AND paid_at < $2 AND source_order_id IS NOT NULL)::int AS cover_letter_cross_sell`,
        P,
      ),
      // Payment failure rate for CV Revamp checkouts in the period.
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
                COUNT(*) FILTER (WHERE status IN ('completed','success'))::int AS succeeded,
                COUNT(*)::int AS attempts
           FROM payments
          WHERE created_at >= $1 AND created_at < $2
            AND (service_id = 'cv_fix_lite' OR (metadata ~ '^\\s*\\{' AND metadata::jsonb->>'serviceSlug' = 'cv_fix_lite'))`,
        P,
      ),
      // Checks before funnel tracking started still count toward "total checks" history.
      pool.query(`SELECT COUNT(*)::int AS n FROM tool_usage WHERE tool_name = 'ats_cv_checker' AND created_at >= $1 AND created_at < $2`, P),
    ]);

    const t = totals.rows[0];
    const rev = revenue.rows[0];
    const pf = payFail.rows[0];
    const pct = (a: number, b: number) => (b > 0 ? Math.round((1000 * a) / b) / 10 : null);
    res.json({
      range: { from: from.toISOString(), to: to.toISOString(), granularity: gran },
      totals: {
        ...t,
        all_checks_tool_usage: legacyChecks.rows[0]?.n ?? 0,
        conversion_rate: pct(t.paid, t.completed),
        click_rate: pct(t.revamp_clicks, t.recommendations_shown),
        revenue_per_unique_user: t.unique_users > 0 ? Math.round((t.attributed_revenue / t.unique_users) * 100) / 100 : null,
        delivery_failure_rate: pct(t.delivery_failed, t.paid),
      },
      revenue: rev,
      payments: { ...pf, failure_rate: pct(pf.failed, pf.failed + pf.succeeded) },
      bands: bands.rows.map((b: any) => ({ ...b, conversion_rate: pct(b.paid, b.checks) })),
      variants: variants.rows.map((v: any) => ({ ...v, conversion_rate: pct(v.paid, v.checks), click_rate: pct(v.clicks, v.checks) })),
      series: series.rows,
      notes: [
        "Revenue counts only orders with a confirmed payment (paid_at set) and no processed refund.",
        "Attributed revenue = CV Revamp orders started from a free CV check. CV Revamp revenue = all CV Revamp orders in the period.",
        "A/B: call a winner only once each variant has 200+ checks; compare 'paid' (purchases), not clicks.",
      ],
    });
  });
}
