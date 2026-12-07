/**
 * Compact live activity strip (dashboard) — Live now · Today · Registered.
 *
 * 2026-12-06: reads the same server-computed metrics as the homepage
 * (useVisitorMetrics → /ws/presence-count → shared presence store,
 * visitor_daily, users table), so every screen shows identical figures.
 */
import { Users, Wifi, CalendarDays } from "lucide-react";
import { useVisitorMetrics } from "@/hooks/use-live-visitor-count";

const fmt = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-KE"));

export function LiveActivityStrip() {
  const m = useVisitorMetrics();
  const connected = m.status === "live" || m.status === "polling";

  return (
    <div
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-full border border-border bg-card/60 backdrop-blur-sm px-3 py-1.5 text-[11px] sm:text-xs"
      data-testid="live-activity-strip"
      data-status={m.status}
    >
      <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300" title={connected ? "Live" : "Reconnecting — last known figures"}>
        <span className="relative inline-flex h-2 w-2 shrink-0">
          {connected && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${connected ? "bg-emerald-500" : "bg-orange-500"}`}></span>
        </span>
        <Wifi className="h-3 w-3" />
        <span className="font-semibold" data-testid="strip-live">{fmt(m.live)}</span>
        <span className="text-muted-foreground">online now</span>
      </div>

      <div className="flex items-center gap-1.5 text-foreground/80 dark:text-slate-300">
        <CalendarDays className="h-3 w-3" />
        <span className="font-semibold" data-testid="strip-today">{fmt(m.today)}</span>
        <span className="text-muted-foreground">visitors today</span>
      </div>

      <div className="flex items-center gap-1.5 text-primary dark:text-blue-300">
        <Users className="h-3 w-3" />
        <span className="font-semibold" data-testid="strip-registered">{fmt(m.registered)}</span>
        <span className="text-muted-foreground">members registered</span>
      </div>
    </div>
  );
}
