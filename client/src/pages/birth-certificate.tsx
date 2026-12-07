// ─────────────────────────────────────────────────────────────────────────────
// Birth Certificate — Kenya (Civil Registration Services + eCitizen + MoFA).
//
// What this page does:
//   - Covers ALL three Kenyan birth-certificate flows in one guide:
//       Flow A. New registration / late registration (birth never registered,
//               or being registered more than 6 months after birth).
//       Flow B. Replacement of a lost / damaged certified copy.
//       Flow C. Apostille / MoFA authentication of a certified copy for
//               international use (visa applications, overseas employment,
//               foreign school enrolment).
//   - Pulls real eCitizen, Civil Registration Services and MoFA links.
//   - Gated behind a paid plan — same paywall pattern as
//     /passport-application, /good-conduct, /helb-clearance.
// ─────────────────────────────────────────────────────────────────────────────

import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { usePageSeo } from "@/hooks/use-page-seo";
import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import {
  CheckCircle2, ArrowRight, ExternalLink, Crown,
  FileText, CreditCard, AlertCircle, Globe, RefreshCw, BabyIcon,
} from "lucide-react";

interface UserPlan {
  planId: string | null;
}

const ECITIZEN_URL  = "https://accounts.ecitizen.go.ke/en";
const CIVIL_REG_URL = "https://crs.ecitizen.go.ke";
const MOFA_URL      = "https://mfa.go.ke/?page_id=2462";

// Civil Registration fees (KES) — published by the Department of Civil
// Registration Services. Refreshed only when the government changes them.
const CIVIL_REG_FEES = [
  { label: "Notification of birth (within 6 months, at hospital)", price: "FREE",        note: "Issued the day baby is born" },
  { label: "New birth certificate — child under 6 months",        price: "KES 50",      note: "Standard fresh registration" },
  { label: "Late registration of birth (6 months – 1 year)",      price: "KES 200",     note: "Sub-county civil registrar" },
  { label: "Late registration of birth (over 1 year)",            price: "KES 300",     note: "Requires extra evidence (school records, baptism card, etc.)" },
  { label: "Replacement certified copy (lost / damaged)",         price: "KES 200",     note: "Apply via eCitizen — Civil Registration Services" },
  { label: "MoFA authentication (per document)",                  price: "KES 1,000",   note: "For non-Hague countries (UAE, KSA, Qatar, China, etc.)" },
  { label: "Apostille (for Hague Convention countries)",          price: "KES 1,500",   note: "UK, Germany, France, USA*, Canada, AU, NZ, etc." },
];

interface Step {
  n: number;
  title: string;
  body: string;
  cta?: { label: string; href?: string };
}

const FLOW_A_NEW_REGISTRATION: Step[] = [
  {
    n: 1,
    title: "Get the Notification of Birth from the hospital",
    body: "If the baby is under 6 months old: the maternity ward issues a Notification of Birth (sometimes called the 'pink/blue slip') for free, usually before you're discharged. Keep this safe — it's the foundation document. If you gave birth at home, get the village elder or chief to issue a confirmation letter instead.",
  },
  {
    n: 2,
    title: "Visit your nearest Sub-County Civil Registration office",
    body: "Find the office in the sub-county where the birth occurred — not where you live now. The registrar is usually in the same building as the Huduma Centre or the DC's office. Walk in with both parents' National IDs, the Notification of Birth and a black pen.",
  },
  {
    n: 3,
    title: "Fill in Form A1 (Registration of Birth)",
    body: "The registrar gives you Form A1. Fill in the child's full names (give the names you want on the certificate — this is hard to change later), date and place of birth, both parents' details exactly as they appear on their IDs, and the informant's signature (usually the mother or father).",
  },
  {
    n: 4,
    title: "Pay the registration fee",
    body: "Under 6 months: KES 50. Between 6 months and 1 year: KES 200 (late registration). Over 1 year: KES 300 plus evidence — baptism card, baby clinic card, school enrolment letter, or anything that proves the date and place of birth. Pay at the cashier and keep the receipt.",
  },
  {
    n: 5,
    title: "Submit the form and collect the certificate",
    body: "The registrar verifies, signs and stamps the certificate. In most counties you walk out with it the same day. In busy Nairobi/Mombasa registries, allow 1–3 working days. The certificate is A5 size, light green, with a serial number — that serial is what's needed for any future eCitizen replacement.",
  },
];

const FLOW_B_REPLACEMENT: Step[] = [
  {
    n: 1,
    title: "Sign in to eCitizen",
    body: "Visit ecitizen.go.ke and log in with your National ID number and password. If you've never registered an eCitizen account, sign up first — it takes 5 minutes and you'll need it for every Kenyan government service afterwards.",
    cta: { label: "Open eCitizen", href: ECITIZEN_URL },
  },
  {
    n: 2,
    title: "Open 'Civil Registration Services'",
    body: "From the eCitizen dashboard, click Civil Registration Services → Birth Certificate → 'Apply for a Replacement / Certified Copy'. If the original birth certificate is YOURS, you can apply for yourself. For a child, the parent applies.",
  },
  {
    n: 3,
    title: "Enter the original serial number (if known)",
    body: "On the form you'll be asked for the serial number of the original certificate. It's printed on the bottom-left of any old copy you have. If you've completely lost it: tick 'Serial unknown' and provide the date and place of birth, both parents' names and IDs, and the hospital where born. The registrar will search the records.",
  },
  {
    n: 4,
    title: "Pay KES 200 via M-Pesa",
    body: "Choose M-Pesa, enter your Safaricom number, accept the STK push, enter your PIN. You'll receive a payment confirmation SMS and an eCitizen receipt PDF. Print or save the receipt — you'll need it at collection.",
    cta: { label: "M-Pesa supported", href: undefined },
  },
  {
    n: 5,
    title: "Wait 7–21 working days, then collect",
    body: "The Department of Civil Registration verifies your application against their archives. You'll get an SMS when ready. Collect at the registry where the birth was originally registered (NOT where you live now). Bring: your National ID, the printed eCitizen receipt, and KES 200 cash for the file folder (sometimes charged).",
  },
];

const FLOW_C_AUTHENTICATED: Step[] = [
  {
    n: 1,
    title: "Confirm whether your destination country uses Apostille",
    body: "Kenya joined the Hague Apostille Convention in 2021. Hague countries (UK, Germany, France, USA, Canada, Australia, NZ, most of Europe + Latin America) accept an Apostille stamp. Non-Hague countries (UAE, Saudi Arabia, Qatar, Kuwait, Oman, China, Egypt) still require old-style MoFA authentication followed by embassy legalisation. Check your embassy's website before paying for the wrong stamp.",
  },
  {
    n: 2,
    title: "Get a fresh certified copy from Civil Registration",
    body: "Apostille / MoFA will ONLY authenticate a recent original or a freshly certified copy — usually issued within the last 6 months. If your certificate is older than that, apply for a replacement first (see Flow B above). The copy must show the original civil-registrar signature and stamp — photocopies are rejected.",
  },
  {
    n: 3,
    title: "Apply for Apostille (Hague countries) on eCitizen",
    body: "Go to eCitizen → Ministry of Foreign Affairs → 'Apostille Application'. Upload a clear scan of the certificate, pay KES 1,500 per document via M-Pesa, and book a drop-off appointment at MoFA Nairobi (Old Treasury Building) or a Huduma Centre. Pickup is 3–5 working days later.",
    cta: { label: "MoFA authentication info", href: MOFA_URL },
  },
  {
    n: 4,
    title: "Apply for MoFA authentication (non-Hague countries)",
    body: "Same portal — choose 'Document Authentication' instead of 'Apostille'. Fee is KES 1,000 per document. After MoFA stamps it, you still need to take the document to the destination country's embassy in Nairobi for the second legalisation stamp — that fee varies (UAE typically KES 5,000, Saudi typically KES 3,000).",
  },
  {
    n: 5,
    title: "Translate if required by the destination",
    body: "Some embassies (China, Brazil, Russia, Saudi Arabia) require a certified translation into the local language. The translation must be done by a sworn translator and stamped before authentication. Ask your embassy for a list of approved translators — random fiverr translations get rejected.",
  },
  {
    n: 6,
    title: "Scan, store, and travel with originals",
    body: "Scan the authenticated original and store a copy in your cloud (Google Drive, OneDrive). Travel with the physical original in your hand luggage, never checked. Some employers (e.g. UAE, Qatar) keep the original for the duration of your contract — confirm this before you leave Kenya so you can apply for a duplicate first.",
  },
];

const REQUIRED_DOCUMENTS = [
  "Both parents' National IDs (original + clear scan)",
  "Original Notification of Birth (the hospital pink/blue slip) — for fresh registration",
  "Baptism card, school enrolment letter or baby-clinic card — for late registration",
  "Original (old) birth certificate — for replacement applications, if you still have it",
  "Marriage certificate (if parents are married and child has the father's surname)",
  "Affidavit from the chief — if either parent is deceased or unreachable",
];

function BirthCertificatePaywall() {
  return (
    <main className="max-w-3xl mx-auto px-4 py-8 sm:py-12">
      <div className="rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-500 p-6 sm:p-8 text-white shadow-xl">
        <div className="text-5xl mb-3">📜</div>
        <h1 className="text-2xl sm:text-3xl font-extrabold mb-2">
          Kenyan Birth Certificate
        </h1>
        <p className="text-sm sm:text-base text-white/90 leading-snug mb-5">
          Three flows in one guide — register a new birth, replace a lost
          certificate, or get an Apostille / MoFA stamp for use abroad. Every
          form, every fee, every office. No middlemen, no agents.
        </p>

        <div className="rounded-2xl bg-white/15 backdrop-blur-sm p-4 mb-5">
          <h2 className="font-bold text-sm uppercase tracking-wider mb-2 opacity-90">
            What's inside
          </h2>
          <ul className="space-y-1.5 text-sm">
            <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> New registration & late registration (full walkthrough)</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> Replace a lost or damaged certificate via eCitizen</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> Apostille (Hague) vs MoFA authentication (non-Hague)</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> Current fees (KES 50 fresh / 200 replacement / 1,500 Apostille)</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> Embassy legalisation tips for UAE, Saudi, Qatar, China</li>
            <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> Common rejection reasons + how to avoid them</li>
          </ul>
        </div>

        <div className="rounded-xl bg-black/20 p-3 text-sm mb-5">
          <div className="font-bold mb-0.5">KES 4,500 / year — or KES 1,000 / month</div>
          <div className="text-xs text-white/80 leading-snug">
            Same Pro plan also unlocks passport, good conduct, HELB, KRA,
            visa & student-visa guides, recruitment agency verification and WhatsApp support.
          </div>
        </div>

        <Link
          href="/pricing"
          className="inline-flex items-center gap-2 bg-card text-emerald-700 font-bold px-5 py-3 rounded-2xl hover:bg-emerald-50 transition-colors shadow-lg"
          data-testid="bc-paywall-upgrade"
        >
          <Crown className="h-5 w-5" />
          Get personal advisor guidance — see plans
          <ArrowRight className="h-4 w-4" />
        </Link>

        <p className="mt-4 text-[11px] text-white/70 leading-snug">
          The KES 4,500 covers our Pro plan. Government civil-registration
          fees (KES 50 – 1,500 depending on flow) are paid separately on
          eCitizen and go directly to the Kenya Government.
        </p>
      </div>

      <div className="mt-6 text-center">
        <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground underline underline-offset-2">
          Back to dashboard
        </Link>
      </div>
    </main>
  );
}

type Flow = "new" | "replace" | "abroad";

const FLOW_TABS: Array<{ id: Flow; label: string; icon: React.ComponentType<{ className?: string }>; short: string }> = [
  { id: "new",     label: "New / late registration",      icon: BabyIcon,  short: "New birth" },
  { id: "replace", label: "Replace lost / damaged copy",  icon: RefreshCw, short: "Replace" },
  { id: "abroad",  label: "Authenticated copy for abroad", icon: Globe,    short: "For abroad" },
];

const FLOW_STEPS: Record<Flow, Step[]> = {
  new:     FLOW_A_NEW_REGISTRATION,
  replace: FLOW_B_REPLACEMENT,
  abroad:  FLOW_C_AUTHENTICATED,
};

const FLOW_BLURB: Record<Flow, string> = {
  new:     "Use this flow if the birth has never been registered, OR if more than 6 months have passed since the birth. Handled by your sub-county civil registrar.",
  replace: "Use this flow if you already have a registered certificate but lost or damaged it, or simply need a fresh certified copy. Fully online via eCitizen.",
  abroad:  "Use this flow if a foreign embassy, employer or university has asked for an Apostille or MoFA-authenticated copy. Builds on top of Flow A or B.",
};

export default function BirthCertificate() {
  usePageSeo({
    title:       "Kenya Birth Certificate — 2026 Replacement, Late Registration & eCitizen Guide",
    description: "How to apply for or replace a Kenyan Birth Certificate via eCitizen. Late registration, corrections, and replacement fees explained. Essential for passport, visa and overseas job applications.",
    path:        "/birth-certificate",
    keywords:    ["kenya birth certificate", "birth certificate ecitizen", "replace birth certificate kenya", "late birth registration kenya"],
  });

  const { user } = useAuth();
  const [activeFlow, setActiveFlow] = useState<Flow>("new");

  const { data: userPlan } = useQuery<UserPlan>({
    queryKey: ["/api/user/plan"],
    enabled: !!user,
    staleTime: 60_000,
  });

  const isPaidTier =
    !!userPlan && ["pro", "monthly", "trial", "yearly", "pro_referral"].includes(userPlan.planId ?? "");

  if (!user || !isPaidTier) {
    return <BirthCertificatePaywall />;
  }

  const steps = FLOW_STEPS[activeFlow];

  return (
    <main className="max-w-4xl mx-auto px-4 py-6 sm:py-10">
      {/* Hero */}
      <div className="rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-500 p-6 sm:p-8 text-white shadow-xl mb-6">
        <div className="flex items-start gap-4">
          <div className="text-5xl shrink-0">📜</div>
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-extrabold mb-1 leading-tight">
              Kenyan Birth Certificate — full guide
            </h1>
            <p className="text-sm sm:text-base text-white/90 leading-snug">
              Three flows in one place. Pick the one that matches your
              situation below — the steps, fees and office addresses change
              depending on whether you're registering, replacing, or
              authenticating for abroad.
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          <div className="rounded-xl bg-white/15 px-3 py-2">
            <div className="text-white/70 uppercase tracking-wider text-[10px]">New cert</div>
            <div className="font-bold text-sm">KES 50 – 300</div>
          </div>
          <div className="rounded-xl bg-white/15 px-3 py-2">
            <div className="text-white/70 uppercase tracking-wider text-[10px]">Replacement</div>
            <div className="font-bold text-sm">KES 200</div>
          </div>
          <div className="rounded-xl bg-white/15 px-3 py-2">
            <div className="text-white/70 uppercase tracking-wider text-[10px]">Apostille</div>
            <div className="font-bold text-sm">KES 1,500</div>
          </div>
          <div className="rounded-xl bg-white/15 px-3 py-2">
            <div className="text-white/70 uppercase tracking-wider text-[10px]">Validity</div>
            <div className="font-bold text-sm">Lifetime</div>
          </div>
        </div>
      </div>

      {/* Flow picker */}
      <section className="mb-6">
        <h2 className="font-bold text-base mb-3">Which flow do you need?</h2>
        <div className="grid sm:grid-cols-3 gap-2">
          {FLOW_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeFlow === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveFlow(tab.id)}
                className={
                  "rounded-2xl px-4 py-3 text-left transition-all border-2 " +
                  (active
                    ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 shadow-md"
                    : "border-border dark:border-gray-700 bg-card dark:bg-gray-900 hover:border-emerald-300")
                }
                data-testid={`bc-flow-${tab.id}`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <Icon className={"h-4 w-4 " + (active ? "text-emerald-700" : "text-muted-foreground")} />
                  <span className={"font-bold text-sm " + (active ? "text-emerald-900 dark:text-emerald-100" : "")}>
                    {tab.short}
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground dark:text-gray-400 leading-snug">
                  {tab.label}
                </div>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-sm text-muted-foreground dark:text-gray-300 leading-snug">
          {FLOW_BLURB[activeFlow]}
        </p>
      </section>

      {/* Required documents (shown for new + replacement flows) */}
      {activeFlow !== "abroad" && (
        <section className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/20 dark:border-emerald-900/40 p-5">
          <h2 className="font-bold text-lg mb-3 flex items-center gap-2">
            <FileText className="h-5 w-5 text-emerald-600" />
            Gather these documents first
          </h2>
          <p className="text-sm text-muted-foreground dark:text-gray-300 mb-3">
            Have scans ready (JPG or PDF, &lt; 1 MB each) before you start —
            eCitizen times out after 20 minutes.
          </p>
          <ul className="space-y-2 text-sm">
            {REQUIRED_DOCUMENTS.map((doc, i) => (
              <li key={i} className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
                <span>{doc}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Fees table */}
      <section className="mb-6 rounded-2xl border border-amber-200 bg-amber-50/60 dark:bg-amber-950/20 dark:border-amber-900/40 p-5">
        <h2 className="font-bold text-lg mb-3 flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-amber-600" />
          Government fees (paid on eCitizen or at the registry)
        </h2>
        <div className="space-y-2">
          {CIVIL_REG_FEES.map((f, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-3 rounded-xl bg-card dark:bg-gray-900 border border-border dark:border-gray-700 px-4 py-3"
            >
              <div className="min-w-0">
                <div className="font-semibold text-sm">{f.label}</div>
                <div className="text-xs text-muted-foreground dark:text-gray-400 leading-snug">{f.note}</div>
              </div>
              <div className="shrink-0 font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap text-sm">
                {f.price}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] text-muted-foreground dark:text-gray-400 leading-snug">
          Pay only on eCitizen or at the official registry cashier. Anyone
          outside those channels promising a "fast-track" certificate is a
          fraudster — report them at <Link href="/scam-checker" className="underline">/scam-checker</Link>.
        </p>
      </section>

      {/* Steps for the active flow */}
      <section className="mb-8">
        <h2 className="font-bold text-xl mb-4">
          {activeFlow === "new"     && `The ${steps.length} steps — new / late registration`}
          {activeFlow === "replace" && `The ${steps.length} steps — replacement on eCitizen`}
          {activeFlow === "abroad"  && `The ${steps.length} steps — authentication for abroad`}
        </h2>
        <ol className="space-y-3">
          {steps.map((step) => (
            <li
              key={step.n}
              className="rounded-2xl border border-border dark:border-gray-700 bg-card dark:bg-gray-900 p-4 shadow-sm"
              data-testid={`bc-step-${activeFlow}-${step.n}`}
            >
              <div className="flex items-start gap-3">
                <div className="shrink-0 h-9 w-9 rounded-full bg-gradient-to-br from-emerald-600 to-cyan-500 text-white flex items-center justify-center font-extrabold text-sm shadow-sm">
                  {step.n}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-base mb-1 leading-tight">{step.title}</h3>
                  <p className="text-sm text-foreground/80 dark:text-gray-300 leading-snug">
                    {step.body}
                  </p>
                  {step.cta?.href && (
                    <a
                      href={step.cta.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 text-sm font-semibold mt-2 underline underline-offset-2"
                    >
                      {step.cta.label} <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  {step.cta && !step.cta.href && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 text-xs font-semibold mt-2">
                      Tip: {step.cta.label}
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Common rejection reasons */}
      <section className="mb-8 rounded-2xl border border-red-200 dark:border-red-900/40 bg-red-50/60 dark:bg-red-950/20 p-5">
        <h2 className="font-bold text-lg mb-3 flex items-center gap-2">
          <AlertCircle className="h-5 w-5 text-red-600" />
          Avoid these mistakes (they cause most rejections)
        </h2>
        <ul className="space-y-2 text-sm">
          <li className="flex items-start gap-2">
            <span className="mt-0.5">•</span>
            <span><b>Name mismatch.</b> The child's names must match the parents' IDs exactly — same spelling and order. A mismatched H or extra "wa" will get the application bounced.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-0.5">•</span>
            <span><b>Applying in the wrong sub-county.</b> Replacements and authentications must be processed at the registry where the birth was originally registered, not where you live now. Check the location code on the original serial.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-0.5">•</span>
            <span><b>Old certified copy for Apostille.</b> MoFA only accepts copies issued within the last 6 months. If yours is older, do a replacement (Flow B) FIRST, then come back for authentication.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-0.5">•</span>
            <span><b>Apostille vs MoFA confusion.</b> Hague countries (UK, EU, USA, Canada, AU) want Apostille. Gulf and most of Asia still want MoFA + embassy legalisation. Paying for the wrong one is non-refundable.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-0.5">•</span>
            <span><b>Paying a broker.</b> Anyone outside eCitizen or the registry cashier asking for "facilitation fees" is a fraudster. Report them at <Link href="/scam-checker" className="text-red-700 dark:text-red-300 underline">/scam-checker</Link>.</span>
          </li>
        </ul>
      </section>

      {/* Big CTA */}
      <section className="rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-600 to-cyan-500 p-6 text-white shadow-lg text-center">
        <h2 className="text-xl sm:text-2xl font-extrabold mb-2">Ready to start?</h2>
        <p className="text-sm text-white/90 mb-4 leading-snug">
          Open the right portal for your flow. Keep this guide open in another
          tab so you can follow the steps in order without losing your spot.
        </p>
        <div className="flex flex-col sm:flex-row gap-2 justify-center">
          <a
            href={CIVIL_REG_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 bg-card text-emerald-700 font-bold px-5 py-3 rounded-2xl hover:bg-emerald-50 transition-colors shadow-md"
            data-testid="bc-start-crs"
          >
            Open Civil Registration <ExternalLink className="h-4 w-4" />
          </a>
          <a
            href={ECITIZEN_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 bg-black/25 text-white font-bold px-5 py-3 rounded-2xl hover:bg-black/35 transition-colors shadow-md"
            data-testid="bc-start-ecitizen"
          >
            Open eCitizen <ExternalLink className="h-4 w-4" />
          </a>
        </div>
        <div className="mt-4 text-[11px] text-white/75">
          Stuck on any step? Ask Nanjila — she'll walk you through it line by line.
        </div>
      </section>
    </main>
  );
}
