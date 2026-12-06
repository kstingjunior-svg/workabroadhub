/**
 * Visitor metrics — live visitors, today's unique visitors, registered members.
 *
 * 2026-12-06. The figures are computed on the SERVER from shared storage
 * (server/lib/live-visitors.ts + visitor-analytics.ts); this module only
 * reports presence and displays what the server sends. No client-side counting.
 *
 * One connection per browser tab, shared by every component that shows a number:
 *   • identity: a server-SIGNED visitor id (GET /api/public/visitor-id) kept in
 *     localStorage → tabs, refreshes, navigation and return visits are one visitor;
 *   • heartbeat every 20 s (server drops a visitor 60 s after the last one) and
 *     an immediate one on every route change (so the section breakdown is current);
 *   • WebSocket /ws/presence-count with exponential-backoff reconnect (1.5 s → 2 min)
 *     and instant reconnect when the tab becomes visible again;
 *   • HTTP fallback (/api/public/presence, also a heartbeat) while the socket is down;
 *   • if everything fails, the last known values stay on screen and `status`
 *     says so — numbers are never invented.
 */
import { useEffect, useState } from "react";

const VISITOR_ID_KEY = "wah_visitor_id";
const HEARTBEAT_MS = 20_000;
const SIGNED_RE = /^v1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{22}$/;

export type VisitorStatus = "connecting" | "live" | "polling" | "offline";
export interface VisitorMetrics {
  live: number | null;
  today: number | null;
  registered: number | null;
  status: VisitorStatus;
  asOf: string | null;
}

let state: VisitorMetrics = { live: null, today: null, registered: null, status: "connecting", asOf: null };
const listeners = new Set<(m: VisitorMetrics) => void>();
function setState(patch: Partial<VisitorMetrics>) {
  const next = { ...state, ...patch };
  if (next.live === state.live && next.today === state.today && next.registered === state.registered && next.status === state.status && next.asOf === state.asOf) return;
  state = next;
  listeners.forEach((fn) => fn(state));
}
function applyServer(m: any) {
  const live = typeof m?.live === "number" ? m.live : typeof m?.total === "number" ? m.total : undefined;
  setState({
    ...(live !== undefined ? { live } : {}),
    ...(typeof m?.today === "number" ? { today: m.today } : {}),
    ...(typeof m?.registered === "number" ? { registered: m.registered } : {}),
    asOf: typeof m?.asOf === "string" ? m.asOf : new Date().toISOString(),
  });
}

async function getVisitorId(): Promise<string> {
  let stored: string | null = null;
  try { stored = localStorage.getItem(VISITOR_ID_KEY); } catch { /* storage blocked */ }
  if (stored && SIGNED_RE.test(stored)) return stored;
  try {
    const res = await fetch("/api/public/visitor-id", { cache: "no-store" });
    if (res.ok) {
      const j = await res.json();
      if (typeof j?.visitorId === "string" && SIGNED_RE.test(j.visitorId)) {
        try { localStorage.setItem(VISITOR_ID_KEY, j.visitorId); } catch { /* per-tab only */ }
        return j.visitorId;
      }
    }
  } catch { /* fall through */ }
  // Couldn't get a signed id (offline). A legacy UUID is accepted by the
  // server for a grace period; otherwise this tab simply isn't counted.
  if (stored) return stored;
  const legacy = crypto.randomUUID?.() ?? "";
  try { if (legacy) localStorage.setItem(VISITOR_ID_KEY, legacy); } catch { /* ignore */ }
  return legacy;
}

let started = false;
function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  void run();
}

async function run() {
  const visitorId = await getVisitorId();
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  const currentPath = () => window.location.pathname;
  let ws: WebSocket | null = null;
  let wsOpen = false;
  let attempts = 0;
  let reconnectTimer: number | null = null;
  let heartbeatTimer: number | null = null;
  let pollTimer: number | null = null;

  async function poll() {
    try {
      const res = await fetch(`/api/public/presence?vid=${encodeURIComponent(visitorId)}&path=${encodeURIComponent(currentPath())}`, { cache: "no-store", credentials: "include" });
      if (res.ok) { applyServer(await res.json()); if (!wsOpen) setState({ status: "polling" }); }
      else if (!wsOpen) setState({ status: "offline" });
    } catch { if (!wsOpen) setState({ status: "offline" }); }
  }
  function startPolling() {
    if (pollTimer != null) return;
    void poll();
    pollTimer = window.setInterval(poll, HEARTBEAT_MS);
  }
  function stopPolling() {
    if (pollTimer != null) { window.clearInterval(pollTimer); pollTimer = null; }
  }
  function send(msg: object) {
    try { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); } catch { /* ignore */ }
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
      setState({ status: "live" });
      send({ type: "identify", visitorId, path: currentPath() });
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      heartbeatTimer = window.setInterval(() => send({ type: "hb", path: currentPath() }), HEARTBEAT_MS);
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg?.type === "presence_count") applyServer(msg);
      } catch { /* malformed */ }
    };
    ws.onclose = () => {
      window.clearTimeout(openGuard);
      wsOpen = false;
      if (heartbeatTimer) { window.clearInterval(heartbeatTimer); heartbeatTimer = null; }
      setState({ status: navigator.onLine === false ? "offline" : "polling" });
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

  // Route changes (SPA navigation) → immediate heartbeat with the new path.
  const onNav = () => { if (wsOpen) send({ type: "hb", nav: true, path: currentPath() }); else void poll(); };
  for (const fn of ["pushState", "replaceState"] as const) {
    const orig = history[fn];
    history[fn] = function (this: History, ...args: any[]) {
      const r = (orig as any).apply(this, args);
      window.setTimeout(onNav, 0);
      return r;
    } as any;
  }
  window.addEventListener("popstate", onNav);

  // Back from background / network restored → reconnect immediately.
  const revive = () => {
    if (wsOpen) return;
    attempts = 0;
    connect();
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") revive(); });
  window.addEventListener("online", revive);
  window.addEventListener("offline", () => { if (!wsOpen) setState({ status: "offline" }); });

  connect();
}

/** All three public visitor metrics + connection status. */
export function useVisitorMetrics(): VisitorMetrics {
  const [m, setM] = useState<VisitorMetrics>(state);
  useEffect(() => {
    start();
    listeners.add(setM);
    setM(state);
    return () => { listeners.delete(setM); };
  }, []);
  return m;
}

/** The global live visitor count (null until the first value arrives). */
export function useLiveVisitorCount(): number | null {
  return useVisitorMetrics().live;
}
