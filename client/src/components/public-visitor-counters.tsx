/**
 * Public visitor counters — Live now · Visitors today · Registered members.
 * 2026-12-06. Figures come only from the server (useVisitorMetrics → shared
 * presence store + visitor_daily + users table). While the realtime link is
 * down the last known values stay visible with a status note; if nothing has
 * ever loaded, a dash is shown — never an invented number.
 */
import { useVisitorMetrics, type VisitorStatus } from "@/hooks/use-live-visitor-count";

const fmt = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-KE"));

const STATUS: Record<VisitorStatus, { dot: string; label: string; pulse: boolean }> = {
  live:       { dot: "hsl(var(--primary))", label: "Live",             pulse: true },
  polling:    { dot: "hsl(var(--primary))", label: "Live (updating every 20 s)", pulse: false },
  connecting: { dot: "#B0A894", label: "Connecting…",      pulse: false },
  offline:    { dot: "#C2410C", label: "Reconnecting — showing last known figures", pulse: false },
};

export function PublicVisitorCounters({ compact = false }: { compact?: boolean }) {
  const m = useVisitorMetrics();
  const st = STATUS[m.status];
  const items: Array<{ key: string; label: string; value: number | null; testId: string }> = [
    { key: "live", label: m.live === 1 ? "person browsing now" : "people browsing now", value: m.live, testId: "visitor-count" },
    { key: "today", label: "visitors today", value: m.today, testId: "visitors-today" },
    { key: "reg", label: "registered members", value: m.registered, testId: "registered-members" },
  ];

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5" data-testid="public-visitor-counters" data-status={m.status}>
      <span className="flex items-center gap-1.5 font-semibold text-xs uppercase tracking-widest" style={{ color: "hsl(var(--primary))" }} title={st.label} aria-label={`Status: ${st.label}`}>
        <span className={`inline-block h-2 w-2 rounded-full ${st.pulse ? "animate-pulse" : ""}`} style={{ background: st.dot }} />
        LIVE
      </span>
      {items.map((it, i) => (
        <span key={it.key} className={`flex items-baseline gap-1 ${compact ? "text-xs" : "text-sm"}`} style={{ color: "hsl(var(--foreground))" }}>
          {i > 0 && <span aria-hidden className="mr-1.5" style={{ color: "#C9C2B6" }}>·</span>}
          <strong style={{ color: "hsl(var(--foreground))" }} data-testid={it.testId}>{fmt(it.value)}</strong>
          <span>{it.label}</span>
        </span>
      ))}
      {m.status === "offline" && (
        <span className="text-[11px]" style={{ color: "#9A3412" }} data-testid="visitor-counters-offline">{st.label}</span>
      )}
    </div>
  );
}
