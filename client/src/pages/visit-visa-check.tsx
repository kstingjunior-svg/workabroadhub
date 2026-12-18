/**
 * /visit-visas/check — step-by-step eligibility checker (2026-12-18).
 * Pure client-side: uses the published directory + shared/visit-visa-facts.ts
 * evaluateEligibility(). It identifies the official ROUTE — it never predicts
 * or promises a visa decision.
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Info, OctagonX } from "lucide-react";
import { usePageSeo } from "@/hooks/use-page-seo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { PURPOSES, REGULATED_CODES, type Purpose, type VVDestination } from "@shared/visit-visas";
import { CHECK_OUTCOME_LABEL, defaultAnswer, evaluateEligibility, questionsFor, type CheckLevel } from "@shared/visit-visa-facts";
import { ActionButtons, Disclosure, ProfileSelector, useApplicantProfile } from "@/components/visit-visa/visit-visa-ui";

const selectCls =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const NOTE_STYLE: Record<CheckLevel, { cls: string; Icon: typeof Info }> = {
  info: { cls: "border-slate-200 bg-slate-50 text-slate-900", Icon: Info },
  warning: { cls: "border-amber-300 bg-amber-50 text-amber-950", Icon: AlertTriangle },
  stop: { cls: "border-red-300 bg-red-50 text-red-900", Icon: OctagonX },
};

export const VV_INTAKE_KEY = "wah_vv_intake";

export default function VisitVisaCheckPage() {
  usePageSeo({
    title: "Visit Visa Eligibility Checker for Kenyans — Find Your Official Route",
    description: "Answer a few questions to find the official visit-visa route for your passport, residence, destination, purpose and trip length. No visa is guaranteed.",
    path: "/visit-visas/check",
  });
  const { data, isLoading } = useQuery<{ destinations: VVDestination[] }>({ queryKey: ["/api/visit-visas"] });
  const initial = (() => { try { return new URLSearchParams(window.location.search).get("country") ?? ""; } catch { return ""; } })();
  const [profile, setProfile] = useApplicantProfile();
  const [slug, setSlug] = useState(initial);
  const [purpose, setPurpose] = useState<Purpose | "other">("tourism");
  const [days, setDays] = useState("14");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [step, setStep] = useState(1);

  const dest = data?.destinations.find((d) => d.slug === slug) ?? null;
  const questions = useMemo(() => (dest ? questionsFor(dest.code, profile) : []), [dest, profile]);
  const answerOf = (k: string) => answers[k] ?? defaultAnswer(k, profile);
  const result = useMemo(
    () => (dest ? evaluateEligibility(dest, { profile, destinationCode: dest.code, purpose, durationDays: Number(days), answers: Object.fromEntries(questions.map((q) => [q.key, answerOf(q.key)])) }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dest, profile, purpose, days, answers, questions],
  );
  const canNext = step === 1 || (step === 2 && !!dest) || (step === 3 && Number(days) > 0);

  function saveIntake() {
    try {
      sessionStorage.setItem(VV_INTAKE_KEY, JSON.stringify({
        ...profile, destination: dest?.slug, purpose, durationDays: Number(days),
        answers: Object.fromEntries(questions.map((q) => [q.key, answerOf(q.key)])),
      }));
    } catch { /* private mode */ }
  }

  return (
    <div className="min-h-screen bg-background">
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <Link href="/visit-visas" className="inline-flex items-center gap-1 text-sm text-primary rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="h-4 w-4" aria-hidden /> All destinations
        </Link>
        <h1 className="text-2xl font-bold">Visit visa eligibility checker</h1>
        <p className="text-sm text-muted-foreground">Find the official route for your situation. This is not a visa decision — only the official authority decides.</p>
        <ol className="flex gap-2 text-xs" aria-label="Progress">
          {["Your passport", "Destination", "Your trip", "Result"].map((t, i) => (
            <li key={t} className={`flex-1 rounded-full px-2 py-1 text-center ${step === i + 1 ? "bg-primary text-primary-foreground" : step > i + 1 ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`} aria-current={step === i + 1 ? "step" : undefined}>{t}</li>
          ))}
        </ol>

        {isLoading ? <Skeleton className="h-64" /> : (
          <section className="rounded-xl border bg-card p-4 sm:p-5 space-y-4" data-testid={`vv-check-step-${step}`}>
            {step === 1 && (
              <>
                <h2 className="font-semibold">Your passport and where you legally live</h2>
                <ProfileSelector profile={profile} onChange={setProfile} />
              </>
            )}
            {step === 2 && (
              <>
                <h2 className="font-semibold">Where are you going?</h2>
                <Label htmlFor="vv-check-dest">Destination</Label>
                <select id="vv-check-dest" className={selectCls} value={slug} onChange={(e) => setSlug(e.target.value)} data-testid="select-vv-check-destination">
                  <option value="">Choose…</option>
                  {data?.destinations.map((d) => <option key={d.slug} value={d.slug}>{d.name}</option>)}
                </select>
              </>
            )}
            {step === 3 && dest && (
              <>
                <h2 className="font-semibold">Your trip to {dest.name}</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="vv-check-purpose">Purpose of travel</Label>
                    <select id="vv-check-purpose" className={selectCls} value={purpose} onChange={(e) => setPurpose(e.target.value as Purpose | "other")} data-testid="select-vv-check-purpose">
                      {PURPOSES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                      <option value="other">Something else</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="vv-check-days">How many days will you stay?</Label>
                    <Input id="vv-check-days" type="number" inputMode="numeric" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)} className="h-11" data-testid="input-vv-check-days" />
                  </div>
                </div>
                {questions.map((q) => (
                  <fieldset key={q.key} className="space-y-2">
                    <legend className="text-sm font-medium">{q.text}</legend>
                    <div className="flex flex-wrap gap-3">
                      {q.options.map((o) => (
                        <label key={o.value} className="flex items-center gap-2 text-sm min-h-11">
                          <input type="radio" name={q.key} value={o.value} checked={answerOf(q.key) === o.value} onChange={() => setAnswers({ ...answers, [q.key]: o.value })} className="h-4 w-4" />
                          {o.label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </>
            )}
            {step === 4 && dest && result && (
              <div className="space-y-4" data-testid="vv-check-result">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Result</p>
                <h2 className="text-lg font-semibold -mt-3" data-testid="vv-check-outcome" data-outcome={result.outcome}>{CHECK_OUTCOME_LABEL[result.outcome]}</h2>
                <div className={`flex gap-2 rounded-lg border p-3 text-sm ${result.routeApplies ? "border-emerald-300 bg-emerald-50 text-emerald-950" : "border-amber-300 bg-amber-50 text-amber-950"}`}>
                  {result.routeApplies ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden /> : <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden />}
                  <p data-testid="vv-check-summary">{result.summary}</p>
                </div>
                <ul className="space-y-2">
                  {result.notes.map((n, i) => {
                    const { cls, Icon } = NOTE_STYLE[n.level];
                    return <li key={i} className={`flex gap-2 rounded-lg border p-3 text-sm ${cls}`}><Icon className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />{n.text}</li>;
                  })}
                </ul>
                {result.routeApplies && result.decision.route && (
                  <ol className="space-y-2 text-sm list-decimal pl-5">
                    {result.decision.route.steps.map((s, i) => <li key={i}>{s}</li>)}
                  </ol>
                )}
                <ActionButtons actions={result.decision.actions} />
                <p className="text-xs text-muted-foreground" data-testid="vv-check-rules">
                  Based on the official route rules we checked{result.rulesCheckedAt ? ` on ${new Date(result.rulesCheckedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}
                  {result.sources.length > 0 && <> — sources: {result.sources.slice(0, 3).map((u, i) => <span key={u}>{i > 0 && ", "}<a href={u} target="_blank" rel="noopener noreferrer" className="underline">{(() => { try { return new URL(u).hostname; } catch { return u; } })()}</a></span>)}</>}.
                  {" "}Rules can change at any time. Your answers stay in this browser tab — we don't store them unless you ask for help.
                </p>
                <div className="flex flex-wrap gap-2 text-sm">
                  <button type="button" className="underline text-primary min-h-11" onClick={() => setStep(3)} data-testid="vv-check-edit">Change my answers</button>
                  <Link href={`/visit-visas/request?country=${encodeURIComponent(dest.slug)}`} className="underline text-primary min-h-11 inline-flex items-center" onClick={saveIntake} data-testid="vv-check-human-review">Ask a person to review my situation</Link>
                </div>
                <div className="border-t pt-3 flex flex-col sm:flex-row gap-2">
                  <Link href={`/visit-visas/${dest.slug}`}><Button variant="outline" className="w-full sm:w-auto min-h-11">See fees, documents and centres</Button></Link>
                  {result.routeApplies && !REGULATED_CODES.has(dest.code) && (
                    <Link href={`/services/order/visit_visa_assessment?country=${encodeURIComponent(dest.slug)}`}>
                      <Button className="w-full sm:w-auto min-h-11" onClick={saveIntake} data-testid="vv-check-get-help">Get a document assessment</Button>
                    </Link>
                  )}
                </div>
              </div>
            )}
            <div className="flex justify-between gap-2 pt-2">
              <Button variant="outline" className="min-h-11" disabled={step === 1} onClick={() => setStep(step - 1)}>Back</Button>
              {step < 4 && (
                <Button className="min-h-11" disabled={!canNext} onClick={() => setStep(step + 1)} data-testid="vv-check-next">
                  {step === 3 ? "See my route" : "Next"} <ArrowRight className="h-4 w-4 ml-1" aria-hidden />
                </Button>
              )}
            </div>
          </section>
        )}
        <Disclosure />
      </main>
    </div>
  );
}
