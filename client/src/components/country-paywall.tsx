/**
 * Country paywall (2026-11-28, Tony): opening any country — its verified job
 * portals and application guides — needs a paid plan. Yearly KES 4,500 is shown
 * FIRST and pre-selected; Monthly KES 1,000 is the alternative the user can pick.
 * The server sends no portal names or guides to free accounts (paywalled:true).
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Lock, Check, ArrowLeft, ShieldCheck } from "lucide-react";
import { checkoutUrl } from "@shared/feature-access";
import { conv, CONV } from "@/lib/conversion-events";

const PLANS = [
  { id: "yearly" as const, name: "Yearly", price: 4500, note: "365 days · every country", perMonth: 375, badge: "Recommended · Best value" },
  { id: "monthly" as const, name: "Monthly", price: 1000, note: "30 days · every country", perMonth: null, badge: null },
];

export function CountryPaywall({ code, name, flag, portalCount, guideCount }: {
  code: string; name: string; flag?: string | null; portalCount?: number; guideCount?: number;
}) {
  const [plan, setPlan] = useState<"yearly" | "monthly">("yearly");
  useEffect(() => { conv(CONV.UPGRADE_VIEW, { feature: "country_pages", trigger: "country_open", country: code }); }, [code]);

  const go = () => {
    conv(CONV.UPGRADE_PLAN, { plan, feature: "country_pages", trigger: "country_open", country: code });
    window.location.href = checkoutUrl("country_pages", plan, `/country/${code}`);
  };

  const portals = portalCount && portalCount > 0 ? `${portalCount} verified job portals` : "Verified job portals";
  return (
    <div className="min-h-screen bg-[#0b0f14] text-white flex items-center justify-center p-4" data-testid="country-paywall">
      <div className="w-full max-w-md">
        <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-white/60 hover:text-white mb-4" data-testid="paywall-back">
          <ArrowLeft className="h-4 w-4" /> Back to destinations
        </Link>
        <div className="rounded-2xl border border-white/10 bg-[#111821] p-6 shadow-xl">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-11 w-11 rounded-xl bg-emerald-500/15 flex items-center justify-center"><Lock className="h-5 w-5 text-emerald-400" /></div>
            <div>
              <h1 className="text-lg font-bold leading-tight !text-white">{flag ? `${flag} ` : ""}Unlock {name}</h1>
              <p className="text-sm !text-white/60">Members-only country access</p>
            </div>
          </div>

          <ul className="space-y-2 mb-5 text-sm text-white/85">
            <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-400 mt-0.5 flex-shrink-0" />{portals} for {name}, checked by our team</li>
            {/* Only promise guides where they exist (13 of 19 countries had none — audit 2026-11-29). */}
            {guideCount && guideCount > 0 ? (
              <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-400 mt-0.5 flex-shrink-0" />{guideCount} step-by-step application guide{guideCount === 1 ? "" : "s"} — visa, documents, salaries</li>
            ) : null}
            <li className="flex gap-2"><Check className="h-4 w-4 text-emerald-400 mt-0.5 flex-shrink-0" />Every other country too, for the whole plan period</li>
          </ul>

          <div className="space-y-2.5 mb-4" role="radiogroup" aria-label="Choose a plan">
            {PLANS.map((p) => {
              const on = plan === p.id;
              return (
                <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => setPlan(p.id)}
                  className={`w-full text-left rounded-xl border-2 px-4 py-3 transition-colors ${on ? "border-emerald-400 bg-emerald-500/10" : "border-white/10 bg-white/[0.03] hover:border-white/25"}`}
                  data-testid={`paywall-plan-${p.id}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold flex items-center gap-2">{p.name}
                        {p.badge && <span className="text-[10px] font-bold uppercase tracking-wide bg-emerald-400 text-[#0b0f14] rounded px-1.5 py-0.5">{p.badge}</span>}
                      </div>
                      <div className="text-xs text-white/60">{p.note}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold">KES {p.price.toLocaleString("en-KE")}</div>
                      {p.perMonth && <div className="text-[11px] text-emerald-300">≈ KES {p.perMonth}/month</div>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <button type="button" onClick={go} className="w-full h-12 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#0b0f14] font-bold" data-testid="paywall-continue">
            Continue — KES {(plan === "yearly" ? 4500 : 1000).toLocaleString("en-KE")}
          </button>
          <p className="mt-3 text-[11px] text-white/50 flex items-start gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
            One payment, no auto-renewal. M-Pesa or card. We don't guarantee employment — you apply directly on the employers' platforms.
          </p>
        </div>
      </div>
    </div>
  );
}
