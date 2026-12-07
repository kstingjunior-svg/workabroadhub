// ─────────────────────────────────────────────────────────────────────────────
// useNanjilaStruggleNudge — Nanjila offers help when a visitor seems stuck.
//
// 2026-12-07 (Tony): "if somebody has spent maybe 10 minutes trying to
// struggle, she has to come up herself and ask if there is anything she could
// help with". The old version fired after 10 minutes of NO activity — so a
// visitor busily clicking around and struggling never triggered it, and it
// only ran for signed-in members.
//
// Now (Tony's choices: on-device only, ~3 minutes, once per visit):
//   • Runs for every visitor (mounted by the chat widget).
//   • Everything stays in the visitor's own browser (sessionStorage) —
//     nothing new is sent to or stored on our servers.
//   • After ~3 minutes of ACTIVE time in the visit, Nanjila opens ONCE with a
//     line that fits what they're doing, if any struggle sign shows:
//       – left a payment / checkout page without paying
//       – typed into a form and left it unfinished
//       – going back and forth between Pricing / Services / Tools
//       – opening the same page again and again (3+ times)
//       – 3+ active minutes on one page (not guides / articles)
//   • Never on admin, payment, checkout, sign-up or login pages; never while
//     her chat is open; never if they already chatted with her this visit.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect } from "react";
import { useLocation } from "wouter";

export const STRUGGLE_MIN_ACTIVE_MS = 3 * 60 * 1000;
const TICK_MS = 5000;
const ACTIVE_WINDOW_MS = 20_000;
const STATE_KEY = "wah:nj-visit";
const NUDGED_KEY = "wah:nanjila-nudged-session";
export const CHATTED_KEY = "wah:nj-chatted";

const SKIP_RE = /^\/(admin|payment|pay|checkout|services\/order|login|signup|sign-up|register|auth)/;
const PAY_RE = /^\/(payment|pay|checkout|services\/order)/;
const DECISION_RE = /^\/(pricing|services|tools)(\/|$)/;
const READING_RE = /^\/(guides|blog|articles|news)(\/|$)/;
const ACTIVITY_EVENTS = ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "wheel"] as const;

export interface VisitState {
  activeMs: number;
  pageActiveMs: number;
  page: string;
  counts: Record<string, number>;
  lastDecision: string | null;
  decisionSwitches: number;
  payAbandoned: boolean;
  formAbandoned: boolean;
  formPath: string | null;
}

function freshState(path: string): VisitState {
  return { activeMs: 0, pageActiveMs: 0, page: path, counts: {}, lastDecision: null, decisionSwitches: 0, payAbandoned: false, formAbandoned: false, formPath: null };
}
function load(path: string): VisitState {
  try {
    const raw = sessionStorage.getItem(STATE_KEY);
    if (raw) return { ...freshState(path), ...JSON.parse(raw) };
  } catch { /* private mode */ }
  return freshState(path);
}
function save(s: VisitState) {
  try { sessionStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

/** Record a page change. Pure — exported for tests. */
export function onNavigate(s: VisitState, to: string): VisitState {
  const from = s.page;
  const next: VisitState = { ...s, counts: { ...s.counts } };
  if (from && from !== to) {
    if (PAY_RE.test(from) && !PAY_RE.test(to)) next.payAbandoned = true;
    if (s.formPath && s.formPath === from) { next.formAbandoned = true; next.formPath = null; }
    next.pageActiveMs = 0;
  }
  next.page = to;
  next.counts[to] = (next.counts[to] ?? 0) + 1;
  const m = DECISION_RE.exec(to);
  if (m) {
    const section = m[1];
    if (next.lastDecision && next.lastDecision !== section) next.decisionSwitches += 1;
    next.lastDecision = section;
  }
  return next;
}

export type StruggleSignal = "pay" | "form" | "compare" | "repeat" | "dwell";

/** Which struggle sign (if any) should make Nanjila step in now. Pure. */
export function struggleSignal(s: VisitState): StruggleSignal | null {
  if (s.activeMs < STRUGGLE_MIN_ACTIVE_MS) return null;
  if (SKIP_RE.test(s.page)) return null;
  if (s.payAbandoned) return "pay";
  if (s.formAbandoned) return "form";
  if (s.decisionSwitches >= 3) return "compare";
  if (Object.values(s.counts).some((n) => n >= 3)) return "repeat";
  if (s.pageActiveMs >= STRUGGLE_MIN_ACTIVE_MS && !READING_RE.test(s.page) && s.page !== "/") return "dwell";
  return null;
}

function niceName(slug: string): string {
  return slug.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Short, friendly opener for the situation. No prices (they change). Pure. */
export function openerFor(signal: StruggleSignal, path: string): string {
  if (signal === "pay") return "Hi, it's Nanjila. Looks like the payment didn't go through, or you changed your mind. Anything I can clear up first? M-Pesa and PayPal both work.";
  if (signal === "form") return "Hi, it's Nanjila. Got stuck on that form? Tell me what's unclear and I'll help you finish it.";
  if (signal === "compare") return "Hi, it's Nanjila. Comparing options? Tell me your goal in one line and I'll point you to the one that fits.";
  if (path.startsWith("/country/")) return `Hi, it's Nanjila. Looking at ${niceName(path.split("/")[2] || "this country")}? Want the quick version: the visa route and where to apply?`;
  if (path.startsWith("/tools/")) return "Hi, it's Nanjila. Need a hand with this tool? Tell me what you're trying to check.";
  if (/^\/(nea-agencies|verify|report-scam)/.test(path)) return "Hi, it's Nanjila. Checking an agency? Send me the name or licence number and I'll check it now.";
  if (/^\/(jobs|kazi-karibu|kenya-jobs|scout-jobs|visa-sponsorship)/.test(path)) return "Hi, it's Nanjila. Not finding the right job? Tell me your trade and where you want to work.";
  if (/^\/(pricing|services)/.test(path)) return "Hi, it's Nanjila. Not sure which option you need? Tell me your goal and I'll suggest the right one.";
  return "Hi, it's Nanjila. Anything I can help you find? One line is enough.";
}

export function useNanjilaIdleNudge(): void {
  const [location] = useLocation();

  // Page changes.
  useEffect(() => {
    save(onNavigate(load(location), location));
  }, [location]);

  // Activity, forms, and the once-per-visit check.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let lastActive = Date.now();
    const markActive = () => { lastActive = Date.now(); };
    const inWidget = (t: EventTarget | null) =>
      t instanceof Element && Boolean(t.closest('[data-testid="nanjila-chat-widget"]'));
    const onInput = (e: Event) => {
      if (inWidget(e.target)) return;
      const s = load(window.location.pathname);
      if (s.formPath !== window.location.pathname) { s.formPath = window.location.pathname; save(s); }
    };
    const onSubmit = () => { const s = load(window.location.pathname); s.formPath = null; save(s); };

    for (const evt of ACTIVITY_EVENTS) window.addEventListener(evt, markActive, { passive: true });
    document.addEventListener("input", onInput, true);
    document.addEventListener("submit", onSubmit, true);

    const timer = setInterval(() => {
      try { if (sessionStorage.getItem(NUDGED_KEY) === "1") return; } catch { return; }
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastActive > ACTIVE_WINDOW_MS) return;
      const s = load(window.location.pathname);
      s.activeMs += TICK_MS;
      s.pageActiveMs += TICK_MS;
      save(s);

      const signal = struggleSignal(s);
      if (!signal) return;
      try { if (sessionStorage.getItem(CHATTED_KEY) === "1") return; } catch { /* ignore */ }
      if (document.querySelector('[data-testid="nanjila-chat-window"]')) return;

      try { sessionStorage.setItem(NUDGED_KEY, "1"); } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent("nanjila:open", {
        detail: { reason: `struggle-${signal}`, opener: openerFor(signal, s.page), path: s.page },
      }));
    }, TICK_MS);

    return () => {
      clearInterval(timer);
      for (const evt of ACTIVITY_EVENTS) window.removeEventListener(evt, markActive);
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);
}
