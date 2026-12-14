/**
 * Scam Wall — full report page (2026-12-15 redesign). /scam-wall/:id
 *
 * Shows one published report (public fields only), the disclaimer, share
 * buttons, existing community comments, and a dispute form that uses the
 * existing POST /api/agency-appeals flow (moderated by admins).
 */
import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link, useRoute } from "wouter";
import { ArrowLeft, Share2, Copy, MessageCircle, Scale, Paperclip, Send, CheckCircle2 } from "lucide-react";
import { usePageSeo } from "@/hooks/use-page-seo";
import { fetchCsrfToken } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { VERIFICATION_LABELS, type PublicScamCard } from "@shared/scam-wall";
import { ScamSiteNav, ScamSubNav, VerificationPill, LossBadge, formatDate, SCAM_WALL_DISCLAIMER } from "@/components/scam-wall-ui";

type Detail = PublicScamCard & { description: string; jobApplied: string | null; employerName: string | null; evidenceCount: number };

async function postJson(url: string, body: unknown) {
  const csrf = await fetchCsrfToken();
  const r = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": csrf } : {}) },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.message || "Something went wrong. Please try again.");
  return j;
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  if (value == null || value === "") return null;
  return (
    <div className="rounded-lg border border-white/10 bg-[#11141b] px-3 py-2.5">
      <dt className="text-[11px] uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-100">{value}</dd>
    </div>
  );
}

function Comments({ id }: { id: string }) {
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const { data, refetch } = useQuery<{ comments: { id: string; authorName: string | null; content: string; createdAt: string }[] }>({
    queryKey: ["/api/scam-wall", id, "comments"],
    queryFn: () => fetch(`/api/scam-wall/${id}/comments`).then((r) => r.json()),
  });
  const add = useMutation({
    mutationFn: () => postJson(`/api/scam-wall/${id}/comment`, { content: text.trim(), authorName: name.trim() || "Anonymous" }),
    onSuccess: () => { setText(""); refetch(); toast({ title: "Comment posted" }); },
    onError: (e: any) => toast({ title: "Couldn't post comment", description: e?.message, variant: "destructive" }),
  });
  const list = data?.comments ?? [];
  return (
    <section className="mt-6 rounded-xl border border-white/10 bg-[#13161d] p-4" aria-labelledby="sw-comments">
      <h2 id="sw-comments" className="flex items-center gap-2 text-sm font-semibold text-white"><MessageCircle className="h-4 w-4 text-slate-400" /> Community comments ({list.length})</h2>
      <ul className="mt-3 space-y-3">
        {list.length === 0 && <li className="text-sm text-slate-500">No comments yet. Had a similar experience? Share it below.</li>}
        {list.map((c) => (
          <li key={c.id} className="text-sm">
            <p className="font-semibold text-slate-200">{c.authorName || "Anonymous"} <span className="font-normal text-slate-500">· {formatDate(c.createdAt)}</span></p>
            <p className="text-slate-400">{c.content}</p>
          </li>
        ))}
      </ul>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-[180px_1fr_auto]">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder="Your name (optional)" className="h-10 rounded-lg border border-white/10 bg-[#0d1016] px-3 text-sm text-white placeholder:text-slate-500" />
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Add a comment…" className="h-10 min-w-0 rounded-lg border border-white/10 bg-[#0d1016] px-3 text-sm text-white placeholder:text-slate-500" />
        <button onClick={() => add.mutate()} disabled={text.trim().length < 3 || add.isPending} className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40">
          <Send className="h-4 w-4" /> Post
        </button>
      </div>
    </section>
  );
}

function DisputeForm({ report }: { report: Detail }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [form, setForm] = useState({ claimantName: "", claimantEmail: "", claimantPhone: "", claimantRole: "", responseText: "" });
  const send = useMutation({
    mutationFn: () => postJson("/api/agency-appeals", { reportId: report.id, ...form }),
    onSuccess: () => setDone(true),
  });
  const up = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const inputCls = "h-10 w-full rounded-lg border border-white/10 bg-[#0d1016] px-3 text-sm text-white placeholder:text-slate-500";
  return (
    <section className="mt-6 rounded-xl border border-amber-400/25 bg-amber-400/[0.04] p-4" aria-labelledby="sw-dispute">
      <h2 id="sw-dispute" className="flex items-center gap-2 text-sm font-semibold text-amber-200"><Scale className="h-4 w-4" /> Is this report about you, and inaccurate?</h2>
      <p className="mt-1 text-sm text-slate-400">The named person or organisation can submit a response. Our moderators review it and may mark the report as disputed, correct it or remove it.</p>
      {done ? (
        <p className="mt-3 inline-flex items-center gap-2 text-sm text-emerald-300"><CheckCircle2 className="h-4 w-4" /> Thank you — your response was received and will be reviewed.</p>
      ) : !open ? (
        <button onClick={() => setOpen(true)} className="mt-3 rounded-lg border border-amber-400/50 px-4 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-400/10" data-testid="sw-dispute-open">Dispute this report</button>
      ) : (
        <form className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
          <input required value={form.claimantName} onChange={up("claimantName")} placeholder="Your full name" className={inputCls} />
          <input required type="email" value={form.claimantEmail} onChange={up("claimantEmail")} placeholder="Email" className={inputCls} />
          <input value={form.claimantPhone} onChange={up("claimantPhone")} placeholder="Phone (optional)" className={inputCls} />
          <select value={form.claimantRole} onChange={up("claimantRole")} className={inputCls}>
            <option value="">Your role</option>
            <option value="owner">Owner / director</option>
            <option value="employee">Employee</option>
            <option value="legal">Legal representative</option>
            <option value="named_individual">The person named</option>
          </select>
          <textarea required minLength={20} value={form.responseText} onChange={up("responseText")} rows={4} placeholder="What is inaccurate, and what evidence can you share?" className="w-full rounded-lg border border-white/10 bg-[#0d1016] px-3 py-2 text-sm text-white placeholder:text-slate-500 sm:col-span-2" />
          {send.isError && <p className="text-sm text-red-300 sm:col-span-2">{(send.error as Error)?.message}</p>}
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={send.isPending} className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400 disabled:opacity-50">Send response</button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-white/10 px-4 py-2 text-sm text-slate-300">Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

export default function ScamWallReport() {
  const [, params] = useRoute("/scam-wall/:id");
  const id = params?.id ?? "";
  const { toast } = useToast();
  const { data, isLoading, isError } = useQuery<{ ok: boolean; report: Detail }>({
    queryKey: ["/api/scam-wall/reports", id],
    queryFn: async () => {
      const r = await fetch(`/api/scam-wall/reports/${encodeURIComponent(id)}`);
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    },
    enabled: Boolean(id),
    retry: false,
  });
  const r = data?.report;

  usePageSeo({
    title: r ? `${r.agencyName} — Scam report ${r.ref} | WorkAbroad Hub Scam Wall` : "Scam report | WorkAbroad Hub Scam Wall",
    description: r ? r.summary.slice(0, 150) : "A report published on the WorkAbroad Hub Scam Wall.",
    path: `/scam-wall/${id}`,
  });

  // Existing view counter (best-effort).
  useEffect(() => { if (r?.id) fetch(`/api/scam-wall/${r.id}/view`, { method: "POST" }).catch(() => {}); }, [r?.id]);

  const url = typeof window !== "undefined" ? window.location.href : "";
  const shareText = r ? `⚠️ Scam alert: ${r.agencyName}${r.amountLost ? ` — ${r.currency} ${r.amountLost.toLocaleString("en-KE")} reported lost` : ""}. Check before you pay: ${url}` : "";

  return (
    <div className="min-h-screen bg-[#0a0c10] text-slate-100" data-testid="scam-report-page">
      <ScamSiteNav />
      <ScamSubNav active="/scam-wall" />
      <main className="mx-auto max-w-3xl px-3 pb-12 pt-4 sm:px-6">
        <Link href="/scam-wall" className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" /> All reports</Link>

        {isLoading ? (
          <div className="mt-4 h-64 animate-pulse rounded-xl border border-white/5 bg-[#13161d]" />
        ) : isError || !r ? (
          <div className="mt-4 rounded-xl border border-white/10 bg-[#13161d] p-8 text-center">
            <p className="font-semibold text-white">This report isn't available.</p>
            <p className="mt-1 text-sm text-slate-400">It may have been removed after review.</p>
          </div>
        ) : (
          <>
            <article className="mt-4 rounded-xl border border-white/10 bg-[#13161d] p-5" data-testid="scam-report">
              <div className="flex flex-wrap items-center gap-2">
                <VerificationPill status={r.verification} />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-red-400">{r.categoryLabel}</span>
                <span className="ml-auto text-[11px] text-slate-500">Ref {r.ref}</span>
              </div>
              <h1 className="mt-2 break-words text-2xl font-extrabold uppercase tracking-wide text-white">{r.agencyName}</h1>
              <div className="mt-3"><LossBadge amount={r.amountLost} currency={r.currency} size="lg" /></div>
              <p className="mt-4 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-slate-300">{r.description}</p>

              <dl className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Fact label="Reported individual / agency" value={r.agencyName} />
                <Fact label="Employer named" value={r.employerName} />
                <Fact label="Job offered" value={r.jobApplied} />
                <Fact label="Destination country" value={r.destinationCountry} />
                <Fact label="Reporter's country" value={r.country} />
                <Fact label="Date of incident" value={r.incidentDate ? formatDate(r.incidentDate) : "Not given"} />
                <Fact label="Date reported" value={formatDate(r.createdAt)} />
                <Fact label="Status" value={VERIFICATION_LABELS[r.verification]} />
              </dl>

              <p className="mt-4 inline-flex items-center gap-2 text-[12.5px] text-slate-400">
                <Paperclip className="h-4 w-4" aria-hidden="true" />
                {r.evidenceCount > 0
                  ? `${r.evidenceCount} piece${r.evidenceCount === 1 ? "" : "s"} of evidence submitted to moderators (kept private to protect the people in them).`
                  : "No evidence files were attached to this report."}
              </p>

              <div className="mt-5 flex flex-wrap gap-2 border-t border-white/10 pt-4">
                <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-[#1f7a4d] px-3 py-2 text-sm font-semibold text-white hover:bg-[#23905a]">
                  <Share2 className="h-4 w-4" /> Warn others on WhatsApp
                </a>
                <button onClick={() => { navigator.clipboard?.writeText(url).then(() => toast({ title: "Link copied" })).catch(() => {}); }} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-sm text-slate-200 hover:bg-white/5">
                  <Copy className="h-4 w-4" /> Copy link
                </button>
              </div>
            </article>

            <p className="mt-4 rounded-lg border border-white/10 bg-[#0f1218] p-3 text-[12px] leading-relaxed text-slate-400" data-testid="scam-report-disclaimer">
              {SCAM_WALL_DISCLAIMER}
            </p>

            <DisputeForm report={r} />
            <Comments id={r.id} />
          </>
        )}
      </main>
    </div>
  );
}
