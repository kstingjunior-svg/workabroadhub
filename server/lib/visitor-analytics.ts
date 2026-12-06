/**
 * Visitor analytics — read side. The ONE place the three headline metrics are
 * computed, used by the public homepage counters, the presence WebSocket and
 * the admin dashboard alike (so they can never disagree):
 *
 *   live       — getLiveBreakdown() (shared Redis/Postgres presence, 60 s TTL)
 *   today      — COUNT(*) FROM visitor_daily WHERE day = today (Africa/Nairobi)
 *   registered — platform-stats registeredMembers (users table, MEMBER_SQL:
 *                not deleted, not deactivated, not staff/test accounts)
 *
 * Conversion rate (calculated, not measured):
 *   new registrations on Nairobi day D  ÷  unique visitors on Nairobi day D  × 100
 * Both sides use the same Nairobi calendar day. "New registrations" = accounts
 * created that day that are members under MEMBER_SQL (so deleted/test accounts
 * are excluded and an account is only ever counted on its creation day).
 */
import { pool } from "../db";
import { getLiveBreakdown, nairobiDate, TIMEZONE, type LiveBreakdown } from "./live-visitors";
import { getPublicStats, MEMBER_SQL } from "./platform-stats";

// users.created_at is "timestamp without time zone" holding UTC.
const USER_DAY_SQL = `((u.created_at AT TIME ZONE 'UTC') AT TIME ZONE '${TIMEZONE}')::date`;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

let todayCache: { at: number; day: string; n: number } | null = null;
/** Unique visitors for the current Nairobi day (15 s cache). */
export async function getTodayVisitors(): Promise<{ day: string; unique: number }> {
  const day = nairobiDate();
  if (todayCache && todayCache.day === day && Date.now() - todayCache.at < 15_000) return { day, unique: todayCache.n };
  try {
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM visitor_daily WHERE day = $1::date`, [day]);
    const n = Number(rows[0]?.n ?? 0);
    todayCache = { at: Date.now(), day, n };
    return { day, unique: n };
  } catch (e: any) {
    console.warn("[visitor-analytics] today", e?.message);
    return { day, unique: todayCache?.day === day ? todayCache.n : 0 };
  }
}

export interface PublicVisitorMetrics {
  live: number;
  today: number;
  registered: number | null;
  date: string;
  timezone: string;
  asOf: string;
  stale: boolean;
}

/** The approved PUBLIC aggregate metrics (no breakdowns, no individuals). */
export async function getPublicVisitorMetrics(): Promise<PublicVisitorMetrics> {
  const [live, today, ps] = await Promise.all([getLiveBreakdown(), getTodayVisitors(), getPublicStats()]);
  return {
    live: live.total,
    today: today.unique,
    registered: ps.registeredMembers,
    date: today.day,
    timezone: TIMEZONE,
    asOf: new Date().toISOString(),
    stale: Boolean((live as any).stale),
  };
}

// ── Admin analytics ──────────────────────────────────────────────────────────
export interface AdminVisitorAnalytics {
  timezone: string;
  generatedAt: string;
  trackingStartedOn: string | null;
  live: LiveBreakdown & { stale?: boolean };
  today: { date: string; unique: number; authenticated: number; anonymous: number; newRegistrations: number; trackedRegistrations: number; conversionRate: number | null };
  yesterday: { date: string; unique: number; newRegistrations: number; trackedRegistrations: number; conversionRate: number | null };
  registered: { total: number | null; newToday: number; newYesterday: number; last7: number; prev7: number; growth7Pct: number | null };
  range: { from: string; to: string; granularity: "day" | "week" | "month" };
  series: Array<{ period: string; uniqueVisitors: number; authenticatedVisitors: number; newRegistrations: number; trackedRegistrations: number; conversionRate: number | null; tracked: boolean }>;
  totals: { uniqueVisitors: number; newRegistrations: number; trackedRegistrations: number; conversionRate: number | null };
  hourlyToday: Array<{ hour: number; newVisitors: number; avgLive: number | null; peakLive: number | null }>;
  liveTrend: Array<{ at: string; live: number; authenticated: number }>;
  sectionsToday: Record<string, number>;
}

const rate = (regs: number, visitors: number) => (visitors > 0 ? Math.round((regs / visitors) * 10000) / 100 : null);

async function newRegistrationsOn(day: string, since: Date | null): Promise<{ all: number; tracked: number }> {
  // `tracked` = registrations made while visitor tracking was running, so the
  // conversion rate never divides a full day's sign-ups by a partial day's
  // visitors (2026-12-06 demo caught 44 ÷ 8 = 550 % on the launch day).
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n,
            COUNT(*) FILTER (WHERE $2::timestamptz IS NOT NULL AND u.created_at >= ($2::timestamptz AT TIME ZONE 'UTC'))::int AS t
       FROM users u WHERE ${MEMBER_SQL} AND ${USER_DAY_SQL} = $1::date`,
    [day, since],
  );
  return { all: Number(rows[0]?.n ?? 0), tracked: Number(rows[0]?.t ?? 0) };
}

export async function getAdminVisitorAnalytics(opts: { from?: string; to?: string; granularity?: string }): Promise<AdminVisitorAnalytics> {
  const todayDay = nairobiDate();
  const yDay = addDays(todayDay, -1);
  const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  let to = isDay(opts.to) ? opts.to! : todayDay;
  let from = isDay(opts.from) ? opts.from! : addDays(to, -29);
  if (from > to) [from, to] = [to, from];
  // Cap at ~3 years to keep the query bounded.
  if (Date.parse(to) - Date.parse(from) > 1100 * 86400000) from = addDays(to, -1100);
  const gran = (["day", "week", "month"].includes(String(opts.granularity)) ? opts.granularity : "day") as "day" | "week" | "month";

  // When visitor tracking began — conversion only counts registrations made
  // after this moment (see newRegistrationsOn).
  const startRow = await pool.query(`SELECT MIN(day)::text AS d, MIN(first_seen) AS ts FROM visitor_daily`);
  const trackingSince: Date | null = startRow.rows[0]?.ts ? new Date(startRow.rows[0].ts) : null;

  const [live, todayRow, yRow, regToday, regY, reg7, ps, hourly, samples, seriesRows, totalsRow, sections] = await Promise.all([
    getLiveBreakdown(),
    pool.query(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE user_id IS NOT NULL)::int AS a FROM visitor_daily WHERE day = $1::date`, [todayDay]),
    pool.query(`SELECT COUNT(*)::int AS n FROM visitor_daily WHERE day = $1::date`, [yDay]),
    newRegistrationsOn(todayDay, trackingSince),
    newRegistrationsOn(yDay, trackingSince),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE ${USER_DAY_SQL} > $1::date - 7)::int AS last7,
              COUNT(*) FILTER (WHERE ${USER_DAY_SQL} <= $1::date - 7 AND ${USER_DAY_SQL} > $1::date - 14)::int AS prev7
         FROM users u WHERE ${MEMBER_SQL} AND u.created_at > now() - interval '16 days'`,
      [todayDay],
    ),
    getPublicStats(),
    pool.query(
      `SELECT EXTRACT(hour FROM first_seen AT TIME ZONE '${TIMEZONE}')::int AS h, COUNT(*)::int AS n
         FROM visitor_daily WHERE day = $1::date GROUP BY 1`,
      [todayDay],
    ),
    pool.query(
      `SELECT sampled_at, live, authenticated FROM live_visitor_samples
        WHERE sampled_at > now() - interval '24 hours' ORDER BY sampled_at`,
    ),
    pool.query(
      `WITH v AS (
         SELECT date_trunc($3, day)::date AS p, COUNT(DISTINCT visitor_id)::int AS uv,
                COUNT(DISTINCT visitor_id) FILTER (WHERE user_id IS NOT NULL)::int AS av
           FROM visitor_daily WHERE day BETWEEN $1::date AND $2::date GROUP BY 1),
       r AS (
         SELECT date_trunc($3, ${USER_DAY_SQL})::date AS p, COUNT(*)::int AS nr,
                COUNT(*) FILTER (WHERE $4::timestamptz IS NOT NULL AND u.created_at >= ($4::timestamptz AT TIME ZONE 'UTC'))::int AS nrt
           FROM users u WHERE ${MEMBER_SQL} AND ${USER_DAY_SQL} BETWEEN $1::date AND $2::date GROUP BY 1),
       periods AS (
         SELECT DISTINCT date_trunc($3, g)::date AS p FROM generate_series($1::date, $2::date, interval '1 day') g)
       SELECT periods.p::text AS period, COALESCE(v.uv, 0) AS uv, COALESCE(v.av, 0) AS av, COALESCE(r.nr, 0) AS nr, COALESCE(r.nrt, 0) AS nrt
         FROM periods LEFT JOIN v USING (p) LEFT JOIN r USING (p) ORDER BY periods.p`,
      [from, to, gran, trackingSince],
    ),
    pool.query(
      `SELECT (SELECT COUNT(DISTINCT visitor_id)::int FROM visitor_daily WHERE day BETWEEN $1::date AND $2::date) AS uv,
              (SELECT COUNT(*)::int FROM users u WHERE ${MEMBER_SQL} AND ${USER_DAY_SQL} BETWEEN $1::date AND $2::date) AS nr,
              (SELECT COUNT(*)::int FROM users u WHERE ${MEMBER_SQL} AND ${USER_DAY_SQL} BETWEEN $1::date AND $2::date
                  AND $3::timestamptz IS NOT NULL AND u.created_at >= ($3::timestamptz AT TIME ZONE 'UTC')) AS nrt`,
      [from, to, trackingSince],
    ),
    pool.query(`SELECT COALESCE(first_section, 'other') AS s, COUNT(*)::int AS n FROM visitor_daily WHERE day = $1::date GROUP BY 1`, [todayDay]),
  ]);

  const trackingStartedOn: string | null = startRow.rows[0]?.d ?? null;
  const todayUnique = Number(todayRow.rows[0]?.n ?? 0);
  const todayAuth = Number(todayRow.rows[0]?.a ?? 0);
  const yUnique = Number(yRow.rows[0]?.n ?? 0);
  const last7 = Number(reg7.rows[0]?.last7 ?? 0), prev7 = Number(reg7.rows[0]?.prev7 ?? 0);

  // Hourly: new unique visitors per Nairobi hour + avg/peak live from minute samples.
  const hourMap = new Map<number, number>(hourly.rows.map((r: any) => [Number(r.h), Number(r.n)]));
  const sampleByHour = new Map<number, number[]>();
  for (const s of samples.rows as any[]) {
    const at = new Date(s.sampled_at).getTime();
    if (nairobiDate(at) !== todayDay) continue;
    const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, hour: "2-digit", hour12: false }).format(new Date(at))) % 24;
    if (!sampleByHour.has(h)) sampleByHour.set(h, []);
    sampleByHour.get(h)!.push(Number(s.live));
  }
  const nowHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, hour: "2-digit", hour12: false }).format(new Date())) % 24;
  const hourlyToday = Array.from({ length: nowHour + 1 }, (_, h) => {
    const arr = sampleByHour.get(h) ?? [];
    return {
      hour: h,
      newVisitors: hourMap.get(h) ?? 0,
      avgLive: arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null,
      peakLive: arr.length ? Math.max(...arr) : null,
    };
  });

  // Live trend (24 h): 10-minute buckets, peak value per bucket.
  const buckets = new Map<number, { live: number; authenticated: number }>();
  for (const s of samples.rows as any[]) {
    const t = Math.floor(new Date(s.sampled_at).getTime() / 600000) * 600000;
    const prev = buckets.get(t);
    if (!prev || Number(s.live) > prev.live) buckets.set(t, { live: Number(s.live), authenticated: Number(s.authenticated) });
  }
  const liveTrend = [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ at: new Date(t).toISOString(), ...v }));

  const series = (seriesRows.rows as any[]).map((r) => {
    const uv = Number(r.uv), nr = Number(r.nr), nrt = Number(r.nrt);
    const tracked = uv > 0;
    return { period: r.period, uniqueVisitors: uv, authenticatedVisitors: Number(r.av), newRegistrations: nr, trackedRegistrations: nrt, conversionRate: tracked ? rate(nrt, uv) : null, tracked };
  });
  const tUv = Number(totalsRow.rows[0]?.uv ?? 0), tNr = Number(totalsRow.rows[0]?.nr ?? 0), tNrt = Number(totalsRow.rows[0]?.nrt ?? 0);

  return {
    timezone: TIMEZONE,
    generatedAt: new Date().toISOString(),
    trackingStartedOn,
    live,
    today: { date: todayDay, unique: todayUnique, authenticated: todayAuth, anonymous: todayUnique - todayAuth, newRegistrations: regToday.all, trackedRegistrations: regToday.tracked, conversionRate: rate(regToday.tracked, todayUnique) },
    yesterday: { date: yDay, unique: yUnique, newRegistrations: regY.all, trackedRegistrations: regY.tracked, conversionRate: rate(regY.tracked, yUnique) },
    registered: { total: ps.registeredMembers, newToday: regToday.all, newYesterday: regY.all, last7, prev7, growth7Pct: prev7 > 0 ? Math.round(((last7 - prev7) / prev7) * 1000) / 10 : null },
    range: { from, to, granularity: gran },
    series,
    totals: { uniqueVisitors: tUv, newRegistrations: tNr, trackedRegistrations: tNrt, conversionRate: rate(tNrt, tUv) },
    hourlyToday,
    liveTrend,
    sectionsToday: Object.fromEntries((sections.rows as any[]).map((r) => [r.s, Number(r.n)])),
  };
}
