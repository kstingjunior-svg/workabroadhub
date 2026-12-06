# Visitor analytics — live visitors, today's visitors, registered users

One backend source of truth for three distinct metrics, shown identically on the public site and the admin dashboard.

| Metric | Definition | Storage / source |
|---|---|---|
| **Live visitors** (measured) | Browsers with a heartbeat in the last **60 s** (heartbeat every **20 s**). One browser = one visitor, however many tabs. | Redis sorted sets `live:visitors`, `live:auth`, `live:sec:{jobs,cv,visa,agencies,other}` (score = last heartbeat ms). Fallback: Postgres `live_visitors`. |
| **Today's visitors** (measured) | Distinct browsers seen since 00:00 **Africa/Nairobi**. | Postgres `visitor_daily` — PK `(day, visitor_id)` makes duplicates impossible; each day keeps its own rows (history). |
| **Registered users** (measured) | Accounts not deleted, not deactivated, not staff/test (`MEMBER_SQL`). | `users` table via `getPublicStats().registeredMembers` — same figure everywhere (public, admin overview, analytics). |
| **Conversion rate** (calculated) | New registrations ÷ unique visitors × 100, same Nairobi day/range. Weekly/monthly uniques are distinct browsers over the period. | Computed in `server/lib/visitor-analytics.ts`. |

## Identity & security
- `GET /api/public/visitor-id` issues a **signed** id `v1.<uuid>.<hmac>` (HMAC-SHA256 with `VISITOR_ID_SECRET`, falls back to `SESSION_SECRET`). Forged ids are rejected. Issue rate: 300/IP/hour.
- Legacy unsigned UUIDs (tabs opened before this release) are accepted until **2027-01-06**.
- Per-IP cap: 60 distinct visitor ids per 60 s window (generous for carrier CGNAT).
- Signed-in status comes from the **server session** (cookie on the WebSocket upgrade / HTTP request), never from the client.
- New tables are server-only with RLS enabled and no policies (Supabase anon/authenticated roles can't read them). Public endpoints return only the three aggregates; breakdowns are admin-only.

## Endpoints
- `WS /ws/presence-count` — `identify {visitorId, path}`, `hb {path, nav?}`; server pushes `{live, today, registered, date, asOf, stale}`.
- `GET /api/public/presence?vid&path` — HTTP heartbeat fallback (returns the same metrics).
- `GET /api/public/visitor-metrics` — public aggregates.
- `GET /api/admin/visitor-analytics?from&to&granularity=day|week|month` — admin only.
- Admin page: **/admin/visitor-analytics**.

## Background jobs (every instance, idempotent)
- Minute sampler → `live_visitor_samples` (PK on the minute → no duplicates across instances). Kept 400 days.
- Cleanup of expired `live_visitors` rows every 60 s. Redis sets are trimmed on every read.

## Migrations
- `0074_live_visitors.sql`, `0075_visitor_analytics.sql`.

## Environment
- `REDIS_URL` (already set on Render). Optional `VISITOR_ID_SECRET` (else `SESSION_SECRET`).

## Manual checks
1. Open the homepage in two different browsers: "people browsing now" and "visitors today" both rise by 2; the admin page shows the same numbers.
2. Open 3 tabs in one browser and navigate around: live rises by 1 only; today by 1 only.
3. Close a browser: live drops within ~60 s; today does not drop.
4. Deploy/restart: numbers carry over (no reset).
5. `/api/public/visitor-metrics` equals the homepage and admin headline figures.

Tests: `tests/api/live-visitors.test.ts` (1/2/10/50/100/500 simulated visitors, tabs, navigation, closures, short disconnects, signed-in split, Nairobi midnight rollover, forged ids, IP cap, Redis outage, restarts/instances).
