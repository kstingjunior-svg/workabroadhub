/**
 * "Write from Scratch" — AI document generator.
 *
 * Fills the gap in the tools suite: every other AI tool forces the user to
 * upload something first. This one lets them start from zero: fill a short
 * form describing themselves, pay KES 300 (everyone, incl. plan members), get a
 * downloadable Word + PDF document.
 *
 * v1 documents: CV, cover letter, recruitment CV (Kenyan-agency Gulf format),
 * reference letter.
 *
 * States (finite-state UI):
 *   pick     — user chooses which doc type
 *   fill     — user fills the form for that type
 *   paying   — waiting for M-Pesa STK confirmation (free users only)
 *   generating — server is running the AI
 *   result   — body rendered, download buttons available
 *   error    — something failed; recover buttons shown
 */

import { neutralDocName } from "@/lib/doc-filename";
import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { triggerDownload } from "@/components/delivery-banner";
import { apiRequest } from "@/lib/queryClient";
import { SeoHead } from "@/components/seo-head";
import { AiDisclaimer } from "@/components/ai-disclaimer";
import { JobIntelligencePanel, JobMatchReportCard, CvEditor, type ConfirmedAnswer, type JobMatchReport } from "@/components/job-intelligence";
import {
  ArrowLeft,
  FileText,
  Mail,
  Briefcase,
  UserCheck,
  Loader2,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Target,
  CircleDashed,
  XCircle,
} from "lucide-react";

// ─── Types ──────────────────────────────────────────────────────────────────

type DocType = "cv" | "cover_letter" | "recruitment_cv" | "reference_letter";

type UiState = "pick" | "fill" | "paying" | "generating" | "result" | "error";

interface DocTypeMeta {
  key: DocType;
  title: string;
  blurb: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
}

const DOC_TYPES: DocTypeMeta[] = [
  {
    key: "cv",
    title: "CV / Resume",
    blurb: "One-page ATS-friendly CV built from your name, role, and years of experience.",
    icon: FileText,
    color: "text-primary",
  },
  {
    key: "cover_letter",
    title: "Cover Letter",
    blurb: "Job-specific letter addressed to a real employer, in Kenyan English.",
    icon: Mail,
    color: "text-emerald-600",
  },
  {
    key: "recruitment_cv",
    title: "Recruitment CV",
    blurb: "Gulf/Saudi format with the Personal Data block Kenyan agencies expect.",
    icon: Briefcase,
    color: "text-amber-600",
  },
  {
    key: "reference_letter",
    title: "Reference Letter",
    blurb: "Employer-style letter of recommendation for domestic-worker / hospitality routes.",
    icon: UserCheck,
    color: "text-purple-600",
  },
];

const PRICE_KES = 300;
/** 2026-11: re-use a CV you already paid for, tailored to another job. */
const RETAILOR_PRICE_KES = 100;
const TAILORABLE: DocType[] = ["cv", "recruitment_cv", "cover_letter"];

interface MatchReport {
  jobTitle: string | null; employer: string | null; location: string | null;
  requirements: { requirement: string; importance: "must" | "nice"; status: "met" | "partly" | "not_shown"; evidence: string | null; tip: string | null }[];
  covered: number; partly: number; total: number; summary: string;
}

// ─── Component ──────────────────────────────────────────────────────────────

export default function WriteFromScratchPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();

  const [state, setState] = useState<UiState>("pick");
  const [docType, setDocType] = useState<DocType | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [phone, setPhone] = useState("");
  // Set when the server responds { needsPhone: true } — flips the form into
  // "please give us a phone" mode so the user has something actionable to do.
  const [needsPhone, setNeedsPhone] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  // 2026-12-22: evidence-based Job Match Report for job-tailored CVs.
  const [matchReport, setMatchReport] = useState<JobMatchReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // 2026-07 recovery bonus: fetch the user's recent drafts so the pick view
  // can offer a one-tap "Resume" for anything paid-but-not-downloaded. Only
  // runs for logged-in users; guests get an empty list from the server.
  const { data: myDraftsData } = useQuery<{
    drafts: Array<{
      id: string;
      doc_type: DocType;
      status: "pending_payment" | "paid" | "generated" | "failed" | "refunded";
      has_body: boolean;
      error_message: string | null;
      created_at: string;
      generated_at: string | null;
    }>;
    count: number;
  }>({
    queryKey: ["/api/write-from-scratch/mine"],
    enabled: !!user,
    // Fresh enough to catch a just-finished generation from another tab, cheap
    // enough not to hammer the server on every focus.
    staleTime: 30_000,
  });

  // 2026-07 recovery: on page mount, if the URL carries ?draftId=… restore
  // whatever the server has for that draft — the user's internet dropped
  // mid-generation, or they refreshed, or they came back later. Nobody
  // loses their paid document again.
  //
  // Resume rules:
  //   status = generated → jump straight to result state, load body
  //   status = paid       → fire runGeneration so they get their doc now
  //   status = pending_payment → show the payment-waiting screen again;
  //     the existing 4-second poll picks up when M-Pesa confirms
  //   status = failed     → put them into the error state with a retry
  // 2026-11-29 (dashboard redesign): /tools/write-from-scratch?type=cover_letter
  // (or cv) opens that document's form directly — "Create My Cover Letter" and
  // "Create My CV" on the dashboard skip the picker. Ignored when resuming a draft.
  // 2026-11-30 (CV conversion brief, Part 6): "Complete your job application
  // package" after a CV Revamp opens ?type=cover_letter&fromOrder=<id> — the
  // form is pre-filled from the revamped CV so the customer only adds the job.
  const [sourceOrderId, setSourceOrderId] = useState<string | null>(null);
  const [prefilling, setPrefilling] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("draftId")) return;
    const t = url.searchParams.get("type");
    if (t === "cv" || t === "cover_letter" || t === "recruitment_cv" || t === "reference_letter") {
      setDocType(t);
      setForm({});
      setState("fill");
    }
    const fromOrder = url.searchParams.get("fromOrder");
    if (t === "cover_letter" && fromOrder && /^[0-9a-f-]{36}$/i.test(fromOrder)) {
      setSourceOrderId(fromOrder);
      let token = "";
      try { token = sessionStorage.getItem(`wah_cl_prefill:${fromOrder}`) || localStorage.getItem(`wah_download_token:${fromOrder}`) || ""; } catch { /* ignore */ }
      setPrefilling(true);
      fetch(`/api/cv-funnel/cover-letter-prefill?orderId=${encodeURIComponent(fromOrder)}${token ? `&token=${encodeURIComponent(token)}` : ""}`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (j?.fields && typeof j.fields === "object") setForm((prev) => ({ ...j.fields, ...prev })); })
        .catch(() => {})
        .finally(() => setPrefilling(false));
    }
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("draftId");
    if (!id) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/write-from-scratch/${id}/body`);
        if (!res.ok) return;
        const j = await res.json();
        if (cancelled) return;

        // Restore the doctype so the header + result-view meta look right.
        if (j.docType && DOC_TYPES.some((d) => d.key === j.docType)) {
          setDocType(j.docType);
        }
        setDraftId(id);

        if (j.status === "generated" && j.body) {
          setBody(j.body);
          setState("result");
        } else if (j.status === "paid") {
          setState("generating");
          runGeneration(id);
        } else if (j.status === "pending_payment") {
          setState("paying");
        } else if (j.status === "failed") {
          setErrorMsg(j.error ?? "Generation didn't complete last time. Try again.");
          setState("error");
        }
      } catch {
        // Silent — the user can pick a new doc if the resume fetch fails
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the URL in sync with the current draftId so a refresh keeps working.
  useEffect(() => {
    if (!draftId) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("draftId") === draftId) return;
    url.searchParams.set("draftId", draftId);
    // Replace (not push) so the back button skips through the state changes.
    window.history.replaceState({}, "", url.toString());
  }, [draftId]);

  const meta = useMemo(() => DOC_TYPES.find((d) => d.key === docType) ?? null, [docType]);

  // Load the Job Match Report (if this document was tailored to a job) whenever a result is shown.
  useEffect(() => {
    if (state !== "result" || !draftId) return;
    let off = false;
    fetch(`/api/write-from-scratch/${draftId}/body`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!off) setMatchReport(j?.matchReport ?? null); })
      .catch(() => {});
    return () => { off = true; };
  }, [state, draftId]);

  // Poll payment status while we're waiting for M-Pesa
  useEffect(() => {
    if (state !== "paying" || !draftId) return;
    let stopped = false;

    const tick = async () => {
      try {
        const res = await fetch(`/api/write-from-scratch/${draftId}/status`);
        const j = await res.json();
        if (stopped) return;
        if (j.status === "paid") {
          setState("generating");
          runGeneration(draftId);
        } else if (j.status === "generated" && j.hasBody) {
          // Server auto-generated after payment — fetch THIS draft's body
          // (important for "tailor for another job": the old CV is still on screen).
          try {
            const b = await fetch(`/api/write-from-scratch/${draftId}/body`).then((r) => r.json());
            if (!stopped && b?.body) setBody(b.body);
          } catch { /* keep polling */ return; }
          if (!stopped) setState("result");
        } else if (j.status === "failed") {
          setErrorMsg(j.error ?? "The document could not be generated.");
          setState("error");
        }
      } catch {
        // Silent — will retry next tick
      }
    };
    pollingRef.current = setInterval(tick, 4000);
    return () => {
      stopped = true;
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, draftId]);

  // ─── Actions ──────────────────────────────────────────────────────────────

  const pickDoc = (t: DocType) => {
    setDocType(t);
    setForm({});
    setState("fill");
    setErrorMsg(null);
  };

  const startPaymentOrGeneration = async () => {
    if (!docType) return;
    const missing = requiredFields(docType).find((f) => !(form[f] ?? "").trim());
    if (missing) {
      toast({
        title: "Please fill this in",
        description: `"${labelFor(missing)}" is required.`,
        variant: "destructive",
      });
      return;
    }

    setErrorMsg(null);

    try {
      const res = await apiRequest("POST", "/api/write-from-scratch/init", {
        docType,
        input: buildInput(docType, form),
        // Only send an explicit phone if the user typed one in the fallback
        // input (guest users, or logged-in users overriding). If empty, the
        // server auto-uses their registered phone from users.phone.
        phone: phone.trim() || undefined,
        sourceOrderId: sourceOrderId ?? undefined,
      });
      const j = await res.json();

      if (!res.ok) {
        // If the server told us it needs a phone (no phone on file, guest
        // user, whatever) — flip the UI into "collect phone" mode instead of
        // just toasting an error the user can't act on.
        if (j.notKenyanPhone) {
          setNeedsPhone(true);
          toast({
            title: "M-Pesa needs a Kenyan number",
            description: j.error,
            variant: "destructive",
          });
          return;
        }
        if (j.needsPhone) {
          setNeedsPhone(true);
          toast({
            title: "Please enter your M-Pesa phone",
            description: "We couldn't find a phone on file — add one below and try again.",
            variant: "destructive",
          });
          return;
        }
        toast({
          title: "Could not start",
          description: j.error ?? "Please try again.",
          variant: "destructive",
        });
        return;
      }

      setDraftId(j.draftId);

      {
        // Payment mode — everyone pays KES 300. STK prompt is on the way.
        setState("paying");
        toast({
          title: "Check your phone",
          description: "M-Pesa prompt has been sent. Enter your PIN to complete payment.",
        });
      }
    } catch (err: any) {
      toast({
        title: "Something went wrong",
        description: err?.message ?? "Please try again.",
        variant: "destructive",
      });
    }
  };

  // ── PAYPAL FLOW (any country) ────────────────────────────────────────────
  // Users outside Kenya (Zim, Tanzania, SA, Egypt, etc.) don't have M-Pesa.
  // This calls the backend paypal-init endpoint, redirects to PayPal, and
  // captures on return. Matches the M-Pesa flow's UX.
  const startPayPalPayment = async () => {
    if (!docType) return;
    const missing = requiredFields(docType).find((f) => !(form[f] ?? "").trim());
    if (missing) {
      toast({
        title: "Please fill this in",
        description: `"${labelFor(missing)}" is required.`,
        variant: "destructive",
      });
      return;
    }
    setErrorMsg(null);
    try {
      const res = await apiRequest("POST", "/api/write-from-scratch/paypal-init", {
        docType,
        input: buildInput(docType, form),
        sourceOrderId: sourceOrderId ?? undefined,
      });
      const j = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not start PayPal payment",
          description: j?.error ?? "Please try again or use M-Pesa.",
          variant: "destructive",
        });
        return;
      }
      // Pro user got the doc free — no payment needed
      if (j.status === "paid" && !j.approvalUrl) {
        setDraftId(j.draftId);
        toast({ title: "Included with your Pro plan", description: "Starting generation…" });
        runGeneration(j.draftId);
        return;
      }
      // Otherwise: redirect to PayPal
      if (!j.approvalUrl) {
        toast({
          title: "PayPal did not return an approval URL",
          description: "Please try again or use M-Pesa.",
          variant: "destructive",
        });
        return;
      }
      // Persist the draftId so the return handler can capture + generate
      try { sessionStorage.setItem("wfs:paypalDraftId", j.draftId); } catch {}
      window.location.href = j.approvalUrl;
    } catch (err: any) {
      toast({
        title: "Something went wrong",
        description: err?.message ?? "Please try again.",
        variant: "destructive",
      });
    }
  };

  // On mount: handle return from PayPal — capture + start generation.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("paypalReturn") !== "1") return;
    const paypalOrderId = params.get("token") || params.get("paymentId");
    if (!paypalOrderId) return;
    let draftFromSession: string | null = null;
    try { draftFromSession = sessionStorage.getItem("wfs:paypalDraftId"); } catch {}
    if (!draftFromSession) return;

    (async () => {
      try {
        const res = await apiRequest("POST", `/api/write-from-scratch/${draftFromSession}/paypal-capture`, {
          paypalOrderId,
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j?.error || "PayPal capture failed");
        setDraftId(draftFromSession);
        toast({
          title: "PayPal payment received",
          description: "Starting generation now…",
        });
        try { sessionStorage.removeItem("wfs:paypalDraftId"); } catch {}
        // Clean URL
        window.history.replaceState({}, "", window.location.pathname);
        runGeneration(draftFromSession);
      } catch (err: any) {
        toast({
          title: "PayPal capture failed",
          description: err?.message ?? "Please try again.",
          variant: "destructive",
        });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runGeneration = async (id: string) => {
    setState("generating");
    try {
      const res = await apiRequest("POST", `/api/write-from-scratch/${id}/generate`, {});
      const j = await res.json();
      if (!res.ok || !j.body) {
        setErrorMsg(j.error ?? "Generation failed.");
        setState("error");
        return;
      }
      setBody(j.body);
      setState("result");
    } catch (err: any) {
      setErrorMsg(err?.message ?? "Generation failed.");
      setState("error");
    }
  };

  // 2026-11: "Tailor for another job" — KES 100, same details, new job description.
  const startRetailor = async (jobDescription: string, via: "mpesa" | "paypal") => {
    if (!draftId) return;
    const parentDraftId = draftId;
    try {
      const res = await apiRequest("POST", via === "mpesa" ? "/api/write-from-scratch/init" : "/api/write-from-scratch/paypal-init", {
        parentDraftId, jobDescription, phone: phone.trim() || undefined,
      });
      const j = await res.json();
      if (!res.ok) {
        if (j.needsPhone) setNeedsPhone(true);
        toast({ title: "Could not start", description: j.error ?? "Please try again.", variant: "destructive" });
        return;
      }
      setDraftId(j.draftId);
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("draftId", j.draftId);
        window.history.replaceState({}, "", url.toString());
      } catch { /* ignore */ }
      if (via === "paypal") {
        if (j.status === "paid" && !j.approvalUrl) { runGeneration(j.draftId); return; }
        if (!j.approvalUrl) { toast({ title: "PayPal did not return a payment link", description: "Please try M-Pesa.", variant: "destructive" }); return; }
        try { sessionStorage.setItem("wfs:paypalDraftId", j.draftId); } catch {}
        window.location.href = j.approvalUrl;
        return;
      }
      setState("paying");
      toast({ title: "Check your phone", description: `M-Pesa prompt for KES ${RETAILOR_PRICE_KES} sent. Enter your PIN.` });
    } catch (err: any) {
      toast({ title: "Something went wrong", description: err?.message ?? "Please try again.", variant: "destructive" });
    }
  };

  const regenerate = async () => {
    if (!draftId) return;
    // We re-run generate; server clears the failed state before retrying.
    await runGeneration(draftId);
  };

  const downloadFile = async (format: "docx" | "pdf") => {
    if (!draftId) return;
    // Mobile-safe: fetch → blob → programmatic save. Never navigates away,
    // so the user keeps their draft on screen after downloading. Works in
    // WhatsApp / FB in-app browsers where window.location.href fails.
    try {
      await triggerDownload(
        `/api/write-from-scratch/${draftId}/download.${format}`,
        neutralDocName(docType, format),
      );
    } catch (e: any) {
      toast({
        title: "Download failed",
        description: e?.message || "Please refresh and try again.",
        variant: "destructive",
      });
    }
  };

  const startOver = () => {
    setState("pick");
    setDocType(null);
    setForm({});
    setPhone("");
    setDraftId(null);
    setBody(null);
    setErrorMsg(null);
    // Clear ?draftId=… so the resume useEffect doesn't ghost-load the
    // previous draft on the next refresh.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("draftId")) {
        url.searchParams.delete("draftId");
        window.history.replaceState({}, "", url.toString());
      }
    } catch { /* ignore */ }
  };

  // ─── Render helpers ──────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Write CV / Cover Letter From Scratch — WorkAbroad Hub"
        description="Generate a professional CV, cover letter, recruitment CV, or reference letter from just a short description of yourself. No upload required. Word + PDF download."
        keywords="write CV from scratch, cover letter generator, recruitment CV, reference letter generator"
        canonical="https://workabroadhub.tech/tools/write-from-scratch"
      />
      <header className="bg-card border-b sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/tools">
              <Button variant="ghost" size="icon" data-testid="button-back-to-tools">
                <ArrowLeft className="h-5 w-5" />
              </Button>
            </Link>
            <div>
              <h1 className="font-bold text-lg" data-testid="page-title">
                Write from Scratch
              </h1>
              <p className="text-xs text-muted-foreground">
                {state === "pick"
                  ? "Choose what to generate"
                  : meta
                  ? meta.title
                  : ""}
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        <AiDisclaimer className="mb-4" />
        {state === "pick" && (
          <PickView
            onPick={pickDoc}
            recentDrafts={myDraftsData?.drafts ?? []}
          />
        )}

        {state === "fill" && meta && sourceOrderId && (
          <div className="mb-4 rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800 p-3 text-sm text-emerald-900 dark:text-emerald-200" data-testid="cover-letter-prefill-banner">
            {prefilling
              ? "Filling this in from your revamped CV…"
              : "We've filled this in from your revamped CV. Check the details, then add the employer and job title."}
          </div>
        )}
        {state === "fill" && meta && (
          <FillView
            meta={meta}
            form={form}
            setForm={setForm}
            phone={phone}
            setPhone={setPhone}
            registeredPhone={(user as any)?.phone ?? null}
            needsPhone={needsPhone}
            onSubmit={startPaymentOrGeneration}
            onSubmitPayPal={startPayPalPayment}
            onBack={() => setState("pick")}
          />
        )}

        {state === "paying" && (
          <>
            <WaitView
              title="Waiting for your payment"
              body="Check your phone and enter your M-Pesa PIN. We'll start generating as soon as the payment is confirmed. Your details are saved."
              spinner
            />
            {draftId && user && <RepayCard draftId={draftId} phone={phone} setPhone={setPhone} />}
          </>
        )}

        {state === "generating" && (
          <WaitView
            title="Generating your document"
            body="This usually takes 10–20 seconds. Please don't close this page."
            spinner
          />
        )}

        {state === "result" && body && meta && (
          <ResultView
            body={body}
            meta={meta}
            canRetailor={!!user && TAILORABLE.includes(meta.key)}
            onRetailor={startRetailor}
            matchInput={form.role ? buildInput(meta.key, form) : null}
            needsPhone={needsPhone || !(user as any)?.phone}
            phone={phone}
            setPhone={setPhone}
            onDownloadDocx={() => downloadFile("docx")}
            onDownloadPdf={() => downloadFile("pdf")}
            onRegenerate={regenerate}
            onStartOver={startOver}
            draftId={draftId}
            matchReport={matchReport}
            onBodySaved={(b, r) => { setBody(b); if (r) setMatchReport(r); }}
          />
        )}

        {state === "error" && (
          <ErrorView
            message={errorMsg ?? "Something went wrong."}
            onRetry={() => (draftId ? regenerate() : startOver())}
            onStartOver={startOver}
          />
        )}
      </main>
    </div>
  );
}

// ─── Pick view — 4 doc-type tiles ───────────────────────────────────────────

interface RecentDraft {
  id: string;
  doc_type: DocType;
  status: "pending_payment" | "paid" | "generated" | "failed" | "refunded";
  has_body: boolean;
  error_message: string | null;
  created_at: string;
  generated_at: string | null;
}

function PickView({
  onPick,
  recentDrafts,
}: {
  onPick: (t: DocType) => void;
  recentDrafts: RecentDraft[];
}) {
  // Show the 5 most recent drafts. Filter out non-actionable ones (refunded).
  // Everything else — generated, paid mid-generation, pending payment,
  // even failed — is worth surfacing because the user might want to resume,
  // retry, or just re-download.
  const visible = (recentDrafts ?? [])
    .filter((d) => d.status !== "refunded")
    .slice(0, 5);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-6">
          <h2 className="font-semibold text-lg mb-1">Start from zero — no upload required</h2>
          <p className="text-sm text-muted-foreground">
            Tell us who you are and what you need. We'll write it. Download as Word or PDF.
            <strong>KES {PRICE_KES}</strong> per document, paid via M-Pesa STK prompt to your
            registered phone.
          </p>
        </CardContent>
      </Card>

      {visible.length > 0 && <RecentDraftsCard drafts={visible} />}

      <div className="grid gap-4 md:grid-cols-2">
        {DOC_TYPES.map((d) => {
          const Icon = d.icon;
          return (
            <Card
              key={d.key}
              className="cursor-pointer hover:shadow-md transition-shadow"
              onClick={() => onPick(d.key)}
              data-testid={`card-doctype-${d.key}`}
            >
              <CardContent className="p-6 flex items-start gap-4">
                <div className="h-12 w-12 rounded-xl bg-muted flex items-center justify-center flex-shrink-0">
                  <Icon className={`h-6 w-6 ${d.color}`} />
                </div>
                <div>
                  <h3 className="font-semibold">{d.title}</h3>
                  <p className="text-sm text-muted-foreground mt-1">{d.blurb}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Recent-drafts widget — shown on the pick view when the user has previous
 * drafts. Each row is a one-tap resume: pushing ?draftId=… to the URL triggers
 * the resume useEffect at the top of the page (line ~112 of this file), which
 * loads the doc's current state and jumps to the right UI (result / generating
 * / paying / error).
 */
function RecentDraftsCard({ drafts }: { drafts: RecentDraft[] }) {
  const statusPill = (d: RecentDraft) => {
    if (d.status === "generated" && d.has_body) {
      return { label: "Ready to download",  color: "text-emerald-700 dark:text-emerald-300", bg: "bg-emerald-50 dark:bg-emerald-950/30" };
    }
    if (d.status === "paid") {
      return { label: "Paid — resume to finish", color: "text-primary dark:text-blue-300", bg: "bg-primary/5 dark:bg-blue-950/30" };
    }
    if (d.status === "pending_payment") {
      return { label: "Saved — finish payment", color: "text-amber-700 dark:text-amber-300", bg: "bg-amber-50 dark:bg-amber-950/30" };
    }
    if (d.status === "failed") {
      return { label: "Failed — retry", color: "text-red-700 dark:text-red-300", bg: "bg-red-50 dark:bg-red-950/30" };
    }
    return { label: d.status, color: "text-muted-foreground", bg: "bg-muted" };
  };

  const resumeHref = (id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("draftId", id);
    return url.pathname + url.search;
  };

  return (
    <Card>
      <CardContent className="p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-sm">Your recent documents</h3>
          <span className="text-[11px] text-muted-foreground">
            Resume any document that didn't finish
          </span>
        </div>
        <ul className="divide-y divide-border rounded-lg border">
          {drafts.map((d) => {
            const meta = DOC_TYPES.find((t) => t.key === d.doc_type);
            const Icon = meta?.icon ?? FileText;
            const pill = statusPill(d);
            const created = new Date(d.created_at);
            const when = isNaN(created.getTime())
              ? ""
              : created.toLocaleString("en-KE", {
                  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
                });
            return (
              <li key={d.id} className="p-3 flex items-center gap-3" data-testid={`recent-draft-${d.id}`}>
                <div className="h-9 w-9 rounded-lg bg-muted flex items-center justify-center flex-shrink-0">
                  <Icon className={`h-4 w-4 ${meta?.color ?? "text-muted-foreground"}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{meta?.title ?? d.doc_type}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{when}</p>
                </div>
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${pill.bg} ${pill.color}`}>
                  {pill.label}
                </span>
                <a
                  href={resumeHref(d.id)}
                  className="text-xs font-semibold text-primary hover:underline"
                  data-testid={`resume-${d.id}`}
                >
                  Resume →
                </a>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

// ─── Fill view — form for the chosen doc type ───────────────────────────────

function FillView({
  meta,
  form,
  setForm,
  phone,
  setPhone,
  registeredPhone,
  needsPhone,
  onSubmit,
  onSubmitPayPal,
  onBack,
}: {
  meta: DocTypeMeta;
  form: Record<string, string>;
  setForm: (next: Record<string, string>) => void;
  phone: string;
  setPhone: (p: string) => void;
  registeredPhone: string | null;
  needsPhone: boolean;
  onSubmit: () => void;
  onSubmitPayPal: () => void;
  onBack: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const fields = fieldsFor(meta.key);

  const set = (name: string, value: string) => setForm({ ...form, [name]: value });

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center flex-shrink-0">
              <meta.icon className={`h-5 w-5 ${meta.color}`} />
            </div>
            <div>
              <h2 className="font-semibold">{meta.title}</h2>
              <p className="text-xs text-muted-foreground">{meta.blurb}</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {fields.filter((f) => f.name !== "jobDescription").map((f) => (
              <div key={f.name} className={f.wide ? "sm:col-span-2" : ""}>
                <Label htmlFor={`field-${f.name}`}>
                  {f.label}
                  {f.required && <span className="text-red-500 ml-0.5">*</span>}
                </Label>
                {f.multiline ? (
                  <Textarea
                    id={`field-${f.name}`}
                    value={form[f.name] ?? ""}
                    onChange={(e) => set(f.name, e.target.value)}
                    placeholder={f.placeholder}
                    rows={3}
                    className="mt-1"
                    data-testid={`input-${f.name}`}
                  />
                ) : (
                  <Input
                    id={`field-${f.name}`}
                    type={f.type ?? "text"}
                    value={form[f.name] ?? ""}
                    onChange={(e) => set(f.name, e.target.value)}
                    placeholder={f.placeholder}
                    className="mt-1"
                    data-testid={`input-${f.name}`}
                  />
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {TAILORABLE.includes(meta.key) && (
        <Card className="border-2 border-emerald-300 dark:border-emerald-800" data-testid="card-tailor">
          <CardContent className="p-6 space-y-3">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-lg bg-emerald-100 dark:bg-emerald-950/40 flex items-center justify-center flex-shrink-0">
                <Target className="h-5 w-5 text-emerald-700" />
              </div>
              <div>
                <h3 className="font-semibold">Tailor it to a specific job <span className="text-xs font-normal text-muted-foreground">(optional, recommended)</span></h3>
                <p className="text-xs text-muted-foreground">Found a job on Indeed, LinkedIn or a company site? Copy the whole job description and paste it here. Your {meta.key === "cover_letter" ? "letter" : "CV"} will be written for that job, using only your real details.</p>
              </div>
            </div>
            <Textarea id="field-jobDescription" value={form.jobDescription ?? ""} onChange={(e) => set("jobDescription", e.target.value)}
              rows={6} maxLength={8000} placeholder="Paste the job description here…" data-testid="input-jobDescription" />
            {(form.jobDescription ?? "").trim().length >= 80 && (form.role ?? "").trim() && (
              <JobIntelligencePanel
                input={buildInput(meta.key, form)}
                jobDescription={(form.jobDescription ?? "").trim()}
                answers={parseAnswers(form.confirmedAnswers)}
                onAnswers={(a) => set("confirmedAnswers", JSON.stringify(a))}
              />
            )}
            {(form.jobDescription ?? "").trim().length >= 80 && !(form.role ?? "").trim() && (
              <p className="text-xs text-muted-foreground">Fill in your target role and skills above to see how well you match.</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Payment card — everyone pays KES 300. If we have a phone on file
          from signup we just tell the user which phone we'll charge; otherwise
          collect one inline. */}
      <Card>
        <CardContent className="p-6 space-y-3">
          <div>
            <h3 className="font-semibold text-sm">Payment</h3>
            <p className="text-xs text-muted-foreground">
              One-off <strong>KES {PRICE_KES}</strong> via M-Pesa. You'll get an STK
              prompt on your phone — enter your PIN to authorise.
            </p>
          </div>

          {registeredPhone && !needsPhone ? (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm" data-testid="registered-phone">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" />
              <span>
                Charging your registered M-Pesa: <strong>{maskPhone(registeredPhone)}</strong>
              </span>
            </div>
          ) : (
            <div>
              <Label htmlFor="field-phone">M-Pesa phone number</Label>
              <Input
                id="field-phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="07XX XXX XXX or 2547XX XXX XXX"
                className="mt-1"
                data-testid="input-phone"
              />
              {needsPhone && (
                <p className="text-xs text-red-600 mt-1">
                  We couldn't find a phone on file for your account. Please enter one.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div className="flex gap-2">
          <Button variant="outline" onClick={onBack} data-testid="button-back">
            Back
          </Button>
          <Button
            className="flex-1 bg-green-600 hover:bg-green-700 text-white"
            onClick={async () => {
              setSubmitting(true);
              try {
                await onSubmit();
              } finally {
                setSubmitting(false);
              }
            }}
            disabled={submitting}
            data-testid="button-submit"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
            ) : null}
            🇰🇪 Pay KES {PRICE_KES} via M-Pesa
          </Button>
        </div>

        <div className="flex items-center gap-3 pt-1">
          <div className="flex-1 h-px bg-border" />
          <span className="text-[11px] text-muted-foreground">or, not in Kenya?</span>
          <div className="flex-1 h-px bg-border" />
        </div>

        <Button
          className="w-full bg-gradient-to-r from-[#0070ba] to-[#003087] hover:from-[#005a99] hover:to-[#00246b] text-white font-bold"
          onClick={async () => {
            setSubmitting(true);
            try {
              await onSubmitPayPal();
            } finally {
              setSubmitting(false);
            }
          }}
          disabled={submitting}
          data-testid="button-submit-paypal"
        >
          🌍 Pay with PayPal (any country)
        </Button>
        <p className="text-[11px] text-center text-muted-foreground -mt-1">
          Works with any Visa, Mastercard, or PayPal balance — no Safaricom line required.
        </p>
      </div>
    </div>
  );
}

/**
 * Mask a phone so we show enough for the user to recognise their own number
 * without leaking it in screenshots or shoulder-surfing. "254712345678"
 * becomes "0712 *** 678"; short/odd formats fall back to the raw string.
 */
function maskPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  let normalised = digits;
  if (normalised.startsWith("254")) normalised = "0" + normalised.slice(3);
  if (normalised.length !== 10) return raw;
  return `${normalised.slice(0, 4)} *** ${normalised.slice(7)}`;
}

// ─── Wait view — used for both paying + generating ──────────────────────────

function WaitView({
  title,
  body,
  spinner,
}: {
  title: string;
  body: string;
  spinner?: boolean;
}) {
  return (
    <Card>
      <CardContent className="p-8 text-center space-y-4">
        {spinner && <Loader2 className="h-10 w-10 text-primary animate-spin mx-auto" />}
        <h2 className="font-semibold text-lg">{title}</h2>
        <p className="text-sm text-muted-foreground max-w-md mx-auto">{body}</p>
      </CardContent>
    </Card>
  );
}

// ─── Result view — preview + download ───────────────────────────────────────

function ResultView({
  body,
  meta,
  canRetailor,
  onRetailor,
  matchInput,
  needsPhone,
  phone,
  setPhone,
  onDownloadDocx,
  onDownloadPdf,
  onRegenerate,
  onStartOver,
  draftId,
  matchReport,
  onBodySaved,
}: {
  body: string;
  meta: DocTypeMeta;
  draftId: string | null;
  matchReport: JobMatchReport | null;
  onBodySaved: (body: string, report: JobMatchReport | null) => void;
  canRetailor: boolean;
  onRetailor: (jobDescription: string, via: "mpesa" | "paypal") => Promise<void>;
  matchInput: any | null;
  needsPhone: boolean;
  phone: string;
  setPhone: (p: string) => void;
  onDownloadDocx: () => void;
  onDownloadPdf: () => void;
  onRegenerate: () => void;
  onStartOver: () => void;
}) {
  return (
    <div className="space-y-4">
      {matchReport && <JobMatchReportCard report={matchReport} />}
      <Card className="bg-emerald-50 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900">
        <CardContent className="p-4 flex items-start gap-3">
          <CheckCircle2 className="h-6 w-6 text-emerald-600 flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-emerald-800 dark:text-emerald-200">
              Your {meta.title.toLowerCase()} is ready
            </p>
            <p className="text-sm text-emerald-700 dark:text-emerald-300">
              Preview below. Download as Word (editable) or PDF (send-ready).
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button onClick={onDownloadDocx} data-testid="button-download-docx">
          <Download className="h-4 w-4 mr-2" /> Download Word
        </Button>
        <Button onClick={onDownloadPdf} variant="secondary" data-testid="button-download-pdf">
          <Download className="h-4 w-4 mr-2" /> Download PDF
        </Button>
        <Button
          variant="outline"
          onClick={onRegenerate}
          data-testid="button-regenerate"
        >
          <RefreshCw className="h-4 w-4 mr-2" /> Regenerate
        </Button>
        <Button variant="ghost" onClick={onStartOver} data-testid="button-start-over">
          Start over
        </Button>
        {draftId && <CvEditor draftId={draftId} body={body} onSaved={onBodySaved} />}
      </div>

      <Card>
        <CardContent className="p-6">
          <pre className="whitespace-pre-wrap text-sm font-sans leading-relaxed" data-testid="text-preview">
            {body}
          </pre>
        </CardContent>
      </Card>

      {canRetailor && (
        <RetailorCard onRetailor={onRetailor} matchInput={matchInput} needsPhone={needsPhone} phone={phone} setPhone={setPhone} />
      )}
    </div>
  );
}

// ─── Re-send the M-Pesa prompt for a saved, unpaid draft ────────────────────

function RepayCard({ draftId, phone, setPhone }: { draftId: string; phone: string; setPhone: (p: string) => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [needsPhone, setNeedsPhone] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function resend() {
    setBusy(true); setMsg(null);
    try {
      const res = await apiRequest("POST", `/api/write-from-scratch/${draftId}/repay`, { phone: phone.trim() || undefined });
      const j = await res.json();
      if (!res.ok) {
        if (j.needsPhone) setNeedsPhone(true);
        setMsg(j.error ?? "Could not send the prompt.");
        return;
      }
      toast({ title: "Prompt sent", description: j.message ?? "Check your phone and enter your M-Pesa PIN." });
    } catch (e: any) {
      setMsg(e?.message ?? "Could not send the prompt.");
    } finally { setBusy(false); }
  }
  return (
    <Card data-testid="card-repay">
      <CardContent className="p-5 space-y-3 text-center">
        <p className="text-sm text-muted-foreground">Didn't get the prompt, or it timed out?</p>
        {needsPhone && (
          <Input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="M-Pesa number, 07XX XXX XXX" className="max-w-xs mx-auto" />
        )}
        <Button onClick={resend} disabled={busy} className="bg-green-600 hover:bg-green-700 text-white min-h-[44px]" data-testid="button-repay">
          {busy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Send the M-Pesa prompt again
        </Button>
        {msg && <p className="text-sm text-red-600">{msg}</p>}
        <p className="text-[11px] text-muted-foreground">If it never arrives: make sure the phone is on with Safaricom signal, or enter a different Safaricom number. Help: WhatsApp +254 111 467 601.</p>
      </CardContent>
    </Card>
  );
}

// ─── Tailor for another job (KES 100) ───────────────────────────────────────

function RetailorCard({ onRetailor, matchInput, needsPhone, phone, setPhone }: {
  onRetailor: (jobDescription: string, via: "mpesa" | "paypal") => Promise<void>;
  matchInput: any | null;
  needsPhone: boolean;
  phone: string;
  setPhone: (p: string) => void;
}) {
  const [jd, setJd] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = jd.trim().length >= 80;
  const go = async (via: "mpesa" | "paypal") => {
    setBusy(true);
    try { await onRetailor(jd.trim(), via); } finally { setBusy(false); }
  };
  return (
    <Card className="border-2 border-emerald-300 dark:border-emerald-800" data-testid="card-retailor">
      <CardContent className="p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-lg bg-emerald-100 dark:bg-emerald-950/40 flex items-center justify-center flex-shrink-0">
            <Target className="h-5 w-5 text-emerald-700" />
          </div>
          <div>
            <h3 className="font-bold">Applying for another job? Tailor this CV for KES {RETAILOR_PRICE_KES}</h3>
            <p className="text-sm text-muted-foreground">Paste the new job description. We use the same details you already gave us and rewrite the CV for that job. Nothing you haven't told us is added.</p>
          </div>
        </div>
        <Textarea value={jd} onChange={(e) => setJd(e.target.value)} rows={6} maxLength={8000}
          placeholder="Paste the full job description here (copy it from Indeed, LinkedIn, the company site…)"
          data-testid="input-retailor-jd" />
        {matchInput && ok && <MatchPanel input={matchInput} jobDescription={jd} />}
        {needsPhone && (
          <div>
            <Label htmlFor="retailor-phone">M-Pesa phone number</Label>
            <Input id="retailor-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="07XX XXX XXX" className="mt-1" />
          </div>
        )}
        <div className="flex flex-col sm:flex-row gap-2">
          <Button className="flex-1 bg-green-600 hover:bg-green-700 text-white min-h-[44px]" disabled={!ok || busy} onClick={() => go("mpesa")} data-testid="button-retailor-mpesa">
            {busy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Tailor for this job · KES {RETAILOR_PRICE_KES} M-Pesa
          </Button>
          <Button variant="outline" className="min-h-[44px]" disabled={!ok || busy} onClick={() => go("paypal")} data-testid="button-retailor-paypal">
            PayPal / card
          </Button>
        </div>
        {!ok && jd.trim().length > 0 && <p className="text-xs text-amber-700">Paste the whole job description — a few sentences at least.</p>}
      </CardContent>
    </Card>
  );
}

// ─── "How well you match this job" (free, before payment) ───────────────────

function MatchPanel({ input, jobDescription }: { input: any; jobDescription: string }) {
  const [report, setReport] = useState<MatchReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [checkedFor, setCheckedFor] = useState<string>("");
  const stale = report && checkedFor !== jobDescription.trim() + "|" + JSON.stringify(input);

  async function check() {
    setLoading(true); setErr(null);
    try {
      const res = await apiRequest("POST", "/api/write-from-scratch/match", { input, jobDescription });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not check right now.");
      setReport(j);
      setCheckedFor(jobDescription.trim() + "|" + JSON.stringify(input));
    } catch (e: any) {
      setErr(e?.message ?? "Could not check right now.");
    } finally { setLoading(false); }
  }

  const icon = (st: string) =>
    st === "met" ? <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0 mt-0.5" />
      : st === "partly" ? <CircleDashed className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" />
        : <XCircle className="h-4 w-4 text-slate-400 flex-shrink-0 mt-0.5" />;

  return (
    <div className="rounded-lg border bg-muted/20 p-3 space-y-3" data-testid="match-panel">
      {(!report || stale) && (
        <Button type="button" variant="secondary" onClick={check} disabled={loading} className="w-full min-h-[44px]" data-testid="button-check-match">
          {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Target className="h-4 w-4 mr-2" />}
          {stale ? "Re-check my match" : "Check how well I match this job (free)"}
        </Button>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
      {report && (
        <div className="space-y-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Your match{report.jobTitle ? ` · ${report.jobTitle}` : ""}{report.location ? ` · ${report.location}` : ""}</p>
            {report.total > 0 && (
              <p className="text-2xl font-extrabold tabular-nums" data-testid="text-match-count">
                {report.covered} <span className="text-base font-medium text-muted-foreground">of {report.total} requirements covered</span>
              </p>
            )}
            {report.total > 0 && (
              <div className="mt-1 flex h-2 rounded-full overflow-hidden bg-muted">
                <div className="bg-emerald-500" style={{ width: `${(report.covered / report.total) * 100}%` }} />
                <div className="bg-amber-400" style={{ width: `${(report.partly / report.total) * 100}%` }} />
              </div>
            )}
            <p className="text-sm mt-2">{report.summary}</p>
          </div>
          <ul className="space-y-1.5">
            {report.requirements.map((r, i) => (
              <li key={i} className="flex gap-2 text-sm">
                {icon(r.status)}
                <div className="min-w-0">
                  <span className={r.status === "not_shown" ? "text-muted-foreground" : ""}>{r.requirement}</span>
                  {r.importance === "must" && <span className="ml-1 text-[10px] font-semibold uppercase text-rose-700">key</span>}
                  {r.evidence && <p className="text-xs text-emerald-700 dark:text-emerald-400">From your details: “{r.evidence}”</p>}
                  {r.status !== "met" && r.tip && <p className="text-xs text-muted-foreground">{r.tip}</p>}
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">Your CV will put what you match first. It will never claim a requirement you don't have — employers check, and a false CV can cost you the job or the visa.</p>
        </div>
      )}
    </div>
  );
}

// ─── Error view ─────────────────────────────────────────────────────────────

function ErrorView({
  message,
  onRetry,
  onStartOver,
}: {
  message: string;
  onRetry: () => void;
  onStartOver: () => void;
}) {
  return (
    <Card className="border-amber-300">
      <CardContent className="p-8 text-center space-y-4">
        <AlertTriangle className="h-12 w-12 text-amber-500 mx-auto" />
        <h2 className="font-semibold text-lg">Something didn't work</h2>
        <p className="text-sm text-muted-foreground max-w-md mx-auto">{message}</p>
        <div className="flex flex-wrap gap-2 justify-center">
          <Button onClick={onRetry} data-testid="button-retry">Try again</Button>
          <Button variant="outline" onClick={onStartOver} data-testid="button-start-over-error">
            Start over
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Field definitions per doc type ─────────────────────────────────────────

interface Field {
  name: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  multiline?: boolean;
  wide?: boolean;
  type?: string;
}

function fieldsFor(t: DocType): Field[] {
  const common: Field[] = [
    { name: "fullName",       label: "Full name",        placeholder: "e.g. Anthony Mulaanthonyke", required: true },
    { name: "role",           label: "Target role",      placeholder: "e.g. Registered Nurse, Truck Driver, Marketing Manager", required: true },
    { name: "yearsExperience",label: "Years of experience", placeholder: "e.g. 5", required: true, type: "number" },
    { name: "keySkills",      label: "Key skills",       placeholder: "Comma-separated. e.g. patient care, IV therapy, mentoring juniors", required: true, multiline: true, wide: true },
    { name: "location",       label: "Current location", placeholder: "e.g. Nairobi, Kenya" },
    { name: "targetCountry",  label: "Target country",   placeholder: "e.g. Saudi Arabia, UK" },
    { name: "phone",          label: "Phone",            placeholder: "+254 7XX XXX XXX" },
    { name: "email",          label: "Email",            placeholder: "you@example.com", type: "email" },
    { name: "workHistory",    label: "Where you've worked", placeholder: "One job per line: employer, your role, years, what you did. e.g. ABC Hotel Nairobi, Sous Chef, 2019-2023, ran the grill and pastry section", multiline: true, wide: true },
    { name: "education",      label: "Education",        placeholder: "e.g. BSc Nursing, Kenyatta University, 2018", multiline: true, wide: true },
    { name: "extras",         label: "Extras (certs, languages, awards)", placeholder: "e.g. BLS-certified 2024, fluent in Swahili + English + basic Arabic", multiline: true, wide: true },
  ];

  switch (t) {
    case "cv":
      return common;
    case "cover_letter":
      return [
        ...common,
        { name: "employerName", label: "Employer name",  placeholder: "e.g. Al Ahli Hospital", wide: true },
        { name: "jobTitle",     label: "Exact job title", placeholder: "e.g. Staff Nurse — ICU" },
        { name: "jobSource",    label: "Where you saw the job", placeholder: "e.g. LinkedIn, hospital website" },
      ];
    case "recruitment_cv":
      return [
        ...common.filter((f) => f.name !== "targetCountry"),
        { name: "destinationCountry", label: "Destination country", placeholder: "e.g. Saudi Arabia, UAE, Qatar", required: true },
        { name: "agencyName",    label: "Kenyan recruitment agency", placeholder: "e.g. XYZ Recruiters Ltd (optional)" },
      ];
    case "reference_letter":
      return [
        { name: "employerName",     label: "Your name (author of the letter)", placeholder: "e.g. James Kamau", required: true },
        { name: "employerTitle",    label: "Your title",                      placeholder: "e.g. General Manager", required: true },
        { name: "employerCompany",  label: "Company",                          placeholder: "e.g. ABC Restaurant Nairobi", required: true },
        { name: "employerCountry",  label: "Company country",                  placeholder: "e.g. Kenya" },
        { name: "candidateName",    label: "Person being referenced",          placeholder: "e.g. Anthony Mulaanthonyke", required: true },
        { name: "candidateRole",    label: "Their role at your company",       placeholder: "e.g. Head Chef", required: true },
        { name: "yearsWorked",      label: "Years they worked with you",       placeholder: "e.g. 3", required: true, type: "number" },
        { name: "relationship",     label: "Your relationship",                placeholder: "e.g. direct supervisor for 3 years" },
        { name: "keyStrengths",     label: "Their key strengths",              placeholder: "Free text — what they were great at", required: true, multiline: true, wide: true },
      ];
  }
}

function requiredFields(t: DocType): string[] {
  return fieldsFor(t).filter((f) => f.required).map((f) => f.name);
}

function labelFor(name: string): string {
  const all = DOC_TYPES.flatMap((d) => fieldsFor(d.key));
  return all.find((f) => f.name === name)?.label ?? name;
}

// Convert form key/value strings into the shape the server prompts expect.
function parseAnswers(raw: string | undefined): ConfirmedAnswer[] {
  if (!raw) return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}

function buildInput(t: DocType, form: Record<string, string>): any {
  const out: any = { ...form };
  if (typeof out.confirmedAnswers === "string") out.confirmedAnswers = parseAnswers(out.confirmedAnswers);
  // 2026-12-22: ask the server for the job-intelligence engine when tailoring to a job.
  if (String(out.jobDescription ?? "").trim().length >= 80) out.jobIntelligence = true;
  if (out.yearsExperience) out.yearsExperience = Number(out.yearsExperience);
  if (out.yearsWorked) out.yearsWorked = Number(out.yearsWorked);
  return out;
}
