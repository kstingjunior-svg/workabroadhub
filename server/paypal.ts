/**
 * PayPal Payment Gateway — WorkAbroad Hub
 * =========================================
 * Clean implementation using environment variables only.
 * NO credentials are hardcoded here.
 *
 * Required secrets (set in Replit Secrets):
 *   PAYPAL_CLIENT_ID     — your PayPal app Client ID
 *   PAYPAL_CLIENT_SECRET — your PayPal app Client Secret
 *
 * Mode toggle (set as env var):
 *   PAYPAL_ENV=sandbox   ← use this for testing (PayPal Developer sandbox)
 *   PAYPAL_ENV=live      ← use this for real payments in production
 *
 * Exchange rate:
 *   PAYPAL_KES_RATE=130  ← KES per 1 USD (update as needed)
 */

import paypalCheckout from "@paypal/checkout-server-sdk";

// ─── Config ──────────────────────────────────────────────────────────────────

const PAYPAL_MODE = (process.env.PAYPAL_ENV || "sandbox").toLowerCase();
const KES_TO_USD_RATE = Number(process.env.PAYPAL_KES_RATE) || 130;

/**
 * 2026-08 (Tony's founder decision): PayPal payers are non-Kenyan users
 * (diaspora, international clients). They pay a single flat fee that
 * unlocks the whole portal + services, instead of paying per-item like
 * M-Pesa users.
 *
 * KES 4,500 ≈ USD 35 at the current rate, roughly equivalent to a
 * one-year Pro subscription. The exact amount can be tuned by setting
 * PAYPAL_FLAT_FEE_KES env var.
 *
 * This is enforced at the createPayPalOrder() boundary so every code
 * path (services, subscriptions, scout jobs, write-from-scratch)
 * automatically applies it — impossible to bypass by adding new callers.
 */
const PAYPAL_FLAT_FEE_KES = Number(process.env.PAYPAL_FLAT_FEE_KES) || 4500;
export function getPayPalFlatFeeKes(): number { return PAYPAL_FLAT_FEE_KES; }

/**
 * 2026-11 (Tony): services sold on PayPal at their OWN price instead of the
 * flat fee. CV Revamp is KES 200 on M-Pesa and on PayPal (≈ USD 1.54), and
 * buys the CV only — no portal access.
 */
export const PAYPAL_EXACT_PRICE_SLUGS = new Set<string>(["cv_fix_lite"]);

/**
 * 2026-12-18 (Visit Visa pre-launch): the four visit-visa assistance packages
 * must NEVER be charged the flat portal fee. PayPal is OFF for them until the
 * owner sets VISIT_VISA_PAYPAL_ENABLED=1; when on, they are charged their own
 * package price, re-validated server-side against the services table.
 */
export const VISIT_VISA_PAYPAL_SLUGS = new Set<string>(["visit_visa_kit", "visit_visa_assessment", "visit_visa_document_review", "visit_visa_done_for_you"]);
export function visitVisaPayPalEnabled(): boolean { return String(process.env.VISIT_VISA_PAYPAL_ENABLED || "").trim() === "1"; }

// ─── Client factory ──────────────────────────────────────────────────────────
// Never cache the client — tokens expire. Always call this fresh per request.

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- @paypal/checkout-server-sdk ships no type declarations (see server/types/paypal.d.ts)
function buildClient(): any {
  const clientId = (process.env.PAYPAL_CLIENT_ID || "").trim();
  const clientSecret = (process.env.PAYPAL_CLIENT_SECRET || "").trim();

  if (!clientId || !clientSecret) {
    throw new Error(
      "PayPal credentials missing. Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET in Secrets."
    );
  }

  const environment =
    PAYPAL_MODE === "live"
      ? new paypalCheckout.core.LiveEnvironment(clientId, clientSecret)
      : new paypalCheckout.core.SandboxEnvironment(clientId, clientSecret);

  return new paypalCheckout.core.PayPalHttpClient(environment);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function isPayPalConfigured(): boolean {
  return !!(
    (process.env.PAYPAL_CLIENT_ID || "").trim() &&
    (process.env.PAYPAL_CLIENT_SECRET || "").trim()
  );
}

export function paypalMode(): "sandbox" | "live" {
  return PAYPAL_MODE === "live" ? "live" : "sandbox";
}

export function paypalClientId(): string {
  return (process.env.PAYPAL_CLIENT_ID || "").trim();
}

/**
 * Convert KES amount to USD for PayPal.
 * Minimum charge: $1.00 USD (PayPal requirement).
 */
export function kesToUsd(amountKes: number): number {
  const usd = amountKes / KES_TO_USD_RATE;
  return Math.max(1, Math.round(usd * 100) / 100);
}

// ─── Return / cancel URLs (full-page checkout) ───────────────────────────────

const PAYPAL_RETURN_HOSTS = new Set([
  "workabroadhub.tech",
  "www.workabroadhub.tech",
  "workabroadhub.onrender.com",
  "localhost",
  "127.0.0.1",
]);
const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || "https://workabroadhub.tech").replace(/\/+$/, "");

/**
 * Builds a safe PayPal return/cancel URL. Only our own hosts are accepted
 * (no open redirect); anything else falls back to the public site with the
 * same path. Extra query params (e.g. pid) are appended.
 */
export function safePayPalUrl(raw: unknown, fallbackPath: string, extra: Record<string, string> = {}): string {
  let url: URL;
  try {
    const candidate = typeof raw === "string" && raw.trim() ? raw.trim() : fallbackPath;
    url = new URL(candidate, PUBLIC_BASE);
    if (!/^https?:$/.test(url.protocol) || !PAYPAL_RETURN_HOSTS.has(url.hostname)) {
      url = new URL(url.pathname + url.search, PUBLIC_BASE);
    }
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") url.protocol = "https:";
  } catch {
    url = new URL(fallbackPath, PUBLIC_BASE);
  }
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  return url.toString();
}

// ─── Order creation ───────────────────────────────────────────────────────────

export async function createPayPalOrder(
  amountKes: number,
  description: string,
  internalRef: string,
  urls?: { returnUrl?: string | null; cancelUrl?: string | null },
  opts?: { exactPrice?: boolean },
): Promise<{ id: string; status: string; approvalUrl: string }> {
  const client = buildClient();

  // ── FLAT-FEE OVERRIDE ──────────────────────────────────────────────
  // Tony's rule (2026-08): PayPal payers always pay the flat fee for
  // full-portal access, regardless of which product they clicked.
  // Log the requested vs. effective amount so we can audit anyone who
  // was undercharged before this change landed.
  const requestedKes = amountKes;
  const effectiveKes = opts?.exactPrice ? amountKes : PAYPAL_FLAT_FEE_KES;
  if (requestedKes !== effectiveKes) {
    console.log(
      `[PayPal] Flat-fee override: caller requested KES ${requestedKes} → charged KES ${effectiveKes} for full-portal access.`
    );
  }
  const amountUSD = kesToUsd(effectiveKes);

  // Rewrite the description so the PayPal checkout page tells the
  // buyer exactly what they're paying for.
  const flatFeeDescription = (opts?.exactPrice
    ? `WorkAbroad Hub — ${description}`
    : `WorkAbroad Hub — Full portal access (${description})`).slice(0, 127);

  const request = new paypalCheckout.orders.OrdersCreateRequest();
  request.prefer("return=representation");
  request.requestBody({
    intent: "CAPTURE",
    purchase_units: [
      {
        reference_id: internalRef.slice(0, 256),
        custom_id:    internalRef.slice(0, 256),   // echoed back on PAYMENT.CAPTURE.COMPLETED
        amount: {
          currency_code: "USD",
          value: amountUSD.toFixed(2),
        },
        description: flatFeeDescription,
      },
    ],
    application_context: {
      brand_name: "WorkAbroad Hub",
      // 2026-12-22: no forced locale — "en-US" made the card form default to
      // United States; PayPal now uses the buyer's own browser/country.
      user_action: "PAY_NOW",
      shipping_preference: "NO_SHIPPING",
      // 2026-12-22 (Tony): open PayPal's card form first. Without this PayPal
      // showed its login page, and customers without a PayPal account (most of
      // ours) left — 139 orders started, none approved. PayPal-account holders
      // can still log in from the card page; if guest cards aren't available
      // PayPal falls back to its login page.
      landing_page: "BILLING",
      // 2026-11: full-page checkout. Without return_url PayPal has nowhere
      // to send the buyer after approving on its own page, so every
      // redirect flow (service orders, Scout, Write-From-Scratch) dead-ended.
      ...(urls?.returnUrl ? { return_url: urls.returnUrl } : {}),
      ...(urls?.cancelUrl ? { cancel_url: urls.cancelUrl } : {}),
    },
  } as any);

  const response = await client.execute(request);
  const order = response.result as any;

  const approvalUrl =
    order.links?.find((l: any) => l.rel === "approve")?.href ?? "";

  console.log(
    `[PayPal] Order created: ${order.id} | KES ${effectiveKes} ≈ $${amountUSD} | mode: ${PAYPAL_MODE}`
  );

  return { id: order.id, status: order.status, approvalUrl };
}

// ─── Payment capture ──────────────────────────────────────────────────────────

export async function capturePayPalOrder(paypalOrderId: string): Promise<{
  id: string;
  status: string;
  transactionId: string;
  payerEmail: string;
  amountUSD: string;
}> {
  const client = buildClient();

  const request = new paypalCheckout.orders.OrdersCaptureRequest(paypalOrderId);
  (request as any).requestBody({});

  const response = await client.execute(request);
  const order = response.result as any;

  const capture =
    order.purchase_units?.[0]?.payments?.captures?.[0] ?? {};

  console.log(
    `[PayPal] Payment captured: ${order.id} | status: ${order.status} | txn: ${capture.id}`
  );

  return {
    id: order.id,
    status: order.status,
    transactionId: capture.id ?? "",
    payerEmail: order.payer?.email_address ?? "",
    amountUSD: capture.amount?.value ?? "0",
  };
}

// ─── Order details lookup (for post-capture verification) ────────────────────

export async function getPayPalOrder(paypalOrderId: string): Promise<{
  id: string;
  status: string;
  captureId: string;
  captureStatus: string;
  amountUSD: string;
  currencyCode: string;
  payerEmail: string;
  payerId: string;
}> {
  const client = buildClient();

  const request = new paypalCheckout.orders.OrdersGetRequest(paypalOrderId);
  const response = await client.execute(request);
  const order = response.result as any;

  const capture = order.purchase_units?.[0]?.payments?.captures?.[0] ?? {};

  console.log(
    `[PayPal][Verify] Order ${order.id} status=${order.status} capture=${capture.id} captureStatus=${capture.status}`
  );

  return {
    id: order.id,
    status: order.status,
    captureId: capture.id ?? "",
    captureStatus: capture.status ?? "",
    amountUSD: capture.amount?.value ?? "0",
    currencyCode: capture.amount?.currency_code ?? "USD",
    payerEmail: order.payer?.email_address ?? "",
    payerId: order.payer?.payer_id ?? "",
  };
}

// Legacy stub — kept so any stray imports don't break
export const paypalClient = null;
