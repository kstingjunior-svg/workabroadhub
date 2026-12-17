/**
 * Official facts block for a destination page (2026-12-18): Kenyan passport
 * requirement, official fees (government vs visa centre — never our fees),
 * biometrics, visa centre, appointment, maximum stay. Each item shows where it
 * came from and when it was verified, or a clear "Awaiting verification".
 */
import { BadgeCheck, CalendarClock, ExternalLink, Fingerprint, Hourglass, Landmark, MapPin, Wallet } from "lucide-react";
import { factBadge, formatFee, PAY_TO_LABEL, type Fact, type FeeLine, type RouteFacts } from "@shared/visit-visa-facts";
import { isSafeHttpUrl } from "@shared/visit-visas";

export function FactStatusBadge({ f }: { f: Pick<Fact, "status" | "verifiedAt" | "reviewedBy" | "reviewedAt"> }) {
  const b = factBadge(f);
  if (b.kind === "staff_verified") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 border border-emerald-200" data-testid="vv-staff-verified">
        <BadgeCheck className="h-3 w-3" aria-hidden /> {b.text}
      </span>
    );
  }
  if (b.kind === "source_checked") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-900 border border-sky-200" data-testid="vv-source-checked">
        <Hourglass className="h-3 w-3" aria-hidden /> {b.text}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 border border-amber-300" data-testid="vv-awaiting">
      <Hourglass className="h-3 w-3" aria-hidden /> {b.text}
    </span>
  );
}

function Source({ url }: { url?: string | null }) {
  if (!url || !isSafeHttpUrl(url)) return null;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keep */ }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      Official source: {host} <ExternalLink className="h-3 w-3" aria-hidden />
    </a>
  );
}

function FactRow({ icon: Icon, title, f, testId }: { icon: typeof Landmark; title: string; f?: Fact; testId: string }) {
  if (!f) return null;
  return (
    <div className="flex gap-3 py-3 border-t first:border-t-0" data-testid={testId}>
      <Icon className="h-5 w-5 shrink-0 text-primary mt-0.5" aria-hidden />
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-sm">{title}</h3><FactStatusBadge f={f} /></div>
        <p className="text-sm">{f.text}</p>
        <Source url={f.sourceUrl} />
      </div>
    </div>
  );
}

function FeeTable({ fees }: { fees: FeeLine[] }) {
  return (
    <div className="flex gap-3 py-3 border-t first:border-t-0" data-testid="vv-fact-fees">
      <Wallet className="h-5 w-5 shrink-0 text-primary mt-0.5" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="font-semibold text-sm">Official visa fees</h3>
        <ul className="space-y-2">
          {fees.map((l, i) => (
            <li key={i} className="rounded-lg border p-2.5 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{l.label}</span>
                <span className={l.status === "verified" ? "font-bold" : "text-amber-900 font-medium"} data-testid="vv-fee-amount">{formatFee(l)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{PAY_TO_LABEL[l.payTo]}</span><FactStatusBadge f={l} />
              </div>
              {l.text && <p className="mt-1 text-xs">{l.text}</p>}
              <div className="mt-1"><Source url={l.sourceUrl} /></div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          These are government / visa-centre fees, paid directly to them — never to WorkAbroad Hub. Fees can change: always confirm on the official page before paying.
        </p>
      </div>
    </div>
  );
}

export function OfficialFacts({ facts }: { facts?: RouteFacts | null }) {
  const f = facts ?? {};
  const has = f.kenyaRequirement || f.fees?.length || f.biometrics || f.visaCentre || f.appointment || f.maxStay;
  return (
    <section aria-labelledby="vv-facts-h" className="rounded-xl border bg-card p-4 sm:p-5" data-testid="vv-official-facts">
      <h2 id="vv-facts-h" className="font-semibold mb-1">Official requirements for Kenyan passports</h2>
      {!has ? (
        <p className="text-sm text-muted-foreground" data-testid="vv-awaiting">Awaiting verification — use the official links on this page.</p>
      ) : (
        <div>
          <FactRow icon={Landmark} title="Do ordinary Kenyan passports need a visa?" f={f.kenyaRequirement} testId="vv-fact-requirement" />
          {f.fees && f.fees.length > 0 && <FeeTable fees={f.fees} />}
          <FactRow icon={Fingerprint} title="Biometrics" f={f.biometrics} testId="vv-fact-biometrics" />
          <FactRow icon={MapPin} title="Visa application centre" f={f.visaCentre} testId="vv-fact-centre" />
          <FactRow icon={CalendarClock} title="Appointment and timing" f={f.appointment} testId="vv-fact-appointment" />
          <FactRow icon={Hourglass} title="How long you can stay" f={f.maxStay} testId="vv-fact-stay" />
        </div>
      )}
    </section>
  );
}
