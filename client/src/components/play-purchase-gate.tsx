/**
 * 2026-12-20 — inside the Google Play app, pages where buying happens show this notice
 * instead (consumption-only app). In a normal browser it renders its children unchanged.
 * 2026-12-21 (Tony): the website name is big, bold and coloured so people actually read it,
 * but it is plain text — NOT a link (Google Play rule for Kenya). The page the user wanted
 * is saved so workabroadhub.tech can offer "Continue" after they sign in there.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { isPlayMode, isPurchaseRoute, recordPurchaseIntent, SITE_NAME } from "@/lib/play-mode";

export function PlayPurchaseGate({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const blocked = isPlayMode() && isPurchaseRoute(loc);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!blocked) return;
    setSaved(false);
    void recordPurchaseIntent(loc + window.location.search).then(setSaved);
  }, [blocked, loc]);
  if (!blocked) return <>{children}</>;
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-6" data-testid="play-purchase-notice" data-play-notice="1">
      <div className="max-w-sm text-center space-y-3">
        <h1 className="text-xl font-bold">Buy this on our website</h1>
        <p className="text-sm text-slate-700">Purchases aren't available in the app. Open your browser and go to:</p>
        <p className="text-3xl font-extrabold text-emerald-700 tracking-wide select-all py-1" data-testid="play-site-name">{SITE_NAME}</p>
        <p className="text-sm text-slate-600">Sign in there with the same account.</p>
        {saved && (
          <p className="text-sm font-semibold text-slate-900" data-testid="play-intent-saved">
            We've saved what you picked — you'll see it waiting there.
          </p>
        )}
        <Link href="/" className="inline-block mt-2 rounded-lg bg-slate-900 px-5 py-2 text-sm text-white">Back to home</Link>
      </div>
    </div>
  );
}
