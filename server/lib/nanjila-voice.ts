/**
 * Nanjila's voice — the ONE place her ElevenLabs voice is configured and produced.
 *
 * 2026-12-06 (Tony's "ElevenLabs official voice" brief).
 *
 * Identity rules (enforced here, nowhere else):
 *   • Voice id comes ONLY from NANJIRA_VOICE_ID. There is NO default voice:
 *     if it isn't set, Nanjila is text-only. We never invent or substitute a voice.
 *   • Model comes ONLY from NANJIRA_TTS_MODEL (default "eleven_v4_turbo" as
 *     specified). It is validated against the account's model list; if it isn't
 *     available, voice is disabled with a clear admin error — never silently
 *     swapped for another model.
 *   • One fixed set of voice settings + output format for every utterance,
 *     every page, every visitor, every device.
 *   • The API key stays server-side. Browsers only ever receive audio.
 *
 * Cost control:
 *   • Every utterance is content-addressed (sha256 of voice+model+settings+text)
 *     and cached in Postgres. Fixed phrases (welcomes, intros) are pinned
 *     forever; dynamic replies are kept 48 h for replay.
 *   • Monthly character limit (NANJIRA_TTS_MONTHLY_CHAR_LIMIT, or derived from
 *     NANJIRA_TTS_MONTHLY_BUDGET_USD ÷ NANJIRA_TTS_USD_PER_1K_CHARS) and the
 *     ElevenLabs account quota are enforced before generating.
 */
import crypto from "node:crypto";
import { pool } from "../db";

const API = "https://api.elevenlabs.io/v1";

// ── Configuration (backend only) ─────────────────────────────────────────────
function num(name: string, fallback: number, min: number, max: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
}

export function voiceConfig() {
  return {
    apiKeySet: Boolean((process.env.ELEVENLABS_API_KEY ?? "").trim()),
    voiceId: (process.env.NANJIRA_VOICE_ID ?? "").trim(),
    modelId: (process.env.NANJIRA_TTS_MODEL ?? "eleven_v4_turbo").trim(),
    stability: num("NANJIRA_TTS_STABILITY", 0.5, 0, 1),
    similarityBoost: num("NANJIRA_TTS_SIMILARITY", 0.75, 0, 1),
    style: num("NANJIRA_TTS_STYLE", 0.3, 0, 1),
    useSpeakerBoost: (process.env.NANJIRA_TTS_SPEAKER_BOOST ?? "true") !== "false",
    speed: num("NANJIRA_TTS_SPEED", 0.9, 0.7, 1.2),
    outputFormat: (process.env.NANJIRA_TTS_OUTPUT_FORMAT ?? "mp3_44100_128").trim(),
    monthlyCharLimit: monthlyCharLimit(),
    usdPer1kChars: Number(process.env.NANJIRA_TTS_USD_PER_1K_CHARS) > 0 ? Number(process.env.NANJIRA_TTS_USD_PER_1K_CHARS) : null,
    monthlyBudgetUsd: Number(process.env.NANJIRA_TTS_MONTHLY_BUDGET_USD) > 0 ? Number(process.env.NANJIRA_TTS_MONTHLY_BUDGET_USD) : null,
    timeoutMs: num("NANJIRA_TTS_TIMEOUT_MS", 20_000, 3_000, 60_000),
    maxChars: num("NANJIRA_TTS_MAX_CHARS", 1500, 100, 5000),
    // 2026-12-07 (Tony): she SPEAKS only a short summary of each live reply
    // (the full answer stays on screen). Fixed phrases (pinned) are exempt.
    replyMaxChars: num("NANJIRA_TTS_REPLY_MAX_CHARS", 320, 80, 5000),
  };
}

function monthlyCharLimit(): number | null {
  const explicit = Number(process.env.NANJIRA_TTS_MONTHLY_CHAR_LIMIT);
  if (explicit > 0) return Math.floor(explicit);
  const budget = Number(process.env.NANJIRA_TTS_MONTHLY_BUDGET_USD);
  const price = Number(process.env.NANJIRA_TTS_USD_PER_1K_CHARS);
  if (budget > 0 && price > 0) return Math.floor((budget / price) * 1000);
  return null;
}

/** Why voice is off, or null when it's on. */
export function voiceDisabledReason(): string | null {
  const c = voiceConfig();
  if (!c.apiKeySet) return "ELEVENLABS_API_KEY is not set";
  if (!c.voiceId) return "NANJIRA_VOICE_ID is not set";
  if (!/^[A-Za-z0-9]{8,64}$/.test(c.voiceId)) return "NANJIRA_VOICE_ID looks invalid";
  if (!c.modelId) return "NANJIRA_TTS_MODEL is not set";
  if (validation && validation.ok === false) return validation.reason;
  return null;
}

// ── Text normalisation (what she SAYS; captions keep the original text) ──────
export function speechText(raw: string): string {
  return String(raw ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\[(?:red|green|amber)\]|\[\/(?:red|green|amber)\]/gi, "")
    .replace(/\*\*?([^*]+)\*\*?/g, "$1")
    .replace(/[*_~`#]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^[•\-–]\s*/gm, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, "")
    .replace(/[‍️︎]/g, "")
    .replace(/[•·●◦▪▫►▶]/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/(\.\s*){2,}/g, ". ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/([.,!?])(?:\s*[.,])+/g, "$1")
    .trim();
}

/**
 * Trim spoken text to whole sentences within `max` characters, so long
 * answers cost a fraction of the voice credits and still sound complete.
 */
export function spokenSummary(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  let end = -1;
  const re = /[.!?](?=\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cut)) !== null) end = m.index + 1;
  if (end >= Math.min(60, max / 3)) return cut.slice(0, end).trim();
  const sp = cut.lastIndexOf(" ", max);
  return `${cut.slice(0, sp > 0 ? sp : max).replace(/[,;:\s]+$/, "")}.`;
}

export function speechHash(text: string): string {
  const c = voiceConfig();
  const fp = JSON.stringify([c.voiceId, c.modelId, c.stability, c.similarityBoost, c.style, c.useSpeakerBoost, c.speed, c.outputFormat, text]);
  return crypto.createHash("sha256").update(fp).digest("hex");
}

// ── Model / voice validation (once per process, re-checked hourly) ───────────
let validation: { at: number; ok: boolean; reason: string | null } | null = null;
async function validateConfig(): Promise<void> {
  const c = voiceConfig();
  if (!c.apiKeySet || !c.voiceId) return;
  if (validation && Date.now() - validation.at < 3600_000) return;
  try {
    const headers = { "xi-api-key": process.env.ELEVENLABS_API_KEY!.trim() };
    const [mRes, vRes] = await Promise.all([
      fetch(`${API}/models`, { headers, signal: AbortSignal.timeout(10_000) }),
      fetch(`${API}/voices/${encodeURIComponent(c.voiceId)}`, { headers, signal: AbortSignal.timeout(10_000) }),
    ]);
    if (mRes.status === 401 || vRes.status === 401) { validation = { at: Date.now(), ok: false, reason: "ElevenLabs rejected the API key (401)" }; return; }
    if (vRes.status === 404 || vRes.status === 400) { validation = { at: Date.now(), ok: false, reason: `Voice ${c.voiceId} was not found on this ElevenLabs account` }; return; }
    if (mRes.ok) {
      const models = (await mRes.json()) as Array<{ model_id: string; can_do_text_to_speech?: boolean }>;
      const m = models.find((x) => x.model_id === c.modelId);
      if (!m) { validation = { at: Date.now(), ok: false, reason: `Model "${c.modelId}" is not available on this ElevenLabs account. Available: ${models.filter((x) => x.can_do_text_to_speech !== false).map((x) => x.model_id).join(", ")}` }; return; }
    }
    validation = { at: Date.now(), ok: true, reason: null };
  } catch {
    // Network problem — don't disable on a transient failure.
    validation = null;
  }
}

// ── Usage ledger + monthly limit ─────────────────────────────────────────────
async function logUsage(kind: string, status: string, chars: number, ms: number | null, error: string | null) {
  try {
    await pool.query(`INSERT INTO nanjila_tts_usage (kind, status, chars, ms, error) VALUES ($1, $2, $3, $4, $5)`, [kind.slice(0, 40), status, chars, ms, error ? error.slice(0, 500) : null]);
  } catch { /* monitoring must never break speech */ }
}

let monthCache: { at: number; chars: number } | null = null;
export async function charsUsedThisMonth(): Promise<number> {
  if (monthCache && Date.now() - monthCache.at < 30_000) return monthCache.chars;
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(chars), 0)::int AS n FROM nanjila_tts_usage
      WHERE status = 'generated' AND at >= date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi') AT TIME ZONE 'Africa/Nairobi'`,
  );
  monthCache = { at: Date.now(), chars: Number(rows[0]?.n ?? 0) };
  return monthCache.chars;
}

let accountQuota: { at: number; used: number; limit: number; resetsAt: string | null } | null = null;
export async function elevenLabsSubscription(force = false) {
  if (!voiceConfig().apiKeySet) return null;
  if (!force && accountQuota && Date.now() - accountQuota.at < 300_000) return accountQuota;
  try {
    const r = await fetch(`${API}/user/subscription`, { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY!.trim() }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return accountQuota;
    const j: any = await r.json();
    accountQuota = {
      at: Date.now(),
      used: Number(j.character_count ?? 0),
      limit: Number(j.character_limit ?? 0),
      resetsAt: j.next_character_count_reset_unix ? new Date(Number(j.next_character_count_reset_unix) * 1000).toISOString() : null,
    };
    return accountQuota;
  } catch { return accountQuota; }
}

// 2026-12-07 (Tony: "she only talks on her introduction, then goes mute"):
// our own ledger counts characters per CALENDAR month and counted far more
// than ElevenLabs bills (ledger ~35k vs ElevenLabs 7.6k of 38.6k used), so
// the local cap blocked every new reply while the account had ~31k left.
// ElevenLabs' own counter is the real budget (auto top-up is off, so it can
// never overspend) — use it whenever we can read it, keeping a small reserve.
// The local ledger cap is only the fallback when the account can't be read.
const QUOTA_RESERVE_CHARS = 500;
async function withinLimits(chars: number): Promise<string | null> {
  const q = await elevenLabsSubscription();
  if (q && q.limit > 0) {
    if (q.used + chars > q.limit - QUOTA_RESERVE_CHARS) return "ElevenLabs account quota exhausted";
    return null;
  }
  const c = voiceConfig();
  if (c.monthlyCharLimit != null && (await charsUsedThisMonth()) + chars > c.monthlyCharLimit) {
    return "monthly character limit reached";
  }
  return null;
}

// ── Synthesis ────────────────────────────────────────────────────────────────
class VoiceError extends Error { constructor(msg: string, public status: number) { super(msg); } }

async function synthesize(text: string): Promise<Buffer> {
  const c = voiceConfig();
  const r = await fetch(
    `${API}/text-to-speech/${encodeURIComponent(c.voiceId)}/stream?output_format=${encodeURIComponent(c.outputFormat)}`,
    {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY!.trim(), "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({
        text,
        model_id: c.modelId,
        voice_settings: {
          stability: c.stability,
          similarity_boost: c.similarityBoost,
          style: c.style,
          use_speaker_boost: c.useSpeakerBoost,
          speed: c.speed,
        },
      }),
      signal: AbortSignal.timeout(c.timeoutMs),
    },
  );
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    const detail = (() => { try { const j = JSON.parse(body); return j?.detail?.message ?? j?.detail?.status ?? body; } catch { return body; } })();
    if (r.status === 401) validation = { at: Date.now(), ok: false, reason: "ElevenLabs rejected the API key (401)" };
    throw new VoiceError(`ElevenLabs ${r.status}: ${String(detail).slice(0, 200)}`, r.status);
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 500) throw new VoiceError("ElevenLabs returned an empty audio file", 502);
  return buf;
}

// In-flight generations on this instance (dedupe concurrent requests for the same hash).
const inflight = new Map<string, Promise<Buffer | null>>();

async function generateAndStore(hash: string, text: string, kind: string): Promise<Buffer | null> {
  if (inflight.has(hash)) return inflight.get(hash)!;
  const p = (async () => {
    const off = voiceDisabledReason();
    if (off) { await logUsage(kind, "disabled", 0, null, off); return null; }
    const limit = await withinLimits(text.length);
    if (limit) { await logUsage(kind, "limit", 0, null, limit); return null; }
    const t0 = Date.now();
    try {
      const audio = await synthesize(text);
      await pool.query(
        `UPDATE nanjila_tts_cache SET audio = $2, bytes = $3, generated_at = now(), last_used_at = now() WHERE hash = $1`,
        [hash, audio, audio.length],
      );
      monthCache = null;
      await logUsage(kind, "generated", text.length, Date.now() - t0, null);
      if (accountQuota) accountQuota.used += text.length; // keep the cached quota honest between refreshes
      return audio;
    } catch (e: any) {
      await logUsage(kind, "error", 0, Date.now() - t0, e?.message ?? String(e));
      console.warn(`[nanjila-voice] synthesis failed: ${e?.message}`);
      return null;
    }
  })().finally(() => inflight.delete(hash));
  inflight.set(hash, p);
  return p;
}

/**
 * Register text Nanjila is about to say. Returns the audio URL (or null when
 * voice is unavailable → the client shows text only). Generation starts in the
 * background immediately so the audio is usually ready when the browser asks.
 */
export async function registerSpeech(rawText: string, kind = "reply", opts: { pinned?: boolean } = {}): Promise<string | null> {
  await validateConfig().catch(() => {});
  if (voiceDisabledReason()) return null;
  const c = voiceConfig();
  const full = speechText(rawText).slice(0, c.maxChars);
  const text = opts.pinned ? full : spokenSummary(full, Math.min(c.maxChars, c.replyMaxChars));
  if (text.length < 2) return null;
  const hash = speechHash(text);
  try {
    const { rows } = await pool.query(
      `INSERT INTO nanjila_tts_cache (hash, text, kind, pinned, voice_id, model_id, chars)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (hash) DO UPDATE SET last_used_at = now(), pinned = nanjila_tts_cache.pinned OR EXCLUDED.pinned
       RETURNING (audio IS NOT NULL) AS ready`,
      [hash, text, kind.slice(0, 40), Boolean(opts.pinned), c.voiceId, c.modelId, text.length],
    );
    if (!rows[0]?.ready) {
      // 2026-12-14 audit: when the ElevenLabs credits are used up, don't hand
      // the browser an audio link that can only fail (visitors' phones were
      // getting 503s for every reply). The caption still shows; no voice.
      const blocked = await withinLimits(text.length);
      if (blocked) { void logUsage(kind, "limit", 0, null, blocked); return null; }
      void generateAndStore(hash, text, kind);
    }
  } catch (e: any) {
    console.warn(`[nanjila-voice] register failed: ${e?.message}`);
    return null;
  }
  return `/api/nanjila/voice/${hash}.mp3`;
}

/** Audio for a registered hash (cache or fresh generation). null = unavailable. */
export async function getSpeechAudio(hash: string): Promise<Buffer | null> {
  if (!/^[a-f0-9]{64}$/.test(hash)) return null;
  const { rows } = await pool.query(
    `UPDATE nanjila_tts_cache SET hits = hits + 1, last_used_at = now() WHERE hash = $1
     RETURNING text, kind, audio`,
    [hash],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.audio) { void logUsage(row.kind, "cache_hit", 0, null, null); return row.audio as Buffer; }
  return generateAndStore(hash, row.text, row.kind);
}

/** Back-compat for the WhatsApp voice-note path: same voice, same settings. */
export async function synthesizeToBuffer(rawText: string, kind = "whatsapp"): Promise<Buffer> {
  const url = await registerSpeech(rawText, kind);
  if (!url) throw new Error(voiceDisabledReason() ?? "Voice unavailable");
  const hash = url.split("/").pop()!.replace(/\.mp3$/, "");
  const audio = await getSpeechAudio(hash);
  if (!audio) throw new Error("Voice generation failed");
  return audio;
}

// ── Maintenance ──────────────────────────────────────────────────────────────
let pruneStarted = false;
export function startVoiceMaintenance(): void {
  if (pruneStarted) return;
  pruneStarted = true;
  const t = setInterval(() => {
    pool.query(`DELETE FROM nanjila_tts_cache WHERE pinned = false AND last_used_at < now() - interval '48 hours'`).catch(() => {});
    pool.query(`DELETE FROM nanjila_tts_usage WHERE at < now() - interval '400 days'`).catch(() => {});
  }, 3600_000);
  (t as any).unref?.();
}

// ── Admin status ─────────────────────────────────────────────────────────────
export async function voiceAdminStatus() {
  await validateConfig().catch(() => {});
  const c = voiceConfig();
  const [month, recentErrors, cache, sub, byKind] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'generated')::int AS generations,
              COALESCE(SUM(chars) FILTER (WHERE status = 'generated'), 0)::int AS chars,
              COUNT(*) FILTER (WHERE status = 'cache_hit')::int AS cache_hits,
              COUNT(*) FILTER (WHERE status = 'error')::int AS errors,
              COUNT(*) FILTER (WHERE status = 'limit')::int AS limited,
              COUNT(*) FILTER (WHERE status = 'disabled')::int AS disabled
         FROM nanjila_tts_usage
        WHERE kind <> 'stt' AND at >= date_trunc('month', now() AT TIME ZONE 'Africa/Nairobi') AT TIME ZONE 'Africa/Nairobi'`,
    ),
    pool.query(`SELECT at, kind, error FROM nanjila_tts_usage WHERE status = 'error' ORDER BY at DESC LIMIT 10`),
    pool.query(`SELECT COUNT(*)::int AS entries, COUNT(*) FILTER (WHERE pinned)::int AS pinned, COUNT(*) FILTER (WHERE audio IS NOT NULL)::int AS ready, COALESCE(SUM(bytes),0)::bigint AS bytes FROM nanjila_tts_cache`),
    elevenLabsSubscription(true),
    pool.query(`SELECT kind, COUNT(*) FILTER (WHERE status='generated')::int AS generated, COUNT(*) FILTER (WHERE status='cache_hit')::int AS cache_hits FROM nanjila_tts_usage WHERE kind <> 'stt' AND at > now() - interval '30 days' GROUP BY kind ORDER BY 2 DESC`),
  ]);
  const listening = await import("./nanjila-listen").then((m) => m.listenAdminStatus()).catch(() => null);
  const m = month.rows[0] ?? {};
  const used = Number(m.chars ?? 0);
  const estCost = c.usdPer1kChars != null ? Math.round((used / 1000) * c.usdPer1kChars * 100) / 100 : null;
  return {
    enabled: voiceDisabledReason() === null,
    disabledReason: voiceDisabledReason(),
    config: {
      voiceId: c.voiceId || null, modelId: c.modelId, stability: c.stability, similarityBoost: c.similarityBoost,
      style: c.style, useSpeakerBoost: c.useSpeakerBoost, speed: c.speed, outputFormat: c.outputFormat, apiKeySet: c.apiKeySet,
    },
    validated: validation ? { ok: validation.ok, reason: validation.reason, at: new Date(validation.at).toISOString() } : null,
    month: {
      characters: used, generations: Number(m.generations ?? 0), cacheHits: Number(m.cache_hits ?? 0),
      errors: Number(m.errors ?? 0), limitBlocks: Number(m.limited ?? 0),
      charLimit: c.monthlyCharLimit, remaining: c.monthlyCharLimit != null ? Math.max(0, c.monthlyCharLimit - used) : null,
      usdPer1kChars: c.usdPer1kChars, estimatedCostUsd: estCost, budgetUsd: c.monthlyBudgetUsd,
    },
    account: sub ? { used: sub.used, limit: sub.limit, remaining: sub.limit > 0 ? Math.max(0, sub.limit - sub.used) : null, resetsAt: sub.resetsAt } : null,
    cache: { entries: Number(cache.rows[0]?.entries ?? 0), pinned: Number(cache.rows[0]?.pinned ?? 0), ready: Number(cache.rows[0]?.ready ?? 0), bytes: Number(cache.rows[0]?.bytes ?? 0) },
    byKind30d: byKind.rows,
    recentErrors: recentErrors.rows,
    listening,
  };
}

/** Test hook. */
export function __resetVoiceState(): void { validation = null; monthCache = null; accountQuota = null; inflight.clear(); }
