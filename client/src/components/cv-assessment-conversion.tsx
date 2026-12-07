/**
 * CV assessment → revamp conversion block (2026-11-30, Tony's CV-conversion brief).
 *
 * Shown on the free ATS checker results for EVERY user (anonymous included):
 *   1. CV health report — score, colour-coded band, honest issue count and the
 *      findings the analysis actually produced (Parts 2 + 4).
 *   2. "WHAT HAPPENS WHEN YOU REVAMP YOUR CV?" — the three benefits (Part 3).
 *   3. "LET'S MAKE YOUR CV BETTER." + one primary button → CV Revamp order page
 *      that reuses the CV already uploaded (Part 5).
 *   4. Optional, consent-based reminder opt-in (Part 8).
 * Copy comes from shared/cv-score-bands (A/B variant decided server-side).
 * Never invents weaknesses: the 80–100 band shows only what was really found.
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  AlertTriangle, ArrowRight, BellRing, CheckCircle2, FileText, KeyRound, LayoutTemplate, Loader2, Mail, PenLine, Sparkles, XCircle,
} from "lucide-react";
import { fetchCsrfToken } from "@/lib/queryClient";
import {
  bandFor, copyFor, REVAMP_BENEFITS, TONE_CLASSES, type Finding, type Variant,
} from "@shared/cv-score-bands";

export const CV_REF_STORAGE_KEY = "wah_cv_ref";

export interface CvAssessmentResult {
  score: number;
  checkId?: string;
  band?: string;
  variant?: Variant;
  findings?: Finding[];
  issuesCount?: number;
  deliveredCv?: unknown;
}

async function postFunnel(path: string, body: unknown): Promise<any> {
  const csrf = await fetchCsrfToken().catch(() => "");
  const r = await fetch(path, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: JSON.stringify(body),
  });
  return r.json().catch(() => ({}));
}

export function trackCvFunnel(cvRef: string | null | undefined, event: string, meta: Record<string, unknown> = {}): void {
  if (!cvRef) return;
  postFunnel("/api/cv-funnel/event", { cvRef, event, meta }).catch(() => {});
}

const BENEFIT_ICONS = { wording: PenLine, structure: LayoutTemplate, keywords: KeyRound } as const;

export function CvAssessmentConversion({ result, cvRef }: { result: CvAssessmentResult; cvRef: string | null }) {
  const [, navigate] = useLocation();
  const band = bandFor(result.score);
  const tone = TONE_CLASSES[band.tone];
  const variant: Variant = result.variant === "B" ? "B" : "A";
  const findings = Array.isArray(result.findings) ? result.findings : [];
  const issues = Math.max(result.issuesCount ?? 0, findings.length);
  const copy = copyFor(result.score, variant, issues);
  const isGood = band.key === "good";
  const benefitsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    trackCvFunnel(cvRef, "recommendation_shown", { band: band.key });
    const el = benefitsRef.current;
    if (!el || !cvRef || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { trackCvFunnel(cvRef, "benefits_viewed"); io.disconnect(); }
    }, { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cvRef]);

  function goRevamp(placement: string) {
    trackCvFunnel(cvRef, "revamp_click", { placement, variant });
    try { if (cvRef) sessionStorage.setItem(CV_REF_STORAGE_KEY, cvRef); } catch { /* private mode */ }
    navigate(`/services/order/cv_fix_lite?from=ats-checker${cvRef ? "&reuse=1" : ""}`);
  }
  function goCoverLetter() {
    trackCvFunnel(cvRef, "cover_letter_click", { band: band.key });
    navigate("/tools/write-from-scratch?type=cover_letter");
  }

  const primaryLabel = isGood ? "GET A COVER LETTER — KES 300" : copy.cta;

  return (
    <div className="space-y-4" data-testid="cv-conversion" data-band={band.key} data-variant={variant}>
      {/* 1 — Health report */}
      <div className="rounded-2xl overflow-hidden border border-slate-800 bg-[#0b1220] text-white shadow-lg">
        <div className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs sm:text-sm font-bold tracking-wide text-slate-300">YOUR CV HEALTH REPORT</p>
            <span className={`text-[10px] sm:text-xs font-bold px-2.5 py-1 rounded-full border ${tone.badge}`} data-testid="cv-band-badge">{band.label}</span>
          </div>
          <div className="mt-3 flex items-end justify-between gap-3">
            <div>
              <p className={`text-4xl sm:text-5xl font-black ${tone.text}`} data-testid="cv-score">{result.score}<span className="text-xl text-slate-400">/100</span></p>
              <p className="text-xs text-slate-400 mt-0.5">ATS compatibility score</p>
            </div>
            {issues > 0 && (
              <div className="text-right">
                <p className="text-2xl sm:text-3xl font-extrabold" data-testid="cv-issues-count">{issues} issue{issues === 1 ? "" : "s"}</p>
                <p className="text-xs text-slate-400">identified in your CV</p>
              </div>
            )}
          </div>
          <div className="mt-3 h-2.5 rounded-full bg-slate-700/70 overflow-hidden">
            <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(3, Math.min(100, result.score))}%` }} />
          </div>

          <h3 className={`mt-5 text-lg sm:text-xl font-extrabold leading-snug ${tone.text}`} data-testid="cv-band-headline">{copy.headline}</h3>
          <p className="mt-1 text-sm text-slate-300">{copy.description}</p>
          {!isGood && (
            <button type="button" onClick={() => goRevamp("band")}
              className="mt-4 w-full min-h-[52px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2 transition"
              data-testid="button-revamp-band">
              {copy.cta} <ArrowRight className="h-4 w-4" />
            </button>
          )}

          {findings.length > 0 && (
            <div className="mt-5 border-t border-slate-700/70 pt-4">
              <p className="text-sm font-bold mb-3">What needs attention?</p>
              <ul className="space-y-3" data-testid="cv-findings">
                {findings.slice(0, 5).map((f) => (
                  <li key={f.key} className="flex gap-3" data-testid={`cv-finding-${f.key}`}>
                    {f.severity === "high"
                      ? <XCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
                      : <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{f.title}</p>
                      <p className="text-xs text-slate-400 leading-relaxed break-words">{f.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {isGood && findings.length === 0 && (
            <p className="mt-4 flex items-center gap-2 text-sm text-emerald-300"><CheckCircle2 className="h-4 w-4" /> No major issues found.</p>
          )}
        </div>
      </div>

      {/* 2 — Benefits (mandatory, Part 3) */}
      <div ref={benefitsRef} className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-card dark:bg-slate-900 p-5 sm:p-6" data-testid="cv-benefits">
        <p className="text-center text-sm sm:text-base font-extrabold tracking-wide text-foreground dark:text-white">WHAT HAPPENS WHEN YOU REVAMP YOUR CV?</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {REVAMP_BENEFITS.map((b, i) => {
            const Icon = BENEFIT_ICONS[b.key];
            return (
              <div key={b.key} className="flex sm:flex-col gap-3 sm:gap-2 sm:text-center rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 p-3">
                <span className="h-10 w-10 shrink-0 sm:mx-auto rounded-full bg-emerald-600 text-white flex items-center justify-center"><Icon className="h-5 w-5" /></span>
                <div>
                  <p className="text-sm font-bold text-foreground dark:text-white">{i + 1}. {b.title}</p>
                  <p className="text-xs text-muted-foreground dark:text-slate-300 mt-0.5 leading-relaxed">{b.body}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3 — Final CTA */}
      <div className="rounded-2xl bg-[#06372b] text-white p-5 sm:p-6 shadow-lg" data-testid="cv-cta-block">
        <span className="inline-block text-[11px] font-bold tracking-wide text-emerald-300 bg-emerald-900/60 rounded-full px-2.5 py-1">RECOMMENDED NEXT STEP</span>
        <p className="mt-3 text-xl sm:text-2xl font-extrabold">LET'S MAKE YOUR CV BETTER.</p>
        <p className="mt-1 text-sm text-emerald-100/90">
          {isGood
            ? "Your CV is in good shape. Pair it with a cover letter written for the job you're applying to, or have us polish your CV."
            : "Get professional improvements to your existing CV for just KES 200."}
        </p>
        <button type="button" onClick={() => (isGood ? goCoverLetter() : goRevamp("final"))}
          className="mt-4 w-full min-h-[56px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-base sm:text-lg inline-flex items-center justify-center gap-2 shadow-md transition"
          data-testid="button-revamp-primary">
          <Sparkles className="h-5 w-5" /> {isGood ? primaryLabel : (variant === "A" ? "REVAMP MY CV NOW — KES 200" : copy.cta)} <ArrowRight className="h-5 w-5" />
        </button>
        {isGood && (
          <button type="button" onClick={() => goRevamp("tailor")} className="mt-2 w-full min-h-[48px] rounded-xl border border-emerald-400/60 text-emerald-100 font-bold text-sm hover:bg-emerald-900/40" data-testid="button-tailor-cv">
            {band.cta}
          </button>
        )}
        <p className="mt-3 text-center text-xs text-emerald-100/80">
          Get your improved CV in Word and PDF.{cvRef ? " No need to upload again." : ""}
        </p>
      </div>

      {/* 4 — Consent-based reminders */}
      {cvRef && !isGood && <ReminderOptIn cvRef={cvRef} />}
    </div>
  );
}

function ReminderOptIn({ cvRef }: { cvRef: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (msg?.ok) {
    return <p className="text-center text-sm text-emerald-700 dark:text-emerald-400 flex items-center justify-center gap-2" data-testid="reminder-done"><CheckCircle2 className="h-4 w-4" /> {msg.text}</p>;
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full text-sm text-muted-foreground dark:text-slate-300 hover:text-foreground inline-flex items-center justify-center gap-1.5 py-2" data-testid="button-remind-me">
        <BellRing className="h-4 w-4" /> Not ready yet? Remind me later
      </button>
    );
  }
  async function submit() {
    setBusy(true); setMsg(null);
    const r = await postFunnel("/api/cv-funnel/reminders", { cvRef, email: email.trim(), phone: phone.trim(), consent });
    setBusy(false);
    setMsg({ ok: !!r?.ok, text: r?.message || (r?.ok ? "Done." : "Something went wrong — please try again.") });
  }
  return (
    <div className="rounded-xl border border-border dark:border-slate-700 p-4 space-y-3" data-testid="reminder-form">
      <p className="text-sm font-semibold">We'll remind you up to 3 times (now, tomorrow, in 3 days) — then stop.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs space-y-1"><span className="flex items-center gap-1"><Mail className="h-3.5 w-3.5" /> Email</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" data-testid="input-reminder-email" /></label>
        <label className="text-xs space-y-1"><span className="flex items-center gap-1"><FileText className="h-3.5 w-3.5" /> WhatsApp (optional)</span>
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="07XX XXX XXX" className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" data-testid="input-reminder-phone" /></label>
      </div>
      <label className="flex items-start gap-2 text-xs text-muted-foreground dark:text-slate-300">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" data-testid="checkbox-reminder-consent" />
        <span>Yes, send me reminders about my CV check. I can stop them any time with one tap.</span>
      </label>
      {msg && !msg.ok && <p className="text-xs text-red-600">{msg.text}</p>}
      <button type="button" disabled={busy || !consent || (!email.trim() && !phone.trim())} onClick={submit}
        className="w-full min-h-[44px] rounded-lg bg-slate-900 dark:bg-white dark:text-slate-900 text-white text-sm font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2" data-testid="button-reminder-submit">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Remind me
      </button>
    </div>
  );
}

/**
 * Post-purchase cross-sell (Part 6): shown after a CV Revamp is delivered.
 * Opens the cover-letter writer pre-filled from the revamped CV — the
 * customer only adds the employer and job; no CV re-entry.
 */
export function CoverLetterCrossSell({ orderId, downloadToken }: { orderId: string; downloadToken?: string | null }) {
  const [, navigate] = useLocation();
  return (
    <div className="mt-4 rounded-2xl border-2 border-emerald-500/70 bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/40 dark:to-slate-900 p-5 text-left" data-testid="cover-letter-cross-sell">
      <p className="text-[11px] font-bold tracking-wide text-emerald-700 dark:text-emerald-300">COMPLETE YOUR JOB APPLICATION PACKAGE</p>
      <p className="mt-1 text-lg font-extrabold text-foreground dark:text-white">Add a professional cover letter — KES 300</p>
      <p className="mt-1 text-sm text-muted-foreground dark:text-slate-300">We'll fill it in from your revamped CV. Just add the job you're applying for.</p>
      <button type="button"
        onClick={() => {
          try { if (downloadToken) sessionStorage.setItem(`wah_cl_prefill:${orderId}`, downloadToken); } catch { /* ignore */ }
          navigate(`/tools/write-from-scratch?type=cover_letter&fromOrder=${orderId}`);
        }}
        className="mt-3 w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center justify-center gap-2"
        data-testid="button-cross-sell-cover-letter">
        <Mail className="h-4 w-4" /> GET MY COVER LETTER <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  );
}
