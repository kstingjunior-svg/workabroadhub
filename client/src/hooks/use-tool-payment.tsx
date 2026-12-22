/**
 * use-tool-payment.tsx — KES 100 pay-per-scan gate for the verification tools.
 *
 * 2026-09 (Tony's monetisation directive): the four verification tools
 * (offer letter, visa, IELTS, job-scam) now cost KES 100 per check, paid by
 * M-Pesa STK push. 2026-12-09: the ATS CV check is paid too (KES 50).
 *
 * Usage inside a tool page:
 *
 *   const pay = useToolPayment("offer_check");
 *   ...
 *   async function handleVerify() {
 *     if (!pay.scanToken) { pay.requestScan(() => handleVerify()); return; }
 *     const res = await fetch("/api/tools/offer-verify", {
 *       headers: { "x-scan-token": pay.scanToken, ... }, ...
 *     });
 *     if (res.status === 402) { pay.handle402(await res.json()); return; }
 *     pay.consumeToken(); // one payment = one scan
 *     ...
 *   }
 *   ...
 *   return <>... <pay.PayModal /> ...</>;
 *
 * The server is the real gate (requireToolCredit consumes the credit
 * atomically) — this hook is UX: collect the phone, fire the STK push,
 * poll until paid, then run the scan the user asked for.
 *
 * 2026-09 (Tony's "clients pay but get nothing" report): real customers on
 * real phones were paying KES 100, the M-Pesa payment genuinely succeeding
 * (server-side recovery — server/stk-recovery.ts — actively queries Safaricom
 * every 15s and recovers a payment even if Safaricom's callback is dropped),
 * and then getting NOTHING, while it "worked fine" whenever the site owner
 * tested it himself. Root cause: this hook kept the paid/pending state in
 * plain React state only, and gave up after a fixed 2-minute client-side
 * poll. Entering an M-Pesa PIN takes real users through their phone's own
 * SIM-toolkit / notification UI, which very commonly backgrounds or
 * suspends the browser tab — mobile browsers throttle or fully pause
 * setTimeout/fetch while backgrounded, and low-memory phones often evict a
 * backgrounded tab outright. A quick tester at a desk on WiFi almost never
 * hits that; someone on a mid-range Android phone reading an SMS while
 * paying does, every time. When that happened the payment still succeeded
 * server-side minutes later, but the client had already reset to a blank
 * page with nothing to redeem it — an orphaned, already-paid credit.
 *
 * Fix: persist the pending paymentId to localStorage the moment the STK
 * push is sent, re-check status immediately when the tab regains focus
 * (not just on the next 3s tick), extend the give-up window to comfortably
 * outlast the server's own 5-minute auto-recovery window, and — critically
 * — on every mount, silently look for a leftover paid-but-unconsumed credit
 * for this tool and adopt it instead of demanding another KES 100.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, ShieldCheck, Smartphone } from "lucide-react";
import { fetchCsrfToken } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

// 2026-11 (Tony): KES 100 → KES 300 per check. Payable by M-Pesa or PayPal.
export const TOOL_SCAN_PRICE_KES = 300;
// 2026-12-09 (Tony): ATS CV check KES 50. Mirrors TOOL_PRICES_KES in
// server/tools/tool-pay.ts (the server is the real gate and sets the charge).
export const TOOL_PRICES_KES: Record<string, number> = { ats_check: 50 };
export function toolPriceKes(tool: string): number {
  return TOOL_PRICES_KES[tool] ?? TOOL_SCAN_PRICE_KES;
}

// ── Pending-payment persistence ─────────────────────────────────────────────
// Survives a reload, a backgrounded/evicted tab, or the user just closing the
// browser and coming back later. Scoped per tool so paying for one check
// never gets confused with another. 30 minutes comfortably outlasts every
// server-side recovery path (STK auto-recovery poller times out at 5 min;
// the M-Pesa Pull-API reconciler runs every 5 min looking back 90 min).
const PENDING_TTL_MS = 30 * 60 * 1000;
// 2026-11 (paid-but-no-scan fix): once a payment is CONFIRMED, the record is
// kept until the scan is actually submitted (consumeToken), for up to 30 days
// — the server never expires a paid credit, so the phone shouldn't forget it
// either. Previously the record was cleared the instant payment confirmed, so
// if the upload then failed (or the page reloaded) the customer's KES 100 was
// unrecoverable from their side. 4 customers lost a paid check this way in one week.
const PAID_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function pendingKey(tool: string): string {
  return `wah_toolpay_pending:${tool}`;
}

function readPending(tool: string): { paymentId: string; startedAt: number; paid?: boolean } | null {
  try {
    const raw = localStorage.getItem(pendingKey(tool));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.paymentId || typeof parsed.startedAt !== "number") return null;
    if (Date.now() - parsed.startedAt > (parsed.paid ? PAID_TTL_MS : PENDING_TTL_MS)) {
      localStorage.removeItem(pendingKey(tool));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writePending(tool: string, paymentId: string, paid = false): void {
  try {
    localStorage.setItem(pendingKey(tool), JSON.stringify({ paymentId, startedAt: Date.now(), paid }));
  } catch {
    /* localStorage unavailable (private mode etc.) — polling still works, just not resumable across reload */
  }
}

function clearPending(tool: string): void {
  try {
    localStorage.removeItem(pendingKey(tool));
  } catch {
    /* ignore */
  }
}

const TOOL_LABELS: Record<string, string> = {
  offer_check:    "Offer Letter Screening",
  visa_check:     "Visa Screening",
  ielts_verify:   "IELTS Verification",
  job_scam_check: "Job Scam Check",
  ats_check:      "ATS CV Check",
};

type PayPhase = "idle" | "sending" | "waiting" | "paid" | "failed";

/** Sleep `ms`, but return early the moment the tab becomes visible again —
 * so a poll loop resumes checking immediately on focus instead of waiting
 * out the rest of a 3s tick after a backgrounded/evicted tab wakes up. */
function waitTickOrVisible(ms: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    function onVisible() {
      if (document.visibilityState === "visible") finish();
    }
    document.addEventListener("visibilitychange", onVisible);
  });
}

/** Turn Safaricom's failure reason (payments.fail_reason) into a message the
 * customer can act on. 2026-11: a Kenyan client in Saudi Arabia retried 9
 * times seeing only "failed or was cancelled" — the real cause (code 1038,
 * "No response from user") was the PIN prompt never reaching a roaming SIM. */
export function friendlyMpesaFailure(reason: string | null | undefined): string {
  const r = (reason ?? "").toLowerCase();
  if (r.includes("no response from user") || r.includes("cannot be reached") || r.includes("ds timeout")) {
    return "The M-Pesa PIN prompt didn't reach your phone, or it timed out. Make sure your Safaricom line is switched on and has network signal (outside Kenya, turn on roaming — Wi-Fi alone won't deliver the prompt). If it keeps failing, restart the phone or use a different Safaricom number — very old SIM cards and some iPhone eSIMs don't show M-Pesa prompts. Then tap Pay again and enter your PIN quickly.";
  }
  if (r.includes("cancelled by user")) {
    return "You cancelled the M-Pesa prompt, so nothing was charged. Tap Pay to try again.";
  }
  if (r.includes("insufficient")) {
    return "Your M-Pesa balance wasn't enough for this payment, so nothing was charged. Top up and try again.";
  }
  if (r.includes("initiator information is invalid")) {
    return "The M-Pesa PIN entered was incorrect, so nothing was charged. Tap Pay and try again.";
  }
  if (r.includes("existing ussd session")) {
    return "Another M-Pesa prompt is already open on your phone. Close it, wait about a minute, then try again.";
  }
  if (r.includes("customer does not exist") || r.includes("debitparty")) {
    return "This number isn't set up for M-Pesa payments, or the M-Pesa account is restricted. Check the number, or try a different Safaricom number.";
  }
  return "The M-Pesa payment failed or was cancelled. Please try again.";
}

// ── PayPal redirect: keep the customer's document across the trip (2026-12-22) ──
// Tony: after paying by PayPal he had to pick his CV again and the button still
// said "KES 50". PayPal is a full-page redirect, so the picked File is lost. We
// keep it in this browser's IndexedDB just before the redirect and hand it back
// on return so the check starts by itself — the same as M-Pesa. Kept at most
// 2 hours, only in the customer's own browser, deleted as soon as it is used.
export type ToolStash = { files: File[]; fields?: Record<string, string | boolean> };
const STASH_DB = "wah_tool_stash";
const STASH_TTL_MS = 2 * 60 * 60 * 1000;
function stashDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(STASH_DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore("stash"); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}
export async function saveToolStash(tool: string, stash: ToolStash): Promise<void> {
  try {
    const db = await stashDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction("stash", "readwrite");
      tx.objectStore("stash").put({ ...stash, at: Date.now() }, tool);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  } catch { /* private mode etc. — fall back to re-picking the file */ }
}
export async function takeToolStash(tool: string): Promise<ToolStash | null> {
  try {
    const db = await stashDb();
    const v: any = await new Promise((res, rej) => {
      const tx = db.transaction("stash", "readwrite");
      const st = tx.objectStore("stash");
      const g = st.get(tool);
      g.onsuccess = () => { st.delete(tool); res(g.result ?? null); };
      g.onerror = () => rej(g.error);
    });
    if (!v || !Array.isArray(v.files) || Date.now() - (v.at ?? 0) > STASH_TTL_MS) return null;
    return { files: v.files, fields: v.fields };
  } catch { return null; }
}

export function useToolPayment(tool: string, opts?: { onResume?: (token: string, stash: ToolStash) => void }) {
  // Latest onResume from the page (re-assigned every render so it never sees stale state).
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const stashRef = useRef<ToolStash | null>(null);
  // Set once a kept document has been handed back, so the two return paths
  // (PayPal capture + "earlier payment found") never both announce it.
  const resumedRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [phase, setPhase] = useState<PayPhase>("idle");
  const [payError, setPayError] = useState<string | null>(null);
  const [scanToken, setScanToken] = useState<string | null>(null);
  const { toast } = useToast();
  // 2026-09 (Tony: "automatic the moment one pays"): `run` is stashed here
  // and fired once payment confirms. It takes the fresh token as an ARGUMENT
  // rather than the caller re-reading `pay.scanToken` off its own closure —
  // that closure is captured at the moment the user first clicked "Verify"
  // (before payment), so `pay.scanToken` inside it is permanently null even
  // after the real state updates. Passing the token explicitly is what makes
  // the retry actually see the payment instead of silently re-opening the
  // pay modal, which used to force people to cancel and click Verify again.
  const onPaidRef = useRef<((token: string) => void) | null>(null);
  const pollAbortRef = useRef<boolean>(false);

  const label = TOOL_LABELS[tool] ?? "Verification";
  const price = toolPriceKes(tool);

  // On every mount, silently check for a leftover paid-but-unconsumed credit
  // for this tool (e.g. the tab was backgrounded during M-Pesa PIN entry last
  // time and the poll loop never got to redeem it). If found, adopt it so the
  // user doesn't get charged again; if it turns out to have failed or already
  // been used, drop the stale local record.
  useEffect(() => {
    // 2026-12-21: support link — /tools/<tool>?credit=<paymentId> hands a customer back a paid,
    // unused credit (the server still checks it is paid, unused and for this tool).
    try {
      const sp = new URLSearchParams(window.location.search);
      const credit = sp.get("credit");
      if (credit && /^[0-9a-f-]{20,64}$/i.test(credit)) {
        writePending(tool, credit, false);
        sp.delete("credit");
        const q = sp.toString();
        window.history.replaceState({}, "", window.location.pathname + (q ? `?${q}` : ""));
      }
    } catch { /* ignore */ }
    const pending = readPending(tool);
    if (!pending) return;
    let cancelled = false;
    (async () => {
      try {
        const sRes = await fetch(`/api/tools/pay/${encodeURIComponent(pending.paymentId)}/status`, {
          credentials: "include",
        });
        if (!sRes.ok || cancelled) return;
        const s = await sRes.json();
        if (cancelled) return;
        if (s.paid && !s.consumed) {
          if (resumedRef.current) return; // already running from the PayPal return
          setScanToken(pending.paymentId);
          // A document kept from a PayPal trip? Run the check straight away.
          const stash = optsRef.current?.onResume ? await takeToolStash(tool) : null;
          if (stash && (stash.files.length || Object.keys(stash.fields ?? {}).length) && optsRef.current?.onResume) {
            if (!pending.paid) writePending(tool, pending.paymentId, true);
            resumedRef.current = true;
            toast({ title: "Payment received", description: `Running your ${label} now — no need to pay or upload again.` });
            optsRef.current.onResume(pending.paymentId, stash);
            return;
          }
          // Keep the record (marked paid) until the scan is actually sent —
          // consumeToken() clears it. If this attempt fails too, the next
          // visit still finds the credit.
          if (!pending.paid) writePending(tool, pending.paymentId, true);
          toast({
            title: "Earlier payment found",
            description: `Your KES ${price} payment for ${label} went through — you can run the check now without paying again.`,
          });
        } else if (s.consumed || s.status === "failed") {
          clearPending(tool);
        }
        // else still genuinely pending (rare) — leave the local record so a
        // later mount or the TTL expiry resolves it.
      } catch {
        /* transient — leave the pending record, we'll retry next mount */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  // ── PayPal return (2026-11) ───────────────────────────────────────────────
  // PayPal sends the buyer back to this page with ?paypalReturn=1&toolPid=…
  // Capture once, then hand the paid credit to the page (the file has to be
  // picked again after the redirect).
  useEffect(() => {
    let params: URLSearchParams;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const clean = () => {
      try {
        const u = new URL(window.location.href);
        ["paypalReturn", "paypalCancel", "paystackReturn", "toolPid", "token", "PayerID", "pid", "reference", "trxref"].forEach((k) => u.searchParams.delete(k));
        window.history.replaceState({}, "", u.pathname + u.search);
      } catch { /* ignore */ }
    };
    if (params.get("paypalCancel") === "1") {
      clean();
      toast({ title: "PayPal payment cancelled", description: "You weren't charged. You can pay by M-Pesa or try PayPal again." });
      return;
    }
    const pid = params.get("toolPid");
    const viaPaystack = params.get("paystackReturn") === "1";
    if ((params.get("paypalReturn") !== "1" && !viaPaystack) || !pid) return;
    clean();
    (async () => {
      try {
        const csrf = await fetchCsrfToken().catch(() => "");
        const res = await fetch(viaPaystack ? "/api/tools/pay/paystack/verify" : "/api/tools/pay/paypal/capture", {
          method: "POST", credentials: "include",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ paymentId: pid }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.paid) {
          if (resumedRef.current) return; // the check already started from the kept document
          writePending(tool, pid, true);
          setScanToken(pid);
          const stash = optsRef.current?.onResume ? await takeToolStash(tool) : null;
          if (stash && (stash.files.length || Object.keys(stash.fields ?? {}).length) && optsRef.current?.onResume) {
            resumedRef.current = true;
            toast({ title: viaPaystack ? "Payment received" : "PayPal payment received", description: `Running your ${label} now — no need to pay or upload again.` });
            optsRef.current.onResume(pid, stash);
          } else if (!resumedRef.current) {
            toast({ title: viaPaystack ? "Payment received" : "PayPal payment received", description: `Your ${label} is paid for. Choose your document again and tap Check — no extra charge.` });
          }
        } else if (data?.code === "PAYPAL_CAPTURE_PENDING") {
          writePending(tool, pid);
          toast({ title: "PayPal is still processing your payment", description: "Your check unlocks automatically once PayPal releases it — please don't pay again." });
        } else {
          toast({ title: "PayPal payment not completed", description: data?.message || "We couldn't confirm the payment. You were not charged unless PayPal shows a completed payment.", variant: "destructive" });
        }
      } catch {
        writePending(tool, pid);
        toast({ title: "Checking your PayPal payment", description: "If PayPal took the money, your check unlocks automatically within a few minutes.", variant: "destructive" });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  // 2026-12-22: Paystack (Airtel Money, local cards, PesaLink, Apple/Google Pay) —
  // only shown when the server says it's switched on.
  const [paystackOn, setPaystackOn] = useState(false);
  const [paystackBusy, setPaystackBusy] = useState(false);
  useEffect(() => {
    let off = false;
    fetch("/api/tools/pay/options", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!off) setPaystackOn(!!d?.paystack); })
      .catch(() => {});
    return () => { off = true; };
  }, []);
  const startPaystack = useCallback(async () => {
    setPayError(null);
    setPaystackBusy(true);
    try {
      const csrf = await fetchCsrfToken().catch(() => "");
      const here = new URL(window.location.href);
      ["paypalReturn", "paypalCancel", "paystackReturn", "toolPid", "token", "PayerID", "reference", "trxref"].forEach((k) => here.searchParams.delete(k));
      const res = await fetch("/api/tools/pay/paystack", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ tool, returnUrl: here.toString() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.authorizationUrl) throw new Error(data?.message || "Could not start this payment. Please try M-Pesa.");
      writePending(tool, data.paymentId);
      if (stashRef.current) await saveToolStash(tool, stashRef.current);
      window.location.href = data.authorizationUrl;
    } catch (e: any) {
      setPayError(e?.message || "Could not start this payment.");
      setPaystackBusy(false);
    }
  }, [tool]);

  const [paypalBusy, setPaypalBusy] = useState(false);
  const startPayPal = useCallback(async () => {
    setPayError(null);
    setPaypalBusy(true);
    try {
      const csrf = await fetchCsrfToken().catch(() => "");
      const here = new URL(window.location.href);
      ["paypalReturn", "paypalCancel", "toolPid", "token", "PayerID"].forEach((k) => here.searchParams.delete(k));
      const res = await fetch("/api/tools/pay/paypal", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ tool, returnUrl: here.toString() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.approvalUrl) throw new Error(data?.message || "Could not start PayPal. Please try M-Pesa.");
      writePending(tool, data.paymentId);
      if (stashRef.current) await saveToolStash(tool, stashRef.current);
      window.location.href = data.approvalUrl;
    } catch (e: any) {
      setPayError(e?.message || "Could not start PayPal.");
      setPaypalBusy(false);
    }
  }, [tool]);

  /** Open the pay modal; `run(token)` fires automatically once payment confirms. */
  const requestScan = useCallback((run: (token: string) => void, stash?: ToolStash) => {
    onPaidRef.current = run;
    stashRef.current = stash ?? null;
    setPayError(null);
    setPhase("idle");
    setOpen(true);
  }, []);

  /** One payment = one scan: call after the scan request went through. */
  const consumeToken = useCallback(() => {
    setScanToken(null);
    // 2026-12-21: do NOT forget the paid credit here. If the scan then fails and the page
    // can't restore it (crash, closed tab), the customer had to pay again. The server says
    // whether the credit was really used; the next visit's status check clears it then.
  }, [tool]);

  /**
   * 2026-11 (VerifyX): the server returned the credit (scan failed on our
   * side — "No charge has been kept"). Put the token back so the customer
   * can retry without paying again.
   */
  const restoreToken = useCallback((token: string) => {
    if (token) setScanToken(token);
  }, []);

  /** The server rejected the token (402) — clear it and re-open the modal. */
  const handle402 = useCallback((data: any) => {
    setScanToken(null);
    // PAYMENT_PENDING means the credit is real but not confirmed yet — keep
    // the local pending record so the mount-time check / poll can still pick
    // it up automatically later. Any other 402 (already used, wrong tool,
    // not found) means the local record is stale — drop it.
    if (data?.code !== "PAYMENT_PENDING") {
      clearPending(tool);
    }
    setPayError(
      data?.code === "PAYMENT_PENDING"
        ? "Payment not confirmed yet — complete the M-Pesa prompt on your phone. We'll pick it up automatically; you don't need to pay again."
        : data?.message || `This check costs KES ${price}.`,
    );
    setPhase("idle");
    setOpen(true);
  }, [tool]);

  const startPayment = useCallback(async () => {
    setPayError(null);
    setPhase("sending");
    try {
      const csrf = await fetchCsrfToken().catch(() => "");
      const res = await fetch("/api/tools/pay", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ tool, phone }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPayError(data?.message || "Could not start the payment. Please try again.");
        setPhase("failed");
        return;
      }
      const paymentId: string = data.paymentId;
      writePending(tool, paymentId);
      setPhase("waiting");

      // Poll payment status every ~3s (sooner if the tab regains focus) for
      // up to 6 minutes — comfortably outlasting the server's own 5-minute
      // STK auto-recovery window, so a payment that only confirms server-side
      // after the phone's M-Pesa UI backgrounds/suspends this tab still gets
      // caught here instead of orphaned.
      pollAbortRef.current = false;
      const deadline = Date.now() + 360_000;
      while (Date.now() < deadline && !pollAbortRef.current) {
        await waitTickOrVisible(3000);
        try {
          const sRes = await fetch(`/api/tools/pay/${encodeURIComponent(paymentId)}/status`, {
            credentials: "include",
          });
          if (!sRes.ok) continue;
          const s = await sRes.json();
          if (s.paid) {
            // NOT clearPending: keep the paid credit on the phone until the
            // scan is submitted (consumeToken), so a failed upload or reload
            // can't lose the customer's payment.
            writePending(tool, paymentId, true);
            setScanToken(paymentId);
            setPhase("paid");
            setOpen(false);
            const run = onPaidRef.current;
            onPaidRef.current = null;
            // Let the dialog close before the scan kicks off. Pass the fresh
            // paymentId directly — see the note on onPaidRef above.
            setTimeout(() => run?.(paymentId), 50);
            return;
          }
          if (s.status === "failed") {
            clearPending(tool);
            setPayError(friendlyMpesaFailure(s.failReason));
            setPhase("failed");
            return;
          }
        } catch {
          /* transient poll error — keep polling */
        }
      }
      if (!pollAbortRef.current) {
        // Deliberately NOT clearing the pending record here: the payment may
        // still confirm server-side after we stop watching (that's exactly
        // the failure mode this fix targets), and the mount-time check will
        // pick it up automatically next time this page loads.
        setPayError("Still waiting on M-Pesa confirmation. If you completed the PIN prompt, your payment will be picked up automatically — just reopen this page in a few minutes. No need to pay again unless you cancelled the prompt.");
        setPhase("failed");
      }
    } catch (err: any) {
      setPayError("Network problem starting the payment. Please try again.");
      setPhase("failed");
    }
  }, [tool, phone]);

  const closeModal = useCallback(() => {
    pollAbortRef.current = true;
    setOpen(false);
    setPhase("idle");
  }, []);

  const busy = phase === "sending" || phase === "waiting";

  // ── Stable modal component ────────────────────────────────────────────────
  // PayModal must keep the SAME function identity across every render of this
  // hook. Previously it was declared as a plain nested function, so every
  // re-render (including the one triggered by each keystroke via setPhone)
  // produced a brand-new function reference. React treats a changed component
  // type as a different component and remounts the whole Dialog subtree —
  // which drops focus off the phone Input after every single character, so
  // typing more than one digit was impossible. Reading live values through a
  // ref (refreshed on every render, before PayModal itself is rendered as a
  // child) keeps the component's output current without ever changing its
  // identity, so React just updates it in place and focus is preserved.
  const liveRef = useRef({ open, phone, phase, payError, busy, label, price, setPhone, startPayment, closeModal, startPayPal, paypalBusy, paystackOn, startPaystack, paystackBusy });
  liveRef.current = { open, phone, phase, payError, busy, label, price, setPhone, startPayment, closeModal, startPayPal, paypalBusy, paystackOn, startPaystack, paystackBusy };

  const payModalRef = useRef<(() => JSX.Element) | null>(null);
  if (!payModalRef.current) {
    payModalRef.current = function PayModal() {
      const { open, phone, phase, payError, busy, label, price, setPhone, startPayment, closeModal, startPayPal, paypalBusy, paystackOn, startPaystack, paystackBusy } = liveRef.current;
      return (
        <Dialog open={open} onOpenChange={(o) => { if (!o) closeModal(); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-teal-600" />
                {label} — KES {price}
              </DialogTitle>
              <DialogDescription>
                Each check costs KES {price}. Pay by M-Pesa (enter your Safaricom
                number and approve the prompt) or by PayPal / card from anywhere. One payment
                covers one check.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="tool-pay-phone">M-Pesa phone number</Label>
                <Input
                  id="tool-pay-phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="07XX XXX XXX"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={busy}
                  data-testid="input-tool-pay-phone"
                />
              </div>

              {payError && (
                <p className="text-sm text-red-600 dark:text-red-400" data-testid="text-tool-pay-error">{payError}</p>
              )}

              {phase === "waiting" && (
                <p className="text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  <Smartphone className="h-4 w-4 animate-pulse" />
                  STK push sent — enter your M-Pesa PIN on your phone. Waiting for confirmation…
                </p>
              )}

              <Button
                className="w-full bg-green-600 hover:bg-green-700"
                onClick={startPayment}
                disabled={busy || phone.replace(/\D/g, "").length < 9}
                data-testid="button-tool-pay"
              >
                {phase === "sending" ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending STK push…</>
                ) : phase === "waiting" ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Waiting for M-Pesa PIN…</>
                ) : (
                  <>Pay KES {price} via M-Pesa</>
                )}
              </Button>

              <p className="text-[11px] text-center text-muted-foreground">
                M-Pesa: Safaricom lines only — outside Kenya, turn on roaming first. Keep this page open.
              </p>

              <div className="flex items-center gap-3 pt-1">
                <div className="flex-1 h-px bg-border" />
                <span className="text-xs text-muted-foreground">{paystackOn ? "other ways to pay" : "or pay from anywhere"}</span>
                <div className="flex-1 h-px bg-border" />
              </div>
              {paystackOn && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full min-h-[48px] font-semibold"
                  onClick={startPaystack}
                  disabled={busy || paypalBusy || paystackBusy}
                  data-testid="button-tool-pay-paystack"
                >
                  {paystackBusy ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Opening secure checkout…</> : <>Airtel Money / card / bank — KES {price}</>}
                </Button>
              )}
              <Button
                type="button"
                className="w-full min-h-[48px] bg-[#0070ba] hover:bg-[#005ea6] text-white font-semibold"
                onClick={startPayPal}
                disabled={busy || paypalBusy}
                data-testid="button-tool-pay-paypal"
              >
                {paypalBusy ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Opening PayPal…</> : <>Pay with PayPal / card — USD {Math.max(1, Math.round((price / 130) * 100) / 100).toFixed(2)}</>}
              </Button>
              <p className="text-[11px] text-center text-muted-foreground">
                You'll go to PayPal, then come back here — your check starts by itself. No need to upload again.
              </p>
            </div>
          </DialogContent>
        </Dialog>
      );
    };
  }

  return { scanToken, hasCredit: !!scanToken, requestScan, consumeToken, restoreToken, handle402, PayModal: payModalRef.current, payOpen: open, price };
}
