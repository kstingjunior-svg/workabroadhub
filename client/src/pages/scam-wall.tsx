/**
 * Scam Wall — 2026-12-15 redesign (Tony's brief: compact two-column cards +
 * premium scam-intelligence look; reports must be visible on the first screen).
 *
 * Server-side search / filters / pagination: GET /api/scam-wall/reports
 * (shared/scam-wall.ts). Only published reports, public fields only.
 * Detail page: /scam-wall/:id.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Link } from "wouter";
import { Search, SlidersHorizontal, ArrowRight, Plus, ChevronLeft, ChevronRight, MapPin, CalendarDays, X } from "lucide-react";
import { usePageSeo } from "@/hooks/use-page-seo";
import {
  SCAM_CATEGORIES, AMOUNT_BANDS, SINCE_OPTIONS, SORT_OPTIONS,
  type PublicScamCard,
} from "@shared/scam-wall";
import { ScamSiteNav, ScamSubNav, VerificationPill, LossBadge, formatDate, compactKes } from "@/components/scam-wall-ui";

interface ListResponse {
  ok: boolean;
  items: PublicScamCard[];
  total: number; page: number; pageSize: number; pages: number; from: number; to: number;
  stats: { totalReports: number; reportedLossKes: number; reportsWithLoss: number; countries: number; verifiedReports: number };
  countries: string[];
}

type Filters = { q: string; category: string; country: string; status: string; since: string; amount: string; sort: string; page: number };
const EMPTY: Filters = { q: "", category: "all", country: "", status: "", since: "", amount: "", sort: "latest", page: 1 };

function readUrl(): Filters {
  try {
    const p = new URLSearchParams(window.location.search);
    return {
      q: (p.get("q") ?? "").slice(0, 100),
      category: p.get("category") ?? "all",
      country: p.get("country") ?? "",
      status: p.get("status") ?? "",
      since: p.get("since") ?? "",
      amount: p.get("amount") ?? "",
      sort: p.get("sort") ?? "latest",
      page: Math.max(1, Number(p.get("page")) || 1),
    };
  } catch { return EMPTY; }
}

function toParams(f: Filters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.category && f.category !== "all") p.set("category", f.category);
  if (f.country) p.set("country", f.country);
  if (f.status) p.set("status", f.status);
  if (f.since) p.set("since", f.since);
  if (f.amount) p.set("amount", f.amount);
  if (f.sort && f.sort !== "latest") p.set("sort", f.sort);
  if (f.page > 1) p.set("page", String(f.page));
  return p;
}

const selectCls = "h-10 w-full rounded-lg border border-white/10 bg-[#11141b] px-3 text-sm text-slate-200 focus:outline-none focus:ring-2 focus:ring-red-500/40";

function ReportCard({ r }: { r: PublicScamCard }) {
  const place = [r.destinationCountry, r.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ");
  return (
    <article className="group flex h-full min-w-0 flex-col rounded-xl border border-white/10 bg-[#13161d] p-4 transition-colors hover:border-red-500/40 hover:bg-[#161a22]" data-testid="scam-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-bold uppercase tracking-wide text-white" title={r.agencyName}>{r.agencyName}</h3>
          <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wider text-red-400">{r.categoryLabel}</p>
        </div>
        <VerificationPill status={r.verification} className="shrink-0" />
      </div>
      <p className="mt-2 line-clamp-3 text-[13.5px] leading-snug text-slate-400">{r.summary}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 pt-3">
        <LossBadge amount={r.amountLost} currency={r.currency} />
        <span className="inline-flex items-center gap-1 text-[12px] text-slate-500">
          {place && <><MapPin className="h-3.5 w-3.5" aria-hidden="true" />{place}<span aria-hidden="true">·</span></>}
          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />{formatDate(r.createdAt)}
        </span>
        <Link
          href={`/scam-wall/${r.id}`}
          className="ml-auto inline-flex items-center gap-1 text-[13px] font-semibold text-red-400 hover:text-red-300"
          aria-label={`View full report on ${r.agencyName}`}
          data-testid="scam-card-view"
        >
          View full report <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}

function CardSkeleton() {
  return (
    <div className="h-[170px] animate-pulse rounded-xl border border-white/5 bg-[#13161d] p-4">
      <div className="h-4 w-2/3 rounded bg-white/10" />
      <div className="mt-2 h-3 w-1/4 rounded bg-white/5" />
      <div className="mt-4 space-y-2"><div className="h-3 rounded bg-white/5" /><div className="h-3 w-5/6 rounded bg-white/5" /></div>
      <div className="mt-5 h-5 w-40 rounded bg-white/5" />
    </div>
  );
}

function pageList(page: number, pages: number): (number | "…")[] {
  const out: (number | "…")[] = [];
  const add = (n: number) => { if (!out.includes(n)) out.push(n); };
  add(1);
  for (let n = page - 1; n <= page + 1; n++) if (n > 1 && n < pages) { if (n > 2 && !out.includes(n - 1)) out.push("…"); add(n); }
  if (pages > 1) { if (pages - 1 > page + 1) out.push("…"); add(pages); }
  return out;
}

export default function ScamWall() {
  usePageSeo({
    title: "Scam Wall — Reported Recruitment & Job Scams in Kenya | WorkAbroad Hub",
    description: "Real reports from job seekers: agencies, recruiters and fake employers reported for job, visa and recruitment fraud. Search before you pay anyone.",
    path: "/scam-wall",
  });

  const [f, setF] = useState<Filters>(() => readUrl());
  const [qInput, setQInput] = useState(f.q);
  const [showFilters, setShowFilters] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);

  // Debounced search → resets to page 1.
  useEffect(() => {
    const t = setTimeout(() => setF((p) => (p.q === qInput.trim() ? p : { ...p, q: qInput.trim(), page: 1 })), 350);
    return () => clearTimeout(t);
  }, [qInput]);

  // Keep the URL shareable.
  useEffect(() => {
    const qs = toParams(f).toString();
    window.history.replaceState(null, "", `/scam-wall${qs ? `?${qs}` : ""}`);
  }, [f]);

  const params = useMemo(() => { const p = toParams(f); p.set("pageSize", "12"); return p.toString(); }, [f]);
  const { data, isLoading, isError, isFetching, refetch } = useQuery<ListResponse>({
    queryKey: ["/api/scam-wall/reports", params],
    queryFn: async () => {
      const r = await fetch(`/api/scam-wall/reports?${params}`, { credentials: "include" });
      if (!r.ok) throw new Error("load failed");
      return r.json();
    },
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const set = (patch: Partial<Filters>) => setF((p) => ({ ...p, ...patch, page: patch.page ?? 1 }));
  const goPage = (n: number) => { setF((p) => ({ ...p, page: n })); topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const activeCount = [f.country, f.status, f.since, f.amount].filter(Boolean).length + (f.sort !== "latest" ? 1 : 0);
  const anyFilter = Boolean(f.q || (f.category && f.category !== "all") || activeCount);
  const s = data?.stats;

  return (
    <div className="min-h-screen bg-[#0a0c10] text-slate-100" data-testid="scam-wall-page">
      <ScamSiteNav />
      <ScamSubNav active="/scam-wall" />

      {/* Compact header — reports stay on the first screen */}
      <header className="mx-auto max-w-6xl px-3 pt-4 sm:px-6 sm:pt-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-[0.12em] text-white sm:text-3xl">SCAM WALL</h1>
            <p className="mt-1 text-sm text-slate-400">Real reports from job seekers. Expose fraud, warn others and stay safe.</p>
          </div>
          <Link href="/report-scam" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700" data-testid="scam-wall-report-btn">
            <Plus className="h-4 w-4" aria-hidden="true" /> Report a scam
          </Link>
        </div>
        {s && (
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-slate-400" data-testid="scam-wall-stats">
            <div className="flex gap-1.5"><dt>Reports</dt><dd className="font-semibold text-white tabular-nums">{s.totalReports.toLocaleString("en-KE")}</dd></div>
            {s.reportsWithLoss > 0 && (
              <div className="flex gap-1.5"><dt>Reported lost</dt><dd className="font-semibold text-amber-200 tabular-nums" title={`Sum of KES amounts in ${s.reportsWithLoss} reports; other currencies not converted`}>{compactKes(s.reportedLossKes)}</dd></div>
            )}
            <div className="flex gap-1.5"><dt>Countries</dt><dd className="font-semibold text-white tabular-nums">{s.countries}</dd></div>
            <div className="flex gap-1.5"><dt>Verified</dt><dd className="font-semibold text-white tabular-nums">{s.verifiedReports}</dd></div>
          </dl>
        )}
      </header>

      {/* Search + filters */}
      <div ref={topRef} className="mx-auto max-w-6xl scroll-mt-20 px-3 pt-4 sm:px-6">
        <div className="flex gap-2">
          <label htmlFor="sw-q" className="sr-only">Search reports</label>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <input
              id="sw-q"
              type="search"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Search a name, agency, company, country or SW- reference"
              className="h-11 w-full rounded-lg border border-white/10 bg-[#11141b] pl-9 pr-9 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-red-500/40"
              data-testid="scam-wall-search"
            />
            {qInput && (
              <button type="button" onClick={() => setQInput("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:text-white" aria-label="Clear search">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium md:hidden ${showFilters || activeCount ? "border-red-500/60 text-white" : "border-white/10 text-slate-300"}`}
            aria-expanded={showFilters}
            aria-controls="sw-filters"
            data-testid="scam-wall-filters-toggle"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> Filters{activeCount ? ` (${activeCount})` : ""}
          </button>
        </div>

        {/* Category chips */}
        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Scam category">
          {SCAM_CATEGORIES.map((c) => {
            const on = (f.category || "all") === c.id;
            return (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => set({ category: c.id })}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${on ? "border-red-500 bg-red-600 text-white" : "border-white/10 text-slate-300 hover:border-white/25 hover:text-white"}`}
                data-testid={`scam-cat-${c.id}`}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <div id="sw-filters" className={`${showFilters ? "grid" : "hidden"} mt-2 grid-cols-2 gap-2 md:grid md:grid-cols-5`}>
          <label className="sr-only" htmlFor="sw-country">Country</label>
          <select id="sw-country" className={selectCls} value={f.country} onChange={(e) => set({ country: e.target.value })} data-testid="scam-filter-country">
            <option value="">All countries</option>
            {(data?.countries ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <label className="sr-only" htmlFor="sw-status">Report status</label>
          <select id="sw-status" className={selectCls} value={f.status} onChange={(e) => set({ status: e.target.value })} data-testid="scam-filter-status">
            <option value="">Any status</option>
            <option value="verified">Verified reports</option>
            <option value="user_submitted">User-submitted</option>
            <option value="disputed">Disputed</option>
          </select>
          <label className="sr-only" htmlFor="sw-since">Date reported</label>
          <select id="sw-since" className={selectCls} value={f.since} onChange={(e) => set({ since: e.target.value })} data-testid="scam-filter-since">
            {SINCE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <label className="sr-only" htmlFor="sw-amount">Amount lost</label>
          <select id="sw-amount" className={selectCls} value={f.amount} onChange={(e) => set({ amount: e.target.value })} data-testid="scam-filter-amount">
            {AMOUNT_BANDS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <label className="sr-only" htmlFor="sw-sort">Sort</label>
          <select id="sw-sort" className={`${selectCls} col-span-2 md:col-span-1`} value={f.sort} onChange={(e) => set({ sort: e.target.value })} data-testid="scam-filter-sort">
            {SORT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 text-[12.5px] text-slate-400">
          <p aria-live="polite" data-testid="scam-wall-count">
            {data ? (data.total ? <>Showing <span className="text-white">{data.from}–{data.to}</span> of <span className="text-white">{data.total}</span> reports</> : "No matching reports") : "Loading reports…"}
            {isFetching && data ? <span className="ml-2 text-slate-500">updating…</span> : null}
          </p>
          {anyFilter && (
            <button type="button" onClick={() => { setQInput(""); setF(EMPTY); }} className="shrink-0 text-red-400 hover:text-red-300" data-testid="scam-wall-clear">
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Reports */}
      <main className="mx-auto max-w-6xl px-3 pb-12 pt-3 sm:px-6">
        {isError && !data ? (
          <div className="rounded-xl border border-white/10 bg-[#13161d] p-8 text-center">
            <p className="text-slate-300">We couldn't load the reports.</p>
            <button onClick={() => refetch()} className="mt-3 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">Try again</button>
          </div>
        ) : isLoading && !data ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{Array.from({ length: 6 }, (_, i) => <CardSkeleton key={i} />)}</div>
        ) : data && data.items.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-[#13161d] p-8 text-center" data-testid="scam-wall-empty">
            <p className="font-semibold text-white">No reports match your search.</p>
            <p className="mt-1 text-sm text-slate-400">That doesn't prove someone is safe — always check the agency's NEA licence before paying.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Link href="/nea-agencies" className="rounded-lg border border-white/15 px-4 py-2 text-sm text-white hover:bg-white/5">Check an agency licence</Link>
              <Link href="/report-scam" className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">Report a scam</Link>
            </div>
          </div>
        ) : (
          <div className={`grid grid-cols-1 gap-3 lg:grid-cols-2 ${isFetching ? "opacity-70 transition-opacity" : ""}`} data-testid="scam-wall-grid">
            {data!.items.map((r) => <ReportCard key={r.id} r={r} />)}
          </div>
        )}

        {data && data.pages > 1 && (
          <nav className="mt-6 flex flex-wrap items-center justify-center gap-1.5" aria-label="Pagination" data-testid="scam-wall-pagination">
            <button type="button" disabled={data.page <= 1} onClick={() => goPage(data.page - 1)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 px-3 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-40" data-testid="scam-page-prev">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous
            </button>
            {pageList(data.page, data.pages).map((n, i) =>
              n === "…" ? <span key={`e${i}`} className="px-1 text-slate-500">…</span> : (
                <button
                  key={n}
                  type="button"
                  onClick={() => goPage(n)}
                  aria-current={n === data.page ? "page" : undefined}
                  className={`h-9 min-w-9 rounded-lg px-3 text-sm ${n === data.page ? "bg-red-600 font-semibold text-white" : "border border-white/10 text-slate-300 hover:bg-white/5"}`}
                  data-testid={`scam-page-${n}`}
                >
                  {n}
                </button>
              ))}
            <button type="button" disabled={data.page >= data.pages} onClick={() => goPage(data.page + 1)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/10 px-3 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-40" data-testid="scam-page-next">
              Next <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </nav>
        )}

        <p className="mx-auto mt-8 max-w-3xl text-center text-[11.5px] leading-relaxed text-slate-500">
          Reports are submitted by members of the public and reviewed by moderators before publishing. Unless marked
          "Verified", they are allegations, not established facts. Categories are assigned automatically from each report's wording.
          Think a report about you is wrong? Open it and use "Dispute this report".
        </p>
      </main>
    </div>
  );
}
