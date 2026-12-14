/**
 * 2026-12-06 — Nanjila ElevenLabs voice (server/lib/nanjila-voice.ts).
 * ElevenLabs and Postgres are faked; no real API calls or audio.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Fake Postgres ────────────────────────────────────────────────────────────
type Row = { hash: string; text: string; kind: string; pinned: boolean; audio: Buffer | null; hits: number };
const cache = new Map<string, Row>();
const usage: Array<{ kind: string; status: string; chars: number; error: string | null }> = [];
vi.mock("../../server/db", () => ({
  pool: {
    query: async (sql: string, p: any[] = []) => {
      if (/INSERT INTO nanjila_tts_cache/.test(sql)) {
        const ex = cache.get(p[0]);
        if (ex) { ex.pinned = ex.pinned || p[3]; return { rows: [{ ready: ex.audio != null }] }; }
        cache.set(p[0], { hash: p[0], text: p[1], kind: p[2], pinned: p[3], audio: null, hits: 0 });
        return { rows: [{ ready: false }] };
      }
      if (/UPDATE nanjila_tts_cache SET audio/.test(sql)) { const r = cache.get(p[0]); if (r) r.audio = p[1]; return { rows: [] }; }
      if (/UPDATE nanjila_tts_cache SET hits/.test(sql)) { const r = cache.get(p[0]); if (!r) return { rows: [] }; r.hits++; return { rows: [{ text: r.text, kind: r.kind, audio: r.audio }] }; }
      if (/INSERT INTO nanjila_tts_usage/.test(sql)) { usage.push({ kind: p[0], status: p[1], chars: p[2], error: p[4] }); return { rows: [] }; }
      if (/SUM\(chars\)/.test(sql)) { return { rows: [{ n: usage.filter((u) => u.status === "generated").reduce((a, u) => a + u.chars, 0) }] }; }
      return { rows: [] };
    },
  },
}));

// ── Fake ElevenLabs ──────────────────────────────────────────────────────────
const ttsCalls: Array<{ url: string; body: any }> = [];
let ttsStatus = 200;
let sub: { used: number; limit: number } | null = { used: 100, limit: 100000 };
let models = ["eleven_v4_turbo", "eleven_multilingual_v2"];
function fakeFetch(url: string, init?: any) {
  if (url.endsWith("/models")) return Promise.resolve(new Response(JSON.stringify(models.map((m) => ({ model_id: m, can_do_text_to_speech: true }))), { status: 200 }));
  if (/\/voices\//.test(url)) return Promise.resolve(new Response("{}", { status: 200 }));
  if (url.endsWith("/user/subscription")) return Promise.resolve(sub ? new Response(JSON.stringify({ character_count: sub.used, character_limit: sub.limit }), { status: 200 }) : new Response("down", { status: 503 }));
  if (/text-to-speech/.test(url)) {
    ttsCalls.push({ url, body: JSON.parse(init.body) });
    if (ttsStatus !== 200) return Promise.resolve(new Response(JSON.stringify({ detail: { message: "quota_exceeded" } }), { status: ttsStatus }));
    return Promise.resolve(new Response(Buffer.alloc(4000, 7), { status: 200 }));
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
}

async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const k of ["ELEVENLABS_API_KEY", "NANJIRA_VOICE_ID", "NANJIRA_TTS_MODEL", "NANJIRA_TTS_MONTHLY_CHAR_LIMIT", "NANJIRA_TTS_MONTHLY_BUDGET_USD", "NANJIRA_TTS_USD_PER_1K_CHARS", "ELEVENLABS_VOICE_ID"]) delete process.env[k];
  Object.assign(process.env, env);
  const m = await import("../../server/lib/nanjila-voice");
  m.__resetVoiceState();
  return m;
}
const flush = () => new Promise((r) => setTimeout(r, 20));
const VOICE = "AbCdEf1234567890";

beforeEach(() => {
  cache.clear(); usage.length = 0; ttsCalls.length = 0; ttsStatus = 200; sub = { used: 100, limit: 100000 }; models = ["eleven_v4_turbo", "eleven_multilingual_v2"];
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});

describe("Nanjila voice identity", () => {
  it("has NO default voice: without NANJIRA_VOICE_ID she is text-only and nothing is called", async () => {
    const v = await load({ ELEVENLABS_API_KEY: "k", ELEVENLABS_VOICE_ID: "SomeOtherVoice123" });
    expect(v.voiceDisabledReason()).toMatch(/NANJIRA_VOICE_ID/);
    expect(await v.registerSpeech("Hello there")).toBeNull();
    expect(ttsCalls).toHaveLength(0);
  }, 120_000);

  it("uses exactly the configured voice, model and settings — every time", async () => {
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE });
    const u1 = await v.registerSpeech("Welcome to WorkAbroad Hub", "welcome_first", { pinned: true });
    const u2 = await v.registerSpeech("Here are some jobs for you", "reply");
    await flush();
    expect(u1).toMatch(/^\/api\/nanjila\/voice\/[a-f0-9]{64}\.mp3$/);
    expect(u2).not.toEqual(u1);
    expect(ttsCalls).toHaveLength(2);
    for (const c of ttsCalls) {
      expect(c.url).toContain(`/text-to-speech/${VOICE}/stream`);
      expect(c.url).toContain("output_format=mp3_44100_128");
      expect(c.body.model_id).toBe("eleven_v4_turbo");
      expect(c.body.voice_settings).toEqual({ stability: 0.5, similarity_boost: 0.75, style: 0.3, use_speaker_boost: true, speed: 0.9 });
    }
  }, 120_000);

  it("never silently swaps the model: an unavailable model disables voice", async () => {
    models = ["eleven_multilingual_v2"];
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE, NANJIRA_TTS_MODEL: "eleven_v4_turbo" });
    expect(await v.registerSpeech("Hello")).toBeNull();
    expect(v.voiceDisabledReason()).toMatch(/not available/);
    expect(ttsCalls).toHaveLength(0);
  }, 120_000);
});

describe("caching + cost control", () => {
  it("generates a repeated phrase once and serves it from cache afterwards", async () => {
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE });
    const url = (await v.registerSpeech("Hello! I'm Nanjila 😊", "welcome_first", { pinned: true }))!;
    await flush();
    const hash = url.split("/").pop()!.replace(".mp3", "");
    for (let i = 0; i < 5; i++) {
      expect(await v.registerSpeech("Hello! I'm Nanjila 😊", "welcome_first", { pinned: true })).toBe(url);
      expect((await v.getSpeechAudio(hash))?.length).toBe(4000);
    }
    expect(ttsCalls).toHaveLength(1);                      // generated exactly once
    expect(usage.filter((u) => u.status === "cache_hit")).toHaveLength(5);
    expect(cache.get(hash)?.pinned).toBe(true);
  }, 120_000);

  it("speaks clean text (no emoji / markdown / links read aloud)", async () => {
    const v = await load({});
    expect(v.speechText("**Hello** 😊 🇰🇪 see https://x.y\n\n• CV revamp")).toBe("Hello see. CV revamp");
  }, 120_000);

  it("a different voice id produces a different cache key (old audio never reused)", async () => {
    const a = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE });
    const h1 = a.speechHash("Same words");
    const b = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: "ZzZzZz9876543210" });
    expect(b.speechHash("Same words")).not.toBe(h1);
  }, 120_000);

  it("ElevenLabs' own counter is the budget — the local cap doesn't block while the account has credit", async () => {
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE, NANJIRA_TTS_MONTHLY_CHAR_LIMIT: "30" });
    await v.registerSpeech("Twenty chars of text", "reply"); await flush();
    await v.registerSpeech("Another twenty chars", "reply"); await flush();
    expect(ttsCalls).toHaveLength(2);
  }, 120_000);

  it("stops when the ElevenLabs account is nearly used up", async () => {
    sub = { used: 99_700, limit: 100_000 };
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE });
    const url = await v.registerSpeech("Hello there", "reply"); await flush();
    expect(url).toBeNull(); // no dead audio link handed to the browser
    expect(ttsCalls).toHaveLength(0);
    expect(usage.some((u) => u.status === "limit")).toBe(true);
  }, 120_000);

  it("falls back to the local monthly limit when the account can't be read", async () => {
    sub = null;
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE, NANJIRA_TTS_MONTHLY_CHAR_LIMIT: "30" });
    await v.registerSpeech("Twenty chars of text", "reply"); await flush();         // 20 → allowed
    await v.registerSpeech("Another twenty chars", "reply"); await flush();         // 40 → over limit
    expect(ttsCalls).toHaveLength(1);
    expect(usage.some((u) => u.status === "limit")).toBe(true);
  }, 120_000);

  it("API failure → no audio, error logged, and no other voice is used", async () => {
    ttsStatus = 429;
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE });
    const url = (await v.registerSpeech("Hello", "reply"))!;
    await flush();
    expect(await v.getSpeechAudio(url.split("/").pop()!.replace(".mp3", ""))).toBeNull();
    expect(usage.some((u) => u.status === "error" && /429/.test(u.error ?? ""))).toBe(true);
    expect(ttsCalls.every((c) => c.url.includes(VOICE))).toBe(true);
  }, 120_000);

  it("speaks only a short summary of long replies (fixed phrases stay whole)", async () => {
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE });
    const long = "Seraphic is licensed by NEA. Their licence is valid to 2027. " + "More detail follows here. ".repeat(30);
    const s1 = v.spokenSummary(v.speechText(long), 120);
    expect(s1.length).toBeLessThanOrEqual(121);
    expect(s1.endsWith(".")).toBe(true);
    expect(s1.startsWith("Seraphic is licensed by NEA.")).toBe(true);
    await v.registerSpeech(long, "reply"); await flush();
    expect(ttsCalls[0].body.text.length).toBeLessThanOrEqual(321);
    await v.registerSpeech(long, "welcome_first", { pinned: true }); await flush();
    expect(ttsCalls[1].body.text.length).toBeGreaterThan(500);
  }, 120_000);

  it("rejects unknown/forged audio hashes (can't synthesise arbitrary text)", async () => {
    const v = await load({ ELEVENLABS_API_KEY: "k", NANJIRA_VOICE_ID: VOICE });
    expect(await v.getSpeechAudio("../../etc/passwd")).toBeNull();
    expect(await v.getSpeechAudio("a".repeat(64))).toBeNull();
    expect(ttsCalls).toHaveLength(0);
  }, 120_000);
});
