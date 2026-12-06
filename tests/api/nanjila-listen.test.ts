/**
 * 2026-12-06 — Nanjila listening (server/lib/nanjila-listen.ts).
 * ElevenLabs and Postgres are faked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const usage: Array<{ status: string; ms: number; error: string | null }> = [];
vi.mock("../../server/db", () => ({
  pool: {
    query: async (sql: string, p: any[] = []) => {
      if (/INSERT INTO nanjila_tts_usage/.test(sql)) { usage.push({ status: p[0], ms: p[1], error: p[2] }); return { rows: [] }; }
      if (/SUM\(ms\)/.test(sql) && /turns/.test(sql)) {
        const t = usage.filter((u) => u.status === "transcribed");
        return { rows: [{ turns: t.length, ms: t.reduce((a, u) => a + u.ms, 0), errors: usage.filter((u) => u.status === "error").length, limited: usage.filter((u) => u.status === "limit").length }] };
      }
      if (/SUM\(ms\)/.test(sql)) return { rows: [{ ms: usage.filter((u) => u.status === "transcribed").reduce((a, u) => a + u.ms, 0) }] };
      return { rows: [] };
    },
  },
}));

const calls: Array<{ url: string; form: FormData; key: string }> = [];
let sttStatus = 200;
let sttBody: any = { text: "Is Twin Palm agency licensed? (laughs)", language_code: "en", words: [{ text: "Is", end: 2.4 }] };
function fakeFetch(url: string, init?: any) {
  calls.push({ url, form: init?.body, key: init?.headers?.["xi-api-key"] });
  if (sttStatus !== 200) return Promise.resolve(new Response(JSON.stringify({ detail: { message: "missing_permissions" } }), { status: sttStatus }));
  return Promise.resolve(new Response(JSON.stringify(sttBody), { status: 200 }));
}

async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const k of ["ELEVENLABS_API_KEY", "NANJILA_STT_MODEL", "NANJILA_STT_MONTHLY_SECONDS", "NANJILA_STT_ENABLED"]) delete process.env[k];
  Object.assign(process.env, env);
  const m = await import("../../server/lib/nanjila-listen");
  m.__resetListenState();
  return m;
}
const clip = (n = 4000) => Buffer.alloc(n, 1);

beforeEach(() => {
  usage.length = 0; calls.length = 0; sttStatus = 200;
  sttBody = { text: "Is Twin Palm agency licensed? (laughs)", language_code: "en", words: [{ text: "Is", end: 2.4 }] };
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
});

describe("Nanjila listening", () => {
  it("is off without an API key and never calls ElevenLabs", async () => {
    const l = await load({});
    const r = await l.transcribe(clip(), "audio/webm", 2000);
    expect(r).toMatchObject({ ok: false, reason: "disabled" });
    expect(calls).toHaveLength(0);
  }, 120_000);

  it("transcribes with the server key, strips audio tags, logs the audio time", async () => {
    const l = await load({ ELEVENLABS_API_KEY: "k" });
    const r = await l.transcribe(clip(), "audio/webm", 1500);
    expect(r).toEqual({ ok: true, text: "Is Twin Palm agency licensed?", language: "en" });
    expect(calls[0].url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(calls[0].key).toBe("k");
    expect(calls[0].form.get("model_id")).toBe("scribe_v2");
    expect(usage).toEqual([{ status: "transcribed", ms: 2400, error: null }]); // max(client 1.5 s, last word 2.4 s)
  }, 120_000);

  it("rejects oversize / overlong / empty clips without calling the API", async () => {
    const l = await load({ ELEVENLABS_API_KEY: "k" });
    expect(await l.transcribe(clip(l.STT_MAX_BYTES + 1), "audio/webm", 2000)).toMatchObject({ reason: "too_large" });
    expect(await l.transcribe(clip(), "audio/webm", 45_000)).toMatchObject({ reason: "too_long" });
    expect(await l.transcribe(clip(100), "audio/webm", 2000)).toMatchObject({ reason: "empty" });
    expect(calls).toHaveLength(0);
  }, 120_000);

  it("enforces the monthly listening cap", async () => {
    const l = await load({ ELEVENLABS_API_KEY: "k", NANJILA_STT_MONTHLY_SECONDS: "3" });
    expect((await l.transcribe(clip(), "audio/webm", 2000)).ok).toBe(true);   // 2.4 s used
    expect(await l.transcribe(clip(), "audio/webm", 2000)).toMatchObject({ ok: false, reason: "limit" });
    expect(calls).toHaveLength(1);
  }, 120_000);

  it("a key without Speech-to-Text permission backs off (no hammering) and reports why", async () => {
    sttStatus = 403;
    const l = await load({ ELEVENLABS_API_KEY: "k" });
    expect(await l.transcribe(clip(), "audio/webm", 2000)).toMatchObject({ ok: false, reason: "error" });
    expect(l.listenDisabledReason()).toMatch(/Speech to Text access/);
    expect(await l.transcribe(clip(), "audio/webm", 2000)).toMatchObject({ reason: "disabled" });
    expect(calls).toHaveLength(1);
    expect(usage.some((u) => u.status === "error" && /403/.test(u.error ?? ""))).toBe(true);
  }, 120_000);

  it("admin status reports minutes used and remaining", async () => {
    const l = await load({ ELEVENLABS_API_KEY: "k", NANJILA_STT_MONTHLY_SECONDS: "600" });
    await l.transcribe(clip(), "audio/webm", 2000);
    const s = await l.listenAdminStatus();
    expect(s).toMatchObject({ enabled: true, turns: 1, secondsLimit: 600, errors: 0 });
    expect(s.secondsRemaining).toBe(598);
  }, 120_000);
});
