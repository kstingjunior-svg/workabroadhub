/**
 * /visit-visas/:slug — one destination: route decision for the applicant's
 * profile + purpose, numbered official steps, official links, checklist,
 * caveats, Schengen explainer, help options (2026-12-17).
 */
import { useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, CircleDashed, Clock, HelpCircle, ListChecks, Scale } from "lucide-react";
import { usePageSeo } from "@/hooks/use-page-seo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CHANNEL_LABELS, channelOf, decideRoute, FEES_NOTE, lastCheckedLabel, NO_GUARANTEE_NOTE, NON_SCHENGEN_EUROPE, PURPOSES, REFUND_POLICY,
  type Purpose, type VVDestination,
} from "@shared/visit-visas";
import { Glossary, OfficialFacts, OfficialLinksPanel } from "@/components/visit-visa/official-facts";
import type { RouteFacts } from "@shared/visit-visa-facts";
import {
  ActionButtons, Caveat, Disclosure, NonSchengenNote, OfficialLink, ProfileSelector, SchengenExplainer, useApplicantProfile,
} from "@/components/visit-visa/visit-visa-ui";

interface PackageInfo { title: string; summary: string; inclusions: string[]; exclusions: string[]; regulatedNote: string | null; turnaround: string | null; termsVersion: string }
interface Offer { allowed: boolean; price: number | null; currency?: string; reason: string; package?: PackageInfo | null }

interface DetailResponse {
  destination: VVDestination;
  services: {
    visitVisaKit: Offer;
    doneForYou?: Offer;
    assessment?: Offer;
    documentReview?: Offer;
    checklistCallback: { allowed: boolean };
  };
}

export default function VisitVisaDetailPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { data, isLoading, isError } = useQuery<DetailResponse>({ queryKey: ["/api/visit-visas", slug], enabled: !!slug });
  const dest = data?.destination;
  const [profile, setProfile] = useApplicantProfile();
  const [purpose, setPurpose] = useState<Purpose>("tourism");

  usePageSeo({
    title: dest ? `${dest.name} Visit Visa from Kenya — Official Route (${dest.category?.name ?? "Visitor visa"})` : "Visit Visa Assistance",
    description: dest ? `How to apply for a ${dest.name} visit visa from Kenya: the official application, submission channel and documents. ${dest.isSchengen ? "Schengen short-stay Type C." : ""}`.trim() : "Official visit visa routes for Kenyans.",
    path: `/visit-visas/${slug}`,
  });

  const decision = useMemo(() => (dest ? decideRoute(dest, profile, purpose) : null), [dest, profile, purpose]);

  if (isLoading) {
    return <div className="max-w-4xl mx-auto px-4 py-10 space-y-4"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-40" /><Skeleton className="h-64" /></div>;
  }
  if (isError || !dest || !decision) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="text-lg font-semibold">We couldn't find that destination.</p>
        <Link href="/visit-visas"><Button>See all destinations</Button></Link>
      </div>
    );
  }

  const route = decision.route;
  const kind = route ? channelOf(route.routeType) : null;
  const purposes = dest.category?.purposes ?? [];
  const actionUrls = new Set(decision.actions.map((a) => a.url));
  const links = route
    ? [
        ...decision.actions.map((a) => ({ label: a.label, url: a.url })),
        ...(route.requirementsUrl && !actionUrls.has(route.requirementsUrl) ? [{ label: "Official requirements", url: route.requirementsUrl }] : []),
        ...(route.appointmentUrl && !actionUrls.has(route.appointmentUrl) && decision.outcome === "route" ? [{ label: "Appointment / submission", url: route.appointmentUrl }] : []),
        ...route.extraLinks.filter((l) => !actionUrls.has(l.url)),
      ].filter((l, i, arr) => arr.findIndex((x) => x.url === l.url) === i)
    : [];
  const checklist = decision.outcome === "route" ? route?.checklist ?? [] : [];

  return (
    <div className="min-h-screen bg-background">
      <section className="bg-primary text-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
          <Link href="/visit-visas" className="inline-flex items-center gap-1 text-sm text-slate-200/90 hover:text-white rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            <ArrowLeft className="h-4 w-4" aria-hidden /> All destinations
          </Link>
          <div className="mt-3 flex items-center gap-3">
            <span className="text-4xl sm:text-5xl leading-none" aria-hidden>{dest.flag}</span>
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl font-bold leading-tight">{dest.name} visit visa</h1>
              <p className="text-slate-200/90 text-sm sm:text-base">{dest.category?.name}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {kind && <Badge className="bg-white/10 text-white border-white/20" data-testid="vv-detail-route-label">{CHANNEL_LABELS[kind]}</Badge>}
            {dest.isSchengen && <Badge className="bg-white/10 text-white border-white/20" data-testid="vv-detail-schengen">Schengen short-stay (Type C)</Badge>}
            {route && <Badge className="bg-white/10 text-white border-white/20 gap-1"><Clock className="h-3 w-3" aria-hidden /> {lastCheckedLabel(route)}</Badge>}
          </div>
        </div>
      </section>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <Disclosure />

        <section aria-labelledby="vv-you-h" className="rounded-xl border bg-card p-4 sm:p-5 space-y-4">
          <h2 id="vv-you-h" className="font-semibold">Your trip</h2>
          <ProfileSelector profile={profile} onChange={setProfile} />
          <div className="space-y-1 sm:max-w-xs">
            <Label htmlFor="vv-purpose" className="text-xs">Purpose of the visit</Label>
            <select
              id="vv-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value as Purpose)} data-testid="select-vv-purpose"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {PURPOSES.map((p) => <option key={p.value} value={p.value}>{p.label}{purposes.length && !purposes.includes(p.value) ? " — different visa may apply" : ""}</option>)}
            </select>
          </div>
        </section>

        <section aria-labelledby="vv-how-h" className="rounded-xl border bg-card p-4 sm:p-5 space-y-4" data-testid={`vv-decision-${decision.outcome}`}>
          <h2 id="vv-how-h" className="text-lg font-bold">{decision.headline}</h2>
          {decision.outcome === "route" && route ? (
            <>
              <ol className="space-y-3" data-testid="vv-steps">
                {route.steps.map((s, i) => (
                  <li key={i} className="flex gap-3 text-sm">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground" aria-hidden>{i + 1}</span>
                    <span className="pt-1">{s}</span>
                  </li>
                ))}
              </ol>
              <details className="text-sm text-muted-foreground">
                <summary className="cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Summary from our research</summary>
                <p className="mt-2">{route.applicantRoute}</p>
              </details>
            </>
          ) : (
            <Caveat>{decision.message}</Caveat>
          )}
          <ActionButtons actions={decision.actions} />
        </section>

        <OfficialFacts facts={(route ?? dest.routes[0]) ? ((route ?? dest.routes[0]) as unknown as { facts?: RouteFacts }).facts : null} />

        <div className="flex flex-col sm:flex-row gap-2">
          <Link href={`/visit-visas/check?country=${encodeURIComponent(dest.slug)}`}>
            <Button variant="outline" className="w-full sm:w-auto min-h-11" data-testid="vv-check-link">Check my eligibility step by step</Button>
          </Link>
        </div>

        {(route?.eligibilityNote || route?.extraCaveat) && decision.outcome !== "no_route" && (
          <section aria-label="Important" className="space-y-2" data-testid="vv-caveats">
            {route?.extraCaveat && <Caveat tone="red">{route.extraCaveat}</Caveat>}
            {route?.eligibilityNote && <Caveat>{route.eligibilityNote}</Caveat>}
          </section>
        )}

        {dest.isSchengen && <SchengenExplainer highlight={`Use the ${dest.name} route only when ${dest.name} is your main destination.`} />}
        {NON_SCHENGEN_EUROPE.has(dest.code) && <NonSchengenNote />}

        {(() => {
          const r0 = (route ?? dest.routes[0]) as unknown as { facts?: RouteFacts } | undefined;
          const recs = r0?.facts?.links ?? [];
          return recs.length > 0 ? <OfficialLinksPanel links={recs as any} /> : null;
        })()}

        {links.length > 0 && !((route ?? dest.routes[0]) as unknown as { facts?: RouteFacts })?.facts?.links?.length && (
          <section aria-labelledby="vv-links-h" className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 id="vv-links-h" className="font-semibold mb-3">Official links</h2>
            <ul className="space-y-2">{links.map((l) => <OfficialLink key={l.url} label={l.label} url={l.url} />)}</ul>
          </section>
        )}

        <section aria-labelledby="vv-check-h" className="rounded-xl border bg-card p-4 sm:p-5">
          <h2 id="vv-check-h" className="font-semibold mb-3 flex items-center gap-2"><ListChecks className="h-4 w-4" aria-hidden /> Documents and steps named by the official sources</h2>
          {checklist.length > 0 ? (
            <ul className="space-y-2" data-testid="vv-checklist">
              {checklist.map((c) => (
                <li key={c.id} className="flex gap-2 text-sm">
                  {c.requirement === "required" ? <CheckCircle2 className="h-4 w-4 mt-0.5 text-teal-600 shrink-0" aria-label="Required" /> : <CircleDashed className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" aria-label="Only if asked" />}
                  <span>{c.item}{" "}<span className="text-xs text-muted-foreground">— {c.requirement === "required" ? "Required by official guidance" : c.requirement === "conditional" ? "Conditional (only if asked)" : "WorkAbroad Hub preparation suggestion"}</span></span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Use the full checklist on the official requirements page — it lists every document for your case.</p>
          )}
          <p className="mt-3 text-xs text-muted-foreground">The official checklist is always the final word.</p>
        </section>

        <section aria-labelledby="vv-fees-h" className="rounded-xl border bg-card p-4 sm:p-5 space-y-2 text-sm">
          <h2 id="vv-fees-h" className="font-semibold flex items-center gap-2"><Scale className="h-4 w-4" aria-hidden /> Fees and approval</h2>
          <p data-testid="vv-fees-note">{FEES_NOTE}</p>
          <p>{NO_GUARANTEE_NOTE} A visitor visa does not allow you to work, study long-term or immigrate.</p>
        </section>

        <section aria-labelledby="vv-help-h" className="rounded-xl border bg-card p-4 sm:p-5 space-y-3" data-testid="vv-help">
          <h2 id="vv-help-h" className="font-semibold flex items-center gap-2"><HelpCircle className="h-4 w-4" aria-hidden /> Get professional application assistance</h2>
          <div className="grid gap-3 sm:grid-cols-2 text-sm" data-testid="vv-scope">
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3">
              <p className="font-semibold text-emerald-900 mb-1">What WorkAbroad Hub does</p>
              <ul className="list-disc pl-5 space-y-0.5 text-emerald-950">
                <li>Explains the official route and checklist for your case</li>
                <li>Reviews documents you choose to share, and points out gaps</li>
                <li>Helps you organise information for the official form — you check and approve everything</li>
              </ul>
            </div>
            <div className="rounded-lg bg-slate-50 border p-3">
              <p className="font-semibold mb-1">What we don't do</p>
              <ul className="list-disc pl-5 space-y-0.5">
                <li>Issue visas or influence the decision — only the immigration authority decides</li>
                <li>Guarantee approval or a faster decision</li>
                <li>Sign or submit applications for you, or give regulated legal advice</li>
                <li>Collect government or visa-centre fees — you pay those to them directly</li>
              </ul>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Read the <Link href="/visit-visas/terms" className="underline">Visit Visa Assistance terms</Link>, <Link href="/privacy-policy" className="underline">privacy notice</Link> and <Link href="/refund-policy" className="underline">refund policy</Link> before you buy.
          </p>
          {data?.services.checklistCallback.allowed !== false && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <p className="text-sm flex-1">Ask for a free general checklist or a callback. This is general information, not immigration advice.</p>
              <Link href={`/visit-visas/request?country=${encodeURIComponent(dest.slug)}`}>
                <Button variant="outline" className="w-full sm:w-auto min-h-11" data-testid="vv-request-help">Request free checklist / callback</Button>
              </Link>
            </div>
          )}
          {(() => {
            const sv = data?.services;
            const kes = (n: number | null) => `KES ${Number(n).toLocaleString("en-KE")}`;
            const offers = [
              { key: "assessment", o: sv?.assessment, slug: "visit_visa_assessment", title: "Document assessment", body: "We review your trip and tell you exactly which documents the official checklist needs from you — and what's missing.", cta: "Request an assessment" },
              { key: "review", o: sv?.documentReview, slug: "visit_visa_document_review", title: "Supporting-document review", body: "Upload your documents privately; we check them against the official checklist and send written feedback.", cta: "Get my documents reviewed" },
              { key: "guidance", o: sv?.visitVisaKit, slug: "visit_visa_kit", title: "Application guidance pack", body: "Personal checklist, cover-letter draft, trip budget, itinerary and interview practice. You apply yourself.", cta: "Get the guidance pack" },
              { key: "dfy", o: sv?.doneForYou, slug: "visit_visa_done_for_you", title: "Application preparation (done-for-you)", body: "We fill in the official form with you, check every document, book your appointment and do a prep call. One fee per application.", cta: "Get it done for me", note: REFUND_POLICY },
            ].filter((x) => x.o?.allowed);
            if (offers.length === 0) {
              return <p className="text-sm text-muted-foreground border-t pt-3" data-testid="vv-kit-unavailable">{sv?.visitVisaKit?.reason || sv?.doneForYou?.reason || "Paid help is not offered for this destination."}</p>;
            }
            return (
              <div className="border-t pt-3 space-y-3" data-testid="vv-paid-options">
                <p className="text-xs text-muted-foreground">
                  Prices are WorkAbroad Hub's service fee only. The government / visa-centre fee above is separate and you pay it directly to them. Sign-in required — your case, messages and documents stay private to your account.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {offers.map((x) => (
                    <div key={x.key} className={`rounded-lg p-3 space-y-2 ${x.key === "dfy" ? "border-2 border-primary/40" : "border"}`} data-testid={`vv-offer-${x.key}`}>
                      <p className="font-semibold">{x.o!.package?.title ?? x.title} — {kes(x.o!.price)}</p>
                      <p className="text-sm">{x.o!.package?.summary ?? x.body}</p>
                      {x.o!.package && (
                        <details className="text-xs" data-testid={`vv-offer-scope-${x.key}`}>
                          <summary className="cursor-pointer font-medium">What's included and what's not</summary>
                          <p className="mt-1 font-medium">Included</p>
                          <ul className="list-disc pl-5">{x.o!.package.inclusions.map((i) => <li key={i}>{i}</li>)}</ul>
                          <p className="mt-1 font-medium">Not included</p>
                          <ul className="list-disc pl-5">{x.o!.package.exclusions.map((i) => <li key={i}>{i}</li>)}</ul>
                          {x.o!.package.regulatedNote && <p className="mt-1 text-muted-foreground">{x.o!.package.regulatedNote}</p>}
                          {x.o!.package.turnaround && <p className="mt-1">Usual turnaround: {x.o!.package.turnaround}</p>}
                        </details>
                      )}
                      {x.note && <p className="text-xs text-muted-foreground">{x.note}</p>}
                      <Link href={`/services/order/${x.slug}?country=${encodeURIComponent(dest.slug)}`}>
                        <Button variant={x.key === "dfy" ? "default" : "outline"} className="w-full min-h-11">{x.cta}</Button>
                      </Link>
                    </div>
                  ))}
                </div>
                <p className="text-xs"><Link href="/visit-visas/my-cases" className="underline">Track my visa requests</Link></p>
              </div>
            );
          })()}
        </section>
        <Glossary />

        <nav aria-label="More" className="flex flex-col sm:flex-row gap-2 text-sm" data-testid="vv-crossnav">
          <Link href="/visit-visas" className="underline">← All visit visa destinations</Link>
          <span className="hidden sm:inline text-muted-foreground">·</span>
          <Link href="/dashboard" className="underline">Looking for work instead? Job Destinations</Link>
          <span className="text-xs text-muted-foreground sm:ml-auto">A visitor visa does not allow you to work.</span>
        </nav>
      </main>
    </div>
  );
}
