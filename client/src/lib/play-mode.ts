/**
 * 2026-12-20 — Google Play "consumption-only" mode.
 *
 * The Android app (tech.workabroadhub.app) is a Trusted Web Activity of this site. Inside
 * it, nothing can be bought: no prices-with-buy-buttons, no M-Pesa/PayPal, no links to a
 * payment page. People buy on the website (M-Pesa, PayPal, as today) and sign in to the
 * app to use what they bought. The website in a normal browser is unchanged.
 *
 * Detection: the Play app opens the site with an `android-app://tech.workabroadhub.app`
 * referrer. `?play=1` turns the mode on for testing (`?play=0` turns it off). It is kept in
 * sessionStorage only — a TWA shares storage with Chrome, so localStorage would leak the
 * mode into normal browsing.
 */
export const PLAY_PACKAGE = "tech.workabroadhub.app";
export const PLAY_NOTICE = "Purchases aren't available in the app. You can buy on our website, workabroadhub.tech.";
const KEY = "wah_play_mode";

let cached: boolean | null = null;

export function isPlayMode(): boolean {
  if (cached !== null) return cached;
  let on = false;
  try {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("play") === "0") sessionStorage.removeItem(KEY);
    else if (sp.get("play") === "1" || document.referrer.startsWith(`android-app://${PLAY_PACKAGE}`)) sessionStorage.setItem(KEY, "1");
    on = sessionStorage.getItem(KEY) === "1";
  } catch { on = false; }
  cached = on;
  return on;
}

/** Routes where buying happens — inside the Play app they show the notice instead. */
const PURCHASE_ROUTES: RegExp[] = [
  /^\/pricing\/?$/, /^\/payment\/?$/, /^\/pay\/?$/, /^\/services\/?$/,
  /^\/services\/order\//, /^\/service-order\//, /^\/scout-jobs\/post/, /^\/upgrade/, /^\/checkout/,
];
export function isPurchaseRoute(path: string): boolean {
  return PURCHASE_ROUTES.some((r) => r.test(path));
}

/** API calls that START a payment (the server refuses them from the app too). */
const PURCHASE_API: RegExp[] = [
  /^\/api\/payments\/initiate$/, /^\/api\/payments\/paybill-intent$/, /^\/api\/payments\/mpesa\/stk-push$/,
  /^\/api\/mpesa\/stk$/, /^\/api\/paypal\/create-order$/, /^\/api\/tools\/pay(\/paypal|\/paystack)?$/,
  /^\/api\/services\/order\/[^/]+(\/pay-guest)?$/, /^\/api\/subscriptions\/upgrade$/, /^\/api\/pay$/,
  /^\/api\/scout-jobs\/(init|paypal-init)$/, /^\/api\/write-from-scratch\/(init|paypal-init)$/,
];

/** Friendly names for paid pages, shown on the website's "Continue" banner. */
const SERVICE_LABELS: Record<string, string> = {
  cv_fix_lite: "CV Quick Fix", ats_cover_bundle: "ATS CV + Cover Letter", motivation_letter: "Motivation Letter",
  sop_writing: "Statement of Purpose", visit_visa_kit: "Visit Visa Document Pack", visit_visa_assessment: "Visit Visa Document Assessment",
  visit_visa_document_review: "Visit Visa Document Review", visit_visa_done_for_you: "Visit Visa Application Help",
};
const PAGE_LABELS: [RegExp, string][] = [
  [/^\/pricing/, "Pro plan"], [/^\/payment|^\/pay\b|^\/upgrade|^\/checkout/, "Pro plan"],
  [/^\/tools\/ats-cv-checker/, "ATS CV check"], [/^\/tools\/offer-check/, "Offer letter check"], [/^\/tools\/visa-check/, "Visa check"],
  [/^\/tools\/job-scam-checker/, "Job scam check"], [/^\/tools\/ielts-verify/, "IELTS result check"],
  [/^\/tools\/write-from-scratch/, "Write a CV / cover letter"], [/^\/scout-jobs\/post/, "Post a job"], [/^\/services\/?$/, "Career services"],
];
export function intentLabel(path: string): string {
  const m = path.match(/^\/(?:services\/order|service-order)\/([^/?#]+)/);
  if (m) return SERVICE_LABELS[m[1]] ?? m[1].replace(/_/g, " ");
  for (const [re, label] of PAGE_LABELS) if (re.test(path)) return label;
  const t = (document.title || "").split(/\s[|—–-]\s/)[0].trim();
  return t.slice(0, 80) || "the service you were looking at";
}

const recorded = new Set<string>();
let lastSaved: boolean | null = null;
/**
 * Remembers (for a signed-in user) the paid page they were on, so the website can offer
 * "Continue" next time they sign in there. Returns true when saved.
 */
export async function recordPurchaseIntent(path = window.location.pathname + window.location.search): Promise<boolean> {
  if (!isPlayMode()) return false;
  if (recorded.has(path)) return lastSaved ?? false;
  recorded.add(path);
  try {
    const r = await fetch("/api/purchase-intent", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, label: intentLabel(path) }),
    });
    lastSaved = r.ok;
  } catch { lastSaved = false; }
  try { window.dispatchEvent(new CustomEvent("wah:intent-saved", { detail: { saved: lastSaved } })); } catch { /* ignore */ }
  return lastSaved;
}

function installFetchGuard() {
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.origin);
      if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
        const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
        if (method === "POST" && PURCHASE_API.some((r) => r.test(url.pathname))) {
          void recordPurchaseIntent();
          return Promise.resolve(new Response(JSON.stringify({ code: "PLAY_APP_NO_PURCHASES", message: PLAY_NOTICE }), { status: 403, headers: { "Content-Type": "application/json" } }));
        }
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        headers.set("X-App-Channel", "play");
        return orig(input instanceof Request ? new Request(input, { headers }) : input, { ...init, headers });
      }
    } catch { /* fall through */ }
    return orig(input as any, init);
  };
}

const CTA_TEXT = /(M-?Pesa|PayPal|\bpay(bill)?\b|\bpay now\b|\bbuy\b|\bupgrade\b|\bunlock\b|\bsubscribe\b|\bget pro\b|\bgo pro\b|\bcheckout\b|\bKES\s?[\d,]+)/i;
const DIALOG_TEXT = /(M-?Pesa|PayPal|\bKES\s?[\d,]+|STK|Paybill)/i;
const HIDE_SELECTORS = [
  'a[href^="/pricing"]', 'a[href^="/payment"]', 'a[href="/pay"]', 'a[href^="/services/order"]', 'a[href^="/service-order"]',
  'a[href^="/scout-jobs/post"]', 'a[href="/services"]', 'a[href*="#pricing"]', '[data-testid="link-pricing"]', '#pricing',
  '[data-testid="upgrade-prompt"]', '[data-testid="upgrade-prompt-compact"]', '[data-testid="upgrade-btn"]', '[data-testid="button-upgrade-pro"]',
  '[data-testid="pricing-section"]', '[data-testid="plan-cards"]', '[data-testid="payment-methods-banner"]', '[data-testid="price-display"]',
  '[data-testid="tcc-paywall-upgrade"]', '[data-testid="passport-paywall-upgrade"]', '[data-testid="unlock-anchor"]', '[data-testid="upgrade-proof"]',
  '[data-testid="unlock-proof"]', '[data-testid="button-pay-mpesa"]', '[data-testid="button-pay-paypal"]', '[data-testid="input-mpesa-phone"]',
  '[data-testid="paybill-option-toggle"]', '[data-testid="text-paypal-charge"]',
].join(",");

/** Full-screen notice opened from a "How to get this" button (inside the Play app only). */
function openNoticeOverlay() {
  if (document.querySelector("[data-play-overlay]")) return;
  const wrap = document.createElement("div");
  wrap.setAttribute("data-play-overlay", "1");
  wrap.setAttribute("data-play-notice", "1");
  wrap.setAttribute("data-testid", "play-notice-overlay");
  wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px";
  const card = document.createElement("div");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.style.cssText = "background:#fff;border-radius:16px;max-width:380px;width:100%;padding:24px;text-align:center;font-size:14px;line-height:1.5;color:#0f172a";
  card.innerHTML = noticeHtml();
  const ok = document.createElement("button");
  ok.textContent = "OK";
  ok.style.cssText = "margin-top:16px;padding:10px 28px;border-radius:10px;background:#0f172a;color:#fff;font-weight:600";
  const close = () => wrap.remove();
  ok.onclick = close;
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  card.appendChild(ok);
  wrap.appendChild(card);
  document.body.appendChild(wrap);
  void recordPurchaseIntent().then((saved) => {
    const el = card.querySelector("[data-play-saved]") as HTMLElement | null;
    if (el && saved) el.style.display = "block";
  });
}

/** Put a "How to get this" button where a buy button was hidden, so the page never dead-ends. */
function addAltButton(btn: HTMLElement) {
  if (btn.tagName !== "BUTTON" || btn.closest("[role=dialog],[data-play-notice],nav,header")) return;
  const next = btn.nextElementSibling as HTMLElement | null;
  if (next && next.dataset.playAlt) return;
  const alt = document.createElement("button");
  alt.type = "button";
  alt.setAttribute("data-play-alt", "1");
  alt.setAttribute("data-testid", "play-how-to-get");
  alt.className = btn.className;
  alt.style.removeProperty("display");
  alt.textContent = "How to get this";
  alt.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openNoticeOverlay(); };
  btn.insertAdjacentElement("afterend", alt);
}

function sweep(root: ParentNode) {
  root.querySelectorAll<HTMLElement>(HIDE_SELECTORS).forEach((el) => { el.style.setProperty("display", "none", "important"); el.setAttribute("data-play-hidden", "1"); });
  root.querySelectorAll<HTMLElement>("button, a[role=button], [role=button]").forEach((el) => {
    if (el.dataset.playHidden || el.dataset.playAlt || el.closest("[data-play-notice]")) return;
    const t = (el.textContent || "") + " " + (el.getAttribute("aria-label") || "");
    if (CTA_TEXT.test(t)) { el.style.setProperty("display", "none", "important"); el.setAttribute("data-play-hidden", "1"); }
  });
  root.querySelectorAll<HTMLElement>('button[data-play-hidden="1"]').forEach(addAltButton);
  // Live-activity chips/toasts announcing purchases ("Upgraded from Kenya", "just upgraded to Pro").
  root.querySelectorAll<HTMLElement>('[data-testid^="activity-chip-"],[data-testid^="activity-feed"]').forEach((el) => {
    if (!el.dataset.playHidden && /upgrad|purchas|\bpaid\b|\bbought\b|subscrib/i.test(el.textContent || "")) {
      el.style.setProperty("display", "none", "important"); el.setAttribute("data-play-hidden", "1");
    }
  });
  root.querySelectorAll<HTMLElement>('[role="dialog"]').forEach((dlg) => {
    if (dlg.querySelector("[data-play-notice]")) return;
    if (!DIALOG_TEXT.test(dlg.textContent || "")) return;
    Array.from(dlg.children).forEach((c) => (c as HTMLElement).style.setProperty("display", "none", "important"));
    const n = document.createElement("div");
    n.setAttribute("data-play-notice", "1");
    n.setAttribute("data-testid", "play-notice-dialog");
    n.style.cssText = "padding:24px;text-align:center;font-size:14px;line-height:1.5";
    n.innerHTML = noticeHtml();
    void recordPurchaseIntent().then((saved) => {
      const el = n.querySelector("[data-play-saved]") as HTMLElement | null;
      if (el && saved) el.style.display = "block";
    });
    const close = document.createElement("button");
    close.textContent = "OK";
    close.style.cssText = "margin-top:14px;padding:8px 20px;border-radius:8px;background:#0f172a;color:#fff";
    close.onclick = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    n.appendChild(close);
    dlg.appendChild(n);
  });
}

// Prices ("KES 300", "— KES 50 per check", "KES 1,000/mo"), but not loss figures like "KES 30k lost".
const PRICE = /\s*[—–-]?\s*\bKES\s?\d[\d,]*(?![\d,]*\s?k\b)(\s*(per check|per scan|\/\s?check|\/\s?mo(nth)?|per month|a month|\/\s?year|per year))?/gi;
// Lines that name a way to pay or a fee — hidden as a whole.
const PAY_LINE = /(M-?Pesa|PayPal|Pay ?bill|STK push|consultation fee|\bper month\b|\/mo\b|upgraded to Pro|upgraded from|upgrade to Pro|sign up & upgrade|payment page|just (bought|paid|purchased|subscribed))/i;

function scrubText(root: Node) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hide: HTMLElement[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = (node as Text).parentElement;
    if (!parent || parent.closest("script,style,textarea,input,[data-play-notice],[contenteditable]")) continue;
    const v = node.nodeValue || "";
    if (PAY_LINE.test(v)) { hide.push(parent); continue; }
    if (/KES\s?\d/i.test(v)) {
      const next = v.replace(PRICE, "");
      if (next !== v) node.nodeValue = next;
    }
  }
  hide.forEach((el) => { el.style.setProperty("display", "none", "important"); el.setAttribute("data-play-hidden", "1"); });
  // React renders `KES {price}` as two text nodes ("KES ", "50"): join an element's own
  // text pieces and scrub the whole when every child is text.
  (root as Element).querySelectorAll?.("span,strong,b,em,p,div,small,li,td,label,h1,h2,h3,h4,button,a").forEach((el) => {
    if (el.closest("[data-play-notice],textarea,input,[contenteditable]")) return;
    const kids = Array.from(el.childNodes);
    // Only text pieces plus decorative icons (svg/img/i) — never nested content.
    if (!kids.every((c) => c.nodeType === Node.TEXT_NODE || (c.nodeType === Node.ELEMENT_NODE && /^(svg|img|i)$/i.test((c as Element).tagName)))) return;
    const texts = kids.filter((c) => c.nodeType === Node.TEXT_NODE) as Text[];
    if (texts.length < 2) return;
    const v = texts.map((t) => t.nodeValue || "").join("");
    if (PAY_LINE.test(v)) { (el as HTMLElement).style.setProperty("display", "none", "important"); el.setAttribute("data-play-hidden", "1"); return; }
    if (!/KES\s?\d/i.test(v)) return;
    const next = v.replace(PRICE, "");
    if (next === v) return;
    texts[0].nodeValue = next;
    texts.slice(1).forEach((t) => { t.nodeValue = ""; });
  });
}

/**
 * The website name is plain bold text — deliberately NOT a link (Google Play forbids in-app
 * links that lead to another payment method in Kenya).
 */
export const SITE_NAME = "workabroadhub.tech";
function noticeHtml(): string {
  return `<p style="font-weight:700;font-size:16px;margin-bottom:10px">Buy this on our website</p>`
    + `<p style="margin-bottom:6px">Purchases aren't available in the app. Open your browser and go to:</p>`
    + `<p data-testid="play-site-name" style="font-size:24px;font-weight:800;color:#047857;letter-spacing:0.3px;margin:8px 0 10px;user-select:all">${SITE_NAME}</p>`
    + `<p style="color:#475569">Sign in there with the same account.</p>`
    + `<p data-play-saved style="display:none;margin-top:8px;font-weight:600;color:#0f172a">We've saved what you picked — you'll see it waiting there.</p>`;
}

function installDomGuard() {
  const run = () => { sweep(document); if (document.body) scrubText(document.body); };
  let queued = false;
  const obs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    // setTimeout, not requestAnimationFrame: rAF pauses in background tabs and a stuck
    // `queued` flag would stop every later sweep.
    setTimeout(() => { queued = false; try { run(); } catch { /* keep observing */ } }, 60);
  });
  const start = () => {
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    try { run(); } catch { /* keep observing */ }
    // Safety net for content that changes without DOM mutations we catch (e.g. rotating text).
    setInterval(() => { try { run(); } catch { /* ignore */ } }, 1500);
  };
  if (document.body) start(); else window.addEventListener("DOMContentLoaded", start);
}

export function initPlayMode() {
  if (!isPlayMode()) return;
  try { document.documentElement.classList.add("play-mode"); } catch { /* ignore */ }
  installFetchGuard();
  installDomGuard();
}
