/**
 * Homepage hero — 2026-12 redesign ("future of employment + revenue engine").
 *
 * Immersive navy band: AI command bar (hands the question to Nanjila), intent
 * chips straight into the paid/free tools, two CTAs, and a live "trust
 * console" with ONLY real numbers from the database (no invented stats).
 */
import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, CheckCircle2, FileSearch, Globe2, Mail, ShieldCheck, Sparkles, Users } from "lucide-react";
import { useLiveActivity } from "@/components/live-activity-feed";
import { useVisitorMetrics } from "@/hooks/use-live-visitor-count";
import nanjilaAvatarUrl from "@assets/generated_images/nanjila_avatar_288.webp";

interface PublicStats { totalUsers?: number | null; totalAgencies?: number | null; expiredAgencies?: number | null }

const fmt = (n: number | null | undefined) => (n == null ? "—" : Number(n).toLocaleString("en-KE"));

const INTENTS = [
  { label: "Check an agency", href: "#nea-verify", icon: ShieldCheck, testid: "hero-intent-agency" },
  { label: "Fix my CV — free score", href: "/tools/ats-cv-checker", icon: FileSearch, testid: "hero-intent-cv" },
  { label: "Screen a job offer", href: "/tools/offer-check", icon: Mail, testid: "hero-intent-offer" },
  { label: "Find jobs abroad", href: "#countries", icon: Globe2, testid: "hero-intent-jobs" },
] as const;

const EXAMPLES = [
  "Is this recruitment agency licensed?",
  "How do I get a work visa for Canada?",
  "Is my job offer from Dubai genuine?",
  "Make my CV pass ATS filters",
];

export function HomeHero({ onSignUp }: { onSignUp: () => void }) {
  const [q, setQ] = useState("");
  const { data: stats } = useQuery<PublicStats>({ queryKey: ["/api/public/stats"], staleTime: 5 * 60_000 });
  const { data: live } = useLiveActivity();
  const c = live?.counts ?? {};
  const v = useVisitorMetrics();
  const screened = (c.visaScreens ?? 0) + (c.offerScreens ?? 0) + (c.scamChecks ?? 0);

  function ask(e: FormEvent) {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent("nanjila:open", { detail: q.trim() ? { ask: q.trim() } : {} }));
    setQ("");
  }

  return (
    <section
      id="top"
      aria-labelledby="hero-heading"
      className="relative isolate overflow-hidden bg-[hsl(var(--navy))] text-white"
      data-testid="home-hero"
    >
      {/* Background: precision grid + two soft auroras (static on reduced-motion) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(rgba(255,255,255,0.045)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.045)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_30%,black,transparent)]" />
      <div aria-hidden="true" className="pointer-events-none absolute -top-40 left-[8%] -z-10 h-[34rem] w-[34rem] rounded-full bg-emerald-500/25 blur-[120px] animate-float-slow" />
      <div aria-hidden="true" className="pointer-events-none absolute top-10 right-[-6rem] -z-10 h-[30rem] w-[30rem] rounded-full bg-sky-500/20 blur-[120px] animate-float-slower" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-px bg-gradient-to-r from-transparent via-emerald-400/40 to-transparent" />

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-12 sm:pt-16 lg:pt-20 pb-14 sm:pb-20">
        <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] lg:gap-14">
          {/* ── Left: message + AI command bar ───────────────────────────── */}
          <div className="min-w-0 animate-fade-in">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-xs font-semibold text-emerald-200 backdrop-blur">
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              AI career platform for Kenyans going abroad
              {v.live != null && <span className="hidden sm:inline text-white/60">· {fmt(v.live)} online now</span>}
            </span>

            <h1
              id="hero-heading"
              data-testid="hero-heading"
              className="mt-6 text-[2.6rem] leading-[1.02] sm:text-6xl lg:text-[4.25rem] font-extrabold tracking-[-0.045em] text-white"
            >
              Work abroad.
              <br />
              <span className="bg-gradient-to-r from-emerald-300 via-teal-200 to-sky-300 bg-clip-text text-transparent">Safely. Smarter.</span>
            </h1>

            <p className="mt-6 max-w-xl text-base sm:text-lg leading-relaxed text-slate-300">
              Check agencies and job offers before you pay, get an ATS-ready CV, and find real overseas openings —
              guided by <strong className="font-semibold text-white">Nanjila</strong>, your AI career assistant.
            </p>

            {/* AI command bar */}
            <form onSubmit={ask} className="mt-8 max-w-xl" role="search" aria-label="Ask Nanjila">
              <div className="group flex items-center gap-2 rounded-2xl border border-white/15 bg-white/[0.07] p-2 pl-4 shadow-[0_0_0_1px_rgba(255,255,255,0.02),0_20px_60px_-20px_rgba(16,185,129,0.45)] backdrop-blur-xl transition focus-within:border-emerald-300/60 focus-within:bg-white/[0.1]">
                <Sparkles className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
                <label htmlFor="hero-ask" className="sr-only">Ask Nanjila a question</label>
                <input
                  id="hero-ask"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={`Ask Nanjila — e.g. “${EXAMPLES[0]}”`}
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] text-white placeholder:text-slate-400 focus:outline-none"
                  maxLength={500}
                  data-testid="hero-ask-input"
                />
                <button
                  type="submit"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-bold text-[hsl(var(--navy))] transition hover:bg-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  data-testid="hero-ask-submit"
                >
                  <span className="hidden sm:inline">Ask Nanjila</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </form>

            {/* Intent chips */}
            <nav className="mt-4 flex flex-wrap gap-2" aria-label="Popular tasks">
              {INTENTS.map(({ label, href, icon: Icon, testid }) => {
                const cls = "inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-3.5 py-2 text-[13px] font-medium text-slate-200 transition hover:border-emerald-300/50 hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300";
                return href.startsWith("#")
                  ? <a key={label} href={href} className={cls} data-testid={testid}><Icon className="h-4 w-4 text-emerald-300" aria-hidden="true" />{label}</a>
                  : <Link key={label} href={href} className={cls} data-testid={testid}><Icon className="h-4 w-4 text-emerald-300" aria-hidden="true" />{label}</Link>;
              })}
            </nav>

            {/* CTAs */}
            <div className="mt-9 flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={onSignUp}
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-white px-7 text-base font-bold text-[hsl(var(--navy))] shadow-lg shadow-black/20 transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                data-testid="button-hero-cta"
              >
                Create free account <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <a
                href="#nea-verify"
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/[0.04] px-7 text-base font-semibold text-white transition hover:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                data-testid="button-hero-cta-verify"
              >
                <ShieldCheck className="h-5 w-5 text-emerald-300" aria-hidden="true" /> Check an agency free
              </a>
            </div>

            <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-slate-400">
              {["No recruitment fees", "Pay by M-Pesa or card", "Official sources linked"].map((t) => (
                <li key={t} className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />{t}</li>
              ))}
            </ul>
          </div>

          {/* ── Right: live trust console (real data only) ──────────────── */}
          <div className="relative min-w-0 animate-fade-in [animation-delay:120ms]">
            <div aria-hidden="true" className="absolute -inset-px rounded-[22px] bg-gradient-to-br from-emerald-400/40 via-white/5 to-sky-400/30" />
            <div className="relative rounded-[21px] border border-white/10 bg-[#0d2140]/80 p-5 sm:p-6 shadow-2xl backdrop-blur-xl">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" /> Live trust console
                </p>
                <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] font-medium text-slate-400">from our database</span>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-3">
                {[
                  { icon: Users, value: fmt(stats?.totalUsers), label: "Registered members", hint: v.today != null ? `${fmt(v.today)} visitors today` : "", tone: "text-emerald-300" },
                  { icon: BadgeCheck, value: fmt(stats?.totalAgencies), label: "Agencies on the NEA register", hint: stats?.expiredAgencies != null ? `${fmt(stats.expiredAgencies)} expired licences` : "", tone: "text-sky-300" },
                  { icon: FileSearch, value: fmt(c.cvChecks), label: "CVs checked for ATS", hint: "free CV score", tone: "text-teal-200" },
                  { icon: ShieldCheck, value: screened ? fmt(screened) : "—", label: "Jobs, visas & offers screened", hint: "with the official way to confirm", tone: "text-amber-200" },
                ].map((m) => (
                  <div key={m.label} className="rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4">
                    <m.icon className={`h-5 w-5 ${m.tone}`} aria-hidden="true" />
                    <p className="mt-3 text-2xl sm:text-[1.7rem] font-extrabold tabular-nums tracking-tight text-white">{m.value}</p>
                    <p className="mt-1 text-[13px] font-medium leading-snug text-slate-300">{m.label}</p>
                    {m.hint && <p className="mt-0.5 text-[11px] text-slate-500">{m.hint}</p>}
                  </div>
                ))}
              </div>

              <a href="#nea-verify" className="group mt-4 flex items-center gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.07] p-4 transition hover:bg-emerald-400/[0.12]" data-testid="hero-console-agency">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-400/15"><ShieldCheck className="h-5 w-5 text-emerald-300" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-white">Paying an agent? Check their licence first.</span>
                  <span className="block text-xs text-slate-400">Free search of Kenya's public NEA register</span>
                </span>
                <ArrowRight className="h-4 w-4 text-emerald-300 transition group-hover:translate-x-0.5" aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent("nanjila:open", { detail: {} }))}
                className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3 text-left transition hover:bg-white/[0.07]"
                data-testid="hero-console-nanjila"
              >
                <img src={nanjilaAvatarUrl} alt="" width={40} height={40} className="h-10 w-10 rounded-full object-cover ring-2 ring-emerald-400/50" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-white">Nanjila · AI career assistant</span>
                  <span className="block text-xs text-slate-400">Talk or type — she can answer in her own voice</span>
                </span>
                <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">Online</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
