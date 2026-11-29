/**
 * Logged-in dashboard — "Get Your Documents in 3 Minutes Only." (2026-11-29, Tony)
 *
 * Replaces the three big "What do you need today?" cards and the old
 * Career Services grid. Exactly six document services, then Interview
 * Coaching, then a trust strip — matching the approved reference design.
 *
 * Prices for services sold through the order pipeline come from
 * /api/services (the same table checkout charges from); the fallback numbers
 * below are only used while that request is loading. Write-from-Scratch
 * (CV and cover letter) has its own server price, KES 300.
 */
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Timer, Files, FileText, FilePen, FileStack, Mail, HeartPulse, Check, ArrowRight,
  Flame, Crown, Mic, ShieldCheck, Zap, Download, Headset, Video, MessageSquare,
} from "lucide-react";

type Svc = { slug: string; price: number };

function usePrices(): Record<string, number> {
  // OWN cache key + fetcher (2026-11-29 fix). Sharing ["/api/services"] with
  // the Services page put the raw {services:[…]} object into a cache slot that
  // other pages read as a plain array → "(n ?? []).filter is not a function"
  // crashed /services, order pages and others after visiting the dashboard.
  const { data } = useQuery<Svc[]>({
    queryKey: ["dashboard-career-documents-prices"],
    queryFn: async () => {
      const r = await fetch("/api/services", { credentials: "include" });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j) ? j : Array.isArray(j?.services) ? j.services : [];
    },
    staleTime: 60_000,
  });
  const list: Svc[] = Array.isArray(data) ? data : [];
  const out: Record<string, number> = {};
  for (const s of list) if (s?.slug) out[s.slug] = Number(s.price);
  return out;
}

const kes = (n: number) => (n === 0 ? "FREE" : `KES ${n.toLocaleString("en-KE")}`);

type Card = {
  id: string;
  title: string;
  desc: string;
  benefits?: string[];
  price: number;
  cta: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: { label: string; icon?: React.ComponentType<{ className?: string }>; cls: string };
  theme: "blue" | "amber" | "navy" | "purple" | "pink" | "green";
};

const THEME: Record<Card["theme"], { card: string; iconWrap: string; icon: string; title: string; desc: string; price: string; btn: string; check: string }> = {
  blue:   { card: "bg-gradient-to-br from-sky-50 to-blue-50 border-blue-200", iconWrap: "bg-blue-100", icon: "text-blue-700", title: "text-[#0b1f3f]", desc: "text-slate-600", price: "text-[#0b1f3f]", btn: "bg-orange-500 hover:bg-orange-600 text-white", check: "text-green-600" },
  amber:  { card: "bg-gradient-to-br from-orange-50 to-amber-50 border-orange-200", iconWrap: "bg-orange-100", icon: "text-orange-600", title: "text-[#0b1f3f]", desc: "text-slate-600", price: "text-orange-600", btn: "bg-orange-500 hover:bg-orange-600 text-white", check: "text-green-600" },
  navy:   { card: "bg-[#0b1f3f] border-[#0b1f3f] ring-2 ring-orange-400/70", iconWrap: "bg-white/10", icon: "text-orange-300", title: "!text-white", desc: "text-slate-200", price: "!text-white", btn: "bg-orange-500 hover:bg-orange-600 text-white", check: "text-green-400" },
  purple: { card: "bg-gradient-to-br from-violet-50 to-purple-50 border-violet-200", iconWrap: "bg-violet-100", icon: "text-violet-700", title: "text-[#0b1f3f]", desc: "text-slate-600", price: "text-violet-800", btn: "bg-violet-700 hover:bg-violet-800 text-white", check: "text-green-600" },
  pink:   { card: "bg-gradient-to-br from-rose-50 to-pink-50 border-rose-200", iconWrap: "bg-rose-100", icon: "text-rose-600", title: "text-[#0b1f3f]", desc: "text-slate-600", price: "text-rose-600", btn: "bg-rose-600 hover:bg-rose-700 text-white", check: "text-green-600" },
  green:  { card: "bg-gradient-to-br from-emerald-50 to-green-50 border-emerald-200", iconWrap: "bg-emerald-100", icon: "text-emerald-600", title: "text-[#0b1f3f]", desc: "text-slate-600", price: "text-emerald-700", btn: "bg-emerald-700 hover:bg-emerald-800 text-white", check: "text-green-600" },
};

function DocCard({ c }: { c: Card }) {
  const t = THEME[c.theme];
  const Icon = c.icon;
  const BadgeIcon = c.badge?.icon;
  return (
    <div className={`relative flex flex-col rounded-2xl border p-4 sm:p-5 shadow-sm ${t.card}`} data-testid={`doc-card-${c.id}`}>
      {c.badge && (
        <span className={`absolute -top-3 right-4 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold shadow ${c.badge.cls}`}>
          {BadgeIcon && <BadgeIcon className="h-3.5 w-3.5" />}{c.badge.label}
        </span>
      )}
      <div className="flex items-start gap-3">
        <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${t.iconWrap}`}>
          <Icon className={`h-6 w-6 ${t.icon}`} />
        </div>
        <div className="min-w-0">
          <h3 className={`text-lg font-extrabold leading-tight ${t.title}`}>{c.title}</h3>
          <p className={`mt-1 text-sm leading-snug ${t.desc}`}>{c.desc}</p>
        </div>
      </div>
      {c.benefits && (
        <ul className="mt-3 space-y-1">
          {c.benefits.map((b) => (
            <li key={b} className={`flex items-start gap-2 text-sm ${t.desc}`}>
              <Check className={`mt-0.5 h-4 w-4 shrink-0 ${t.check}`} strokeWidth={3} />{b}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto pt-3">
        <p className={`text-2xl font-extrabold ${t.price}`} data-testid={`doc-price-${c.id}`}>{kes(c.price)}</p>
        <Link href={c.href} className={`mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-base font-bold shadow-sm transition-colors ${t.btn}`} data-testid={`doc-cta-${c.id}`}>
          {c.cta} <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}

export function DashboardCareerDocuments() {
  const p = usePrices();
  const price = (slug: string, fallback: number) => (typeof p[slug] === "number" && !Number.isNaN(p[slug]) ? p[slug] : fallback);

  const cards: Card[] = [
    {
      id: "cv-revamp", title: "CV Revamp", theme: "blue", icon: FileText,
      desc: "Improve your existing CV with professional formatting, stronger structure and ATS optimisation.",
      benefits: ["Better layout & structure", "ATS-friendly", "Recruiter-ready"],
      price: price("cv_fix_lite", 200), cta: "Revamp My CV", href: "/services/order/cv_fix_lite",
      badge: { label: "Popular", icon: Flame, cls: "bg-orange-500 text-white" },
    },
    {
      id: "write-cv", title: "Write My CV", theme: "amber", icon: FilePen,
      desc: "Create a professional CV from scratch using your personal and career details.",
      benefits: ["For all job levels", "Professional & modern format", "ATS-friendly"],
      price: 300, cta: "Create My CV", href: "/tools/write-from-scratch?type=cv",
    },
    {
      id: "bundle", title: "ATS CV + Cover Letter Bundle", theme: "navy", icon: FileStack,
      desc: "Get an ATS-optimised CV and a matching, customised cover letter for your target job.",
      benefits: ["2 professional documents (CV + Cover Letter)", "Tailored to your target role", "Higher chances of getting shortlisted"],
      price: price("ats_cover_bundle", 700), cta: "Get the Bundle", href: "/services/order/ats_cover_bundle",
      badge: { label: "Best Value", icon: Crown, cls: "bg-orange-500 text-white" },
    },
    {
      id: "cover-letter", title: "Cover Letter", theme: "purple", icon: Mail,
      desc: "Get a professional, tailored cover letter that highlights your skills, experience and suitability for the job.",
      price: 300, cta: "Create My Cover Letter", href: "/tools/write-from-scratch?type=cover_letter",
    },
    {
      id: "motivation", title: "Motivation Letter", theme: "pink", icon: Mail,
      desc: "A strong, formal motivation letter for jobs, EU opportunities and scholarships.",
      price: price("motivation_letter", 699), cta: "Create My Letter", href: "/services/order/motivation_letter",
    },
    {
      id: "health-check", title: "CV Health Check", theme: "green", icon: HeartPulse,
      desc: "Check your CV for ATS compatibility and recruiter-readiness. Get a detailed report with improvement tips.",
      price: 0, cta: "Check My CV Now", href: "/tools/ats-cv-checker",
      badge: { label: "FREE", cls: "bg-emerald-600 text-white" },
    },
  ];

  const interviewPrice = price("interview_coaching", 1500);

  return (
    <div className="space-y-5" data-testid="dashboard-career-documents">
      {/* ── ONE block: hero header + Career Documents (2026-11-29, Tony) ─── */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-md" data-testid="career-documents-block">
      <section className="relative overflow-hidden bg-gradient-to-r from-[#0b1f3f] via-[#102a52] to-[#16386b] px-5 py-6 sm:px-8 sm:py-7" aria-label="Get your documents in 3 minutes">
        <div className="absolute -left-10 -bottom-16 h-40 w-64 rounded-full bg-orange-500/30 blur-2xl" aria-hidden="true" />
        <div className="relative flex items-center gap-4 sm:gap-6">
          <div className="flex h-16 w-16 sm:h-20 sm:w-20 shrink-0 items-center justify-center rounded-full border-4 border-white/90 bg-white/5">
            <Timer className="h-9 w-9 sm:h-11 sm:w-11 text-white" />
          </div>
          <h1 className="font-extrabold italic leading-[1.05] tracking-tight">
            <span className="block text-2xl sm:text-4xl !text-white">Get Your Documents in</span>
            <span className="block text-3xl sm:text-5xl !text-orange-400">3 Minutes Only.</span>
            <span className="mt-1 block h-1.5 w-40 sm:w-64 rounded-full bg-orange-400" aria-hidden="true" />
          </h1>
          <div className="ml-auto hidden md:flex items-end gap-2" aria-hidden="true">
            <div className="rounded-xl bg-white/95 p-3 shadow-lg rotate-[-6deg]"><FileText className="h-10 w-10 text-blue-700" /></div>
            <div className="rounded-xl bg-white p-4 shadow-xl"><Files className="h-14 w-14 text-orange-500" /></div>
            <div className="rounded-xl bg-white/95 p-3 shadow-lg rotate-[6deg]"><Mail className="h-10 w-10 text-violet-700" /></div>
          </div>
        </div>
      </section>

      {/* ── Career Documents ─────────────────────────────────────────────── */}
      <section className="bg-white p-4 sm:p-6 dark:bg-white" aria-labelledby="career-docs-heading">
        <div className="mb-5 flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-400 to-orange-600 shadow">
            <Files className="h-7 w-7 text-white" />
          </div>
          <div>
            <h2 id="career-docs-heading" className="text-2xl sm:text-3xl font-extrabold !text-[#0b1f3f]">Career Documents</h2>
            <p className="text-sm sm:text-base text-slate-600">Get professional, recruiter-ready documents for your next career opportunity.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => <DocCard key={c.id} c={c} />)}
        </div>
      </section>
      </div>

      {/* ── Interview Coaching ───────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#0b1f3f] to-[#16386b] p-5 sm:p-7 shadow-md" aria-labelledby="interview-heading" data-testid="interview-coaching">
        <div className="absolute inset-x-0 bottom-0 h-1.5 bg-orange-500" aria-hidden="true" />
        <div className="relative grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
          <div className="flex gap-4">
            <div className="flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-purple-700 shadow">
              <Mic className="h-8 w-8 text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold uppercase tracking-wide !text-orange-400">Career Preparation</p>
              <h2 id="interview-heading" className="text-2xl sm:text-4xl font-extrabold !text-white">Interview Coaching</h2>
              <p className="mt-1 text-sm sm:text-base text-slate-200">
                Prepare confidently for your next job interview with role-specific questions, expert answers, practice sessions and professional guidance.
              </p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {["Practice Questions", "Model Answers", "Role-Specific Preparation", "Salary Negotiation Tips"].map((f) => (
                  <li key={f} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white">
                    <Check className="h-3.5 w-3.5 text-orange-300" strokeWidth={3} />{f}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="flex items-center gap-4 md:flex-col md:items-stretch">
            <div className="hidden lg:flex items-center justify-center rounded-xl bg-white/10 p-3" aria-hidden="true">
              <div className="flex items-center gap-2 rounded-lg bg-[#0b1f3f] px-4 py-3 ring-1 ring-white/20">
                <Video className="h-6 w-6 text-white" /><MessageSquare className="h-6 w-6 text-orange-300" />
              </div>
            </div>
            <div className="rounded-xl bg-white px-4 py-2 text-center shadow">
              <p className="text-xs font-semibold text-slate-500">Price</p>
              <p className="text-2xl font-extrabold text-orange-600" data-testid="interview-price">{kes(interviewPrice)}</p>
            </div>
            <Link href="/services/order/interview_coaching" className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-orange-500 px-5 text-base font-bold text-white shadow hover:bg-orange-600 md:flex-none" data-testid="interview-cta">
              Start Interview Coaching <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* ── Trust strip ──────────────────────────────────────────────────── */}
      <section className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-4 dark:bg-white" aria-label="Why customers trust us">
        {[
          { icon: ShieldCheck, t: "Secure Payments", s: "M-Pesa & PayPal" },
          { icon: Zap, t: "Instant Processing", s: "Get your document fast" },
          { icon: Download, t: "Download in PDF & Word", s: "Professional, easy to use" },
          { icon: Headset, t: "Trusted by Job Seekers", s: "In Kenya and abroad" },
        ].map(({ icon: I, t, s }) => (
          <div key={t} className="flex items-center gap-3">
            <I className={`h-7 w-7 shrink-0 ${t === "Instant Processing" ? "text-orange-500" : "text-[#0b1f3f]"}`} />
            <div className="min-w-0">
              <p className="text-sm font-bold !text-[#0b1f3f]">{t}</p>
              <p className="text-xs text-slate-600">{s}</p>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
