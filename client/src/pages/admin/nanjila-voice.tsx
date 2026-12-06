/**
 * Admin — Nanjila voice (ElevenLabs) monitor. 2026-12-06.
 * Data: GET /api/admin/nanjila-voice, POST /api/admin/nanjila-voice/prewarm (admin only).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import AdminLayout from "@/components/admin-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchCsrfToken } from "@/lib/queryClient";
import { playVoice, stopVoice } from "@/lib/nanjila-voice-player";

const n = (v: number | null | undefined) => (v == null ? "—" : Number(v).toLocaleString("en-KE"));

function Stat({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4" data-testid={testId}>
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold mt-1 tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground mt-1">{hint}</p>}
    </div>
  );
}

export default function AdminNanjilaVoice() {
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery<any>({ queryKey: ["/api/admin/nanjila-voice"], refetchInterval: 30_000 });
  const [warming, setWarming] = useState(false);
  const [warmResult, setWarmResult] = useState<any[] | null>(null);
  const [warmError, setWarmError] = useState<string | null>(null);

  async function prewarm() {
    setWarming(true); setWarmError(null);
    try {
      const csrf = await fetchCsrfToken();
      const r = await fetch("/api/admin/nanjila-voice/prewarm", { method: "POST", credentials: "include", headers: csrf ? { "X-CSRF-Token": csrf } : {} });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.message ?? "Failed");
      setWarmResult(j.results);
      qc.invalidateQueries({ queryKey: ["/api/admin/nanjila-voice"] });
    } catch (e: any) { setWarmError(e?.message ?? "Failed"); }
    finally { setWarming(false); }
  }

  const m = data?.month;
  const c = data?.config;
  return (
    <AdminLayout title="Nanjila voice">
      <div className="space-y-5" data-testid="admin-nanjila-voice">
        {isLoading && <Skeleton className="h-40 w-full" />}
        {isError && <p className="text-sm text-red-600">Could not load voice status. Are you signed in as admin?</p>}
        {data && (
          <>
            <div className={`rounded-xl border p-4 ${data.enabled ? "border-emerald-300 bg-emerald-50" : "border-orange-300 bg-orange-50"}`} data-testid="voice-availability">
              <p className="font-semibold">{data.enabled ? "✅ Voice service available" : "⚠️ Voice is OFF — Nanjila is text-only"}</p>
              {!data.enabled && <p className="text-sm mt-1">{data.disabledReason}</p>}
              {data.validated && !data.validated.ok && <p className="text-sm mt-1 text-orange-800">{data.validated.reason}</p>}
              <p className="text-xs text-muted-foreground mt-2">
                Voice ID: <code>{c?.voiceId ?? "not set"}</code> · Model: <code>{c?.modelId}</code> · Stability {c?.stability} · Similarity {c?.similarityBoost} · Style {c?.style} · Speed {c?.speed} · {c?.outputFormat} · API key {c?.apiKeySet ? "set" : "missing"}
              </p>
            </div>

            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              <Stat label="Characters this month" value={n(m?.characters)} hint="Sent to ElevenLabs (cache hits are free)" testId="voice-chars" />
              <Stat label="Audio generations" value={n(m?.generations)} hint={`${n(m?.cacheHits)} plays served from cache`} testId="voice-generations" />
              <Stat label="Estimated spend this month" value={m?.estimatedCostUsd != null ? `US$ ${m.estimatedCostUsd.toFixed(2)}` : "—"} hint={m?.usdPer1kChars != null ? `at US$ ${m.usdPer1kChars} / 1,000 chars` : "Set NANJIRA_TTS_USD_PER_1K_CHARS to estimate"} testId="voice-cost" />
              <Stat label="Remaining monthly allowance" value={m?.remaining != null ? `${n(m.remaining)} chars` : "No limit set"} hint={m?.charLimit != null ? `Limit ${n(m.charLimit)} chars${m?.budgetUsd ? ` (budget US$ ${m.budgetUsd})` : ""}` : "Set NANJIRA_TTS_MONTHLY_CHAR_LIMIT or a budget"} testId="voice-remaining" />
              <Stat label="ElevenLabs account quota" value={data.account ? `${n(data.account.remaining)} left` : "—"} hint={data.account ? `${n(data.account.used)} of ${n(data.account.limit)} used${data.account.resetsAt ? ` · resets ${new Date(data.account.resetsAt).toLocaleDateString("en-KE")}` : ""}` : "Available once the API key is set"} />
              <Stat label="API errors this month" value={n(m?.errors)} hint={`${n(m?.limitBlocks)} blocked by the monthly limit`} testId="voice-errors" />
              <Stat label="Cached clips" value={n(data.cache?.ready)} hint={`${n(data.cache?.pinned)} permanent phrases · ${(Number(data.cache?.bytes ?? 0) / 1048576).toFixed(1)} MB`} />
            </div>

            {data.listening && (
              <div className="space-y-2">
                <h3 className="font-semibold">Listening (speech-to-text)</h3>
                <p className="text-xs text-muted-foreground">
                  {data.listening.enabled
                    ? `On · ElevenLabs ${data.listening.modelId}`
                    : `Off — ${data.listening.disabledReason}. The chat uses the browser's own recogniser instead (Chrome/Edge/Android only).`}
                </p>
                <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
                  <Stat label="Spoken turns this month" value={n(data.listening.turns)} testId="listen-turns" />
                  <Stat label="Audio minutes used" value={(Number(data.listening.secondsUsed ?? 0) / 60).toFixed(1)} hint={`Limit ${(Number(data.listening.secondsLimit ?? 0) / 60).toFixed(0)} min (NANJILA_STT_MONTHLY_SECONDS)`} testId="listen-minutes" />
                  <Stat label="Minutes remaining" value={(Number(data.listening.secondsRemaining ?? 0) / 60).toFixed(1)} />
                  <Stat label="Listening errors" value={n(data.listening.errors)} hint={`${n(data.listening.limitBlocks)} blocked by the monthly limit`} />
                </div>
              </div>
            )}

            <div className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-semibold">Fixed phrases</h3>
                <button onClick={prewarm} disabled={warming || !data.enabled} className="px-3 py-1.5 rounded-md text-xs border bg-foreground text-background disabled:opacity-50" data-testid="voice-prewarm">
                  {warming ? "Generating…" : "Generate / check all fixed phrases"}
                </button>
                <button onClick={() => stopVoice()} className="px-3 py-1.5 rounded-md text-xs border">Stop audio</button>
              </div>
              <p className="text-xs text-muted-foreground">First-time welcome, returning welcome and the four intros (jobs, CV, visa, offer letter) are generated once and served from cache forever — unless the voice, model or settings change.</p>
              {warmError && <p className="text-sm text-red-600">{warmError}</p>}
              {warmResult && (
                <ul className="text-sm space-y-1">
                  {warmResult.map((r) => (
                    <li key={r.key} className="flex items-center gap-2">
                      <span>{r.ok ? "✅" : "❌"}</span><code className="text-xs">{r.key}</code>
                      {r.ok && r.audioUrl && <button onClick={() => playVoice(r.audioUrl, true)} className="text-xs underline">play</button>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {data.recentErrors?.length > 0 && (
              <div className="rounded-xl border bg-card p-4">
                <h3 className="font-semibold mb-2">Recent ElevenLabs errors</h3>
                <ul className="text-xs space-y-1">
                  {data.recentErrors.map((e: any, i: number) => (
                    <li key={i}><span className="text-muted-foreground">{new Date(e.at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</span> · {e.kind} · {e.error}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
