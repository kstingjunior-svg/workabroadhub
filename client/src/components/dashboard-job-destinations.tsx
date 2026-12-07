/**
 * Job Destinations (2026-11-29 redesign, Tony's reference image).
 *
 * Honest numbers only: every country page is a set of VERIFIED JOB PORTALS,
 * so cards show the real count of active portals and the real date they were
 * last checked (GET /api/public/destination-stats). We do NOT show "jobs"
 * counts — there is no per-country job-listing source of truth.
 * Status: Active (5+ portals) · Limited (1–4) · No portals yet (0).
 * Links are the existing /country/:slug pages (access rules unchanged).
 */
import { Link } from "wouter";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, BadgeCheck, CalendarCheck, Globe2, ArrowRight, Target, Search } from "lucide-react";

type Dest = { slug: string; iso: string; name: string; pathway: string };

// Same 18 destinations, slugs and taglines as the previous grid.
const FEATURED: Dest[] = [
  { slug: "uk", iso: "gb", name: "United Kingdom", pathway: "NHS & skilled visa" },
  { slug: "uae", iso: "ae", name: "UAE", pathway: "Tax-free salary" },
  { slug: "canada", iso: "ca", name: "Canada", pathway: "PR pathway" },
  { slug: "australia", iso: "au", name: "Australia", pathway: "482 Skilled visa" },
  { slug: "saudi-arabia", iso: "sa", name: "Saudi Arabia", pathway: "Vision 2030 hiring" },
  { slug: "europe", iso: "de", name: "Germany & Europe", pathway: "EU Blue Card" },
  { slug: "usa", iso: "us", name: "USA", pathway: "H-1B / EB-3" },
  { slug: "qatar", iso: "qa", name: "Qatar", pathway: "Tax-free Gulf" },
  { slug: "turkey", iso: "tr", name: "Turkey", pathway: "Hospitality + tourism" },
];
const MORE: Dest[] = [
  { slug: "ireland", iso: "ie", name: "Ireland", pathway: "Nurse + care hiring" },
  { slug: "netherlands", iso: "nl", name: "Netherlands", pathway: "Skilled + tech visa" },
  { slug: "new-zealand", iso: "nz", name: "New Zealand", pathway: "Skilled + care + farm" },
  { slug: "luxembourg", iso: "lu", name: "Luxembourg", pathway: "Skilled only" },
  { slug: "bahrain", iso: "bh", name: "Bahrain", pathway: "Hospitality + GCC" },
  { slug: "kuwait", iso: "kw", name: "Kuwait", pathway: "Care + drivers + hotels" },
  { slug: "oman", iso: "om", name: "Oman", pathway: "Hospitality + Gulf salary" },
  { slug: "malta", iso: "mt", name: "Malta", pathway: "EU permit · English-speaking" },
  { slug: "poland", iso: "pl", name: "Poland", pathway: "EU work permit growth" },
];

type Stats = {
  countries: Record<string, { portals: number; lastChecked: string | null }>;
  totals: { destinations: number; portals: number };
  scoutActive: number;
};

function useDestinationStats() {
  return useQuery<Stats>({
    queryKey: ["dashboard-destination-stats"],
    queryFn: async () => {
      const r = await fetch("/api/public/destination-stats", { credentials: "include" });
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

function status(n: number | undefined): { label: string; cls: string } | null {
  if (n === undefined) return null;
  if (n >= 5) return { label: "Active", cls: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/40" };
  if (n >= 1) return { label: "Limited", cls: "bg-amber-500/15 text-amber-300 ring-amber-400/40" };
  return { label: "No portals yet", cls: "bg-slate-500/20 text-slate-300 ring-slate-400/30" };
}

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null;

function Flag({ iso, name, size = "lg" }: { iso: string; name: string; size?: "lg" | "sm" }) {
  const cls = size === "lg" ? "h-8 w-11" : "h-6 w-8";
  return (
    <img src={`https://flagcdn.com/${iso}.svg`} alt={`${name} flag`} loading="lazy" width={size === "lg" ? 44 : 32} height={size === "lg" ? 32 : 24}
      className={`${cls} shrink-0 rounded-md object-cover ring-1 ring-white/20 shadow`} />
  );
}

export function DashboardJobDestinations() {
  const { data, isLoading, isError } = useDestinationStats();
  // /dashboard#job-destinations (e.g. from old visa-jobs links) scrolls here.
  useEffect(() => {
    if (window.location.hash !== "#job-destinations") return;
    // Content above (banners, career documents, live feed) loads in over a few
    // seconds and pushes this section down, so keep re-aligning (instantly)
    // until the layout settles — and stop the moment the user scrolls.
    let stopped = false;
    const stop = () => { stopped = true; };
    const opts = { passive: true } as AddEventListenerOptions;
    window.addEventListener("wheel", stop, opts);
    window.addEventListener("touchstart", stop, opts);
    window.addEventListener("keydown", stop);
    const started = Date.now();
    const tick = setInterval(() => {
      const el = document.getElementById("job-destinations");
      if (stopped || !el || Date.now() - started > 6000) { if (stopped || Date.now() - started > 6000) clearInterval(tick); return; }
      const top = el.getBoundingClientRect().top;
      if (Math.abs(top - 80) > 4) el.scrollIntoView({ block: "start" });
    }, 250);
    return () => {
      clearInterval(tick);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, []);
  const st = (slug: string) => data?.countries?.[slug];
  // Header totals cover exactly the destinations shown here (the DB also has
  // countries with no dashboard card, e.g. Lithuania).
  const shown = [...FEATURED, ...MORE].map((d) => st(d.slug)).filter(Boolean) as { portals: number }[];
  const shownDest = shown.filter((x) => x.portals > 0).length;
  const shownPortals = shown.reduce((a, x) => a + x.portals, 0);

  return (
    <section id="job-destinations" className="scroll-mt-20 rounded-2xl bg-gradient-to-b from-[#071533] to-[hsl(var(--navy))] p-4 sm:p-6 shadow-lg ring-1 ring-white/10" aria-labelledby="dest-heading" data-testid="section-destinations">
      {/* Header */}
      <div className="flex flex-col gap-1">
        <h2 id="dest-heading" className="flex items-center gap-2 text-2xl sm:text-3xl font-extrabold !text-white">
          <Globe2 className="h-7 w-7 text-sky-400" /> Job Destinations
        </h2>
        <p className="text-sm sm:text-base text-slate-300">Find verified overseas job opportunities in your preferred country.</p>
      </div>
      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Why these portals">
        {!isLoading && !isError && data && (
          <>
            <li className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/10"><Globe2 className="h-3.5 w-3.5 text-sky-300" />{shownDest} destinations</li>
            <li className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/10"><BadgeCheck className="h-3.5 w-3.5 text-emerald-300" />{shownPortals} verified job portals</li>
          </>
        )}
        <li className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/10"><ShieldCheck className="h-3.5 w-3.5 text-cyan-300" />Official & trusted sites</li>
        <li className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/10"><Search className="h-3.5 w-3.5 text-emerald-300" />Checked by our team</li>
      </ul>

      {/* Featured destinations */}
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURED.map((d) => {
          const s = st(d.slug);
          const badge = status(s?.portals);
          const checked = fmtDate(s?.lastChecked);
          return (
            <Link key={d.slug} href={`/country/${d.slug}`} data-testid={`dest-${d.slug}`}
              className="group relative flex flex-col gap-3 overflow-hidden rounded-2xl bg-gradient-to-br from-[#0f2a55] to-[hsl(var(--navy))] p-4 ring-1 ring-white/10 shadow-md transition hover:ring-emerald-400/60 hover:shadow-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              <div className="flex items-center gap-3">
                <Flag iso={d.iso} name={d.name} />
                <h3 className="min-w-0 flex-1 text-base sm:text-lg font-extrabold leading-tight !text-white">{d.name}</h3>
                {badge && <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${badge.cls}`}>{badge.label}</span>}
              </div>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-3xl font-extrabold leading-none text-emerald-400" data-testid={`dest-count-${d.slug}`}>
                    {isLoading ? <span className="inline-block h-7 w-10 animate-pulse rounded bg-white/10 align-middle" /> : s ? s.portals : "—"}
                  </p>
                  <p className="mt-1 text-xs text-slate-300">Verified job portals</p>
                </div>
                <span className="rounded-full bg-violet-500/20 px-3 py-1 text-xs font-semibold text-violet-200 ring-1 ring-violet-400/30">{d.pathway}</span>
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[11px] sm:text-xs text-slate-400">
                  <CalendarCheck className="h-3.5 w-3.5" />{checked ? `Checked ${checked}` : "Verified portals"}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-bold text-[#06210f] transition group-hover:bg-emerald-400">
                  Explore Jobs <ArrowRight className="h-4 w-4" />
                </span>
              </div>
            </Link>
          );
        })}
      </div>

      {/* More destinations */}
      <h3 className="mt-6 mb-2 text-sm font-bold uppercase tracking-wide !text-slate-300">More destinations</h3>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {MORE.map((d) => {
          const s = st(d.slug);
          return (
            <Link key={d.slug} href={`/country/${d.slug}`} data-testid={`dest-${d.slug}`} title={d.pathway}
              className="flex items-center gap-2.5 rounded-xl bg-white/5 p-2.5 ring-1 ring-white/10 transition hover:bg-white/10 hover:ring-emerald-400/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              <Flag iso={d.iso} name={d.name} size="sm" />
              <span className="min-w-0">
                <span className="block text-sm font-bold leading-tight text-white break-words">{d.name}</span>
                <span className="block text-[11px] text-slate-400" data-testid={`dest-count-${d.slug}`}>
                  {isLoading ? "…" : s ? `${s.portals} portal${s.portals === 1 ? "" : "s"}` : d.pathway}
                </span>
              </span>
            </Link>
          );
        })}
      </div>

      {/* Job Scout */}
      <Link href="/scout-jobs" data-testid="dest-scout-jobs"
        className="group mt-6 flex flex-col gap-4 overflow-hidden rounded-2xl bg-gradient-to-r from-teal-500/90 via-cyan-600/90 to-violet-600/90 p-4 sm:p-5 ring-1 ring-white/20 shadow-lg sm:flex-row sm:items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-card shadow"><Target className="h-7 w-7 text-rose-500" /></div>
          <div>
            <p className="flex items-center gap-2 text-xl font-extrabold text-white">Job Scout <span className="rounded-full bg-fuchsia-600 px-2 py-0.5 text-[10px] font-bold tracking-wide">NEW</span></p>
            {data && data.scoutActive > 0 && <p className="text-xs text-white/85">{data.scoutActive} live listing{data.scoutActive === 1 ? "" : "s"}</p>}
          </div>
        </div>
        <div className="min-w-0 flex-1 sm:border-l sm:border-white/30 sm:pl-5">
          <p className="text-base sm:text-lg font-bold text-white">Direct Jobs from Scouts Abroad</p>
          <p className="text-sm text-white/90">Discover opportunities shared directly by overseas recruiters and job scouts — reviewed by our team before they go live.</p>
        </div>
        <span className="inline-flex items-center justify-center gap-2 rounded-xl bg-card px-5 py-2.5 text-sm font-extrabold text-violet-700 shadow transition group-hover:bg-violet-50">
          Explore Job Scout <ArrowRight className="h-4 w-4" />
        </span>
      </Link>
    </section>
  );
}
