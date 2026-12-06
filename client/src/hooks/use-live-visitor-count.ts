/**
 * useLiveVisitorCount — the ONE "people browsing now" number, on every page.
 *
 * 2026-12-06 rewrite. The authoritative count lives in shared server storage
 * (Redis, Postgres fallback — server/lib/live-visitors.ts), so every page,
 * tab and server instance shows the same number and it survives deploys.
 *
 * This module keeps ONE connection per browser tab no matter how many
 * components show the number (banner, strip, dashboard widget), and:
 *   • identifies the browser with a stable visitorId (localStorage UUID) so
 *     several tabs count as one visitor;
 *   • sends a heartbeat every 15 s (server TTL is 45 s → a closed tab or
 *     locked phone drops off within ~45 s);
 *   • reconnects with exponential backoff (1.5 s → 2 min) and immediately
 *     when the tab becomes visible again;
 *   • falls back to HTTP polling of /api/public/presence (which is also a
 *     heartbeat) whenever the WebSocket isn't open.
 */
import { useEffect, useState } from "react";

const VISITOR_ID_KEY = "wah_visitor_id";
const HEARTBEAT_MS = 15_000;

function getOrCreateVisitorId(): string {
  try {
    let v = localStorage.getItem(VISITOR_ID_KEY);
    if (v && /^[A-Za-z0-9_-]{8,100}$/.test(v)) return v;
    v = (crypto.randomUUID?.() ?? (Math.random().toString(36).slice(2) + Date.now().toString(36)));
    localStorage.setItem(VISITOR_ID_KEY, v);
    return v;
  } catch {
    // Private mode / storage disabled — per-tab id (still valid server-side).
    try {
      let s = sessionStorage.getItem(VISITOR_ID_KEY);
      if (!s) { s = `transient-${Math.random().toString(36).slice(2)}-${Date.now()}`; sessionStorage.setItem(VISITOR_ID_KEY, s); }
      return s;
    } catch {
      return `transient-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    }
  }
}

// ── Shared, tab-wide connection ─────────────────────────────────────────────
let current: number | null = null;
const listeners = new Set<(n: number | null) => void>();
let started = false;

function publish(n: number) {
  if (n === current) return;
  current = n;
  listeners.forEach((fn) => fn(n));
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;

  const visitorId = getOrCreateVisitorId();
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  let ws: WebSocket | null = null;
  let wsOpen = false;
  let attempts = 0;
  let reconnectTimer: number | null = null;
  let heartbeatTimer: number | null = null;
  let pollTimer: number | null = null;

  async function poll() {
    try {
      const res = await fetch(`/api/public/presence?vid=${encodeURIComponent(visitorId)}`, { cache: "no-store" });
      if (res.ok) {
        const j = await res.json();
        if (typeof j?.total === "number") publish(j.total);
      }
    } catch { /* offline — next tick */ }
  }
  function startPolling() {
    if (pollTimer != null) return;
    void poll();
    pollTimer = window.setInterval(poll, HEARTBEAT_MS);
  }
  function stopPolling() {
    if (pollTimer != null) { window.clearInterval(pollTimer); pollTimer = null; }
  }

  function connect() {
    if (reconnectTimer) { window.clearTimeout(reconnectTimer); reconnectTimer = null; }
    attempts++;
    try {
      ws = new WebSocket(`${proto}://${window.location.host}/ws/presence-count`);
    } catch {
      startPolling();
      scheduleReconnect();
      return;
    }
    const openGuard = window.setTimeout(() => { if (!wsOpen) startPolling(); }, 4000);

    ws.onopen = () => {
      window.clearTimeout(openGuard);
      wsOpen = true;
      attempts = 0;
      stopPolling();
      try { ws?.send(JSON.stringify({ type: "identify", visitorId })); } catch { /* ignore */ }
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      heartbeatTimer = window.setInterval(() => {
        try { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "hb" })); } catch { /* ignore */ }
      }, HEARTBEAT_MS);
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg?.type === "presence_count" && typeof msg.total === "number") publish(msg.total);
      } catch { /* malformed */ }
    };
    ws.onclose = () => {
      window.clearTimeout(openGuard);
      wsOpen = false;
      if (heartbeatTimer) { window.clearInterval(heartbeatTimer); heartbeatTimer = null; }
      startPolling();
      scheduleReconnect();
    };
    ws.onerror = () => { /* onclose handles it */ };
  }

  function scheduleReconnect() {
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    const delay = Math.min(120_000, 1500 * Math.pow(2, Math.max(0, attempts - 1)));
    reconnectTimer = window.setTimeout(connect, delay);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || wsOpen) return;
    attempts = 0;
    connect();
  });

  connect();
}

/** The global live visitor count (null until the first value arrives). */
export function useLiveVisitorCount(): number | null {
  const [count, setCount] = useState<number | null>(current);
  useEffect(() => {
    start();
    listeners.add(setCount);
    setCount(current);
    return () => { listeners.delete(setCount); };
  }, []);
  return count;
}
