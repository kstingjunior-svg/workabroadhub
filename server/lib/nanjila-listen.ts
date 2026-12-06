/**
 * Nanjila's ears — speech-to-text via ElevenLabs Scribe. 2026-12-06.
 *
 * The browser records a short clip (one spoken turn) and posts it here; we
 * forward it to ElevenLabs with the server-side API key and return the text.
 * The key never reaches the browser.
 *
 * Cost control (shares the ElevenLabs account with her voice):
 *   • ≤ 30 s and ≤ 2 MB per clip (one conversational turn)
 *   • monthly audio cap: NANJILA_STT_MONTHLY_SECONDS (default 7200 = 2 h)
 *   • per-IP rate limit is applied by the route
 *   • every attempt is logged to nanjila_tts_usage (kind 'stt', ms = audio ms)
 *     so the admin page shows minutes used / errors alongside the voice.
 *
 * If STT is off or fails the client falls back to the browser's own speech
 * recognition (input only — Nanjila's VOICE never changes).
 */
import { pool } from "../db";

const API = "https://api.elevenlabs.io/v1";

export const STT_MAX_BYTES = 2 * 1024 * 1024;
export const STT_MAX_SECONDS = 30;

export function listenConfig() {
  const secs = Number(process.env.NANJILA_STT_MONTHLY_SECONDS);
  return {
    apiKeySet: Boolean((process.env.ELEVENLABS_API_KEY ?? "").trim()),
    enabled: (process.env.NANJILA_STT_ENABLED ?? "true") !== "false",
    modelId: (process.env.NANJILA_STT_MODEL ?? "scribe_v2").trim(),
    monthlySeconds: secs > 0 ? Math.floor(secs) : 7200,
    timeoutMs: 25_000,
  };
}

export function listenDisabledReason(): string | null {
  const c = listenConfig();
  if (!c.enabled) return "NANJILA_STT_ENABLED is false";
  if (!c.apiKeySet) return "ELEVENLABS_API_KEY is not set";
  if (keyRejectedUntil > Date.now()) return "ElevenLabs refused speech-to-text for this key (check the key has Speech to Text access)";
  return null;
}

let keyRejectedUntil = 0;
let monthCache: { at: number; ms: number } | null = null;

async function log(status: string, audioMs: number, error: string | null) {
  try {
    await pool.query(
      `INSERT INTO nanjila_tts_usage (kind, status, chars, ms, error) VALUES ('stt', $1, 0, $2, $3)`,
      [status, Math.round(audioMs), error ? error.slice(0, 500) : null],
    );
  } catch { /* monitoring must never break listening */ }
}

export async function sttMsThisMonth(): Promise<number> {
  if (monthCache && Date.now() - monthCache.at < 30_000) return monthCache.ms;
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(ms), 0)::bigint AS ms FROM nanjila_tts_usage
      WHERE kind = 'stt' AND status = 'transcribed'
        AND at >= date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi') AT TIME ZONE 'Africa/Nairobi'`,
  );
  monthCache = { at: Date.now(), ms: Number(rows[0]?.ms ?? 0) };
  return monthCache.ms;
}

/** Strip tags like "(laughs)" and tidy the transcript. */
export function cleanTranscript(raw: string): string {
  return String(raw ?? "")
    .replace(/\((?:[a-z\s]{2,30})\)/gi, " ")
    .replace(/\[(?:[a-z\s]{2,30})\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}

export type ListenResult =
  | { ok: true; text: string; language: string | null }
  | { ok: false; reason: "disabled" | "limit" | "too_large" | "too_long" | "empty" | "error"; message: string };

/**
 * Transcribe one spoken turn.
 * @param audio  the recorded clip (webm/ogg/mp4/wav)
 * @param mime   its content type
 * @param clientMs duration the browser measured (used for the monthly cap; capped at 30 s)
 */
export async function transcribe(audio: Buffer, mime: string, clientMs: number): Promise<ListenResult> {
  const off = listenDisabledReason();
  if (off) return { ok: false, reason: "disabled", message: off };
  if (!audio || audio.length < 800) return { ok: false, reason: "empty", message: "No speech recorded" };
  if (audio.length > STT_MAX_BYTES) return { ok: false, reason: "too_large", message: "Recording too large" };
  const estMs = Math.min(Math.max(Number(clientMs) || 0, 500), STT_MAX_SECONDS * 1000);
  if (Number(clientMs) > (STT_MAX_SECONDS + 2) * 1000) return { ok: false, reason: "too_long", message: `Please keep each message under ${STT_MAX_SECONDS} seconds` };

  const c = listenConfig();
  if ((await sttMsThisMonth()) + estMs > c.monthlySeconds * 1000) {
    await log("limit", 0, "monthly listening limit reached");
    return { ok: false, reason: "limit", message: "monthly listening limit reached" };
  }

  const ext = /mp4|m4a|aac/.test(mime) ? "m4a" : /ogg/.test(mime) ? "ogg" : /wav/.test(mime) ? "wav" : "webm";
  const form = new FormData();
  form.append("model_id", c.modelId);
  form.append("file", new Blob([audio], { type: mime || "audio/webm" }), `turn.${ext}`);
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
  form.append("diarize", "false");

  const t0 = Date.now();
  try {
    const r = await fetch(`${API}/speech-to-text`, {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY!.trim() },
      body: form,
      signal: AbortSignal.timeout(c.timeoutMs),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => "");
      const detail = (() => { try { const j = JSON.parse(body); return j?.detail?.message ?? j?.detail?.status ?? body; } catch { return body; } })();
      // 401/403 → key missing the permission; stop calling for 10 minutes.
      if (r.status === 401 || r.status === 403) keyRejectedUntil = Date.now() + 10 * 60_000;
      const msg = `ElevenLabs STT ${r.status}: ${String(detail).slice(0, 200)}`;
      await log("error", 0, msg);
      console.warn(`[nanjila-listen] ${msg}`);
      return { ok: false, reason: "error", message: "Couldn't transcribe" };
    }
    const j: any = await r.json();
    const words: any[] = Array.isArray(j?.words) ? j.words : [];
    const lastEnd = words.reduce((m, w) => (Number(w?.end) > m ? Number(w.end) : m), 0);
    const audioMs = Math.min(Math.max(estMs, lastEnd * 1000), STT_MAX_SECONDS * 1000);
    const text = cleanTranscript(j?.text ?? "");
    monthCache = null;
    await log("transcribed", audioMs, null);
    if (!text) return { ok: false, reason: "empty", message: "I didn't catch that" };
    void t0;
    return { ok: true, text, language: typeof j?.language_code === "string" ? j.language_code : null };
  } catch (e: any) {
    const msg = e?.name === "TimeoutError" ? "ElevenLabs STT timed out" : (e?.message ?? String(e));
    await log("error", 0, msg);
    return { ok: false, reason: "error", message: "Couldn't transcribe" };
  }
}

export async function listenAdminStatus() {
  const c = listenConfig();
  const { rows } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'transcribed')::int AS turns,
            COALESCE(SUM(ms) FILTER (WHERE status = 'transcribed'), 0)::bigint AS ms,
            COUNT(*) FILTER (WHERE status = 'error')::int AS errors,
            COUNT(*) FILTER (WHERE status = 'limit')::int AS limited
       FROM nanjila_tts_usage
      WHERE kind = 'stt' AND at >= date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi') AT TIME ZONE 'Africa/Nairobi'`,
  );
  const r = rows[0] ?? {};
  const usedSec = Math.round(Number(r.ms ?? 0) / 1000);
  return {
    enabled: listenDisabledReason() === null,
    disabledReason: listenDisabledReason(),
    modelId: c.modelId,
    turns: Number(r.turns ?? 0),
    secondsUsed: usedSec,
    secondsLimit: c.monthlySeconds,
    secondsRemaining: Math.max(0, c.monthlySeconds - usedSec),
    errors: Number(r.errors ?? 0),
    limitBlocks: Number(r.limited ?? 0),
  };
}

/** Test hook. */
export function __resetListenState(): void { keyRejectedUntil = 0; monthCache = null; }
