/**
 * /visit-visas/request — free general checklist / callback request (2026-12-17).
 * No documents are collected. Consent is required. No payment here.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";
import { usePageSeo } from "@/hooks/use-page-seo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { PURPOSES, REQUEST_CONSENT_TEXT, SUPPORT_TYPES, type Purpose, type SupportType, type VVDestination } from "@shared/visit-visas";
import { Disclosure, ProfileSelector, useApplicantProfile } from "@/components/visit-visa/visit-visa-ui";

const selectCls =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export default function VisitVisaRequestPage() {
  usePageSeo({ title: "Request free visit visa checklist help", description: "Ask WorkAbroad Hub for a free general visit-visa checklist or a callback.", path: "/visit-visas/request", noIndex: true });
  const { data } = useQuery<{ destinations: VVDestination[] }>({ queryKey: ["/api/visit-visas"] });
  const initial = (() => { try { return new URLSearchParams(window.location.search).get("country") ?? ""; } catch { return ""; } })();
  const [profile, setProfile] = useApplicantProfile();
  const [destinationSlug, setDestinationSlug] = useState(initial);
  const [purpose, setPurpose] = useState<Purpose>("tourism");
  const [supportType, setSupportType] = useState<SupportType>("checklist");
  const [contactName, setContactName] = useState("");
  const [preferredChannel, setChannel] = useState<"whatsapp" | "phone" | "email">("whatsapp");
  const [contactPhone, setPhone] = useState("");
  const [contactEmail, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/visit-visas/requests", {
        destinationSlug, purpose, supportType, profile, contactName, contactPhone: contactPhone || null, contactEmail: contactEmail || null,
        preferredChannel, message: message || null, consent,
      });
      return (await res.json()) as { reference: string };
    },
    onError: (e: any) => {
      const raw = String(e?.message ?? "Something went wrong").replace(/^\d{3}:\s*/, "");
      let msg = raw;
      try { msg = JSON.parse(raw)?.message ?? raw; } catch { /* plain text */ }
      setError(msg);
    },
  });

  if (submit.data) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4" data-testid="vv-request-done">
        <CheckCircle2 className="h-12 w-12 text-teal-600 mx-auto" aria-hidden />
        <h1 className="text-2xl font-bold">Request received</h1>
        <p>Your reference is <strong>{submit.data.reference}</strong>. We'll contact you by {preferredChannel === "email" ? "email" : preferredChannel === "phone" ? "phone" : "WhatsApp"}.</p>
        <p className="text-sm text-muted-foreground">We will never ask you to pay a government fee to us. Official fees are paid only on the official site or at the official visa centre.</p>
        <Link href="/visit-visas"><Button variant="outline">Back to destinations</Button></Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <Link href="/visit-visas" className="inline-flex items-center gap-1 text-sm text-primary rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="h-4 w-4" aria-hidden /> All destinations
        </Link>
        <h1 className="text-2xl font-bold">Request free help</h1>
        <p className="text-sm text-muted-foreground">
          A free general travel-document checklist or a callback to explain the official steps. We don't prepare or submit applications,
          and we don't ask for your passport, bank statements or other documents.
        </p>
        <Disclosure />

        <form
          className="space-y-4 rounded-xl border bg-card p-4 sm:p-5"
          onSubmit={(e) => { e.preventDefault(); setError(null); submit.mutate(); }}
          noValidate
          data-testid="vv-request-form"
        >
          <ProfileSelector profile={profile} onChange={setProfile} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="vv-dest">Destination</Label>
              <select id="vv-dest" required className={selectCls} value={destinationSlug} onChange={(e) => setDestinationSlug(e.target.value)} data-testid="select-vv-destination">
                <option value="">Choose…</option>
                {(data?.destinations ?? []).map((d) => <option key={d.slug} value={d.slug}>{d.name}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="vv-purp">Purpose</Label>
              <select id="vv-purp" className={selectCls} value={purpose} onChange={(e) => setPurpose(e.target.value as Purpose)}>
                {PURPOSES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </div>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">What help do you want?</legend>
            {SUPPORT_TYPES.map((s) => (
              <label key={s.value} className="flex items-center gap-2 text-sm">
                <input type="radio" name="support" value={s.value} checked={supportType === s.value} onChange={() => setSupportType(s.value)} className="h-4 w-4 focus-visible:ring-2 focus-visible:ring-ring" />
                {s.label}
              </label>
            ))}
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor="vv-name">Your name</Label>
            <Input id="vv-name" value={contactName} onChange={(e) => setContactName(e.target.value)} autoComplete="name" required data-testid="input-vv-name" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="vv-chan">Contact me by</Label>
              <select id="vv-chan" className={selectCls} value={preferredChannel} onChange={(e) => setChannel(e.target.value as any)}>
                <option value="whatsapp">WhatsApp</option>
                <option value="phone">Phone call</option>
                <option value="email">Email</option>
              </select>
            </div>
            {preferredChannel === "email" ? (
              <div className="space-y-1">
                <Label htmlFor="vv-email">Email</Label>
                <Input id="vv-email" type="email" value={contactEmail} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
              </div>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="vv-phone">Phone number</Label>
                <Input id="vv-phone" type="tel" inputMode="tel" placeholder="+254712345678" value={contactPhone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" required />
              </div>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="vv-msg">Anything we should know? (optional)</Label>
            <Textarea id="vv-msg" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000} rows={3} placeholder="E.g. travel month, first trip abroad. Please don't share passport or bank details." />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 focus-visible:ring-2 focus-visible:ring-ring" data-testid="checkbox-vv-consent" />
            <span>{REQUEST_CONSENT_TEXT}</span>
          </label>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <Button type="submit" className="w-full sm:w-auto min-h-11" disabled={submit.isPending} data-testid="vv-request-submit">
            {submit.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden />}
            Send request
          </Button>
        </form>
      </main>
    </div>
  );
}
