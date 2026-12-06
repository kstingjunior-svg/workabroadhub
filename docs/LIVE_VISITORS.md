# Live "people browsing now" counter

One global number for the whole site (every landing page, dashboard, admin quick panel).

## How it works
- **Store (shared):** Redis sorted set `live:visitors` — member = visitorId, score = last heartbeat (ms).
  Count = members seen in the last **45 s** (`PRESENCE_TTL_MS`). Expired members are trimmed on every read.
  **Fallback:** Postgres table `live_visitors` (migration `0074`) if Redis is unreachable. There is no in-memory counter.
- **Identity:** one `visitorId` per browser (`localStorage.wah_visitor_id`, validated `^[A-Za-z0-9_-]{8,100}$`). Several tabs = 1 visitor.
- **Heartbeat:** every 15 s over the `/ws/presence-count` WebSocket (`{type:"hb"}`), plus a server-side keepalive while the socket is open.
  If the WebSocket can't connect, the browser polls `GET /api/public/presence?vid=…` every 15 s (also a heartbeat).
- **Real-time:** each server instance re-reads the shared count every 3 s (and 300 ms after a local heartbeat) and pushes it to its sockets when it changes.
- **Abuse guard:** max 60 distinct visitorIds per IP per 45 s window (generous for carrier CGNAT).
- **Client:** `useLiveVisitorCount()` — one connection per tab shared by all components; exponential backoff (1.5 s → 2 min), instant reconnect on tab focus.

Code: `server/lib/live-visitors.ts`, `server/websocket.ts` (presence-count channel), `GET /api/public/presence` and `liveVisitors` in `/api/public/stats` (`server/routes.ts`), `client/src/hooks/use-live-visitor-count.ts`. Tests: `tests/api/live-visitors.test.ts`.

Note: "Signed-in users online now" on the admin dashboard is a different, deliberately separate metric (active_sessions).

## Environment
- `REDIS_URL` — already set on Render (`[Redis] connected` at boot). Nothing new required.
- Without Redis the Postgres fallback is used automatically.

## Testing consistency
1. Open the landing page and the dashboard in two browsers (or one normal + one incognito window): both show the same number, and it goes up by 2.
2. Open 3 tabs in the same browser: the number goes up by 1 only.
3. Close a browser: it drops within ~45 s on every page.
4. `curl https://workabroadhub.tech/api/public/presence` before and after a deploy: the number carries over (no reset to 0).
5. Redis check: `ZCOUNT live:visitors (<now_ms-45000> +inf` equals the number shown.
