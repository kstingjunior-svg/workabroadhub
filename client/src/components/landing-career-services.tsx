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
 * 2026-11-30 polish: "CHECK MY CV FREE" secondary CTA under the intro; three
 * equal-height cards side by side from md up, stacked on mobile; Revamp keeps
 * a subtle green border.
 */
import { Link } from "wouter";
import { ArrowRight, FilePlus2, Mail, PenSquare, ScanSearch } from "lucide-react";

type Card = {
  key: string; title: string; price: number; icon: typeof PenSquare;
  body: string; cta: string; to: string; primary?: boolean;
};

const CARDS: Card[] = [
  { key: "revamp", title: "REVAMP YOUR CV", price: 200, icon: PenSquare, primary: true,
    body: "Improve your CV's professional wording, ATS formatting, structure and presentation.",
    cta: "IMPROVE MY CV", to: "/services/order/cv_fix_lite" },
  { key: "write-cv", title: "WRITE MY CV FROM SCRATCH", price: 300, icon: FilePlus2,
    body: "Don't have a CV? We'll create one professionally using your education, skills and work experience.",
    cta: "CREATE MY CV", to: "/tools/write-from-scratch?type=cv" },
  { key: "cover-letter", title: "WRITE MY COVER LETTER", price: 300, icon: Mail,
    body: "Get a professionally written cover letter tailored to your job application.",
    cta: "GET MY COVER LETTER", to: "/tools/write-from-scratch?type=cover_letter" },
];

const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

export function LandingCareerServices() {
  return (
    <section id="career-services" className="py-14 sm:py-20 px-4 sm:px-6 lg:px-8 bg-muted/50 dark:bg-slate-950">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Heading */}
        <div className="rounded-3xl bg-[hsl(var(--navy))] px-5 py-7 sm:px-10 sm:py-9 text-center shadow-lg">
          <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight">
            Get Your CV Professionally Prepared in <span className="text-emerald-400">3 Minutes</span>
          </h2>
          <p className="mt-3 text-sm sm:text-base text-slate-300">
            Revamp your existing CV, create a new CV from scratch, or get a professional cover letter. Fast, affordable and professional.
          </p>
          <p className="mt-3 text-xs sm:text-sm font-bold tracking-wide text-emerald-400">AFFORDABLE • FAST • PROFESSIONAL</p>

          {/* 2026-11-30 polish: free ATS check as a clear secondary CTA, right under the intro. */}
          <div className="mt-5 sm:mt-6 flex flex-col items-center gap-2">
            <Link href="/tools/ats-cv-checker"
              className="inline-flex items-center justify-center gap-2 min-h-[48px] w-full sm:w-auto px-6 rounded-xl border-2 border-emerald-400 text-emerald-300 hover:bg-emerald-500 hover:text-white font-bold text-base transition"
              data-testid="link-free-cv-check">
              <ScanSearch className="h-5 w-5" aria-hidden="true" /> CHECK MY CV — KES 50
            </Link>
            <p className="text-sm text-slate-300">Discover your CV score and find out what needs improvement.</p>
          </div>
        </div>

        {/* Cards */}
        <div className="rounded-3xl bg-[hsl(var(--navy))] p-4 sm:p-6 shadow-lg">
          <div className="text-center mb-4 sm:mb-5">
            <h3 className="text-xl sm:text-2xl font-extrabold text-white">Choose What You Need</h3>
            <p className="text-sm sm:text-base text-slate-300 mt-1">Professional career documents at affordable prices</p>
          </div>
          {/* 2026-12-07 UI audit: same three cards, clearer hierarchy —
              titles (Tony's wording) in a fixed 2-line slot so the prices line
              up across cards, brighter body text (contrast), real links
              (keyboard/middle-click/SEO) with visible focus rings. */}
          <ul className="grid gap-4 md:grid-cols-3 items-stretch" role="list">
            {CARDS.map((c) => {
              const Icon = c.icon;
              return (
                <li key={c.key}
                  className={`relative h-full rounded-2xl border p-5 sm:p-6 flex flex-col ${c.primary ? "border-2 border-emerald-500 bg-emerald-950/25 shadow-[0_0_0_4px_rgba(16,185,129,0.08)]" : "border-slate-700 bg-[hsl(var(--navy-2))]"}`}
                  data-testid={`landing-service-card-${c.key}`}>
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15" aria-hidden="true">
                    <Icon className="h-6 w-6 text-emerald-400" />
                  </span>
                  <h4 className="mt-4 text-base sm:text-lg font-extrabold tracking-wide text-white leading-snug md:min-h-[3.25rem]">{c.title}</h4>
                  <p className="mt-1 flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold tabular-nums text-emerald-400">{kes(c.price)}</span>
                    <span className="text-xs font-medium text-slate-400">one-off</span>
                  </p>
                  <p className="mt-3 text-[15px] text-slate-200 leading-relaxed flex-1">{c.body}</p>
                  <Link href={c.to}
                    className={`mt-6 w-full min-h-[52px] rounded-xl font-extrabold text-sm sm:text-base tracking-wide inline-flex items-center justify-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--navy))] ${c.primary
                      ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                      : "border border-emerald-500/70 text-emerald-300 hover:bg-emerald-600 hover:text-white"}`}
                    data-testid={`btn-service-${c.key}`}>
                    {c.cta} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="mt-5 text-center text-sm text-slate-300">Pay once • No subscriptions • Download your documents</p>
        </div>

        <div className="flex items-center justify-center text-sm">
          <Link href="/services" className="inline-flex items-center gap-1 text-muted-foreground dark:text-slate-300 hover:underline" data-testid="link-see-all-services">
            See all career services <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
