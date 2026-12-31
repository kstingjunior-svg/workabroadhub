
// ─────────────────────────────────────────────────────────────────────────────
// RUNTIME PATH-ALIAS RESOLVER (PROD ONLY)
// ─────────────────────────────────────────────────────────────────────────────
// tsc does not transform TypeScript `paths` aliases at compile time, so the
// compiled CJS output still contains literal `require("@shared/...")` calls
// that Node cannot resolve. In dev, tsx hooks into module resolution and
// honors tsconfig paths, so this prologue does nothing. In compiled prod
// (running from dist/), we register module-alias to map @shared -> dist/shared.
// Detection key: only run when this file is loaded from a path containing
// the dist folder; never when executed directly from source via tsx.
{
  const _path = require("path") as typeof import("path");
  if (typeof __filename === "string" && __filename.split(_path.sep).includes("dist")) {
    const moduleAlias: any = require("module-alias");
    // __dirname here = .../dist/server, so ../shared = .../dist/shared
    moduleAlias.addAliases({
      "@shared": _path.resolve(__dirname, "..", "shared"),
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SAFE PROCESS-LEVEL HANDLERS (ONLY DEFINE ONCE)
// ─────────────────────────────────────────────────────────────────────────────

process.on("unhandledRejection", (reason: unknown) => {
  console.error(
    JSON.stringify({
      level: "error",
      ts: new Date().toISOString(),
      event: "unhandledRejection",
      reason:
        reason instanceof Error
          ? {
              message: reason.message,
              stack: reason.stack,
            }
          : String(reason),
    })
  );
  // Forward to Sentry (no-op if SENTRY_DSN is not set).
  try { captureException(reason, { source: "unhandledRejection" }); } catch {}
  // DO NOT CRASH THE SERVER
});

process.on("uncaughtException", (err: Error) => {
  // Passport regenerate race condition safeguard
  if (
    err.message?.includes("regenerate") ||
    (err.message?.includes("Cannot read properties of undefined") &&
      err.stack?.includes("regenerate"))
  ) {
    console.warn(
      "[Auth] Non-fatal session regenerate race condition:",
      err.message
    );
    return;
  }

  console.error(
    JSON.stringify({
      level: "fatal",
      ts: new Date().toISOString(),
      event: "uncaughtException",
      message: err.message,
      stack: err.stack,
    })
  );

  // ONLY EXIT FOR TRULY FATAL ERRORS
  const fatalPatterns = [
    "ENOMEM",
    "heap out of memory",
    "EADDRINUSE",
    "Segmentation fault",
  ];

  const isFatal = fatalPatterns.some((p) =>
    err.message?.toLowerCase().includes(p.toLowerCase())
  );

  if (isFatal) {
    console.error("[System] Fatal runtime error detected. Shutting down.");
    process.exit(1);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// IMPORTS
// ─────────────────────────────────────────────────────────────────────────────

import { trustedSourceIp } from "./middleware/safaricomIpGuard";
import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";

import compression from "compression";
import cors from "cors";
import crypto from "crypto";
import helmet from "helmet";
import rateLimit from "express-rate-limit";

import { createServer } from "http";

import { db, pool } from "./db";
import { registerRoutes } from "./routes";
import { initSentry, attachSentryErrorHandler, captureException } from "./lib/sentry";

// Initialise Sentry as early as possible (before Express is constructed)
// so import-time errors in any route module can still be captured.
// No-op when SENTRY_DSN is not set.
initSentry();
import { serveStatic, installBootGate } from "./static";
import { initSocketIO } from "./socket";
// 2026-08 (P0 CSP audit): analytics WebSocket was defined but never wired
// to the HTTP server, so every client hit `WebSocket connection failed` on
// /ws/analytics — polluting console + retry-looping every 5s forever. This
// import + init call below closes the loop.
import { initWebSocketServer } from "./websocket";

import { applyDdosProtection } from "./middleware/ddos-protection";
import { failureMiddleware } from "./lib/failure-monitor";
import { installAsyncRouteErrors } from "./lib/async-route-errors";
import { pdfPasswordMiddleware, registerPdfLockCheckRoute } from "./lib/pdf-password";

const app = express();
// 2026-11-28 audit: async handler failures → error handler (no more 30 s hangs).
installAsyncRouteErrors(app);
// 2026-12-31: locked-PDF passwords — strip the X-Pdf-Password header before
// anything can log it, and pair it with the upload (server/lib/pdf-password.ts).
app.use(pdfPasswordMiddleware);
registerPdfLockCheckRoute(app);
const httpServer = createServer(app);
// 2026-11: count every API 5xx per route for the silent-failure monitor.
app.use(failureMiddleware);

// ─────────────────────────────────────────────────────────────────────────────
// SERVER BOOT FIRST (IMPORTANT FOR RENDER)
// ─────────────────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT || "5000", 10);

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`[Server] Running on port ${PORT}`);

  // 2026-08 (P0 CSP audit): mount WebSocket server on the SAME http server
  // so the /ws/analytics + /ws/user + /ws/presence-count paths get proper
  // HTTP-upgrade handshakes. Without this, every browser client hit
  // "WebSocket connection failed" on load and the reconnect loop retried
  // every 5s indefinitely. Called from inside listen() so the http server
  // is already accepting connections when we attach.
  try {
    initWebSocketServer(httpServer);
  } catch (e: any) {
    console.error("[Server] initWebSocketServer failed:", e?.message);
  }

  // 2026-06 CRITICAL: start BullMQ workers on boot. These three queues handle
  // ATS CV generation, bulk job applications, and job-alert delivery — all
  // PAID services. Without the workers running, every paid order's job
  // silently piles up in Redis with no consumer, the user sees "your CV is
  // being generated" but nothing ever arrives. Tony hit exactly this case.
  //
  // Order matters: CV first (highest-impact paid service), then app, then job.
  // Each worker logs its own startup line so Render's startup log makes it
  // obvious if any of them failed to come up.
  (async () => {
    // 2026-07 (production audit CRIT-5): legacy cvQueue retired. The old
    // worker ran alongside the new unified processOrder flow (see
    // server/service-order-routes.ts + services/delivery.ts) and generated
    // a DIFFERENT CV from a user's career profile, then WhatsApp'd its
    // preview. Users got contradictory outputs. All queue-add calls have
    // been removed from delivery.ts. The worker is now dead code.
    //
    // Not deleting the file yet in case any straggling job sits in Redis
    // and needs draining. Revisit + delete server/lib/cvQueue.ts and
    // server/services/cv.ts after 30 days of stable production.
    //
    // Comment restored intentionally:
    // const { startCvWorker } = await import("./lib/cvQueue");
    // startCvWorker();
    try {
      // no-op — CV worker retired 2026-07 (see comment above)
    } catch (err: any) {
      console.error("[Server] ❌ CV worker init failed:", err?.message);
    }
    try {
      const { startAppWorker } = await import("./lib/appQueue");
      startAppWorker();
    } catch (err: any) {
      console.error("[Server] ❌ App worker failed to start:", err?.message);
    }
    try {
      const { startJobWorker } = await import("./lib/jobQueue");
      startJobWorker();
    } catch (err: any) {
      console.error("[Server] ❌ Job worker failed to start:", err?.message);
    }
    // Service-order recovery sweep: retries any service order stuck in
    // paid|processing state for >90 s. Protects against silent OpenAI
    // timeouts and lost callback metadata.
    try {
      const { startStuckOrderSweep, startDownloadReminderSweep } = await import("./service-order-routes");
      startStuckOrderSweep();
      // 2026-10: one "your CV is waiting" reminder 24h after completion.
      startDownloadReminderSweep();
    } catch (err: any) {
      console.error("[Server] ❌ Stuck-order sweep failed to start:", err?.message);
    }
    // 2026-10: admin payment alerts for every verified payment (finance dashboard).
    try {
      const { startFinanceAlertSweep } = await import("./lib/finance-notify");
      startFinanceAlertSweep();
    } catch (err: any) {
      console.error("[Server] ❌ Finance alert sweep failed to start:", err?.message);
    }
    // 2026-11: VerifyX — official source sync (UK sponsor register, NEA health,
    // guidance change detection) and retention enforcement for verification data.
    try {
      const { startVerifyxSourceSweep } = await import("./verifyx/source-sync");
      startVerifyxSourceSweep();
      const { startRetentionSweep } = await import("./verifyx/store");
      startRetentionSweep();
    } catch (err: any) {
      console.error("[Server] ❌ VerifyX sweeps failed to start:", err?.message);
    }
    // 2026-10: Kenya Careers "Follow employer" vacancy alerts (one email per
    // follower per live vacancy; idempotent).
    try {
      const { startFollowerAlertSweep } = await import("./lib/follower-notifications");
      startFollowerAlertSweep();
    } catch (err: any) {
      console.error("[Server] ❌ Follower alert sweep failed to start:", err?.message);
    }

    // 2026-06: M-Pesa reconciler — safety net for any STK push whose
    // /api/payments/mpesa/callback never arrived (Render cold-start,
    // network blip, Safaricom timeout, etc.). Pulls the last 90 minutes
    // of transactions from Daraja's Pull API every 5 minutes and unlocks
    // any payment that we recorded as initiated but never marked complete.
    // Was previously built but never booted — discovered during the
    // 2026-06 M-Pesa audit. Worst case it does nothing; best case it
    // saves a user whose webhook was silently dropped.
    try {
      const { startReconcilerScheduler } = await import("./mpesa-reconciler");
      startReconcilerScheduler();
    } catch (err: any) {
      console.error("[Server] ❌ M-Pesa reconciler failed to start:", err?.message);
    }

    // 2026-07 Nanjila Phase A completion: nightly readiness snapshot job.
    // Gated on NANJILA_READINESS_JOB_ENABLED (default off). When on, boots
    // the BullMQ worker and schedules the nightly sweep at 03:00 EAT.
    // The worker + scheduler are both idempotent — safe to call across
    // process restarts.
    try {
      const { startReadinessWorker, scheduleNightlyReadiness } =
        await import("./nanjila/jobs/nightlyReadiness");
      startReadinessWorker();
      await scheduleNightlyReadiness();
    } catch (err: any) {
      console.error("[Server] ❌ Nanjila readiness job failed to start:", err?.message);
    }

    // 2026-06 STRICT EXPIRY AUDIT: proactive plan-expiry sweep runs every
    // 60s. Finds any user_subscriptions row where end_date < now() and
    // status='active', flips it to 'expired', syncs users.plan='free',
    // invalidates the auth-user cache, mirrors to Supabase, and notifies
    // connected WebSocket sessions. This is defensive-in-depth on top of
    // the lazy expiry in storage.getUserPlan(). Founder asked: "after
    // 24h, they are automatically thrown out of pro usage." Without this
    // sweep, a user sitting on their dashboard at the moment of expiry
    // keeps stale Pro UI until they trigger a fresh plan check.
    try {
      const { startExpirySweep } = await import("./lib/plan-expiry-sweep");
      startExpirySweep();
    } catch (err: any) {
      console.error("[Server] ❌ Plan expiry sweep failed to start:", err?.message);
    }

    // 2026-06 AUDIT REC #4: verification reminder sweep — every hour, send
    // ONE friendly reminder email to users who signed up 6-48h ago but
    // never verified. Caps at one reminder per user (column
    // verification_reminder_sent_at). Recovers part of the 535-unverified
    // figure the Email Health page surfaced as a funnel leak.
    try {
      const { startVerificationReminderSweep } = await import("./lib/verification-reminder-sweep");
      startVerificationReminderSweep();
    } catch (err: any) {
      console.error("[Server] ❌ Verification reminder sweep failed to start:", err?.message);
    }
    // 2026-11: silent-failure monitor (5xx + page crashes + 30-min probes; FAILURE_MONITOR=off to disable).
    try {
      const { startFailureMonitor } = await import("./lib/failure-monitor");
      startFailureMonitor();
    } catch (err: any) {
      console.error("[Server] ❌ Failure monitor failed to start:", err?.message);
    }
    // 2026-11: daily 07:00 Nairobi "needs your attention" email to Tony (ADMIN_DIGEST=off to disable).
    try {
      const { startAdminDigest } = await import("./lib/admin-digest");
      startAdminDigest();
    } catch (err: any) {
      console.error("[Server] ❌ Admin digest failed to start:", err?.message);
    }
    // 2026-11: one "finish your payment" email for unfinished Write from Scratch drafts (WFS_PAYMENT_REMINDERS=on).
    try {
      const { startWfsPaymentReminders } = await import("./lib/wfs-payment-reminder");
      startWfsPaymentReminders();
    } catch (err: any) {
      console.error("[Server] ❌ WFS payment reminder failed to start:", err?.message);
    }
    // 2026-10: one-time "welcome back" drip to paying-but-unverified users.
    try {
      const { startWelcomeBackDrip } = await import("./lib/welcome-back-drip");
      startWelcomeBackDrip();
    } catch (err: any) {
      console.error("[Server] ❌ Welcome-back drip failed to start:", err?.message);
    }

    // 2026-06: paid-but-free reconciler — every 15 min, find users whose
    // payment status is 'success'/'completed' but whose users.plan is still
    // 'free' and re-run runPaymentPipeline. Closes the silent gap when
    // pipeline Step 1 swallows a DB error and leaves a paying KES 99 /
    // 1,000 / 4,500 user without access. Idempotent — running on an
    // already-recovered user is a no-op.
    try {
      const { startPaidButFreeReconciler } = await import("./lib/paid-but-free-reconciler");
      startPaidButFreeReconciler();
    } catch (err: any) {
      console.error("[Server] ❌ Paid-but-free reconciler failed to start:", err?.message);
    }

    // 2026-08: service-order reconciler — every 5 min, find completed payments
    // for service purchases (cv_fix_lite, offer_verify, etc.) whose service
    // orders never got flipped to 'paid' or triggered AI generation. Root
    // cause was a client-side key mismatch (orderId vs serviceOrderId) that
    // dropped metadata; that bug is fixed, but this belt-and-braces sweep
    // ensures no future silent gap can strand a paying customer > 5 min.
    // Idempotent — running against an already-linked payment is a no-op.
    try {
      const { startServiceOrderReconciler } = await import("./lib/service-order-reconciler");
      startServiceOrderReconciler();
    } catch (err: any) {
      console.error("[Server] ❌ Service-order reconciler failed to start:", err?.message);
    }
  })();
});

// ─────────────────────────────────────────────────────────────────────────────
// SOCKET.IO
// ─────────────────────────────────────────────────────────────────────────────

initSocketIO(httpServer);

// ─────────────────────────────────────────────────────────────────────────────
// /ws/* SHORT-CIRCUIT — MUST come before every other middleware
// ─────────────────────────────────────────────────────────────────────────────
//
// /ws/analytics and /ws/user are WebSocket endpoints (see server/websocket.ts).
// They're handled by the `ws` library via the httpServer 'upgrade' event,
// NOT by Express's HTTP routing. When a client sends a plain HTTP GET to
// /ws/analytics (e.g. a stale browser tab, a probe, or a misconfigured
// monitoring agent), Express still tries to route it — and one of our many
// middlewares (DDOS protection, CSRF, rate limiter, helmet) ends up returning
// 500 instead of a clean 404/426. That floods production logs with hundreds
// of thousands of red 500s per day.
//
// Short-circuit here, BEFORE any other middleware runs, with HTTP 426
// (Upgrade Required) — the correct response for "this endpoint is only
// reachable via WebSocket Upgrade". No middleware downstream gets a chance
// to touch these requests.
app.use((req, res, next) => {
  if (req.path.startsWith("/ws/")) {
    res.status(426).set("Upgrade", "websocket").json({
      message: "This endpoint is reachable only via WebSocket Upgrade.",
      path: req.path,
    });
    return;
  }
  next();
});

// 2026-07 (production pool-exhaustion fallout fix):
// When DB queries take longer than the HTTP timeout, express-timeout (or the
// LB) sends a 408 to the client. THEN the query finally errors, and the
// route's catch block tries to res.json(...) — throwing "Cannot set headers
// after they are sent to the client". That error cascades into 400+ noisy
// unhandledRejection log lines per minute.
//
// This guard patches res.json / res.send / res.status.send at request start
// so any post-timeout send is a silent no-op instead of a throw. Routes with
// old, badly-guarded try/catch blocks now behave gracefully after timeout.
app.use((_req, res, next) => {
  const origJson  = res.json.bind(res);
  const origSend  = res.send.bind(res);
  const origSetHeader = res.setHeader.bind(res);
  res.json = ((body?: any) => {
    if (res.headersSent) {
      // console.debug("[res-guard] Ignored double res.json after headers sent");
      return res;
    }
    return origJson(body);
  }) as typeof res.json;
  res.send = ((body?: any) => {
    if (res.headersSent) return res;
    return origSend(body);
  }) as typeof res.send;
  res.setHeader = ((name: string, value: any) => {
    if (res.headersSent) return res;
    return origSetHeader(name, value);
  }) as typeof res.setHeader;
  next();
});

// 2026-09 RESOLVED (Tony's 403-storm report): the diagnostic instrumentation
// that used to sit here found the root cause — server/middleware/
// requireEmailVerifiedApi.ts, mounted globally in server/routes.ts, blocks
// every non-allowlisted /api/* call for authenticated-but-unverified users
// with a 403. That's correct, by-design behavior (it never touches
// ddos-protection's security_events log, CSRF, or isAuthenticated — all of
// which were already ruled out — which is exactly why it evaded the first
// pass of investigation). The "storm" quality came from client-side dashboard
// widgets polling those endpoints on their own timers with no awareness that
// the wall existed. Fixed client-side in client/src/lib/queryClient.ts, which
// now short-circuits those calls once it already knows (from the cached
// /api/auth/user payload) that the user is unverified, using the same
// allowlist as requireEmailVerifiedApi via shared/email-verification-gate.ts.
// Instrumentation removed now that the source is confirmed.

// ─────────────────────────────────────────────────────────────────────────────
// SECURITY
// ─────────────────────────────────────────────────────────────────────────────

const allowedOrigins = new Set([
  "https://workabroadhub.tech",
  "https://www.workabroadhub.tech",
  "https://workabroadhub.onrender.com",
  "https://workabroadhub.vercel.app",
  // Additional production origins, comma-separated. Set in Render → Environment
  // when you add new frontend hosts (e.g. a Vercel preview, a custom domain).
  ...(process.env.ADDITIONAL_CORS_ORIGINS?.split(",")
    .map((o) => o.trim())
    .filter(Boolean) || []),
].filter(Boolean));

// 2026-11 (CORS blank-page fix): this used to run on EVERY request and, for an
// origin not in the list, call `callback(new Error(...))`. Express turned that
// into a 500 — including on the site's own JS/CSS bundles — so a visitor whose
// browser sent an unexpected Origin header (in-app browsers, privacy modes,
// translation proxies) got a blank white page. Now:
//   • Public site files are never origin-checked (they're public, no cookies).
//   • /api and /socket.io keep the strict allow-list, but an unknown origin is
//     refused QUIETLY (no CORS headers → the browser blocks the cross-site
//     read) instead of crashing the request with a 500.
//   • Each refused origin is logged at most once an hour, so a legitimate new
//     frontend host shows up in the logs instead of failing silently.
function isAllowedOrigin(origin: string): boolean {
  try {
    const originUrl = new URL(origin);
    if (allowedOrigins.has(originUrl.origin)) return true;
    if (process.env.NODE_ENV !== "production" && originUrl.hostname === "localhost") return true;
  } catch {}
  return false;
}

const refusedOriginLog = new Map<string, number>();
function logRefusedOrigin(origin: string, path: string): void {
  const now = Date.now();
  if (now - (refusedOriginLog.get(origin) ?? 0) < 60 * 60 * 1000) return;
  if (refusedOriginLog.size > 500) refusedOriginLog.clear(); // bound memory
  refusedOriginLog.set(origin, now);
  console.warn(
    `[CORS] Refused origin "${origin}" for ${path}. If this is a legitimate ` +
    `WorkAbroad Hub site, add it to ADDITIONAL_CORS_ORIGINS on Render.`,
  );
}

const apiCors = cors({ origin: true, credentials: true });

// Static, public files: safe for any page to load (Access-Control-Allow-Origin
// "*" never shares cookies), so a page opened through a proxy, a translator,
// or an in-app browser can still load the app's scripts and styles.
const PUBLIC_FILE_RE = /\.(?:js|mjs|css|map|webmanifest|json|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|txt|xml)$/i;

app.use((req, res, next) => {
  const p = req.path;
  if (p.startsWith("/api") || p.startsWith("/socket.io")) {
    const origin = req.header("Origin");
    if (origin && !isAllowedOrigin(origin)) {
      // Refuse cleanly. The request must NOT reach the route: the session
      // cookie is SameSite=None, so letting a foreign site's request run
      // would be a cross-site request forgery risk.
      logRefusedOrigin(origin, p);
      return res.status(403).json({ message: "Requests from this website are not allowed." });
    }
    return apiCors(req, res, next);
  }
  if ((req.method === "GET" || req.method === "HEAD") &&
      (p.startsWith("/assets/") || PUBLIC_FILE_RE.test(p))) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  }
  next();
});

// ─────────────────────────────────────────────────────────────────────────────
// HELMET
// ─────────────────────────────────────────────────────────────────────────────

app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: {
      policy: "same-origin-allow-popups",
    },
    // 2026-08 (P0 CSP audit): Helmet's default CSP is `default-src 'self'`
    // which blocks Firebase Realtime DB, our own analytics WebSocket, our
    // inline theme/version-check scripts in index.html, and every third-
    // party we depend on (Google Fonts, PayPal, Adzuna attribution img,
    // etc). This custom policy allow-lists ONLY what the app actually
    // needs — nothing more.
    //
    // Sources touched:
    //   • Self-hosted assets: 'self' everywhere
    //   • Inline bootstrap scripts (theme, version-check): 'unsafe-inline'
    //     for script-src (small, self-contained, unavoidable without a
    //     nonce pipeline in vite; hash-pinning them was too brittle
    //     across builds)
    //   • Firebase Realtime DB + Auth + Storage: *.firebaseio.com,
    //     *.googleapis.com, *.gstatic.com, wss://*.firebaseio.com
    //   • Own WebSocket (analytics presence): wss://workabroadhub.tech,
    //     wss://*.onrender.com (Render staging), ws:// for local dev
    //   • Fonts: fonts.googleapis.com (CSS) + fonts.gstatic.com (fonts)
    //   • Images: data: URIs (all photo embeds), blob: (uploads previews),
    //     any HTTPS (job portal favicons, agency logos)
    //   • PayPal: paypal.com + paypalobjects.com for its checkout SDK
    //   • Frame-src: PayPal + Google (for OAuth) checkout iframes
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",   // for inline theme + version-check bootstrap
          "https://*.firebaseio.com",
          "https://*.googleapis.com",
          "https://*.gstatic.com",
          "https://apis.google.com",
          "https://www.paypal.com",
          "https://*.paypalobjects.com",
          "https://www.google-analytics.com",
          "https://www.googletagmanager.com",
        ],
        // 2026-08: allow inline event handlers (onclick=…) in our own HTML
        // bootstrap — the version-check banner uses onclick attributes.
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",   // Tailwind + shadcn set inline styles at runtime
          "https://fonts.googleapis.com",
        ],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: [
          "'self'",
          "https://*.firebaseio.com",
          "wss://*.firebaseio.com",
          "https://*.googleapis.com",
          "https://*.google-analytics.com",
          "https://*.paypal.com",
          "https://api.openai.com",
          "https://sandbox.safaricom.co.ke",
          "https://api.safaricom.co.ke",
          "wss://workabroadhub.tech",
          "wss://*.onrender.com",
          "ws://localhost:*",
          "https://o4506995718553600.ingest.sentry.io",
          // 2026-11 (error sweep): the live Sentry DSN is in the EU region
          // (o4512072996749312.ingest.de.sentry.io). It was blocked by this
          // CSP, so NO browser errors ever reached Sentry. Allow any Sentry
          // ingest host so a future DSN/region change can't silently break it.
          "https://*.ingest.sentry.io",
          "https://*.ingest.de.sentry.io",
          "https://*.ingest.us.sentry.io",
          // 2026-11: Google Maps JS (tiles/metadata) for the jobs map.
          "https://*.gstatic.com",
          "https://maps.googleapis.com",
        ],
        frameSrc: [
          "'self'",
          "https://www.paypal.com",
          "https://accounts.google.com",
          "https://*.firebaseapp.com",
          // 2026-08 FIX (live console error): Firebase RTDB uses regional
          // subdomains like s-gke-usc1-nssi4-41.firebaseio.com for its
          // long-polling fallback iframe. Without this, the presence /
          // realtime features break silently in Chrome.
          "https://*.firebaseio.com",
          // 2026-12: embedded Google Maps of our Business Profile on /contact.
          "https://www.google.com",
          "https://maps.google.com",
        ],
        // 2026-12-31: landing-page how-to videos stream from vidIQ's CDN.
        mediaSrc: ["'self'", "blob:", "https://assets.vidiq.com"],
        workerSrc: ["'self'", "blob:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: [],
      },
    },
  })
);

// 2026-12: marketing/tutorial stills are loaded by outside video renderers
// (vidIQ). Helmet's CORP same-origin blocks that, so relax it for /tutorials only.
app.use("/tutorials", (_req, res, next) => {
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  next();
});

// ─────────────────────────────────────────────────────────────────────────────
// COMPRESSION
// ─────────────────────────────────────────────────────────────────────────────

app.use(
  compression({
    level: 6,
    threshold: 1024,
  })
);

// 2026-10: serve the frontend from the first second of boot, so deploys no
// longer show "Cannot GET /" while the long startup sequence runs.
installBootGate(app);

// ─────────────────────────────────────────────────────────────────────────────
// REQUEST IDS
// ─────────────────────────────────────────────────────────────────────────────

app.use((req: Request, res: Response, next: NextFunction) => {
  const reqId =
    (req.headers["x-request-id"] as string) ||
    crypto.randomUUID().slice(0, 8);

  (req as any).reqId = reqId;

  res.setHeader("x-request-id", reqId);

  next();
});

// ─────────────────────────────────────────────────────────────────────────────
// DDOS PROTECTION
// ─────────────────────────────────────────────────────────────────────────────

app.use(applyDdosProtection);

// ─────────────────────────────────────────────────────────────────────────────
// RATE LIMITERS
// ─────────────────────────────────────────────────────────────────────────────

function rateLimitKey(req: Request): string {
  const raw = req.headers.cookie ?? "";
  const m = raw.match(/connect\.sid=s%3A([^;.%]+)/);

  if (m && m[1]) {
    return `sid:${m[1]}`;
  }

  // 2026-11 audit: spoof-proof client IP (not the caller-set first XFF entry).
  return trustedSourceIp(req) || req.socket?.remoteAddress || "unknown";
}

// 2026-06 scaling work: tier rate limits per-endpoint instead of one
// blanket /api limit. Order matters — Express picks the FIRST matching
// app.use. The mpesa/auth/ai limiters are mounted ABOVE the catch-all
// /api one so they win for their paths.
//
// Calibrated for 3,000 concurrent users:
//   - Auth endpoints: 20 req/15min/IP — prevents credential stuffing
//   - M-Pesa callback: 240 req/min/IP — Safaricom retries can burst,
//     but no legit caller hits it 4×/sec
//   - AI tools: 60 req/15min/user — keeps abuse off OpenAI bill
//   - General API: bumped to 2000/15min/session so signed-in users with
//     a hot dashboard don't hit the ceiling
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  message: { error: "Too many login attempts. Please wait 15 minutes." },
});

const mpesaCallbackLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  // Don't include success — Safaricom legitimate retries shouldn't be punished
  skipSuccessfulRequests: true,
});

const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  message: { error: "AI quota reached. Try again in 15 minutes." },
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
});

// 2026-06 SECURITY: payment-initiate limiter. An attacker who can fire STK
// pushes at will can harass a victim's phone number with PIN prompts (or
// run a brute-force across a list of stolen card/phone pairs). 10 per 15 min
// per session/IP is plenty for any legit user — usually 1-2 retries max.
const paymentInitiateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  message: { error: "Too many payment attempts. Please wait a few minutes before trying again." },
});

// Mount tier-specific limiters BEFORE the catch-all /api limit
app.use("/api/login", authLimiter);
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);
app.use("/api/auth/signup", authLimiter);
// 2026-07 FIX: was "/api/forgot-password" and "/api/reset-password" —
// wrong prefix. The actual endpoints live under /api/auth/*. Result was
// that both endpoints only fell under the general apiLimiter (2000/15min)
// which lets attackers spam thousands of reset emails per session. Now
// correctly limited. Also added dedicated limits for the SMS/email
// code-send endpoints so a burst of send-*-code requests can't blow up
// the Twilio bill.
app.use("/api/auth/forgot-password", authLimiter);
app.use("/api/auth/reset-password", authLimiter);
app.use("/api/auth/send-email-code", authLimiter);
app.use("/api/auth/send-phone-code", authLimiter);
// 2026-10: passwordless sign-in code endpoints + sessionless verify.
app.use("/api/auth/login-code/request", authLimiter);
app.use("/api/auth/login-code/verify", authLimiter);
app.use("/api/auth/verify-email", authLimiter);
app.use("/api/auth/change-unverified-email", authLimiter);
app.use("/api/mpesa/callback", mpesaCallbackLimiter);
app.use("/api/payments/mpesa/callback", mpesaCallbackLimiter);
// Payment-initiate endpoints — block STK-push harassment / brute force
app.use("/api/payments/initiate", paymentInitiateLimiter);
app.use("/api/payments/mpesa/stk-push", paymentInitiateLimiter);
app.use("/api/mpesa/stk", paymentInitiateLimiter);
app.use("/api/payments/retry", paymentInitiateLimiter);
app.use("/api/ai", aiLimiter);
app.use("/api/tools", aiLimiter);
app.use("/api/bulk-apply", aiLimiter);

app.use("/api", apiLimiter);

// ─────────────────────────────────────────────────────────────────────────────
// SAFE BODY PARSERS
// ─────────────────────────────────────────────────────────────────────────────

app.use(
  "/api/mpesa",
  express.json({
    limit: "1mb",

    // REMOVED */* (VERY IMPORTANT)
    type: ["application/json", "text/plain"],

    verify: (req, _res, buf) => {
      (req as any).rawBody = buf;
    },
  })
);

app.use(
  express.json({
    limit: "100kb",
    // 2026-10: keep the exact raw body for signed webhooks (Resend/Svix).
    // Without this the webhook's own raw reader waited for a stream this
    // parser had already consumed → every Resend call hung.
    verify: (req, _res, buf) => {
      if ((req as any).url?.startsWith("/api/webhooks/")) (req as any).rawBody = buf.toString("utf8");
    },
  })
);

app.use(
  express.urlencoded({
    extended: false,
    limit: "100kb",
  })
);

// ─────────────────────────────────────────────────────────────────────────────
// LIGHTWEIGHT REQUEST LOGGING
// ─────────────────────────────────────────────────────────────────────────────

app.use((req, res, next) => {
  const start = Date.now();

  res.on("finish", () => {
    const duration = Date.now() - start;

    if (
      req.path.startsWith("/api") &&
      (res.statusCode >= 400 || duration > 2000)
    ) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          method: req.method,
          path: req.path,
          status: res.statusCode,
          duration,
        })
      );
    }
  });

  next();
});

// ─────────────────────────────────────────────────────────────────────────────
// ROUTES
// ─────────────────────────────────────────────────────────────────────────────

(async () => {
  try {
    // 2026-06 RC1 Sync Engine: fail-fast config validation.
    // Asserts DATABASE_URL + SESSION_SECRET are present BEFORE we register
    // any provider or open a pool. Soft warnings (SENTRY_DSN absent,
    // NODE_ENV unusual, etc.) are logged but non-fatal.
    // See server/sync/hardening.ts and docs/rc1/PRODUCTION_CHECKLIST.md (B).
    try {
      const { validateConfigOrPanic } = await import("./sync/hardening");
      validateConfigOrPanic();
    } catch (cfgErr: any) {
      console.error("[Server] ❌ Sync engine config validation failed:", cfgErr?.message);
      // Re-throw — this is a deliberate fail-fast. Boot must not continue
      // if required env vars are missing.
      throw cfgErr;
    }

    // IMPORTANT:
    // registerRoutes(app)
    // NOT registerRoutes(httpServer, app)

    // 2026-06 CRITICAL ORDERING — TWO constraints to satisfy:
    //
    // 1. Kenya Careers /api/local-jobs/* routes must register BEFORE the
    //    `app.use("/api", 404)` catch-all inside registerRoutes (otherwise
    //    every /api/local-jobs/* returns 404 — founder reported "Could not
    //    load jobs right now").
    //
    // 2. Kenya Careers endpoints read req.session.customUserId to recognise
    //    logged-in users (so signed-in users aren't asked to sign in again).
    //    But the session middleware is installed by setupAuth(), which is
    //    called INSIDE registerRoutes. If we register Kenya Careers BEFORE
    //    registerRoutes, req.session is undefined when our routes run.
    //
    // Solution: install just the session parser here, BEFORE Kenya Careers
    // routes register. getSessionParser() is a singleton — when setupAuth()
    // later calls app.use(getSessionParser()) inside registerRoutes, it
    // re-registers the same function reference. Express-session is safe to
    // call twice per request (the second pass sees req.session already set
    // and is a no-op for our purposes).
    try {
      const { getSessionParser } = await import("./replit_integrations/auth/replitAuth");
      app.set("trust proxy", 1);
      app.use(getSessionParser());
      // 2026-11 (admin sweep): routes registered here, before setupAuth(),
      // read req.user directly. Email/code sign-ins only exist as
      // session.customUserId, so career overview, payment audit, job match
      // etc. answered 401/403 to signed-in people. Populate req.user now.
      app.use((req: any, _res: any, next: any) => {
        const cid = req.session?.customUserId;
        if (cid && !req.user) req.user = { id: cid, claims: { sub: cid } };
        next();
      });
    } catch (err: any) {
      console.error("[Server] ❌ Early session parser install failed (non-fatal):", err?.message);
    }

    try {
      const { registerLocalJobsRoutes } = await import("./local-jobs-routes");
      registerLocalJobsRoutes(app);
      // 2026-11: Kenyan local jobs marketplace (super-admin publishing, direct contact, near me).
      const { registerLocalJobsMarketplace } = await import("./local-jobs-marketplace");
      registerLocalJobsMarketplace(app);
      // 2026-11: location service (Google Places/Geocoding via server key, Kenya gazetteer fallback).
      const { registerGeoRoutes } = await import("./geo");
      registerGeoRoutes(app);
      // 2026-11: freemium conversion funnel (admin, aggregates only).
      const { registerFreemiumFunnel } = await import("./routes/freemium-funnel");
      registerFreemiumFunnel(app);
    } catch (err: any) {
      console.error("[Server] ❌ Kenya Careers route registration failed (non-fatal):", err?.message);
    }

    // 2026-06 Phase 0: IELTS demand-validation routes. Same ordering
    // constraint as Kenya Careers — must register BEFORE registerRoutes()
    // so the /api 404 catch-all doesn't shadow them.
    try {
      const { registerIeltsRoutes } = await import("./routes/ielts-routes");
      registerIeltsRoutes(app);
    } catch (err: any) {
      console.error("[Server] ❌ IELTS routes registration failed (non-fatal):", err?.message);
    }

    // 2026-08 Phase 3 — MY CAREER dashboard aggregation.
    // GET /api/me/career-overview returns 6 stat tiles + 10 recent applications.
    // Registered here (before registerRoutes) so the /api catch-all doesn't shadow it.
    try {
      const { registerCareerOverviewRoute } = await import("./routes/career-overview");
      registerCareerOverviewRoute(app);
    } catch (err: any) {
      console.error("[Server] ❌ Career overview route registration failed (non-fatal):", err?.message);
    }

    // 2026-08 CRITICAL FIX (Tony's live 404 on /api/autoapply/agent):
    // MUST register AutoApply routes BEFORE registerRoutes() — that function
    // ends with an `app.use("/api", 404)` catch-all that shadows every
    // /api/* route registered afterwards. This was the actual root cause of
    // "Setup failed" on Activate. Same pattern Kenya Careers + Career Overview
    // above use for the same reason.
    try {
      const { registerAutoApplyRoutes } = await import("./routes/autoapply");
      registerAutoApplyRoutes(app);
      console.log("[Server] ✓ AutoApply routes registered (before /api catch-all)");
    } catch (err: any) {
      console.error("[Server] ❌ AutoApply route registration failed:", err?.message);
    }

    // 2026-09: CV AI pipeline (Extractor → Composer → Score-gate). Same
    // "register BEFORE /api catch-all" pattern as AutoApply + Hub because
    // registerRoutes() below installs the 404 catch-all for /api. See
    // server/lib/cv-ai/README.md for the pipeline design.
    try {
      const { registerCvAiRoutes } = await import("./routes/cv-ai");
      // 2026-09 EMERGENCY (Tony's report — /dashboard returned 'Cannot GET'
      // + M-Pesa flow broke): the previous version awaited
      // bootstrapCvAiSchema() here. That's a Supabase CREATE EXTENSION +
      // CREATE TABLE roundtrip which can hang under contention or when
      // pgvector needs superuser to enable, stalling server startup
      // BEFORE serveStatic() below could register the SPA fallback.
      // Result: every route including /dashboard returned Express's
      // default 'Cannot GET' text, and payments broke because the client
      // never loaded.
      //
      // Fix: register the routes NOW (never blocks), fire bootstrap in
      // the background. First CV AI request may see 'uniqueness disabled'
      // for a few seconds — trivial. Payments unaffected.
      registerCvAiRoutes(app);
      import("./lib/cv-ai/db-bootstrap")
        .then(({ bootstrapCvAiSchema }) => bootstrapCvAiSchema())
        .catch((err) => console.error("[Server] CV AI schema bootstrap deferred failure:", err?.message));
      console.log("[Server] ✓ CV AI routes registered (bootstrap deferred, non-blocking)");

      // 2026-09 (Tony's KES-99-abuse follow-up): register the trial
      // eligibility endpoint so the pricing page + upgrade modal can
      // hide the KES 99 card up-front for users who've already used
      // their trial. Also fire-and-forget the DB unique-index bootstrap
      // that closes the last race-condition gap. See server/lib/trial-gate.ts.
      // Using .then() (not top-level await) so the CJS build doesn't
      // choke — bit us before on scout-jobs / write-from-scratch.
      import("./lib/trial-gate")
        .then(({ registerTrialEligibilityRoute, bootstrapTrialGuards }) => {
          registerTrialEligibilityRoute(app);
          bootstrapTrialGuards().catch((err) =>
            console.error("[trial-gate] bootstrap error (non-fatal):", err?.message),
          );
        })
        .catch((err) => console.error("[Server] trial-gate registration failed:", err?.message));

      // 2026-09 (Tony's production-reliability audit): diagnostic +
      // one-click repair endpoints. GET reports every stuck-customer
      // category in one JSON; POST runs the existing reconcilers.
      // 2026-10: service-level payment tracking, reconciliation & refunds.
      import("./routes/finance-admin")
        .then(({ registerFinanceAdminRoutes }) => registerFinanceAdminRoutes(app))
        .catch((err) => console.error("[Server] finance-admin registration failed:", err?.message));

      // 2026-11: VerifyX evidence-first document verification (reports, corrections, reviews, admin).
      import("./verifyx/routes")
        .then(({ registerVerifyxRoutes }) => registerVerifyxRoutes(app))
        .catch((err) => console.error("[Server] verifyx routes registration failed:", err?.message));

      // 2026-11: Name Guard (registration name screening + admin controls).
      import("./name-guard/routes")
        .then(({ registerNameGuardRoutes }) => registerNameGuardRoutes(app))
        .catch((err) => console.error("[Server] name-guard registration failed:", err?.message));

      import("./routes/payment-audit")
        .then(({ registerPaymentAuditRoutes }) => registerPaymentAuditRoutes(app))
        .catch((err) => console.error("[Server] payment-audit registration failed:", err?.message));

      // 2026-09 (Tony's "customers pay by paybill, no auto-activation"
      // fix): register the M-Pesa C2B validation + confirmation
      // receivers so payments made directly via Lipa Na M-Pesa Paybill
      // 4153025 auto-match to pending payments and activate without
      // manual code entry. Behind safaricomIpGuard.
      import("./routes/mpesa-c2b")
        .then(({ registerMpesaC2BRoutes }) => registerMpesaC2BRoutes(app))
        .catch((err) => console.error("[Server] mpesa-c2b registration failed:", err?.message));

      // 2026-09: one-time admin endpoint that calls Daraja's register-URL
      // API for us — avoids the Safaricom self-service portal's OTP flow.
      // Behind x-admin-secret header.
      import("./routes/mpesa-c2b-register")
        .then(({ registerC2BRegistrationRoutes }) => registerC2BRegistrationRoutes(app))
        .catch((err) => console.error("[Server] c2b-register registration failed:", err?.message));
    } catch (err: any) {
      console.error("[Server] ❌ CV AI route registration failed:", err?.message);
    }

    // 2026-08 (Tony's stuck-payments audit): admin-triggered M-Pesa
    // reconciler. Existing scheduler runs every 5 min automatically, but
    // admins clicking "Run reconciler now" on the stuck-payments queue want
    // an immediate response — fire the same runReconciliation() function
    // on demand and return the result.
    try {
      app.post("/api/admin/mpesa/reconcile-now", async (req: any, res: any) => {
        const userId = req?.user?.claims?.sub ?? req?.user?.id ?? (req?.session as any)?.customUserId;
        if (!userId) return res.status(401).json({ message: "Please sign in first." });
        try {
          // Require admin
          const { pool } = await import("./db");
          const { rows } = await pool.query<{ is_admin: boolean; role: string }>(
            `SELECT is_admin, role FROM users WHERE id = $1 LIMIT 1`, [userId],
          );
          const u = rows[0];
          if (!u || (!u.is_admin && u.role !== "ADMIN" && u.role !== "SUPER_ADMIN")) {
            return res.status(403).json({ message: "Admins only." });
          }
          const { runReconciliation } = await import("./mpesa-reconciler");
          const result = await runReconciliation();
          return res.json({
            ok: true,
            ...result,
            message: `Reconciler run complete: pulled ${result.pulled}, stored ${result.stored}, reconciled ${result.reconciled}. ${result.errors.length ? `Errors: ${result.errors.length}.` : ""}`,
          });
        } catch (e: any) {
          console.error("[POST /api/admin/mpesa/reconcile-now] error:", e?.message);
          return res.status(500).json({ message: "Reconciler failed: " + (e?.message || "unknown") });
        }
      });
      console.log("[Server] ✓ POST /api/admin/mpesa/reconcile-now registered");
    } catch (err: any) {
      console.error("[Server] ❌ mpesa reconcile-now registration failed:", err?.message);
    }

    // 2026-08 (Tony's "users pay and aren't let in" fix):
    // Self-service payment recovery endpoint. Client calls this from the
    // post-payment success screen the moment M-Pesa confirms — pipeline
    // sometimes lags behind the callback, so we let the user trigger their
    // OWN recovery instead of waiting 2 min for the sweep.
    // Registered here (before registerRoutes catch-all) with the same
    // pattern as AutoApply + Hub.
    try {
      app.post("/api/payments/recover-mine", async (req: any, res: any) => {
        const userId = req?.user?.claims?.sub ?? req?.user?.id ?? (req?.session as any)?.customUserId;
        if (!userId) return res.status(401).json({ message: "Please sign in first." });
        try {
          const { recoverMyPayment } = await import("./lib/paid-but-free-reconciler");
          const result = await recoverMyPayment(String(userId));
          return res.json(result);
        } catch (e: any) {
          console.error("[POST /api/payments/recover-mine] error:", e?.message);
          return res.status(500).json({ message: "Could not check your payment right now." });
        }
      });
      console.log("[Server] ✓ POST /api/payments/recover-mine registered");
    } catch (err: any) {
      console.error("[Server] ❌ recover-mine registration failed:", err?.message);
    }

    // 2026-09 (Tony's PayPal audit): admin endpoints to find + fix historic
    // PayPal payments where the pre-fix bug gave a full-year Pro to users
    // who paid less. Two endpoints:
    //   GET  /api/admin/paypal/inflated  — DRY RUN, returns the list
    //   POST /api/admin/paypal/inflated/shorten — apply fix by shortening
    //     each row's end_date to what the tier actually pays for
    // Both require admin. Never touches anyone who paid full yearly.
    try {
      app.get("/api/admin/paypal/inflated", async (req: any, res: any) => {
        const userId = req?.user?.claims?.sub ?? req?.user?.id ?? (req?.session as any)?.customUserId;
        if (!userId) return res.status(401).json({ message: "Sign in required." });
        try {
          const { pool } = await import("./db");
          const { rows: adminRows } = await pool.query<{ is_admin: boolean; role: string }>(
            `SELECT is_admin, role FROM users WHERE id = $1 LIMIT 1`, [userId],
          );
          const u = adminRows[0];
          if (!u || (!u.is_admin && u.role !== "ADMIN" && u.role !== "SUPER_ADMIN")) {
            return res.status(403).json({ message: "Admin only." });
          }
          const { rows } = await pool.query(`
            SELECT
              u.id AS user_id, u.email, u.first_name, u.last_name,
              s.id AS subscription_id, s.plan, s.end_date AS current_end_date,
              p.id AS payment_id, p.amount AS paid_kes, p.method, p.created_at AS paid_at
            FROM user_subscriptions s
            JOIN users u ON u.id = s.user_id
            LEFT JOIN payments p ON p.id = s.payment_id
            WHERE p.method = 'paypal'
              AND s.status = 'active'
              AND s.plan IN ('pro', 'yearly')
              AND s.end_date > NOW() + INTERVAL '30 days'
              AND p.amount < 4500
            ORDER BY s.end_date DESC
            LIMIT 500
          `);
          return res.json({
            ok: true,
            count: rows.length,
            explanation:
              "These users paid <KES 4500 via PayPal but received 365-day Pro under the pre-fix bug. " +
              "POST /api/admin/paypal/inflated/shorten to shorten each end_date to the correct duration for what they paid.",
            rows,
          });
        } catch (e: any) {
          console.error("[GET /api/admin/paypal/inflated]", e?.message);
          return res.status(500).json({ message: e?.message || "Query failed." });
        }
      });

      app.post("/api/admin/paypal/inflated/shorten", async (req: any, res: any) => {
        const userId = req?.user?.claims?.sub ?? req?.user?.id ?? (req?.session as any)?.customUserId;
        if (!userId) return res.status(401).json({ message: "Sign in required." });
        try {
          const { pool } = await import("./db");
          const { rows: adminRows } = await pool.query<{ is_admin: boolean; role: string }>(
            `SELECT is_admin, role FROM users WHERE id = $1 LIMIT 1`, [userId],
          );
          const u = adminRows[0];
          if (!u || (!u.is_admin && u.role !== "ADMIN" && u.role !== "SUPER_ADMIN")) {
            return res.status(403).json({ message: "Admin only." });
          }
          // Amount → correct duration in days
          const durationFor = (kes: number): number =>
            kes >= 4500 ? 365
            : kes >= 3600 ? 365    // referral discount
            : kes >= 1000 ? 30     // monthly
            : 1;                    // trial

          const { rows } = await pool.query(`
            SELECT s.id AS subscription_id, s.user_id, p.amount AS paid_kes, p.created_at AS paid_at
            FROM user_subscriptions s
            JOIN payments p ON p.id = s.payment_id
            WHERE p.method = 'paypal'
              AND s.status = 'active'
              AND s.plan IN ('pro', 'yearly')
              AND s.end_date > NOW() + INTERVAL '30 days'
              AND p.amount < 4500
          `);
          let updated = 0;
          const changes: { subscriptionId: string; userId: string; paidKes: number; newEnd: string }[] = [];
          for (const r of rows) {
            const days = durationFor(Number(r.paid_kes));
            const newEnd = new Date(new Date(r.paid_at).getTime() + days * 86_400_000);
            // Never move an end_date INTO the past — leaves user with time
            // they've already consumed. If the corrected end is behind
            // now, expire instead of setting a negative window.
            if (newEnd.getTime() > Date.now()) {
              await pool.query(
                `UPDATE user_subscriptions SET end_date = $1, updated_at = NOW() WHERE id = $2`,
                [newEnd, r.subscription_id],
              );
              changes.push({ subscriptionId: r.subscription_id, userId: r.user_id, paidKes: Number(r.paid_kes), newEnd: newEnd.toISOString() });
            } else {
              await pool.query(
                `UPDATE user_subscriptions SET status = 'expired', updated_at = NOW() WHERE id = $1`,
                [r.subscription_id],
              );
              await pool.query(
                `UPDATE users SET plan = 'free', subscription_status = 'expired', updated_at = NOW() WHERE id = $1`,
                [r.user_id],
              );
              changes.push({ subscriptionId: r.subscription_id, userId: r.user_id, paidKes: Number(r.paid_kes), newEnd: "EXPIRED" });
            }
            updated++;
          }
          console.warn(`[admin/paypal/inflated] admin=${userId} shortened ${updated} PayPal-inflated subs`);
          return res.json({ ok: true, updated, changes });
        } catch (e: any) {
          console.error("[POST /api/admin/paypal/inflated/shorten]", e?.message);
          return res.status(500).json({ message: e?.message || "Fix failed." });
        }
      });
      console.log("[Server] ✓ GET/POST /api/admin/paypal/inflated registered");
    } catch (err: any) {
      console.error("[Server] ❌ paypal/inflated registration failed:", err?.message);
    }

    // 2026-08: Global Work Visa Hub — self-contained module. Registers BEFORE
    // registerRoutes() for the same catch-all reason as AutoApply above.
    // Owns its own tables (hub_countries, hub_visa_types, hub_application_
    // checklists, hub_user_journeys, hub_shortage_occupations) created
    // idempotently by bootstrapHubSchema(). Zero disturbance to existing
    // WorkAbroadHub tables or routes.
    try {
      const { registerHubRoutes, bootstrapHubSchema } = await import("./routes/hub");
      registerHubRoutes(app);
      console.log("[Server] ✓ Global Work Visa Hub routes registered (before /api catch-all)");
      // Fire-and-forget schema bootstrap so the route registration itself
      // isn't blocked by a slow first-run seed insert.
      bootstrapHubSchema()
        .then(() => console.log("[Server] ✓ Hub schema ready"))
        .catch((e: any) => console.error("[Server] ❌ Hub schema bootstrap failed:", e?.message));
    } catch (err: any) {
      console.error("[Server] ❌ Hub route registration failed:", err?.message);
    }

    // 2026-10 (Tony: "15 bounces, mostly repeats"): email suppression webhook.
    // MUST register BEFORE registerRoutes() for the same catch-all reason
    // noted above. Resend will POST to /api/webhooks/resend on every
    // email.bounced event; we auto-add hard-bouncing addresses to the
    // suppression list so sendEmail() refuses to try them again.
    try {
      const { registerEmailWebhooks } = await import("./routes/email-webhooks");
      registerEmailWebhooks(app);
    } catch (err: any) {
      console.error("[Server] ❌ Email webhooks registration failed:", err?.message);
    }

    // 2026-10 (Tony: Saidi Dzimba refund + comp): admin tool to deliver a
    // paid service for free when a customer gets burned by a bug. Creates
    // a service_orders row with payment_method='comp' and fires the normal
    // AI pipeline so delivery flows via email + WhatsApp just like a paid
    // order. See server/routes/admin-comp-order.ts.
    try {
      const { registerAdminCompOrderRoutes } = await import("./routes/admin-comp-order");
      registerAdminCompOrderRoutes(app);
    } catch (err: any) {
      console.error("[Server] ❌ Admin comp-order registration failed:", err?.message);
    }

    // 2026-10 (Tony: Faith Mbugua forensics): admin M-Pesa Transaction
    // Status endpoint — query Safaricom directly for any payment to find
    // out whether the customer was actually debited. Optional auto-
    // reconcile flips our DB row to 'success' + triggers delivery if
    // Safaricom confirms the money moved but our callback got lost.
    try {
      const { registerAdminMpesaStatusRoutes } = await import("./routes/admin-mpesa-status");
      registerAdminMpesaStatusRoutes(app);
    } catch (err: any) {
      console.error("[Server] ❌ Admin M-Pesa status registration failed:", err?.message);
    }

    await registerRoutes(httpServer, app);

    // Bootstrap can run after registerRoutes — it only touches the DB.
    try {
      const { bootstrapLocalJobs } = await import("./lib/local-jobs-bootstrap");
      await bootstrapLocalJobs();
    } catch (err: any) {
      console.error("[Server] ❌ Kenya Careers bootstrap failed (non-fatal):", err?.message);
    }

    // 2026-06: ensure the plans table has rows for trial/basic/monthly/
    // yearly/pro/pro_referral before any manual-grant endpoint can fire.
    // Was previously missing and broke admin grants with the message
    // "Plan 'yearly' is not configured in the database." Idempotent.
    try {
      const { ensurePlansSeeded } = await import("./lib/ensure-plans-seeded");
      await ensurePlansSeeded();
    } catch (err: any) {
      console.error("[Server] ❌ ensurePlansSeeded failed:", err?.message);
    }

    // 2026-06: ensure Luxembourg appears as a country with its four real
    // portals and the honest "skilled workers only" eligibility banner.
    // Idempotent — re-runs are no-ops. See server/lib/ensure-luxembourg-seeded.ts
    try {
      const { ensureLuxembourgSeeded } = await import("./lib/ensure-luxembourg-seeded");
      await ensureLuxembourgSeeded();
    } catch (err: any) {
      console.error("[Server] ❌ ensureLuxembourgSeeded failed:", err?.message);
    }

    // 2026-08 (Tony's request): seed Lithuania as a real country hub.
    // Idempotent — re-runs are no-ops. See server/lib/ensure-lithuania-seeded.ts
    try {
      const { ensureLithuaniaSeeded } = await import("./lib/ensure-lithuania-seeded");
      await ensureLithuaniaSeeded();
    } catch (err: any) {
      console.error("[Server] ❌ ensureLithuaniaSeeded failed:", err?.message);
    }

    // 2026-06 (Tony's bulk update): upsert 581 verified NEA agencies from
    // the NEA portal export. Idempotent — re-runs update existing rows in
    // place via ON CONFLICT (license_number). Source-of-truth is the NEA
    // portal, so an admin manually editing fields between deploys will be
    // overwritten on the next boot. See server/lib/ensure-nea-agencies-seeded.ts
    try {
      const { ensureNeaAgenciesSeeded } = await import("./lib/ensure-nea-agencies-seeded");
      await ensureNeaAgenciesSeeded();
    } catch (err: any) {
      console.error("[Server] ❌ ensureNeaAgenciesSeeded failed:", err?.message);
    }

    // 2026-08 (Tony's "live NEA sync" request): create the nea_sync_runs
    // table if missing and start the weekly cron. Auto-fetch attempts fire
    // every Monday 02:00 EAT. When NEAIMS blocks/JS-renders, admins get an
    // "error, admin paste required" run row and can trigger a manual sync
    // via /admin/nea-sync.
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS nea_sync_runs (
          id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
          started_at        TIMESTAMP   NOT NULL DEFAULT NOW(),
          finished_at       TIMESTAMP,
          source            VARCHAR(32) NOT NULL,
          status            VARCHAR(32) NOT NULL,
          triggered_by      VARCHAR(128),
          raw_bytes         INTEGER,
          fetched_rows      INTEGER    DEFAULT 0,
          new_agencies      INTEGER    DEFAULT 0,
          updated_agencies  INTEGER    DEFAULT 0,
          expired_agencies  INTEGER    DEFAULT 0,
          revoked_agencies  INTEGER    DEFAULT 0,
          unchanged         INTEGER    DEFAULT 0,
          active_after      INTEGER,
          expired_after     INTEGER,
          error_message     TEXT,
          notes             TEXT
        );
        CREATE INDEX IF NOT EXISTS nea_sync_runs_started_at_idx ON nea_sync_runs (started_at DESC);
        CREATE INDEX IF NOT EXISTS nea_sync_runs_status_idx     ON nea_sync_runs (status);
      `);
      // 2026-08 fix: don't re-register the admin routes here — routes.ts
      // already wires them via `registerAdminNeaSyncRoutes(app, isAuthenticated,
      // isAdmin)`. Calling both would double-register handlers, and the
      // earlier attempt broke boot with a name-mismatch TypeError. This
      // block now only starts the weekly scheduler.
      const { startNEASyncScheduler } = await import("./lib/nea-sync/scheduler");
      startNEASyncScheduler();

      // 2026-10 (Tony: "expired agencies still show green/VERIFIED"):
      // nightly sweep to clear stale status_override='verified' flags
      // the moment an agency's expiry_date ticks into the past, so we
      // don't wait until the weekly sync for the DB-stored status to
      // reflect reality.
      const { startAgencyExpirySweepScheduler } = await import("./lib/agency-expiry-sweep");
      startAgencyExpirySweepScheduler();
    } catch (err: any) {
      console.error("[Server] ❌ NEA sync bootstrap failed:", err?.message);
    }

    // 2026-08 (Tony's "wild ideas #1"): AutoApply Agent. Idempotent table
    // creation, then register routes and start the overnight scan cron.
    // Adzuna API keys are optional at boot — scanner silently no-ops until
    // ADZUNA_APP_ID and ADZUNA_APP_KEY are set in Render env.
    //
    // 2026-08 FIX (Tony's "Setup failed" report on /autoapply):
    // The old flow wrapped CREATE TABLE + route registration + scheduler
    // start in ONE try block, so a single Postgres hiccup (e.g. an ALTER
    // TABLE that lacks permission on Supabase, or the users table not yet
    // being visible on cold start) silently killed the ENTIRE AutoApply
    // feature — routes never got registered, and every client request
    // returned 404 "Resource not found". User saw a useless "Setup failed"
    // toast with no way to know the actual cause.
    // Routes are registered EARLIER (before registerRoutes) so they can't
    // be shadowed by the /api catch-all. Here we just create the tables +
    // start the scheduler — any failure gets logged but the routes still
    // work (and will surface a real 500 with a proper message if a table is
    // genuinely missing).
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS autoapply_agents (
          id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id             VARCHAR     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          target_countries    TEXT[]      NOT NULL DEFAULT '{}',
          target_roles        TEXT[]      NOT NULL DEFAULT '{}',
          target_industries   TEXT[]              DEFAULT '{}',
          min_salary_kes      INTEGER,
          visa_sponsorship_required BOOLEAN NOT NULL DEFAULT true,
          remote_ok           BOOLEAN     NOT NULL DEFAULT false,
          experience_years    INTEGER,
          cv_text             TEXT        NOT NULL,
          cv_file_url         TEXT,
          is_active           BOOLEAN     NOT NULL DEFAULT true,
          max_matches_per_day INTEGER     NOT NULL DEFAULT 10,
          daily_report_time   VARCHAR(5)  NOT NULL DEFAULT '06:00',
          last_scan_at        TIMESTAMP,
          next_scan_at        TIMESTAMP,
          total_matches_lifetime  INTEGER NOT NULL DEFAULT 0,
          total_applied_lifetime  INTEGER NOT NULL DEFAULT 0,
          created_at          TIMESTAMP   NOT NULL DEFAULT NOW(),
          updated_at          TIMESTAMP   NOT NULL DEFAULT NOW(),
          UNIQUE(user_id)
        );
        CREATE INDEX IF NOT EXISTS autoapply_agents_user_id_idx  ON autoapply_agents(user_id);
        CREATE INDEX IF NOT EXISTS autoapply_agents_active_idx   ON autoapply_agents(is_active) WHERE is_active = true;

        -- 2026-08 Phase 2.5: 7-day Pro free trial on first agent creation.
        -- pro_trial_ends_at is set to NOW() + 7 days when the user first
        -- creates an agent. resolveLimitsForUser treats users with an
        -- active trial as Pro regardless of their users.plan column.
        ALTER TABLE autoapply_agents ADD COLUMN IF NOT EXISTS pro_trial_ends_at TIMESTAMP;
        CREATE INDEX IF NOT EXISTS autoapply_agents_trial_idx ON autoapply_agents(pro_trial_ends_at) WHERE pro_trial_ends_at IS NOT NULL;

        CREATE TABLE IF NOT EXISTS autoapply_matches (
          id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
          agent_id            UUID        NOT NULL REFERENCES autoapply_agents(id) ON DELETE CASCADE,
          user_id             VARCHAR     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          source              VARCHAR(64) NOT NULL,
          external_id         VARCHAR(256),
          job_title           VARCHAR(500) NOT NULL,
          employer            VARCHAR(500),
          country             VARCHAR(64),
          city                VARCHAR(200),
          salary_display      VARCHAR(200),
          salary_kes_monthly  INTEGER,
          posted_at           TIMESTAMP,
          apply_url           TEXT        NOT NULL,
          description         TEXT,
          match_score         INTEGER     NOT NULL,
          match_reasons       TEXT[],
          cover_letter        TEXT,
          cover_letter_at     TIMESTAMP,
          status              VARCHAR(32) NOT NULL DEFAULT 'new',
          applied_at          TIMESTAMP,
          dismissed_at        TIMESTAMP,
          created_at          TIMESTAMP   NOT NULL DEFAULT NOW(),
          UNIQUE(agent_id, source, external_id)
        );
        CREATE INDEX IF NOT EXISTS autoapply_matches_agent_id_idx  ON autoapply_matches(agent_id);
        CREATE INDEX IF NOT EXISTS autoapply_matches_user_id_idx   ON autoapply_matches(user_id);
        CREATE INDEX IF NOT EXISTS autoapply_matches_status_idx    ON autoapply_matches(status);
        CREATE INDEX IF NOT EXISTS autoapply_matches_created_at_idx ON autoapply_matches(created_at DESC);
        CREATE INDEX IF NOT EXISTS autoapply_matches_score_idx     ON autoapply_matches(match_score DESC);

        CREATE TABLE IF NOT EXISTS autoapply_scan_runs (
          id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
          agent_id            UUID        NOT NULL REFERENCES autoapply_agents(id) ON DELETE CASCADE,
          started_at          TIMESTAMP   NOT NULL DEFAULT NOW(),
          finished_at         TIMESTAMP,
          status              VARCHAR(32) NOT NULL,
          jobs_scanned        INTEGER     DEFAULT 0,
          matches_found       INTEGER     DEFAULT 0,
          matches_stored      INTEGER     DEFAULT 0,
          cover_letters_generated INTEGER DEFAULT 0,
          report_sent         BOOLEAN     DEFAULT false,
          error_message       TEXT
        );
        CREATE INDEX IF NOT EXISTS autoapply_scan_runs_agent_idx ON autoapply_scan_runs(agent_id, started_at DESC);
      `);
      // Routes already registered above — just start the scheduler now
      // that the tables are guaranteed to exist.
      const { startAutoApplyScheduler } = await import("./lib/autoapply/scheduler");
      startAutoApplyScheduler();
      console.log("[Server] ✓ AutoApply schema + scheduler ready");
    } catch (err: any) {
      console.error(
        "[Server] ❌ AutoApply schema/scheduler bootstrap failed (routes still work, but scans won't run):",
        err?.message,
      );
    }

    // Wire Sentry's Express error handler AFTER all routes are registered
    // but BEFORE any custom 500 middleware. No-op if Sentry isn't initialised.
    attachSentryErrorHandler(app);

    // 2026-07 (production audit MED-4): global catch-all handler. Runs LAST,
    // after Sentry has captured the exception. Ensures every unhandled
    // exception returns friendly JSON to the client (no HTML "Cannot GET /"
    // or stack-trace leakage). Every 500 gets a shareable error ref that
    // matches the Sentry event id + Render log timestamp.
    app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
      // If a handler already sent a response, delegate to the default handler
      // so headers-already-sent doesn't blow up.
      if (res.headersSent) return _next(err);

      const timestamp = new Date();
      const y = timestamp.getUTCFullYear().toString().slice(-2);
      const m = String(timestamp.getUTCMonth() + 1).padStart(2, "0");
      const d = String(timestamp.getUTCDate()).padStart(2, "0");
      const h = String(timestamp.getUTCHours()).padStart(2, "0");
      const mi = String(timestamp.getUTCMinutes()).padStart(2, "0");
      const rand = Math.random().toString(36).slice(2, 6);
      const ref = `WAH-500-${y}${m}${d}${h}${mi}-${rand}`;

      // Log with enough context to correlate in Render logs
      console.error(
        `[error-handler] ${ref} ${req.method} ${req.path} | user=${(req as any).user?.claims?.sub ?? "anon"} | msg="${err?.message ?? err}"`,
        err?.stack ? `\n${err.stack.split("\n").slice(0, 5).join("\n")}` : "",
      );

      // Best-effort Sentry capture (may already have been captured by attachSentryErrorHandler)
      try { captureException(err); } catch { /* noop */ }

      const isProd = process.env.NODE_ENV === "production";
      res.status(err?.status ?? 500).json({
        ok: false,
        message: isProd
          ? "Something went wrong on our end. Our team has been alerted."
          : `[dev] ${err?.message ?? "Unknown error"}`,
        ref,
        supportEmail: "support@workabroadhub.tech",
      });
    });

    // 404 fallback for any /api/* route that no handler matched.
    // Returns JSON instead of Express's default HTML.
    app.use("/api", (_req: Request, res: Response) => {
      res.status(404).json({ ok: false, message: "Endpoint not found." });
    });

    // 2026-06 scaling work — fire-and-forget boot-time index creation.
    // Idempotent (CREATE INDEX IF NOT EXISTS) so safe to run every deploy.
    // Non-blocking so cold-start latency isn't affected.
    import("./db/indexes")
      .then((m) => m.ensureScalingIndexes().catch((e) =>
        console.warn("[indexes] ensure failed (non-fatal):", e?.message)))
      .catch(() => {});

    // 2026-06 EXPIRATION ENFORCEMENT — scheduled sweep of expired subscriptions.
    // The lazy check in storage.getUserPlan() already prevents access for
    // expired users on their next request, but that leaves stale flags in
    // both Postgres + Supabase until the user comes back. Now a sweep runs
    // every 5 minutes server-side to proactively flip status='active' →
    // 'expired' when expires_at < now(). Ensures admin counts are accurate
    // and downgrades take effect even for offline users.
    //
    // Plan durations (per server/utils/plans.ts and storage.activateUserPlan):
    //   trial    KES 99       1 day    (24 hours)
    //   monthly  KES 1,000   30 days
    //   yearly   KES 4,500  365 days
    //   pro      alias for yearly
    import("./services/subscriptionRenewal")
      .then((m) => {
        const SWEEP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
        // Run once at boot so freshly-deployed servers immediately catch
        // anything that expired while they were rebuilding.
        m.runSubscriptionExpirySweep().catch((e) =>
          console.warn("[subscriptionRenewal] boot sweep failed:", e?.message));
        setInterval(() => {
          m.runSubscriptionExpirySweep().catch((e) =>
            console.warn("[subscriptionRenewal] scheduled sweep failed:", e?.message));
        }, SWEEP_INTERVAL_MS);
        console.log("[subscriptionRenewal] scheduled sweep every 5 min — expired KES 99 / 1000 / 4500 subs auto-downgrade");
      })
      .catch(() => {});

    // ────────────────────────────────────────────────────────────────────────
    // NEAIMS SYNC — nightly refresh of the government agency registry.
    // ────────────────────────────────────────────────────────────────────────
    //
    // Pulls the full list of licensed / expired / deregistered agencies from
    // https://api.neaims.go.ke and UPSERTs into nea_agencies. Runs once at
    // boot (with a 30s delay so the server is ready), then every 24 hours.
    //
    // Feature-flagged: set env NEAIMS_SYNC_ENABLED=true to turn on. Off by
    // default so a bad deploy can't accidentally hammer the government API.
    //
    // See server/nea/neaimsSync.ts for the orchestrator and
    // server/routes/admin-nea-sync.ts for the admin trigger + history UI.
    if (process.env.NEAIMS_SYNC_ENABLED === "true") {
      import("./nea/neaimsSync")
        .then((m) => {
          // 2026-10 (Tony: "connect NEAIMS for near-real-time updates").
          // NEAIMS has no webhooks, so we poll. 6-hour interval keeps the
          // directory within a quarter-day of the official registry while
          // staying well under any reasonable rate limit (~4 calls/day
          // against a public endpoint their own SPA hits on every pageview).
          // Admins can also trigger an on-demand sync from /admin/nea-sync
          // the moment NEA publishes a known change.
          const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;  // 6 hours
          const BOOT_DELAY_MS    = 30 * 1000;           // 30 seconds
          // Delay the boot-time run so we don't compete with startup traffic
          // and give the DB pool time to warm up.
          setTimeout(() => {
            m.runNeaimsSync({ triggeredBy: "boot" })
              .then((r) => console.log(`[NEAIMS sync] Boot sync ${r.status}: ${r.message}`))
              .catch((e) => console.warn("[NEAIMS sync] Boot run threw:", e?.message));
          }, BOOT_DELAY_MS);
          setInterval(() => {
            m.runNeaimsSync({ triggeredBy: "schedule" })
              .then((r) => console.log(`[NEAIMS sync] Scheduled sync ${r.status}: ${r.message}`))
              .catch((e) => console.warn("[NEAIMS sync] Scheduled run threw:", e?.message));
          }, SYNC_INTERVAL_MS);
          console.log(`[NEAIMS sync] Enabled — boot run in ${BOOT_DELAY_MS/1000}s, then every 24h`);
        })
        .catch((e) => console.warn("[NEAIMS sync] Module import failed:", e?.message));
    } else {
      console.log("[NEAIMS sync] Disabled — set NEAIMS_SYNC_ENABLED=true to enable");
    }

    // ────────────────────────────────────────────────────────────────────────
    // BACKGROUND STARTUP TASKS (NON-BLOCKING)
    // ────────────────────────────────────────────────────────────────────────

    import("./seed")
      .then(async (m) => {
        // Existing seeds
        m.seedDatabase?.().catch(console.error);
        m.promoteFirstUserToAdmin?.().catch(console.error);
        m.seedStudentVisas?.().catch(console.error);
        m.seedApplicationPacks?.().catch(console.error);
        m.seedPlans?.().catch(console.error);

        // 2026-09 (Tony's trust audit): actively deactivate storefront
        // services that were retired. seedDatabase() only INSERTs-if-
        // missing, so flipping isActive: false in the seed doesn't
        // touch existing prod rows — this UPDATE does. Runs AFTER
        // seedDatabase so it operates on the fully-seeded table.
        setTimeout(() => {
          import("./lib/ensure-services-deactivated")
            .then(({ ensureServicesDeactivated }) => ensureServicesDeactivated())
            .catch((e) => console.error("[Server] ensureServicesDeactivated failed:", e?.message));
        }, 3000);

        // Restored seeds (Batch C): fraud rules, visa jobs, indexes, NEA sync,
        // service prices. All non-blocking — failures logged but won't crash
        // boot.
        m.seedFraudDetectionRules?.().catch(console.error);
        m.seedVisaJobs?.().catch(console.error);
        m.seedUsaVisaJobs?.().catch(console.error);
        m.ensureIndexes?.().catch(console.error);
        m.syncNeaAgencies?.().catch(console.error);
        m.deduplicateNeaAgencies?.().catch(console.error);
        m.syncServicePrices?.().catch(console.error);

        // CRITICAL: ensure every destination country has its job_links populated.
        // Migration 0004 used uppercase codes that never matched the lowercase
        // seed, leaving all "Apply on Platforms" tabs empty. This self-healer
        // is idempotent — safe to run on every boot.
        m.seedCountryPortals?.().catch(console.error);
        m.syncPlanPrices?.().catch(console.error);
        m.ensureServiceOrderStatusCheck?.().catch(console.error);
      })
      .catch(console.error);

    import("./license-checker")
      .then(async (m) => {
        const { storage } = await import("./storage");

        m.startLicenseChecker(storage);
      })
      .catch(console.error);

    import("./stk-recovery")
      .then((m) => {
        m.startStkRecoveryPoller();
      })
      .catch(console.error);

    // 2026-09 (Tony's payment-bug audit): PayPal equivalent of the STK
    // recovery poller above — see server/paypal-recovery.ts header comment
    // for the full root-cause writeup (live PayPal success rate was ~0%
    // for 2+ months because nothing ever retried a stuck "pending" order).
    import("./paypal-recovery")
      .then((m) => {
        m.startPaypalRecoveryPoller();
      })
      .catch(console.error);

    import("./portal-health-checker")
      .then((m) => {
        m.startPortalHealthChecker();
      })
      .catch(console.error);

    // Restored (Batch C): security event monitor. Watches for anomalies and
    // creates security alerts. Safe no-op if no security events occur.
    import("./security")
      .then((m) => {
        m.initSecurityMonitor();
      })
      .catch(console.error);

    // Restored (Batch C): background async queue + handlers. Drives CV
    // processing, email delivery, fraud checks, WhatsApp follow-ups, etc.
    // Without this, jobs enqueued elsewhere in the app sit forever unprocessed.
    import("./queue")
      .then((m) => {
        m.registerQueueHandlers();
      })
      .catch(console.error);

    // ────────────────────────────────────────────────────────────────────────
    // SAFE RECURSIVE JOBS
    // ────────────────────────────────────────────────────────────────────────

    async function paymentExpiryLoop() {
      try {
        const { storage } = await import("./storage");

        const expired = await storage.expireStalePayments(2);

        if (expired.length > 0) {
          console.log(
            `[Payments] Expired ${expired.length} stale payments`
          );
        }
      } catch (err) {
        console.error("[Payments] Expiry loop failed:", err);
      }

      setTimeout(paymentExpiryLoop, 60 * 1000);
    }

    paymentExpiryLoop();

    async function serviceOrderLoop() {
      try {
        const { storage } = await import("./storage");

        const expired =
          await storage.expireStaleServiceOrders(48);

        if (expired.length > 0) {
          console.log(
            `[Orders] Expired ${expired.length} stale service orders`
          );
        }
      } catch (err) {
        console.error("[Orders] Cleanup loop failed:", err);
      }

      setTimeout(serviceOrderLoop, 6 * 60 * 60 * 1000);
    }

    serviceOrderLoop();

    // ────────────────────────────────────────────────────────────────────────
    // STATIC/VITE
    // ────────────────────────────────────────────────────────────────────────

    if (process.env.NODE_ENV === "production") {
      serveStatic(app);
    } else {
      // Dev-only ESM module (import.meta + .mts config import). Loaded via a
      // computed specifier so tsconfig.server.json (CommonJS) doesn't try to
      // type-check/emit it — tsx resolves it normally in dev.
      const viteModulePath = "./vite";
      const { setupVite } = await import(viteModulePath);

      await setupVite(httpServer, app);
    }

    // ────────────────────────────────────────────────────────────────────────
    // GLOBAL ERROR HANDLER
    // ────────────────────────────────────────────────────────────────────────

    app.use(
      (
        err: any,
        req: Request,
        res: Response,
        _next: NextFunction
      ) => {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            method: req.method,
            path: req.path,
            message: err.message,
            stack: err.stack,
          })
        );

        // Restored (Batch C): mirror server errors to Firebase RTDB for
        // centralized monitoring. Fire-and-forget — Firebase outages must
        // never block the user response. firebaseRtdb itself catches its
        // own errors, so we just need to not await it.
        import("./services/firebaseRtdb")
          .then((m) =>
            m.logErrorToFirebase?.({
              type: err.name || "Error",
              code: err.status || 500,
              message: err.message ?? "Unknown error",
              stack: err.stack,
              url: req.originalUrl ?? req.path,
              method: req.method,
              timestamp: new Date().toISOString(),
              reqId: (req as any).reqId,
            })
          )
          .catch(() => {});

        if (res.headersSent) {
          return;
        }

        const status = err.status || 500;

        return res.status(status).json({
          success: false,
          message:
            status >= 500
              ? "Internal server error"
              : err.message,
        });
      }
    );

    // DATABASE AUDIT
    // ────────────────────────────────────────────────────────────────────────

    try {
      const result = await pool.query(
        "SELECT current_database() AS name"
      );

      console.log(
        `[DB] Connected to database: ${result.rows[0]?.name}`
      );
    } catch (err) {
      console.error("[DB] Audit failed:", err);
    }

    // ────────────────────────────────────────────────────────────────────────
    // GRACEFUL SHUTDOWN
    // ────────────────────────────────────────────────────────────────────────

    async function shutdown(signal: string) {
      console.log(`[Shutdown] ${signal} received`);

      httpServer.close(async () => {
        try {
          await pool.end();

          console.log("[Shutdown] Database pool closed");

          process.exit(0);
        } catch (err) {
          console.error("[Shutdown] Failed:", err);

          process.exit(1);
        }
      });

      setTimeout(() => {
        console.error("[Shutdown] Forced exit");

        process.exit(1);
      }, 10000);
    }

    process.once("SIGTERM", () => shutdown("SIGTERM"));
    process.once("SIGINT", () => shutdown("SIGINT"));
  } catch (err) {
    console.error("[Startup] Fatal boot error:", err);

    process.exit(1);
  }
})();
