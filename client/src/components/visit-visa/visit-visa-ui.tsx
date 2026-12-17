/**
 * Shared pieces for the Visit Visa Assistance pages (2026-12-17).
 * Rules + data shapes live in shared/visit-visas.ts — nothing is hard-coded here.
 */
import { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, Info, Landmark, ShieldCheck } from "lucide-react";
import { Label } from "@/components/ui/label";
import {
  DEFAULT_PROFILE, DISCLOSURE, PASSPORT_TYPES, PROFILE_COUNTRIES, RULES_CHANGE_NOTE, SCHENGEN_EXPLAINER, NON_SCHENGEN_NOTE,
  sanitizeProfile, type ApplicantProfile, type RouteAction, isSafeHttpUrl,
} from "@shared/visit-visas";

const PROFILE_KEY = "wah_vv_profile";

/** Applicant profile, kept on this device only (never sent to analytics, never in URLs). */
export function useApplicantProfile(): [ApplicantProfile, (p: ApplicantProfile) => void] {
  const [profile, setProfile] = useState<ApplicantProfile>(() => {
    try { return sanitizeProfile(JSON.parse(localStorage.getItem(PROFILE_KEY) || "null")); } catch { return DEFAULT_PROFILE; }
  });
  useEffect(() => {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch { /* private mode */ }
  }, [profile]);
  return [profile, setProfile];
}

const selectCls =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export function ProfileSelector({ profile, onChange, compact = false }: { profile: ApplicantProfile; onChange: (p: ApplicantProfile) => void; compact?: boolean }) {
  return (
    <fieldset className={`grid gap-3 ${compact ? "sm:grid-cols-3" : "sm:grid-cols-3"}`} data-testid="vv-profile">
      <legend className="sr-only">Your passport and residence</legend>
      <div className="space-y-1">
        <Label htmlFor="vv-nat" className="text-xs">Passport nationality</Label>
        <select id="vv-nat" className={selectCls} value={profile.nationality} onChange={(e) => onChange({ ...profile, nationality: e.target.value })} data-testid="select-vv-nationality">
          {PROFILE_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="vv-pt" className="text-xs">Passport type</Label>
        <select id="vv-pt" className={selectCls} value={profile.passportType} onChange={(e) => onChange({ ...profile, passportType: e.target.value as ApplicantProfile["passportType"] })} data-testid="select-vv-passport-type">
          {PASSPORT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="vv-res" className="text-xs">Country you legally live in</Label>
        <select id="vv-res" className={selectCls} value={profile.residence} onChange={(e) => onChange({ ...profile, residence: e.target.value })} data-testid="select-vv-residence">
          {PROFILE_COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </div>
    </fieldset>
  );
}

export function Disclosure({ className = "" }: { className?: string }) {
  return (
    <div role="note" className={`flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 ${className}`} data-testid="vv-disclosure">
      <ShieldCheck className="h-5 w-5 shrink-0 text-amber-700" aria-hidden />
      <div className="space-y-1">
        <p className="font-semibold">{DISCLOSURE}</p>
        <p className="text-amber-900/90">{RULES_CHANGE_NOTE}</p>
      </div>
    </div>
  );
}

export function SchengenExplainer({ highlight }: { highlight?: string }) {
  return (
    <section aria-labelledby="schengen-h" className="rounded-xl border border-sky-200 bg-sky-50 p-4 sm:p-5 text-sm text-sky-950" data-testid="vv-schengen-explainer">
      <h2 id="schengen-h" className="flex items-center gap-2 font-semibold text-base">
        <Info className="h-4 w-4" aria-hidden /> {SCHENGEN_EXPLAINER.title}
      </h2>
      <p className="mt-1">{SCHENGEN_EXPLAINER.body}</p>
      <p className="mt-2 font-medium" data-testid="vv-main-destination-rule">{SCHENGEN_EXPLAINER.mainDestinationRule}</p>
      {highlight && <p className="mt-2 text-sky-900/90">{highlight}</p>}
    </section>
  );
}

export function NonSchengenNote() {
  return (
    <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800" data-testid="vv-non-schengen">
      {NON_SCHENGEN_NOTE}
    </p>
  );
}

const ACTION_STYLE: Record<string, string> = {
  apply_online: "bg-primary text-primary-foreground hover:bg-primary/90",
  check_eligibility: "bg-primary text-primary-foreground hover:bg-primary/90",
  visa_centre: "bg-teal-600 text-white hover:bg-teal-700",
  sponsor: "bg-teal-600 text-white hover:bg-teal-700",
  embassy: "bg-teal-600 text-white hover:bg-teal-700",
  submission: "border border-input bg-background hover:bg-accent",
  requirements: "border border-input bg-background hover:bg-accent",
};

/** Official-site buttons. Always new tab, rel="noopener noreferrer". */
export function ActionButtons({ actions }: { actions: RouteAction[] }) {
  const safe = actions.filter((a) => isSafeHttpUrl(a.url));
  if (safe.length === 0) return null;
  return (
    <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2" data-testid="vv-actions">
      {safe.map((a, i) => (
        <a
          key={`${a.kind}-${i}`}
          href={a.url}
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${ACTION_STYLE[a.kind] ?? ACTION_STYLE.requirements}`}
          data-testid={`vv-action-${a.kind}`}
        >
          {a.label}
          <ExternalLink className="h-4 w-4" aria-hidden />
          <span className="sr-only">(opens the official site in a new tab)</span>
        </a>
      ))}
    </div>
  );
}

export function Caveat({ children, tone = "amber" }: { children: React.ReactNode; tone?: "amber" | "red" }) {
  const c = tone === "red" ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-950";
  return (
    <div className={`flex gap-2 rounded-lg border p-3 text-sm ${c}`}>
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function OfficialLink({ label, url }: { label: string; url: string }) {
  if (!isSafeHttpUrl(url)) return null;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keep */ }
  return (
    <li>
      <a href={url} target="_blank" rel="noopener noreferrer" className="group inline-flex items-start gap-2 rounded text-sm text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Landmark className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
        <span><span className="font-medium">{label}</span> <span className="text-muted-foreground">({host})</span></span>
        <ExternalLink className="h-3.5 w-3.5 mt-0.5 opacity-60" aria-hidden />
      </a>
    </li>
  );
}
