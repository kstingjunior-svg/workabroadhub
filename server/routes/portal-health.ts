/**
 * Admin: portal link health (2026-11-29).
 *   GET  /api/admin/portal-health      summary + links needing attention
 *   POST /api/admin/portal-health/run  start a full check now (runs in background)
 */
import type { Express, RequestHandler } from "express";
import { pool } from "../db";
import { runPortalLinkCheck, isPortalCheckRunning } from "../lib/portal-link-checker";

export function registerPortalHealthRoutes(app: Express, isAuthenticated: RequestHandler, isAdmin: RequestHandler): void {
  app.get("/api/admin/portal-health", isAuthenticated, isAdmin, async (_req, res) => {
    const [{ rows: summary }, { rows: attention }] = await Promise.all([
      pool.query(
        `SELECT COALESCE(check_status, 'unchecked') AS status, COUNT(*)::int AS n, MAX(last_checked_at) AS last_run
           FROM job_links WHERE is_active GROUP BY 1 ORDER BY 1`,
      ),
      pool.query(
        `SELECT j.id, c.code AS country, j.name, j.url, j.check_status, j.check_http, j.check_error,
                j.consecutive_failures, j.last_checked_at, j.last_verified
           FROM job_links j JOIN countries c ON c.id = j.country_id
          WHERE j.is_active AND (j.check_status IN ('broken','error'))
          ORDER BY j.consecutive_failures DESC, c.code, j.name`,
      ),
    ]);
    res.json({ summary, attention, needsAttention: attention.filter((a: any) => a.consecutive_failures >= 2).length, running: isPortalCheckRunning() });
  });

  app.post("/api/admin/portal-health/run", isAuthenticated, isAdmin, async (_req, res) => {
    if (isPortalCheckRunning()) return res.status(409).json({ started: false, message: "A check is already running." });
    runPortalLinkCheck().catch((e) => console.error("[portal-check] manual run failed:", e?.message));
    res.status(202).json({ started: true, message: "Portal check started — results in about a minute." });
  });
}
