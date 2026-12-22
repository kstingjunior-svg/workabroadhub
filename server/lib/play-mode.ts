/**
 * 2026-12-20 — Google Play "consumption-only" mode (Tony: keep M-Pesa, follow Play rules).
 *
 * The Android app (tech.workabroadhub.app) is a Trusted Web Activity of this site. Google
 * Play requires digital purchases inside Play apps to use Play billing, but allows apps
 * where nothing can be bought in the app (users buy on the website and sign in to use it).
 * The client marks every API call made inside the Play app with `X-App-Channel: play`.
 * Here we (1) refuse to START any payment from the Play app and (2) keep Nanjila from
 * quoting prices or payment methods there. The website itself is unchanged.
 */
import type { NextFunction, Request, Response } from "express";

export const PLAY_NOTICE = "Purchases aren't available in the app. You can buy on our website, workabroadhub.tech.";

export function isPlayChannel(req: Request): boolean {
  return String(req.headers["x-app-channel"] ?? "").toLowerCase() === "play";
}

/** Endpoints that START a payment or create a paid order. */
const PURCHASE_START: RegExp[] = [
  /^\/api\/payments\/initiate$/,
  /^\/api\/payments\/paybill-intent$/,
  /^\/api\/mpesa\/stk$/,
  /^\/api\/paypal\/create-order$/,
  /^\/api\/tools\/pay(\/paypal|\/paystack)?$/,
  /^\/api\/services\/order\/[^/]+$/,
  /^\/api\/services\/order\/[^/]+\/pay-guest$/,
  /^\/api\/subscriptions\/upgrade$/,
  /^\/api\/payments\/mpesa\/stk-push$/,
  /^\/api\/pay$/,
  /^\/api\/scout-jobs\/(init|paypal-init)$/,
  /^\/api\/write-from-scratch\/(init|paypal-init)$/,
];

export function isPurchaseStartPath(path: string): boolean {
  return PURCHASE_START.some((r) => r.test(path));
}

export function blockPurchasesFromPlayApp(req: Request, res: Response, next: NextFunction) {
  if (req.method === "POST" && isPlayChannel(req) && isPurchaseStartPath(req.path)) {
    return res.status(403).json({ code: "PLAY_APP_NO_PURCHASES", message: PLAY_NOTICE });
  }
  next();
}

const MONEY = /(\bKES\b|\bKsh\b|\bshillings?\b|\bbob\b|M-?Pesa|PayPal|pay ?bill|\bprices?\b|\bpricing\b|\bcosts?\b|\bpay(ing|ment|ments)?\b|\bpaid\b|\bupgrade\w*|\bsubscri\w+|\bcheckout\b|\bunlock\w*|\/pricing|\/payment|\/pay\b|\/services\/order|\$\s?\d|\bUSD\b)/i;

/** Removes every sentence/line about prices, paying or upgrading; adds the neutral notice once. */
export function playSafeText(text: string): string {
  if (!text || !MONEY.test(text)) return text;
  const lines = text.split(/\n/);
  let removed = false;
  const kept = lines.map((line) => {
    if (!MONEY.test(line)) return line;
    const parts = line.split(/(?<=[.!?])\s+/);
    const ok = parts.filter((p) => !MONEY.test(p));
    if (ok.length !== parts.length) removed = true;
    return ok.join(" ");
  });
  let out = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (removed) out = (out ? out + "\n\n" : "") + PLAY_NOTICE;
  return out;
}

/** Wraps res.json on Nanjila's chat so replies inside the Play app never quote prices or payment methods. */
export function playSafeNanjila(req: Request, res: Response, next: NextFunction) {
  if (!isPlayChannel(req)) return next();
  const original = res.json.bind(res);
  (res as any).json = (body: any) => {
    if (body && typeof body === "object" && typeof body.text === "string") {
      const text = playSafeText(body.text);
      if (text !== body.text) body = { ...body, text, audioUrl: null };
    }
    return original(body);
  };
  next();
}
