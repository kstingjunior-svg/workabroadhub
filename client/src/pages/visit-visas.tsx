/**
 * /visit-visas — Visit Visa Assistance directory (2026-12-17 rebuild).
 *
 * 18 destinations from the visit_visa_* tables (seeded from
 * shared/data/visit-visa-directory.json). Public, no login. Shows only
 * PUBLISHED routes. No government fees are quoted here (they change and are
 * paid to the official recipient), and no button says "Apply now" — each
 * destination page names the real official channel.
 *
 * The previous hand-written page (fees, processing times, "Apply Now" for
 * every country) was retired because several of its routes were wrong for
 * ordinary Kenyan passports (e.g. Türkiye eVisa, Saudi eVisa).
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Search, ArrowRight, Globe, ShieldCheck, Clock, MapPin } from "lucide-react";
import { usePageSeo } from "@/hooks/use-page-seo";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CHANNEL_LABELS, channelOf, lastCheckedLabel, profileMatches, profileLabel, type ChannelKind, type VVDestination,
} from "@shared/visit-visas";
import { Disclosure, ProfileSelector, SchengenExplainer, useApplicantProfile } from "@/components/visit-visa/visit-visa-ui";

const CHANNEL_STYLE: Record<ChannelKind, string> = {
  online: "bg-blue-50 text-blue-800 border-blue-200",
  visa_centre: "bg-teal-50 text-teal-800 border-teal-200",
  sponsor: "bg-purple-50 text-purple-800 border-purple-200",
  embassy: "bg-slate-100 text-slate-800 border-slate-300",
  eligibility_check: "bg-amber-50 text-amber-900 border-amber-300",
};

const selectCls =
  "h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export default function VisitVisasPage() {
  usePageSeo({
    title: "Visit Visa Assistance for Kenyans (2026) — Official Routes for 18 Countries",
    description:
      "How Kenyans apply for visit and tourist visas to the UK, USA, Canada, Australia, UAE, Schengen countries, the Gulf, Türkiye and more — official government links, visa centres in Nairobi and the correct route for ordinary Kenyan passports.",
    path: "/visit-visas",
    keywords: ["visit visa kenya", "tourist visa kenya", "schengen visa kenya", "uk visitor visa kenya", "VFS Nairobi", "TLScontact Nairobi"],
  });

  const { data, isLoading, isError } = useQuery<{ destinations: VVDestination[] }>({ queryKey: ["/api/visit-visas"] });
  const [profile, setProfile] = useApplicantProfile();
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState("all");
  const [channel, setChannel] = useState<"all" | ChannelKind>("all");

  const destinations = data?.destinations ?? [];
  const regions = useMemo(() => Array.from(new Set(destinations.map((d) => d.region))).sort(), [destinations]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return destinations
      .map((d) => {
        const route = d.routes.find((r) => profileMatches(r, profile)) ?? null;
        const anyRoute = route ?? d.routes[0] ?? null;
        return { d, route, kind: anyRoute ? channelOf(anyRoute.routeType) : null, anyRoute };
      })
      .filter(({ d, kind }) => {
        if (region !== "all" && d.region !== region) return false;
        if (channel !== "all" && kind !== channel) return false;
        if (!q) return true;
        return d.name.toLowerCase().includes(q) || (d.category?.name ?? "").toLowerCase().includes(q) || d.region.toLowerCase().includes(q);
      });
  }, [destinations, profile, query, region, channel]);

  return (
    <div className="min-h-screen bg-background">
      <section className="bg-primary text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
          <nav aria-label="Breadcrumb" className="mb-3 text-sm text-slate-200/80">
            <Link href="/" className="hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded">Home</Link>
            <span aria-hidden> / </span>
            <span className="text-white">Visit Visa Assistance</span>
          </nav>
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight">Visit Visa Assistance</h1>
          <p className="mt-3 max-w-3xl text-slate-200/90 sm:text-lg">
            The official way to apply for a visit or tourist visa to {destinations.length || 18} countries — checked for ordinary Kenyan passports.
            Every link goes to the government site or its officially appointed visa centre.
          </p>
          <div className="mt-5 flex flex-wrap gap-2 text-xs sm:text-sm">
            <Badge className="bg-white/10 text-white border-white/20 gap-1"><Globe className="h-3 w-3" aria-hidden /> {destinations.length || 18} destinations</Badge>
            <Badge className="bg-white/10 text-white border-white/20 gap-1"><ShieldCheck className="h-3 w-3" aria-hidden /> Official links only</Badge>
            <Badge className="bg-white/10 text-white border-white/20 gap-1"><MapPin className="h-3 w-3" aria-hidden /> Nairobi submission channels</Badge>
          </div>
          {/* 2026-12-18: entry points to the checker and the customer's case page (directory unchanged). */}
          <div className="mt-5 flex flex-col sm:flex-row gap-2">
            <Link href="/visit-visas/check" className="inline-flex min-h-11 items-center justify-center rounded-md bg-white px-4 text-sm font-semibold text-primary hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" data-testid="vv-hero-check">Check my eligibility</Link>
            <Link href="/visit-visas/my-cases" className="inline-flex min-h-11 items-center justify-center rounded-md border border-white/40 px-4 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" data-testid="vv-hero-cases">My visa requests</Link>
          </div>
        </div>
      </section>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <Disclosure />

        <section aria-labelledby="vv-profile-h" className="rounded-xl border bg-card p-4 sm:p-5">
          <h2 id="vv-profile-h" className="font-semibold mb-1">Your passport</h2>
          <p className="text-sm text-muted-foreground mb-3">Routes depend on your passport and where you legally live. Showing: {profileLabel(profile)}.</p>
          <ProfileSelector profile={profile} onChange={setProfile} />
        </section>

        <SchengenExplainer />

        <section aria-label="Search and filter" className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a country or visa type" className="pl-9 h-10" aria-label="Search destinations" data-testid="input-vv-search" />
          </div>
          <select className={selectCls} value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Filter by region" data-testid="select-vv-region">
            <option value="all">All regions</option>
            {regions.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <select className={selectCls} value={channel} onChange={(e) => setChannel(e.target.value as any)} aria-label="Filter by how you apply" data-testid="select-vv-channel">
            <option value="all">Any route</option>
            {(Object.keys(CHANNEL_LABELS) as ChannelKind[]).map((k) => <option key={k} value={k}>{CHANNEL_LABELS[k]}</option>)}
          </select>
        </section>

        {isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-36 rounded-xl" />)}</div>
        ) : isError ? (
          <p className="text-center text-muted-foreground py-12">We couldn't load the destinations. Please refresh the page.</p>
        ) : rows.length === 0 ? (
          <p className="text-center text-muted-foreground py-12">No destinations match. Clear the search or filters.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="vv-list">
            {rows.map(({ d, route, kind, anyRoute }) => (
              <li key={d.id} className="min-w-0">
                <Link
                  href={`/visit-visas/${d.slug}`}
                  className="group flex h-full flex-col rounded-xl border bg-card p-4 transition hover:border-primary/50 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  data-testid={`vv-card-${d.slug}`}
                >
                  <div className="flex items-start gap-3">
                    <span className="text-3xl leading-none" aria-hidden>{d.flag}</span>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-bold leading-tight">{d.name}</h3>
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{d.category?.name}</p>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary shrink-0" aria-hidden />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {kind && <Badge variant="outline" className={`text-xs ${CHANNEL_STYLE[kind]}`} data-testid={`vv-route-label-${d.slug}`}>{CHANNEL_LABELS[kind]}</Badge>}
                    {d.isSchengen && <Badge variant="outline" className="text-xs bg-sky-50 text-sky-800 border-sky-200">Schengen (Type C)</Badge>}
                    {!route && <Badge variant="outline" className="text-xs bg-amber-50 text-amber-900 border-amber-300">Check official site for your passport</Badge>}
                  </div>
                  <p className="mt-auto pt-3 flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="h-3 w-3" aria-hidden /> {anyRoute ? lastCheckedLabel(anyRoute) : "Not yet verified"}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <p className="text-xs text-muted-foreground">
          Looking for work instead? A visit visa never allows you to work. See <Link href="/dashboard" className="underline">Job Destinations</Link> for official job portals.
        </p>
      </main>
    </div>
  );
}
