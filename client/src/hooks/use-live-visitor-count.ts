/**
 * useLiveVisitorCount — one number, one source of truth, every surface.
 *
 * Opens the public /ws/presence-count WebSocket and yields the live count of
 * distinct browsers currently on the site (anonymous + authenticated). Used
 * by the landing page banner AND the home dashboard "online now" widget so
 * both screens always show the EXACT same number.
 *
 * Deduplication: each browser is identified by a UUID stored in
 * localStorage("visitorId") so multiple tabs from the same user count as
 * 1 visitor. Cleared by the browser only when the user clears site data.
 *
 * Disconnection is immediate — when the user closes the tab, the WebSocket
 * close event fires server-side and the count decrements within 200 ms (the
 * server's coalesce window). No 30-second polling lag, no "ghost online"
 * leftovers.
 */
import { useEffect, useState } from "react";

const VISITOR_ID_KEY = "wah_visitor_id";

function getOrCreateVisitorId(): string {
  try {
    let v = localStorage.getItem(VISITOR_ID_KEY);
    if (v && v.length >= 8) return v;
    // Generate a stable per-browser UUID
    v = (crypto.randomUUID?.() ?? (Math.random().toString(36).slice(2) + Date.now().toString(36)));
    localStorage.setItem(VISITOR_ID_KEY, v);
    return v;
  } catch {
    // Private mode / storage disabled — fall back to per-session UUID
    return `transient-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  }
}

export function useLiveVisitorCount(): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    const visitorId = getOrCreateVisitorId();
    const proto = window.location.protocol === "https:" ? "wss" : "ws";

    let ws: WebSocket | null = null;
    let wsOpen = false;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;
    let closedIntentionally = false;
    // Exponential backoff (capped at 2 min) so a broken network never spams
    // errors, but the FIRST retry is fast: most failures are one-off proxy
    // hiccups (~1 in 40 upgrades) and succeed on the next try.
    let attempts = 0;

    // 2026-12-06: HTTP fallback. While the WebSocket isn't open, poll
    // /api/public/presence every 25 s — this both shows the number AND counts
    // this visitor (same visitorId, so never double-counted). Browsers that
    // block WebSockets (some in-app browsers) used to see no number at all.
    async function poll() {
      try {
        const res = await fetch(`/api/public/presence?vid=${encodeURIComponent(visitorId)}`, { cache: "no-store" });
        if (res.ok) {
          const j = await res.json();
          if (typeof j?.total === "number") setCount(j.total);
        }
      } catch { /* offline — try again next tick */ }
    }
    function startPolling() {
      if (pollTimer != null || closedIntentionally) return;
      void poll();
      pollTimer = window.setInterval(poll, 25_000);
    }
    function stopPolling() {
      if (pollTimer != null) { window.clearInterval(pollTimer); pollTimer = null; }
    }

    function connect() {
      if (closedIntentionally) return;
      attempts++;
      try {
        ws = new WebSocket(`${proto}://${window.location.host}/ws/presence-count`);
      } catch {
        startPolling();
        scheduleReconnect();
        return;
      }
      // If the socket hasn't opened within 4 s, show the number via HTTP meanwhile.
      const openGuard = window.setTimeout(() => { if (!wsOpen) startPolling(); }, 4000);

      ws.onopen = () => {
        window.clearTimeout(openGuard);
        wsOpen = true;
        attempts = 0;
        stopPolling();
        try { ws?.send(JSON.stringify({ type: "identify", visitorId })); } catch { /* ignore */ }
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg?.type === "presence_count" && typeof msg.total === "number") {
            setCount(msg.total);
          }
        } catch { /* malformed */ }
      };
      ws.onclose = () => {
        window.clearTimeout(openGuard);
        wsOpen = false;
        if (closedIntentionally) return;
        startPolling();
        scheduleReconnect();
      };
      ws.onerror = () => { /* close handler will reconnect */ };
    }

    function scheduleReconnect() {
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      // 1.5 s, 3 s, 6 s, 12 s … capped at 2 min.
      const delay = Math.min(120_000, 1500 * Math.pow(2, Math.max(0, attempts - 1)));
      reconnectTimer = window.setTimeout(connect, delay);
    }

    // Phones drop sockets when the tab is backgrounded — reconnect as soon as
    // the visitor comes back instead of waiting out the backoff.
    const onVisible = () => {
      if (document.visibilityState !== "visible" || wsOpen || closedIntentionally) return;
      if (reconnectTimer) { window.clearTimeout(reconnectTimer); reconnectTimer = null; }
      attempts = 0;
      connect();
    };
    document.addEventListener("visibilitychange", onVisible);

    connect();
    return () => {
      closedIntentionally = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      stopPolling();
      try { ws?.close(); } catch { /* ignore */ }
    };
  }, []);

  return count;
}
