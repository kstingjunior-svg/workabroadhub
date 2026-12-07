// ─────────────────────────────────────────────────────────────────────────────
// Landing — Live Trust Dashboard
//
// 4 real, DB-backed numbers above the hero CTA. Pulled live from
// /api/public/stats which already aggregates everything we need.
//
// Numbers are ALWAYS real DB data — never fabricated. If a number is 0,
// we either show it honestly (the platform is young, real scarcity is
// more credible than fake abundance) or fall back to a lifetime total
// when this-month numbers would mislead.
//
// Below the dashboard: a slim strip of employer names showing where
// our members actually work — social proof at a glance.
// ─────────────────────────────────────────────────────────────────────────────

import { useQuery } from "@tanstack/react-query";
import { Users, ShieldAlert, BadgeCheck, Globe } from "lucide-react";

interface PublicStats {
  totalUsers?: number | null;          // = registeredMembers (excl. deleted/staff/test)
  verifiedMembers?: number | null;
  scamReportsThisMonth?: number | null; // approved community reports, last 30 days
  expiredAgencies?: number | null;
  totalAgencies?: number | null;       // agencies on the current NEA register
  countriesServed?: number | null;
  activeNow?: number;
  generatedAt?: string;
}


function fmt(n: number | null | undefined): string {
  if (n == null) return "—";
  return n.toLocaleString("en-KE");
}

function timeAgo(iso: string | undefined): string {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return "just now";
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ago`;
}

export function LandingTrustStrip() {
  const { data: stats } = useQuery<PublicStats>({
    queryKey: ["/api/public/stats"],
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000, // refresh every 5 min for the "updated X ago" line
  });

  // 2026-11 AUTHENTIC DATA POLICY: each card is ONE defined metric from
  // server/lib/platform-stats.ts. (The old "Scam alerts this month" card added
  // every expired agency ever to this month's scam reports — an expired licence
  // is not a scam report, and it wasn't "this month".)

  const cards = [
    {
      icon: Users,
      value: fmt(stats?.totalUsers),
      label: "Registered members",
      sublabel: stats?.verifiedMembers != null ? `${fmt(stats.verifiedMembers)} with a verified email` : "active accounts",
      tone: "emerald",
    },
    {
      icon: BadgeCheck,
      value: fmt(stats?.totalAgencies),
      label: "Agencies on the NEA register",
      sublabel: stats?.expiredAgencies != null ? `${fmt(stats.expiredAgencies)} show an expired licence` : "verify any in 30 seconds",
      tone: "blue",
    },
    {
      icon: ShieldAlert,
      value: fmt(stats?.scamReportsThisMonth),
      label: "Community scam reports",
      sublabel: "approved in the last 30 days",
      tone: "amber",
    },
    {
      icon: Globe,
      value: fmt(stats?.countriesServed),
      label: "Countries served",
      sublabel: "with verified job portals",
      tone: "indigo",
    },
  ] as const;

  // Tailwind colour classes per tone — declared statically so the JIT picks them up.
  const TONE_CLS: Record<string, { bg: string; border: string; iconBg: string; iconFg: string; num: string; lbl: string }> = {
    emerald: {
      bg: "bg-emerald-50 dark:bg-emerald-950/30",
      border: "border-emerald-200 dark:border-emerald-800",
      iconBg: "bg-emerald-500/15",
      iconFg: "text-emerald-600 dark:text-emerald-400",
      num: "text-emerald-700 dark:text-emerald-300",
      lbl: "text-emerald-700/80 dark:text-emerald-300/80",
    },
    blue: {
      bg: "bg-primary/5 dark:bg-blue-950/30",
      border: "border-primary/20 dark:border-blue-800",
      iconBg: "bg-blue-500/15",
      iconFg: "text-primary dark:text-blue-400",
      num: "text-primary dark:text-blue-300",
      lbl: "text-blue-700/80 dark:text-blue-300/80",
    },
    amber: {
      bg: "bg-amber-50 dark:bg-amber-950/30",
      border: "border-amber-200 dark:border-amber-800",
      iconBg: "bg-amber-500/15",
      iconFg: "text-amber-600 dark:text-amber-400",
      num: "text-amber-700 dark:text-amber-300",
      lbl: "text-amber-700/80 dark:text-amber-300/80",
    },
    indigo: {
      bg: "bg-indigo-50 dark:bg-indigo-950/30",
      border: "border-indigo-200 dark:border-indigo-800",
      iconBg: "bg-indigo-500/15",
      iconFg: "text-indigo-600 dark:text-indigo-400",
      num: "text-indigo-700 dark:text-indigo-300",
      lbl: "text-indigo-700/80 dark:text-indigo-300/80",
    },
  };

  // 2026-12-07 UI audit: the four cards used to sit inside the narrow left
  // hero column with icon + text side by side → 45–90px of text width per
  // card, labels wrapping one word per line (overlapping at 768px). Now a
  // full-width row (rendered below the hero panel), stacked card layout,
  // 2 columns on phones/tablets and 4 on desktop, readable type sizes.
  return (
    <section
      className="w-full"
      aria-label="Platform statistics"
      data-testid="landing-trust-strip"
    >
      {/* Pulse + "updated" line so users see this is genuinely live, not a static graphic */}
      <div className="flex items-center justify-center gap-2 mb-3 text-xs text-muted-foreground dark:text-slate-300">
        <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
        <span className="font-semibold uppercase tracking-wider">Live from our database</span>
        {stats?.generatedAt && (
          <span className="text-muted-foreground dark:text-slate-400">· updated {timeAgo(stats.generatedAt)}</span>
        )}
      </div>

      <ul className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" role="list">
        {cards.map((c) => {
          const cls = TONE_CLS[c.tone];
          return (
            <li
              key={c.label}
              className={`flex flex-col gap-3 p-4 sm:p-5 rounded-2xl border ${cls.bg} ${cls.border} min-w-0`}
              data-testid={`trust-stat-${c.label.toLowerCase().replace(/\s+/g, "-")}`}
            >
              <div className={`w-10 h-10 rounded-xl ${cls.iconBg} flex items-center justify-center`} aria-hidden="true">
                <c.icon className={`h-5 w-5 ${cls.iconFg}`} />
              </div>
              <div className="min-w-0">
                <p className={`text-2xl sm:text-3xl font-bold tabular-nums leading-none ${cls.num}`}>
                  {c.value}
                </p>
                <p className="text-sm font-semibold mt-2 leading-snug text-foreground dark:text-slate-100">
                  {c.label}
                </p>
                <p className="text-xs sm:text-[13px] mt-1 leading-snug text-muted-foreground dark:text-slate-300">
                  {c.sublabel}
                </p>
              </div>
            </li>
          );
        })}
      </ul>

      {/* 2026-11: "Our members work at NHS / Hilton / Aramco…" removed — no record behind it. */}
    </section>
  );
}
