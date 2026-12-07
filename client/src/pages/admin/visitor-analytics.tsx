/**
 * Admin — Visitor Analytics (2026-12-06).
 * Data: GET /api/admin/visitor-analytics?from&to&granularity  (admin only)
 *       + the same realtime channel the public counters use (useVisitorMetrics),
 *         so the headline numbers here are identical to the homepage.
 * Server: server/lib/live-visitors.ts (write side), server/lib/visitor-analytics.ts (read side).
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import AdminLayout from "@/components/admin-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { useVisitorMetrics } from "@/hooks/use-live-visitor-count";
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, ComposedChart,
} from "recharts";

const TZ = "Africa/Nairobi";
const nairobiToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const n = (v: number | null | undefined) => (v == null ? "—" : Number(v).toLocaleString("en-KE"));
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v}%`);
const SECTION_LABEL: Record<string, string> = { jobs: "Job listings", cv: "CV services", visa: "Visa tools", agencies: "Agency & scam checks", other: "Other sections" };

type Preset = "today" | "yesterday" | "7" | "30" | "90" | "custom";

function Big({ label, value, sub, badge, testId }: { label: string; value: string; sub?: React.ReactNode; badge?: React.ReactNode; testId: string }) {
  return (
    <div className="rounded-2xl border bg-card p-5 shadow-sm" data-testid={testId}>
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
        {badge}
      </div>
      <p className="mt-2 text-4xl font-bold tabular-nums">{value}</p>
      {sub && <div className="mt-2 text-xs text-muted-foreground space-y-0.5">{sub}</div>}
    </div>
  );
}

export default function AdminVisitorAnalytics() {
  const today = nairobiToday();
  const [preset, setPreset] = useState<Preset>("30");
  const [customFrom, setCustomFrom] = useState(addDays(today, -29));
  const [customTo, setCustomTo] = useState(today);
  const [gran, setGran] = useState<"day" | "week" | "month">("day");

  const { from, to } = useMemo(() => {
    switch (preset) {
      case "today": return { from: today, to: today };
      case "yesterday": return { from: addDays(today, -1), to: addDays(today, -1) };
      case "7": return { from: addDays(today, -6), to: today };
      case "90": return { from: addDays(today, -89), to: today };
      case "custom": return { from: customFrom, to: customTo };
      default: return { from: addDays(today, -29), to: today };
    }
  }, [preset, customFrom, customTo, today]);

  const url = `/api/admin/visitor-analytics?from=${from}&to=${to}&granularity=${gran}`;
  const { data, isLoading, isError, dataUpdatedAt } = useQuery<any>({ queryKey: [url], refetchInterval: 15_000 });
  const rt = useVisitorMetrics(); // same realtime figures as the public counters

  const liveNow = rt.live ?? data?.live?.total ?? null;
  const todayNow = rt.today ?? data?.today?.unique ?? null;
  const regNow = rt.registered ?? data?.registered?.total ?? null;
  const connected = rt.status === "live" || rt.status === "polling";
  const yUnique = data?.yesterday?.unique ?? null;
  const vsY = todayNow != null && yUnique != null ? todayNow - yUnique : null;

  const sections = data?.live?.sections ?? {};
  const sectionRows = Object.keys(SECTION_LABEL).map((k) => ({ name: SECTION_LABEL[k], live: Number(sections[k] ?? 0), today: Number(data?.sectionsToday?.[k] ?? 0) }));
  const trend = (data?.liveTrend ?? []).map((p: any) => ({ t: new Date(p.at).toLocaleTimeString("en-KE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }), live: p.live, signedIn: p.authenticated }));
  const hourly = (data?.hourlyToday ?? []).map((h: any) => ({ hour: `${String(h.hour).padStart(2, "0")}:00`, newVisitors: h.newVisitors, avgLive: h.avgLive }));
  const series = (data?.series ?? []).map((r: any) => ({ ...r, label: r.period }));

  return (
    <AdminLayout title="Visitor analytics">
      <div className="space-y-6" data-testid="admin-visitor-analytics">
        {/* ── Three headline metrics ── */}
        <div className="grid gap-4 md:grid-cols-3">
          <Big
            label="Live visitors" testId="metric-live" value={n(liveNow)}
            badge={<span className={`flex items-center gap-1.5 text-[11px] font-medium ${connected ? "text-emerald-600" : "text-orange-600"}`}>
              <span className={`h-2 w-2 rounded-full ${connected ? "bg-emerald-500 animate-pulse" : "bg-orange-500"}`} />
              {rt.status === "live" ? "Realtime" : rt.status === "polling" ? "Polling (20 s)" : rt.status === "connecting" ? "Connecting" : "Disconnected — last known"}
            </span>}
            sub={<>
              <p>{n(data?.live?.authenticated)} signed in · {n(data?.live?.anonymous)} anonymous</p>
              <p>Active = heartbeat in the last 60 s · store: {data?.live?.store ?? "—"}</p>
            </>}
          />
          <Big
            label="Today's visitors" testId="metric-today" value={n(todayNow)}
            sub={<>
              <p>Unique browsers since 00:00 EAT · {data?.today?.date ?? today}</p>
              <p>Yesterday: {n(yUnique)}{vsY != null && <span className={vsY >= 0 ? "text-emerald-600" : "text-red-600"}> ({vsY >= 0 ? "+" : ""}{vsY.toLocaleString("en-KE")})</span>}</p>
              <p>{n(data?.today?.authenticated)} signed in · {n(data?.today?.anonymous)} anonymous</p>
            </>}
          />
          <Big
            label="Total registered users" testId="metric-registered" value={n(regNow)}
            sub={<>
              <p>New today: <strong>{n(data?.registered?.newToday)}</strong> · yesterday: {n(data?.registered?.newYesterday)}</p>
              <p>Last 7 days: {n(data?.registered?.last7)} vs previous 7: {n(data?.registered?.prev7)}{data?.registered?.growth7Pct != null && ` (${data.registered.growth7Pct > 0 ? "+" : ""}${data.registered.growth7Pct}%)`}</p>
              <p>Excludes deleted, deactivated, staff and test accounts</p>
            </>}
          />
        </div>

        {/* ── Conversion ── */}
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border bg-card p-4" data-testid="conversion-today">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Conversion today <span className="normal-case">(calculated)</span></p>
            <p className="text-2xl font-bold mt-1">{pct(data?.today?.conversionRate)}</p>
            <p className="text-xs text-muted-foreground">{n(data?.today?.trackedRegistrations)} new registrations ÷ {n(data?.today?.unique)} unique visitors{data?.today && data.today.trackedRegistrations !== data.today.newRegistrations && <> · only sign-ups since tracking began ({n(data.today.newRegistrations)} all day)</>}</p>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Conversion yesterday <span className="normal-case">(calculated)</span></p>
            <p className="text-2xl font-bold mt-1">{pct(data?.yesterday?.conversionRate)}</p>
            <p className="text-xs text-muted-foreground">{n(data?.yesterday?.trackedRegistrations)} ÷ {n(data?.yesterday?.unique)}</p>
          </div>
          <div className="rounded-xl border bg-card p-4" data-testid="conversion-range">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Conversion, selected range <span className="normal-case">(calculated)</span></p>
            <p className="text-2xl font-bold mt-1">{pct(data?.totals?.conversionRate)}</p>
            <p className="text-xs text-muted-foreground">{n(data?.totals?.trackedRegistrations)} new registrations ÷ {n(data?.totals?.uniqueVisitors)} unique visitors ({from} → {to}){data?.totals && data.totals.trackedRegistrations !== data.totals.newRegistrations && <> · counts only sign-ups made while visitor tracking was running</>}</p>
          </div>
        </div>

        {isLoading && <Skeleton className="h-64 w-full" />}
        {isError && <p className="text-sm text-red-600">Could not load visitor analytics. Are you signed in as admin?</p>}

        {data && (
          <>
            {/* ── Breakdown ── */}
            <div className="rounded-xl border bg-card p-4">
              <h3 className="font-semibold mb-3">Where visitors are right now</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sectionRows} layout="vertical" margin={{ left: 40 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} />
                    <YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="live" name="Live now" fill="hsl(var(--primary))" />
                    <Bar dataKey="today" name="Today (entry section)" fill="#94A3B8" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Live = section of each visitor's current page. Today = section where each unique visitor first arrived.</p>
            </div>

            {/* ── Live trend + hourly ── */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border bg-card p-4">
                <h3 className="font-semibold mb-3">Live visitors — last 24 hours</h3>
                <div className="h-60">
                  {trend.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={trend}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="t" tick={{ fontSize: 11 }} minTickGap={30} />
                        <YAxis allowDecimals={false} />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="live" name="Live (peak per 10 min)" stroke="hsl(var(--primary))" dot={false} />
                        <Line type="monotone" dataKey="signedIn" name="Signed in" stroke="#2563EB" dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  ) : <p className="text-sm text-muted-foreground">Samples are recorded every minute; the trend fills in as data accumulates.</p>}
                </div>
              </div>
              <div className="rounded-xl border bg-card p-4">
                <h3 className="font-semibold mb-3">Today by hour (EAT)</h3>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={hourly}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="hour" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="newVisitors" name="New unique visitors" fill="#94A3B8" />
                      <Line type="monotone" dataKey="avgLive" name="Average live" stroke="hsl(var(--primary))" dot={false} connectNulls />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* ── Range controls + trends ── */}
            <div className="rounded-xl border bg-card p-4 space-y-4">
              <div className="flex flex-wrap items-end gap-2">
                {([["today", "Today"], ["yesterday", "Yesterday"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["custom", "Custom"]] as [Preset, string][]).map(([k, l]) => (
                  <button key={k} onClick={() => setPreset(k)} data-testid={`range-${k}`} className={`px-3 py-1.5 rounded-md text-xs border ${preset === k ? "bg-foreground text-background" : "bg-background"}`}>{l}</button>
                ))}
                {preset === "custom" && (
                  <>
                    <label className="text-xs">From<input type="date" value={customFrom} max={today} onChange={(e) => setCustomFrom(e.target.value)} className="block border rounded-md px-2 py-1 text-sm bg-background" /></label>
                    <label className="text-xs">To<input type="date" value={customTo} max={today} onChange={(e) => setCustomTo(e.target.value)} className="block border rounded-md px-2 py-1 text-sm bg-background" /></label>
                  </>
                )}
                <div className="flex gap-1 ml-auto">
                  {(["day", "week", "month"] as const).map((g) => (
                    <button key={g} onClick={() => setGran(g)} className={`px-3 py-1.5 rounded-md text-xs border ${gran === g ? "bg-foreground text-background" : "bg-background"}`}>{g === "day" ? "Daily" : g === "week" ? "Weekly" : "Monthly"}</button>
                  ))}
                </div>
              </div>

              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={series}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={20} />
                    <YAxis yAxisId="l" allowDecimals={false} />
                    <YAxis yAxisId="r" orientation="right" unit="%" />
                    <Tooltip />
                    <Legend />
                    <Bar yAxisId="l" dataKey="uniqueVisitors" name="Unique visitors" fill="#94A3B8" />
                    <Bar yAxisId="l" dataKey="newRegistrations" name="New registrations" fill="#2563EB" />
                    <Line yAxisId="r" type="monotone" dataKey="conversionRate" name="Conversion %" stroke="hsl(var(--primary))" dot={false} connectNulls={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="visitor-series-table">
                  <thead><tr className="text-left text-xs text-muted-foreground border-b">
                    <th className="py-1.5 pr-3">{gran === "day" ? "Date" : gran === "week" ? "Week of" : "Month"}</th>
                    <th className="py-1.5 pr-3 text-right">Unique visitors</th>
                    <th className="py-1.5 pr-3 text-right">Signed-in visitors</th>
                    <th className="py-1.5 pr-3 text-right">New registrations</th>
                    <th className="py-1.5 text-right">Conversion</th>
                  </tr></thead>
                  <tbody>
                    {[...series].reverse().map((r: any) => (
                      <tr key={r.period} className="border-b last:border-0">
                        <td className="py-1.5 pr-3">{r.period}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{r.tracked ? n(r.uniqueVisitors) : <span className="text-muted-foreground">not tracked</span>}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{r.tracked ? n(r.authenticatedVisitors) : "—"}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{n(r.newRegistrations)}</td>
                        <td className="py-1.5 text-right tabular-nums">{pct(r.conversionRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* ── Methodology ── */}
            <div className="rounded-xl border bg-muted/30 p-4 text-xs text-muted-foreground space-y-1.5" data-testid="methodology">
              <p className="font-semibold text-foreground">How these numbers are measured</p>
              <p><strong>Live visitors (measured):</strong> browsers that sent a heartbeat in the last 60 seconds (heartbeat every 20 s). One browser = one visitor, however many tabs. Signed-in status comes from the server session, never from the browser.</p>
              <p><strong>Today's visitors (measured):</strong> distinct browsers seen since 00:00 Africa/Nairobi. Stored one row per browser per day, so refreshes and return visits can't add duplicates. A person using two different browsers or devices counts as two.</p>
              <p><strong>Registered users (measured):</strong> accounts in the users table that aren't deleted, deactivated, staff or test accounts — the same figure as the public site and Platform statistics.</p>
              <p><strong>Conversion rate (calculated):</strong> new registrations ÷ unique visitors × 100, both on the same Nairobi calendar day (or the same range), and counting only registrations made while visitor tracking was running — so a partially-tracked day is never inflated. Weekly/monthly unique visitors are distinct browsers over the whole period, not a sum of days.</p>
              <p><strong>Tracking started:</strong> {data.trackingStartedOn ?? "today"} — days before that show "not tracked" for visitors (registrations are complete history). Last refreshed {dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString("en-KE", { timeZone: TZ }) : "—"} EAT.</p>
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
