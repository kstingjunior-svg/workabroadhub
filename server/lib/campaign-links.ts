/**
 * Campaign links — 2026-12-15 (Tony: start advertising on TikTok / Facebook).
 *
 *   https://workabroadhub.tech/go/tiktok              → homepage
 *   https://workabroadhub.tech/go/tiktok/scam-wall    → Scam Wall
 *   https://workabroadhub.tech/go/facebook/cv         → ATS CV checker  …
 *
 * Each click is recorded in the existing analytics_events table (no new
 * tables), a 30-day "wah_src" cookie remembers where the visitor came from,
 * and when that visitor is signed in we record once that their account came
 * through that source — so the weekly report can show clicks → accounts →
 * payments per platform. No personal data is stored beyond what the site
 * already keeps (user id, page, user agent).
 */
import type { Express, Request, Response, NextFunction } from "express";
import { pool } from "../db";

export const CAMPAIGN_SOURCES = ["tiktok", "facebook", "instagram", "whatsapp", "youtube", "x", "poster", "nanjila", "google"] as const;
export type CampaignSource = (typeof CAMPAIGN_SOURCES)[number];

export const CAMPAIGN_DESTINATIONS: Record<string, string> = {
  "": "/",
  home: "/",
  "scam-wall": "/scam-wall",
  agency: "/nea-agencies",
  cv: "/tools/ats-cv-checker",
  offer: "/tools/offer-check",
  visa: "/tools/visa-check",
  "scam-check": "/tools/job-scam-checker",
  report: "/report-scam",
  pricing: "/pricing",
  services: "/services",
  referral: "/referrals",
  // 2026-12-31 (Tony: WhatsApp Business catalogue — tap a service, land on it).
  revamp: "/services/order/cv_fix_lite",
  "write-cv": "/tools/write-from-scratch",
  "cover-letter": "/services/order/ats_cover_bundle",
  motivation: "/services/order/motivation_letter",
  sop: "/services/order/sop_writing",
  ielts: "/tools/ielts-verify",
  "visit-visa": "/visit-visas",
  // 2026-12-31 (Tony): "Register & start applying" how-to video → sign-up page.
  signup: "/signup",
};

const COOKIE = "wah_src";
const COOKIE_USER = "wah_src_u";

export function readCookie(req: Request, name: string): string | null {
  const raw = String(req.headers.cookie ?? "");
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

/** Validate /go/:source/:dest — returns where to send the visitor, or null. */
export function resolveCampaign(source: string, dest = ""): { source: CampaignSource; path: string; dest: string } | null {
  const s = String(source || "").toLowerCase();
  const d = String(dest || "").toLowerCase();
  if (!(CAMPAIGN_SOURCES as readonly string[]).includes(s)) return null;
  if (!(d in CAMPAIGN_DESTINATIONS)) return null;
  // 2026-12-31: the Google Business how-to video sells the KES 300 cover letter
  // (Write From Scratch), not the 700 CV + cover bundle the WhatsApp catalogue uses.
  if (s === "google" && d === "cover-letter") {
    return { source: "google", path: "/tools/write-from-scratch", dest: d };
  }
  return { source: s as CampaignSource, path: CAMPAIGN_DESTINATIONS[d], dest: d || "home" };
}

function userIdOf(req: any): string | null {
  return req.user?.claims?.sub ?? req.user?.id ?? req.session?.customUserId ?? null;
}

async function logEvent(type: string, source: string, data: Record<string, unknown>, req: Request, userId: string | null) {
  try {
    await pool.query(
      `INSERT INTO analytics_events (user_id, session_id, event_type, event_name, event_category, event_data, page, referrer, user_agent, created_at)
       VALUES ($1, $2, $3, $4, 'campaign', $5::jsonb, $6, $7, $8, NOW())`,
      [userId, String((req as any).sessionID ?? `campaign-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`).slice(0, 255),
       type, source, JSON.stringify(data), String((data as any).path ?? req.path).slice(0, 255),
       String(req.headers.referer ?? "").slice(0, 500) || null, String(req.headers["user-agent"] ?? "").slice(0, 500) || null],
    );
  } catch (e: any) {
    console.warn("[campaign] log failed:", e?.message);
  }
}

export function registerCampaignRoutes(app: Express): void {
  const handler = (req: Request, res: Response) => {
    const c = resolveCampaign(req.params.source, (req.params as any).dest ?? "");
    // no-store here too: a browser that hit a link before its destination existed
    // must not keep sending the visitor home once it does.
    if (!c) { res.setHeader("Cache-Control", "no-store"); return res.redirect(302, "/"); }
    const campaign = String(req.query.c ?? "").replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "organic";
    void logEvent("campaign_click", c.source, { dest: c.dest, path: c.path, campaign }, req, userIdOf(req));
    res.cookie(COOKIE, `${c.source}|${campaign}|${Date.now()}`, { maxAge: 30 * 86_400_000, sameSite: "lax", secure: process.env.NODE_ENV === "production", httpOnly: false, path: "/" });
    const qs = new URLSearchParams({ utm_source: c.source, utm_medium: "social", utm_campaign: campaign });
    res.setHeader("Cache-Control", "no-store");
    return res.redirect(302, `${c.path}?${qs.toString()}`);
  };
  app.get("/go/:source", handler);
  app.get("/go/:source/:dest", handler);
}

/** Once a visitor who came through a campaign link is signed in, record it (once). */
export function campaignAttribution() {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const src = readCookie(req, COOKIE);
      const uid = src ? userIdOf(req) : null;
      if (src && uid && readCookie(req, COOKIE_USER) !== String(uid)) {
        const [source, campaign, ts] = src.split("|");
        if ((CAMPAIGN_SOURCES as readonly string[]).includes(source)) {
          res.cookie(COOKIE_USER, String(uid), { maxAge: 30 * 86_400_000, sameSite: "lax", secure: process.env.NODE_ENV === "production", httpOnly: true, path: "/" });
          void logEvent("campaign_user", source, { campaign: campaign || "organic", clickedAt: Number(ts) || null }, req, String(uid));
        }
      }
    } catch { /* never block a request over attribution */ }
    next();
  };
}

/** Per-source funnel for the last `days` days: clicks → accounts (new / existing) → paying users + KES. */
export async function campaignReport(days = 7) {
  const { rows } = await pool.query(
    `WITH clicks AS (
       SELECT event_name AS source, count(*)::int AS clicks
         FROM analytics_events
        WHERE event_type = 'campaign_click' AND created_at > NOW() - make_interval(days => $1)
        GROUP BY 1
     ), attributed AS (
       SELECT DISTINCT ON (user_id) user_id, event_name AS source, created_at
         FROM analytics_events
        WHERE event_type = 'campaign_user' AND user_id IS NOT NULL AND created_at > NOW() - make_interval(days => $1)
        ORDER BY user_id, created_at
     ), accounts AS (
       SELECT a.source,
              count(*)::int AS accounts,
              count(*) FILTER (WHERE u.created_at >= a.created_at - INTERVAL '1 day')::int AS new_accounts
         FROM attributed a LEFT JOIN users u ON u.id::text = a.user_id
        GROUP BY 1
     ), paid AS (
       SELECT a.source, count(DISTINCT p.user_id)::int AS paying_users, COALESCE(sum(p.amount), 0)::int AS kes
         FROM attributed a
         JOIN payments p ON p.user_id::text = a.user_id
        WHERE p.status IN ('success', 'completed') AND p.created_at >= a.created_at
        GROUP BY 1
     )
     SELECT s.source, COALESCE(c.clicks, 0) AS clicks, COALESCE(ac.accounts, 0) AS accounts,
            COALESCE(ac.new_accounts, 0) AS new_accounts, COALESCE(p.paying_users, 0) AS paying_users, COALESCE(p.kes, 0) AS kes
       FROM (SELECT source FROM clicks UNION SELECT source FROM accounts UNION SELECT source FROM paid) s
       LEFT JOIN clicks c USING (source) LEFT JOIN accounts ac USING (source) LEFT JOIN paid p USING (source)
      ORDER BY clicks DESC`,
    [days],
  );
  return rows;
}
