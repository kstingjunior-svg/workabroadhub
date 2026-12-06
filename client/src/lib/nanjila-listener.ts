/**
 * Nanjila's ears (browser side). 2026-12-06.
 *
 *   recordTurn()      — record ONE spoken turn from the mic. Ends on a natural
 *                       pause after speech (VAD), on stop(), or at 30 s.
 *   transcribeTurn()  — send the clip to /api/nanjila/listen (ElevenLabs
 *                       Scribe on the server; the key never reaches the browser).
 *   recognizeOnce()   — fallback: the browser's own SpeechRecognition for one
 *                       utterance (used only when server listening is off).
 *   watchForSpeech()  — barge-in: fires when the user starts talking while
 *                       Nanjila is speaking (echo-cancelled mic).
 *
 * Listening never changes how Nanjila SOUNDS — her voice always comes from
 * the ElevenLabs audio player (nanjila-voice-player.ts).
 */
import { fetchCsrfToken } from "@/lib/queryClient";

export const MAX_TURN_MS = 30_000;

const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
};

export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && (navigator as any).maxTouchPoints > 1);
}

export function canRecord(): boolean {
  return typeof window !== "undefined" && typeof (window as any).MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

export function browserRecognizer(): any {
  if (typeof window === "undefined") return null;
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
}

function pickMime(): string {
  const MR: any = (window as any).MediaRecorder;
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/aac"]) {
    try { if (MR.isTypeSupported?.(m)) return m; } catch { /* ignore */ }
  }
  return "";
}

/** Server listening available? Cached for the page session. */
let serverListen: boolean | null = null;
export async function serverListeningAvailable(force = false): Promise<boolean> {
  if (serverListen !== null && !force) return serverListen;
  try {
    const r = await fetch("/api/nanjila/listen/status", { credentials: "include" });
    const j = await r.json();
    serverListen = Boolean(j?.enabled);
  } catch { serverListen = false; }
  return serverListen;
}
export function markServerListeningUnavailable() { serverListen = false; }

export function micErrorMessage(err: any): string {
  const code = String(err?.name || err?.message || "");
  if (code.includes("NotAllowed") || code.includes("Permission")) return "Microphone blocked. Tap the padlock in your address bar → Site settings → allow microphone, then try again.";
  if (code.includes("NotFound") || code.includes("Devices")) return "No microphone found on this device.";
  return "Can't access the microphone. Make sure no other app is using it.";
}

// ── Level meter helper ───────────────────────────────────────────────────────
function meter(stream: MediaStream) {
  const Ctx: any = (window as any).AudioContext || (window as any).webkitAudioContext;
  const ctx: AudioContext = new Ctx();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  return {
    /** 0..100 RMS-ish level */
    level(): number {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      return Math.min(100, Math.sqrt(sum / buf.length) * 300);
    },
    close() { try { ctx.close(); } catch { /* ignore */ } },
  };
}

export interface TurnHandle {
  /** Resolves with the recording, or null when nothing was said / cancelled. */
  result: Promise<{ blob: Blob; mime: string; durationMs: number } | null>;
  /** Finish now and keep what was recorded. */
  stop(): void;
  /** Abort and discard. */
  cancel(): void;
}

/**
 * Record one turn.
 * @param opts.autoEnd   end automatically after `silenceMs` of quiet following speech
 * @param opts.noSpeechMs give up (null) when nothing is said for this long
 */
export async function recordTurn(opts: {
  autoEnd: boolean;
  silenceMs?: number;
  noSpeechMs?: number;
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
}): Promise<TurnHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
  const mime = pickMime();
  const MR: any = (window as any).MediaRecorder;
  const rec: MediaRecorder = mime ? new MR(stream, { mimeType: mime, audioBitsPerSecond: 32000 }) : new MR(stream);
  const m = meter(stream);
  const chunks: BlobPart[] = [];
  const t0 = performance.now();
  let spoke = false;
  let lastLoud = t0;
  let cancelled = false;
  let raf = 0;
  const silenceMs = opts.silenceMs ?? 1300;
  const noSpeechMs = opts.noSpeechMs ?? 8000;
  // Adaptive threshold: a little above the room's noise floor.
  let floor = 4;

  let resolve!: (v: { blob: Blob; mime: string; durationMs: number } | null) => void;
  const result = new Promise<{ blob: Blob; mime: string; durationMs: number } | null>((r) => { resolve = r; });

  function cleanup() {
    cancelAnimationFrame(raf);
    m.close();
    stream.getTracks().forEach((t) => t.stop());
    opts.onLevel?.(0);
  }
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  rec.onstop = () => {
    cleanup();
    const durationMs = Math.round(performance.now() - t0);
    if (cancelled || !spoke || chunks.length === 0) return resolve(null);
    resolve({ blob: new Blob(chunks, { type: rec.mimeType || mime || "audio/webm" }), mime: (rec.mimeType || mime || "audio/webm").split(";")[0], durationMs });
  };
  function finish() { if (rec.state !== "inactive") { try { rec.stop(); } catch { cleanup(); resolve(null); } } }

  function tick() {
    const lv = m.level();
    const now = performance.now();
    opts.onLevel?.(lv);
    if (!spoke && now - t0 < 600) floor = Math.max(floor, Math.min(lv * 1.4, 18));
    const loud = lv > Math.max(8, floor + 5);
    if (loud) {
      if (!spoke) { spoke = true; opts.onSpeechStart?.(); }
      lastLoud = now;
    }
    if (now - t0 > MAX_TURN_MS) return finish();
    if (opts.autoEnd && spoke && now - lastLoud > silenceMs) return finish();
    if (!spoke && now - t0 > noSpeechMs) return finish();
    raf = requestAnimationFrame(tick);
  }

  rec.start(250);
  raf = requestAnimationFrame(tick);
  return {
    result,
    stop() { spoke = spoke || chunks.length > 0 || performance.now() - t0 > 800; finish(); },
    cancel() { cancelled = true; finish(); },
  };
}

/** Upload one turn. `fallback` = server listening unavailable → use the browser recognizer. */
export async function transcribeTurn(rec: { blob: Blob; mime: string; durationMs: number }): Promise<{ text: string } | { error: string; fallback: boolean }> {
  try {
    const csrf = await fetchCsrfToken();
    const fd = new FormData();
    const ext = /mp4|aac/.test(rec.mime) ? "m4a" : /ogg/.test(rec.mime) ? "ogg" : "webm";
    fd.append("audio", rec.blob, `turn.${ext}`);
    fd.append("durationMs", String(rec.durationMs));
    const r = await fetch("/api/nanjila/listen", { method: "POST", credentials: "include", headers: csrf ? { "X-CSRF-Token": csrf } : {}, body: fd });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.ok && j.text) return { text: String(j.text) };
    if (j?.fallback) markServerListeningUnavailable();
    return { error: j?.message || "I didn't catch that — please try again.", fallback: Boolean(j?.fallback) };
  } catch {
    return { error: "Couldn't reach Nanjila — check your connection.", fallback: false };
  }
}

/** Browser SpeechRecognition for ONE utterance (fallback). */
export function recognizeOnce(onInterim?: (t: string) => void): { result: Promise<string | null>; stop(): void } {
  const SR = browserRecognizer();
  if (!SR) return { result: Promise.resolve(null), stop() {} };
  const rec = new SR();
  rec.continuous = false;
  rec.interimResults = true;
  const nav = navigator.language || "en-KE";
  rec.lang = /^sw/i.test(nav) ? "sw-KE" : nav.startsWith("en") ? nav : "en-KE";
  let finalText = "";
  let interim = "";
  const result = new Promise<string | null>((resolve) => {
    rec.onresult = (ev: any) => {
      interim = "";
      for (let i = 0; i < ev.results.length; i++) {
        const t = String(ev.results[i][0]?.transcript ?? "");
        if (ev.results[i].isFinal) finalText = t; else interim += t;
      }
      onInterim?.((finalText || interim).trim());
    };
    rec.onerror = () => {};
    rec.onend = () => resolve((finalText || interim).trim() || null);
    try { rec.start(); } catch { resolve(null); }
  });
  return { result, stop() { try { rec.stop(); } catch { /* ignore */ } } };
}

/**
 * Barge-in watcher: calls onSpeech once when the user talks over Nanjila.
 * Uses an echo-cancelled mic and a higher bar than normal listening so her
 * own voice from the speaker doesn't trigger it. Returns a stop function.
 */
export async function watchForSpeech(onSpeech: () => void, onLevel?: (l: number) => void): Promise<() => void> {
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS }); } catch { return () => {}; }
  const m = meter(stream);
  let raf = 0;
  let loudSince = 0;
  let done = false;
  const t0 = performance.now();
  const stop = () => { if (done) return; done = true; cancelAnimationFrame(raf); m.close(); stream.getTracks().forEach((t) => t.stop()); };
  const tick = () => {
    if (done) return;
    const lv = m.level();
    onLevel?.(lv);
    const now = performance.now();
    if (now - t0 > 500 && lv > 22) {
      if (!loudSince) loudSince = now;
      if (now - loudSince > 380) { stop(); onSpeech(); return; }
    } else loudSince = 0;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return stop;
}
