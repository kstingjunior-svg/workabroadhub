/**
 * Admin: assistance packages (2026-12-18). Title, summary, inclusions,
 * exclusions, regulated-advice note, turnaround, terms version, active state
 * and PRICE (stored in the existing services table the checkout charges from).
 * Country availability is controlled per destination in "Paid service rules".
 * Every save needs a reason and is written to the audit log server-side.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { LEGAL_REVIEW_FLAGS, VV_TERMS_HISTORY } from "@shared/visit-visa-facts";

interface TermsRecord {
  current: { version: string; publishedAt: string; status: string; summary: string };
  history: { version: string; publishedAt: string; status: string }[];
  packages: { slug: string; termsVersion: string; published: boolean }[];
  acceptances: { version: string; accepted: number; firstAt: string | null; lastAt: string | null }[];
  casesWithoutConsent: number;
}

/** Administrative record of the Visit Visa terms (2026-12-18). Accepted records are never edited. */
function TermsRecordCard() {
  const { data } = useQuery<TermsRecord>({ queryKey: ["/api/admin/visit-visas/terms"] });
  if (!data) return null;
  return (
    <div className="rounded-xl border p-4 space-y-2 text-sm" data-testid="vv-admin-terms">
      <p className="font-semibold">Terms record</p>
      <p>Current version: <code>{data.current.version}</code> — published {data.current.publishedAt} · {data.current.status}</p>
      <p className="text-xs text-muted-foreground">{data.current.summary}</p>
      <ul className="text-xs space-y-0.5">
        {data.acceptances.length === 0 ? <li>No customer has accepted any version yet.</li> :
          data.acceptances.map((a) => <li key={a.version}><code>{a.version}</code>: {a.accepted} accepted (first {a.firstAt?.slice(0, 10) ?? "—"}, last {a.lastAt?.slice(0, 10) ?? "—"})</li>)}
        {data.casesWithoutConsent > 0 && <li className="text-amber-700">{data.casesWithoutConsent} older case(s) without a recorded acceptance.</li>}
      </ul>
      {data.packages.some((p) => !p.published) && <p className="text-xs text-red-700">A package requires an unpublished terms version — fix before selling.</p>}
      <p className="text-xs text-muted-foreground">Accepted records are stored once on each case and never changed. To change the terms, publish new text with a new version; customers who accepted an older version keep theirs.</p>
    </div>
  );
}

interface Pkg { slug: string; title: string; summary: string; inclusions: string[]; exclusions: string[]; regulatedNote: string | null; turnaround: string | null; termsVersion: string; sortOrder: number; active: boolean; price: number | null; currency: string; onSale: boolean }
const KEY = ["/api/admin/visit-visas/packages"];

export function AdminPackagesTab() {
  const { data, isLoading } = useQuery<Pkg[]>({ queryKey: KEY });
  if (isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4" data-testid="vv-admin-packages">
      <p className="text-sm text-muted-foreground">Prices are WorkAbroad Hub service fees in KES. Government and visa-centre fees are never collected here. Which countries a package is sold for is set in "Paid service rules" — a price alone never enables checkout.</p>
      <TermsRecordCard />
      {data?.map((p) => <PackageEditor key={p.slug} p={p} />)}
    </div>
  );
}

function PackageEditor({ p }: { p: Pkg }) {
  const { toast } = useToast();
  const [f, setF] = useState({ title: p.title, summary: p.summary, inclusions: p.inclusions.join("\n"), exclusions: p.exclusions.join("\n"), regulatedNote: p.regulatedNote ?? "", turnaround: p.turnaround ?? "", termsVersion: p.termsVersion, active: p.active, price: String(p.price ?? ""), reason: "" });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PATCH", `/api/admin/visit-visas/packages/${p.slug}`, {
      title: f.title, summary: f.summary, inclusions: f.inclusions.split("\n").map((x) => x.trim()).filter(Boolean), exclusions: f.exclusions.split("\n").map((x) => x.trim()).filter(Boolean),
      regulatedNote: f.regulatedNote || null, turnaround: f.turnaround || null, termsVersion: f.termsVersion, active: f.active,
      ...(f.price && Number(f.price) !== p.price ? { price: Number(f.price) } : {}), reason: f.reason,
    })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: KEY }); setF({ ...f, reason: "" }); toast({ title: "Package saved", description: "Recorded in the change history." }); },
    onError: (e: any) => { let m = String(e?.message ?? "").replace(/^\d{3}:\s*/, ""); try { m = JSON.parse(m).message ?? m; } catch { /* plain */ } toast({ title: "Not saved", description: m, variant: "destructive" }); },
  });
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <div className="rounded-xl border p-4 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2"><code className="text-xs">{p.slug}</code>{!p.onSale && <span className="text-xs text-amber-700">not on sale (no active price)</span>}</div>
      {LEGAL_REVIEW_FLAGS[p.slug] && (
        <p className={`text-xs rounded border px-2 py-1 ${LEGAL_REVIEW_FLAGS[p.slug].level === "high" ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-950"}`} data-testid={`vv-legal-flag-${p.slug}`}>
          Legal review {LEGAL_REVIEW_FLAGS[p.slug].level === "high" ? "required" : "advised"}: {LEGAL_REVIEW_FLAGS[p.slug].reason}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr]">
        <Input value={f.title} onChange={set("title")} aria-label="Title" />
        <Input type="number" min={1} value={f.price} onChange={set("price")} aria-label="Price (KES)" placeholder="Price KES" />
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} onChange={set("active")} /> Shown to customers</label>
      </div>
      <Textarea rows={2} value={f.summary} onChange={set("summary")} aria-label="Summary" />
      <div className="grid gap-2 sm:grid-cols-2">
        <div><p className="text-xs font-medium">Included (one per line)</p><Textarea rows={5} value={f.inclusions} onChange={set("inclusions")} aria-label="Included" /></div>
        <div><p className="text-xs font-medium">Not included (one per line)</p><Textarea rows={5} value={f.exclusions} onChange={set("exclusions")} aria-label="Not included" /></div>
      </div>
      <Input value={f.regulatedNote} onChange={set("regulatedNote")} placeholder="Regulated-advice note" aria-label="Regulated-advice note" />
      <div className="grid gap-2 sm:grid-cols-3">
        <Input value={f.turnaround} onChange={set("turnaround")} placeholder="Turnaround (only if you can keep it)" aria-label="Turnaround" />
        <select value={f.termsVersion} onChange={set("termsVersion")} aria-label="Terms version" className="h-10 rounded-md border border-input bg-background px-2 text-sm">
          {VV_TERMS_HISTORY.map((h) => <option key={h.version} value={h.version}>{h.version}</option>)}
          {!VV_TERMS_HISTORY.some((h) => h.version === f.termsVersion) && <option value={f.termsVersion}>{f.termsVersion} (not published)</option>}
        </select>
        <Input value={f.reason} onChange={set("reason")} placeholder="Reason (required)" aria-label="Reason" />
      </div>
      <p className="text-xs text-muted-foreground">Only published terms versions can be chosen. Switching version means new customers must accept that version before paying; past acceptances are kept as they were.</p>
      <Button size="sm" disabled={f.reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>Save package</Button>
    </div>
  );
}
