import { useState, useEffect, useCallback, useRef } from "react";
import { safeReturnPath } from "@shared/feature-access";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, CheckCircle, Loader2, Shield, Square, CheckSquare, PhoneCall, RefreshCw, AlertCircle, Copy, Info, Star } from "lucide-react";
import { Link } from "wouter";
import { apiRequest, getQueryFn, fetchCsrfToken } from "@/lib/queryClient";
import { StkReadyModal } from "@/components/stk-ready-modal";
import { fireSuccessConfetti } from "@/lib/confetti";
import type { UserSubscription } from "@shared/schema";
import { trackPaymentStarted, trackPaymentCompleted, trackServerEvent } from "@/lib/analytics";
import { formatPhone } from "@/lib/phone";
import { PRO_FEATURES, CHECKOUT_HEADLINE_FEATURES } from "@/lib/plan-features";
// 2026-06: Kenyan-friendly M-Pesa failure card with Paybill 4153025 escape hatch.
// Wired into onError below so every STK push failure surfaces a clear next-step
// + always-visible manual-pay instructions, not a toast that disappears in 5s.
import { MpesaErrorCard, type MpesaError } from "@/components/mpesa-error-card";
// 2026-06: always-on Paybill 4153025 option shown alongside STK push so
// users who don't trust the prompt can pay manually. Founder ask: lift the
// 46% M-Pesa success rate to 70%+ by showing both paths as co-equal.
import { MpesaPaybillOption } from "@/components/mpesa-paybill-option";
import {
  applyReferralCode,
  getUserReferralProfile,
  REFERRAL_DISCOUNT_PCT,
} from "@/lib/firebase-referrals";

const PAYBILL_NUMBER = "4153025";

const MAX_POLL_DURATION_MS = 60000;

type PayMethod = "mpesa" | "paypal";

interface PaymentOptions {
  recommended: PayMethod;
  available: PayMethod[];
  country: string;
  countryName: string;
  fromHistory: boolean;
  alternativeOnFailure: PayMethod;
}

interface AlternativeSuggestion {
  alternative: PayMethod;
  message: string;
}

interface PayPalConfig {
  enabled: boolean;
  clientId: string | null;
  mode: "sandbox" | "live" | null;
  flatFeeKes?: number;
  flatFeeUsd?: string;
}

// Facebook / Instagram / TikTok and other in-app browsers often block the
// PayPal popup, so the full-page checkout is offered first there.
const IN_APP_BROWSER = typeof navigator !== "undefined" &&
  /FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|Snapchat|; wv\)|WhatsApp/i.test(navigator.userAgent || "");

const makeMpesaLabel = (amount: number) => ({
  label: "Pay with M-Pesa 🇰🇪",
  sublabel: `KES ${amount.toLocaleString()} · Safaricom STK Push`,
  icon: <span className="text-green-600 font-bold text-xs tracking-tight">M-PESA</span>,
});

interface Plan {
  planId: string;
  planName: string;
  price: number;
  features?: string[];
}

export default function Payment() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();

  const [phoneNumber, setPhoneNumber] = useState("");
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const paymentIdRef = useRef<string | null>(null);
  useEffect(() => { paymentIdRef.current = paymentId; }, [paymentId]);
  const [isPolling, setIsPolling] = useState(false);
  const [pollStartTime, setPollStartTime] = useState<number | null>(null);
  const [manualTxCode, setManualTxCode] = useState("");
  const [manualConfirmed, setManualConfirmed] = useState(false);
  const [showManualPaybill, setShowManualPaybill] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [timedOut, setTimedOut] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [activatedPlanId, setActivatedPlanId] = useState<string | null>(null);
  const [mpesaReceipt, setMpesaReceipt] = useState<string | null>(null);
  const [refCode, setRefCode] = useState<string | null>(null);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [selectedMethod, setSelectedMethod] = useState<PayMethod | null>(null);
  const [showFailover, setShowFailover] = useState(false);
  // 2026-06: structured M-Pesa error from /api/payments/initiate. Drives the
  // <MpesaErrorCard /> rendered at the top of the form on failure.
  const [mpesaError, setMpesaError] = useState<MpesaError | null>(null);
  const [paypalScriptReady, setPaypalScriptReady] = useState(false);
  const [paypalButtonRendered, setPaypalButtonRendered] = useState(false);
  const [paypalPending, setPaypalPending] = useState(false);
  const paypalPaymentIdRef = useRef<string | null>(null);
  const [receiptInput, setReceiptInput] = useState("");
  const [receiptPhone, setReceiptPhone] = useState("");
  const [showReceiptForm, setShowReceiptForm] = useState(false);
  const [receiptVerified, setReceiptVerified] = useState(false);
  const [pendingSecondsLeft, setPendingSecondsLeft] = useState(0);
  const [cancelledByUser, setCancelledByUser] = useState(false);
  const [resendUnlockSeconds, setResendUnlockSeconds] = useState(0);

  const [referralInput, setReferralInput] = useState("");
  const [referralApplying, setReferralApplying] = useState(false);
  const [referralApplied, setReferralApplied] = useState(false);
  const [referralError, setReferralError] = useState<string | null>(null);

  const urlPlanId = new URLSearchParams(window.location.search).get("plan");
  // 2026-11: job-unlock checkout (?only=1&return=/kazi-karibu/job/…) sends the
  // user straight back to the job they wanted after paying. Same-site paths only.
  const urlReturn = new URLSearchParams(window.location.search).get("return");
  const jobUnlockOnly = new URLSearchParams(window.location.search).get("only") === "1" && urlPlanId === "monthly";
  // Any same-site page except auth/payment pages (shared rule — no open redirects).
  // Navigation only: access on return is re-checked by the server, and the plan is
  // activated solely by the verified M-Pesa/PayPal callback, never by this page.
  const successDest = safeReturnPath(urlReturn) ?? "/dashboard";
  // 2026-07: honor ?method=mpesa|paypal from /pricing branded buttons
  const urlMethod = new URLSearchParams(window.location.search).get("method");

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const ref = urlParams.get("ref") || localStorage.getItem("ref");
    if (ref) {
      setRefCode(ref);
      localStorage.setItem("ref", ref);
    }
  }, []);

  // Auto-load any Firebase referral discount already applied to this user
  useEffect(() => {
    if (!user?.id) return;
    getUserReferralProfile(user.id)
      .then((profile) => {
        if (profile.discount >= REFERRAL_DISCOUNT_PCT) {
          setReferralApplied(true);
        }
      })
      .catch(console.error);
  }, [user?.id]);

  const handleApplyReferralCode = async () => {
    if (!user?.id) return;
    const code = referralInput.trim().toUpperCase();
    if (!code) return;
    setReferralApplying(true);
    setReferralError(null);
    const result = await applyReferralCode(code, user.id);
    setReferralApplying(false);
    if (result.ok) {
      setReferralApplied(true);
      setReferralInput("");
      toast({
        title: "Referral code applied! 🎉",
        description: basePaymentAmount
          ? `You got ${REFERRAL_DISCOUNT_PCT}% off — KES ${Math.round(basePaymentAmount * (1 - REFERRAL_DISCOUNT_PCT / 100)).toLocaleString()} total.`
          : `You got ${REFERRAL_DISCOUNT_PCT}% off your upgrade!`,
      });
    } else {
      const msg: Record<string, string> = {
        not_found: "That code doesn't exist. Double-check and try again.",
        expired: "This code has reached its maximum uses.",
        self_referral: "You can't use your own referral code.",
        already_used: "You've already applied a referral code.",
        transaction_aborted: "Code was used up by someone else just now. Try another.",
      };
      setReferralError(msg[result.reason] ?? "Could not apply code. Please try again.");
    }
  };

  const { data: plans } = useQuery<Plan[]>({
    queryKey: ["/api/plans"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 10 * 60 * 1000,
  });

  // Fetch payment options FIRST so paymentOptions.country is in scope before
  // we reference it in the price-resolution query below. Previously this was
  // declared further down — which worked in dev (no minification) but blew up
  // in production with a TDZ error: "Cannot access 'K' before initialization".
  const { data: paymentOptions, isLoading: optionsLoading } = useQuery<PaymentOptions>({
    queryKey: ["/api/payments/options"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 5 * 60 * 1000,
  });

  // Effective planId — "pro_referral" tells the pricing engine to apply the 20% referral discount.
  // Must be defined before the /api/price query so the query key is correct from the start.
  const effectivePlanId = referralApplied && urlPlanId === "pro" ? "pro_referral" : (urlPlanId ?? "pro");

  // Resolve the canonical price via the pricing engine.
  // Re-fetches automatically when effectivePlanId or country changes (e.g. referral applied, country detected).
  // Applies country PPP adjustments and referral/promo discounts — no hardcoded amounts.
  const { data: resolvedPrice, isLoading: priceLoading } = useQuery<{
    finalPrice: number;
    basePrice: number;
    countryPrice: number;
    discountType: string | null;
    discountValue: number;
    appliedPromo: string | null;
  } | null>({
    queryKey: ["/api/price", effectivePlanId, paymentOptions?.country],
    queryFn: async () => {
      const res = await fetch("/api/price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: effectivePlanId,
          country: paymentOptions?.country,
        }),
      });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: !!effectivePlanId,
    staleTime: 30_000,
  });

  // Amount is always derived from the pricing engine — never hardcoded.
  //
  // 2026-09 EMERGENCY (Tony's KES 1000 report): if /api/price fails
  // (network glitch, plans not seeded, brief upstream 400), paymentAmount
  // stayed at 0, priceReady stayed false forever, every click of Pay just
  // toasted "Loading price..." — user was stuck. Server-side resolvePrice
  // is still authoritative when the STK fires, so a client fallback to
  // the canonical prices is safe: worst case, we display the canonical
  // amount, and the server corrects it on submit.
  const CANONICAL_PRICE_FALLBACK: Record<string, number> = {
    trial:   99,
    monthly: 1000,
    pro:     4500,
    yearly:  4500,
    pro_referral: 3600,
  };
  const canonicalFallback = CANONICAL_PRICE_FALLBACK[effectivePlanId] ?? 0;
  const paymentAmount: number = resolvedPrice?.finalPrice ?? canonicalFallback;
  const basePaymentAmount: number | null = resolvedPrice?.basePrice ?? (canonicalFallback || null);
  const priceReady = paymentAmount > 0;

  // selectedPlan — referenced later in JSX/toasts but was never declared.
  // Derive from the plans query + URL plan id (or "pro" default).
  const selectedPlan: Plan | null =
    (plans ?? []).find((p) => p.planId === (urlPlanId ?? "pro")) ?? null;

  const { data: paypalConfig } = useQuery<PayPalConfig>({
    queryKey: ["/api/paypal/config"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 10 * 60 * 1000,
  });

  // Check for an in-flight STK push so we can block duplicate requests.
  const { data: pendingPayment, refetch: refetchPending } = useQuery<{
    hasPending: boolean;
    paymentId?: string;
    expiresAt?: string;
  }>({
    queryKey: ["/api/payments/pending"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 0,
    refetchInterval: 10_000,
    enabled: !!user,
  });

  // Countdown timer showing how many seconds until the pending STK expires.
  useEffect(() => {
    if (!pendingPayment?.hasPending || !pendingPayment.expiresAt) {
      setPendingSecondsLeft(0);
      return;
    }
    const update = () => {
      const secs = Math.max(0, Math.ceil((new Date(pendingPayment.expiresAt!).getTime() - Date.now()) / 1000));
      setPendingSecondsLeft(secs);
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [pendingPayment]);

  // Load PayPal JS SDK when method is selected and config is ready
  useEffect(() => {
    if (!paypalConfig?.enabled || !paypalConfig.clientId) return;
    if (document.getElementById("paypal-sdk")) {
      setPaypalScriptReady(true);
      return;
    }
    const script = document.createElement("script");
    script.id = "paypal-sdk";
    script.src = `https://www.paypal.com/sdk/js?client-id=${paypalConfig.clientId}&currency=USD&intent=capture`;
    script.async = true;
    script.onload = () => setPaypalScriptReady(true);
    document.body.appendChild(script);
  }, [paypalConfig]);

  // 2026-11 (payment audit): these were plain objects re-created each render,
  // so the PayPal button (rendered once) kept the values from its FIRST
  // render — if PayPal's script loaded before the price, every click failed
  // with "Plan price not yet loaded". Real refs, updated every render.
  const paymentAmountRef = useRef(paymentAmount);
  paymentAmountRef.current = paymentAmount;
  const priceReadyRef = useRef(priceReady);
  priceReadyRef.current = priceReady;
  const effectivePlanIdRef = useRef(effectivePlanId);
  effectivePlanIdRef.current = effectivePlanId;

  // 2026-08 (Tony): PayPal is charged as a flat fee for FULL portal access,
  // not per-item. Mirrors PAYPAL_FLAT_FEE_KES on the server (server always
  // wins if these drift). Users see the flat rate up-front so there are no
  // checkout-page surprises.
  const PAYPAL_FLAT_FEE_KES = 4500;
  const PAYPAL_FLAT_FEE_USD = Math.max(1, Math.round(PAYPAL_FLAT_FEE_KES / 130 * 100) / 100);

  const METHOD_LABELS: Record<string, { label: string; sublabel: string; icon: React.ReactNode }> = {
    mpesa: makeMpesaLabel(paymentAmount),
    paypal: {
      label: "Pay with PayPal 🌍  ·  Full portal access",
      sublabel: `Flat KES ${PAYPAL_FLAT_FEE_KES.toLocaleString()} (~$${PAYPAL_FLAT_FEE_USD.toFixed(2)} USD)  ·  Unlocks every service`,
      icon: <span className="text-primary font-bold text-xs tracking-tight">PAY<span className="text-blue-400">PAL</span></span>,
    },
  };

  // (paymentOptions query moved to top of component to avoid TDZ — see above)

  // Set selectedMethod: URL-param wins, then paymentOptions recommendation.
  // /pricing's branded M-Pesa/PayPal buttons pass ?method=... — respect that
  // choice instead of overwriting with the IP-based auto-recommendation.
  useEffect(() => {
    if (!selectedMethod && (urlMethod === "mpesa" || urlMethod === "paypal")) {
      setSelectedMethod(urlMethod as PayMethod);
      return;
    }
    if (paymentOptions?.recommended && !selectedMethod) {
      setSelectedMethod(paymentOptions.recommended);
    }
  }, [paymentOptions, selectedMethod, urlMethod]);

  const { data: subscription } = useQuery<UserSubscription | null>({
    queryKey: ["/api/subscription"],
    queryFn: getQueryFn({ on401: "returnNull" }),
  });

  useEffect(() => {
    if (subscription?.status === "active") navigate(successDest);
  }, [subscription, navigate]);

  const pollEndpoint = urlPlanId
    ? `/api/subscriptions/poll/${paymentId}`
    : `/api/payments/${paymentId}/status`;

  const { data: paymentStatus } = useQuery<{ status: string; receipt?: string | null; planId?: string | null }>({
    queryKey: urlPlanId ? ["/api/subscriptions/poll", paymentId] : ["/api/payments", paymentId, "status"],
    queryFn: () => fetch(pollEndpoint, { credentials: "include" }).then((r) => r.json()),
    enabled: !!paymentId && isPolling,
    refetchInterval: 2000,
  });

  // ── Step 8: Failover suggestion ─────────────────────────────────────────────
  const { data: alternative } = useQuery<AlternativeSuggestion>({
    queryKey: ["/api/payments/suggest-alternative", { failedMethod: selectedMethod, country: paymentOptions?.country }],
    queryFn: () =>
      fetch(
        `/api/payments/suggest-alternative?failedMethod=${selectedMethod}&country=${paymentOptions?.country || "KE"}`,
      ).then((r) => r.json()),
    enabled: showFailover && !!selectedMethod,
  });

  useEffect(() => {
    if (paymentStatus?.status === "success") {
      setIsPolling(false);
      setPollStartTime(null);
      setPaymentSuccess(true);
      if (paymentStatus.receipt) setMpesaReceipt(paymentStatus.receipt);

      // Store the activated plan for the success screen
      const planId = paymentStatus.planId ?? urlPlanId ?? null;
      if (planId) setActivatedPlanId(planId);

      fireSuccessConfetti();
      trackPaymentCompleted(paymentAmount, "mpesa");
      trackServerEvent("payment_success", { amount: paymentAmount, method: "mpesa" });

      // Refresh plan + services so gated features unlock in the UI
      queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/services"] });
      queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });

      // 2026-06 BUGFIX: Stamp a recent-payment flag in localStorage so any
      // gate component (Apply button, paywall modals, etc.) can defensively
      // assume the user is paid for the next 5 minutes — even if a stale
      // /api/user/plan response transiently says "free" while the callback
      // is still propagating. Server has matching renewal-protection logic
      // in getUserPlan, but this gives the client immediate optimism so
      // the UX doesn't flicker.
      try {
        localStorage.setItem("wah:recent-payment", JSON.stringify({
          ts: Date.now(),
          planId: planId,
          amount: paymentAmount,
        }));
      } catch { /* localStorage might be disabled — non-fatal */ }

      // Refetch the plan a few more times over the next 90 seconds to catch
      // any callback that took longer than usual. Each retry forces a fresh
      // network call (not cached). Stops as soon as the tier changes off "free".
      const refetchSchedule = [5_000, 15_000, 30_000, 60_000, 90_000];
      refetchSchedule.forEach((delay) => {
        setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
          queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
        }, delay);
      });

      const planLabel = planId
        ? planId.charAt(0).toUpperCase() + planId.slice(1)
        : selectedPlan?.planName ?? "Your";
      toast({
        title: `Payment Successful ✅`,
        description: `Your ${planLabel} plan is now active. All features are unlocked.`,
      });

      if (refCode && phoneNumber) {
        apiRequest("POST", "/api/referrals", {
          refCode,
          referredPhone: phoneNumber,
          paymentAmount: paymentAmount,
          commission: Math.round(paymentAmount * 0.10),
        }).then(() => localStorage.removeItem("ref")).catch(console.error);
      }

      setTimeout(() => navigate(successDest), 3000);
    }
  }, [paymentStatus, navigate, toast, queryClient, refCode, phoneNumber]);

  // ── Real-time WebSocket: instant plan activation signal ──────────────────
  // Opens a /ws/user connection when a payment is in-flight OR on the timeout
  // screen. The server calls notifyUserPlanActivated() right after DB commit,
  // including from the orphan recovery path, so this fires instantly.
  useEffect(() => {
    if ((!isPolling && !timedOut) || !user?.id || paymentSuccess) return;

    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/user`);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "identify", userId: user.id }));
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === "plan_activated") {
          setIsPolling(false);
          setPollStartTime(null);
          setPaymentSuccess(true);
          if (msg.planId) setActivatedPlanId(msg.planId);
          fireSuccessConfetti();
          trackPaymentCompleted(paymentAmount, "mpesa");
          trackServerEvent("payment_success", { amount: paymentAmount, method: "mpesa" });
          queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
          queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
          queryClient.invalidateQueries({ queryKey: ["/api/user/services"] });
          queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
          queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
          const planLabel = msg.planId
            ? msg.planId.charAt(0).toUpperCase() + msg.planId.slice(1)
            : selectedPlan?.planName ?? "Your";
          toast({
            title: `Payment Successful ✅`,
            description: `Your ${planLabel} plan is now active. All features are unlocked.`,
          });
          setTimeout(() => navigate(successDest), 3000);
        } else if (msg.type === "payment_failed") {
          // Safaricom sent back a failure — show the retry screen immediately
          // instead of waiting for the 30-second STK recovery poller.
          setIsPolling(false);
          setPollStartTime(null);
          setTimedOut(true);
          setShowFailover(true);
          setShowManualPaybill(true);
          if (msg.isCancelledByUser) setCancelledByUser(true);
        }
      } catch (_e) { /* ignore malformed messages */ }
    };

    ws.onerror = () => { /* non-fatal — polling handles fallback */ };

    return () => { ws.close(); };
  }, [isPolling, timedOut, user?.id, paymentSuccess]);

  // ── Background poll on timeout screen ────────────────────────────────────
  // When the user is on the timeout/failover screen and a paymentId exists,
  // silently poll every 5 seconds for up to 90 seconds. This catches server-side
  // auto-retries (orphan recovery) that succeed AFTER the frontend gave up.
  useEffect(() => {
    if (!timedOut || !paymentId || paymentSuccess || !urlPlanId) return;
    let attempts = 0;
    const MAX_ATTEMPTS = 18; // 18 × 5s = 90 seconds
    const id = setInterval(async () => {
      attempts++;
      if (attempts > MAX_ATTEMPTS) { clearInterval(id); return; }
      try {
        const res = await fetch(`/api/subscriptions/poll/${paymentId}`, { credentials: "include" });
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === "success") {
          clearInterval(id);
          setPaymentSuccess(true);
          setTimedOut(false);
          setShowFailover(false);
          if (data.receipt) setMpesaReceipt(data.receipt);
          const planId = data.planId ?? urlPlanId ?? null;
          if (planId) setActivatedPlanId(planId);
          fireSuccessConfetti();
          trackPaymentCompleted(paymentAmount, "mpesa");
          queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
          queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
          queryClient.invalidateQueries({ queryKey: ["/api/user/services"] });
          queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
          queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
          const planLabel = planId ? planId.charAt(0).toUpperCase() + planId.slice(1) : "Your";
          toast({ title: "Payment Successful ✅", description: `Your ${planLabel} plan is now active. All features are unlocked.` });
          setTimeout(() => navigate(successDest), 3000);
        }
      } catch { /* ignore — WS is the primary mechanism */ }
    }, 5000);
    return () => clearInterval(id);
  }, [timedOut, paymentId, paymentSuccess]);

  // Called automatically when the 60-second countdown reaches zero.
  // 1. Stops polling and shows the failover card.
  // 2. Attempts a last-chance STK Query to recover a payment the user already confirmed.
  // 3. If Safaricom doesn't confirm success, marks the DB payment as failed so it can be retried.
  const handleTimerExpire = useCallback(async () => {
    setIsPolling(false);
    setPollStartTime(null);
    setTimedOut(true);
    setShowFailover(true);
    setShowManualPaybill(true);

    const pid = paymentIdRef.current;
    if (!pid) return;

    // Last-chance STK Query — recovers real payments where callback was delayed
    try {
      const qRes = await apiRequest("POST", "/api/payments/query", { paymentId: pid });
      const qData = await qRes.json();

      if (qData.status === "completed") {
        // Payment actually went through — activate the plan
        setPaymentSuccess(true);
        setTimedOut(false);
        setShowFailover(false);
        queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
        queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
        queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
        queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
        fireSuccessConfetti();
        toast({ title: "Payment Confirmed ✅", description: qData.receipt ? `Receipt: ${qData.receipt} — your plan is now active.` : "Your plan is now active." });
        setTimeout(() => navigate(successDest), 3000);
        return; // Don't mark as failed
      }
    } catch {
      // STK Query unavailable — still proceed to mark as failed
    }

    // No confirmation from Safaricom — mark DB payment as failed
    apiRequest("POST", `/api/payments/${pid}/timeout`, {}).catch(() => {});
  }, [queryClient, navigate, toast]);

  // Countdown timer + timeout logic
  useEffect(() => {
    if (!isPolling || !pollStartTime) return;
    const ticker = setInterval(() => {
      const elapsed = Date.now() - pollStartTime;
      const remaining = Math.max(0, Math.ceil((MAX_POLL_DURATION_MS - elapsed) / 1000));
      setSecondsLeft(remaining);
      if (elapsed >= MAX_POLL_DURATION_MS) {
        handleTimerExpire();
      }
    }, 500);
    return () => clearInterval(ticker);
  }, [isPolling, pollStartTime, handleTimerExpire]);

  // Resend-unlock delay — "Resend Prompt" is hidden for the first 18 seconds.
  // This stops users reflexively tapping resend before the first prompt even arrives.
  useEffect(() => {
    if (!isPolling || !pollStartTime) {
      setResendUnlockSeconds(0);
      return;
    }
    setResendUnlockSeconds(18);
    const ticker = setInterval(() => {
      const elapsed = Math.floor((Date.now() - pollStartTime) / 1000);
      const remaining = Math.max(0, 18 - elapsed);
      setResendUnlockSeconds(remaining);
      if (remaining === 0) clearInterval(ticker);
    }, 1000);
    return () => clearInterval(ticker);
  }, [isPolling, pollStartTime]);

  // ── Step 7: Track method selection ──────────────────────────────────────────
  const trackSelection = useCallback((method: PayMethod) => {
    apiRequest("POST", "/api/payments/track-selection", {
      paymentMethod: method,
      country: paymentOptions?.country,
    }).catch(() => {});
  }, [paymentOptions]);

  const handleMethodSelect = (method: PayMethod) => {
    setSelectedMethod(method);
    trackSelection(method);
  };

  // 2026-08 (Tony's payment-failure audit): pre-STK Get Ready gate — same
  // pattern as components/upgrade-modal.tsx. Captures the pending payload
  // so the modal's onConfirmed can fire the actual mutation.
  const [readyOpen, setReadyOpen] = useState(false);
  const [readyPayload, setReadyPayload] = useState<any>(null);
  const openReadyThen = (payload: any) => { setReadyPayload(payload); setReadyOpen(true); };

  const paymentMutation = useMutation({
    mutationFn: async (data: { method: string; phoneNumber?: string; serviceOrderId?: string }) => {
      // If the user arrived from /services/order/:slug, the orderId is in the
      // URL — thread it through so the payment pipeline can trigger AI gen
      // for the unified service-order flow once the payment succeeds.
      const urlOrder = new URLSearchParams(window.location.search).get("order");
      if (urlOrder) data.serviceOrderId = urlOrder;

      if (urlPlanId) {
        const response = await apiRequest("POST", "/api/subscriptions/upgrade", {
          planId: effectivePlanId,
          phoneNumber: data.phoneNumber,
        });
        return response;
      }
      const response = await apiRequest("POST", "/api/payments/initiate", data);

      // 2026-07 CRITICAL BUGFIX: the row-first refactor split /api/payments/initiate
      // (creates the pending row) from /api/mpesa/stk (actually pushes the prompt to
      // Safaricom). Without this second call the user's phone never rings and the
      // status poll below waits forever. Confirmed root cause of "Waiting for
      // confirmation…" reported by clients on CV Fix Lite and the main /payment page.
      if (data?.method === "mpesa" || data?.method === undefined) {
        const paymentId = (response as any)?.paymentId ?? (response as any)?.checkoutRequestId;
        if (paymentId) {
          try {
            const stkRes = await apiRequest("POST", "/api/mpesa/stk", { checkoutRequestId: paymentId });
            const stkData: any = stkRes;
            const safaricomId = stkData?.checkoutRequestId ?? stkData?.CheckoutRequestID;
            if (safaricomId && safaricomId !== paymentId) {
              (response as any).checkoutRequestId = safaricomId;
            }
          } catch (stkErr) {
            // Bubble up so the error card renders — pending row is already there
            // but no STK reached the user, so we must not silently start polling.
            throw stkErr;
          }
        }
      }
      return response;
    },
    onSuccess: (data: any) => {
      setPaymentId(data.paymentId);
      setIsPolling(true);
      setTimedOut(false);
      setShowFailover(false);
      setSecondsLeft(60);
      setPollStartTime(Date.now());
      // Clear any previous M-Pesa error card — new attempt is in flight.
      setMpesaError(null);
    },
    onError: (error: any) => {
      // 403 with verificationRequired — server says we need to verify email + phone first
      if (error?.status === 403 && /verify|verification/i.test(error?.message ?? "")) {
        toast({
          title: "Verify your account first",
          description: "We need to confirm your email and phone before processing payments. Redirecting…",
        });
        setTimeout(() => navigate("/account/verify"), 1500);
        return;
      }
      // 409 = duplicate STK push blocked by the server — refetch pending and inform user
      if (error?.status === 409 || error?.message?.includes("pending")) {
        refetchPending();
        toast({
          title: "Payment Already In Progress",
          description: "Complete your previous M-Pesa payment first. Check your phone for the prompt.",
          variant: "destructive",
        });
        return;
      }
      // 2026-09 (mbuguisa fix, /payment page parity with upgrade-modal):
      // 403 TRIAL_ALREADY_USED — user is trying to buy the KES 99 trial
      // a second time. Instead of the generic 'Payment Failed' toast
      // (which they dismiss and re-try), send them straight to the
      // Monthly plan on this same page. URL rewrites to ?plan=monthly
      // so the entire page re-renders with the correct price/label.
      const errCode = (error?.body?.code ?? error?.code ?? "").toString();
      const errMsg = (error?.body?.message ?? error?.message ?? "").toString();
      if (errCode === "TRIAL_ALREADY_USED" || errMsg.includes("one-time offer")) {
        toast({
          title: "You've already used your KES 99 trial",
          description: "Switching you to the Monthly plan (KES 1,000 · 30 days) — much cheaper per day than paying KES 99 daily.",
          duration: 6000,
        });
        // Hard nav so the /api/price query re-fires with the new plan.
        // freemium-ok: user already tapped Pay on this checkout; keep their return link.
        setTimeout(() => { const u = new URL(window.location.href); u.searchParams.set("plan", "monthly"); window.location.href = u.pathname + u.search; }, 800);
        return;
      }
      // 2026-06: surface the structured Kenyan-friendly M-Pesa error from
      // the server (title / nextStep / paybillFallback) via the rich card
      // instead of a 5-second toast. The card stays on screen until the
      // user retries or dismisses, so they always see how to pay manually.
      const body = error?.body ?? {};
      if (body && (body.paybillFallback || body.nextStep || body.title || body.darajaCode)) {
        setMpesaError({
          title:          body.title,
          message:        body.message || error?.message,
          error:          body.error,
          nextStep:       body.nextStep,
          retrySafe:      body.retrySafe,
          offerPaybill:   body.offerPaybill ?? true,
          badPhone:       body.badPhone,
          darajaCode:     body.darajaCode,
          paybillFallback: body.paybillFallback,
        });
      }
      setShowFailover(true);
      setShowManualPaybill(true);
      toast({
        title: "Payment Failed",
        description: error.message || "Something went wrong. Please try again.",
        variant: "destructive",
      });
    },
  });

  const manualConfirmMutation = useMutation({
    mutationFn: async (txCode: string) => {
      if (!paymentId) throw new Error("No payment reference. Please try sending the M-Pesa prompt first.");
      return apiRequest("POST", `/api/payments/${paymentId}/manual-confirm`, { transactionCode: txCode });
    },
    onSuccess: () => {
      setManualConfirmed(true);
      toast({
        title: "Payment Submitted",
        description: "We received your M-Pesa reference. We'll confirm within 30 minutes.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Submission Failed",
        description: error.message || "Could not submit your reference. Please contact support.",
        variant: "destructive",
      });
    },
  });

  const verifyReceiptMutation = useMutation({
    mutationFn: async ({ receipt, planId, phone }: { receipt: string; planId: string; phone: string }) => {
      const res = await apiRequest("POST", "/api/mpesa/verify-receipt", { receipt, planId, phone });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.message || "Verification failed");
      }
      return res.json();
    },
    onSuccess: (data: any) => {
      // 2026-10: receipts are now checked against Safaricom's own record.
      // If it hasn't arrived yet the server queues it (202) — no access yet.
      if (data?.pendingReview) {
        toast({ title: "Payment code received", description: data?.message || "We'll activate your plan as soon as Safaricom confirms it." });
        return;
      }
      const plan = data?.plan || urlPlanId || null;
      if (plan) setActivatedPlanId(plan);
      setReceiptVerified(true);
      setPaymentSuccess(true);
      fireSuccessConfetti();
      queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
      queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
      const planLabel = plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : "Your";
      toast({ title: "Payment Successful ✅", description: `Your ${planLabel} plan is now active. All features are unlocked.` });
      setTimeout(() => navigate(successDest), 3000);
    },
    onError: (error: Error) => {
      toast({ title: "Verification Failed", description: error.message, variant: "destructive" });
    },
  });

  // Clean STK retry — cancels the old payment, gets a fresh CheckoutRequestID.
  const retryMutation = useMutation({
    mutationFn: async (oldPaymentId: string) => {
      const res = await apiRequest("POST", `/api/payments/${oldPaymentId}/stk-retry`, {});
      const data = await res.json();
      if (!res.ok) throw Object.assign(new Error(data.message || "Retry failed"), { status: res.status });
      return data as { success: boolean; paymentId: string; checkoutRequestId?: string; message: string };
    },
    onSuccess: (data) => {
      // Switch polling to the new payment ID — old CheckoutRequestID is discarded
      setPaymentId(data.paymentId);
      setIsPolling(true);
      setTimedOut(false);
      setShowFailover(false);
      setShowManualPaybill(false);
      setSecondsLeft(60);
      setPollStartTime(Date.now());
      refetchPending();
      toast({ title: "Prompt Resent", description: "Check your phone for the new M-Pesa PIN request." });
    },
    onError: (error: any) => {
      // Phone missing → fall back to fresh payment form so user can re-enter
      if (error?.status === 400) {
        setPaymentId(null);
        setIsPolling(false);
        setTimedOut(false);
        setShowFailover(false);
        toast({ title: "Please Re-enter Phone", description: error.message, variant: "destructive" });
        return;
      }
      setShowFailover(true);
      setShowManualPaybill(true);
      toast({ title: "Retry Failed", description: error.message || "Could not resend prompt. Try again.", variant: "destructive" });
    },
  });

  // STK Query — asks Safaricom directly if the payment went through.
  // Recovers stuck payments where the callback was never delivered.
  const queryPaymentMutation = useMutation({
    mutationFn: async () => {
      const body: any = {};
      if (paymentId) body.paymentId = paymentId;
      const res = await apiRequest("POST", "/api/payments/query", body);
      const data = await res.json();
      if (!res.ok) throw Object.assign(new Error(data.message || "Query failed"), { status: res.status });
      return data as { status: string; recovered?: boolean; receipt?: string; plan?: string; expiresAt?: string; resultCode?: number; message: string };
    },
    onSuccess: (data) => {
      if (data.status === "completed") {
        setPaymentSuccess(true);
        setIsPolling(false);
        setTimedOut(false);
        setShowFailover(false);
        fireSuccessConfetti();
        queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
        queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
        queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
        queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
        toast({ title: "Payment Confirmed ✅", description: data.receipt ? `Receipt: ${data.receipt} — your plan is now active.` : "Your plan is now active." });
        setTimeout(() => navigate(successDest), 3000);
      } else if (data.status === "failed") {
        setIsPolling(false);
        setShowFailover(true);
        toast({ title: "Payment Failed", description: data.message || "The payment was not completed. Please try again.", variant: "destructive" });
      } else {
        // Still pending
        toast({ title: "Still Processing", description: data.message || "M-Pesa hasn't confirmed yet. Wait a moment and try again." });
      }
    },
    onError: (error: any) => {
      if (error?.status === 502) {
        toast({ title: "Safaricom Unreachable", description: "Could not contact Safaricom. Check your connection and try again.", variant: "destructive" });
      } else if (error?.status === 400) {
        toast({ title: "No STK Request Found", description: "No active M-Pesa prompt to check. Please start a new payment.", variant: "destructive" });
      } else {
        toast({ title: "Status Check Failed", description: error.message || "Could not verify payment status.", variant: "destructive" });
      }
    },
  });

  const handleMpesaPayment = useCallback(() => {
    if (!priceReady) {
      toast({ title: "Loading price…", description: "Plan price is still loading. Please wait a moment.", variant: "destructive" });
      return;
    }
    if (!phoneNumber.replace(/\s+/g, "").match(/^(?:254|\+254|0)?[71]\d{8}$/)) {
      toast({
        title: "Invalid Phone Number",
        description: "Enter a valid Safaricom number: 07XXXXXXXX, 01XXXXXXXX, or +254XXXXXXXXX",
        variant: "destructive",
      });
      return;
    }
    // Block if user already has a live STK push in flight (different from the one being tracked)
    if (pendingPayment?.hasPending && pendingPayment.paymentId !== paymentId) {
      toast({
        title: "Payment Already In Progress",
        description: `Complete your previous M-Pesa payment first. It expires in ${pendingSecondsLeft > 0 ? `${pendingSecondsLeft}s` : "a moment"}.`,
        variant: "destructive",
      });
      return;
    }
    trackPaymentStarted(paymentAmount, "mpesa");
    trackServerEvent("click_pay", { amount: paymentAmount, method: "mpesa" });
    // 2026-06: clear any previous M-Pesa error card before re-attempting.
    setMpesaError(null);
    openReadyThen({ method: "mpesa", phoneNumber });
  }, [phoneNumber, paymentMutation, toast, pendingPayment, pendingSecondsLeft, paymentId, priceReady, basePaymentAmount]);

  const handleRetry = () => {
    setManualTxCode("");
    setManualConfirmed(false);
    setCancelledByUser(false);
    if (paymentId) {
      // Has an existing payment — cancel it cleanly and issue a fresh STK
      retryMutation.mutate(paymentId);
    } else {
      // No payment yet — just kick off a fresh initiation
      setTimedOut(false);
      setShowFailover(false);
      setShowManualPaybill(false);
      handleMpesaPayment();
    }
  };

  const switchToAlternative = () => {
    if (alternative?.alternative) {
      handleMethodSelect(alternative.alternative);
      setTimedOut(false);
      setShowFailover(false);
      setShowManualPaybill(false);
      setManualTxCode("");
      setManualConfirmed(false);
    }
  };

  const isRetrying = retryMutation.isPending;
  const isProcessing = paymentMutation.isPending || isPolling;
  // Job-unlock checkout is M-Pesa KES 1,000 only — PayPal here is a flat
  // KES 4,500 full-portal fee, which is exactly the option Tony doesn't want shown.
  const effectiveMethod = (jobUnlockOnly ? "mpesa" : (selectedMethod ?? paymentOptions?.recommended ?? "mpesa")) as PayMethod;

  // Update the paymentAmountRef on every render so PayPal callbacks get the fresh value
  paymentAmountRef.current = paymentAmount;

  // ── PayPal full-page checkout (2026-11) ──────────────────────────────────────
  // The popup button never completed a single payment in 75 days — much of
  // the traffic is in-app browsers that block popups. This sends the whole
  // tab to PayPal; PayPal returns to this page with ?paypalReturn=1&token=…
  // and the server captures + verifies exactly like the popup flow. If the
  // buyer never comes back, the server's PayPal recovery poller still
  // captures the approved order.
  const [paypalRedirecting, setPaypalRedirecting] = useState(false);

  const onPayPalCaptured = useCallback((result: any) => {
    const plan = result.planActivated || urlPlanId || "pro";
    setActivatedPlanId(plan);
    setPaymentSuccess(true);
    fireSuccessConfetti();
    trackPaymentCompleted(paymentAmountRef.current, "paypal" as any);
    queryClient.invalidateQueries({ queryKey: ["/api/subscription"] });
    queryClient.invalidateQueries({ queryKey: ["/api/user/plan"] });
    queryClient.invalidateQueries({ queryKey: ["/api/user/services"] });
    queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
    queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
    const planLabel = plan.charAt(0).toUpperCase() + plan.slice(1);
    toast({
      title: `Payment Successful ✅`,
      description: result.transactionId
        ? `Your ${planLabel} plan is now active. PayPal Ref: ${result.transactionId}`
        : `Your ${planLabel} plan is now active.`,
    });
    setTimeout(() => navigate(successDest), 3000);
  }, [urlPlanId, toast, navigate]); // eslint-disable-line react-hooks/exhaustive-deps

  // Returns true when the capture response was handled (pending / error).
  const handlePayPalNonSuccess = (res: Response, result: any): boolean => {
    if (result?.code === "PAYPAL_CAPTURE_PENDING") {
      toast({ title: "Payment received — PayPal is still processing it", description: result.message, duration: 15000 });
      return true;
    }
    if (result?.code === "PAYPAL_ALREADY_PAID") {
      toast({ title: "Already paid", description: result.message });
      setTimeout(() => navigate(successDest), 2000);
      return true;
    }
    if (!res.ok) throw new Error(result?.message || "We couldn't confirm the PayPal payment yet.");
    return false;
  };

  const payWithPayPalRedirect = useCallback(async () => {
    if (!priceReadyRef.current) {
      toast({ title: "One moment", description: "The price is still loading — please tap again.", variant: "destructive" });
      return;
    }
    setPaypalRedirecting(true);
    try {
      const csrfToken = await fetchCsrfToken();
      const here = new URL(window.location.href);
      ["paypalReturn", "paypalCancel", "token", "PayerID", "pid"].forEach((k) => here.searchParams.delete(k));
      const res = await fetch("/api/paypal/create-order", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({
          amount: paymentAmountRef.current,
          description: "WorkAbroad Hub — Career Consultation",
          serviceId: `plan_${effectivePlanIdRef.current}`,
          refCode: refCode || undefined,
          returnUrl: here.toString(),
          cancelUrl: here.toString(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not start PayPal. Please try again.");
      if (!data.approvalUrl) throw new Error("PayPal didn't return a checkout page. Please try again.");
      window.location.href = data.approvalUrl;
    } catch (err: any) {
      toast({ title: "PayPal error", description: err?.message ?? "Could not start PayPal.", variant: "destructive" });
      setPaypalRedirecting(false);
    }
  }, [refCode, toast]);

  // Return from PayPal's page: capture once, then clean the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const clean = () => {
      const u = new URL(window.location.href);
      ["paypalReturn", "paypalCancel", "token", "PayerID", "pid"].forEach((k) => u.searchParams.delete(k));
      window.history.replaceState({}, "", u.pathname + u.search);
    };
    if (params.get("paypalCancel") === "1") {
      clean();
      toast({ title: "Payment cancelled", description: "You weren't charged. You can try PayPal again or pay by M-Pesa." });
      return;
    }
    if (params.get("paypalReturn") !== "1") return;
    const orderId = params.get("token");
    const pid = params.get("pid");
    if (!orderId) { clean(); return; }
    const onceKey = `paypal-captured:${orderId}`;
    try { if (sessionStorage.getItem(onceKey)) { clean(); return; } sessionStorage.setItem(onceKey, "1"); } catch { /* ignore */ }
    clean();
    setPaypalPending(true);
    (async () => {
      try {
        const csrfToken = await fetchCsrfToken();
        const res = await fetch("/api/paypal/capture-order", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({ paypalOrderId: orderId, paymentId: pid || undefined }),
        });
        const result = await res.json().catch(() => ({}));
        if (result?.code === "PAYPAL_DECLINED" && result?.retryUrl) {
          toast({ title: "Card declined", description: "Your bank declined that card. Taking you back to PayPal to choose another card or your PayPal balance…", variant: "destructive" });
          setTimeout(() => { window.location.href = result.retryUrl; }, 1500);
          return;
        }
        if (handlePayPalNonSuccess(res, result)) return;
        onPayPalCaptured(result);
      } catch (err: any) {
        toast({
          title: "Checking your PayPal payment",
          description: `${err?.message ?? "We couldn't confirm it yet."} If PayPal took the money, your plan activates automatically within a few minutes — don't pay again.`,
          variant: "destructive",
          duration: 15000,
        });
      } finally {
        setPaypalPending(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── PayPal button renderer ───────────────────────────────────────────────────
  // Runs whenever method switches to "paypal" or the SDK loads
  useEffect(() => {
    if (effectiveMethod !== "paypal" || !paypalScriptReady) return;
    const container = document.getElementById("paypal-button-container");
    if (!container) return;
    // Clear previous render
    container.innerHTML = "";
    setPaypalButtonRendered(false);

    const win = window as any;
    if (!win.paypal) return;

    win.paypal.Buttons({
      style: { layout: "vertical", color: "blue", shape: "rect", label: "pay" },
      createOrder: async () => {
        if (!priceReadyRef.current) throw new Error("Plan price not yet loaded. Please try again.");
        const csrfToken = await fetchCsrfToken();
        const serviceId = `plan_${effectivePlanIdRef.current}`;
        const res = await fetch("/api/paypal/create-order", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({
            amount: paymentAmountRef.current,
            description: "WorkAbroad Hub — Career Consultation",
            serviceId,
            refCode: refCode || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "PayPal order failed");
        // Store the DB paymentId so we can pass it to capture for instant unlock
        paypalPaymentIdRef.current = data.paymentId || null;
        return data.paypalOrderId;
      },
      onApprove: async (data: any, actions: any) => {
        setPaypalPending(true);
        try {
          const csrfToken = await fetchCsrfToken();
          const res = await fetch("/api/paypal/capture-order", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
            body: JSON.stringify({
              paypalOrderId: data.orderID,
              paymentId: paypalPaymentIdRef.current,
            }),
          });
          const result = await res.json();
          // Card declined: PayPal's recommended recovery is to reopen the
          // same order so the buyer can pick another card or their balance.
          if (result?.code === "PAYPAL_DECLINED" && actions?.restart) {
            toast({ title: "Card declined", description: "Your bank declined that card. Choose another card or your PayPal balance.", variant: "destructive" });
            return actions.restart();
          }
          if (handlePayPalNonSuccess(res, result)) return;
          onPayPalCaptured(result);
        } catch (err: any) {
          toast({ title: "Payment Failed", description: err.message, variant: "destructive" });
        } finally {
          setPaypalPending(false);
        }
      },
      onError: (err: any) => {
        toast({ title: "PayPal Error", description: err?.message ?? "PayPal encountered an error.", variant: "destructive" });
      },
      onCancel: () => {
        toast({ title: "Payment Cancelled", description: "You cancelled the PayPal payment." });
      },
    })
      .render("#paypal-button-container")
      .then(() => setPaypalButtonRendered(true))
      .catch(() => {});
  }, [effectiveMethod, paypalScriptReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Step 6: Payment method selector ─────────────────────────────────────────
  const renderMethodSelector = () => {
    const methods = paymentOptions?.available ?? ["mpesa"];
    const recommended = paymentOptions?.recommended ?? "mpesa";
    if (methods.length <= 1 || jobUnlockOnly) return null;

    return (
      <div className="space-y-2" role="radiogroup" aria-label="Choose payment method">
        <p className="text-sm font-medium text-foreground/80 dark:text-gray-300">
          Choose payment method:
        </p>
        {methods.map((method) => {
          const isSelected = effectiveMethod === method;
          const isRecommended = recommended === method;
          const info = METHOD_LABELS[method] ?? METHOD_LABELS.mpesa;

          return (
            <button
              key={method}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => handleMethodSelect(method as PayMethod)}
              data-testid={`button-select-${method}`}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border-2 transition-all text-left ${
                isSelected
                  ? "border-green-500 bg-green-50 dark:bg-green-900/20"
                  : "border-border dark:border-gray-700 bg-card dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600"
              }`}
            >
              <div className={`flex items-center justify-center h-9 w-9 rounded-full shrink-0 ${
                isSelected ? "bg-green-100 dark:bg-green-800" : "bg-secondary dark:bg-gray-700"
              }`}>
                {info.icon}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`font-semibold text-sm ${isSelected ? "text-green-700 dark:text-green-300" : "text-foreground dark:text-gray-200"}`}>
                    {info.label}
                  </span>
                  {isRecommended && (
                    <span
                      className="inline-flex items-center gap-1 bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-xs px-2 py-0.5 rounded-full font-medium"
                      data-testid={`badge-recommended-${method}`}
                    >
                      <Star className="h-3 w-3 fill-amber-500 text-amber-500" aria-hidden="true" />
                      {paymentOptions?.fromHistory ? "Your usual method" : "Recommended"}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground dark:text-gray-400 mt-0.5 truncate">{info.sublabel}</p>
              </div>
              {isSelected && (
                <CheckCircle className="h-5 w-5 text-green-500 shrink-0" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>
    );
  };

  // ── Step 8: Failover suggestion banner ───────────────────────────────────────
  const renderFailoverBanner = () => {
    if (!showFailover || !alternative) return null;
    return (
      <div
        className="mt-3 bg-primary/5 dark:bg-blue-900/20 border border-primary/20 dark:border-blue-800 rounded-lg p-3 text-sm text-primary dark:text-slate-300"
        role="alert"
        data-testid="section-failover-suggestion"
      >
        <p className="font-semibold mb-1">Having trouble?</p>
        <p className="text-xs leading-relaxed mb-2">{alternative.message}</p>
        <button
          type="button"
          onClick={switchToAlternative}
          className="text-xs font-semibold text-primary dark:text-blue-300 underline hover:no-underline"
          data-testid="button-switch-alternative"
        >
          Switch to {METHOD_LABELS[alternative.alternative]?.label ?? alternative.alternative} instead
        </button>
      </div>
    );
  };

  // ── Manual PayBill fallback ────────────────────────────────────────────────
  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    toast({ title: `${label} copied`, description: text });
  };

  // 2026-10: the C2B matcher recognises the 8-char payment code and the
  // customer's own email. Never show a generic word ("CONSULT" used to be the
  // fallback and those payments could not be linked to anyone automatically).
  const accountRef = paymentId ? paymentId.substring(0, 8).toUpperCase() : ((user as any)?.email || "your email address");

  const renderManualPaybillBox = () => {
    if (!showManualPaybill) return null;

    if (manualConfirmed) {
      return (
        <div
          className="mt-4 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-xl p-4 text-sm"
          data-testid="section-manual-payment-confirmed"
          role="status"
        >
          <div className="flex items-center gap-2 mb-1">
            <CheckCircle className="h-5 w-5 text-green-600 shrink-0" />
            <p className="font-semibold text-green-800 dark:text-green-300">Reference submitted!</p>
          </div>
          <p className="text-green-700 dark:text-green-400 text-xs leading-relaxed">
            We'll verify your M-Pesa payment and confirm your consultation within 30 minutes during business hours (Mon–Fri 8am–6pm EAT). Check your WhatsApp for updates.
          </p>
        </div>
      );
    }

    return (
      <div
        className="mt-4 border border-orange-200 dark:border-orange-800 rounded-xl overflow-hidden"
        data-testid="section-manual-paybill"
      >
        <div className="bg-orange-50 dark:bg-orange-900/20 px-4 py-3 border-b border-orange-200 dark:border-orange-800">
          <p className="font-semibold text-orange-800 dark:text-orange-300 text-sm flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0" />
            Pay manually via M-Pesa PayBill
          </p>
          <p className="text-xs text-orange-700 dark:text-orange-400 mt-0.5">
            If the automatic prompt didn't work, you can pay directly from your M-Pesa menu.
          </p>
        </div>

        <div className="bg-card dark:bg-gray-900 px-4 py-3 space-y-3">
          {/* PayBill steps */}
          <ol className="text-xs text-foreground/80 dark:text-gray-300 space-y-1.5 list-decimal list-inside leading-relaxed">
            <li>Go to <strong>M-Pesa</strong> → <strong>Lipa na M-Pesa</strong> → <strong>Pay Bill</strong></li>
            <li>Enter Business Number: <strong className="font-mono text-orange-700 dark:text-orange-400">{PAYBILL_NUMBER}</strong></li>
            <li>Enter Account Number: <strong className="font-mono text-orange-700 dark:text-orange-400">{accountRef}</strong></li>
            <li>Enter Amount: <strong>KES {paymentAmount.toLocaleString()}</strong></li>
            <li>Enter your M-Pesa PIN and confirm</li>
          </ol>

          {/* Copy buttons */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => copyToClipboard(PAYBILL_NUMBER, "PayBill number")}
              className="flex items-center justify-center gap-1.5 text-xs border border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-300 rounded-lg py-2 hover:bg-orange-100 dark:hover:bg-orange-900/40 transition-colors"
              data-testid="button-copy-paybill"
            >
              <Copy className="h-3.5 w-3.5" /> Copy {PAYBILL_NUMBER}
            </button>
            <button
              type="button"
              onClick={() => copyToClipboard(accountRef, "Account reference")}
              className="flex items-center justify-center gap-1.5 text-xs border border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-300 rounded-lg py-2 hover:bg-orange-100 dark:hover:bg-orange-900/40 transition-colors"
              data-testid="button-copy-account-ref"
            >
              <Copy className="h-3.5 w-3.5" /> Copy {accountRef}
            </button>
          </div>

          {/* Transaction code submission */}
          <div className="pt-1 border-t border-border/60 dark:border-gray-800">
            <p className="text-xs font-medium text-foreground/80 dark:text-gray-300 mb-1.5">
              After paying, enter your M-Pesa confirmation code:
            </p>
            <div className="flex gap-2">
              <Input
                value={manualTxCode}
                onChange={e => setManualTxCode(e.target.value.toUpperCase())}
                placeholder="e.g. NXX123456789"
                className="font-mono text-sm h-9 flex-1"
                maxLength={15}
                data-testid="input-manual-tx-code"
              />
              <button
                type="button"
                onClick={() => manualConfirmMutation.mutate(manualTxCode)}
                disabled={manualTxCode.length < 8 || manualConfirmMutation.isPending}
                className="flex items-center gap-1.5 px-3 text-xs font-semibold bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
                data-testid="button-submit-manual-tx"
              >
                {manualConfirmMutation.isPending
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  : "Submit"}
              </button>
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
              Your code is in the SMS M-Pesa sends after payment (e.g. <span className="font-mono">NXX123456789</span>)
            </p>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      className="min-h-screen flex items-center bg-secondary dark:bg-gray-900 px-4 py-8 pb-bottom-nav"
      aria-labelledby="payment-heading"
    >
      <div className="w-full max-w-md mx-auto">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground dark:text-gray-400 hover:text-foreground dark:hover:text-gray-100 mb-6"
          aria-label="Go back to home page"
          data-testid="link-back-home"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to home
        </Link>

        {/* 2026-06: rich M-Pesa failure card. Mounted ABOVE the payment form
            so it's the first thing a user sees after an STK push fails.
            Includes a Retry button when the failure was retry-safe, and an
            always-visible Paybill 4153025 manual-pay box with copy-to-clipboard
            for every value. Hides itself on the success state and when the
            user starts a new attempt. */}
        {mpesaError && !paymentSuccess && (
          <div className="mb-4">
            <MpesaErrorCard
              error={mpesaError}
              onRetry={() => {
                setMpesaError(null);
                if (phoneNumber) {
                  // 2026-08 audit: prior retry referenced two undefined
                  // variables (urlServiceId / urlServiceName) which threw
                  // ReferenceError the moment a user clicked "Try again"
                  // on the MpesaErrorCard. Match the initial payMpesa()
                  // shape at line 848 exactly.
                  openReadyThen({
                    method: "mpesa",
                    phoneNumber,
                    ...(refCode ? { refCode } : {}),
                  } as any);
                }
              }}
              onFixPhone={() => {
                setMpesaError(null);
                // Scroll to the phone input so they can edit it
                document.querySelector('[data-testid="input-phone-number"]')?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            />
          </div>
        )}

        <Card className="bg-card dark:bg-gray-800 rounded-xl shadow-lg overflow-hidden">
          <CardContent className="p-6 space-y-6">

            {/* ── Success state ── */}
            {paymentSuccess ? (
              <div
                className="text-center py-8 space-y-5"
                role="status"
                aria-live="polite"
                data-testid="section-payment-success"
              >
                {/* Success icon */}
                <div className="relative mx-auto h-20 w-20">
                  <div className="h-20 w-20 bg-green-100 dark:bg-green-900/40 rounded-full flex items-center justify-center">
                    <CheckCircle className="h-12 w-12 text-green-600" />
                  </div>
                </div>

                {/* Headline */}
                <div>
                  <h2 className="text-2xl font-bold text-green-600 dark:text-green-400">Payment Successful!</h2>
                  {activatedPlanId ? (
                    <p className="text-base font-semibold text-foreground dark:text-gray-100 mt-1">
                      Your account is now upgraded to{" "}
                      <span className={`${activatedPlanId === "pro" ? "text-amber-600 dark:text-amber-400" : "text-primary dark:text-blue-400"}`}>
                        {activatedPlanId.charAt(0).toUpperCase() + activatedPlanId.slice(1)} Plan
                      </span>
                    </p>
                  ) : (
                    <p className="text-base font-semibold text-foreground dark:text-gray-100 mt-1">
                      Your account is now upgraded
                    </p>
                  )}
                </div>

                {/* Details */}
                <p className="text-sm text-muted-foreground dark:text-gray-400" data-testid="text-success-message">
                  All features are now unlocked. Redirecting you to the dashboard…
                </p>

                {/* Receipt */}
                {mpesaReceipt && (
                  <div
                    className="inline-flex items-center gap-2 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg px-4 py-2 mx-auto"
                    data-testid="text-mpesa-receipt"
                  >
                    <CheckCircle className="h-4 w-4 text-green-600 shrink-0" />
                    <span className="text-sm text-green-800 dark:text-green-300">
                      M-Pesa receipt: <strong className="font-mono tracking-wide">{mpesaReceipt}</strong>
                    </span>
                  </div>
                )}

                {/* Manual go-to-dashboard button (in case auto-redirect is slow) */}
                <button
                  onClick={() => navigate(successDest)}
                  className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white py-3 rounded-xl font-semibold transition-colors"
                  data-testid="button-go-to-dashboard"
                >
                  <CheckCircle className="h-4 w-4" />
                  Go to Dashboard
                </button>
              </div>

            /* ── Timeout / Cancelled state ── */
            ) : timedOut ? (
              <div
                className="text-center py-6 space-y-4"
                role="alert"
                aria-live="assertive"
                data-testid="section-payment-timeout"
              >
                <div className={`h-14 w-14 rounded-full flex items-center justify-center mx-auto ${cancelledByUser ? "bg-red-100" : "bg-amber-100"}`}>
                  <AlertCircle className={`h-8 w-8 ${cancelledByUser ? "text-red-600" : "text-amber-600"}`} />
                </div>
                <h2 className="text-xl font-bold text-foreground dark:text-gray-100">
                  {cancelledByUser ? "Payment Cancelled" : "No response received"}
                </h2>
                <p className="text-sm text-muted-foreground dark:text-gray-400 leading-relaxed">
                  {cancelledByUser
                    ? "You cancelled the M-Pesa PIN prompt. That's okay — tap below to send a new prompt and try again."
                    : "The M-Pesa prompt may still be on its way, or it may have expired. Check your M-Pesa messages — if you received a confirmation, your payment went through."}
                </p>
                <div className="flex flex-col gap-3 pt-2">
                  <button
                    onClick={handleRetry}
                    disabled={paymentMutation.isPending || isRetrying || queryPaymentMutation.isPending}
                    className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white py-3 rounded-xl font-semibold transition-colors"
                    data-testid="button-retry-payment"
                  >
                    {(paymentMutation.isPending || isRetrying) ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                    {isRetrying ? "Sending New Prompt…" : "Resend M-Pesa Prompt"}
                  </button>

                  {/* STK Query — check Safaricom directly if the callback was missed */}
                  {paymentId && (
                    <button
                      onClick={() => queryPaymentMutation.mutate()}
                      disabled={queryPaymentMutation.isPending || isRetrying || paymentMutation.isPending}
                      className="w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:opacity-60 text-white py-3 rounded-xl font-semibold transition-colors"
                      data-testid="button-check-payment-status"
                    >
                      {queryPaymentMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                      {queryPaymentMutation.isPending ? "Checking with Safaricom…" : "Check Payment Status"}
                    </button>
                  )}

                  {/* Receipt verification fallback */}
                  {urlPlanId && !showReceiptForm && (
                    <button
                      onClick={() => setShowReceiptForm(true)}
                      className="w-full text-sm text-green-700 dark:text-green-400 border border-green-300 dark:border-green-700 rounded-xl py-2.5 hover:bg-green-50 dark:hover:bg-green-900/20 transition-colors"
                      data-testid="button-show-receipt-form"
                    >
                      Already paid? Enter your M-Pesa receipt
                    </button>
                  )}

                  {urlPlanId && showReceiptForm && (
                    <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-xl p-4 space-y-3 text-left">
                      <p className="text-sm font-semibold text-green-900 dark:text-green-100">
                        Enter your M-Pesa receipt to unlock access
                      </p>
                      <p className="text-xs text-green-700 dark:text-green-300">
                        Find it in your M-Pesa SMS — it looks like "QHJ8QKXYZ" (10–12 letters and numbers)
                      </p>
                      <Input
                        value={receiptInput}
                        onChange={e => setReceiptInput(e.target.value.toUpperCase().replace(/\s+/g, ""))}
                        placeholder="e.g. QHJ8QKXYZ12"
                        className="font-mono uppercase text-sm"
                        maxLength={20}
                        data-testid="input-mpesa-receipt"
                      />
                      <Input
                        value={receiptPhone}
                        onChange={e => setReceiptPhone(formatPhone(e.target.value))}
                        placeholder="Phone that paid (07XXXXXXXX)"
                        className="text-sm"
                        data-testid="input-receipt-phone"
                      />
                      <button
                        onClick={() => {
                          if (!receiptInput || receiptInput.length < 8) {
                            toast({ title: "Invalid receipt", description: "Enter the receipt from your M-Pesa SMS", variant: "destructive" });
                            return;
                          }
                          if (!receiptPhone) {
                            toast({ title: "Phone required", description: "Enter the phone number that made the payment", variant: "destructive" });
                            return;
                          }
                          verifyReceiptMutation.mutate({ receipt: receiptInput, planId: urlPlanId, phone: receiptPhone });
                        }}
                        disabled={verifyReceiptMutation.isPending}
                        className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white py-2.5 rounded-lg font-semibold text-sm transition-colors"
                        data-testid="button-verify-receipt"
                      >
                        {verifyReceiptMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                        Verify & Start Consultation
                      </button>
                    </div>
                  )}

                  {/* Step 8: Failover suggestion */}
                  {renderFailoverBanner()}
                  {/* Manual PayBill fallback */}
                  {renderManualPaybillBox()}
                  <Link
                    href="/"
                    className="text-sm text-muted-foreground dark:text-gray-400 underline text-center"
                    data-testid="link-home-from-timeout"
                  >
                    Back to home
                  </Link>
                </div>
              </div>

            /* ── Processing / waiting for PIN ── */
            ) : isProcessing ? (
              <div
                className="text-center py-6 space-y-4"
                role="status"
                aria-live="polite"
                aria-busy="true"
                data-testid="section-payment-processing"
              >
                {/* Pulsing phone icon */}
                <div className="relative h-20 w-20 mx-auto">
                  <div className="absolute inset-0 rounded-full bg-green-100 dark:bg-green-900/30 animate-ping opacity-40" />
                  <div className="relative h-20 w-20 bg-green-100 dark:bg-green-900/40 rounded-full flex items-center justify-center">
                    <PhoneCall className="h-9 w-9 text-green-600" />
                  </div>
                </div>

                <div>
                  <h2 className="text-xl font-bold text-foreground dark:text-gray-100">M-Pesa Prompt Sent!</h2>
                  <p className="text-sm text-muted-foreground dark:text-gray-400 mt-1">
                    Sent to <span className="font-semibold text-foreground/80 dark:text-gray-300">{phoneNumber}</span>
                  </p>
                </div>

                {/* ⚠️ Critical instruction — most prominent element */}
                <div className="bg-amber-50 dark:bg-amber-900/20 border-2 border-amber-400 dark:border-amber-600 rounded-xl p-4 text-left">
                  <p className="font-bold text-amber-900 dark:text-amber-200 text-sm flex items-center gap-2 mb-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    Action required on your phone
                  </p>
                  <ol className="space-y-2">
                    <li className="flex items-start gap-2 text-sm text-amber-800 dark:text-amber-300">
                      <span className="flex items-center justify-center bg-amber-400 dark:bg-amber-600 text-white rounded-full h-5 w-5 text-xs font-bold shrink-0 mt-0.5">1</span>
                      <span>A <strong>pop-up from M-Pesa</strong> will appear on your phone screen</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm text-amber-800 dark:text-amber-300">
                      <span className="flex items-center justify-center bg-amber-400 dark:bg-amber-600 text-white rounded-full h-5 w-5 text-xs font-bold shrink-0 mt-0.5">2</span>
                      <span><strong>Enter your M-Pesa PIN</strong> — do not press Cancel</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm text-amber-800 dark:text-amber-300">
                      <span className="flex items-center justify-center bg-amber-400 dark:bg-amber-600 text-white rounded-full h-5 w-5 text-xs font-bold shrink-0 mt-0.5">3</span>
                      <span>Wait for the <strong>M-Pesa confirmation SMS</strong> — your access will unlock automatically</span>
                    </li>
                  </ol>
                </div>

                {/* Countdown ring */}
                <div className="flex flex-col items-center gap-1" aria-live="polite">
                  <div className="relative h-16 w-16">
                    <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                      <circle cx="32" cy="32" r="28" fill="none" stroke="currentColor" strokeWidth="4" className="text-gray-200 dark:text-gray-700" />
                      <circle
                        cx="32" cy="32" r="28"
                        fill="none" stroke="currentColor" strokeWidth="4"
                        strokeDasharray={`${2 * Math.PI * 28}`}
                        strokeDashoffset={`${2 * Math.PI * 28 * (1 - secondsLeft / 60)}`}
                        strokeLinecap="round"
                        className="text-green-500 transition-all duration-500"
                      />
                    </svg>
                    <span className="absolute inset-0 flex items-center justify-center text-lg font-bold text-foreground dark:text-gray-100">
                      {secondsLeft}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground dark:text-gray-400">seconds to enter your PIN</p>
                </div>

                {/* Action buttons */}
                <div className="w-full space-y-2 pt-1">
                  {/* Check status — available immediately once we have a paymentId */}
                  {paymentId && (
                    <button
                      onClick={() => queryPaymentMutation.mutate()}
                      disabled={queryPaymentMutation.isPending || isRetrying}
                      className="w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:opacity-60 text-white py-2.5 rounded-xl font-semibold text-sm transition-colors"
                      data-testid="button-check-payment-status-polling"
                    >
                      {queryPaymentMutation.isPending
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <CheckCircle className="h-4 w-4" />}
                      {queryPaymentMutation.isPending ? "Checking with Safaricom…" : "I already entered my PIN"}
                    </button>
                  )}

                  {/* Resend prompt — locked for first 18s to stop impulse taps */}
                  {resendUnlockSeconds > 0 ? (
                    <div
                      className="w-full flex items-center justify-center gap-2 border border-border dark:border-gray-700 text-gray-400 dark:text-gray-600 py-2.5 rounded-xl text-sm cursor-not-allowed select-none"
                      data-testid="button-retry-payment-polling-locked"
                      aria-disabled="true"
                    >
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Resend available in {resendUnlockSeconds}s
                    </div>
                  ) : (
                    <button
                      onClick={handleRetry}
                      disabled={isRetrying || queryPaymentMutation.isPending}
                      className="w-full flex items-center justify-center gap-2 border border-border dark:border-gray-600 text-foreground/80 dark:text-gray-300 hover:bg-accent dark:hover:bg-gray-800 disabled:opacity-60 py-2.5 rounded-xl font-medium text-sm transition-colors"
                      data-testid="button-retry-payment-polling"
                    >
                      {isRetrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                      {isRetrying ? "Sending New Prompt…" : "Didn't get a prompt? Resend"}
                    </button>
                  )}
                </div>
              </div>

            /* ── Payment form ── */
            ) : (
              <div className="space-y-5">
                <div>
                  <h2 id="payment-heading" className="text-2xl font-bold mb-2">
                    {selectedPlan ? `${selectedPlan.planName} Plan` : "Premium Access"}
                  </h2>
                  <p className="text-muted-foreground dark:text-gray-400 mb-3">
                    Pay{" "}
                    {referralApplied && (
                      <span className="line-through opacity-50 text-sm mr-1">KES {(basePaymentAmount ?? 0).toLocaleString()}</span>
                    )}
                    <strong className={referralApplied ? "text-green-600 dark:text-green-400" : "text-foreground"}>
                      KES {paymentAmount.toLocaleString()}
                    </strong>
                    {referralApplied && (
                      <span className="ml-1.5 text-xs font-semibold bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 px-1.5 py-0.5 rounded-full">
                        {REFERRAL_DISCOUNT_PCT}% off
                      </span>
                    )}{" "}
                    {selectedPlan ? `to activate ${selectedPlan.planName} plan.` : "to unlock full career consultation access."}
                  </p>

                  <div
                    className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-3 text-xs text-amber-800 dark:text-amber-200 mb-3"
                    data-testid="text-payment-disclaimer"
                  >
                    <p className="font-semibold mb-1">Important:</p>
                    <p className="leading-relaxed">
                      This fee covers a professional career consultation service — 1-on-1 WhatsApp session, document preparation assistance, and verified resources. We do not guarantee employment, visa approval, or job placement.
                    </p>
                  </div>

                  <div
                    className="bg-primary/5 dark:bg-blue-900/20 rounded-lg p-3 text-sm space-y-1 mb-3"
                    role="list"
                    aria-label="What's included"
                  >
                    <p className="font-semibold text-primary dark:text-slate-200">What you unlock:</p>
                    <ul className="text-primary dark:text-slate-300 space-y-1">
                      {[...CHECKOUT_HEADLINE_FEATURES, ...PRO_FEATURES].map((item) => (
                        <li key={item} className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-green-600 flex-shrink-0" aria-hidden="true" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* ── Referral code input ── */}
                {!referralApplied ? (
                  <div className="rounded-lg border border-dashed border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/20 p-3">
                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 mb-2">
                      Have a referral code? Get {REFERRAL_DISCOUNT_PCT}% off
                    </p>
                    <div className="flex gap-2">
                      <Input
                        value={referralInput}
                        onChange={(e) => {
                          setReferralInput(e.target.value.toUpperCase());
                          setReferralError(null);
                        }}
                        placeholder="e.g. WAH1A2B3C"
                        className="text-sm h-9 uppercase"
                        maxLength={12}
                        data-testid="input-referral-code"
                        onKeyDown={(e) => e.key === "Enter" && handleApplyReferralCode()}
                      />
                      <button
                        type="button"
                        onClick={handleApplyReferralCode}
                        disabled={referralApplying || !referralInput.trim()}
                        className="shrink-0 px-3 h-9 rounded-md bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-semibold transition-colors flex items-center gap-1"
                        data-testid="button-apply-referral"
                      >
                        {referralApplying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Apply"}
                      </button>
                    </div>
                    {referralError && (
                      <p className="text-xs text-red-600 dark:text-red-400 mt-1.5 flex items-center gap-1" data-testid="text-referral-error">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        {referralError}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-950/20 p-3 flex items-center justify-between" data-testid="referral-discount-applied">
                    <div className="flex items-center gap-2">
                      <CheckCircle className="h-4 w-4 text-green-600 shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-green-800 dark:text-green-300">
                          Referral discount applied — {REFERRAL_DISCOUNT_PCT}% off!
                        </p>
                        <p className="text-xs text-green-700 dark:text-green-400">
                          <span className="line-through opacity-60">KES {(basePaymentAmount ?? 0).toLocaleString()}</span>
                          {" → "}
                          <strong>KES {paymentAmount.toLocaleString()}</strong>
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Step 6: Payment method selector — recommended first */}
                {optionsLoading ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="loading-payment-options">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Finding best payment method for you…
                  </div>
                ) : (
                  renderMethodSelector()
                )}

                {/* ── M-Pesa form (shown when mpesa is selected) ── */}
                {(effectiveMethod === "mpesa") && (
                  <form onSubmit={(e) => { e.preventDefault(); handleMpesaPayment(); }} aria-label="M-Pesa payment form">

                    {/* Pending payment warning — shown when another STK is already in flight */}
                    {pendingPayment?.hasPending && pendingPayment.paymentId !== paymentId && (
                      <div
                        className="flex items-start gap-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl px-4 py-3 mb-4"
                        data-testid="alert-pending-payment"
                        role="alert"
                      >
                        <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                            Complete previous payment first
                          </p>
                          <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                            You already have an M-Pesa prompt in progress. Check your phone and enter your PIN.
                            {pendingSecondsLeft > 0 && (
                              <> Expires in <span className="font-semibold tabular-nums">{Math.floor(pendingSecondsLeft / 60)}:{String(pendingSecondsLeft % 60).padStart(2, "0")}</span>.</>
                            )}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="space-y-1">
                      <label htmlFor="phone" className="text-sm font-medium text-foreground/80 dark:text-gray-300">
                        Safaricom M-Pesa Number
                      </label>
                      <Input
                        id="phone"
                        type="tel"
                        placeholder="07XXXXXXXX"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(formatPhone(e.target.value))}
                        className="w-full px-4 py-3 text-base rounded-lg"
                        data-testid="input-phone"
                        aria-label="Enter your M-Pesa Safaricom phone number"
                        autoComplete="tel"
                        inputMode="tel"
                        required
                      />
                      <p className="text-xs text-gray-400 dark:text-gray-500">
                        Must be a Safaricom number (07XX or 01XX). M-Pesa only works on Safaricom lines.
                      </p>
                      {/* 2026-06: tiny pre-flight checklist to reduce the most common
                          STK failure causes — phone off, no balance, not ready to enter
                          PIN. Just a quiet reminder, not a blocking form. */}
                      <div className="mt-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-md p-2 leading-relaxed">
                        <strong>Before you tap Pay:</strong>{" "}
                        Phone on, signal up, at least <strong>KES {(paymentAmount + 5).toLocaleString()}</strong> in your M-Pesa wallet,
                        and your PIN ready. Prompt expires in 60 seconds.
                      </div>
                    </div>

                    <div className="mt-4">
                      <button
                        type="button"
                        onClick={() => setAgreedToTerms(!agreedToTerms)}
                        className="flex items-start gap-3 text-left w-full"
                        data-testid="button-agree-terms"
                        aria-pressed={agreedToTerms}
                      >
                        {agreedToTerms
                          ? <CheckSquare className="h-5 w-5 text-green-600 flex-shrink-0 mt-0.5" />
                          : <Square className="h-5 w-5 text-gray-400 flex-shrink-0 mt-0.5" />}
                        <span className="text-xs text-muted-foreground dark:text-gray-400 leading-relaxed">
                          I confirm I am 18+ and agree to the{" "}
                          <a href="/terms-of-service" target="_blank" className="text-primary underline" data-testid="link-terms-payment">Terms of Service</a>,{" "}
                          <a href="/privacy-policy" target="_blank" className="text-primary underline" data-testid="link-privacy-payment">Privacy Policy</a>,{" "}
                          <a href="/refund-policy" target="_blank" className="text-primary underline" data-testid="link-refund-payment">Refund Policy</a>, and{" "}
                          <a href="/legal-disclaimer" target="_blank" className="text-primary underline" data-testid="link-disclaimer-payment">Legal Disclaimer</a>.
                          I understand this is a career consultation fee and does not guarantee employment.
                        </span>
                      </button>
                    </div>

                    {/* 2026-06: LIVE STATUS BANNER while the STK push is in
                        flight. Previously users only saw a tiny "Sending
                        prompt…" spinner on the button — they didn't know
                        whether anything was happening on their phone. Now a
                        big amber-emerald banner shows "Check your phone! 47s
                        left" with a pulsing dot. Pulled out of the form's
                        button area so it's the most visible thing on the
                        screen during those 60 seconds. */}
                    {isPolling && !timedOut && (
                      <div
                        className="mt-4 rounded-xl border-2 border-emerald-300 dark:border-emerald-700 bg-gradient-to-br from-emerald-50 to-amber-50 dark:from-emerald-950/40 dark:to-amber-950/30 p-4"
                        role="status"
                        aria-live="polite"
                        data-testid="stk-status-banner"
                      >
                        <div className="flex items-start gap-3">
                          <div className="relative shrink-0 mt-0.5">
                            <span className="absolute inline-flex h-3 w-3 rounded-full bg-emerald-400 opacity-75 animate-ping" />
                            <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-emerald-900 dark:text-emerald-100 text-sm">
                              📱 Check your phone — M-Pesa prompt sent
                            </p>
                            <p className="text-xs text-emerald-800 dark:text-emerald-200 mt-1 leading-relaxed">
                              Look for the M-Pesa screen on the phone you entered. Enter your
                              PIN and tap <strong>OK</strong>. We'll unlock your plan the
                              second Safaricom confirms.
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300 leading-none">
                              {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
                            </div>
                            <div className="text-[10px] text-emerald-700/70 dark:text-emerald-300/70 uppercase tracking-wide mt-0.5">
                              left
                            </div>
                          </div>
                        </div>
                        {/* Progress bar — visual reinforcement of the countdown */}
                        <div className="mt-3 h-1.5 bg-emerald-200/50 dark:bg-emerald-900/40 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-emerald-500 to-amber-500 transition-all duration-1000 ease-linear"
                            style={{ width: `${(secondsLeft / 60) * 100}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* 2026-06: TIMEOUT RESEND PANEL — when STK expired without
                        a result, give them a one-tap resend that REUSES the
                        existing payment record (no need to re-type phone or
                        re-agree to terms). */}
                    {timedOut && paymentId && !paymentSuccess && (
                      <div
                        className="mt-4 rounded-xl border-2 border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/40 p-4"
                        role="alert"
                        data-testid="stk-timeout-resend"
                      >
                        <div className="flex items-start gap-2 mb-3">
                          <AlertCircle className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                          <div className="flex-1">
                            <p className="font-bold text-sm text-amber-900 dark:text-amber-100">
                              The M-Pesa prompt expired
                            </p>
                            <p className="text-xs text-amber-800 dark:text-amber-200 mt-1 leading-relaxed">
                              Happens to all of us — you missed the prompt or M-Pesa took
                              too long. Tap below to send a fresh prompt to your phone
                              ({phoneNumber}). Or use the Paybill option below.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => retryMutation.mutate(paymentId)}
                          disabled={retryMutation.isPending}
                          className="w-full bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white py-3 rounded-lg font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                          data-testid="button-resend-stk"
                        >
                          {retryMutation.isPending ? (
                            <><Loader2 className="h-4 w-4 animate-spin" />Sending fresh prompt…</>
                          ) : (
                            <><RefreshCw className="h-4 w-4" />Send the prompt again</>
                          )}
                        </button>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={!phoneNumber || !agreedToTerms || paymentMutation.isPending || isPolling || (!!pendingPayment?.hasPending && pendingPayment.paymentId !== paymentId)}
                      className="w-full bg-green-600 hover:bg-green-700 disabled:bg-green-400 disabled:cursor-not-allowed text-white py-4 rounded-xl text-lg font-semibold transition-colors mt-4 flex items-center justify-center gap-2"
                      data-testid="button-pay-mpesa"
                      aria-label={`Pay ${paymentAmount.toLocaleString()} Kenyan Shillings with M-Pesa`}
                    >
                      {paymentMutation.isPending ? (
                        <><Loader2 className="h-5 w-5 animate-spin" />Sending prompt…</>
                      ) : isPolling ? (
                        <>Waiting for your PIN…</>
                      ) : (
                        `Pay KES ${paymentAmount.toLocaleString()} via M-Pesa`
                      )}
                    </button>

                    <p className="text-xs text-muted-foreground dark:text-gray-400 text-center mt-3">
                      You'll receive an STK push on your phone. Enter your PIN to confirm.
                    </p>

                    {/* 2026-06: ALWAYS-VISIBLE Paybill 4153025 manual option.
                        Shown as a co-equal path next to STK push so users who
                        cancel out of the prompt (the #1 cause of our 46%
                        success rate) have a clear alternate route to upgrading.
                        Collapsed by default — taps to expand the 5-step manual
                        instructions with one-click copy for Paybill, account,
                        and amount. */}
                    <MpesaPaybillOption
                      amount={paymentAmount}
                      account={user?.email || "your email"}
                      serviceOrderId={new URLSearchParams(window.location.search).get("order")}
                      planId={new URLSearchParams(window.location.search).get("order") ? null : effectivePlanId}
                      planName={(urlPlanId && (urlPlanId === "trial" ? "Trial" : urlPlanId === "monthly" ? "Monthly" : urlPlanId === "yearly" ? "Yearly" : urlPlanId)) || undefined}
                    />

                    {renderFailoverBanner()}
                    {renderManualPaybillBox()}

                    <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground dark:text-gray-400 pt-2 border-t mt-3">
                      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Secured by Safaricom M-Pesa. Your information is protected.</span>
                    </div>
                  </form>
                )}

                {/* ── PayPal section (shown when paypal is selected) ── */}
                {effectiveMethod === "paypal" && (
                  <div className="space-y-4" data-testid="section-paypal">

                    {/* Sandbox testing notice */}
                    {paypalConfig?.mode === "sandbox" && (
                      <div
                        className="flex items-center gap-2 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-300 dark:border-yellow-700 rounded-lg px-3 py-2 text-xs text-yellow-800 dark:text-yellow-300"
                        data-testid="badge-paypal-sandbox"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span><strong>Sandbox / Test Mode</strong> — No real money will be charged. Use PayPal sandbox test credentials.</span>
                      </div>
                    )}

                    {/* Info box */}
                    <div className="bg-primary/5 dark:bg-blue-900/20 border border-primary/20 dark:border-blue-800 rounded-lg p-3 text-xs text-primary dark:text-slate-300">
                      <p className="font-semibold mb-1">PayPal Secure Checkout</p>
                      <p className="leading-relaxed">
                        PayPal payments are for <strong>full portal access (1 year)</strong>. You will be charged{" "}
                        <strong>
                          ${paypalConfig?.flatFeeUsd ?? "34.62"} USD
                        </strong>{" "}
                        (≈ KES {(paypalConfig?.flatFeeKes ?? 4500).toLocaleString()}). Pay with your PayPal balance, debit card, or credit card.
                      </p>
                    </div>

                    {/* Not configured warning */}
                    {!paypalConfig?.enabled && (
                      <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-3 text-xs text-amber-700 dark:text-amber-300">
                        <p className="font-semibold">PayPal not yet configured</p>
                        <p className="mt-0.5">Please switch to M-Pesa or contact support.</p>
                      </div>
                    )}

                    {/* SDK loading */}
                    {paypalConfig?.enabled && !paypalScriptReady && (
                      <div className="flex items-center justify-center gap-2 py-5 text-sm text-muted-foreground dark:text-gray-400">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Loading PayPal…
                      </div>
                    )}

                    {/* Capture in progress */}
                    {paypalPending && (
                      <div className="flex items-center justify-center gap-2 py-5 text-sm text-primary dark:text-blue-300">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Confirming your payment…
                      </div>
                    )}

                    {/* Full-page checkout — first in in-app browsers, where popups are blocked */}
                    {paypalConfig?.enabled && IN_APP_BROWSER && (
                      <Button
                        type="button"
                        onClick={payWithPayPalRedirect}
                        disabled={paypalRedirecting || paypalPending}
                        className="w-full h-12 bg-[#0070ba] hover:bg-[#005ea6] text-white font-semibold"
                        data-testid="button-paypal-redirect"
                      >
                        {paypalRedirecting ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Opening PayPal…</> : "Pay on PayPal's website"}
                      </Button>
                    )}

                    {/* PayPal Smart Button rendered here by SDK */}
                    <div
                      id="paypal-button-container"
                      data-testid="container-paypal-buttons"
                      className="min-h-[50px]"
                    />

                    {paypalConfig?.enabled && !IN_APP_BROWSER && (
                      <button
                        type="button"
                        onClick={payWithPayPalRedirect}
                        disabled={paypalRedirecting || paypalPending}
                        className="w-full text-xs text-primary dark:text-blue-300 underline underline-offset-2 py-1"
                        data-testid="link-paypal-redirect"
                      >
                        {paypalRedirecting ? "Opening PayPal…" : "PayPal window didn't open? Pay on PayPal's website instead"}
                      </button>
                    )}

                    <div className="flex items-center justify-center gap-2 text-xs text-gray-400 dark:text-gray-500 pt-1 border-t border-border/60 dark:border-gray-800">
                      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>256-bit SSL secured by PayPal. We never see your card details.</span>
                    </div>
                  </div>
                )}

              </div>
            )}
          </CardContent>
        </Card>

        {!paymentSuccess && !isProcessing && !timedOut && (
          <p className="text-xs text-muted-foreground dark:text-gray-400 text-center mt-4 px-4" role="note">
            This is a professional career consultation service fee. We do NOT sell jobs or guarantee employment.
          </p>
        )}
      </div>

      {/* 2026-08: pre-STK Get Ready gate — see components/stk-ready-modal.tsx */}
      <StkReadyModal
        open={readyOpen}
        onOpenChange={setReadyOpen}
        onConfirmed={() => { if (readyPayload) paymentMutation.mutate(readyPayload); }}
        amountKes={paymentAmount || 0}
        phone={phoneNumber}
        productName="M-Pesa Payment"
      />
    </section>
  );
}
