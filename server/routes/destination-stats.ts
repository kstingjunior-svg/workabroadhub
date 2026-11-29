/**
 * GET /api/public/destination-stats (2026-11-29, Job Destinations redesign)
 *
 * Real numbers only. A country page is a set of VERIFIED JOB PORTALS (job_links),
 * so that is what we count — not "jobs". Per country:
 *   - portals:      active job_links rows (is_active = true)
 *   - lastChecked:  most recent job_links.last_verified (real timestamp)
 * Plus the number of Job Scout listings that are live right now (status
 * 'active' and not expired — the same rule the Job Scout page uses).
 *
 * No portal names or URLs are returned (those stay behind the paywall).
 * One grouped query + one count, cached in memory for 10 minutes.
 */
import type { Express, Request, Response } from "express";
import { pool } from "../db";

type Stats = {
  countries: Record<string, { portals: number; lastChecked: string | null }>;
  totals: { destinations: number; portals: number };
  scoutActive: number;
  generatedAt: string;
};

let cache: { at: number; data: Stats } | null = null;
const TTL_MS = 10 * 60 * 1000;

export async function loadDestinationStats(force = false): Promise<Stats> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.data;
  const [{ rows }, scout] = await Promise.all([
    pool.query<{ code: string; portals: number; last_checked: Date | null }>(
      `SELECT c.code,
              COUNT(j.id) FILTER (WHERE j.is_active)::int AS portals,
              MAX(j.last_verified) FILTER (WHERE j.is_active) AS last_checked
         FROM countries c
         LEFT JOIN job_links j ON j.country_id = c.id
        WHERE c.is_active
        GROUP BY c.code`,
    ),
    pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM scout_jobs
        WHERE status = 'active' AND (expires_at IS NULL OR expires_at > NOW())`,
    ).catch(() => ({ rows: [{ n: 0 }] })),
  ]);
  const countries: Stats["countries"] = {};
  let portals = 0;
  for (const r of rows) {
    countries[r.code] = { portals: r.portals, lastChecked: r.last_checked ? new Date(r.last_checked).toISOString() : null };
    portals += r.portals;
  }
  const data: Stats = {
    countries,
    totals: { destinations: rows.filter((r) => r.portals > 0).length, portals },
    scoutActive: scout.rows[0]?.n ?? 0,
    generatedAt: new Date().toISOString(),
  };
  cache = { at: Date.now(), data };
  return data;
}

export function registerDestinationStatsRoutes(app: Express): void {
  app.get("/api/public/destination-stats", async (_req: Request, res: Response) => {
    try {
      const data = await loadDestinationStats();
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json(data);
    } catch (err: any) {
      console.error("[destination-stats]", err?.message);
      res.status(503).json({ message: "Destination stats unavailable" });
    }
  });
}
