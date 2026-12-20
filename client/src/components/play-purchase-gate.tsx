/**
 * 2026-12-20 — inside the Google Play app, pages where buying happens show this notice
 * instead (consumption-only app). In a normal browser it renders its children unchanged.
 */
import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { isPlayMode, isPurchaseRoute } from "@/lib/play-mode";

export function PlayPurchaseGate({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  if (!isPlayMode() || !isPurchaseRoute(loc)) return <>{children}</>;
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-6" data-testid="play-purchase-notice">
      <div className="max-w-sm text-center space-y-3">
        <h1 className="text-xl font-semibold">Not available in the app</h1>
        <p className="text-sm text-muted-foreground">
          Purchases aren't available in the app. You can buy on our website, workabroadhub.tech.
        </p>
        <p className="text-sm text-muted-foreground">
          Anything you buy there appears here when you sign in with the same account.
        </p>
        <Link href="/" className="inline-block mt-2 rounded-lg bg-slate-900 px-5 py-2 text-sm text-white">Back to home</Link>
      </div>
    </div>
  );
}
