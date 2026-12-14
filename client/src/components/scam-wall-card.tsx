/**
 * Scam Wall card — 2026-12-14 (Tony's sketch: put the Scam Wall right on the
 * homepage, next to the hero, so anyone — signed in or not — can see at a
 * glance what's been reported and search an agency before paying).
 *
 * Data: GET /api/scam-wall/summary (approved reports only, no personal data).
 * Search → /agencies-reported?q=… ; "See all" → /scam-wall.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ShieldAlert, Search, ArrowRight, Flag } from "lucide-react";

interface Summary {
  ok: boolean;
  reports: number;
  agencies: number;
  lossKes: number;
  latest: { id: string; agencyName: string; amountLost: number | null; at: string }[];
}

function kesShort(n: number): string {
  if (n >= 1_000_000) return `KES ${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `KES ${Math.round(n / 1_000).toLocaleString("en-KE")}k`;
  return `KES ${n.toLocaleString("en-KE")}`;
}

function ago(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const d = Math.floor(ms / 86_400_000);
  if (d >= 1) return d === 1 ? "1 day ago" : `${d} days ago`;
  const h = Math.floor(ms / 3_600_000);
  return h >= 1 ? `${h}h ago` : "just now";
}

export function ScamWallCard({ className = "" }: { className?: string }) {
  const [, navigate] = useLocation();
  const [q, setQ] = useState("");
  const { data } = useQuery<Summary>({ queryKey: ["/api/scam-wall/summary"], staleTime: 60_000 });

  function search(e: React.FormEvent) {
    e.preventDefault();
    const term = q.trim();
    navigate(term ? `/agencies-reported?q=${encodeURIComponent(term)}` : "/agencies-reported");
  }

  return (
    <section
      className={`rounded-2xl border border-red-200 bg-gradient-to-b from-red-50 to-white overflow-hidden ${className}`}
      aria-labelledby="scam-wall-card-title"
      data-testid="scam-wall-card"
    >
      <div className="px-5 pt-5 pb-4">
        <div className="flex items-center gap-3">
          <span className="h-10 w-10 rounded-xl bg-red-600 text-white flex items-center justify-center shadow-sm shrink-0" aria-hidden="true">
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 id="scam-wall-card-title" className="text-lg font-bold text-[hsl(var(--navy))] leading-tight">Scam Wall</h3>
            <p className="text-xs text-slate-600">Agencies reported by Kenyans — check before you pay</p>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-white border border-red-100 py-2.5">
            <dt className="text-[11px] text-slate-500">Reports</dt>
            <dd className="text-xl font-bold text-red-700 tabular-nums" data-testid="scam-wall-card-reports">{data ? data.reports.toLocaleString("en-KE") : "—"}</dd>
          </div>
          <div className="rounded-xl bg-white border border-red-100 py-2.5">
            <dt className="text-[11px] text-slate-500">Agencies</dt>
            <dd className="text-xl font-bold text-red-700 tabular-nums">{data ? data.agencies.toLocaleString("en-KE") : "—"}</dd>
          </div>
          <div className="rounded-xl bg-white border border-red-100 py-2.5">
            <dt className="text-[11px] text-slate-500">Reported lost</dt>
            <dd className="text-xl font-bold text-red-700 tabular-nums">{data ? kesShort(data.lossKes) : "—"}</dd>
          </div>
        </dl>

        <form onSubmit={search} className="mt-4 flex gap-2" role="search">
          <label htmlFor="scam-wall-card-q" className="sr-only">Agency name</label>
          <input
            id="scam-wall-card-q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search an agency name…"
            className="flex-1 min-w-0 h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-400/40 focus:border-red-400"
            data-testid="scam-wall-card-input"
          />
          <button type="submit" className="h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0" data-testid="scam-wall-card-search">
            <Search className="h-4 w-4" aria-hidden="true" /> Search
          </button>
        </form>
      </div>

      {data && data.latest.length > 0 && (
        <ul className="border-t border-red-100 divide-y divide-red-100 bg-white" aria-label="Latest reports">
          {data.latest.map((r) => (
            <li key={r.id}>
              <Link href={`/scam-wall/${r.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-red-50/60 transition-colors">
                <Flag className="h-4 w-4 text-red-500 shrink-0" aria-hidden="true" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-slate-800 truncate">{r.agencyName}</span>
                  <span className="block text-xs text-slate-500">
                    {r.amountLost ? `${kesShort(r.amountLost)} lost · ` : ""}{ago(r.at)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="px-5 py-4 border-t border-red-100 bg-white flex items-center justify-between gap-3">
        <Link href="/scam-wall" className="inline-flex items-center gap-1.5 text-sm font-bold text-red-700 hover:text-red-800" data-testid="scam-wall-card-link">
          See the Scam Wall <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <span className="text-[11px] text-slate-500 text-right">User reports, reviewed by our team</span>
      </div>
    </section>
  );
}
