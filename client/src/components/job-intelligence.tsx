/**
 * Job-description intelligence UI for Write from Scratch (2026-12-22).
 *
 *  <JobIntelligencePanel>  — "Analyse this job": employer requirements (must vs
 *                            preferred), how the applicant's own details match
 *                            (backed ✓ / related ~ / not shown ?), and up to 5
 *                            gap questions. Answers travel with the order.
 *  <JobMatchReportCard>    — after generation: evidence-based score with reasons,
 *                            essentials/preferred covered, keyword coverage,
 *                            missing items and recommendations.
 *  <CvEditor>              — edit the generated text; downloads use the edit.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { CheckCircle2, CircleDashed, HelpCircle, Loader2, Target, Sparkles, AlertTriangle, Pencil, Save, X } from "lucide-react";

// ── Types (mirror server/services/writeFromScratch/jd-intelligence.ts) ────────
type Importance = "must" | "nice";
interface JobRequirement { id: string; text: string; category: string; importance: Importance; competencies: string[]; keywords: string[]; yearsRequired: number | null }
interface JobAnalysis { jobTitle: string | null; seniority: string | null; employer: string | null; location: string | null; summary: string | null; requirements: JobRequirement[]; keywords: string[]; tooShort: boolean }
interface RequirementMatch { id: string; status: "met" | "transferable" | "not_shown"; evidence: string | null; reframe: string | null }
interface GapQuestion { id: string; requirement: string; question: string; importance: Importance }
export interface ConfirmedAnswer { id: string; requirement: string; answer: "yes" | "no"; detail: string }
interface AnalyzeResponse {
  analysis: JobAnalysis; matches: RequirementMatch[]; questions: GapQuestion[];
  preview: { score: number; essentials: { covered: number; total: number }; preferred: { covered: number; total: number }; scoreReasons: string[] };
}
export interface JobMatchReport {
  score: number; scoreReasons: string[]; jobTitle: string | null;
  essentials: { covered: number; total: number }; preferred: { covered: number; total: number };
  items: { id: string; requirement: string; importance: Importance; status: "demonstrated" | "transferable" | "mentioned_only" | "missing"; evidence: string | null }[];
  relevantSkills: string[]; missing: string[];
  keywordCoverage: { used: number; total: number; usedKeywords: string[]; notUsed: string[] };
  recommendations: string[];
}

const STEPS = ["Reading the employer's requirements", "Matching your real experience", "Checking for gaps worth asking about"];

function AnalysisIndicator() {
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI((x) => Math.min(x + 1, STEPS.length - 1)), 2500); return () => clearInterval(t); }, []);
  return (
    <ol className="space-y-1.5 py-1" aria-live="polite" data-testid="analysis-indicator">
      {STEPS.map((s, k) => (
        <li key={s} className={`flex items-center gap-2 text-sm ${k > i ? "text-muted-foreground" : ""}`}>
          {k < i ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : k === i ? <Loader2 className="h-4 w-4 animate-spin text-emerald-700" /> : <CircleDashed className="h-4 w-4" />}
          {s}
        </li>
      ))}
    </ol>
  );
}

function StatusIcon({ s }: { s: string }) {
  if (s === "met" || s === "demonstrated") return <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0 mt-0.5" aria-label="Backed by your experience" />;
  if (s === "transferable") return <CircleDashed className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" aria-label="Related experience" />;
  return <HelpCircle className="h-4 w-4 text-slate-400 flex-shrink-0 mt-0.5" aria-label="Not shown" />;
}

function ScoreRing({ score }: { score: number }) {
  const color = score >= 75 ? "text-emerald-600" : score >= 50 ? "text-amber-600" : "text-rose-600";
  return (
    <div className="flex items-baseline gap-1" data-testid="text-job-match-score">
      <span className={`text-4xl font-extrabold tabular-nums ${color}`}>{score}</span>
      <span className="text-sm font-medium text-muted-foreground">/ 100 job match</span>
    </div>
  );
}

// ── Before payment: analyse the job + gap questions ─────────────────────────
export function JobIntelligencePanel({ input, jobDescription, answers, onAnswers }: {
  input: any; jobDescription: string; answers: ConfirmedAnswer[]; onAnswers: (a: ConfirmedAnswer[]) => void;
}) {
  const [data, setData] = useState<AnalyzeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [checkedFor, setCheckedFor] = useState("");
  const [draft, setDraft] = useState<Record<string, ConfirmedAnswer>>({});
  const key = jobDescription.trim() + "|" + JSON.stringify({ ...input, confirmedAnswers: undefined });
  const stale = !!data && checkedFor !== key;
  const topRef = useRef<HTMLDivElement>(null);

  async function run(withAnswers: ConfirmedAnswer[]) {
    setLoading(true); setErr(null);
    try {
      const res = await apiRequest("POST", "/api/write-from-scratch/analyze", { input, jobDescription, answers: withAnswers });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not analyse this job right now.");
      setData(j); setCheckedFor(key);
      topRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e: any) {
      setErr(e?.message ?? "Could not analyse this job right now.");
    } finally { setLoading(false); }
  }

  const byId = new Map((data?.matches ?? []).map((m) => [m.id, m]));
  const reqs = data?.analysis.requirements ?? [];
  const must = reqs.filter((r) => r.importance === "must");
  const nice = reqs.filter((r) => r.importance === "nice");
  const pending = (data?.questions ?? []).filter((q) => !answers.some((a) => a.id === q.id));

  function setAns(q: GapQuestion, patch: Partial<ConfirmedAnswer>) {
    setDraft((d) => {
      const base: ConfirmedAnswer = d[q.id] ?? { id: q.id, requirement: q.requirement, answer: "yes", detail: "" };
      return { ...d, [q.id]: { ...base, ...patch } };
    });
  }
  function saveAnswers() {
    const fresh = Object.values(draft).filter((a) => a.answer === "no" || a.detail.trim().length >= 2);
    const merged = [...answers.filter((a) => !fresh.some((f) => f.id === a.id)), ...fresh];
    onAnswers(merged); setDraft({});
    run(merged);
  }

  const Row = ({ r }: { r: JobRequirement }) => {
    const m = byId.get(r.id);
    const ans = answers.find((a) => a.id === r.id);
    return (
      <li className="flex gap-2 text-sm">
        <StatusIcon s={m?.status ?? "not_shown"} />
        <div className="min-w-0">
          <span className={m?.status === "not_shown" ? "text-muted-foreground" : ""}>{r.text}</span>
          {m?.status === "met" && m.evidence && <p className="text-xs text-emerald-700 dark:text-emerald-400">From your details: “{m.evidence}”</p>}
          {m?.status === "transferable" && (
            <p className="text-xs text-amber-700 dark:text-amber-400">Related experience: “{m.evidence}”{m.reframe ? <> — we'll write it as: <em>{m.reframe}</em></> : null}</p>
          )}
          {m?.status === "not_shown" && ans?.answer === "no" && <p className="text-xs text-muted-foreground">You said you don't have this — your CV won't claim it.</p>}
        </div>
      </li>
    );
  };

  return (
    <div ref={topRef} className="rounded-lg border bg-muted/20 p-3 space-y-3" data-testid="job-intelligence">
      {(!data || stale) && !loading && (
        <Button type="button" variant="secondary" onClick={() => run(answers)} className="w-full min-h-[44px]" data-testid="button-analyse-job">
          <Target className="h-4 w-4 mr-2" />
          {stale ? "Re-analyse with my changes" : "Analyse this job against my experience (free)"}
        </Button>
      )}
      {loading && <AnalysisIndicator />}
      {err && <p className="text-sm text-red-600">{err}</p>}

      {data && !loading && (
        <div className="space-y-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              What the employer wants{data.analysis.jobTitle ? ` · ${data.analysis.jobTitle}` : ""}{data.analysis.seniority ? ` · ${data.analysis.seniority}` : ""}
            </p>
            {data.analysis.summary && <p className="text-sm mt-1">{data.analysis.summary}</p>}
            {data.analysis.tooShort && (
              <p className="text-xs text-amber-700 mt-1 flex gap-1"><AlertTriangle className="h-3.5 w-3.5 mt-0.5" /> This job description is short, so the analysis is limited. Paste the full advert if you have it.</p>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-x-6 gap-y-1">
            <ScoreRing score={data.preview.score} />
            <p className="text-xs text-muted-foreground">
              Essentials backed: <strong>{data.preview.essentials.covered}/{data.preview.essentials.total}</strong>
              {data.preview.preferred.total ? <> · Preferred: <strong>{data.preview.preferred.covered}/{data.preview.preferred.total}</strong></> : null}
            </p>
          </div>

          {must.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-rose-700 uppercase">Essential</p>
              <ul className="space-y-1.5 mt-1">{must.map((r) => <Row key={r.id} r={r} />)}</ul>
            </div>
          )}
          {nice.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase">Preferred</p>
              <ul className="space-y-1.5 mt-1">{nice.map((r) => <Row key={r.id} r={r} />)}</ul>
            </div>
          )}

          {pending.length > 0 && (
            <div className="rounded-md border border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20 p-3 space-y-3" data-testid="gap-questions">
              <div className="flex gap-2">
                <Sparkles className="h-4 w-4 text-emerald-700 mt-0.5 flex-shrink-0" />
                <p className="text-sm font-semibold">A few quick questions could strengthen your CV for this job</p>
              </div>
              {pending.map((q) => {
                const d = draft[q.id];
                return (
                  <div key={q.id} className="space-y-1.5" data-testid={`gap-question-${q.id}`}>
                    <p className="text-sm">{q.question}{q.importance === "must" && <span className="ml-1 text-[10px] font-semibold uppercase text-rose-700">essential</span>}</p>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" variant={d?.answer === "yes" ? "default" : "outline"} className="min-h-[40px]" onClick={() => setAns(q, { answer: "yes" })}>Yes</Button>
                      <Button type="button" size="sm" variant={d?.answer === "no" ? "default" : "outline"} className="min-h-[40px]" onClick={() => setAns(q, { answer: "no", detail: "" })}>No</Button>
                    </div>
                    {d?.answer === "yes" && (
                      <Input value={d.detail} onChange={(e) => setAns(q, { detail: e.target.value })} maxLength={300}
                        placeholder="Give the real details, e.g. which system/licence, where and for how long" className="min-h-[40px]" />
                    )}
                  </div>
                );
              })}
              <Button type="button" onClick={saveAnswers} disabled={!Object.values(draft).some((a) => a.answer === "no" || a.detail.trim().length >= 2)} className="w-full min-h-[44px]" data-testid="button-save-answers">
                Save my answers and update the match
              </Button>
              <p className="text-[11px] text-muted-foreground">Only answer yes if it's true — employers check, and a false CV can cost you the job or the visa. Anything you say "no" to stays off your CV.</p>
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">Your CV will lead with what you can show, in the employer's language. It never claims a requirement you haven't confirmed.</p>
        </div>
      )}
    </div>
  );
}

// ── After generation: Job Match Report ───────────────────────────────────────
export function JobMatchReportCard({ report }: { report: JobMatchReport }) {
  const [open, setOpen] = useState(false);
  const label: Record<string, string> = { demonstrated: "Backed by your experience", transferable: "Related experience", mentioned_only: "Mentioned, but not backed by your details", missing: "Not shown" };
  return (
    <div className="rounded-lg border-2 border-emerald-200 dark:border-emerald-900 p-4 space-y-3" data-testid="job-match-report">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Job Match Report{report.jobTitle ? ` · ${report.jobTitle}` : ""}</p>
          <ScoreRing score={report.score} />
        </div>
        <div className="text-xs text-muted-foreground text-right">
          <p>Essentials: <strong>{report.essentials.covered}/{report.essentials.total}</strong></p>
          {report.preferred.total > 0 && <p>Preferred: <strong>{report.preferred.covered}/{report.preferred.total}</strong></p>}
          <p>ATS keywords used: <strong>{report.keywordCoverage.used}/{report.keywordCoverage.total}</strong></p>
        </div>
      </div>
      <ul className="text-sm space-y-1 list-disc pl-5">{report.scoreReasons.map((r, i) => <li key={i}>{r}</li>)}</ul>

      {report.recommendations.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase text-muted-foreground">To strengthen it</p>
          <ul className="text-sm space-y-1 list-disc pl-5">{report.recommendations.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>
      )}

      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen((o) => !o)} className="px-0">{open ? "Hide" : "Show"} requirement-by-requirement detail</Button>
      {open && (
        <ul className="space-y-1.5">
          {report.items.map((i) => (
            <li key={i.id} className="flex gap-2 text-sm">
              <StatusIcon s={i.status} />
              <div className="min-w-0">
                <span>{i.requirement}</span>
                {i.importance === "must" && <span className="ml-1 text-[10px] font-semibold uppercase text-rose-700">essential</span>}
                <p className="text-xs text-muted-foreground">{label[i.status]}{i.evidence ? ` — “${i.evidence}”` : ""}</p>
              </div>
            </li>
          ))}
          {report.keywordCoverage.notUsed.length > 0 && (
            <li className="text-xs text-muted-foreground pt-1">Keywords not used (not backed by your details, or not relevant): {report.keywordCoverage.notUsed.join(", ")}</li>
          )}
        </ul>
      )}
    </div>
  );
}

// ── Edit the generated text ──────────────────────────────────────────────────
export function CvEditor({ draftId, body, onSaved }: { draftId: string; body: string; onSaved: (body: string, report: JobMatchReport | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(body);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (!editing) setText(body); }, [body, editing]);
  async function save() {
    setSaving(true); setErr(null);
    try {
      const res = await apiRequest("PUT", `/api/write-from-scratch/${draftId}/body`, { body: text });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not save.");
      onSaved(text.trim(), j.matchReport ?? null);
      setEditing(false);
    } catch (e: any) { setErr(e?.message ?? "Could not save."); } finally { setSaving(false); }
  }
  if (!editing) {
    return <Button variant="outline" onClick={() => setEditing(true)} data-testid="button-edit-cv"><Pencil className="h-4 w-4 mr-2" /> Edit text</Button>;
  }
  return (
    <div className="w-full space-y-2" data-testid="cv-editor">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={18} className="font-mono text-sm" />
      <p className="text-[11px] text-muted-foreground">Lines starting with "## " are section headings. Your Word and PDF downloads will use this version.</p>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="flex gap-2">
        <Button onClick={save} disabled={saving} data-testid="button-save-cv">{saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />} Save changes</Button>
        <Button variant="ghost" onClick={() => setEditing(false)}><X className="h-4 w-4 mr-2" /> Cancel</Button>
      </div>
    </div>
  );
}
