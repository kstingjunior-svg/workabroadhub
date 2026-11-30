/**
 * Admin — CV CHECK TO REVENUE analytics (2026-11-30, Tony's CV-conversion brief, Part 7).
 * Data: GET /api/admin/cv-funnel?from&to&granularity (server/routes/cv-funnel.ts).
 * Revenue counts only confirmed, non-refunded payments.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import AdminLayout from "@/components/admin-layout";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { BANDS } from "@shared/cv-score-bands";

const kes = (n: number | null | undefined) => `KES ${Number(n ?? 0).toLocaleString("en-KE")}`;
const pct = (n: number | null | undefined) => (n == null ? "—" : `${n}%`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

function Stat({ label, value, hint, testId }: { label: string; value: string | number; hint?: string; testId?: string }) {
  return (
    <div className="rounded-xl border bg-card p-3" data-testid={testId}>
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-xl font-bold mt-0.5">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground mt-0.5">{hint}</p>}
    </div>
  );
}

export default function AdminCvFunnel() {
  const today = new Date();
  const [from, setFrom] = useState(iso(new Date(today.getTime() - 29 * 86400000)));
  const [to, setTo] = useState(iso(today));
  const [gran, setGran] = useState<"day" | "week" | "month">("day");
  const url = `/api/admin/cv-funnel?from=${from}&to=${to}&granularity=${gran}`;
  const { data, isLoading, isError } = useQuery<any>({ queryKey: [url] });

  const t = data?.totals;
  const steps: [string, number | undefined][] = t ? [
    ["CV checks", t.total_checks], ["Completed assessments", t.completed], ["Recommendation shown", t.recommendations_shown],
    ["Revamp clicks", t.revamp_clicks], ["Checkout started", t.checkouts_started], ["Paid", t.paid],
    ["Document generated", t.generated], ["Delivered", t.delivered],
  ] : [];
  const top = steps[0]?.[1] || 0;

  return (
    <AdminLayout title="CV check to revenue">
      <div className="space-y-5" data-testid="admin-cv-funnel">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="block border rounded-md px-2 py-1 text-sm bg-background" /></label>
          <label className="text-xs">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="block border rounded-md px-2 py-1 text-sm bg-background" /></label>
          <div className="flex gap-1">
            {(["day", "week", "month"] as const).map((g) => (
              <button key={g} onClick={() => setGran(g)} className={`px-3 py-1.5 rounded-md text-xs border ${gran === g ? "bg-foreground text-background" : "bg-background"}`}>{g === "day" ? "Daily" : g === "week" ? "Weekly" : "Monthly"}</button>
            ))}
          </div>
        </div>

        {isLoading && <Skeleton className="h-64 w-full" />}
        {isError && <p className="text-sm text-red-600">Could not load the funnel. Are you signed in as admin?</p>}

        {t && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="CV revamp revenue (all)" value={kes(data.revenue.cv_revamp_revenue)} hint={`${data.revenue.cv_revamp_orders} paid orders`} testId="stat-revamp-revenue" />
              <Stat label="Cover letter revenue" value={kes(data.revenue.cover_letter_revenue)} hint={`${data.revenue.cover_letter_orders} paid · ${data.revenue.cover_letter_cross_sell} from cross-sell`} />
              <Stat label="Revenue from CV checks" value={kes(t.attributed_revenue)} hint="Revamps started from a free check" />
              <Stat label="Revenue per unique checker" value={t.revenue_per_unique_user == null ? "—" : kes(t.revenue_per_unique_user)} />
              <Stat label="Unique CV checkers" value={t.unique_users} hint={`${t.total_checks} checks (incl. repeats)`} />
              <Stat label="Check → paid" value={pct(t.conversion_rate)} testId="stat-conversion" />
              <Stat label="Payment failure rate" value={pct(data.payments.failure_rate)} hint={`${data.payments.failed} failed / ${data.payments.attempts} attempts`} />
              <Stat label="Delivery failure rate" value={pct(t.delivery_failure_rate)} hint={`${t.delivery_failed} failed after payment`} />
              <Stat label="Abandoned checkouts" value={t.abandoned} hint="Order started, unpaid after 1 h" />
              <Stat label="Reminder opt-ins" value={t.reminder_optins} hint={`${t.reminders_sent} reminders sent`} />
              <Stat label="Failed checks" value={t.failed_checks} />
              <Stat label="All checks (tool log)" value={t.all_checks_tool_usage} hint="Includes checks before funnel tracking" />
            </div>

            <Card><CardContent className="p-4">
              <p className="font-semibold text-sm mb-3">Funnel</p>
              <div className="space-y-2">
                {steps.map(([label, n]) => (
                  <div key={label} className="flex items-center gap-3 text-sm">
                    <span className="w-44 shrink-0 text-muted-foreground">{label}</span>
                    <div className="flex-1 h-5 bg-muted rounded overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${top ? Math.max(1, ((n ?? 0) / top) * 100) : 0}%` }} />
                    </div>
                    <span className="w-14 text-right font-semibold">{n ?? 0}</span>
                  </div>
                ))}
              </div>
            </CardContent></Card>

            <Card><CardContent className="p-4 overflow-x-auto">
              <p className="font-semibold text-sm mb-3">By score band</p>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-muted-foreground text-xs"><th className="py-1">Band</th><th>Checks</th><th>Clicks</th><th>Checkouts</th><th>Paid</th><th>Conversion</th></tr></thead>
                <tbody>
                  {BANDS.map((b) => {
                    const r = data.bands.find((x: any) => x.band === b.key) ?? { checks: 0, clicks: 0, checkouts: 0, paid: 0, conversion_rate: null };
                    return (
                      <tr key={b.key} className="border-t">
                        <td className="py-1.5">{b.min}–{b.max}% · {b.label}</td>
                        <td>{r.checks}</td><td>{r.clicks}</td><td>{r.checkouts}</td><td>{r.paid}</td><td>{pct(r.conversion_rate)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent></Card>

            <Card><CardContent className="p-4">
              <p className="font-semibold text-sm mb-1">A/B test — results page wording</p>
              <p className="text-xs text-muted-foreground mb-3">A = brief wording · B = "We found N things holding your CV back". Judge on <strong>paid</strong>, and only once each side has 200+ checks.</p>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-muted-foreground text-xs"><th className="py-1">Variant</th><th>Checks</th><th>Clicks</th><th>Click rate</th><th>Paid</th><th>Conversion</th></tr></thead>
                <tbody>
                  {data.variants.map((v: any) => (
                    <tr key={v.variant} className="border-t"><td className="py-1.5 font-semibold">{v.variant}</td><td>{v.checks}</td><td>{v.clicks}</td><td>{pct(v.click_rate)}</td><td>{v.paid}</td><td>{pct(v.conversion_rate)}</td></tr>
                  ))}
                  {data.variants.length === 0 && <tr><td colSpan={6} className="py-2 text-muted-foreground">No checks yet in this range.</td></tr>}
                </tbody>
              </table>
            </CardContent></Card>

            <Card><CardContent className="p-4 overflow-x-auto">
              <p className="font-semibold text-sm mb-3">Over time</p>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-muted-foreground text-xs"><th className="py-1">Period</th><th>Checks</th><th>Unique</th><th>Paid</th><th>Revenue</th></tr></thead>
                <tbody>
                  {data.series.map((r: any) => (
                    <tr key={r.period} className="border-t"><td className="py-1.5">{String(r.period).slice(0, 10)}</td><td>{r.checks}</td><td>{r.unique_users}</td><td>{r.paid}</td><td>{kes(r.revenue)}</td></tr>
                  ))}
                </tbody>
              </table>
            </CardContent></Card>

            <ul className="text-xs text-muted-foreground list-disc pl-5 space-y-1">
              {data.notes.map((n: string) => <li key={n}>{n}</li>)}
            </ul>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
