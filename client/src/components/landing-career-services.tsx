/**
 * Landing — Career documents (2026-11-30, Tony's CV-conversion brief, Part 1).
 *
 * "Get Your CV Professionally Prepared in 3 Minutes" + three cards:
 *   REVAMP YOUR CV            KES 200 → /services/order/cv_fix_lite
 *   WRITE MY CV FROM SCRATCH  KES 300 → /tools/write-from-scratch?type=cv
 *   WRITE MY COVER LETTER     KES 300 → /tools/write-from-scratch?type=cover_letter
 * Prices are the live server prices (cv_fix_lite row; Write-from-Scratch
 * PRICE_KES = 300). SoP is no longer a headline card — it stays on /services.
 * Sits directly below the agency/report section, above the free toolkit.
 */
import { Link, useLocation } from "wouter";
import { ArrowRight, FilePlus2, Mail, PenSquare } from "lucide-react";

type Card = {
  key: string; title: string; price: number; icon: typeof PenSquare;
  body: string; cta: string; to: string; primary?: boolean; wide?: boolean;
};

const CARDS: Card[] = [
  { key: "revamp", title: "REVAMP YOUR CV", price: 200, icon: PenSquare, primary: true,
    body: "Already have a CV? We'll professionally improve its formatting, structure, wording and presentation.",
    cta: "IMPROVE MY CV", to: "/services/order/cv_fix_lite" },
  { key: "write-cv", title: "WRITE MY CV FROM SCRATCH", price: 300, icon: FilePlus2,
    body: "Don't have a CV? We'll create a professional CV from scratch using your personal details, education and work experience.",
    cta: "CREATE MY CV", to: "/tools/write-from-scratch?type=cv" },
  { key: "cover-letter", title: "WRITE MY COVER LETTER", price: 300, icon: Mail, wide: true,
    body: "Need a cover letter for a job application? We'll write a professional, tailored cover letter for you.",
    cta: "GET MY COVER LETTER", to: "/tools/write-from-scratch?type=cover_letter" },
];

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

export function LandingCareerServices() {
  const [, navigate] = useLocation();
  return (
    <section id="career-services" className="py-14 sm:py-20 px-4 sm:px-6 lg:px-8 bg-slate-50 dark:bg-slate-950">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Heading */}
        <div className="rounded-3xl bg-[#07101f] px-5 py-7 sm:px-10 sm:py-9 text-center shadow-lg">
          <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight">
            Get Your CV Professionally Prepared in <span className="text-emerald-400">3 Minutes</span>
          </h2>
          <p className="mt-3 text-sm sm:text-base text-slate-300">
            Revamp your existing CV, create a new CV from scratch, or get a professional cover letter. Fast, affordable and professional.
          </p>
          <p className="mt-3 text-xs sm:text-sm font-bold tracking-wide text-emerald-400">AFFORDABLE • FAST • PROFESSIONAL</p>
        </div>

        {/* Cards */}
        <div className="rounded-3xl bg-[#07101f] p-4 sm:p-6 shadow-lg">
          <div className="text-center mb-4 sm:mb-5">
            <h3 className="text-xl sm:text-2xl font-extrabold text-white">Choose What You Need</h3>
            <p className="text-sm text-slate-400 mt-1">Professional career documents at affordable prices</p>
          </div>
          <div className="grid gap-3 sm:gap-4 sm:grid-cols-2">
            {CARDS.map((c) => {
              const Icon = c.icon;
              return (
                <div key={c.key}
                  className={`rounded-2xl border p-5 flex flex-col ${c.wide ? "sm:col-span-2" : ""} ${c.primary ? "border-emerald-500/80 bg-emerald-950/20" : "border-slate-700 bg-[#0b1628]"}`}
                  data-testid={`landing-service-card-${c.key}`}>
                  <Icon className="h-7 w-7 text-emerald-400" />
                  <p className="mt-3 text-base sm:text-lg font-extrabold tracking-wide text-white">{c.title}</p>
                  <p className="mt-2 text-3xl font-black text-emerald-400">{kes(c.price)}</p>
                  <p className="mt-2 text-sm text-slate-300 leading-relaxed flex-1">{c.body}</p>
                  <button type="button" onClick={() => navigate(c.to)}
                    className={`mt-4 w-full min-h-[48px] rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 transition ${c.primary
                      ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                      : "border border-emerald-500/70 text-emerald-300 hover:bg-emerald-600 hover:text-white"}`}
                    data-testid={`btn-service-${c.key}`}>
                    {c.cta} <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
          <p className="mt-4 text-center text-xs sm:text-sm text-slate-400">Pay once • No subscriptions • Download your documents</p>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-x-6 gap-y-2 text-sm">
          <Link href="/tools/ats-cv-checker" className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline" data-testid="link-free-cv-check">
            Not sure? Check your CV free first →
          </Link>
          <Link href="/services" className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline" data-testid="link-see-all-services">
            See all career services <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
