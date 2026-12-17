/**
 * /admin/visit-visas — Visit Visa Assistance management (2026-12-17).
 *
 * Server enforces isAuthenticated + isAdmin on every /api/admin/visit-visas*
 * endpoint; this page is only the UI. Every save needs a reason and is written
 * to visit_visa_audit_log. The link check only REPORTS problems — it never
 * changes a public URL or a route's status.
 */
import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import AdminLayout from "@/components/admin-layout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AlertTriangle, ExternalLink, History, Link2, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { AdminCasesTab } from "@/components/visit-visa/admin-cases";
import { AdminPackagesTab } from "@/components/visit-visa/admin-packages";
import { FactsEditor } from "@/components/visit-visa/facts-editor";
import type { Fact, RouteFacts } from "@shared/visit-visa-facts";
import {
  PASSPORT_TYPES, PROFILE_COUNTRIES, PURPOSES, ROUTE_STATUSES, SERVICE_MODES, purposeLabel, type VVDestination, type VVRoute,
} from "@shared/visit-visas";

type AdminRoute = VVRoute & { overdue: boolean; linkWarnings: { url: string; result: string; warning: string; finalUrl: string | null; checkedAt: string }[]; reviewNote?: string | null; approvedBy?: string | null; datasetStatus?: string | null; sponsorNotes?: string | null; verifiedBy: string | null };
type AdminDest = Omit<VVDestination, "routes"> & { routes: AdminRoute[]; categories: { id: string; name: string; purposes: string[]; active: boolean; conditionsSummary: string | null }[] };
interface AdminData {
  thresholdDays: number;
  destinations: AdminDest[];
  serviceRules: { id: string; destinationCode: string; serviceType: string; mode: string; legalBasis: string | null; sourceUrl: string | null; authorisedProvider: string | null; approvedBy: string | null; approvedAt: string | null; note: string | null; checkoutAllowed: boolean }[];
  linkChecks: { routeId: string; url: string; httpStatus: number | null; result: string; finalUrl: string | null; warning: string | null; checkedAt: string }[];
  linkCheckRunning: boolean;
  requestCounts: Record<string, number>;
}

const KEY = ["/api/admin/visit-visas"];
const STATUS_STYLE: Record<string, string> = {
  published: "bg-emerald-100 text-emerald-800", verified: "bg-blue-100 text-blue-800", draft: "bg-slate-100 text-slate-700",
  needs_review: "bg-amber-100 text-amber-900", disabled: "bg-red-100 text-red-800",
};
const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
const sel = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

function useSave() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ method, url, body }: { method: string; url: string; body: unknown }) => (await apiRequest(method, url, body)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: KEY }); toast({ title: "Saved", description: "Change recorded in the audit log." }); },
    onError: (e: any) => {
      let m = String(e?.message ?? "Failed").replace(/^\d{3}:\s*/, "");
      try { m = JSON.parse(m).message ?? m; } catch { /* plain */ }
      toast({ title: "Not saved", description: m, variant: "destructive" });
    },
  });
}

export default function AdminVisitVisas() {
  const { data, isLoading } = useQuery<AdminData>({ queryKey: KEY, refetchInterval: (q) => ((q.state.data as AdminData | undefined)?.linkCheckRunning ? 10_000 : false) });
  const [editRoute, setEditRoute] = useState<{ dest: AdminDest; route: AdminRoute } | null>(null);
  const [editDest, setEditDest] = useState<AdminDest | null>(null);
  const save = useSave();
  const { toast } = useToast();

  const allRoutes = useMemo(() => (data?.destinations ?? []).flatMap((d) => d.routes.map((r) => ({ d, r }))), [data]);
  const overdue = allRoutes.filter((x) => x.r.overdue && x.r.status !== "disabled").length;
  const warnings = allRoutes.reduce((n, x) => n + x.r.linkWarnings.length, 0);

  return (
    <AdminLayout title="Visit Visas">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="outline">{data?.destinations.length ?? "…"} destinations</Badge>
          <Badge variant="outline" className={overdue ? "border-amber-400 bg-amber-50 text-amber-900" : ""}>{overdue} route(s) overdue for review (&gt;{data?.thresholdDays ?? 30} days)</Badge>
          <Badge variant="outline" className={warnings ? "border-red-300 bg-red-50 text-red-800" : ""}>{warnings} link warning(s)</Badge>
          <Badge variant="outline">{data?.requestCounts?.new ?? 0} new help request(s)</Badge>
          <a href="/visit-visas" target="_blank" rel="noopener noreferrer" className="ml-auto text-primary underline text-sm">Open public page</a>
        </div>

        <Tabs defaultValue="routes">
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="routes">Destinations &amp; routes</TabsTrigger>
            <TabsTrigger value="cases">Customer cases &amp; payments</TabsTrigger>
            <TabsTrigger value="packages">Assistance packages</TabsTrigger>
            <TabsTrigger value="rules">Paid service rules</TabsTrigger>
            <TabsTrigger value="links">Link check</TabsTrigger>
            <TabsTrigger value="requests">Help requests</TabsTrigger>
            <TabsTrigger value="audit">Audit log</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>

          <TabsContent value="routes">
            {isLoading ? <Skeleton className="h-96" /> : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left">
                    <tr><th className="p-2">Destination</th><th className="p-2">Profile</th><th className="p-2">Status</th><th className="p-2">Last verified</th><th className="p-2">Warnings</th><th className="p-2"></th></tr>
                  </thead>
                  <tbody>
                    {data?.destinations.map((d) => (d.routes.length ? d.routes : [null]).map((r, i) => (
                      <tr key={`${d.id}-${r?.id ?? i}`} className="border-t align-top">
                        <td className="p-2">
                          {i === 0 && (
                            <button className="text-left font-medium hover:underline" onClick={() => setEditDest(d)}>
                              {d.flag} {d.name} {!d.active && <Badge className="ml-1 bg-red-100 text-red-800">inactive</Badge>}
                              {d.isSchengen && <Badge variant="outline" className="ml-1 text-xs">Schengen</Badge>}
                            </button>
                          )}
                        </td>
                        <td className="p-2 text-xs">{r ? `${r.nationality} · ${r.passportType} · lives ${r.residence}` : "no route"}</td>
                        <td className="p-2">{r && <Badge className={STATUS_STYLE[r.status]}>{r.status}</Badge>}</td>
                        <td className="p-2 text-xs">
                          {r && <>{fmt(r.lastVerifiedAt)}{r.overdue && <span className="ml-1 inline-flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3 w-3" /> overdue</span>}<div className="text-muted-foreground">{r.verifiedBy}</div></>}
                        </td>
                        <td className="p-2 text-xs">
                          {r?.linkWarnings.map((w) => <div key={w.url} className="text-red-700">{w.result}: {w.warning}</div>)}
                          {r && (() => {
                            const fx = ((r as any).facts ?? {}) as RouteFacts;
                            const items: Fact[] = [...(fx.fees ?? []), ...([fx.kenyaRequirement, fx.biometrics, fx.visaCentre, fx.appointment, fx.maxStay].filter(Boolean) as Fact[])];
                            const pending = items.filter((x) => x.status !== "verified").length;
                            return !items.length ? <div className="text-amber-700">no official facts yet</div> : pending ? <div className="text-amber-700">{pending} fact(s) awaiting verification</div> : null;
                          })()}
                        </td>
                        <td className="p-2">{r && <Button size="sm" variant="outline" onClick={() => setEditRoute({ dest: d, route: r })}>Edit</Button>}</td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>

          <TabsContent value="cases"><AdminCasesTab /></TabsContent>
          <TabsContent value="packages"><AdminPackagesTab /></TabsContent>

          <TabsContent value="rules">
            <Card>
              <CardHeader><CardTitle className="text-base flex items-center gap-2"><ShieldAlert className="h-4 w-4" /> Paid service compliance</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="text-muted-foreground">Checkout is only possible when the mode is <b>paid_support_approved</b> with approval recorded. UK, Canada, Australia and USA also need a named licensed provider. A price alone never enables checkout.</p>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-left"><tr><th className="p-2">Country</th><th className="p-2">Service</th><th className="p-2">Mode</th><th className="p-2">Provider</th><th className="p-2">Approved</th><th className="p-2">Checkout</th><th className="p-2"></th></tr></thead>
                    <tbody>{data?.serviceRules.map((s) => <RuleRow key={s.id} rule={s} onSave={(body) => save.mutate({ method: "PATCH", url: `/api/admin/visit-visas/service-rules/${s.id}`, body })} />)}</tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="links">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2"><Link2 className="h-4 w-4" /> Official link check</CardTitle>
                <Button size="sm" disabled={data?.linkCheckRunning} onClick={async () => {
                  try { await apiRequest("POST", "/api/admin/visit-visas/link-check", {}); toast({ title: "Link check started", description: "Nothing is changed automatically." }); queryClient.invalidateQueries({ queryKey: KEY }); }
                  catch (e: any) { toast({ title: "Could not start", description: String(e?.message), variant: "destructive" }); }
                }}>{data?.linkCheckRunning ? <><Loader2 className="h-4 w-4 animate-spin mr-1" /> Running…</> : <><RefreshCw className="h-4 w-4 mr-1" /> Run check</>}</Button>
              </CardHeader>
              <CardContent className="text-sm space-y-2">
                <p className="text-muted-foreground">Broken links, redirects to another website and errors are flagged here for you to inspect. Public URLs and route status are never changed by the check — edit the route yourself after checking the official site.</p>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-left"><tr><th className="p-2">Result</th><th className="p-2">URL</th><th className="p-2">HTTP</th><th className="p-2">Ends at</th><th className="p-2">Checked</th></tr></thead>
                    <tbody>{(data?.linkChecks ?? []).sort((a, b) => Number(!!b.warning) - Number(!!a.warning)).map((c) => (
                      <tr key={c.routeId + c.url} className="border-t">
                        <td className="p-2"><Badge className={c.warning ? "bg-red-100 text-red-800" : c.result === "blocked" ? "bg-slate-100 text-slate-700" : "bg-emerald-100 text-emerald-800"}>{c.result}</Badge>{c.warning && <div className="text-red-700 mt-1">{c.warning}</div>}</td>
                        <td className="p-2 break-all"><a href={c.url} target="_blank" rel="noopener noreferrer" className="underline">{c.url}</a></td>
                        <td className="p-2">{c.httpStatus ?? "—"}</td>
                        <td className="p-2 break-all">{c.finalUrl !== c.url ? c.finalUrl : ""}</td>
                        <td className="p-2">{fmt(c.checkedAt)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                  {data && data.linkChecks.length === 0 && <p className="p-3 text-muted-foreground">No check has been run yet.</p>}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="requests"><RequestsTab /></TabsContent>
          <TabsContent value="audit"><AuditTab /></TabsContent>
          <TabsContent value="settings">
            <SettingsTab days={data?.thresholdDays ?? 30} onSave={(body) => save.mutate({ method: "PATCH", url: "/api/admin/visit-visas/settings", body })} />
          </TabsContent>
        </Tabs>
      </div>

      {editRoute && <RouteDialog dest={editRoute.dest} route={editRoute.route} onClose={() => setEditRoute(null)} />}
      {editDest && <DestDialog dest={editDest} onClose={() => setEditDest(null)} />}
    </AdminLayout>
  );
}

function RuleRow({ rule, onSave }: { rule: AdminData["serviceRules"][number]; onSave: (b: any) => void }) {
  const [mode, setMode] = useState(rule.mode);
  const [provider, setProvider] = useState(rule.authorisedProvider ?? "");
  const [reason, setReason] = useState("");
  const dirty = mode !== rule.mode || provider !== (rule.authorisedProvider ?? "");
  return (
    <tr className="border-t align-top">
      <td className="p-2">{rule.destinationCode}</td>
      <td className="p-2">{rule.serviceType}</td>
      <td className="p-2"><select className={sel} value={mode} onChange={(e) => setMode(e.target.value)}>{SERVICE_MODES.map((m) => <option key={m}>{m}</option>)}</select><div className="mt-1 text-muted-foreground">{rule.legalBasis}</div></td>
      <td className="p-2"><Input className="h-9 text-xs" value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="Licensed adviser / firm" /></td>
      <td className="p-2">{rule.approvedBy ? <>{rule.approvedBy}<div className="text-muted-foreground">{fmt(rule.approvedAt)}</div></> : "—"}</td>
      <td className="p-2"><Badge className={rule.checkoutAllowed ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}>{rule.checkoutAllowed ? "allowed" : "blocked"}</Badge></td>
      <td className="p-2 space-y-1 min-w-40">
        {dirty && <Input className="h-8 text-xs" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />}
        <Button size="sm" disabled={!dirty || reason.trim().length < 3} onClick={() => onSave({ mode, authorisedProvider: provider.trim() || null, reason })}>Save</Button>
      </td>
    </tr>
  );
}

function RouteDialog({ dest, route, onClose }: { dest: AdminDest; route: AdminRoute; onClose: () => void }) {
  const save = useSave();
  const [f, setF] = useState({
    status: route.status, applicationUrl: route.applicationUrl ?? "", requirementsUrl: route.requirementsUrl ?? "", appointmentUrl: route.appointmentUrl ?? "",
    applicantRoute: route.applicantRoute, eligibilityNote: route.eligibilityNote ?? "", extraCaveat: route.extraCaveat ?? "",
    steps: route.steps.join("\n"), actions: JSON.stringify(route.actions, null, 2), extraLinks: JSON.stringify(route.extraLinks, null, 2),
    sourceUrls: route.sourceUrls.join("\n"), lastVerifiedAt: route.lastVerifiedAt ? route.lastVerifiedAt.slice(0, 10) : "", verifiedBy: route.verifiedBy ?? "",
    reviewNote: route.reviewNote ?? "", reason: "",
  });
  const [newProfile, setNewProfile] = useState({ nationality: "KEN", passportType: "ordinary", residence: "KEN" });
  const [item, setItem] = useState({ item: "", requirement: "required", sourceUrl: "" });
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });
  const cat = dest.categories.find((c) => c.id === route.categoryId);
  const [purposes, setPurposes] = useState<string[]>(cat?.purposes ?? []);

  const body = () => {
    let actions, extraLinks;
    try { actions = JSON.parse(f.actions); extraLinks = JSON.parse(f.extraLinks); } catch { throw new Error("Actions / extra links must be valid JSON."); }
    return {
      status: f.status, applicationUrl: f.applicationUrl || null, requirementsUrl: f.requirementsUrl || null, appointmentUrl: f.appointmentUrl || null,
      applicantRoute: f.applicantRoute, eligibilityNote: f.eligibilityNote || null, extraCaveat: f.extraCaveat || null,
      steps: f.steps.split("\n").map((s) => s.trim()).filter(Boolean), actions, extraLinks,
      sourceUrls: f.sourceUrls.split("\n").map((s) => s.trim()).filter(Boolean),
      lastVerifiedAt: f.lastVerifiedAt ? new Date(`${f.lastVerifiedAt}T12:00:00+03:00`).toISOString() : null, verifiedBy: f.verifiedBy || null,
      reviewNote: f.reviewNote || null, reason: f.reason,
    };
  };
  const { toast } = useToast();
  const submit = () => { try { save.mutate({ method: "PATCH", url: `/api/admin/visit-visas/routes/${route.id}`, body: body() }, { onSuccess: onClose }); } catch (e: any) { toast({ title: "Check the form", description: e.message, variant: "destructive" }); } };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{dest.flag} {dest.name} — {route.nationality} {route.passportType}, lives {route.residence}</DialogTitle>
          <DialogDescription>Marking a route verified or published needs a verification date, who verified it and at least one official source. Dataset status: {route.datasetStatus ?? "—"}. Approved by: {route.approvedBy ?? "—"}.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3 text-sm">
          <div><Label>Status</Label><select className={sel} value={f.status} onChange={set("status")}>{ROUTE_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></div>
          <div><Label>Last verified</Label><Input type="date" value={f.lastVerifiedAt} onChange={set("lastVerifiedAt")} /></div>
          <div><Label>Verified by</Label><Input value={f.verifiedBy} onChange={set("verifiedBy")} /></div>
        </div>
        <div className="space-y-2 text-sm">
          {(["applicationUrl", "requirementsUrl", "appointmentUrl"] as const).map((k) => (
            <div key={k}><Label>{k}</Label><Input value={f[k]} onChange={set(k)} />{f[k] && <a className="text-xs text-primary inline-flex items-center gap-1" href={f[k]} target="_blank" rel="noopener noreferrer">open <ExternalLink className="h-3 w-3" /></a>}</div>
          ))}
          <div><Label>How to apply (applicant route)</Label><Textarea rows={3} value={f.applicantRoute} onChange={set("applicantRoute")} /></div>
          <div><Label>Eligibility note (shown as a caveat)</Label><Textarea rows={2} value={f.eligibilityNote} onChange={set("eligibilityNote")} /></div>
          <div><Label>Extra caveat (red)</Label><Textarea rows={2} value={f.extraCaveat} onChange={set("extraCaveat")} /></div>
          <div><Label>Numbered steps (one per line)</Label><Textarea rows={5} value={f.steps} onChange={set("steps")} /></div>
          <div><Label>Action buttons (JSON: kind, label, url — never "Apply now")</Label><Textarea rows={6} className="font-mono text-xs" value={f.actions} onChange={set("actions")} /></div>
          <div><Label>Extra official links (JSON)</Label><Textarea rows={3} className="font-mono text-xs" value={f.extraLinks} onChange={set("extraLinks")} /></div>
          <div><Label>Official source URLs (one per line)</Label><Textarea rows={3} value={f.sourceUrls} onChange={set("sourceUrls")} /></div>
          <div><Label>Review note (admin only)</Label><Textarea rows={2} value={f.reviewNote} onChange={set("reviewNote")} /></div>
          <div><Label>Reason for this change (required, saved in audit log)</Label><Input value={f.reason} onChange={set("reason")} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={save.isPending || f.reason.trim().length < 3} onClick={submit}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1" />}Save route</Button></DialogFooter>

        <div className="border-t pt-3 space-y-2 text-sm">
          <p className="font-semibold">Official facts: fees, biometrics, visa centre, appointment</p>
          <FactsEditor value={((route as any).facts ?? {}) as RouteFacts} disabled={f.reason.trim().length < 3 || save.isPending}
            onSave={(facts) => save.mutate({ method: "PATCH", url: `/api/admin/visit-visas/routes/${route.id}`, body: { facts, reason: f.reason } })} />
        </div>

        <div className="border-t pt-3 space-y-2 text-sm">
          <p className="font-semibold">Visa category purposes</p>
          <div className="flex flex-wrap gap-3">{PURPOSES.map((p) => (
            <label key={p.value} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={purposes.includes(p.value)} onChange={(e) => setPurposes(e.target.checked ? [...purposes, p.value] : purposes.filter((x) => x !== p.value))} />{p.label}</label>
          ))}</div>
          <Button size="sm" variant="outline" disabled={!cat || f.reason.trim().length < 3 || purposes.length === 0} onClick={() => save.mutate({ method: "PATCH", url: `/api/admin/visit-visas/categories/${cat!.id}`, body: { purposes, reason: f.reason } })}>Save purposes (uses reason above)</Button>
          <p className="text-xs text-muted-foreground">Now: {(cat?.purposes ?? []).map(purposeLabel).join(", ")}</p>
        </div>

        <div className="border-t pt-3 space-y-2 text-sm">
          <p className="font-semibold">Checklist</p>
          <ul className="space-y-1">{(route.checklist ?? []).map((c: any) => (
            <li key={c.id} className="flex items-center gap-2 text-xs">
              <span className={c.active === false ? "line-through text-muted-foreground" : ""}>{c.item} ({c.requirement})</span>
              <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={f.reason.trim().length < 3} onClick={() => save.mutate({ method: "PATCH", url: `/api/admin/visit-visas/checklists/${c.id}`, body: { active: c.active === false, reason: f.reason } })}>{c.active === false ? "Restore" : "Deactivate"}</Button>
            </li>
          ))}</ul>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto]">
            <Input placeholder="New item" value={item.item} onChange={(e) => setItem({ ...item, item: e.target.value })} />
            <select className={sel} value={item.requirement} onChange={(e) => setItem({ ...item, requirement: e.target.value })}><option>required</option><option>conditional</option></select>
            <Input placeholder="Official source URL" value={item.sourceUrl} onChange={(e) => setItem({ ...item, sourceUrl: e.target.value })} />
            <Button size="sm" disabled={!item.item || f.reason.trim().length < 3} onClick={() => save.mutate({ method: "POST", url: "/api/admin/visit-visas/checklists", body: { routeId: route.id, item: item.item, requirement: item.requirement, sourceUrl: item.sourceUrl || null, reason: f.reason } })}>Add</Button>
          </div>
        </div>

        <div className="border-t pt-3 space-y-2 text-sm">
          <p className="font-semibold">Add a route for another applicant profile (starts as draft)</p>
          <div className="grid gap-2 sm:grid-cols-4">
            <select className={sel} value={newProfile.nationality} onChange={(e) => setNewProfile({ ...newProfile, nationality: e.target.value })}>{PROFILE_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select>
            <select className={sel} value={newProfile.passportType} onChange={(e) => setNewProfile({ ...newProfile, passportType: e.target.value })}>{PASSPORT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
            <select className={sel} value={newProfile.residence} onChange={(e) => setNewProfile({ ...newProfile, residence: e.target.value })}>{PROFILE_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select>
            <Button size="sm" variant="outline" disabled={f.reason.trim().length < 3} onClick={() => {
              try {
                const b = body();
                save.mutate({ method: "POST", url: "/api/admin/visit-visas/routes", body: { destinationId: dest.id, categoryId: route.categoryId, ...newProfile, routeType: route.routeType, applicationUrl: b.applicationUrl, requirementsUrl: b.requirementsUrl, appointmentUrl: b.appointmentUrl, extraLinks: b.extraLinks, applicantRoute: b.applicantRoute, eligibilityNote: b.eligibilityNote, extraCaveat: b.extraCaveat, sponsorNotes: null, steps: b.steps, actions: b.actions, sourceUrls: b.sourceUrls, reason: f.reason } });
              } catch (e: any) { /* surfaced by toast in submit */ }
            }}>Copy as draft</Button>
          </div>
          <p className="text-xs text-muted-foreground">A copy starts as draft: it isn't public until you edit it for that profile, verify it and publish it.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DestDialog({ dest, onClose }: { dest: AdminDest; onClose: () => void }) {
  const save = useSave();
  const [f, setF] = useState({ name: dest.name, region: dest.region, flag: dest.flag, displayOrder: String(dest.displayOrder), active: dest.active, isSchengen: dest.isSchengen, reason: "" });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit destination — {dest.code}</DialogTitle><DialogDescription>Deactivating hides the destination from the public page. Nothing is deleted.</DialogDescription></DialogHeader>
        <div className="grid gap-2 text-sm">
          <Label>Name</Label><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Label>Region</Label><Input value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} />
          <Label>Flag</Label><Input value={f.flag} onChange={(e) => setF({ ...f, flag: e.target.value })} />
          <Label>Display order</Label><Input type="number" value={f.displayOrder} onChange={(e) => setF({ ...f, displayOrder: e.target.value })} />
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active (public)</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.isSchengen} onChange={(e) => setF({ ...f, isSchengen: e.target.checked })} /> Schengen short-stay destination</label>
          <Label>Reason (required)</Label><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={f.reason.trim().length < 3 || save.isPending} onClick={() => save.mutate({ method: "PATCH", url: `/api/admin/visit-visas/destinations/${dest.id}`, body: { name: f.name, region: f.region, flag: f.flag, displayOrder: Number(f.displayOrder), active: f.active, isSchengen: f.isSchengen, reason: f.reason } }, { onSuccess: onClose })}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RequestsTab() {
  const { data, isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/visit-visas/requests"] });
  const save = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => (await apiRequest("PATCH", `/api/admin/visit-visas/requests/${id}`, { status })).json(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/admin/visit-visas/requests"] }),
  });
  if (isLoading) return <Skeleton className="h-64" />;
  if (!data?.length) return <p className="text-sm text-muted-foreground p-4">No help requests yet.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-xs">
        <thead className="bg-muted/50 text-left"><tr><th className="p-2">Ref</th><th className="p-2">When</th><th className="p-2">Destination</th><th className="p-2">Help</th><th className="p-2">Contact</th><th className="p-2">Message</th><th className="p-2">Status</th></tr></thead>
        <tbody>{data.map((r) => (
          <tr key={r.id} className="border-t align-top">
            <td className="p-2 font-mono">{r.reference}</td>
            <td className="p-2">{fmt(r.createdAt)}</td>
            <td className="p-2">{r.destination}<div className="text-muted-foreground">{purposeLabel(r.purpose)} · {r.profile.nationality}/{r.profile.passportType}/{r.profile.residence}</div></td>
            <td className="p-2">{r.supportType}</td>
            <td className="p-2">{r.contactName}<div>{r.preferredChannel}: {r.contactPhone ?? r.contactEmail}</div></td>
            <td className="p-2 max-w-xs">{r.message}</td>
            <td className="p-2"><select className={sel} value={r.status} onChange={(e) => save.mutate({ id: r.id, status: e.target.value })}>{["new", "contacted", "closed", "spam"].map((s) => <option key={s}>{s}</option>)}</select></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function AuditTab() {
  const { data, isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/visit-visas/audit"] });
  if (isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-2">
      {(data ?? []).map((a) => (
        <details key={a.id} className="rounded-lg border p-3 text-xs">
          <summary className="cursor-pointer flex flex-wrap gap-2 items-center"><History className="h-3 w-3" /> {new Date(a.createdAt).toLocaleString("en-GB")} · <b>{a.entity}</b> {a.action} · {a.actorEmail ?? a.actorId} · {a.reason}</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <pre className="whitespace-pre-wrap break-all bg-muted/40 p-2 rounded">{JSON.stringify(a.oldValue, null, 1)}</pre>
            <pre className="whitespace-pre-wrap break-all bg-muted/40 p-2 rounded">{JSON.stringify(a.newValue, null, 1)}</pre>
          </div>
        </details>
      ))}
      {data?.length === 0 && <p className="text-sm text-muted-foreground">No changes yet.</p>}
    </div>
  );
}

function SettingsTab({ days, onSave }: { days: number; onSave: (b: any) => void }) {
  const [d, setD] = useState(String(days));
  const [reason, setReason] = useState("");
  return (
    <Card><CardContent className="pt-6 space-y-2 text-sm max-w-md">
      <Label>Review routes older than (days)</Label>
      <Input type="number" min={1} max={365} value={d} onChange={(e) => setD(e.target.value)} />
      <Label>Reason (required)</Label>
      <Input value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button disabled={reason.trim().length < 3} onClick={() => onSave({ reviewThresholdDays: Number(d), reason })}>Save</Button>
    </CardContent></Card>
  );
}
