import { useState, useRef, useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { usePageSeo } from "@/hooks/use-page-seo";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Link } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, fetchCsrfToken } from "@/lib/queryClient";
import { SeoHead, buildArticleSchema, buildFaqSchema } from "@/components/seo-head";
import { trackPageView } from "@/lib/analytics";
import { ReportShareBar } from "@/components/report-share-bar";
import { CvAssessmentConversion, CV_REF_STORAGE_KEY } from "@/components/cv-assessment-conversion";
import { bandFor, TONE_CLASSES, type Finding, type Variant } from "@shared/cv-score-bands";
import {
  FileText,
  Upload,
  CheckCircle,
  XCircle,
  AlertCircle,
  ArrowLeft,
  Lock,
  Sparkles,
  Star,
  ChevronRight,
  HelpCircle,
} from "lucide-react";
import { isPaidUser } from "@/lib/plan";
import {
  WrongDocumentCard,
  isWrongDocumentResponse,
  type WrongDocumentPayload,
} from "@/components/wrong-document-card";
import { AskNanjilaButton } from "@/components/ask-nanjila-button";
import { useToolPayment } from "@/hooks/use-tool-payment";
import { pinFileInMemory } from "@/lib/pin-file";
import { AiDisclaimer } from "@/components/ai-disclaimer";
import { ATSFullReport } from "@/components/ats-full-report";

const ATS_FAQS = [
  { q: "What is an ATS and why does it matter for overseas jobs?", a: "ATS (Applicant Tracking System) is software used by 99% of large employers in the UK, Canada, UAE, and Australia to filter CVs before a human reads them. A CV that fails ATS parsing is rejected automatically, even if you are qualified. Our checker analyses your CV against ATS criteria so you can fix issues before applying." },
  { q: "How does the ATS CV checker score my CV?", a: "The checker uses GPT-4o AI to parse your CV and evaluate keyword density, formatting compatibility, section headings, file structure, and layout. It generates a score from 0–100 and flags specific weaknesses with suggestions to fix them." },
  { q: "What file formats does the ATS CV checker accept?", a: "You can upload PDF or Word (.docx) files. Keep your file under 5MB. Avoid scanned PDFs or image-based CVs — these cannot be parsed by ATS systems or our checker." },
  { q: "Is my CV data kept private?", a: "Yes. Your CV is never shared or sold. We keep the file securely for 7 days only so you can revamp it without uploading it again — only your browser has the private link to it — and then it is deleted automatically." },
  { q: "What score do I need to pass ATS for overseas jobs?", a: "A score of 70 or above is generally considered ATS-safe. Scores below 50 indicate serious formatting or keyword issues that are likely to cause rejection. Our service helps you target a score of 75+ before applying." },
];

interface ATSResult {
  score: number;
  grade: string;
  summary: string;
  locked?: boolean;
  message?: string;
  strengths?: string[];
  weaknesses?: string[];
  missingKeywords?: string[];
  suggestions?: string[];
  // Set by the server when the uploaded CV's content hash matches a CV we
  // previously delivered via a paid service. Triggers the "honoured" badge
  // and overrides the AI score with the promised one.
  deliveredCv?: {
    score: number;
    at:    string;     // ISO datetime
    slug:  string;     // e.g. "cv_fix_lite"
  };
  // 2026-08 ATS Engine 3.0: full deep-analysis report (18 sections).
  // Rendered by <ATSFullReport /> for paid users. Null on free tier or
  // when parse failed.
  report?: import("@/components/ats-full-report").ATSFullReportData | null;
  // 2026-12-30: set when the upload is a CV we revamped ("revamped") or the
  // customer's original CV from before the revamp ("original").
  revampRecognition?: {
    kind: "revamped" | "original";
    revampedAt: string;
    deliveredScore: number | null;
    originalScore: number | null;
    fixed: { title: string; detail?: string }[];
    freeCheck: boolean;
  };
  // 2026-11-30 CV conversion funnel (server: lib/cv-funnel finalizeCheck).
  checkId?: string;
  band?: string;
  variant?: Variant;
  findings?: Finding[];
  issuesCount?: number;
  _cvRef?: string | null;   // client-only: secret ref returned by the 202
}

function ScoreRing({ score, grade }: { score: number; grade: string }) {
  const circumference = 2 * Math.PI * 54;
  const offset = circumference * (1 - score / 100);
  // 2026-08 (Tony): unified threshold — green ≥ 68 (ATS-safe), amber below.
  // Matches the label logic + FAQ ("70+ is ATS-safe" — slight buffer to 68).
  // Removed red tier: alarming red rings scare users off improving; amber
  // still signals "needs work" without doom.
  // 2026-11-30 (CV conversion brief): ring colour follows the score band
  // (red < 50, orange 50-65, amber 66-69, blue 70-79, green 80+).
  const color = TONE_CLASSES[bandFor(score).tone].ring;

  return (
    <div className="relative h-36 w-36 mx-auto">
      <svg className="h-36 w-36 -rotate-90" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="54" fill="none" stroke="#e5e7eb" strokeWidth="10" />
        <circle
          cx="60" cy="60" r="54" fill="none"
          stroke={color} strokeWidth="10"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-all duration-1000"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-bold" style={{ color }}>{score}</span>
        <span className="text-xs text-muted-foreground font-medium">{grade}</span>
      </div>
    </div>
  );
}

const ATS_CACHE_KEY = "ats_result_cache";

export default function ATSCVChecker() {
  usePageSeo({
    title:       "ATS CV Checker for Kenyans — Score Your CV Against Real Job Descriptions | WorkAbroad Hub",
    description: "Instant CV analysis for KES 50. Upload your CV, paste a job description, and get a percentage match score, keyword gaps, formatting issues, and ATS-compatibility problems. No signup required.",
    path:        "/tools/ats-cv-checker",
    keywords:    ["ats cv checker kenya", "free cv score", "cv analyzer kenya", "resume checker kenya", "ats resume test"],
  });

  const { user } = useAuth();
  const { toast } = useToast();
  // 2026-12-09 (Tony): KES 50 per check (M-Pesa or PayPal); a paid check
  // returns the full report. The server gate is requireToolCredit("ats_check").
  // 2026-12-22: after a PayPal trip the CV kept in this browser comes back and
  // the check starts by itself (see useToolPayment / ToolStash).
  const pay = useToolPayment("ats_check", {
    onResume: (t, stash) => {
      const f = stash.files[0];
      if (!f) return;
      setFile(f);
      if (typeof stash.fields?.jobDescription === "string") setJobDescription(stash.fields.jobDescription);
      if (typeof stash.fields?.targetCountry === "string") setTargetCountry(stash.fields.targetCountry);
      // Let the restored fields render first so the request includes them.
      setTimeout(() => { void runCheck(f, false, t); }, 300);
    },
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);

  const { data: userPlan } = useQuery<{ planId: string } | null>({
    queryKey: ["/api/user/plan"],
    enabled: !!user,
  });
  const isPaid = isPaidUser(userPlan?.planId);
  const [result, setResult] = useState<ATSResult | null>(null);
  const [wrongDoc, setWrongDoc] = useState<WrongDocumentPayload | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);
  const [returnedFromLogin, setReturnedFromLogin] = useState(false);
  // Secret ref to the CV stored for this check (Part 5: revamp without re-upload).
  const [cvRef, setCvRef] = useState<string | null>(null);
  // 2026-08 Phase 2 optional inputs — power the deep report.jobMatch and
  // report.countryReadiness sections. Empty strings = general scan.
  const [jobDescription, setJobDescription] = useState<string>("");
  const [targetCountry, setTargetCountry]   = useState<string>("");
  const [advancedOpen, setAdvancedOpen]     = useState(false);

  useEffect(() => {
    trackPageView("ats_cv_checker");
  }, []);

  // When user logs in and comes back to this page, restore the cached score
  // so they see their result and know to re-upload for the full report.
  useEffect(() => {
    if (!user) return;
    try {
      const cached = sessionStorage.getItem(ATS_CACHE_KEY);
      if (cached) {
        const parsed: ATSResult = JSON.parse(cached);
        if (parsed.locked) {
          // User just signed in — show the score but prompt re-upload for full details
          setResult({ ...parsed, locked: false });
          setReturnedFromLogin(true);
        }
      }
    } catch {}
  }, [user]);

  const { mutate: generateReport } = useMutation({
    mutationFn: (reportData: ATSResult) =>
      apiRequest("POST", "/api/tool-reports", { toolName: "ats", reportData }),
    onSuccess: (data: any) => setReportId(data.reportId),
  });

  const { mutate: checkCV, isPending } = useMutation({
    mutationFn: async (arg: { file: File; forceAnalyze?: boolean; token: string }) => {
      const file = arg.file;
      const forceAnalyze = !!arg.forceAnalyze;
      const token = arg.token;
      const form = new FormData();
      form.append("cv", file);
      if (forceAnalyze) form.append("forceAnalyze", "true");
      try { const vid = localStorage.getItem("wah_visitor_id"); if (vid) form.append("visitorId", vid); } catch { /* ignore */ }
      // 2026-08 Phase 2 — pass through the optional deep-report inputs.
      // Both are ignored server-side when blank / too short.
      if (jobDescription.trim().length >= 40) form.append("jobDescription", jobDescription.trim());
      if (targetCountry) form.append("targetCountry", targetCountry);
      const csrfToken = await fetchCsrfToken();
      const res = await fetch("/api/tools/ats-check", {
        method: "POST",
        body: form,
        credentials: "include",
        headers: { "X-CSRF-Token": csrfToken, "x-scan-token": token },
      });

      if (res.status === 402) {
        const data = await res.json().catch(() => ({}));
        const payErr: any = new Error(data?.message ?? "Payment needed.");
        payErr.payment402 = data;
        throw payErr;
      }
      // Any other non-202 answer: the server gave the credit back — keep it.
      if (res.status !== 202) pay.restoreToken(token);
      else pay.consumeToken();

      // 2026-09: the server now kicks off the (slow, 20-35s) analysis in
      // the background and responds 202 immediately with a job id — see
      // server/tools-routes.ts for why. Anything other than 202 here is a
      // fast-path failure (bad file, wrong document type, etc.) and still
      // comes back synchronously with a 4xx/JSON body exactly as before.
      if (res.status !== 202) {
        // 2026-09: check Content-Type before parsing. Render's edge gateway
        // returns an HTML timeout/502 page when the upstream Node app takes
        // too long; we don't want the user seeing a raw "Unexpected token '<'"
        // parse error — surface a plain-English timeout message instead.
        const contentType = res.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          if (res.status === 502 || res.status === 503 || res.status === 504) {
            throw new Error("Our AI service is slow right now. Please wait a moment and try again — usually clears within a minute.");
          }
          throw new Error(`ATS check failed (server returned HTTP ${res.status}). Please try again in a moment.`);
        }
        try {
          const body = await res.json();
          if (isWrongDocumentResponse(body)) {
            const wrongErr: any = new Error(body.message);
            wrongErr.wrongDocument = body;
            throw wrongErr;
          }
          const msg = body.message ?? "ATS check failed. Please try again.";
          throw new Error(body.diag ? `${msg} (${body.diag})` : msg);
        } catch (parseErr: any) {
          if (parseErr?.wrongDocument) throw parseErr;
          if (parseErr?.message && !parseErr.message.startsWith("Unexpected token")) throw parseErr;
          throw new Error(`ATS check failed (HTTP ${res.status}). Please try again.`);
        }
      }

      // 202 — analysis is running in the background. Poll for the result
      // instead of holding one request open (that long hold is exactly
      // what was causing the "mystery" failures: Render's edge proxy has
      // its own ~30s timeout that no amount of client patience can extend).
      const { jobId, cvRef: newCvRef } = await res.json();
      const POLL_INTERVAL_MS = 2000;
      const MAX_WAIT_MS = 120_000; // generous — a real gpt-4o run rarely exceeds 45s
      const startedAt = Date.now();

      // eslint-disable-next-line no-constant-condition
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        const pollRes = await fetch(`/api/tools/ats-check/status/${jobId}`, { credentials: "include" });
        const pollBody = await pollRes.json().catch(() => ({} as any));

        if (pollBody?.status === "processing") {
          if (Date.now() - startedAt > MAX_WAIT_MS) {
            throw new Error("This is taking unusually long. Your result may still arrive in a moment — please check back, or try again.");
          }
          continue;
        }
        if (pollBody?.status === "error") {
          // The server returns the paid credit when the analysis fails.
          pay.restoreToken(token);
          throw new Error((pollBody.message ?? "ATS check failed. Please try again.") + " Your payment is kept — tap Check My CV to retry at no charge.");
        }
        // status === "done"
        const { status: _status, ...result } = pollBody;
        return { ...result, _cvRef: newCvRef ?? null } as ATSResult;
      }
    },
    onSuccess: (data: ATSResult) => {
      setWrongDoc(null);
      setCvRef(data._cvRef ?? null);
      try { if (data._cvRef) sessionStorage.setItem(CV_REF_STORAGE_KEY, data._cvRef); } catch { /* ignore */ }
      const { _cvRef: _omit, ...cacheable } = data;
      data = cacheable as ATSResult;
      setResult(data);
      setReportId(null);
      setReturnedFromLogin(false);
      // Always cache the result so it survives a login redirect
      try { sessionStorage.setItem(ATS_CACHE_KEY, JSON.stringify(data)); } catch {}
      if (!data.locked) generateReport(data);
    },
    onError: (err: any) => {
      if (err?.payment402) {
        pay.handle402(err.payment402);
        return;
      }
      if (err?.wrongDocument) {
        setWrongDoc(err.wrongDocument);
        setResult(null);
        return;
      }
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  // Pay (once) then run. If there's no paid credit yet, open the M-Pesa/PayPal
  // pop-up and run the check automatically the moment payment confirms.
  async function runCheck(f: File, forceAnalyze = false, freshToken?: string) {
    const token = freshToken ?? pay.scanToken ?? "";
    if (!token) {
      const pinned = await pinFileInMemory(f).catch(() => f);
      pay.requestScan((t) => { void runCheck(pinned, forceAnalyze, t); }, { files: [pinned], fields: { jobDescription, targetCountry } });
      return;
    }
    checkCV({ file: f, forceAnalyze, token });
  }

  const handleFile = (f: File) => {
    const allowed = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];
    if (!allowed.includes(f.type)) {
      toast({ title: "Wrong file type", description: "Please upload a PDF or DOCX file.", variant: "destructive" });
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      toast({ title: "File too large", description: "Maximum file size is 5 MB.", variant: "destructive" });
      return;
    }
    setFile(f);
    setResult(null);
    setReturnedFromLogin(false);
    try { sessionStorage.removeItem(ATS_CACHE_KEY); } catch {}
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  };

  // 2026-08 (Tony): unified with ring + label thresholds. Green ≥ 68, amber
  // otherwise. No red — see ScoreRing comment.
  const scoreColor = result
    ? result.score >= 68 ? "text-green-600" : "text-amber-600"
    : "";

  const seoSchemas = [
    buildArticleSchema({
      title: "ATS CV Checker for Overseas Jobs",
      description: "Check if your CV will pass ATS systems used by recruiters in Canada, UK, UAE, and Australia. Get instant score, missing keywords & AI suggestions.",
      url: "https://workabroadhub.tech/tools/ats-cv-checker",
    }),
    buildFaqSchema(ATS_FAQS),
  ];

  return (
    <div className="min-h-screen bg-background pb-24">
      <pay.PayModal />
      <SeoHead
        title="ATS CV Checker for Overseas Jobs — KES 50 | WorkAbroad Hub"
        description="Check if your CV will pass ATS systems used by recruiters in Canada, UK, UAE, and Australia. Get your score, missing keywords & AI suggestions for KES 50 per check."
        keywords="ATS CV checker, ATS resume checker, overseas jobs CV, Kenya overseas jobs, international CV, UK jobs CV, Canada jobs CV, free ATS checker, ATS compatibility"
        canonicalPath="/tools/ats-cv-checker"
        schemas={seoSchemas}
      />

      {/* Header */}
      <div className="bg-primary px-4 pt-10 pb-6 text-white">
        <Link href="/tools">
          <button className="flex items-center gap-1 text-slate-200 text-sm mb-4 hover:text-white" data-testid="link-back-tools">
            <ArrowLeft className="h-4 w-4" /> Tools
          </button>
        </Link>
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 bg-white/20 rounded-xl flex items-center justify-center">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold" data-testid="text-page-title">CV Health Check</h1>
            <p className="text-slate-200 text-xs">Is your CV getting ignored? Let's find out.</p>
          </div>
          <Badge className="ml-auto bg-white/20 text-white border-white/30 text-xs">
            <Sparkles className="h-3 w-3 mr-1" /> {pay.hasCredit ? "Paid ✓" : `KES ${pay.price}`}
          </Badge>
        </div>
      </div>

      <div className="max-w-xl mx-auto px-4 mt-4 space-y-4">
        <AiDisclaimer className="mb-4" />
        {/* Intro / Guide */}
        <div className="bg-primary/5 dark:bg-blue-900/20 border border-primary/20 dark:border-blue-700 rounded-xl p-4 space-y-2">
          <p className="text-sm font-semibold text-primary dark:text-slate-300">Why ATS matters for overseas job applications</p>
          <p className="text-xs text-primary dark:text-blue-300 leading-relaxed">
            99% of large employers in the UK, Canada, UAE, and Australia use Applicant Tracking Systems (ATS) to automatically filter CVs. If your CV uses tables, text boxes, graphics, or missing section headers, ATS software cannot read it — and you are rejected before any human sees your application.
          </p>
          <ul className="text-xs text-primary dark:text-blue-300 space-y-1 list-none">
            <li className="flex items-start gap-1.5"><CheckCircle className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" /> Upload your CV (PDF or Word)</li>
            <li className="flex items-start gap-1.5"><CheckCircle className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" /> Get an ATS score from 0–100 with AI analysis</li>
            <li className="flex items-start gap-1.5"><CheckCircle className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" /> See missing keywords, formatting issues, and suggestions</li>
          </ul>
        </div>
      </div>

      <div className="max-w-xl mx-auto px-4 mt-4 space-y-4">
        {/* Upload card */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Upload Your CV</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div
              className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                dragOver
                  ? "border-primary bg-primary/5 dark:bg-blue-900/20"
                  : "border-muted hover:border-primary/40 hover:bg-muted/30"
              }`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileRef.current?.click()}
              data-testid="upload-drop-zone"
            >
              <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
              {file ? (
                <div>
                  <p className="text-sm font-medium text-primary">{file.name}</p>
                  <p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(0)} KB</p>
                </div>
              ) : (
                <>
                  <p className="text-sm font-medium mb-1">Drop your CV here or click to browse</p>
                  <p className="text-xs text-muted-foreground">PDF or DOCX · Max 5 MB</p>
                </>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx"
              className="hidden"
              data-testid="input-file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
            />

            {/* 2026-08 Phase 2 — optional deep-report inputs.
                Collapsed by default so casual users get the same simple UX,
                but pros can paste a JD + pick a country for job-specific
                match analysis + country-specific readiness scoring. Both
                are optional; blank = general scan. */}
            <div className="border rounded-lg bg-muted/20">
              <button
                type="button"
                onClick={() => setAdvancedOpen(!advancedOpen)}
                className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium hover:bg-muted/40 rounded-lg transition-colors"
                data-testid="button-toggle-advanced"
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  Advanced (optional)
                  {(jobDescription.trim().length >= 40 || targetCountry) && (
                    <Badge variant="outline" className="border-primary/20 text-primary bg-primary/5 text-[10px] ml-1">
                      {[jobDescription.trim().length >= 40 && "JD", targetCountry].filter(Boolean).join(" + ")}
                    </Badge>
                  )}
                </span>
                <ChevronRight className={`h-4 w-4 transition-transform ${advancedOpen ? "rotate-90" : ""}`} />
              </button>

              {advancedOpen && (
                <div className="px-3 pb-3 pt-1 space-y-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium flex items-center justify-between" htmlFor="ats-target-country">
                      <span>Target country <span className="text-muted-foreground">(for country-specific advice)</span></span>
                    </label>
                    <select
                      id="ats-target-country"
                      value={targetCountry}
                      onChange={(e) => setTargetCountry(e.target.value)}
                      className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      data-testid="select-target-country"
                    >
                      <option value="">— No specific country —</option>
                      <option value="Canada">Canada</option>
                      <option value="USA">USA</option>
                      <option value="United Kingdom">United Kingdom</option>
                      <option value="Australia">Australia</option>
                      <option value="Germany">Germany</option>
                      <option value="Netherlands">Netherlands</option>
                      <option value="Ireland">Ireland</option>
                      <option value="New Zealand">New Zealand</option>
                      <option value="Saudi Arabia">Saudi Arabia</option>
                      <option value="UAE">UAE</option>
                      <option value="Qatar">Qatar</option>
                      <option value="Europe">Europe (general)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium flex items-center justify-between" htmlFor="ats-job-desc">
                      <span>Paste the job description <span className="text-muted-foreground">(for job-specific match)</span></span>
                      <span className={`text-[10px] ${jobDescription.length > 8000 ? "text-rose-600" : "text-muted-foreground"}`}>
                        {jobDescription.length} / 8000
                      </span>
                    </label>
                    <textarea
                      id="ats-job-desc"
                      value={jobDescription}
                      onChange={(e) => setJobDescription(e.target.value.slice(0, 8000))}
                      rows={5}
                      placeholder="Paste the full job description here (title, requirements, responsibilities). Leave blank for a general CV scan."
                      className="w-full rounded-md border border-input bg-background p-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring min-h-[100px]"
                      data-testid="textarea-job-description"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      When provided, the report includes a full 8-dimension Job Match section with missing qualifications and suggested improvements.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <Button
              className="w-full"
              disabled={!file || isPending}
              onClick={() => file && runCheck(file)}
              data-testid="button-check-cv"
            >
              {isPending ? (
                <>
                  <Sparkles className="h-4 w-4 mr-2 animate-spin" />
                  Analysing CV…
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-2" />
                  {pay.hasCredit ? "Check My CV — paid ✓" : `Check My CV — KES ${pay.price}`}
                </>
              )}
            </Button>

            <p className="text-xs text-center text-muted-foreground">
              KES {pay.price} per check · M-Pesa or PayPal · full report included. Your CV is analysed by AI and kept privately for 7 days so you can revamp it without re-uploading — then deleted.
            </p>
          </CardContent>
        </Card>

        {/* Wrong-document redirect */}
        {wrongDoc && (
          <div className="space-y-4 mb-6">
            <WrongDocumentCard
              payload={wrongDoc}
              onTryAnother={() => { setWrongDoc(null); setFile(null); }}
              onAnalyzeAnyway={file ? () => runCheck(file, true) : undefined}
            />
          </div>
        )}

        {/* Results */}
        {result && (
          <div className="space-y-4" data-testid="section-ats-results">
            {/* 2026-12-30: their ORIGINAL CV (before our revamp) was uploaded. */}
            {result.revampRecognition?.kind === "original" && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" data-testid="banner-original-cv">
                <p className="font-semibold">This looks like your original CV — the one from before we revamped it on{" "}
                  {new Date(result.revampRecognition.revampedAt).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })}.</p>
                <p className="mt-1 text-xs leading-relaxed">
                  The issues below are in the old file. Your revamped CV
                  {typeof result.revampRecognition.deliveredScore === "number" ? <> scored <strong>{result.revampRecognition.deliveredScore}%</strong></> : null}
                  {" "}— upload that one (from the download link we sent you by email/WhatsApp) to check it.
                  {result.revampRecognition.freeCheck ? " This check was free: your KES 50 credit is still available." : ""}
                </p>
              </div>
            )}
            {/* CV we delivered — show the honoured score and what we fixed, no sales pitch. */}
            {result.deliveredCv || result.revampRecognition?.kind === "revamped" ? (
              <Card>
                <CardContent className="p-6 text-center">
                  <ScoreRing score={result.score} grade={result.grade} />
                  {result.summary && <p className="text-xs text-muted-foreground mt-2 max-w-xs mx-auto">{result.summary}</p>}
                  <div className="mt-4 inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-left max-w-md mx-auto" data-testid="badge-delivered-cv-honoured">
                    <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <div className="text-[11px] leading-snug text-emerald-800 dark:text-emerald-200">
                      <strong>We recognise this CV</strong> — WorkAbroad Hub revamped it on{" "}
                      {new Date(result.deliveredCv ? (result.deliveredCv as any).at : result.revampRecognition!.revampedAt).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })}.
                      {result.deliveredCv
                        ? <> Our checker measured it at <strong>{(result.deliveredCv as any).score}%</strong> on delivery, so the same file always shows the same score here.</>
                        : <> You've made some changes since, so this is a fresh score for the current version.</>}
                      {result.revampRecognition?.freeCheck ? <> <strong>This check was free</strong> — your KES 50 credit is still available.</> : null}
                    </div>
                  </div>
                  {result.revampRecognition?.fixed && result.revampRecognition.fixed.length > 0 && (
                    <div className="mt-4 text-left max-w-md mx-auto" data-testid="list-revamp-fixed">
                      <p className="text-xs font-semibold mb-2">What we fixed in your CV</p>
                      <ul className="space-y-1.5">
                        {result.revampRecognition.fixed.map((f, i) => (
                          <li key={i} className="flex items-start gap-2 text-xs">
                            <CheckCircle className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span><strong>{f.title}</strong>{f.detail ? <span className="text-muted-foreground"> — {f.detail}</span> : null}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CardContent>
              </Card>
            ) : (
              /* 2026-11-30 (CV conversion brief): score band + honest findings +
                 benefits + one-tap revamp reusing this CV — for everyone. */
              <CvAssessmentConversion result={result} cvRef={cvRef} />
            )}

            {result.summary && !result.deliveredCv && result.revampRecognition?.kind !== "revamped" && (
              <p className="text-xs text-muted-foreground text-center max-w-md mx-auto">{result.summary}</p>
            )}

            <div className="flex justify-center">
              <AskNanjilaButton topic="cv" summary={`score ${result.score}/100`} variant="outline" />
            </div>

            {reportId && !result.locked && <ReportShareBar toolName="ats" reportId={reportId} />}

            {result.locked && !user ? (
              <Card className="border-primary/20 bg-primary/5 dark:bg-blue-900/10 dark:border-blue-800">
                <CardContent className="p-5 text-center space-y-2">
                  <h3 className="text-sm font-semibold">Want the detailed report too?</h3>
                  <p className="text-xs text-muted-foreground">Sign in free to see your strengths and the full breakdown — no charge.</p>
                  <Link href="/login?next=/tools/ats-cv-checker">
                    <Button variant="outline" className="w-full" data-testid="button-sign-in-for-full">
                      Sign In (free) <ChevronRight className="h-4 w-4 ml-1" />
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ) : returnedFromLogin ? (
              <Card className="border-green-200 bg-green-50 dark:bg-green-900/10 dark:border-green-800">
                <CardContent className="p-6 text-center space-y-3">
                  <CheckCircle className="h-8 w-8 mx-auto text-green-500" />
                  <h3 className="font-semibold text-green-800 dark:text-green-300">You're signed in!</h3>
                  <p className="text-sm text-muted-foreground">Re-upload your CV above to get your full report.</p>
                  <Button variant="outline" className="w-full border-green-400 text-green-700 dark:text-green-400" onClick={() => fileRef.current?.click()} data-testid="button-reupload-cv">
                    <Upload className="h-4 w-4 mr-2" /> Re-upload CV for Full Report
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <>
                {result.strengths && result.strengths.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500" /> Strengths ({result.strengths.length})
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="space-y-2">
                        {result.strengths.map((s, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm" data-testid={`strength-${i}`}>
                            <CheckCircle className="h-4 w-4 text-green-500 shrink-0 mt-0.5" /><span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                )}

                {/* 2026-12-30: a CV we revamped — extra ideas are optional polish, not errors. */}
                {isPaid && (result.deliveredCv || result.revampRecognition?.kind === "revamped") &&
                  ((result.suggestions?.length ?? 0) > 0 || (result.missingKeywords?.length ?? 0) > 0) && (
                  <details className="rounded-lg border border-border bg-card" data-testid="details-optional-polish">
                    <summary className="cursor-pointer p-3 text-xs font-semibold select-none">
                      Optional extra polish (not errors — your revamped CV is ready to use)
                    </summary>
                    <div className="px-3 pb-3 space-y-3 text-xs text-muted-foreground">
                      {(result.missingKeywords?.length ?? 0) > 0 && (
                        <div>
                          <p className="mb-1">Keywords you could add, only if they are true for you and match the job:</p>
                          <div className="flex flex-wrap gap-1.5">
                            {result.missingKeywords!.map((k, i) => <Badge key={i} variant="outline" className="text-[11px]">{k}</Badge>)}
                          </div>
                        </div>
                      )}
                      {(result.suggestions?.length ?? 0) > 0 && (
                        <ul className="list-disc pl-4 space-y-1">
                          {result.suggestions!.map((s, i) => <li key={i}>{s}</li>)}
                        </ul>
                      )}
                    </div>
                  </details>
                )}

                {/* Paid plans keep the complete deep report. */}
                {isPaid && !(result.deliveredCv || result.revampRecognition?.kind === "revamped") && (
                  <>
                    {result.missingKeywords && result.missingKeywords.length > 0 && (
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm flex items-center gap-2"><AlertCircle className="h-4 w-4 text-amber-500" /> Missing Keywords</CardTitle>
                        </CardHeader>
                        <CardContent>
                          <div className="flex flex-wrap gap-2">
                            {result.missingKeywords.map((k, i) => (
                              <Badge key={i} variant="outline" className="text-xs border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-300" data-testid={`keyword-${i}`}>{k}</Badge>
                            ))}
                          </div>
                        </CardContent>
                      </Card>
                    )}
                    {result.suggestions && result.suggestions.length > 0 && (
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm flex items-center gap-2"><Star className="h-4 w-4 text-primary" /> Suggestions</CardTitle>
                        </CardHeader>
                        <CardContent>
                          <ul className="space-y-2">
                            {result.suggestions.map((s, i) => (
                              <li key={i} className="flex items-start gap-2 text-sm" data-testid={`suggestion-${i}`}>
                                <span className="h-5 w-5 rounded-full bg-primary/10 dark:bg-blue-900/30 text-primary dark:text-blue-400 flex items-center justify-center text-xs font-bold shrink-0">{i + 1}</span>
                                <span>{s}</span>
                              </li>
                            ))}
                          </ul>
                        </CardContent>
                      </Card>
                    )}
                    {result.report && <ATSFullReport report={result.report} />}
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* FAQ Section */}
      <div className="max-w-xl mx-auto px-4 mt-6 space-y-3" data-testid="faq-section-ats">
        <div className="flex items-center gap-2 mb-1">
          <HelpCircle className="h-4 w-4 text-primary" />
          <p className="text-sm font-semibold">Frequently Asked Questions</p>
        </div>
        {ATS_FAQS.map((faq, i) => (
          <details key={i} className="group rounded-lg border border-border bg-card" data-testid={`faq-item-${i}`}>
            <summary className="flex items-center justify-between cursor-pointer p-3 text-xs font-semibold select-none marker:hidden list-none">
              {faq.q}
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0 ml-2 group-open:rotate-90 transition-transform" />
            </summary>
            <div className="px-3 pb-3 text-xs text-muted-foreground leading-relaxed">{faq.a}</div>
          </details>
        ))}
      </div>

      {/* Internal links */}
      <div className="max-w-xl mx-auto px-4 mt-6 pb-4">
        <p className="text-xs text-muted-foreground font-semibold mb-2">Related tools & services</p>
        <div className="flex flex-wrap gap-2">
          <Link href="/tools/cv-templates"><span className="text-xs text-primary dark:text-blue-400 underline underline-offset-2">Free CV Templates</span></Link>
          <span className="text-xs text-muted-foreground">·</span>
          <Link href="/dashboard#job-destinations"><span className="text-xs text-primary dark:text-blue-400 underline underline-offset-2">Verified Job Portals</span></Link>
          <span className="text-xs text-muted-foreground">·</span>
          <Link href="/tools/job-scam-checker"><span className="text-xs text-primary dark:text-blue-400 underline underline-offset-2">Job Scam Checker</span></Link>
          <span className="text-xs text-muted-foreground">·</span>
          <Link href="/services"><span className="text-xs text-primary dark:text-blue-400 underline underline-offset-2">CV Writing Service</span></Link>
          <span className="text-xs text-muted-foreground">·</span>
          <Link href="/login?next=/tools/ats-cv-checker"><span className="text-xs text-primary dark:text-blue-400 underline underline-offset-2">Create Free Account</span></Link>
        </div>
      </div>

    </div>
  );
}
