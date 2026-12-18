/**
 * /visit-visas/my-cases and /visit-visas/my-cases/:id — customer dashboard (2026-12-18).
 * Purchased services, progress, private document upload, messages from our
 * team, reviewed-document downloads (60-second signed links) and payments.
 */
import { useRef, useState } from "react";
import { Link, useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Circle, Download, FileText, Loader2, Lock, MessageSquare, Trash2, Upload } from "lucide-react";
import { usePageSeo } from "@/hooks/use-page-seo";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, fetchCsrfToken, queryClient } from "@/lib/queryClient";
import {
  ASSISTANCE_SERVICES, CASE_STATUS_DISCLAIMER, CASE_STATUS_LABEL, CASE_STEPS, FILE_RETENTION_DAYS_AFTER_CLOSE, PAYMENT_STATE_LABEL, UPLOAD_CONSENT_TEXT, UPLOAD_MAX_BYTES,
  type AssistanceSlug, type CaseStatus, type PaymentState,
} from "@shared/visit-visa-facts";

interface CaseRow {
  id: string; reference: string; serviceSlug: AssistanceSlug; serviceName: string | null; status: CaseStatus;
  destination: { name: string; slug: string; flag: string } | null;
  payment: { orderId: string; amount: number | null; currency: string; status: string; state: PaymentState; method: string | null; paidAt: string | null; paid: boolean };
  consent: { termsVersion: string; acceptedAt: string } | null;
  uploadConsentAt: string | null;
  guidanceReady: boolean; createdAt: string; updatedAt: string; unreadMessages?: number;
}
interface CaseDetail extends CaseRow {
  messages: { id: string; author: "customer" | "staff" | "system"; body: string; createdAt: string }[];
  documents: { id: string; kind: "supporting" | "reviewed"; uploadedBy: string; label: string; purpose: string | null; mimeType: string; sizeBytes: number; createdAt: string }[];
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const kes = (n: number | null) => (n == null ? "—" : `KES ${Number(n).toLocaleString("en-KE")}`);
const serviceTitle = (s: AssistanceSlug, fallback?: string | null) => ASSISTANCE_SERVICES[s]?.title ?? fallback ?? s;

function SignInGate() {
  return (
    <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
      <Lock className="h-10 w-10 mx-auto text-primary" aria-hidden />
      <h1 className="text-xl font-bold">Sign in to see your visa requests</h1>
      <p className="text-sm text-muted-foreground">Your cases, messages and documents are private to your account.</p>
      <a href={`/login?redirect=${encodeURIComponent(window.location.pathname)}`}><Button className="min-h-11">Sign in</Button></a>
    </div>
  );
}

export default function VisitVisaCasesPage() {
  const { id } = useParams<{ id?: string }>();
  usePageSeo({ title: "My visit visa requests", description: "Track your WorkAbroad Hub visit visa assistance.", path: "/visit-visas/my-cases", noIndex: true });
  const { user, isLoading: authLoading } = useAuth() as any;
  if (authLoading) return <div className="max-w-3xl mx-auto p-6"><Skeleton className="h-40" /></div>;
  if (!user) return <SignInGate />;
  return id ? <CaseView id={id} /> : <CaseList />;
}

function CaseList() {
  const { data, isLoading } = useQuery<CaseRow[]>({ queryKey: ["/api/visit-visa-cases"] });
  const paid = (data ?? []).filter((c) => c.payment.paid);
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <Link href="/visit-visas" className="inline-flex items-center gap-1 text-sm text-primary"><ArrowLeft className="h-4 w-4" aria-hidden /> Visit visas</Link>
      <h1 className="text-2xl font-bold">My visit visa requests</h1>
      <p className="text-xs text-muted-foreground" data-testid="vv-status-disclaimer">{CASE_STATUS_DISCLAIMER}</p>
      {isLoading ? <Skeleton className="h-40" /> : !data?.length ? (
        <div className="rounded-xl border p-6 text-center space-y-3">
          <p>You haven't requested any visit visa help yet.</p>
          <Link href="/visit-visas/check"><Button className="min-h-11">Check your eligibility</Button></Link>
        </div>
      ) : (
        <>
          <ul className="space-y-3" data-testid="vv-case-list">
            {data.map((c) => (
              <li key={c.id}>
                <Link href={`/visit-visas/my-cases/${c.id}`} className="block rounded-xl border bg-card p-4 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">{c.destination?.flag} {serviceTitle(c.serviceSlug, c.serviceName)}{c.destination ? ` — ${c.destination.name}` : ""}</span>
                    <Badge variant="outline">{CASE_STATUS_LABEL[c.status]}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Ref {c.reference} · opened {fmt(c.createdAt)} · {c.payment.paid ? `paid ${kes(c.payment.amount)}` : PAYMENT_STATE_LABEL[c.payment.state] ?? "not paid yet"}</p>
                  {!!c.unreadMessages && <p className="mt-1 text-xs font-semibold text-primary"><MessageSquare className="inline h-3 w-3" aria-hidden /> {c.unreadMessages} new message(s)</p>}
                </Link>
              </li>
            ))}
          </ul>
          <section aria-labelledby="pay-h" className="rounded-xl border bg-card p-4">
            <h2 id="pay-h" className="font-semibold mb-2">Payment history</h2>
            {paid.length === 0 ? <p className="text-sm text-muted-foreground">No payments yet.</p> : (
              <table className="w-full text-sm" data-testid="vv-payment-history">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Date</th><th>Service</th><th>Method</th><th className="text-right">Amount</th></tr></thead>
                <tbody>{paid.map((c) => (
                  <tr key={c.id} className="border-t"><td className="py-2">{fmt(c.payment.paidAt)}</td><td>{serviceTitle(c.serviceSlug, c.serviceName)}</td><td>{c.payment.method ?? "—"}</td><td className="text-right">{kes(c.payment.amount)}</td></tr>
                ))}</tbody>
              </table>
            )}
            <p className="mt-2 text-xs text-muted-foreground">These are WorkAbroad Hub service fees. Government visa fees are paid directly to the embassy or visa centre and never appear here.</p>
          </section>
        </>
      )}
    </main>
  );
}

function CaseView({ id }: { id: string }) {
  const { toast } = useToast();
  const key = ["/api/visit-visa-cases", id];
  const { data: c, isLoading, isError } = useQuery<CaseDetail>({ queryKey: key, refetchInterval: 30_000 });
  const [msg, setMsg] = useState("");
  const [label, setLabel] = useState("");
  const [purpose, setPurpose] = useState("Proof of funds");
  const [uploadAgree, setUploadAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const send = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/visit-visa-cases/${id}/messages`, { body: msg })).json(),
    onSuccess: () => { setMsg(""); queryClient.invalidateQueries({ queryKey: key }); },
    onError: () => toast({ title: "Message not sent", variant: "destructive" }),
  });

  async function upload(f: File) {
    if (f.size > UPLOAD_MAX_BYTES) { toast({ title: "File too large", description: "Files must be 10 MB or smaller.", variant: "destructive" }); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("label", label || f.name.replace(/\.[^.]+$/, ""));
      fd.append("purpose", purpose);
      fd.append("file", f);
      const csrf = await fetchCsrfToken();
      const r = await fetch(`/api/visit-visa-cases/${id}/documents`, { method: "POST", body: fd, credentials: "include", headers: csrf ? { "X-CSRF-Token": csrf } : {} });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || "Upload failed");
      setLabel("");
      toast({ title: "Uploaded", description: "Only you and our team can see this file." });
      queryClient.invalidateQueries({ queryKey: key });
    } catch (e: any) {
      toast({ title: "Upload failed", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  async function open(docId: string) {
    try {
      const r = await apiRequest("GET", `/api/visit-visa-cases/${id}/documents/${docId}/link`);
      const { url } = await r.json();
      window.open(url, "_blank", "noopener,noreferrer");
    } catch { toast({ title: "Could not open the file", variant: "destructive" }); }
  }
  async function giveUploadConsent() {
    try { await apiRequest("POST", `/api/visit-visa-cases/${id}/upload-consent`, { accept: true }); queryClient.invalidateQueries({ queryKey: key }); }
    catch { toast({ title: "Could not save your consent", variant: "destructive" }); }
  }
  async function removeAll() {
    if (!window.confirm("Delete ALL documents you uploaded for this request? This can't be undone.")) return;
    try { await apiRequest("DELETE", `/api/visit-visa-cases/${id}/documents`); queryClient.invalidateQueries({ queryKey: key }); toast({ title: "All your uploads were deleted" }); }
    catch { toast({ title: "Could not delete your files", variant: "destructive" }); }
  }
  async function remove(docId: string) {
    if (!window.confirm("Delete this file? This can't be undone.")) return;
    try { await apiRequest("DELETE", `/api/visit-visa-cases/${id}/documents/${docId}`); queryClient.invalidateQueries({ queryKey: key }); }
    catch { toast({ title: "Could not delete the file", variant: "destructive" }); }
  }

  if (isLoading) return <div className="max-w-3xl mx-auto p-6"><Skeleton className="h-64" /></div>;
  if (isError || !c) return <div className="max-w-md mx-auto p-10 text-center space-y-3"><p>We couldn't find that request.</p><Link href="/visit-visas/my-cases"><Button>My requests</Button></Link></div>;

  const stepIdx = CASE_STEPS.indexOf(c.status === "action_needed" || c.status === "in_progress" ? "in_review" : c.status === "closed" ? "completed" : c.status);
  const canUpload = !["awaiting_payment", "closed", "cancelled", "refunded"].includes(c.status);
  const supporting = c.documents.filter((d) => d.kind === "supporting");
  const reviewed = c.documents.filter((d) => d.kind === "reviewed");

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-5" data-testid="vv-case-view">
      <Link href="/visit-visas/my-cases" className="inline-flex items-center gap-1 text-sm text-primary"><ArrowLeft className="h-4 w-4" aria-hidden /> My requests</Link>
      <div>
        <h1 className="text-xl sm:text-2xl font-bold">{c.destination?.flag} {serviceTitle(c.serviceSlug, c.serviceName)}{c.destination ? ` — ${c.destination.name}` : ""}</h1>
        <p className="text-xs text-muted-foreground">Ref {c.reference}</p>
        <p className="mt-1 text-xs text-muted-foreground" data-testid="vv-status-disclaimer">{CASE_STATUS_DISCLAIMER}</p>
      </div>

      {c.status === "action_needed" && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="status">Our team needs something from you — see the latest message below.</p>
      )}

      <section aria-labelledby="prog-h" className="rounded-xl border bg-card p-4">
        <h2 id="prog-h" className="font-semibold mb-3">Progress</h2>
        {c.status === "cancelled" || c.status === "refunded" ? <p className="text-sm">{c.status === "refunded" ? "This request was refunded." : "This request was cancelled."}</p> : (
          <ol className="space-y-2" data-testid="vv-case-progress">
            {CASE_STEPS.map((s, i) => (
              <li key={s} className="flex items-center gap-2 text-sm">
                {i <= stepIdx ? <CheckCircle2 className="h-4 w-4 text-teal-600" aria-hidden /> : <Circle className="h-4 w-4 text-muted-foreground" aria-hidden />}
                <span className={i === stepIdx ? "font-semibold" : i < stepIdx ? "" : "text-muted-foreground"}>{CASE_STATUS_LABEL[s]}</span>
              </li>
            ))}
          </ol>
        )}
        {c.status === "awaiting_payment" && (
          <Link href={`/services/order/${c.serviceSlug}?order=${encodeURIComponent(c.payment.orderId)}`}><Button className="mt-3 min-h-11">Complete payment</Button></Link>
        )}
        {c.guidanceReady && (
          <Link href="/my-documents"><Button variant="outline" className="mt-3 min-h-11"><Download className="h-4 w-4 mr-1" aria-hidden /> Download your guidance pack</Button></Link>
        )}
      </section>

      <section aria-labelledby="docs-h" className="rounded-xl border bg-card p-4 space-y-3">
        <h2 id="docs-h" className="font-semibold flex items-center gap-2"><Lock className="h-4 w-4" aria-hidden /> Documents</h2>
        <p className="text-xs text-muted-foreground">
          Private: only you and our team can open these, through links that expire after 60 seconds. Files are deleted {FILE_RETENTION_DAYS_AFTER_CLOSE} days after your request is closed.
          PDF, JPG, PNG or WEBP, up to 10 MB each. Never upload fake or edited documents.
        </p>
        {reviewed.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold mb-1">From our team</h3>
            <ul className="space-y-1" data-testid="vv-reviewed-docs">
              {reviewed.map((d) => (
                <li key={d.id}><button onClick={() => open(d.id)} className="inline-flex items-center gap-2 text-sm text-primary underline min-h-11"><Download className="h-4 w-4" aria-hidden />{d.label}</button></li>
              ))}
            </ul>
          </div>
        )}
        <div>
          <h3 className="text-sm font-semibold mb-1">Your uploads</h3>
          {supporting.length === 0 ? <p className="text-sm text-muted-foreground">No files yet.</p> : (
            <ul className="space-y-1">
              {supporting.map((d) => (
                <li key={d.id} className="flex items-center gap-2 text-sm">
                  <FileText className="h-4 w-4 shrink-0" aria-hidden />
                  <button onClick={() => open(d.id)} className="underline text-left min-h-11">{d.label}</button>
                  <span className="text-xs text-muted-foreground">{d.purpose ? `${d.purpose} · ` : ""}{Math.ceil(d.sizeBytes / 1024)} KB</span>
                  {canUpload && <button onClick={() => remove(d.id)} aria-label={`Delete ${d.label}`} className="ml-auto p-2 text-red-700 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Trash2 className="h-4 w-4" /></button>}
                </li>
              ))}
            </ul>
          )}
        </div>
        {canUpload && !c.uploadConsentAt ? (
          <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm space-y-2" data-testid="vv-upload-consent">
            <p className="font-medium">Before you upload</p>
            <p>We only need documents that the official checklist asks for, so our team can check them for your request (for example: passport data page, bank statements, employer letter, bookings). Uploading is optional unless you bought a document review.</p>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={uploadAgree} onChange={(e) => setUploadAgree(e.target.checked)} data-testid="checkbox-vv-upload-consent" /><span>{UPLOAD_CONSENT_TEXT}</span></label>
            <Button size="sm" disabled={!uploadAgree} onClick={giveUploadConsent} className="min-h-11">Continue to upload</Button>
          </div>
        ) : canUpload ? (
          <div className="flex flex-col sm:flex-row gap-2">
            <select value={purpose} onChange={(e) => setPurpose(e.target.value)} aria-label="Why are you uploading this?" className="h-11 rounded-md border border-input bg-background px-2 text-sm">
              {["Passport data page", "Proof of funds", "Employment / business / study evidence", "Travel itinerary or bookings", "Invitation or host documents", "Travel insurance", "Ties to Kenya", "Other (explain in a message)"].map((x) => <option key={x}>{x}</option>)}
            </select>
            <Input placeholder="What is it? e.g. Bank statement (3 months)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Document name" className="h-11" />
            <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} data-testid="vv-upload-input" />
            <Button onClick={() => fileRef.current?.click()} disabled={busy} className="min-h-11" data-testid="vv-upload-btn">
              {busy ? <Loader2 className="h-4 w-4 animate-spin mr-1" aria-hidden /> : <Upload className="h-4 w-4 mr-1" aria-hidden />} Upload
            </Button>
          </div>
        ) : c.status === "awaiting_payment" ? <p className="text-sm text-muted-foreground">You can upload once your payment is confirmed.</p> : null}
        {supporting.length > 0 && (
          <Button variant="outline" size="sm" onClick={removeAll} className="min-h-11 text-red-700" data-testid="vv-delete-all">Delete all my uploads</Button>
        )}
      </section>

      <section aria-labelledby="msg-h" className="rounded-xl border bg-card p-4 space-y-3">
        <h2 id="msg-h" className="font-semibold flex items-center gap-2"><MessageSquare className="h-4 w-4" aria-hidden /> Messages</h2>
        <ul className="space-y-2" data-testid="vv-messages">
          {c.messages.map((m) => (
            <li key={m.id} className={`rounded-lg p-3 text-sm ${m.author === "customer" ? "bg-primary/10 ml-8" : m.author === "staff" ? "bg-muted mr-8" : "bg-slate-50 text-muted-foreground text-xs"}`}>
              <p className="text-[11px] font-medium mb-0.5">{m.author === "customer" ? "You" : m.author === "staff" ? "WorkAbroad Hub team" : "Update"} · {fmt(m.createdAt)}</p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ul>
        {c.status !== "cancelled" && (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (msg.trim()) send.mutate(); }}>
            <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={2000} rows={3} placeholder="Write to our team. Don't type passport or bank numbers here — upload documents instead." aria-label="Message to our team" />
            <Button type="submit" disabled={send.isPending || !msg.trim()} className="min-h-11">Send</Button>
          </form>
        )}
      </section>

      <section className="rounded-xl border bg-card p-4 text-sm space-y-1">
        <h2 className="font-semibold">Receipt</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5" data-testid="vv-receipt">
          <dt className="text-muted-foreground">Reference</dt><dd>{c.reference}</dd>
          <dt className="text-muted-foreground">Service</dt><dd>{serviceTitle(c.serviceSlug, c.serviceName)}</dd>
          <dt className="text-muted-foreground">Payment</dt><dd>{PAYMENT_STATE_LABEL[c.payment.state]}{c.payment.paid ? ` — ${kes(c.payment.amount)}${c.payment.method ? ` by ${c.payment.method}` : ""} on ${fmt(c.payment.paidAt)}` : ""}</dd>
          {c.consent && <><dt className="text-muted-foreground">Terms accepted</dt><dd>{c.consent.termsVersion} on {fmt(c.consent.acceptedAt)}</dd></>}
        </dl>
        <p className="text-xs text-muted-foreground">This is WorkAbroad Hub's service fee. Government visa fees are paid directly to the embassy or visa centre. No one can guarantee a visa.</p>
      </section>
    </main>
  );
}
