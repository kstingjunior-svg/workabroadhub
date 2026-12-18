/**
 * Admin: Visit Visa Assistance case queue (2026-12-18). Server enforces
 * isAuthenticated + isAdmin on every /api/admin/visit-visa-cases* route.
 */
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, fetchCsrfToken, queryClient } from "@/lib/queryClient";
import { ASSISTANCE_SERVICES, CASE_STATUSES, CASE_STATUS_LABEL, type AssistanceSlug } from "@shared/visit-visa-facts";
import { purposeLabel } from "@shared/visit-visas";

const LIST = ["/api/admin/visit-visa-cases"];
const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const kes = (n: number | null) => (n == null ? "—" : `KES ${Number(n).toLocaleString("en-KE")}`);

export function AdminCasesTab() {
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery<any[]>({ queryKey: [...LIST, status], queryFn: async () => (await apiRequest("GET", `/api/admin/visit-visa-cases${status ? `?status=${status}` : ""}`)).json() });
  const { data: summary } = useQuery<any[]>({ queryKey: ["/api/admin/visit-visa-cases/payments/summary"] });
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-4" data-testid="vv-admin-payments">
        {(summary ?? []).map((s) => (
          <div key={s.service_slug} className="rounded-lg border p-3 text-sm">
            <p className="font-medium">{ASSISTANCE_SERVICES[s.service_slug as AssistanceSlug]?.short ?? s.service_slug}</p>
            <p className="text-xs text-muted-foreground">{s.paid} paid of {s.cases} · {kes(s.kes)}</p>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <select className={sel} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {CASE_STATUSES.map((s) => <option key={s} value={s}>{CASE_STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      {isLoading ? <Skeleton className="h-64" /> : !data?.length ? <p className="text-sm text-muted-foreground p-4">No cases yet.</p> : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 text-left"><tr><th className="p-2">Ref</th><th className="p-2">Customer</th><th className="p-2">Service</th><th className="p-2">Destination</th><th className="p-2">Payment</th><th className="p-2">Status</th><th className="p-2">Assigned</th><th className="p-2">Updated</th><th /></tr></thead>
            <tbody>{data.map((c) => (
              <tr key={c.id} className="border-t align-top">
                <td className="p-2 font-mono">{c.reference}</td>
                <td className="p-2">{c.customer?.name || "—"}<div className="text-muted-foreground">{c.customer?.email}</div></td>
                <td className="p-2">{ASSISTANCE_SERVICES[c.serviceSlug as AssistanceSlug]?.short ?? c.serviceSlug}</td>
                <td className="p-2">{c.destination?.name ?? "—"}</td>
                <td className="p-2">{c.payment.paid ? <Badge className="bg-emerald-100 text-emerald-800">paid {kes(c.payment.amount)}</Badge> : <Badge variant="outline">{c.payment.status ?? "unpaid"}</Badge>}<div className="text-muted-foreground">{c.payment.method ?? ""}</div></td>
                <td className="p-2">{CASE_STATUS_LABEL[c.status as keyof typeof CASE_STATUS_LABEL]}</td>
                <td className="p-2">{c.assignedTo ?? <span className="text-amber-700">unassigned</span>}</td>
                <td className="p-2">{fmt(c.updatedAt)}</td>
                <td className="p-2"><Button size="sm" variant="outline" onClick={() => setOpen(c.id)}>Open</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {open && <CaseDialog id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function CaseDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { toast } = useToast();
  const key = ["/api/admin/visit-visa-cases", id];
  const { data: c } = useQuery<any>({ queryKey: key });
  const [status, setStatus] = useState<string>("");
  const [assigned, setAssigned] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  const [docLabel, setDocLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => { queryClient.invalidateQueries({ queryKey: key }); queryClient.invalidateQueries({ queryKey: LIST }); };
  const err = (e: any) => { let m = String(e?.message ?? "Failed").replace(/^\d{3}:\s*/, ""); try { m = JSON.parse(m).message ?? m; } catch { /* plain */ } toast({ title: "Not saved", description: m, variant: "destructive" }); };
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", `/api/admin/visit-visa-cases/${id}`, { ...(status ? { status } : {}), ...(assigned !== null ? { assignedTo: assigned } : {}), reason })).json(),
    onSuccess: () => { setReason(""); setStatus(""); setAssigned(null); refresh(); toast({ title: "Case updated" }); }, onError: err,
  });
  const send = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/admin/visit-visa-cases/${id}/messages`, { body: msg })).json(),
    onSuccess: () => { setMsg(""); refresh(); }, onError: err,
  });
  async function open(docId: string) {
    try { const { url } = await (await apiRequest("GET", `/api/admin/visit-visa-cases/${id}/documents/${docId}/link`)).json(); window.open(url, "_blank", "noopener,noreferrer"); }
    catch (e) { err(e); }
  }
  async function uploadReviewed(f: File) {
    setBusy(true);
    try {
      const fd = new FormData(); fd.append("label", docLabel || f.name.replace(/\.[^.]+$/, "")); fd.append("file", f);
      const csrf = await fetchCsrfToken();
      const r = await fetch(`/api/admin/visit-visa-cases/${id}/documents`, { method: "POST", body: fd, credentials: "include", headers: csrf ? { "X-CSRF-Token": csrf } : {} });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Upload failed");
      setDocLabel(""); refresh(); toast({ title: "Reviewed document sent to the customer" });
    } catch (e) { err(e); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{c ? `${c.reference} — ${ASSISTANCE_SERVICES[c.serviceSlug as AssistanceSlug]?.title ?? c.serviceSlug}` : "Loading…"}</DialogTitle>
          <DialogDescription>{c ? `${c.destination?.name ?? "No destination"} · ${c.purpose ? purposeLabel(c.purpose) : "purpose not given"} · ${c.durationDays ?? "?"} days · ${c.profile.nationality}/${c.profile.passportType}/${c.profile.residence}` : ""}</DialogDescription>
        </DialogHeader>
        {!c ? <Skeleton className="h-64" /> : (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border p-3">
              <p><b>Payment:</b> {c.payment.paid ? `paid ${kes(c.payment.amount)} via ${c.payment.method ?? "?"} on ${fmt(c.payment.paidAt)}` : `not paid (${c.payment.status ?? "no order"})`} · order {c.payment.orderId}</p>
              <p className="text-xs">Provider reference: {c.payment.providerRef ?? "—"} · state: {c.payment.state}</p>
              <p className="text-xs">Consent: {c.consent ? `${c.consent.termsVersion} accepted ${fmt(c.consent.acceptedAt)}` : "not recorded (older order)"} · upload consent: {c.uploadConsentAt ? fmt(c.uploadConsentAt) : "not given"}</p>
              <p className="text-xs text-muted-foreground">Payment status comes only from the verified M-Pesa / PayPal order record — it can't be changed here.</p>
              {c.answers && Object.keys(c.answers).length > 0 && <p className="text-xs mt-1"><b>Checker answers:</b> {Object.entries(c.answers).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>}
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <select className={sel} value={status || c.status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
                {CASE_STATUSES.map((s) => <option key={s} value={s}>{CASE_STATUS_LABEL[s]}</option>)}
              </select>
              <Input className="h-9" placeholder="Assign to (staff name/email)" value={assigned ?? c.assignedTo ?? ""} onChange={(e) => setAssigned(e.target.value)} aria-label="Assigned to" />
              <Input className="h-9" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" />
            </div>
            <Button size="sm" disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>Save status / assignment</Button>

            <div>
              <p className="font-semibold mb-1">Documents</p>
              <ul className="space-y-1">{c.documents.map((d: any) => (
                <li key={d.id} className="flex items-center gap-2"><Badge variant="outline">{d.kind}</Badge>
                  <button className="underline" onClick={() => open(d.id)}>{d.label}</button>
                  <span className="text-xs text-muted-foreground">{Math.ceil(d.sizeBytes / 1024)} KB · {fmt(d.createdAt)}</span></li>
              ))}</ul>
              {c.filesPurgedAt && <p className="text-xs text-muted-foreground">Files were deleted on {fmt(c.filesPurgedAt)} (retention policy).</p>}
              <div className="mt-2 flex gap-2">
                <Input className="h-9" placeholder="Reviewed document name" value={docLabel} onChange={(e) => setDocLabel(e.target.value)} />
                <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && uploadReviewed(e.target.files[0])} />
                <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4 mr-1" />}Send reviewed file</Button>
              </div>
            </div>

            <div>
              <p className="font-semibold mb-1">Messages</p>
              <ul className="space-y-1 max-h-64 overflow-y-auto">{c.messages.map((m: any) => (
                <li key={m.id} className={`rounded p-2 ${m.author === "staff" ? "bg-primary/10" : m.author === "customer" ? "bg-muted" : "text-xs text-muted-foreground"}`}>
                  <span className="text-[11px] font-medium">{m.author} · {fmt(m.createdAt)}</span><p className="whitespace-pre-wrap">{m.body}</p>
                </li>
              ))}</ul>
              <Textarea className="mt-2" rows={3} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message to the customer (shown on their case page)" />
              <Button size="sm" className="mt-1" disabled={!msg.trim() || send.isPending} onClick={() => send.mutate()}>Send message</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
