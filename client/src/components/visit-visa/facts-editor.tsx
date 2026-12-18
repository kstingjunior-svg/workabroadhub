/**
 * Admin editor for a route's official facts (2026-12-18): fees (amount,
 * currency, who it's paid to), Kenyan passport requirement, biometrics, visa
 * centre, appointment, maximum stay. Marking anything "verified" requires an
 * official source URL and a verification date (server-enforced too).
 */
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LINK_STATUSES, LINK_TYPES, LINK_TYPE_LABEL, providerOf, type Fact, type FeeLine, type OfficialLinkRec, type RouteFacts } from "@shared/visit-visa-facts";

const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const today = () => new Date().toISOString().slice(0, 10);
const FACT_KEYS: [keyof RouteFacts, string][] = [
  ["kenyaRequirement", "Kenyan passport requirement"], ["biometrics", "Biometrics"], ["visaCentre", "Visa application centre"],
  ["appointment", "Appointment and timing"], ["maxStay", "Maximum stay"],
];

export function FactsEditor({ value, onSave, disabled }: { value: RouteFacts; onSave: (f: RouteFacts) => void; disabled: boolean }) {
  const [f, setF] = useState<RouteFacts>(() => JSON.parse(JSON.stringify(value ?? {})));
  const setFact = (k: keyof RouteFacts, patch: Partial<Fact>) => setF({ ...f, [k]: { text: "", status: "awaiting_verification", ...(f[k] as Fact | undefined), ...patch } });
  const fees = f.fees ?? [];
  const setFee = (i: number, patch: Partial<FeeLine>) => setF({ ...f, fees: fees.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  return (
    <div className="space-y-3 text-sm" data-testid="vv-facts-editor">
      <p className="font-semibold">Official visa fees</p>
      {fees.map((l, i) => (
        <div key={i} className="rounded-lg border p-2 space-y-1.5">
          <div className="grid gap-1.5 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
            <Input className="h-9" value={l.label} onChange={(e) => setFee(i, { label: e.target.value })} placeholder="Fee name" aria-label="Fee name" />
            <Input className="h-9" type="number" min={0} step="0.01" value={l.amount ?? ""} onChange={(e) => setFee(i, { amount: e.target.value === "" ? null : Number(e.target.value) })} placeholder="Amount" aria-label="Amount" />
            <Input className="h-9" value={l.currency ?? ""} maxLength={3} onChange={(e) => setFee(i, { currency: e.target.value.toUpperCase() || null })} placeholder="EUR" aria-label="Currency" />
            <select className={sel} value={l.payTo} onChange={(e) => setFee(i, { payTo: e.target.value as FeeLine["payTo"] })} aria-label="Paid to">
              <option value="government">Government</option><option value="visa_centre">Visa centre</option><option value="sponsor">Sponsor</option>
            </select>
            <Button size="sm" variant="ghost" aria-label="Remove fee" onClick={() => setF({ ...f, fees: fees.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
          </div>
          <Input className="h-9" value={l.text ?? ""} onChange={(e) => setFee(i, { text: e.target.value })} placeholder="Note (children, refunds, payment method…)" aria-label="Note" />
          <StatusRow f={l} onChange={(p) => setFee(i, p)} />
          <ReviewTick item={l as any} onChange={(v) => setFee(i, { markReviewed: v } as any)} />
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => setF({ ...f, fees: [...fees, { label: "", payTo: "government", status: "awaiting_verification", text: "", amount: null, currency: null }] })}><Plus className="h-4 w-4 mr-1" />Add fee line</Button>

      {FACT_KEYS.map(([k, label]) => {
        const fact = f[k] as Fact | undefined;
        return (
          <div key={k} className="rounded-lg border p-2 space-y-1.5">
            <p className="font-medium">{label}</p>
            <Textarea rows={2} value={fact?.text ?? ""} onChange={(e) => setFact(k, { text: e.target.value })} aria-label={label} />
            <StatusRow f={fact ?? { text: "", status: "awaiting_verification" }} onChange={(p) => setFact(k, p)} />
            {fact && <ReviewTick item={fact as any} onChange={(v) => setFact(k, { markReviewed: v } as any)} />}
          </div>
        );
      })}
      <p className="font-semibold pt-2">Official links</p>
      <p className="text-xs text-muted-foreground">Each link has its own type, provider and status. Broken, stale, disabled or draft links are never shown as active buttons.</p>
      {(f.links ?? []).map((l, i) => {
        const setL = (p: Partial<OfficialLinkRec> & { markReviewed?: boolean }) => setF({ ...f, links: (f.links ?? []).map((x, j) => (j === i ? ({ ...x, ...p } as any) : x)) });
        return (
          <div key={i} className="rounded-lg border p-2 space-y-1.5">
            <div className="grid gap-1.5 sm:grid-cols-[1fr_2fr_1fr_auto]">
              <select className={sel} value={l.type} onChange={(e) => setL({ type: e.target.value as OfficialLinkRec["type"] })} aria-label="Link type">
                {LINK_TYPES.map((t) => <option key={t} value={t}>{LINK_TYPE_LABEL[t]}</option>)}
              </select>
              <Input className="h-9" value={l.label} onChange={(e) => setL({ label: e.target.value })} aria-label="Link label" />
              <select className={sel} value={l.provider} onChange={(e) => setL({ provider: e.target.value as OfficialLinkRec["provider"] })} aria-label="Provider">
                <option value="government">Government</option><option value="visa_centre">Visa centre</option><option value="sponsor">Sponsor</option>
              </select>
              <Button size="sm" variant="ghost" aria-label="Remove link" onClick={() => setF({ ...f, links: (f.links ?? []).filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
            </div>
            <Input className="h-9" value={l.url} onChange={(e) => setL({ url: e.target.value, provider: providerOf(e.target.value) })} placeholder="https://…" aria-label="URL" />
            <div className="grid gap-1.5 sm:grid-cols-[1fr_1fr_2fr]">
              <select className={sel} value={l.status} onChange={(e) => setL({ status: e.target.value as OfficialLinkRec["status"] })} aria-label="Link status">
                {LINK_STATUSES.map((st) => <option key={st} value={st}>{st.replace("_", " ")}</option>)}
              </select>
              <Input className="h-9" type="date" value={l.checkedAt ?? ""} onChange={(e) => setL({ checkedAt: e.target.value || null })} aria-label="Checked on" />
              <Input className="h-9" value={l.notes ?? ""} onChange={(e) => setL({ notes: e.target.value || null })} placeholder="Notes" aria-label="Notes" />
            </div>
            <ReviewTick item={l as any} onChange={(v) => setL({ markReviewed: v } as any)} />
          </div>
        );
      })}
      <Button size="sm" variant="outline" onClick={() => setF({ ...f, links: [...(f.links ?? []), { type: "requirements", label: "", url: "", provider: "government", status: "draft", checkedAt: today(), notes: null }] })}><Plus className="h-4 w-4 mr-1" />Add official link</Button>

      <Button size="sm" disabled={disabled} onClick={() => onSave(f)}>Save official facts (uses the reason above)</Button>
    </div>
  );
}

function StatusRow({ f, onChange }: { f: Pick<Fact, "status" | "sourceUrl" | "verifiedAt">; onChange: (p: Partial<Fact>) => void }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[1fr_2fr_1fr]">
      <select className={sel} value={f.status} onChange={(e) => onChange({ status: e.target.value as Fact["status"], verifiedAt: e.target.value === "verified" ? f.verifiedAt || today() : f.verifiedAt })} aria-label="Status">
        <option value="awaiting_verification">Awaiting verification</option><option value="verified">Verified</option>
      </select>
      <Input className="h-9" value={f.sourceUrl ?? ""} onChange={(e) => onChange({ sourceUrl: e.target.value || null })} placeholder="Official source URL" aria-label="Official source URL" />
      <Input className="h-9" type="date" value={f.verifiedAt ?? ""} onChange={(e) => onChange({ verifiedAt: e.target.value || null })} aria-label="Verified on" />
    </div>
  );
}

/** "I reviewed this" — the server records the signed-in admin as reviewer with today's date. */
function ReviewTick({ item, onChange }: { item: { reviewedBy?: string | null; reviewedAt?: string | null; markReviewed?: boolean }; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <input type="checkbox" checked={!!item.markReviewed} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4" />
      I checked this against the official source today
      <span className="text-muted-foreground">{item.reviewedBy ? `· last reviewed by ${item.reviewedBy} on ${item.reviewedAt}` : "· not yet reviewed by staff"}</span>
    </label>
  );
}
