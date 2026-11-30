/**
 * Weekly portal link checker (2026-11-29).
 *
 * Visits every ACTIVE job portal (job_links) and records the result:
 *   ok       2xx/3xx                         → reachable; last_verified = now
 *   blocked  401/403/405/406/429/999         → site is up but refuses bots
 *                                              (LinkedIn, Cloudflare…) → treated
 *                                              as reachable; last_verified = now
 *   broken   404/410                          → page gone
 *   error    5xx, DNS, TLS, timeout           → could be temporary
 * broken/error increment consecutive_failures; 2+ in a row = "needs attention"
 * for an admin. Nothing is deactivated or deleted automatically.
 *
 * last_verified only moves when the link actually answered, so the
 * "Checked …" date on the dashboard stays truthful.
 */
import { pool } from "../db";

export type CheckStatus = "ok" | "blocked" | "broken" | "error";

const BLOCKED = new Set([401, 403, 405, 406, 429, 999]);
const TIMEOUT_MS = 15_000;
const CONCURRENCY = 6;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 WorkAbroadHub-LinkCheck/1.0";

export function classify(status: number | null, err?: string | null): CheckStatus {
  if (status === null) return "error";
  if (status >= 200 && status < 400) return "ok";
  if (BLOCKED.has(status)) return "blocked";
  if (status === 404 || status === 410) return "broken";
  return "error";
}

const BOT_STALL_HOSTS = ["naukrigulf.com", "eures.praca.gov.pl"];
export function isBotStallHost(url: string): boolean {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    return BOT_STALL_HOSTS.some((b) => h === b || h.endsWith("." + b));
  } catch { return false; }
}

export async function checkUrl(url: string): Promise<{ status: CheckStatus; http: number | null; error: string | null }> {
  const attempt = async (method: "HEAD" | "GET") => {
    const r = await fetch(url, {
      method,
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "en" },
    });
    try { await r.body?.cancel(); } catch { /* ignore */ }
    return r.status;
  };
  try {
    let http = await attempt("HEAD");
    // Many servers reject or mishandle HEAD — confirm with GET before judging.
    if (http >= 400) http = await attempt("GET");
    return { status: classify(http), http, error: null };
  } catch (e: any) {
    const msg = String(e?.cause?.code || e?.name || e?.message || "fetch failed").slice(0, 200);
    // Some sites stall or drop automated requests but load fine for real
    // visitors (confirmed in a browser from Kenya, 2026-11-30). Treat a
    // timeout/socket drop from them as "blocked" (reachable), not broken.
    if (isBotStallHost(url) && /timeout|socket|abort/i.test(msg)) {
      return { status: "blocked", http: null, error: msg };
    }
    return { status: "error", http: null, error: msg };
  }
}

let running = false;
export function isPortalCheckRunning(): boolean { return running; }

export async function runPortalLinkCheck(): Promise<{ checked: number; ok: number; blocked: number; broken: number; error: number; needsAttention: number } | null> {
  if (running) return null;
  running = true;
  try {
    const { rows } = await pool.query<{ id: string; url: string }>(
      `SELECT id, url FROM job_links WHERE is_active AND url IS NOT NULL AND url <> ''`,
    );
    const tally = { checked: 0, ok: 0, blocked: 0, broken: 0, error: 0, needsAttention: 0 };
    let i = 0;
    const worker = async () => {
      while (i < rows.length) {
        const row = rows[i++];
        const r = await checkUrl(row.url);
        tally.checked++; tally[r.status]++;
        const alive = r.status === "ok" || r.status === "blocked";
        await pool.query(
          `UPDATE job_links
              SET check_status = $2, check_http = $3, check_error = $4, last_checked_at = NOW(),
                  consecutive_failures = CASE WHEN $5 THEN 0 ELSE consecutive_failures + 1 END,
                  last_verified = CASE WHEN $5 THEN NOW() ELSE last_verified END
            WHERE id = $1`,
          [row.id, r.status, r.http, r.error, alive],
        ).catch((e) => console.warn("[portal-check] update failed", row.id, e?.message));
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const { rows: [na] } = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM job_links WHERE is_active AND consecutive_failures >= 2`,
    );
    tally.needsAttention = na?.n ?? 0;
    console.log(`[portal-check] done ${JSON.stringify(tally)}`);
    // Dashboard "Checked …" dates come from a 10-min cache — refresh it now.
    try { (await import("../routes/destination-stats")).loadDestinationStats(true).catch(() => {}); } catch { /* ignore */ }
    return tally;
  } finally {
    running = false;
  }
}

/** Runs once a week: checks daily whether the last full run is >7 days old. */
export function startPortalLinkCheckScheduler(): void {
  const tick = async () => {
    try {
      const { rows: [r] } = await pool.query<{ last: Date | null }>(
        `SELECT MAX(last_checked_at) AS last FROM job_links WHERE is_active`,
      );
      const last = r?.last ? new Date(r.last).getTime() : 0;
      if (Date.now() - last > 7 * 24 * 60 * 60 * 1000) await runPortalLinkCheck();
    } catch (e: any) {
      console.warn("[portal-check] scheduler tick failed:", e?.message);
    }
  };
  setTimeout(tick, 10 * 60 * 1000).unref?.();                  // 10 min after boot
  setInterval(tick, 24 * 60 * 60 * 1000).unref?.();            // then daily check
}
