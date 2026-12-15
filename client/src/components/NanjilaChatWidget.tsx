import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation } from "wouter";
import nanjilaAvatarUrl from "@assets/generated_images/nanjila_avatar_288.webp";
import { fetchCsrfToken } from "@/lib/queryClient";
import { AiDisclaimer } from "@/components/ai-disclaimer";
import { useNanjilaIdleNudge, CHATTED_KEY } from "@/hooks/use-nanjila-idle-nudge";
import { playVoice, stopVoice, setMuted, subscribeVoice, voiceState, waitVoiceEnd } from "@/lib/nanjila-voice-player";
import {
  MAX_TURN_MS, type TurnHandle, browserRecognizer, canRecord, isIOS, micErrorMessage,
  recognizeOnce, recordTurn, serverListeningAvailable, transcribeTurn, watchForSpeech,
} from "@/lib/nanjila-listener";

const WHATSAPP_NUMBER = "254111467601"; // WorkAbroad Hub support WhatsApp
// (was Twilio sandbox "14155238886" — real users tapping the link had no way through)
const WAVE_HEIGHTS = [14, 24, 18, 28, 16, 22, 12];

type ChatMessage = {
  id: string;
  role: "user" | "nanjila";
  text: string;
  audioUrl?: string | null;
  jobMatches?: JobMatch[];
  fileName?: string;
  timestamp: Date;
};

type JobMatch = {
  id?: string;
  title: string;
  company: string;
  country: string;
  matchScore: number;
  matchReason: string;
  salary?: string | null;
};

// 2026-06 security fix: msg.text is passed to dangerouslySetInnerHTML in the
// render path. Previously this function let the raw text through unescaped,
// then replaced `*x*` with <strong>x</strong>. If a user or AI response ever
// contained `<script>…</script>` or any other HTML, it would execute in the
// browser — classic stored XSS in the chat surface.
// Now: HTML-escape EVERY character first, then apply the bold + newline
// transforms over the escaped text. Bold formatting still works; injection
// no longer does.
function escapeHtml(s: string | null | undefined): string {
  // 2026-07 (production crash fix): messages hydrated from stale localStorage
  // or a mid-flight AI response could arrive with msg.text=undefined, causing
  // `Cannot read properties of undefined (reading 'replace')` on /dashboard.
  // Coerce to a safe string so the widget never explodes the whole page.
  if (s === null || s === undefined) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatText(text: string | null | undefined): string {
  // 2026-10 (Tony: "can she write expired agencies in red?"). Added a
  // simple colour-tag convention Nanjila can emit when quoting agency
  // status: [red]…[/red] for expired/revoked/suspended, [green]…[/green]
  // for active & licensed, [amber]…[/amber] for expiring-soon warnings.
  // Tags are escaped first (so a user typing "[red]" literally still
  // renders as text), then our known tags are converted back to styled
  // spans. Any unknown tag passes through as escaped text — no XSS.
  let out = escapeHtml(text)
    .replace(/\*([^*]+)\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br/>");

  // Colour tags (operate on escaped text — look for the escaped square
  // brackets &#39; are not involved; [ and ] are unescaped by escapeHtml
  // so the literal bracket chars still survive).
  out = out
    .replace(/\[red\]([\s\S]+?)\[\/red\]/gi,
      '<span style="color:#dc2626;font-weight:600">$1</span>')
    .replace(/\[green\]([\s\S]+?)\[\/green\]/gi,
      '<span style="color:#16a34a;font-weight:600">$1</span>')
    .replace(/\[amber\]([\s\S]+?)\[\/amber\]/gi,
      '<span style="color:#d97706;font-weight:600">$1</span>');

  return out;
}

// 2026-12-06: no browser speechSynthesis fallback — Nanjila speaks only with
// her ElevenLabs voice (see lib/nanjila-voice-player). If audio can't play,
// the text caption stays and nothing else speaks.

// ── Message Bubble ───────────────────────────────────────────────────────────
function MessageBubble({
  msg,
  showAvatar,
  onPlayStateChange,
}: {
  msg: ChatMessage;
  showAvatar: boolean;
  onPlayStateChange?: (playing: boolean) => void;
}) {
  const isNanjila = msg.role === "nanjila";
  const [playingUrl, setPlayingUrl] = useState<string | null>(null);
  useEffect(() => subscribeVoice((st) => setPlayingUrl(st.playingUrl)), []);
  const playing = Boolean(msg.audioUrl) && playingUrl === msg.audioUrl;

  function toggleAudio() {
    if (playing) { stopVoice(); onPlayStateChange?.(false); return; }
    // User tapped → plays even when auto-voice is muted.
    playVoice(msg.audioUrl, true).then((r) => onPlayStateChange?.(r === "playing"));
  }

  return (
    <div className={`flex gap-2 mb-3 ${isNanjila ? "justify-start" : "justify-end"}`}>
      {isNanjila && (
        <div className="flex-shrink-0 mt-auto">
          {showAvatar ? (
            <img
              src={nanjilaAvatarUrl}
              alt="Nanjila"
              className="w-7 h-7 rounded-full object-cover"
            />
          ) : (
            <div className="w-7" />
          )}
        </div>
      )}
      <div className={`max-w-[82%] flex flex-col gap-1 ${isNanjila ? "items-start" : "items-end"}`}>
        <div
          className={`px-3 py-2.5 rounded-2xl text-sm leading-relaxed ${
            isNanjila
              ? "bg-card text-foreground rounded-tl-sm shadow-sm border border-border/60"
              : "text-white rounded-tr-sm"
          }`}
          style={!isNanjila ? { background: "linear-gradient(135deg, #0d9488 0%, #14b8a6 100%)" } : {}}
          dangerouslySetInnerHTML={{ __html: formatText(msg.text) }}
        />
        {msg.fileName && (
          <div className="flex items-center gap-1.5 px-2 py-1.5 bg-teal-50 border border-teal-100 rounded-xl text-xs text-teal-700">
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-teal-500 flex-shrink-0">
              <path d="M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm4 18H6V4h7v5h5v11z" />
            </svg>
            {msg.fileName}
          </div>
        )}
        {msg.jobMatches && msg.jobMatches.length > 0 && (
          <div className="flex flex-col gap-1.5 w-full mt-1">
            {msg.jobMatches.map((j, i) => {
              const s = Math.min(j.matchScore, 100);
              const isLow = s < 40;
              const isMid = s >= 40 && s < 70;
              const barColor = isLow
                ? "linear-gradient(90deg,#f87171,#ef4444)"
                : isMid
                ? "linear-gradient(90deg,#fb923c,#f59e0b)"
                : "linear-gradient(90deg,#4ade80,#22d3ee)";
              const scoreColor = isLow ? "#dc2626" : isMid ? "#d97706" : "#16a34a";
              const cardBorder = isLow ? "#fecaca" : isMid ? "#fed7aa" : "#a7f3d0";
              const cardBg = isLow
                ? "linear-gradient(135deg,#fff5f5,#fff1f1)"
                : isMid
                ? "linear-gradient(135deg,#fffbeb,#fff7ed)"
                : "linear-gradient(135deg,#f0fdf4,#ecfeff)";
              return (
                <div
                  key={i}
                  className="rounded-xl px-3 py-2 text-xs border"
                  style={{ background: cardBg, borderColor: cardBorder }}
                >
                  <div className="font-semibold text-foreground">{j.title}</div>
                  <div className="text-muted-foreground">{j.company} · {j.country}</div>
                  <div className="flex items-center gap-1 mt-1">
                    <div className="h-1.5 rounded-full flex-1 bg-muted overflow-hidden">
              <AiDisclaimer variant="inline" className="mb-3 px-2" />
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${s}%`, background: barColor, transition: "width 0.5s ease" }}
                      />
                    </div>
                    <span className="font-bold" style={{ color: scoreColor }}>{s}%</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {/* Replay — only when this message has Nanjila's voice audio */}
        {isNanjila && msg.audioUrl && (
          <button
            onClick={toggleAudio}
            className="flex items-center gap-1.5 text-xs text-teal-600 hover:text-teal-800 transition-colors px-1 mt-0.5"
            data-testid={`audio-play-${msg.id}`}
          >
            {playing ? (
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current">
                <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current">
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
            {playing ? "Stop" : "🎧 Replay"}
          </button>
        )}
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="flex gap-2 mb-3 justify-start">
      <img
        src={nanjilaAvatarUrl}
        alt="Nanjila"
        className="w-7 h-7 rounded-full object-cover flex-shrink-0 mt-auto"
      />
      <div className="bg-card border border-border/60 shadow-sm rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-1">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="w-2 h-2 rounded-full bg-teal-400"
            style={{ animation: "nanjilaTyping 1.2s infinite", animationDelay: `${i * 0.2}s` }}
          />
        ))}
      </div>
    </div>
  );
}

// ── Animated speaking waves (used in header while voice plays) ───────────────
function SpeakingWaves({ active, dark = false }: { active: boolean; dark?: boolean }) {
  return (
    <div
      className={`flex items-end gap-0.5 transition-all duration-500 ${active ? "opacity-100" : "opacity-30"}`}
      aria-hidden="true"
    >
      {WAVE_HEIGHTS.map((h, i) => (
        <div
          key={i}
          className="rounded-full"
          style={{
            width: 3,
            height: active ? h : 6,
            background: active
              ? (dark ? "linear-gradient(180deg, #10b981 0%, #0d9488 100%)" : "linear-gradient(180deg, #4ade80 0%, #22d3ee 100%)")
              : dark ? "rgba(15,23,42,0.25)" : "rgba(255,255,255,0.5)",
            animation: active ? "nanjilaWave 0.8s ease-in-out infinite alternate" : "none",
            animationDelay: `${i * 0.1}s`,
            transition: "height 0.3s ease",
          }}
        />
      ))}
    </div>
  );
}

// ── Main Widget ───────────────────────────────────────────────────────────────
export default function NanjilaChatWidget() {
  const [open, setOpen] = useState(false);
  // 2026-12-07: offers help once per visit when a visitor seems stuck (on-device only).
  useNanjilaIdleNudge();
  const [bouncing, setBouncing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Lift the closed pill above the mobile bottom nav when that nav is shown.
  const [hasBottomNav, setHasBottomNav] = useState(false);
  // The cookie/data-consent banner sits at the very bottom (z 9999) until it
  // is answered — lift the sheet / pill above it so the input stays visible.
  const [consentH, setConsentH] = useState(0);
  const [isDesktop, setIsDesktop] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [greetingLoading, setGreetingLoading] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [sessionId, setSessionId] = useState<string>("");
  const [location] = useLocation();
  const containerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const hasGreeted = useRef(false);
  // 2026-12-06: one shared voice player (no overlap, mute, interrupt).
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceBlocked, setVoiceBlocked] = useState(false);
  useEffect(() => subscribeVoice((st) => { setIsSpeaking(Boolean(st.playingUrl)); setVoiceMuted(st.muted); }), []);
  const openRef = useRef(false);
  useEffect(() => { openRef.current = open; }, [open]);
  async function speak(url: string | null | undefined) {
    if (!url || !openRef.current) return;
    const r = await playVoice(url);
    setVoiceBlocked(r === "blocked");
    if (r === "blocked") armWake(url);
  }

  // ── 2026-12-06 (Tony): Nanjila wakes up by herself ─────────────────────────
  // On a visitor's first page of the visit she opens and greets them without
  // being clicked. Browsers refuse sound until the visitor has touched the
  // page once, so when autoplay is refused her greeting plays on the
  // visitor's FIRST tap / key press anywhere — that first tap wakes her and
  // does not close her. After that, tapping outside the chat closes her.
  const wakeUrlRef = useRef<string | null>(null);
  const wokeAtRef = useRef(0);
  function armWake(url: string) {
    wakeUrlRef.current = url;
  }
  useEffect(() => {
    function onFirstGesture() {
      const url = wakeUrlRef.current;
      if (!url) return;
      wakeUrlRef.current = null;
      wokeAtRef.current = Date.now();
      // play() must start inside the gesture → call synchronously.
      void playVoice(url).then((r) => setVoiceBlocked(r === "blocked"));
    }
    document.addEventListener("pointerdown", onFirstGesture, true);
    document.addEventListener("keydown", onFirstGesture, true);
    return () => {
      document.removeEventListener("pointerdown", onFirstGesture, true);
      document.removeEventListener("keydown", onFirstGesture, true);
    };
  }, []);

  // Auto-open once per visit (browser tab session), not on admin pages and
  // not if the visitor already closed her during this visit.
  useEffect(() => {
    let already = false;
    try { already = sessionStorage.getItem("nanjila_autoopened") === "1"; } catch {}
    if (already) return;
    if (/^\/(admin|login|signup|auth|checkout|pay)/.test(window.location.pathname)) return;
    const t = setTimeout(() => {
      try { sessionStorage.setItem("nanjila_autoopened", "1"); } catch {}
      setOpen(true);
    }, 1500);
    return () => clearTimeout(t);
  }, []);

  // Closing her stops any pending wake-up greeting too.
  useEffect(() => { if (!open) wakeUrlRef.current = null; }, [open]);

  useEffect(() => { setOpen(false); }, [location]);
  useEffect(() => { if (!open) setExpanded(false); }, [open]);
  useEffect(() => {
    const check = () => {
      const nav = document.querySelector("nav.safe-area-bottom") as HTMLElement | null;
      setHasBottomNav(Boolean(nav && getComputedStyle(nav).display !== "none"));
      const banner = document.querySelector('[data-testid="banner-data-consent"]') as HTMLElement | null;
      setConsentH(banner ? Math.round(banner.getBoundingClientRect().height) : 0);
      setIsDesktop(window.matchMedia("(min-width: 640px)").matches);
    };
    check();
    const t = setTimeout(check, 600);
    const t2 = setTimeout(check, 2500);
    // The consent banner goes away on a tap → re-measure after any click.
    const onClick = () => setTimeout(check, 60);
    document.addEventListener("click", onClick, true);
    window.addEventListener("resize", check);
    return () => {
      clearTimeout(t); clearTimeout(t2);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("resize", check);
    };
  }, [location]);

  // ── Proactive open trigger ────────────────────────────────────────────────
  // The useNanjilaIdleNudge hook dispatches window CustomEvent("nanjila:open",
  // { detail: { opener: "..." } }) after 10 min of inactivity. We open the
  // widget and seed the first AI message so it feels like she initiated.
  useEffect(() => {
    function onOpen(ev: Event) {
      const detail = (ev as CustomEvent).detail ?? {};
      const opener = String(detail.opener ?? "").trim();
      setOpen(true);
      if (opener) {
        hasGreeted.current = true;
        setSessionId((prev) => prev || `web_${Date.now()}_${Math.random().toString(36).slice(2)}`);
        // Seed her opener — or, if she already greeted earlier in this visit,
        // add it as a new message so the visitor sees she's checking in.
        setMessages((prev) => [
          ...prev,
          { id: `nudge_${Date.now()}`, role: "nanjila", text: opener, timestamp: new Date() },
        ]);
      }
    }
    window.addEventListener("nanjila:open", onOpen as EventListener);
    return () => window.removeEventListener("nanjila:open", onOpen as EventListener);
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading, greetingLoading]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      // The tap that woke her up (unlocked her voice) doesn't close her.
      if (Date.now() - wokeAtRef.current < 1500) return;
      if (open && containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  // ── Voice greeting on first open ────────────────────────────────────────────
  useEffect(() => {
    if (!open || hasGreeted.current) return;
    hasGreeted.current = true;
    setGreetingLoading(true);

    const newSessionId = `web_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    setSessionId(newSessionId);

    (async () => {
      try {
        const csrfToken = await fetchCsrfToken();
        const fd = new FormData();
        fd.append("sessionId", newSessionId);
        // Returning visitor → shorter "welcome back" (both are cached audio).
        let returning = false;
        try { returning = localStorage.getItem("nanjila_greeted") === "1"; localStorage.setItem("nanjila_greeted", "1"); } catch {}
        if (returning) fd.append("returning", "1");
        // no message → backend returns the welcome + its audio URL
        const res = await fetch("/api/nanjila/chat", {
          method: "POST",
          headers: csrfToken ? { "X-CSRF-Token": csrfToken } : {},
          body: fd,
          credentials: "include",
        });
        const data = await res.json();

        const greetingMsg: ChatMessage = {
          id: "greeting",
          role: "nanjila",
          text: data.text || "Hello! I'm Nanjila from WorkAbroad Hub. How can I help you today?",
          audioUrl: data.audioUrl || null,
          timestamp: new Date(),
        };

        setGreetingLoading(false);
        // 2026-12-15: visitors from a campaign link (/go/tiktok…) get a
        // matching one-line follow-up (text only, no extra voice cost).
        const fromSrc = (() => { try { return (document.cookie.match(/(?:^|;\s*)wah_src=([^;|%]+)/) || [])[1] || ""; } catch { return ""; } })();
        const SRC_NAMES: Record<string, string> = { tiktok: "TikTok", facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", whatsapp: "WhatsApp" };
        const welcomeNote = !returning && SRC_NAMES[fromSrc]
          ? [{ id: "src_note", role: "nanjila" as const, text: `Came from ${SRC_NAMES[fromSrc]}? Send me any agency's name and I'll check its licence for you right now — free.`, timestamp: new Date() }]
          : [];
        setMessages([greetingMsg, ...welcomeNote]);
        // Her voice only — if unavailable or blocked, the caption stays.
        void speak(greetingMsg.audioUrl);
      } catch {
        setGreetingLoading(false);
        setMessages([{
          id: "greeting",
          role: "nanjila",
          text: "Hello! I'm Nanjila from WorkAbroad Hub. 😊\n\nHow can I help you today?",
          timestamp: new Date(),
        }]);
      }
    })();

    return () => { stopVoice(); };
  }, [open]);

  // Stop her voice when the chat is closed / dismissed
  useEffect(() => {
    if (!open) stopVoice();
  }, [open]);

  // ── Intro chips (fixed phrases, cached audio) ──────────────────────────────
  const sendIntro = useCallback(async (intro: "jobs" | "cv" | "visa" | "offer", label: string) => {
    if (loading) return;
    stopVoice();
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: "user", text: label, timestamp: new Date() }]);
    setLoading(true);
    try {
      const csrfToken = await fetchCsrfToken();
      const fd = new FormData();
      fd.append("sessionId", sessionId);
      fd.append("intro", intro);
      const res = await fetch("/api/nanjila/chat", {
        method: "POST",
        headers: csrfToken ? { "X-CSRF-Token": csrfToken } : {},
        body: fd,
        credentials: "include",
      });
      const data = await res.json();
      const msg: ChatMessage = { id: `n_${Date.now()}`, role: "nanjila", text: data.text || "", audioUrl: data.audioUrl || null, timestamp: new Date() };
      setMessages((prev) => [...prev, msg]);
      void speak(msg.audioUrl);
    } catch {
      setMessages((prev) => [...prev, { id: `e_${Date.now()}`, role: "nanjila", text: "Oops — something went wrong. Please try again. 🙏", timestamp: new Date() }]);
    } finally {
      setLoading(false);
    }
  }, [sessionId, loading]);

  // ── Send message ────────────────────────────────────────────────────────────
  // Returns the reply's audio URL (used by the hands-free conversation loop).
  const sendMessage = useCallback(async (text: string, file?: File): Promise<string | null> => {
    if (!text.trim() && !file) return null;
    if (loading) return null;
    try { sessionStorage.setItem(CHATTED_KEY, "1"); } catch { /* ignore */ }

    // Interrupt Nanjila — the user is talking now.
    stopVoice();

    if (text.trim()) {
      setMessages(prev => [...prev, {
        id: `u_${Date.now()}`,
        role: "user",
        text: text.trim(),
        timestamp: new Date(),
      }]);
    }
    if (file) {
      setMessages(prev => [...prev, {
        id: `f_${Date.now()}`,
        role: "user",
        text: text.trim() || "📎 CV uploaded — please analyze it",
        fileName: file.name,
        timestamp: new Date(),
      }]);
    }
    setInput("");
    setLoading(true);

    try {
      const csrfToken = await fetchCsrfToken();
      const formData = new FormData();
      formData.append("sessionId", sessionId);
      if (text.trim()) formData.append("message", text.trim());
      if (file) formData.append("cv", file);

      const res = await fetch("/api/nanjila/chat", {
        method: "POST",
        headers: csrfToken ? { "X-CSRF-Token": csrfToken } : {},
        body: formData,
        credentials: "include",
      });
      const data = await res.json();

      setMessages(prev => [...prev, {
        id: `n_${Date.now()}`,
        role: "nanjila",
        text: data.text || "Samahani, kuna tatizo kidogo. Tafadhali jaribu tena! 🙏",
        audioUrl: data.audioUrl || null,
        jobMatches: data.jobMatches || undefined,
        timestamp: new Date(),
      }]);

      // Speak the reply in her voice (no device-voice fallback). In a
      // hands-free conversation the loop plays it (so it can listen after).
      if (!convoOn.current) void speak(data.audioUrl || null);
      return data.audioUrl || null;
    } catch {
      setMessages(prev => [...prev, {
        id: `e_${Date.now()}`,
        role: "nanjila",
        text: "Oops — something went wrong. Please try again. 🙏",
        timestamp: new Date(),
      }]);
      return null;
    } finally {
      setLoading(false);
      if (!convoOn.current) setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [sessionId, loading]);

  function handleFabClick() {
    setBouncing(true);
    setTimeout(() => setBouncing(false), 350);
    setOpen(v => !v);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    sendMessage(input, file);
    e.target.value = "";
  }

  // ── 2026-10 (Tony): voice input via Web Speech API ───────────────────────
  // Browser-native speech-to-text — zero cost, works in Chrome/Edge/Safari
  // (desktop + Android) and offline on recent Chrome. Starts live
  // transcription into the textarea; auto-sends when user stops speaking
  // for 1.5s. Falls back silently to text-only on browsers without the
  // SpeechRecognition API (Firefox, older iOS Safari).
  //
  // 2026-10 v2 (Tony: "it doesn't even show a wave showing it's recording"):
  //   • Explicit getUserMedia() first to force Chrome's mic-permission
  //     prompt — SpeechRecognition on its own silently fails when the user
  //     dismisses the subtle address-bar permission request.
  //   • Audio-level meter: tap mic → see a real-time animated wave that
  //     responds to the user's voice. If the wave is flat, they know the
  //     mic isn't hearing them.
  //   • Visible error messages (permission denied, no mic, etc.) so users
  //     don't tap into a dead microphone.
  const [listening, setListening] = useState(false);
  const [micSupported, setMicSupported] = useState(false);
  const [micLevel, setMicLevel] = useState(0);   // 0-100 current audio volume
  const [micError, setMicError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const levelFrameRef = useRef<number | null>(null);

  useEffect(() => {
    setMicSupported(canRecord() || Boolean(browserRecognizer()));
  }, []);

  function stopLevelMeter() {
    if (levelFrameRef.current) {
      cancelAnimationFrame(levelFrameRef.current);
      levelFrameRef.current = null;
    }
    try { micStreamRef.current?.getTracks().forEach((t) => t.stop()); } catch {}
    micStreamRef.current = null;
    try { audioCtxRef.current?.close(); } catch {}
    audioCtxRef.current = null;
    analyserRef.current = null;
    setMicLevel(0);
  }

  function stopListening() {
    try { recognitionRef.current?.stop(); } catch {}
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    stopLevelMeter();
    setListening(false);
  }

  // ── 2026-12-06: ElevenLabs listening (works on iPhone/Firefox too) ────────
  // Tap mic → record → tap again → transcript lands in the box to review and
  // send (same behaviour as before, better ears). Falls back to the browser
  // recognizer when server listening is off.
  const [transcribing, setTranscribing] = useState(false);
  const turnRef = useRef<TurnHandle | null>(null);

  async function toggleMic() {
    if (convo !== "off") return;
    if (listening) {
      if (turnRef.current) { turnRef.current.stop(); return; }
      stopListening(); return;
    }
    setMicError(null);
    if (!canRecord() || !(await serverListeningAvailable())) return toggleBrowserMic();
    stopVoice();
    try {
      const h = await recordTurn({ autoEnd: false, noSpeechMs: MAX_TURN_MS, onLevel: (l) => setMicLevel(l) });
      turnRef.current = h;
      setListening(true);
      const clip = await h.result;
      turnRef.current = null;
      setListening(false);
      if (!clip) return;
      setTranscribing(true);
      const out = await transcribeTurn(clip);
      setTranscribing(false);
      if ("text" in out) {
        setInput((prev) => (prev.trim() ? `${prev.trim()} ${out.text}` : out.text));
        setTimeout(() => inputRef.current?.focus(), 50);
      } else {
        setMicError(out.fallback ? "Voice typing switched to your browser's recogniser — tap the mic again." : out.error);
      }
    } catch (err: any) {
      turnRef.current = null;
      setListening(false);
      setTranscribing(false);
      setMicError(micErrorMessage(err));
    }
  }

  // ── 2026-12-06: hands-free conversation ("Talk to Nanjila") ─────────────
  // Loop: listen (ends on a natural pause) → send → she answers aloud →
  // listen again. Talking over her interrupts (barge-in) on devices where
  // the mic can run during playback; on iPhone tap the bar to interrupt.
  // Two silent turns in a row end the conversation.
  const [convo, setConvo] = useState<"off" | "listening" | "thinking" | "speaking">("off");
  const convoOn = useRef(false);
  const convoTurn = useRef<TurnHandle | null>(null);
  const convoSr = useRef<{ stop(): void } | null>(null);
  const bargeStop = useRef<(() => void) | null>(null);
  const [convoHint, setConvoHint] = useState<string>("");

  function endConversation() {
    convoOn.current = false;
    try { convoTurn.current?.cancel(); } catch {}
    try { convoSr.current?.stop(); } catch {}
    try { bargeStop.current?.(); } catch {}
    convoTurn.current = null; convoSr.current = null; bargeStop.current = null;
    stopVoice();
    setMicLevel(0);
    setConvo("off");
    setConvoHint("");
  }

  async function listenOnce(): Promise<string | null> {
    setConvo("listening");
    if (canRecord() && (await serverListeningAvailable())) {
      const h = await recordTurn({ autoEnd: true, silenceMs: 1300, noSpeechMs: 9000, onLevel: (l) => setMicLevel(l) });
      convoTurn.current = h;
      const clip = await h.result;
      convoTurn.current = null;
      if (!clip || !convoOn.current) return null;
      setConvo("thinking");
      const out = await transcribeTurn(clip);
      if ("text" in out) return out.text;
      if (!out.fallback) { setConvoHint(out.error); return null; }
    }
    // Fallback: browser recogniser for one utterance.
    if (!browserRecognizer()) { setConvoHint("Voice conversation isn't supported in this browser."); return null; }
    const sr = recognizeOnce((t) => setConvoHint(t));
    convoSr.current = sr;
    const t = await sr.result;
    convoSr.current = null;
    return t;
  }

  async function startConversation() {
    if (convoOn.current) { endConversation(); return; }
    if (listening) stopListening();
    setMicError(null);
    // Ask for the mic inside the tap (needed on iOS / Safari).
    try { const probe = await navigator.mediaDevices.getUserMedia({ audio: true }); probe.getTracks().forEach((t) => t.stop()); }
    catch (err: any) { setMicError(micErrorMessage(err)); return; }
    stopVoice();
    convoOn.current = true;
    let empty = 0;
    while (convoOn.current) {
      setConvoHint("");
      let heard: string | null = null;
      try { heard = await listenOnce(); } catch (err: any) { setMicError(micErrorMessage(err)); break; }
      if (!convoOn.current) break;
      if (!heard) {
        empty += 1;
        if (empty >= 2) break;
        setConvoHint("I'm still listening…");
        continue;
      }
      empty = 0;
      setConvo("thinking");
      setConvoHint("");
      const audioUrl = await sendMessage(heard);
      if (!convoOn.current) break;
      if (audioUrl && !voiceState().muted) {
        setConvo("speaking");
        const r = await playVoice(audioUrl);
        if (r === "blocked") setVoiceBlocked(true);
        if (r === "playing") {
          let interrupted = false;
          if (!isIOS()) {
            bargeStop.current = await watchForSpeech(() => { interrupted = true; stopVoice(); });
          }
          await waitVoiceEnd(audioUrl);
          try { bargeStop.current?.(); } catch {}
          bargeStop.current = null;
          void interrupted;
        }
      }
    }
    endConversation();
  }

  // End the conversation when the chat closes or the page changes.
  useEffect(() => { if (!open) endConversation(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => endConversation(), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function toggleBrowserMic() {
    if (listening) { stopListening(); return; }
    setMicError(null);
    const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setMicError("Voice input isn't supported in this browser. Try Chrome, Edge or Safari.");
      return;
    }

    // 2026-10 (Tony: "when I tap the mic while Nanjila is still talking,
    // her voice cuts off but my own voice doesn't record"). SILENCE
    // NANJILA FIRST. Any audio playing — the greeting MP3, a replayed
    // message, or the browser TTS fallback — must stop immediately,
    // otherwise:
    //   (a) her voice bleeds through the speaker and gets picked up by
    //       the mic, polluting the transcript, and
    //   (b) on some phones the audio pipeline is still owned by the
    //       <audio> element, so SpeechRecognition can't acquire the mic
    //       cleanly and silently fails ("Listening..." shows but zero
    //       words are captured — exactly what Tony reported).
    try {
      stopVoice();
      // Also stop any other <audio> element in the widget, just in case.
      document.querySelectorAll("audio").forEach((el) => { try { el.pause(); el.currentTime = 0; } catch {} });
      setIsSpeaking(false);
    } catch (err: any) {
      console.warn("[Nanjila][mic] couldn't silence audio cleanly:", err?.message);
    }

    // Tiny breather so the audio pipeline is fully released before we
    // ask for the microphone. On Android Chrome this is the difference
    // between "nothing happens" and "transcript flows". 150ms is below
    // the perceptual threshold — the user won't notice the delay.
    await new Promise((r) => setTimeout(r, 150));

    // ── Step 1: trigger the mic permission prompt by probing getUserMedia,
    // then IMMEDIATELY release the stream. On Android Chrome, holding our
    // own getUserMedia stream open while SpeechRecognition tries to run
    // meant SR couldn't claim the mic — the on-screen waveform showed
    // "loud" (because we were analysing our own stream) but zero words
    // transcribed (because SR had no audio). Release the probe stream
    // the moment permission is granted so SR has exclusive mic access.
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Immediately kill the probe so SpeechRecognition can claim the mic.
      probe.getTracks().forEach((t) => t.stop());
    } catch (err: any) {
      const code = String(err?.name || err?.message || "");
      if (code.includes("NotAllowed") || code.includes("Permission")) {
        setMicError("Microphone blocked. Tap the padlock in your address bar → Site settings → allow microphone, then try again.");
      } else if (code.includes("NotFound") || code.includes("Devices")) {
        setMicError("No microphone found on this device.");
      } else {
        setMicError("Can't access the microphone. Make sure no other app is using it.");
      }
      return;
    }

    // ── Step 2: start SpeechRecognition. (The visual waveform now runs
    // off recognition's own events — onspeechstart, onresult — instead
    // of a parallel audio analyser that would compete for the mic.)
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    const nav = navigator.language || "en-KE";
    rec.lang = /^sw/i.test(nav) ? "sw-KE" : nav.startsWith("en") ? nav : "en-KE";
    recognitionRef.current = rec;

    // 2026-10 v3 fix (Tony: "it's still recording doubled words").
    // The real bug on Android Chrome: it fires a NEW `isFinal:true` result
    // for every word of a growing phrase, where each result is a SUPERSET
    // of the previous one. So after saying "is twin palm agency registered"
    // the results array looks like:
    //   [0] isFinal:true "is"
    //   [1] isFinal:true "is twin"
    //   [2] isFinal:true "is twin palm"
    //   [3] isFinal:true "is twin palm agency"
    //   [4] isFinal:true "is twin palm agency registered"
    // Concatenating all of them yielded the pile Tony saw. Fix: walk the
    // final results in order; whenever the next final is a superset of
    // the previous, REPLACE the previous instead of appending.
    rec.onresult = (ev: any) => {
      const finals: string[] = [];
      let interim = "";
      for (let i = 0; i < ev.results.length; i++) {
        const r = ev.results[i];
        const text = String(r[0]?.transcript ?? "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        if (r.isFinal) finals.push(text);
        else interim += " " + text;
      }
      // Superset dedupe: if finals[k+1] starts with finals[k], finals[k+1]
      // IS the running phrase — drop finals[k]. If finals[k] already
      // starts with finals[k+1], finals[k+1] is a stale shorter guess —
      // skip it.
      const reduced: string[] = [];
      for (const f of finals) {
        const fLc = f.toLowerCase();
        const prev = reduced[reduced.length - 1];
        if (prev) {
          const pLc = prev.toLowerCase();
          if (fLc.startsWith(pLc) && fLc.length > pLc.length) {
            reduced[reduced.length - 1] = f;  // f supersedes prev
            continue;
          }
          if (pLc.startsWith(fLc)) {
            continue;  // f is a stale shorter version of prev
          }
        }
        reduced.push(f);
      }
      const finalText = reduced.join(" ").replace(/\s+/g, " ").trim();
      const interimClean = interim.replace(/\s+/g, " ").trim();

      // One more belt-and-braces: squash any remaining adjacent duplicates
      // ("twin twin palm" → "twin palm").
      const squashDupes = (s: string) =>
        s.replace(/\b(\w+)(?:\s+\1\b)+/gi, "$1");

      const combined = squashDupes(`${finalText} ${interimClean}`.trim());
      setInput(combined);

      // 2026-10 v4 fix (Tony: "it cuts off after two words. I said
      // 'legit manpower' and it sent 'legit man'"). Removed auto-send
      // on silence completely. The 1.5s timer was firing between
      // natural word pauses and sending half-sentences. New behaviour,
      // matching Claude/ChatGPT/WhatsApp voice:
      //
      //   • Mic stays listening indefinitely until the user taps it
      //     again to stop.
      //   • When they tap stop, the full transcript is left in the
      //     textarea so they can review/edit before sending.
      //   • They tap the ✈ send button themselves (or hit Enter) to
      //     dispatch — which also means a stray word they didn't
      //     intend doesn't just fly out.
      //
      // Chrome's own recognizer auto-stops after ~60s of total silence,
      // so we don't need our own timeout for session termination.
    };
    // 2026-10: waveform now driven by SR's own audio events instead of a
    // competing MediaStream. onspeechstart = user starting to talk,
    // onspeechend = silence detected. Between them we pulse the bars so
    // the user has visual feedback even without a parallel audio analyser.
    rec.onspeechstart = () => setMicLevel(70);
    rec.onsoundstart  = () => setMicLevel(40);
    rec.onspeechend   = () => setMicLevel(10);
    rec.onsoundend    = () => setMicLevel(5);
    rec.onaudiostart  = () => setMicLevel(20);
    rec.onaudioend    = () => setMicLevel(0);

    rec.onerror = (ev: any) => {
      const code = String(ev?.error || "");
      console.warn("[Nanjila][mic] recognition error:", code);
      if (code === "not-allowed" || code === "service-not-allowed") {
        setMicError("Microphone permission was blocked. Enable it in your browser's site settings.");
      } else if (code === "no-speech") {
        setMicError("I didn't hear anything. Make sure your mic is on and speak closer.");
      } else if (code === "audio-capture") {
        setMicError("No audio captured. Check your microphone connection.");
      } else if (code === "network") {
        setMicError("Voice service couldn't reach the internet.");
      } else if (code && code !== "aborted") {
        setMicError(`Mic error: ${code}`);
      }
      stopListening();
    };
    rec.onend = () => {
      stopLevelMeter();
      setListening(false);
    };

    try {
      rec.start();
      setListening(true);
    } catch (err: any) {
      console.warn("[Nanjila][mic] start failed:", err?.message);
      setMicError("Couldn't start voice input. Try again.");
      stopListening();
    }
  }

  // Clean up mic resources on unmount
  useEffect(() => {
    return () => stopLevelMeter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const waLink = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent("Hi Nanjila, I need help with WorkAbroad Hub...")}`;

  // ── 2026-12-07 (Tony): floating-assistant layout ─────────────────────────
  // Closed: a small pill. Open: bottom sheet on phones (site still visible
  // above it), slim docked panel on desktop. Full screen only via the
  // explicit expand button. One close control (no FAB X any more).
  const lastVoiceMsg = [...messages].reverse().find((m) => m.role === "nanjila" && m.audioUrl);
  const lastNanjilaMsg = [...messages].reverse().find((m) => m.role === "nanjila");
  const captionText = (lastNanjilaMsg?.text || "").replace(/\*+/g, "").replace(/\s+/g, " ").trim();
  const showVoiceStage = convo !== "off" || isSpeaking;
  function replayLast() {
    if (!lastVoiceMsg?.audioUrl) return;
    setVoiceBlocked(false);
    void playVoice(lastVoiceMsg.audioUrl, true);
  }
  function closeWidget() {
    if (convo !== "off") endConversation();
    if (listening) stopListening();
    setOpen(false);
  }

  const iconBtn = "flex-shrink-0 w-10 h-10 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60";

  const panelCls = expanded
    ? "fixed inset-0 sm:inset-auto sm:right-6 sm:bottom-6 sm:top-6 sm:w-[min(720px,calc(100vw-48px))] rounded-none sm:rounded-2xl"
    : "fixed inset-x-0 bottom-0 h-[62dvh] max-h-[620px] min-h-[380px] rounded-t-2xl sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[380px] sm:h-[min(600px,calc(100dvh-48px))] sm:max-h-none sm:min-h-0 sm:rounded-2xl";

  return (
    <div ref={containerRef} data-testid="nanjila-chat-widget" data-expanded={expanded ? "1" : "0"}>
      {open && (
        <div
          className={`${panelCls} z-[999] flex flex-col overflow-hidden bg-slate-50 border border-slate-200/80`}
          style={{
            boxShadow: "0 -8px 40px rgba(11,27,51,0.18), 0 12px 48px rgba(11,27,51,0.16)",
            animation: "nanjilaSlideUp 0.22s ease-out",
            ...(consentH > 0 && !expanded ? { bottom: consentH + (isDesktop ? 24 : 0) } : {}),
          }}
          role="dialog"
          aria-label="Nanjila, WorkAbroad Hub assistant"
          data-testid="nanjila-chat-window"
        >
          {/* ── Header ──────────────────────────────────────────────────────── */}
          <div className="flex-shrink-0 bg-[hsl(var(--navy))]">
            {!expanded && (
              <div className="sm:hidden flex justify-center pt-2" aria-hidden="true">
                <span className="block w-10 h-1 rounded-full bg-white/25" />
              </div>
            )}
            <div className="flex items-center gap-2.5 pl-3.5 pr-2 py-2.5">
              <div className="relative flex-shrink-0">
                <img
                  src={nanjilaAvatarUrl}
                  alt="Nanjila"
                  className="w-9 h-9 rounded-full object-cover"
                  style={{
                    border: isSpeaking ? "2px solid #4ade80" : "2px solid rgba(255,255,255,0.25)",
                    boxShadow: isSpeaking ? "0 0 0 4px rgba(74,222,128,0.22)" : "none",
                    transition: "box-shadow 0.4s ease, border-color 0.4s ease",
                  }}
                />
                <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[hsl(var(--navy))]" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="text-white font-semibold text-sm leading-tight">Nanjila</h4>
                <p className="text-[11px] leading-tight mt-0.5 truncate" style={{ color: isSpeaking || convo === "listening" ? "#86efac" : "rgba(255,255,255,0.65)" }} aria-live="polite">
                  {convo === "listening" ? "Listening…" : isSpeaking ? "Speaking…" : convo === "thinking" || loading ? "Thinking…" : greetingLoading ? "Connecting…" : "Online · AI career assistant"}
                </p>
              </div>
              <button
                onClick={() => setMuted(!voiceMuted)}
                className={iconBtn}
                data-testid="nanjila-mute-btn"
                aria-label={voiceMuted ? "Unmute Nanjila" : "Mute Nanjila"}
                aria-pressed={voiceMuted}
                title={voiceMuted ? "Unmute Nanjila" : "Mute Nanjila"}
              >
                {voiceMuted ? (
                  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-current"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zM19 12c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-current"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>
                )}
              </button>
              <button
                onClick={() => setExpanded((v) => !v)}
                className={iconBtn}
                data-testid="nanjila-expand-btn"
                aria-label={expanded ? "Exit full screen" : "Full screen"}
                aria-pressed={expanded}
                title={expanded ? "Exit full screen" : "Full screen"}
              >
                {expanded ? (
                  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
                )}
              </button>
              <button
                onClick={() => setOpen(false)}
                className={iconBtn}
                data-testid="nanjila-minimize-btn"
                aria-label="Minimise chat"
                title="Minimise"
              >
                <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-none stroke-current" strokeWidth="2.2" strokeLinecap="round"><path d="M6 9l6 6 6-6"/></svg>
              </button>
              <button
                onClick={closeWidget}
                className={iconBtn}
                data-testid="nanjila-close-btn"
                aria-label="Close chat"
                title="Close"
              >
                <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-current"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></svg>
              </button>
            </div>
          </div>

          {/* ── Messages area (scrolls inside the panel) ─────────────────────── */}
          <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 min-h-0">
            {greetingLoading && (
              <div className="flex gap-2 mb-3 justify-start">
                <img src={nanjilaAvatarUrl} alt="Nanjila" className="w-7 h-7 rounded-full object-cover flex-shrink-0 mt-auto" />
                <div className="bg-card border border-border/60 shadow-sm rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-2">
                  <SpeakingWaves active />
                  <span className="text-xs text-muted-foreground italic">Nanjila is saying hello…</span>
                </div>
              </div>
            )}

            {messages.map((msg, idx) => (
              <MessageBubble
                key={msg.id}
                msg={msg}
                showAvatar={msg.role === "nanjila" && (idx === 0 || messages[idx - 1]?.role !== "nanjila")}
                onPlayStateChange={setIsSpeaking}
              />
            ))}
            {voiceBlocked && !voiceMuted && lastVoiceMsg && (
              <button
                onClick={() => { setVoiceBlocked(false); playVoice(lastVoiceMsg.audioUrl, true); }}
                className="mb-3 ml-9 text-xs px-3 py-1.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                data-testid="nanjila-tap-to-hear"
              >
                🔊 Tap to hear Nanjila
              </button>
            )}

            {/* Quick actions — fixed phrases with cached audio */}
            {!loading && !greetingLoading && messages.length <= 2 && messages[0]?.id === "greeting" && messages.every((m) => m.role === "nanjila") && (
              <div className="mb-3 sm:ml-9" data-testid="nanjila-intro-chips">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">Quick actions</p>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ["visa", "Check a Visa", "🛂"],
                    ["offer", "Check a Job Offer", "✉️"],
                    ["jobs", "Find Jobs Abroad", "🌍"],
                    ["cv", "CV Services", "📄"],
                  ] as const).map(([key, label, icon]) => (
                    <button
                      key={key}
                      onClick={() => sendIntro(key, label)}
                      className="flex items-center gap-2 text-left text-[13px] font-medium leading-tight px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/60 transition-colors min-w-0"
                      data-testid={`nanjila-intro-${key}`}
                    >
                      <span aria-hidden="true" className="text-base leading-none">{icon}</span>
                      <span className="min-w-0">{label}</span>
                    </button>
                  ))}
                </div>
                {micSupported && (
                  <button
                    onClick={startConversation}
                    className="mt-2 w-full flex items-center justify-center gap-2 text-[13px] font-semibold px-3 py-2.5 rounded-xl bg-[hsl(var(--primary))] text-white hover:opacity-90 transition-opacity"
                    data-testid="nanjila-intro-talk"
                  >
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true"><path d="M12 14a3 3 0 003-3V5a3 3 0 10-6 0v6a3 3 0 003 3zm5-3a5 5 0 01-10 0H5a7 7 0 006 6.92V22h2v-4.08A7 7 0 0019 11h-2z" /></svg>
                    Talk to Nanjila
                  </button>
                )}
              </div>
            )}

            {loading && <TypingIndicator />}
            <div ref={messagesEndRef} />
          </div>

          {/* ── Mic error banner ─────────────────────────────────────────────── */}
          {micError && (
            <div className="flex-shrink-0 bg-red-50 border-t border-red-200 px-3 py-2 flex items-start gap-2">
              <svg viewBox="0 0 24 24" className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5 fill-current"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z" /></svg>
              <p className="text-xs text-red-700 leading-snug flex-1">{micError}</p>
              <button onClick={() => setMicError(null)} className="text-red-400 hover:text-red-600 text-xs font-bold" aria-label="Dismiss">✕</button>
            </div>
          )}

          {/* ── Voice stage: speaking / listening, captions, controls ──────── */}
          {showVoiceStage && (
            <div
              className="flex-shrink-0 border-t border-emerald-200 bg-gradient-to-b from-emerald-50 to-white px-3 pt-2.5 pb-2"
              data-testid="nanjila-convo-bar"
              data-state={convo !== "off" ? convo : "speaking"}
            >
              <div
                className="flex items-start gap-3"
                onClick={() => { if (isSpeaking) stopVoice(); }}
                role={isSpeaking ? "button" : undefined}
                aria-label={isSpeaking ? "Interrupt Nanjila" : undefined}
              >
                <div className="flex items-end gap-0.5 h-6 pt-0.5 flex-shrink-0" aria-hidden="true">
                  {convo === "listening" ? (
                    [0.5, 0.75, 1, 0.75, 0.5].map((f, i) => (
                      <div key={i} className="w-1 rounded-full bg-red-500 transition-all duration-75" style={{ height: `${Math.max(4, Math.min(24, (micLevel * f) / 2))}px` }} />
                    ))
                  ) : isSpeaking ? (
                    <SpeakingWaves active dark />
                  ) : (
                    <div className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse mb-1.5" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-emerald-900">
                    {convo === "listening" ? "Listening… just talk" : convo === "thinking" ? "Nanjila is thinking…" : "Nanjila is speaking"}
                  </p>
                  <p className="text-[12px] leading-snug text-slate-700 line-clamp-2" data-testid="nanjila-voice-caption" aria-live="polite">
                    {convo === "listening"
                      ? (convoHint || "I'll reply when you pause")
                      : isSpeaking
                        ? (captionText || (isIOS() ? "Tap here to interrupt" : "Start talking to interrupt"))
                        : convoHint}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 mt-2">
                <button
                  onClick={() => stopVoice()}
                  disabled={!isSpeaking}
                  className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  data-testid="nanjila-voice-stop"
                >
                  ■ Stop
                </button>
                <button
                  onClick={replayLast}
                  disabled={!lastVoiceMsg || voiceMuted}
                  className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  data-testid="nanjila-voice-replay"
                >
                  ↻ Replay
                </button>
                <button
                  onClick={() => setMuted(!voiceMuted)}
                  className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                  aria-pressed={voiceMuted}
                  data-testid="nanjila-voice-mute"
                >
                  {voiceMuted ? "Unmute" : "Mute"}
                </button>
                {convo !== "off" && (
                  <button
                    onClick={(e) => { e.stopPropagation(); endConversation(); }}
                    className="ml-auto text-[11px] font-semibold px-3 py-1 rounded-full bg-[hsl(var(--navy))] text-white hover:opacity-90"
                    data-testid="nanjila-convo-end"
                  >
                    End voice
                  </button>
                )}
              </div>
            </div>
          )}

          {transcribing && convo === "off" && (
            <div className="flex-shrink-0 bg-emerald-50 border-t border-emerald-200 px-3 py-2 text-xs text-emerald-900" data-testid="nanjila-transcribing">
              Writing down what you said…
            </div>
          )}

          {/* ── Live listening indicator (single voice note) ─────────────────── */}
          {listening && convo === "off" && (
            <div className="flex-shrink-0 bg-red-50 border-t border-red-200 px-3 py-2 flex items-center gap-3">
              <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              <span className="text-xs font-medium text-red-700">Listening…</span>
              <div className="flex items-end gap-0.5 h-5 flex-1" aria-hidden="true">
                {[0.5, 0.75, 0.9, 1.0, 0.9, 0.75, 0.5].map((factor, i) => (
                  <div key={i} className="w-1 rounded-full bg-red-500 transition-all duration-75" style={{ height: `${Math.max(2, (micLevel * factor) / 5)}px` }} />
                ))}
              </div>
              <span className="text-[10px] text-red-600 font-medium whitespace-nowrap">Tap mic to stop</span>
            </div>
          )}

          {/* ── Input area (fixed at the bottom of the panel) ─────────────────── */}
          <div className="flex-shrink-0 border-t border-slate-200 bg-white px-2.5 pt-2" style={{ paddingBottom: "max(8px, env(safe-area-inset-bottom))" }}>
            <div className="flex items-end gap-1.5 min-w-0">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex-shrink-0 w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-slate-500 hover:text-emerald-700 hover:bg-slate-100 transition-colors disabled:opacity-40"
                title="Upload CV (PDF or Word)"
                aria-label="Attach a file"
                data-testid="nanjila-attach-btn"
                disabled={loading || greetingLoading}
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                  <path d="M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z"/>
                </svg>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={handleFileChange}
                className="hidden"
                data-testid="nanjila-file-input"
              />
              <textarea
                ref={inputRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={greetingLoading ? "Nanjila is saying hello…" : "Ask anything…"}
                rows={1}
                disabled={loading || greetingLoading}
                className="flex-1 min-w-0 resize-none bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2 text-[15px] sm:text-sm text-foreground placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 max-h-24 overflow-y-auto"
                style={{ lineHeight: "1.4" }}
                aria-label="Message Nanjila"
                data-testid="nanjila-message-input"
              />
              {micSupported && (
                <button
                  onClick={startConversation}
                  disabled={greetingLoading || (loading && convo === "off")}
                  className={`flex-shrink-0 w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all disabled:opacity-40 ${
                    convo !== "off" ? "bg-emerald-600 text-white" : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                  }`}
                  title={convo !== "off" ? "End conversation" : "Talk to Nanjila — hands-free conversation"}
                  aria-label={convo !== "off" ? "End voice conversation" : "Start voice conversation"}
                  aria-pressed={convo !== "off"}
                  data-testid="nanjila-talk-btn"
                >
                  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current"><path d="M7 10h2v4H7zm4-3h2v10h-2zm4 2h2v6h-2zM3 11h2v2H3zm16 0h2v2h-2z" /></svg>
                </button>
              )}
              {micSupported && (
                <button
                  onClick={toggleMic}
                  disabled={loading || greetingLoading || transcribing || convo !== "off"}
                  className={`flex-shrink-0 w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all disabled:opacity-40 ${
                    listening ? "bg-red-500 text-white animate-pulse" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                  title={listening ? "Tap to stop — then review & tap send" : "Tap to speak — mic stays on until you tap again"}
                  aria-label={listening ? "Stop recording" : "Start voice input"}
                  data-testid="nanjila-mic-btn"
                >
                  {listening ? (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current"><path d="M12 14a3 3 0 003-3V5a3 3 0 10-6 0v6a3 3 0 003 3zm5-3a5 5 0 01-10 0H5a7 7 0 006 6.92V22h2v-4.08A7 7 0 0019 11h-2z" /></svg>
                  )}
                </button>
              )}
              <button
                onClick={() => sendMessage(input)}
                disabled={loading || greetingLoading || !input.trim()}
                className="flex-shrink-0 w-11 h-11 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white bg-[hsl(var(--primary))] hover:opacity-90 transition-all disabled:opacity-40"
                aria-label="Send message"
                data-testid="nanjila-send-btn"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-white"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" /></svg>
              </button>
            </div>
            <div className="flex items-center justify-between mt-1.5 px-1">
              <span className="hidden sm:inline text-[10px] text-slate-400">Shift+Enter for new line</span>
              <a
                href={waLink}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto flex items-center gap-1 text-[10px] text-[#128C7E] hover:underline"
                data-testid="nanjila-whatsapp-link"
              >
                <svg viewBox="0 0 24 24" className="w-3 h-3 fill-current"><path d="M12 2C6.48 2 2 6.48 2 12c0 1.88.53 3.63 1.44 5.12L2 22l5.12-1.44C8.37 21.47 10.12 22 12 22c5.52 0 10-4.48 10-10S17.52 2 12 2z" /></svg>
                Also on WhatsApp
              </a>
            </div>
          </div>
        </div>
      )}

      {/* ── Closed state: small floating pill ─────────────────────────────── */}
      {!open && (
        <button
          onClick={handleFabClick}
          className={`fixed right-3 sm:right-6 z-[999] flex items-center gap-2.5 pl-1.5 pr-4 py-1.5 rounded-full bg-white border border-slate-200 text-left cursor-pointer hover:shadow-xl transition-shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${bouncing ? "nanjila-bounce" : ""}`}
          style={{
            bottom: consentH > 0
              ? `${consentH + 12}px`
              : hasBottomNav ? "calc(76px + env(safe-area-inset-bottom))" : "calc(16px + env(safe-area-inset-bottom))",
            boxShadow: "0 8px 28px rgba(11,27,51,0.18)",
          }}
          aria-label="Chat with Nanjila AI"
          data-testid="nanjila-chat-button"
        >
          <span className="relative flex-shrink-0">
            <img src={nanjilaAvatarUrl} alt="" className="w-10 h-10 rounded-full object-cover" />
            <span className="nanjila-status-dot absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white bg-emerald-500" aria-hidden="true" />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-[11px] text-slate-500">Need help?</span>
            <span className="text-sm font-semibold text-[hsl(var(--navy))]">Ask Nanjila</span>
          </span>
        </button>
      )}

      <style>{`
        @keyframes nanjilaSlideUp {
          from { opacity: 0; transform: translateY(24px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        @keyframes nanjilaTyping {
          0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
          30% { transform: translateY(-6px); opacity: 1; }
        }
        @keyframes nanjilaWave {
          0%   { transform: scaleY(0.4); }
          100% { transform: scaleY(1); }
        }
      `}</style>
    </div>
  );
}
