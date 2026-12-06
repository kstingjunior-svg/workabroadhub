/**
 * WebSocket Server — Real-time updates for both admin analytics and individual users.
 *
 * Admin channel:  ws[s]://host/ws/analytics  — receives payment events, new user signups,
 *                                               and live stats updates (user count, active now)
 * User channel:   ws[s]://host/ws/user       — receives plan-activated events for the logged-in user
 */

import { WebSocket, WebSocketServer } from "ws";
import type { Server } from "http";
import type { IncomingMessage } from "http";
import type { RequestHandler } from "express";
import {
  attach as presenceAttach,
  detach as presenceDetach,
  subscribePresence,
  getOnlineSnapshot,
  getPaidOnlineSnapshot,
  getOnlineCount,
  getPaidOnlineCount,
} from "./lib/presence";
import {
  touchVisitor,
  isValidVisitorId,
  startLiveVisitorJobs,
  HEARTBEAT_MS,
} from "./lib/live-visitors";
import { getPublicVisitorMetrics } from "./lib/visitor-analytics";
import { reportRejection } from "./lib/sentry";

// ── Stats provider ────────────────────────────────────────────────────────────
// Routes register a callback that supplies live stats for the 30s heartbeat.
type StatsProvider = () => Promise<{ totalUsers: number; proUsers: number; activeNow: number; activeAuthenticated: number }>;
let _statsProvider: StatsProvider | null = null;
export function setStatsProvider(fn: StatsProvider): void { _statsProvider = fn; }

let wss: WebSocketServer | null = null;
let userWss: WebSocketServer | null = null;
let visitorWss: WebSocketServer | null = null;

// Map userId → set of open WebSocket connections (same user can have multiple tabs)
const userConnections = new Map<string, Set<WebSocket>>();

/**
 * Extract the authenticated userId from an Express-session-backed request.
 * Supports both Replit OIDC (passport) and custom email/password auth.
 */
function sessionUserId(req: IncomingMessage): string | null {
  const s = (req as any).session;
  if (!s) return null;
  return (
    s.passport?.user?.claims?.sub ?? // Replit OIDC
    s.customUserId ??                // Email/password login
    null
  );
}

export function initWebSocketServer(httpServer: Server, sessionParser?: RequestHandler): void {
  // 2026-08 FIX (Tony's live audit — WS /ws/presence-count fails on prod):
  // socket.io ALSO attaches to httpServer via `initSocketIO(httpServer)` at
  // module load. When socket.io v4 registers its upgrade handler, it can
  // interfere with `ws.WebSocketServer({ server })` — the two libraries
  // race for the same 'upgrade' event and non-socket.io upgrades get
  // silently dropped.
  //
  // Fix: use `noServer: true` on every ws.WebSocketServer so ws does NOT
  // attach its own upgrade listener. We register ONE unified upgrade
  // dispatcher on httpServer that routes by URL path — socket.io still
  // handles /socket.io/*, we handle /ws/*. No race, no interference.
  // ── Admin analytics channel ───────────────────────────────────────────────
  wss = new WebSocketServer({ noServer: true });

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    // Only log analytics connections in debug mode to avoid log spam
    if (process.env.WS_DEBUG === "1") {
      console.log(`[WS] Analytics client connected from ${req.socket.remoteAddress}`);
    }
    ws.send(JSON.stringify({ type: "connected", message: "Revenue analytics stream active" }));

    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
    }, 30_000);

    // Send current stats immediately on connection so new admin tabs don't wait
    if (_statsProvider) {
      _statsProvider().then((data) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "stats_update", ...data, timestamp: Date.now() }));
        }
      }).catch((err) => reportRejection(err, 'websocket'));
    }

    // 2026-06 REAL-TIME: also send the current presence snapshot so a new
    // admin tab sees the Live Sessions panel populated immediately instead
    // of waiting for the next join/leave or 30 s heartbeat.
    try {
      const paidList = getPaidOnlineSnapshot();
      const allList  = getOnlineSnapshot();
      ws.send(JSON.stringify({
        type: "presence_update",
        totalOnline: getOnlineCount(),
        paidOnline:  getPaidOnlineCount(),
        paidUsers: paidList.map((p) => ({
          userId: p.userId, firstName: p.firstName, lastName: p.lastName,
          email: p.email, phone: p.phone, planId: p.planId,
          expiresAt: p.subscriptionExpiresAt, joinedAt: p.joinedAt,
          lastSeen: p.lastSeen, currentPage: p.currentPage,
        })),
        allUsers: allList.map((p) => ({ userId: p.userId, firstName: p.firstName, planId: p.planId })),
        timestamp: Date.now(),
      }));
    } catch { /* non-fatal */ }

    ws.on("close", () => { clearInterval(ping); if (process.env.WS_DEBUG === "1") console.log("[WS] Analytics client disconnected"); });
    ws.on("error", () => { clearInterval(ping); });
  });

  // 30-second heartbeat: push live stats to all connected admin clients
  setInterval(async () => {
    if (!_statsProvider || !wss || wss.clients.size === 0) return;
    try {
      const data = await _statsProvider();
      broadcastStatsUpdate(data);
    } catch (_e) {}
  }, 30_000);

  console.log("[WS] Analytics WebSocket server started on /ws/analytics");

  // ── User real-time channel ────────────────────────────────────────────────
  // Clients identify themselves by sending { type: "identify", userId: "..." }.
  // If a sessionParser is provided, the claimed userId is validated against the
  // server-side session — equivalent to Socket.io's socket.request.user?.id check.
  userWss = new WebSocketServer({ noServer: true });

  userWss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    let registeredUserId: string | null = null;

    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
    }, 30_000);

    const registerUser = (claimedId: string, serverVerifiedId: string | null) => {
      // If session validation is active, enforce that the claimed ID matches
      if (serverVerifiedId !== null && claimedId !== serverVerifiedId) {
        console.warn(`[WS/User] Identity mismatch — claimed: ${claimedId}, session: ${serverVerifiedId} — closing`);
        ws.send(JSON.stringify({ type: "error", message: "Identity validation failed" }));
        ws.close();
        return;
      }
      registeredUserId = claimedId;
      if (!userConnections.has(registeredUserId)) {
        userConnections.set(registeredUserId, new Set());
      }
      userConnections.get(registeredUserId)!.add(ws);
      ws.send(JSON.stringify({ type: "identified", userId: registeredUserId }));

      // 2026-06 REAL-TIME PRESENCE: as soon as a tab connects we look up the
      // user's identity + plan from the DB and add them to the presence
      // registry. Subsequent tabs from the same user just increment the
      // tab count (no DB read needed). Subscribers (broadcastPresence below)
      // push the new snapshot to admin + home clients instantly.
      (async () => {
        try {
          const { db } = await import("./db");
          const { users } = await import("@shared/models/auth");
          const { eq } = await import("drizzle-orm");
          const [u] = await db
            .select({
              email: users.email,
              firstName: users.firstName,
              lastName: users.lastName,
              phone: users.phone,
              plan: users.plan,
            })
            .from(users)
            .where(eq(users.id, claimedId))
            .limit(1);
          // Fetch active subscription for expiry tracking
          const { storage } = await import("./storage");
          const sub = await storage.getUserSubscription(claimedId).catch(() => null);
          presenceAttach(claimedId, {
            email:     u?.email     ?? null,
            firstName: u?.firstName ?? null,
            lastName:  u?.lastName  ?? null,
            phone:     u?.phone     ?? null,
            planId:    (sub?.plan as string | undefined) ?? u?.plan ?? "free",
            subscriptionExpiresAt: sub?.endDate ?? null,
          });
        } catch (err: any) {
          console.warn(`[WS/User] presence attach failed for ${claimedId}: ${err?.message}`);
          // Still register them as online so the count is right, just without details
          presenceAttach(claimedId);
        }
      })();

      console.log(`[WS/User] User ${registeredUserId} identified (tabs: ${userConnections.get(registeredUserId)!.size})${serverVerifiedId ? " ✓session" : ""}`);
    };

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "identify" && typeof msg.userId === "string" && msg.userId.length > 0) {
          if (sessionParser) {
            // Run session middleware on the HTTP upgrade request, then validate
            sessionParser(req as any, {} as any, () => {
              registerUser(msg.userId, sessionUserId(req));
            });
          } else {
            // No session parser — trust client (dev mode fallback)
            registerUser(msg.userId, null);
          }
        }
      } catch (_e) { /* ignore malformed messages */ }
    });

    ws.on("close", () => {
      clearInterval(ping);
      if (registeredUserId) {
        const conns = userConnections.get(registeredUserId);
        if (conns) {
          conns.delete(ws);
          if (conns.size === 0) userConnections.delete(registeredUserId);
        }
        // 2026-06 REAL-TIME: decrement presence. If this was the user's last
        // tab, presence.detach fires a "leave" event and the broadcaster
        // pushes the updated snapshot to admin + home clients immediately.
        presenceDetach(registeredUserId);
      }
    });

    ws.on("error", () => { clearInterval(ping); });
  });

  console.log("[WS] User real-time WebSocket server started on /ws/user");

  // ── Public presence-count channel ──────────────────────────────────────
  //
  // 2026-06: separate public channel so the landing page banner (anonymous
  // visitors) and the home dashboard widget (authenticated users) can BOTH
  // subscribe to the SAME "X people online" number. No PII is broadcast —
  // just the running total. This is the channel Tony asked for: "the exact
  // number ... no bots ... no exaggerating".
  //
  // Per-IP cap of 5 concurrent connections prevents trivial abuse (someone
  // trying to inflate the count by spamming connections from one machine).
  // 2026-12-06: the count now comes from SHARED storage (Redis, Postgres
  // fallback) — see server/lib/live-visitors.ts. This socket only (a) records
  // heartbeats for its visitor and (b) pushes the global count to the
  // browser. Every server instance reads the same store, so every page and
  // every instance shows the same number, and restarts don't reset it.
  //
  // Per-IP socket cap per instance (abuse guard). Generous: Kenyan carriers
  // put many real users behind one shared IP.
  const ipConnectionCount = new Map<string, number>();
  const VISITOR_MAX_SOCKETS_PER_IP = 60;
  visitorWss = new WebSocketServer({ noServer: true });
  visitorWss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const ip = String(
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress || "unknown"
    );
    const ipCount = (ipConnectionCount.get(ip) ?? 0) + 1;
    if (ipCount > VISITOR_MAX_SOCKETS_PER_IP) {
      ws.close(1008, "too_many_connections");
      return;
    }
    ipConnectionCount.set(ip, ipCount);

    let visitorId: string | null = null;
    let path: string | null = null;
    let lastTouch = 0;
    // Signed-in visitors are identified from their SESSION (cookie on the
    // upgrade request) — never from anything the browser claims.
    let userIdPromise: Promise<string | null> | null = null;
    const resolveUser = () => (userIdPromise ??= sessionUserIdFromUpgrade(req));
    const touch = (force = false) => {
      if (!visitorId) return;
      const now = Date.now();
      if (!force && now - lastTouch < 5_000) return; // ignore heartbeat spam
      lastTouch = now;
      const vid = visitorId;
      resolveUser()
        .then((userId) => touchVisitor(vid, ip, { userId, path }))
        .then(() => scheduleVisitorBroadcast())
        .catch(() => { /* logged inside */ });
    };

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (typeof msg?.path === "string") path = msg.path.slice(0, 200);
        if (msg?.type === "identify" && !visitorId && isValidVisitorId(msg.visitorId)) {
          visitorId = msg.visitorId;
          touch(true);
        } else if (msg?.type === "hb") {
          touch(msg?.nav === true); // route change → record the new section now
        }
      } catch { /* ignore malformed */ }
    });

    // Server-side keepalive so this visitor stays counted even if the client
    // tab is throttled and skips a heartbeat, as long as the socket is open.
    const keepalive = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) touch(true);
    }, HEARTBEAT_MS);

    // Send the current metrics immediately.
    getPublicVisitorMetrics()
      .then((m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(metricsPayload(m))); })
      .catch(() => {});

    ws.on("close", () => {
      clearInterval(keepalive);
      // No explicit removal: other tabs of the same browser may be open on
      // another instance. The entry expires PRESENCE_TTL_MS after the last
      // heartbeat (≤ 45 s).
      const cur = ipConnectionCount.get(ip) ?? 0;
      if (cur <= 1) ipConnectionCount.delete(ip);
      else ipConnectionCount.set(ip, cur - 1);
    });
    ws.on("error", () => { /* close handler will clean up */ });
  });
  console.log("[WS] Public presence-count server started on /ws/presence-count (shared store)");

  // Broadcast the GLOBAL count to this instance's sockets whenever it
  // changes. Polled every 3 s (catches joins/expiries recorded by OTHER
  // instances) plus a fast push 300 ms after a local heartbeat.
  let lastBroadcastKey = "";
  let visitorBroadcastTimer: NodeJS.Timeout | null = null;
  const broadcastVisitorCount = async (force = false) => {
    if (!visitorWss || visitorWss.clients.size === 0) return;
    const m = await getPublicVisitorMetrics();
    const key = `${m.live}|${m.today}|${m.registered}`;
    if (!force && key === lastBroadcastKey) return;
    lastBroadcastKey = key;
    const payload = JSON.stringify(metricsPayload(m));
    visitorWss.clients.forEach((c) => {
      if (c.readyState === WebSocket.OPEN) c.send(payload);
    });
  };
  function scheduleVisitorBroadcast() {
    if (visitorBroadcastTimer) return;
    visitorBroadcastTimer = setTimeout(() => {
      visitorBroadcastTimer = null;
      broadcastVisitorCount().catch(() => {});
    }, 300);
  }
  const pollTimer = setInterval(() => { broadcastVisitorCount().catch(() => {}); }, 3_000);
  (pollTimer as any).unref?.();
  startLiveVisitorJobs();

  // ── Real-time presence broadcaster ──────────────────────────────────────
  //
  // Listens for join / leave / update events from server/lib/presence.ts and
  // pushes two payload shapes:
  //   • admin clients on /ws/analytics get the full paid-only snapshot with
  //     email, name, plan, expiry — drives the admin Live Sessions panel
  //   • all clients on /ws/analytics ALSO get totalOnline for any banner
  //
  // We coalesce rapid join/leave bursts into 250 ms batches so the broadcast
  // doesn't fan-out 100× per second under load.
  let coalesceTimer: NodeJS.Timeout | null = null;
  const broadcastPresence = () => {
    if (!wss) return;
    const totalOnline = getOnlineCount();
    const paidOnline = getPaidOnlineCount();
    const paidList = getPaidOnlineSnapshot();
    const allList = getOnlineSnapshot();
    const adminPayload = JSON.stringify({
      type: "presence_update",
      totalOnline,
      paidOnline,
      paidUsers: paidList.map((p) => ({
        userId: p.userId,
        firstName: p.firstName,
        lastName: p.lastName,
        email: p.email,
        phone: p.phone,
        planId: p.planId,
        expiresAt: p.subscriptionExpiresAt,
        joinedAt: p.joinedAt,
        lastSeen: p.lastSeen,
        currentPage: p.currentPage,
      })),
      allUsers: allList.map((p) => ({
        userId: p.userId,
        firstName: p.firstName,
        planId: p.planId,
      })),
      timestamp: Date.now(),
    });
    wss.clients.forEach((c) => {
      if (c.readyState === WebSocket.OPEN) c.send(adminPayload);
    });
  };
  subscribePresence(() => {
    if (coalesceTimer) return;
    coalesceTimer = setTimeout(() => {
      coalesceTimer = null;
      broadcastPresence();
    }, 250);
  });
  // Also broadcast a heartbeat every 30 s so newly-connected admin clients
  // get a fresh snapshot even if no presence events have fired
  setInterval(broadcastPresence, 30_000);

  // ── Unified upgrade dispatcher (noServer-mode fix) ────────────────────────
  // Because all three WebSocketServers above are in `noServer: true` mode,
  // ws will NOT attach any listener to httpServer on its own. We register
  // ONE listener here that inspects the URL path and routes to the correct
  // WebSocketServer.handleUpgrade() call. Anything NOT under /ws/* we leave
  // untouched so socket.io (attached separately in server/socket.ts) can
  // handle its own /socket.io/* upgrades without competing with us.
  httpServer.on("upgrade", (req, socket, head) => {
    // Guard: req.url can be undefined on malformed upgrades.
    const rawUrl = req.url ?? "";
    // Strip query string for path matching
    const path = rawUrl.split("?")[0];

    // Not one of ours — let socket.io (or anything else) handle it.
    // DO NOT destroy the socket; another listener needs it.
    if (!path.startsWith("/ws/")) return;

    // 2026-12-06: a client that drops mid-handshake (flaky mobile data) emits
    // 'error' on the raw socket; without a listener that can surface as a
    // failed upgrade. Swallow it and let the socket close cleanly.
    socket.on("error", () => { try { socket.destroy(); } catch { /* ignore */ } });

    let target: WebSocketServer | null = null;
    if (path === "/ws/analytics")       target = wss;
    else if (path === "/ws/user")       target = userWss;
    else if (path === "/ws/presence-count") target = visitorWss;

    if (!target) {
      // Unknown /ws/* path — 404 the upgrade and close cleanly.
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    // 2026-11 SECURITY: /ws/analytics carries admin-only data (paying users'
    // names, emails, phones, current page; sign-up emails + IPs; payments).
    // It was open to anyone. Only signed-in admins may connect now.
    if (target === wss) {
      const t = target;
      import("./lib/ws-admin-auth")
        .then(({ isAdminRequest }) => isAdminRequest(req))
        .then((ok) => {
          if (!ok) {
            socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
            socket.destroy();
            return;
          }
          t.handleUpgrade(req, socket as any, head, (ws) => { t.emit("connection", ws, req); });
        })
        .catch(() => { try { socket.write("HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n"); } catch {} socket.destroy(); });
      return;
    }

    target.handleUpgrade(req, socket as any, head, (ws) => {
      target!.emit("connection", ws, req);
    });
  });
  console.log("[WS] Unified upgrade dispatcher installed for /ws/analytics, /ws/user, /ws/presence-count");
}

export interface PaymentEvent {
  type: "payment_confirmed" | "payment_failed" | "payment_refunded";
  paymentId: string;
  amount: number;
  amountKes: number;
  currency: string;
  method: string;
  userId?: string;
  timestamp: string;
}

export interface NewUserEvent {
  type: "new_user";
  userId: string;
  email: string;
  firstName: string;
  method: "email" | "replit";
  ip: string;
  userAgent: string;
  timestamp: string;
}

export function broadcastNewUserEvent(event: NewUserEvent): void {
  if (!wss) return;
  const message = JSON.stringify(event);
  let count = 0;
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) { client.send(message); count++; }
  });
  if (count > 0) console.log(`[WS] Broadcast new_user (${event.email}) to ${count} admin client(s)`);
}

export function broadcastPaymentEvent(event: PaymentEvent): void {
  if (!wss) return;
  const message = JSON.stringify(event);
  let count = 0;
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) { client.send(message); count++; }
  });
  if (count > 0) console.log(`[WS] Broadcast ${event.type} to ${count} admin client(s)`);
}

export interface StatsUpdateEvent {
  type: "stats_update";
  totalUsers: number;
  proUsers: number;
  activeNow: number;
  activeAuthenticated: number;
  timestamp: number;
}

export function broadcastStatsUpdate(data: { totalUsers: number; proUsers: number; activeNow: number; activeAuthenticated: number }): void {
  if (!wss) return;
  const message = JSON.stringify({ type: "stats_update", ...data, timestamp: Date.now() });
  let count = 0;
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) { client.send(message); count++; }
  });
  if (count > 0) console.log(`[WS] Broadcast stats_update → totalUsers=${data.totalUsers} activeNow=${data.activeNow} to ${count} client(s)`);
}

export interface PlanActivatedEvent {
  type: "plan_activated";
  planId: string;
  expiresAt: string;
  method: "mpesa" | "paypal";
  transactionId: string;
}

/**
 * Send a plan_activated event to all open WebSocket connections for a specific user.
 * Called from upgradeUserAccount immediately after the plan is activated in the DB.
 */
export function notifyUserPlanActivated(userId: string, event: PlanActivatedEvent): void {
  const conns = userConnections.get(userId);
  if (!conns || conns.size === 0) return;
  const message = JSON.stringify(event);
  let count = 0;
  conns.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) { ws.send(message); count++; }
  });
  if (count > 0) console.log(`[WS/User] Sent plan_activated(${event.planId}) to user ${userId} (${count} connection(s))`);
}

export interface PaymentFailedEvent {
  type: "payment_failed";
  paymentId: string;
  resultCode: number;
  resultDesc: string;
  isCancelledByUser: boolean;
  retryAvailable: boolean;
  timestamp: string;
}

/**
 * Send a payment_failed event directly to the user who initiated the payment.
 * Called immediately when Safaricom's callback arrives with a non-zero ResultCode.
 * This lets the frontend update instantly (instead of waiting for the 30s poller).
 */
export function notifyUserPaymentFailed(userId: string, event: PaymentFailedEvent): void {
  const conns = userConnections.get(userId);
  if (!conns || conns.size === 0) return;
  const message = JSON.stringify(event);
  let count = 0;
  conns.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) { ws.send(message); count++; }
  });
  if (count > 0) console.log(`[WS/User] Sent payment_failed(code=${event.resultCode}) to user ${userId} (${count} connection(s))`);
}

export interface PaymentUpdateEvent {
  type: "payment_update";
  paymentId: string;
  status: string;
}

/**
 * Emit a payment_update event to all open WebSocket connections for a user.
 * Drop-in native-WS equivalent of: io.to(`user_${userId}`).emit("payment_update", {...})
 * Called after any payment DB change (success or failure) in the M-Pesa callback
 * and PayPal capture endpoint so the My Payments page refreshes instantly.
 */
export function notifyUserPaymentUpdate(userId: string, event: PaymentUpdateEvent): void {
  const conns = userConnections.get(userId);
  if (!conns || conns.size === 0) return;
  const message = JSON.stringify(event);
  let count = 0;
  conns.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) { ws.send(message); count++; }
  });
  if (count > 0) console.log(`[WS/User] Sent payment_update(${event.status}) to user ${userId} (${count} connection(s))`);
}

export interface ApplicationReadyEvent {
  type: "application_ready";
  applicationId: string;
  jobTitle: string;
  company: string;
}

/**
 * Notify a user that their AI-generated application materials (CV + cover letter) are ready.
 * Called from generateApplicationMaterials after preparedMaterials are persisted.
 */
export function notifyApplicationReady(userId: string, event: ApplicationReadyEvent): void {
  const conns = userConnections.get(userId);
  if (!conns || conns.size === 0) return;
  const message = JSON.stringify(event);
  let count = 0;
  conns.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) { ws.send(message); count++; }
  });
  if (count > 0) {
    console.log(`[WS/User] Sent application_ready(${event.applicationId}) to user ${userId} (${count} connection(s))`);
  }
}

export function getConnectedClients(): number {
  if (!wss) return 0;
  return Array.from(wss.clients).filter((c) => c.readyState === WebSocket.OPEN).length;
}

export function getConnectedUserCount(): number {
  return userConnections.size;
}


// ── Visitor presence helpers (2026-12-06) ───────────────────────────────────
function metricsPayload(m: { live: number; today: number; registered: number | null; date: string; asOf: string; stale: boolean }) {
  // `total` kept for older cached clients that only read the live number.
  return { type: "presence_count", total: m.live, live: m.live, today: m.today, registered: m.registered, date: m.date, asOf: m.asOf, stale: m.stale, timestamp: Date.now() };
}

/** Run the app's session middleware on a WebSocket upgrade request and return
 *  the signed-in user id (email/code login or OIDC), or null for anonymous. */
async function sessionUserIdFromUpgrade(req: IncomingMessage): Promise<string | null> {
  try {
    if (!String(req.headers.cookie ?? "").includes("connect.sid")) return null;
    const { getSessionParser } = await import("./replit_integrations/auth/replitAuth");
    const parser = getSessionParser();
    await new Promise<void>((resolve) => {
      try { parser(req as any, {} as any, () => resolve()); } catch { resolve(); }
      setTimeout(resolve, 3000); // never hang the socket on a slow session store
    });
    const s: any = (req as any).session;
    return s?.customUserId ?? s?.passport?.user?.claims?.sub ?? null;
  } catch {
    return null;
  }
}
