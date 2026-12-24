/**
 * Service-Order reconciler — closes the silent gap between a successful M-Pesa
 * payment and an untriggered service order (CV Revamp, Offer Verify, etc.).
 *
 * 2026-08: root cause of "I paid but nothing happened" complaints was traced
 * to `cv-fix-lite-instant-pay.tsx` sending `orderId` instead of `serviceOrderId`
 * in the payment initiation body. Server writes `payment.metadata` from
 * `req.body.serviceOrderId`, so the id got dropped, so paymentPipeline Step 3b
 * (`meta?.serviceOrderId`) was undefined, so `onPaymentSuccessForServiceOrder`
 * never fired. Result: payment succeeded, user was charged, no CV was produced.
 *
 * The client bug is now fixed (commit b5102e6) but the same class of failure
 * — dropped metadata, silent try/catch, callback timeout, server crash between
 * confirmation and Step 3b — is not hypothetical. This reconciler is the
 * permanent safety net so no paying customer can be stranded > 5 minutes.
 *
 * What this does, every 5 minutes:
 *   1. Find payments where:
 *      - status IN ('success','completed')
 *      - matched = false
 *      - service_id IS NOT NULL and NOT in canonical plan tiers
 *        (so it's a service purchase, not a subscription)
 *      - Older than 3 min (settle delay — don't fight in-flight pipelines)
 *      - Younger than 7 days
 *   2. For each, look up the user's most recent pending service_order that
 *      matches on service_slug and was created within a 15-min window of
 *      the payment. If found → link + flip order to 'paid' + trigger AI.
 *      If not found → leave the payment matched=true so we don't re-scan it,
 *      but log the orphan for manual reconciliation.
 *   3. Cap at 50 recoveries per sweep to bound DB load.
 *
 * Idempotency:
 *   - After a successful link, payment.matched=true so the next sweep skips it.
 *   - onPaymentSuccessForServiceOrder is idempotent (it checks order.status
 *     and short-circuits if the order is already 'completed').
 */
import { pool } from "../db";

const SWEEP_INTERVAL_MS  = 5 * 60 * 1000;   // every 5 minutes
const SETTLE_DELAY_MIN   = 3;               // ignore payments less than 3 min old
const MAX_LOOKBACK_DAYS  = 7;
const MATCH_WINDOW_SEC   = 900;             // 15 min between payment and order
const RECOVERY_BATCH_CAP = 50;

// Canonical subscription tiers — these are handled by paid-but-free-reconciler,
// not by us. Anything else in `payments.service_id` is a service purchase.
const PLAN_TIERS = new Set([
  "trial", "basic", "monthly", "yearly", "pro", "pro_referral",
]);

let _timer: NodeJS.Timeout | null = null;
let _running = false;

interface SweepResult {
  scanned:    number;
  linked:     number;
  orphaned:   number;   // payment exists but no matching order found
  errors:     number;
  durationMs: number;
}

interface StuckPaymentRow {
  payment_id:  string;
  user_id:     string | null;
  phone:       string | null;
  service_id:  string;
  amount:      number;
  created_at:  Date;
  mpesa_code:  string | null;
  metadata:    string | null;
}

interface CandidateOrderRow {
  id:          string;
  status:      string;
  created_at:  Date;
}

export async function runServiceOrderReconciler(): Promise<SweepResult> {
  const start = Date.now();
  let scanned = 0;
  let linked = 0;
  let orphaned = 0;
  let errors = 0;

  try {
    // Build the exclusion clause for plan tiers safely.
    const tierList = Array.from(PLAN_TIERS).map(t => `'${t}'`).join(",");

    const { rows } = await pool.query<StuckPaymentRow>(`
      SELECT
        p.id         AS payment_id,
        p.user_id    AS user_id,
        p.phone      AS phone,
        p.service_id AS service_id,
        p.amount     AS amount,
        p.created_at AS created_at,
        p.mpesa_code AS mpesa_code,
        p.metadata::text AS metadata
      FROM payments p
      WHERE p.status IN ('success', 'completed')
        AND (p.matched = false OR p.matched IS NULL)
        AND p.service_id IS NOT NULL
        AND p.service_id <> ''
        AND p.service_id NOT IN (${tierList})
        -- 2026-12-23 (audit): pay-per-check credits (tool_*) and plan payments
        -- (plan_monthly, plan_yearly…) never have a service order; they were all
        -- being flagged "ORPHAN — needs review" (32 false alarms in 7 days).
        AND p.service_id NOT LIKE 'tool\\_%'
        AND p.service_id NOT LIKE 'plan\\_%'
        AND p.created_at < NOW() - INTERVAL '${SETTLE_DELAY_MIN} minutes'
        AND p.created_at > NOW() - INTERVAL '${MAX_LOOKBACK_DAYS} days'
      ORDER BY p.created_at ASC
      LIMIT ${RECOVERY_BATCH_CAP}
    `);
    scanned = rows.length;

    if (scanned === 0) {
      return { scanned: 0, linked: 0, orphaned: 0, errors: 0, durationMs: Date.now() - start };
    }

    console.warn(`[service-order-reconciler] Found ${scanned} unmatched service payments`);

    const { onPaymentSuccessForServiceOrder } = await import("../service-order-routes");

    for (const row of rows) {
      try {
        // Resolve user_id — prefer payment.user_id, fall back to phone lookup
        let userId: string | null = row.user_id;
        if (!userId && row.phone) {
          const { rows: uRows } = await pool.query<{ id: string }>(
            `SELECT id FROM users WHERE phone = $1 LIMIT 1`,
            [row.phone]
          );
          userId = uRows[0]?.id ?? null;
        }

        if (!userId) {
          console.warn(
            `[service-order-reconciler] Skip paymentId=${row.payment_id} — no user resolvable ` +
            `(phone=${row.phone} mpesa=${row.mpesa_code})`
          );
          // Mark matched to avoid re-scanning; needs manual attention
          await pool.query(
            `UPDATE payments SET matched = true, needs_review = true WHERE id = $1`,
            [row.payment_id]
          ).catch(() => {});
          orphaned++;
          continue;
        }

        // First preference: metadata may already carry the intended serviceOrderId
        let orderId: string | null = null;
        if (row.metadata) {
          try {
            const meta = JSON.parse(row.metadata);
            if (meta?.serviceOrderId && typeof meta.serviceOrderId === "string") {
              orderId = meta.serviceOrderId;
            }
          } catch { /* fall through */ }
        }

        // Fallback: find the most recent pending order for this user + service
        // within the 15-min window either side of the payment
        if (!orderId) {
          const { rows: oRows } = await pool.query<CandidateOrderRow>(
            `SELECT id, status, created_at
             FROM service_orders
             WHERE user_id = $1
               AND LOWER(service_slug) = LOWER($2)
               AND status IN ('pending_payment', 'processing', 'failed')
               AND (output_text IS NULL OR output_text = '')
               AND ABS(EXTRACT(EPOCH FROM (created_at - $3::timestamptz))) < ${MATCH_WINDOW_SEC}
             ORDER BY ABS(EXTRACT(EPOCH FROM (created_at - $3::timestamptz))) ASC
             LIMIT 1`,
            [userId, row.service_id, row.created_at]
          );
          orderId = oRows[0]?.id ?? null;
        }

        if (!orderId) {
          console.warn(
            `[service-order-reconciler] ORPHAN paymentId=${row.payment_id} userId=${userId} ` +
            `service=${row.service_id} amount=${row.amount} mpesa=${row.mpesa_code} — ` +
            `no matching pending order within ${MATCH_WINDOW_SEC}s window. Marking review.`
          );
          await pool.query(
            `UPDATE payments SET matched = true, matched_user_id = $2, needs_review = true WHERE id = $1`,
            [row.payment_id, userId]
          ).catch(() => {});
          orphaned++;
          continue;
        }

        // 2026-12-18 (Visit Visa pre-launch): never unlock an order with a payment
        // smaller than the order's recorded amount — flag it for a person instead.
        {
          const { rows: due } = await pool.query<{ amount: string | null }>(`SELECT amount FROM service_orders WHERE id = $1`, [orderId]);
          const { paidAmountCoversOrder } = await import("./order-payment-guard");
          if (due[0] && !paidAmountCoversOrder(Number(row.amount), due[0].amount)) {
            console.warn(`[service-order-reconciler] UNDERPAID paymentId=${row.payment_id} amount=${row.amount} < order ${orderId} amount=${due[0].amount} — needs review, order NOT unlocked`);
            await pool.query(
              `UPDATE payments SET matched = true, matched_user_id = $2, needs_review = true WHERE id = $1`,
              [row.payment_id, userId]
            ).catch(() => {});
            orphaned++;
            continue;
          }
        }

        console.warn(
          `[service-order-reconciler] LINK paymentId=${row.payment_id} → orderId=${orderId} ` +
          `userId=${userId} service=${row.service_id} amount=${row.amount}`
        );

        // Link the payment to the user + mark matched (score 90 = auto-linked)
        await pool.query(
          `UPDATE payments
           SET matched = true, matched_user_id = $2, match_score = 90, processed = true
           WHERE id = $1`,
          [row.payment_id, userId]
        );

        // Flip the order to 'paid' if it isn't already terminal
        await pool.query(
          `UPDATE service_orders
           SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
           WHERE id = $1 AND status IN ('pending_payment', 'processing', 'failed')`,
          [orderId]
        );

        // Fire AI generation — idempotent, short-circuits if already completed
        onPaymentSuccessForServiceOrder(orderId).then(() => {
          console.warn(`[service-order-reconciler] ✓ AI triggered for orderId=${orderId}`);
        }).catch((err: any) => {
          console.error(
            `[service-order-reconciler] AI trigger FAILED for orderId=${orderId}: ${err?.message}`
          );
        });

        linked++;

        // Small breather — avoid bursting the DB / OpenAI
        await new Promise((r) => setTimeout(r, 200));
      } catch (err: any) {
        errors++;
        console.error(
          `[service-order-reconciler] recovery threw for paymentId=${row.payment_id}: ${err?.message}`
        );
      }
    }

    return { scanned, linked, orphaned, errors, durationMs: Date.now() - start };
  } catch (err: any) {
    console.error("[service-order-reconciler] sweep failed:", err?.message);
    return { scanned, linked, orphaned, errors: errors + 1, durationMs: Date.now() - start };
  }
}

/**
 * 2026-10 (Tony's doc-tools audit): watchdog for orders stuck in
 * 'processing' status. The ServiceProcessor pipeline normally transitions
 * processing → completed within 60-120 seconds, but when it crashes
 * mid-run (Render worker restart, OpenAI timeout mid-request, Node
 * unhandled rejection), the order stays stuck forever. 6+ orders piled
 * up over 60 days — Kennedy / FAITH / Aug-era anonymous customers all
 * had output_text written to the row but status never advanced.
 *
 * Watchdog rule:
 *   • status = 'processing' AND updated_at > 15 min ago
 *     → if output_text exists with meaningful content (>500 chars):
 *         flip to 'completed', let customer download
 *     → otherwise:
 *         flip to 'failed', flag for admin refund review
 *
 * Runs on the same tick as the main reconciler.
 */
async function recoverStuckProcessingOrders(): Promise<{
  recoveredToCompleted: number;
  flippedToFailed:      number;
}> {
  try {
    const { rows: completedRows } = await pool.query<{ id: string }>(
      `UPDATE service_orders
          SET status       = 'completed',
              completed_at = COALESCE(completed_at, NOW()),
              updated_at   = NOW(),
              human_review_notes = COALESCE(human_review_notes, '') ||
                E'\n[watchdog] auto-recovered from stuck processing (output already generated).'
        WHERE status = 'processing'
          AND output_text IS NOT NULL
          AND LENGTH(output_text) > 500
          AND updated_at < NOW() - INTERVAL '15 minutes'
       RETURNING id`,
    );
    const { rows: failedRows } = await pool.query<{ id: string }>(
      `UPDATE service_orders
          SET status      = 'failed',
              needs_human_review = true,
              refund_requested   = true,
              updated_at  = NOW(),
              error_message = COALESCE(error_message, '') ||
                '[watchdog] Stuck in processing >15 min with no usable output. Flagged for admin refund review.',
              human_review_notes = COALESCE(human_review_notes, '') ||
                E'\n[watchdog] auto-flipped from stuck processing to failed (no usable output).'
        WHERE status = 'processing'
          AND (output_text IS NULL OR LENGTH(output_text) <= 500)
          AND updated_at < NOW() - INTERVAL '15 minutes'
       RETURNING id`,
    );
    if (completedRows.length > 0 || failedRows.length > 0) {
      console.warn(
        `[service-order-reconciler][watchdog] recovered=${completedRows.length} ` +
        `(stuck processing with usable output → completed) ` +
        `failed=${failedRows.length} (stuck with no usable output → failed+refund-review)`,
      );
    }
    return { recoveredToCompleted: completedRows.length, flippedToFailed: failedRows.length };
  } catch (err: any) {
    console.error("[service-order-reconciler][watchdog] failed:", err?.message);
    return { recoveredToCompleted: 0, flippedToFailed: 0 };
  }
}

export function startServiceOrderReconciler(): void {
  if (_timer) return;
  console.log(`[service-order-reconciler] Started — running every ${SWEEP_INTERVAL_MS / 60_000} min`);

  // First run 2 min after boot — give the DB / migrations time to settle.
  setTimeout(async () => {
    if (_running) return;
    _running = true;
    try {
      await recoverStuckProcessingOrders();
      const r = await runServiceOrderReconciler();
      if (r.scanned > 0 || r.linked > 0 || r.orphaned > 0 || r.errors > 0) {
        console.warn(
          `[service-order-reconciler] First sweep: scanned=${r.scanned} linked=${r.linked} ` +
          `orphaned=${r.orphaned} errors=${r.errors} (${r.durationMs}ms)`
        );
      }
    } finally {
      _running = false;
    }
  }, 2 * 60_000);

  _timer = setInterval(async () => {
    if (_running) return;
    _running = true;
    try {
      await recoverStuckProcessingOrders();
      const r = await runServiceOrderReconciler();
      if (r.linked > 0 || r.orphaned > 0 || r.errors > 0) {
        console.warn(
          `[service-order-reconciler] Sweep: scanned=${r.scanned} linked=${r.linked} ` +
          `orphaned=${r.orphaned} errors=${r.errors} (${r.durationMs}ms)`
        );
      }
    } catch (err: any) {
      console.error("[service-order-reconciler] tick failed:", err?.message);
    } finally {
      _running = false;
    }
  }, SWEEP_INTERVAL_MS);
}

export function stopServiceOrderReconciler(): void {
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
    console.log("[service-order-reconciler] Stopped");
  }
}
