/**
 * Shared pieces for the redesigned Scam Wall (2026-12-15): sub-navigation,
 * verification pill, loss badge, formatting. Page-scoped dark theme — the
 * rest of the site stays light.
 */
import { useState } from "react";
import { Link } from "wouter";
import { ShieldCheck, ShieldAlert, Scale, Users, Menu, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import type { VerificationStatus } from "@shared/scam-wall";

export function formatMoney(amount: number, currency: string): string {
  const c = (currency || "KES").toUpperCase();
  return `${c} ${Math.round(amount).toLocaleString("en-KE")}`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function compactKes(n: number): string {
  if (n >= 1_000_000) return `KES ${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 10_000) return `KES ${Math.round(n / 1_000).toLocaleString("en-KE")}k`;
  return `KES ${n.toLocaleString("en-KE")}`;
}

const PILL: Record<VerificationStatus, { cls: string; label: string; Icon: typeof Users }> = {
  verified: { cls: "border-red-500/60 bg-red-600/15 text-red-300", label: "Verified report", Icon: ShieldCheck },
  user_submitted: { cls: "border-slate-500/50 bg-slate-500/10 text-slate-300", label: "User-submitted", Icon: Users },
  disputed: { cls: "border-amber-400/60 bg-amber-400/10 text-amber-300", label: "Disputed", Icon: Scale },
};

export function VerificationPill({ status, className = "" }: { status: VerificationStatus; className?: string }) {
  const p = PILL[status] ?? PILL.user_submitted;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ${p.cls} ${className}`}>
      <p.Icon className="h-3 w-3" aria-hidden="true" /> {p.label}
    </span>
  );
}

export function LossBadge({ amount, currency, size = "sm" }: { amount: number | null; currency: string; size?: "sm" | "lg" }) {
  if (amount == null) {
    return <span className="inline-flex items-center rounded-md border border-slate-600/60 px-2 py-0.5 text-[11px] font-medium text-slate-400 whitespace-nowrap">No amount given</span>;
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border border-red-500/70 bg-red-600/20 font-bold text-white whitespace-nowrap ${size === "lg" ? "px-3 py-1.5 text-base" : "px-2 py-0.5 text-[12px]"}`}
      title="Amount the person says they lost — not independently verified"
    >
      <span className={`uppercase tracking-wide text-red-300 ${size === "lg" ? "text-xs" : "text-[10px]"}`}>Alleged loss</span>
      <span className="tabular-nums text-amber-200">{formatMoney(amount, currency)}</span>
    </span>
  );
}

/** Site navigation for the dark scam-intelligence pages (Tony's brief). */
export function ScamSiteNav() {
  const { user } = useAuth() as any;
  const [open, setOpen] = useState(false);
  const links: { href: string; label: string; external?: boolean; active?: boolean }[] = [
    { href: "/", label: "Home" },
    { href: "/#countries", label: "Jobs", external: true },
    { href: "/visa-guides", label: "Visa Guides" },
    { href: "/agencies", label: "Verified Platforms" },
    { href: "/scam-wall", label: "Scam Wall", active: true },
    { href: "/tools/job-scam-checker", label: "Scam Checker" },
    { href: "/blog", label: "Resources" },
  ];
  const account = user ? { href: "/dashboard", label: "My Account" } : { href: "/login", label: "Sign in" };
  const linkCls = (on?: boolean) => `rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors ${on ? "bg-red-600 text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`;
  const item = (l: (typeof links)[number], extra = "") =>
    l.external
      ? <a key={l.href} href={l.href} className={`${linkCls(l.active)} ${extra}`}>{l.label}</a>
      : <Link key={l.href} href={l.href} aria-current={l.active ? "page" : undefined} className={`${linkCls(l.active)} ${extra}`}>{l.label}</Link>;
  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#07090c]/95 backdrop-blur" data-testid="scam-site-nav">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-3 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2" aria-label="WorkAbroad Hub — home">
          <img src="/logo.png" alt="" width={30} height={30} className="h-7 w-7 rounded-lg object-cover" aria-hidden="true" />
          <span className="text-[15px] font-bold text-white">WorkAbroad Hub</span>
        </Link>
        <nav aria-label="Main navigation" className="ml-auto hidden items-center gap-0.5 lg:flex">
          {links.map((l) => item(l))}
          <Link href={account.href} className="ml-2 rounded-md border border-white/15 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-white/5">{account.label}</Link>
        </nav>
        <button type="button" onClick={() => setOpen((v) => !v)} className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-200 hover:bg-white/5 lg:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} data-testid="scam-site-nav-toggle">
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>
      {open && (
        <nav aria-label="Main navigation" className="border-t border-white/10 px-3 pb-3 pt-2 lg:hidden">
          <div className="grid grid-cols-2 gap-1">
            {links.map((l) => item(l, "block"))}
            <Link href={account.href} className="block rounded-md border border-white/15 px-2.5 py-1.5 text-[13px] font-semibold text-white">{account.label}</Link>
          </div>
        </nav>
      )}
    </header>
  );
}

const SUBNAV = [
  { href: "/scam-wall", label: "Scam Wall" },
  { href: "/tools/job-scam-checker", label: "Scam Checker" },
  { href: "/nea-agencies", label: "Check an Agency" },
  { href: "/agencies-reported", label: "Reported Agencies" },
  { href: "/report-scam", label: "Report a Scam" },
];

/** Compact sub-navigation for the scam-intelligence pages. */
export function ScamSubNav({ active = "/scam-wall" }: { active?: string }) {
  return (
    <nav aria-label="Scam protection" className="border-b border-white/10 bg-[#0d1016]">
      <div className="mx-auto max-w-6xl px-3 sm:px-6">
        <ul className="flex gap-1 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <li className="flex items-center pr-2 text-red-400" aria-hidden="true"><ShieldAlert className="h-4 w-4" /></li>
          {SUBNAV.map((l) => {
            const on = l.href === active;
            return (
              <li key={l.href} className="shrink-0">
                <Link
                  href={l.href}
                  aria-current={on ? "page" : undefined}
                  className={`block rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors ${on ? "bg-red-600 text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`}
                >
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

export const SCAM_WALL_DISCLAIMER =
  "Reports published on this platform may contain user-submitted allegations. Unless explicitly verified, they should not be interpreted as established facts. Individuals and organisations have an opportunity to dispute inaccurate reports through the appropriate process.";
