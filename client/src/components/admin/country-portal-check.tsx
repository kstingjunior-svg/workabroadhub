/**
 * Admin — weekly check of the country job portals (job_links) shown on
 * Job Destinations / country pages. 2026-11-30.
 * Data: GET /api/admin/portal-health · Run: POST /api/admin/portal-health/run
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckCircle, ShieldAlert, XCircle, AlertTriangle, HelpCircle, RefreshCw, ExternalLink } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

type Summary = { status: string; n: number; last_run: string | null };
type Attention = {
  id: string; country: string; name: string; url: string;
  check_status: string; check_http: number | null; check_error: string | null;
  consecutive_failures: number; last_checked_at: string | null; last_verified: string | null;
};
type Health = { summary: Summary[]; attention: Attention[]; needsAttention: number; running: boolean };

const STATUS: Record<string, { label: string; hint: string; icon: typeof CheckCircle; cls: string }> = {
  ok:        { label: "Working",  hint: "Page loaded normally",                                icon: CheckCircle,   cls: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  blocked:   { label: "Bot-shy",  hint: "Site is up but refuses automated checks — works for visitors", icon: ShieldAlert, cls: "text-sky-700 bg-sky-50 border-sky-200" },
  broken:    { label: "Broken",   hint: "Page gone (404/410)",                                 icon: XCircle,       cls: "text-red-700 bg-red-50 border-red-200" },
  error:     { label: "Error",    hint: "Timeout, server or network error — may be temporary", icon: AlertTriangle, cls: "text-amber-700 bg-amber-50 border-amber-200" },
  unchecked: { label: "Not yet checked", hint: "Added since the last run",                    icon: HelpCircle,    cls: "text-muted-foreground bg-muted/50 border-border" },
};

const fmt = (d: string | null) =>
  d ? new Date(d).toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

export function CountryPortalCheck() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError } = useQuery<Health>({
    queryKey: ["/api/admin/portal-health"],
    // Poll while a check is running so results appear without a reload.
    refetchInterval: (q) => ((q.state.data as Health | undefined)?.running ? 5000 : false),
  });

  const run = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/admin/portal-health/run", { method: "POST", credentials: "include" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok && r.status !== 409) throw new Error(j?.message || "Could not start the check");
      return j as { message?: string };
    },
    onSuccess: (j) => {
      toast({ title: j?.message || "Check started" });
      setTimeout(() => qc.invalidateQueries({ queryKey: ["/api/admin/portal-health"] }), 1500);
    },
    onError: (e: any) => toast({ title: "Couldn't start check", description: e?.message, variant: "destructive" }),
  });

  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (isError || !data) return <p className="text-sm text-red-600">Could not load portal check results.</p>;

  const total = data.summary.reduce((a, s) => a + s.n, 0);
  const lastRun = data.summary.map((s) => s.last_run).filter(Boolean).sort().pop() ?? null;
  const running = data.running || run.isPending;

  return (
    <div className="space-y-5" data-testid="country-portal-check">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            {total} active portals across all destination countries. Checked automatically once a week.
          </p>
          <p className="text-xs text-muted-foreground mt-0.5" data-testid="portal-last-run">Last check: {fmt(lastRun)}</p>
        </div>
        <Button onClick={() => run.mutate()} disabled={running} data-testid="button-run-portal-check">
          <RefreshCw className={`h-4 w-4 mr-2 ${running ? "animate-spin" : ""}`} />
          {running ? "Checking… (about a minute)" : "Run check now"}
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {["ok", "blocked", "error", "broken", "unchecked"].map((k) => {
          const cfg = STATUS[k];
          const n = data.summary.find((s) => s.status === k)?.n ?? 0;
          const Icon = cfg.icon;
          return (
            <div key={k} className={`rounded-xl border p-3 ${cfg.cls}`} title={cfg.hint} data-testid={`portal-count-${k}`}>
              <div className="flex items-center gap-1.5 text-xs font-medium"><Icon className="h-3.5 w-3.5" />{cfg.label}</div>
              <div className="text-2xl font-bold mt-1">{n}</div>
            </div>
          );
        })}
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="px-4 py-3 border-b flex items-center justify-between">
            <h3 className="font-semibold text-sm">Needs a look</h3>
            {data.needsAttention > 0 && (
              <span className="text-xs text-red-700">{data.needsAttention} failed 2+ checks in a row</span>
            )}
          </div>
          {data.attention.length === 0 ? (
            <p className="px-4 py-6 text-sm text-emerald-700 flex items-center gap-2" data-testid="portal-all-good">
              <CheckCircle className="h-4 w-4" /> Every portal answered on the last check.
            </p>
          ) : (
            <ul className="divide-y">
              {data.attention.map((a) => {
                const cfg = STATUS[a.check_status] ?? STATUS.error;
                return (
                  <li key={a.id} className="px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-testid={`portal-attention-${a.id}`}>
                    <span className={`text-xs px-2 py-0.5 rounded-full border ${cfg.cls}`}>{cfg.label}</span>
                    <span className="font-medium">{a.name}</span>
                    <span className="text-xs text-muted-foreground uppercase">{a.country}</span>
                    <span className="text-xs text-muted-foreground">
                      {a.check_http ? `HTTP ${a.check_http}` : a.check_error ?? ""}
                      {a.consecutive_failures >= 2 ? ` · failed ${a.consecutive_failures}× in a row` : ""}
                    </span>
                    <a href={a.url} target="_blank" rel="noopener noreferrer" className="ml-auto text-xs text-teal-700 inline-flex items-center gap-1 hover:underline">
                      Open <ExternalLink className="h-3 w-3" />
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        To remove or replace a portal for good, update <code>server/lib/country-portals.ts</code> — the catalogue
        re-activates its links on every server start. Nothing is switched off automatically.
      </p>
    </div>
  );
}
