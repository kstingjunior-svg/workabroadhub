/**
 * 2026-12-21 — "Continue where you left off" (Tony).
 *
 * Inside the Google Play app nothing can be bought (consumption-only). When a signed-in
 * user taps a paid service there, the app records WHAT they wanted here. The next time
 * they sign in on workabroadhub.tech (a normal browser), the website shows
 * "Continue: <service>" with a button to that page. The app itself never links out to a
 * payment page — Google allows the website to remind the user; the app only stores it.
 *
 * Stored in analytics_events (no new table): event_type "purchase_intent".
 *   event_name "recorded" — { path, label }
 *   event_name "closed"   — the user continued or dismissed it on the website
 * Shown for 7 days, until closed, or until the user makes any successful payment.
 */
import type { Express, RequestHandler } from "express";
import { pool } from "../db";

export const INTENT_DAYS = 7;

/** Same-site page paths only (never /api, never another host). */
export function cleanIntentPath(raw: unknown): string | null {
  const p = String(raw ?? "").trim();
  if (!p.startsWith("/") || p.startsWith("//") || p.length > 300) return null;
  if (/^\/api(\/|$)/i.test(p)) return null;
  if (!/^\/[A-Za-z0-9/_\-?=&.%]*$/.test(p)) return null;
  return p;
}

export function cleanIntentLabel(raw: unknown): string {
  const s = String(raw ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  return s || "the service you were looking at";
}

export function registerPurchaseIntentRoutes(app: Express, isAuthenticated: RequestHandler) {
  const uid = (req: any): string | null => req.user?.claims?.sub ?? req.user?.id ?? null;

  app.post("/api/purchase-intent", isAuthenticated, async (req: any, res) => {
    try {
      const userId = uid(req);
      const path = cleanIntentPath(req.body?.path);
      if (!userId) return res.status(401).json({ message: "Please sign in." });
      if (!path) return res.status(400).json({ message: "Invalid page." });
      const label = cleanIntentLabel(req.body?.label);
      // One row per user+path per hour is plenty (repeat taps don't pile up).
      await pool.query(
        `INSERT INTO analytics_events (user_id, session_id, event_type, event_name, event_category, event_data, page)
         SELECT $1, 'purchase-intent', 'purchase_intent', 'recorded', 'play_app', $2::jsonb, $3
          WHERE NOT EXISTS (SELECT 1 FROM analytics_events WHERE user_id = $1 AND event_type = 'purchase_intent'
                              AND event_name = 'recorded' AND page = $3 AND created_at > NOW() - INTERVAL '1 hour')`,
        [userId, JSON.stringify({ path, label }), path],
      );
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ message: "Could not save." });
    }
  });

  app.get("/api/purchase-intent/latest", isAuthenticated, async (req: any, res) => {
    try {
      const userId = uid(req);
      if (!userId) return res.json({ intent: null });
      const { rows } = await pool.query(
        `SELECT r.event_data->>'path' AS path, r.event_data->>'label' AS label, r.created_at
           FROM analytics_events r
          WHERE r.user_id = $1 AND r.event_type = 'purchase_intent' AND r.event_name = 'recorded'
            AND r.created_at > NOW() - make_interval(days => $2)
            AND NOT EXISTS (SELECT 1 FROM analytics_events c WHERE c.user_id = $1 AND c.event_type = 'purchase_intent'
                              AND c.event_name = 'closed' AND c.created_at >= r.created_at)
            AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.user_id = $1 AND p.status IN ('success','completed')
                              AND p.created_at >= r.created_at)
          ORDER BY r.created_at DESC LIMIT 1`,
        [userId, INTENT_DAYS],
      );
      res.set("Cache-Control", "no-store");
      res.json({ intent: rows[0] ? { path: rows[0].path, label: rows[0].label, at: rows[0].created_at } : null });
    } catch {
      res.json({ intent: null });
    }
  });

  app.post("/api/purchase-intent/close", isAuthenticated, async (req: any, res) => {
    try {
      const userId = uid(req);
      if (!userId) return res.status(401).json({ message: "Please sign in." });
      const how = req.body?.how === "continued" ? "continued" : "dismissed";
      await pool.query(
        `INSERT INTO analytics_events (user_id, session_id, event_type, event_name, event_category, event_data)
         VALUES ($1, 'purchase-intent', 'purchase_intent', 'closed', 'website', $2::jsonb)`,
        [userId, JSON.stringify({ how })],
      );
      res.json({ ok: true });
    } catch {
      res.status(500).json({ message: "Could not save." });
    }
  });
}
