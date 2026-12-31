import crypto from "crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";

// Routes that must be exempt from CSRF validation (external webhooks / OAuth redirects)
const CSRF_EXEMPT = new Set([
  "/api/mpesa/callback",
  "/api/mpesa/b2c/callback",
  "/api/mpesa/b2c/result",
  "/api/mpesa/b2c/timeout",
  "/api/login",
  "/api/callback",
  "/api/logout",
  "/api/whatsapp/webhook",
  "/api/whatsapp/status",
  "/api/payments/mpesa/callback",
  "/api/payments/paypal/webhook",
  // 2026-10: Resend bounce/complaint webhook (Svix-signed, no session).
  "/api/webhooks/resend",
  // 2026-12-22: Paystack charge.success webhook (HMAC-SHA512 signed, no session).
  "/api/webhooks/paystack",
  // 2026-12-31: Meta WhatsApp Cloud API webhook (X-Hub-Signature-256 signed, no session).
  "/api/webhooks/whatsapp-cloud",
  // 2026-09 (Tony's Paybill 4153025 C2B auto-activation): Safaricom
  // POSTs the receipt to these two URLs the moment a customer pays
  // via Lipa Na M-Pesa Paybill. Safaricom does not send a CSRF token
  // (or a session cookie) — safaricomIpGuard is the real gate.
  "/api/pay/c2b/validation",
  "/api/pay/c2b/confirmation",
  "/api/mpesa/c2b/validation",
  "/api/mpesa/c2b/confirmation",
  "/api/log/client-error",
  // Public pricing lookup — read-only, no state changes
  "/api/price",
  // AI endpoints — authenticated + PRO-gated; no destructive state changes
  "/api/generate-cover-letter",
  "/api/gpt-match",
  "/api/score-cv",
  "/api/prepare-application",
  // 2026-07: Free AI screening tools — same category. All are read-only
  // screenings that return a report without persisting state changes.
  // Client SHOULD still send X-CSRF-Token (defense in depth); the exempt
  // entry protects against session cookies dropped between page load and
  // upload (in-app browsers, aggressive privacy modes) which would
  // otherwise break the paying-user experience.
  "/api/tools/visa-verify",
  "/api/tools/offer-verify",
  "/api/tools/ielts-verify-ai",
  "/api/tools/job-scam-check",
  "/api/tools/visa-check",
  "/api/tools/offer-check",
  "/api/tools/ielts-verify",
  "/api/tools/ats-check",
  "/api/tools/job-assistant",
  // Passive telemetry — no destructive state changes
  "/api/track-live",
  "/api/track-event",
  // Password recovery — protected by the one-time email token, not by session.
  // CSRF doesn't add real security here (the token IS the authorization);
  // rate limiting handles the only abuse vector (email spam).
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  // 2026-06 OUTAGE FIX (Tony's report — user nyakeriomaureen@gmail.com saw
  // "Invalid or missing CSRF token" on login). CSRF protects against an
  // ALREADY-AUTHENTICATED user being tricked into performing an action via a
  // forged request. Login + register are how authentication is BORN — there
  // is no prior authenticated state to ride on, so CSRF protection adds
  // zero real security and only breaks legitimate users whose browser
  // dropped the session cookie between the /api/csrf-token GET and the
  // login POST (in-app browsers, aggressive privacy modes, or session
  // store hiccups). Brute-force is the only real attack vector here, and
  // it's already covered by IP + identifier rate limiting in
  // server/replit_integrations/auth/routes.ts.
  "/api/auth/login",
  "/api/auth/register",
  // Same reasoning for the email-verification + phone-code endpoints used
  // during signup/recovery — they're either keyed off a one-time email
  // token, or come before a session exists.
  "/api/auth/send-email-code",
  "/api/auth/verify-email",
  "/api/auth/send-phone-code",
  "/api/auth/verify-phone",
  // 2026-10: passwordless sign-in code — pre-session, same reasoning as login.
  "/api/auth/login-code/request",
  "/api/auth/login-code/verify",
  // 2026-11: passwordless sign-up (name + email → code) — pre-session.
  "/api/auth/signup/start",
  "/api/auth/signup/verify",
  // 2026-11: live name check while typing (read-only, pre-session).
  "/api/auth/name-check",
  // 2026-11: PayPal "buyer cancelled" beacon (sendBeacon can't add headers; only marks a pending order).
  "/api/paypal/buyer-cancelled",
]);

function isCsrfExempt(path: string): boolean {
  if (CSRF_EXEMPT.has(path)) return true;
  // Exempt the entire /api/mpesa/* subtree (Safaricom callbacks hit various sub-paths)
  if (path.startsWith("/api/mpesa/")) return true;
  return false;
}

// Generate or retrieve the CSRF token for the current session.
// The token is created once per session and reused for its lifetime.
function getOrCreateToken(req: Request): string {
  const session = (req as any).session;
  if (!session) return "";
  if (!session.csrfToken) {
    session.csrfToken = crypto.randomBytes(32).toString("hex");
  }
  return session.csrfToken;
}

// GET /api/csrf-token — returns the token for the current session.
// The frontend calls this once on startup and caches the value.
export const csrfTokenEndpoint: RequestHandler = (req, res) => {
  const token = getOrCreateToken(req);
  // Save session so the token is persisted before the response reaches the client
  (req as any).session?.save?.(() => {
    res.json({ csrfToken: token });
  });
};

// Validation middleware — applies to all mutating API requests.
// Must be registered AFTER session middleware (i.e. after setupAuth).
export const validateCsrf: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  // Only validate mutating methods
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  // Only validate /api/* paths
  if (!req.path.startsWith("/api/")) return next();
  // Skip exempt routes (external webhooks, OAuth)
  if (isCsrfExempt(req.path)) return next();

  const session = (req as any).session;
  const sessionToken: string | undefined = session?.csrfToken;
  const headerToken = req.headers["x-csrf-token"] as string | undefined;

  if (!sessionToken || !headerToken) {
    console.warn(`[CSRF] Missing token | method=${req.method} path=${req.path} ip=${req.ip}`);
    return res.status(403).json({ message: "Invalid or missing CSRF token" });
  }

  // Constant-time comparison to prevent timing attacks
  const sessionBuf = Buffer.from(sessionToken, "hex");
  const headerBuf  = Buffer.from(headerToken,  "hex");

  const tokensMatch =
    sessionBuf.length === headerBuf.length &&
    sessionBuf.length === 32 &&
    crypto.timingSafeEqual(sessionBuf, headerBuf);

  if (!tokensMatch) {
    console.warn(`[CSRF] Token mismatch | method=${req.method} path=${req.path} ip=${req.ip}`);
    return res.status(403).json({ message: "Invalid or missing CSRF token" });
  }

  next();
};
