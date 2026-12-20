/**
 * 2026-12-21 (Tony) — on the WEBSITE (never inside the Play app): if the signed-in user tapped
 * a paid service in the Android app, offer to continue right where they left off.
 */
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { isPlayMode } from "@/lib/play-mode";

interface Intent { path: string; label: string; at: string }

export function ContinuePurchaseBanner() {
  const [loc, navigate] = useLocation();
  const [intent, setIntent] = useState<Intent | null>(null);
  useEffect(() => {
    if (isPlayMode()) return;
    let cancelled = false;
    fetch("/api/purchase-intent/latest", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setIntent(d?.intent ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [loc]);
  if (!intent || isPlayMode() || loc === intent.path.split("?")[0]) return null;
  const close = (how: "continued" | "dismissed") =>
    fetch("/api/purchase-intent/close", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ how }) }).catch(() => {});
  return (
    <div className="sticky top-0 z-40 bg-emerald-700 text-white" data-testid="continue-purchase-banner" role="region" aria-label="Continue where you left off">
      <div className="max-w-5xl mx-auto px-4 py-2.5 flex flex-wrap items-center gap-3 text-sm">
        <span className="flex-1 min-w-[12rem]">Welcome back! You were looking at <strong>{intent.label}</strong> in the app.</span>
        <button
          className="rounded-lg bg-white text-emerald-800 font-semibold px-4 py-1.5"
          onClick={() => { void close("continued"); setIntent(null); navigate(intent.path); }}
          data-testid="continue-purchase-go"
        >
          Continue
        </button>
        <button className="text-white/80 underline" onClick={() => { void close("dismissed"); setIntent(null); }} data-testid="continue-purchase-dismiss" aria-label="Dismiss">
          Not now
        </button>
      </div>
    </div>
  );
}
