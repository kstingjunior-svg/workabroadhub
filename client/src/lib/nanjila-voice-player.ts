/**
 * Nanjila voice player — ONE audio channel for her whole widget.
 *
 * 2026-12-06: she speaks only with her ElevenLabs voice (audio produced by
 * the server). There is deliberately NO browser speechSynthesis fallback:
 * if her audio can't play, the text caption remains and nothing else speaks,
 * so her voice never silently changes.
 *
 *   • play() always stops whatever she was saying first → no overlapping audio
 *   • stop() interrupts immediately (mic, new message, close, mute)
 *   • mute is remembered per browser (localStorage)
 *   • autoplay refusals are reported as "blocked" so the UI can offer a tap-to-play
 */
type Listener = (s: PlayerState) => void;
export interface PlayerState { playingUrl: string | null; muted: boolean }

const MUTE_KEY = "nanjila_muted";
let audio: HTMLAudioElement | null = null;
let state: PlayerState = { playingUrl: null, muted: readMuted() };
const listeners = new Set<Listener>();

function readMuted(): boolean {
  try { return typeof window !== "undefined" && localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; }
}
function emit(patch: Partial<PlayerState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

export function subscribeVoice(fn: Listener): () => void {
  listeners.add(fn);
  fn(state);
  return () => { listeners.delete(fn); };
}
export function voiceState(): PlayerState { return state; }

export function stopVoice(): void {
  if (audio) {
    try { audio.pause(); audio.currentTime = 0; } catch { /* ignore */ }
    audio.onended = audio.onerror = audio.onpause = null;
    audio = null;
  }
  if (state.playingUrl) emit({ playingUrl: null });
}

export function setMuted(muted: boolean): void {
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch { /* ignore */ }
  if (muted) stopVoice();
  emit({ muted });
}

/** Resolves when `url` is no longer playing (ended, stopped or interrupted). */
export function waitVoiceEnd(url: string): Promise<void> {
  return new Promise((resolve) => {
    let unsub: () => void = () => {};
    let started = false;
    unsub = subscribeVoice((s) => {
      if (s.playingUrl === url) started = true;
      else if (started || s.playingUrl !== url) { queueMicrotask(() => unsub()); resolve(); }
    });
  });
}

/**
 * Play one of Nanjila's audio clips.
 * @param userInitiated true when the user tapped play/replay (plays even if muted).
 * @returns "playing" | "muted" | "blocked" (autoplay refused) | "error"
 */
export async function playVoice(url: string | null | undefined, userInitiated = false): Promise<"playing" | "muted" | "blocked" | "error"> {
  if (!url) return "error";
  if (state.muted && !userInitiated) return "muted";
  stopVoice();
  const el = new Audio(url);
  el.preload = "auto";
  audio = el;
  el.onended = () => { if (audio === el) { audio = null; emit({ playingUrl: null }); } };
  el.onerror = () => { if (audio === el) { audio = null; emit({ playingUrl: null }); } };
  try {
    await el.play();
    if (audio !== el) return "error"; // interrupted while starting
    emit({ playingUrl: url });
    return "playing";
  } catch (e: any) {
    if (audio === el) audio = null;
    emit({ playingUrl: null });
    return e?.name === "NotAllowedError" ? "blocked" : "error";
  }
}
