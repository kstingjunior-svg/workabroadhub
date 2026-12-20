/**
 * 2026-12-18 (Visit Visa pre-launch): pure rules that decide whether a payment may be
 * started for a service order. Used by /api/payments/initiate (M-Pesa) and
 * /api/paypal/create-order (visit-visa packages). No I/O — unit-tested scenario by scenario.
 * Prices always come from the server (order row + services table), never the browser.
 */
export interface GuardOrder { userId: string | null; status: string; amount: number | string | null; serviceSlug: string }
export type GuardResult = { ok: true; status?: undefined; code?: undefined; message?: undefined } | { ok: false; status: number; code: string; message: string };

/** M-Pesa: the order must belong to the payer, still await payment, be for this service, and be fully covered. */
export function checkOrderPaymentBinding(order: GuardOrder | null | undefined, payerUserId: string, serviceId: string, chargeKes: number): GuardResult {
  if (!order || order.userId !== payerUserId) return { ok: false, status: 404, code: "ORDER_NOT_FOUND", message: "Order not found." };
  if (String(order.status) !== "pending_payment") return { ok: false, status: 409, code: "ORDER_NOT_PAYABLE", message: "This order is not awaiting payment." };
  const due = Number(order.amount ?? 0);
  if (String(order.serviceSlug).toLowerCase() !== String(serviceId).toLowerCase() || !(chargeKes >= due) || !(chargeKes > 0)) {
    return { ok: false, status: 400, code: "ORDER_PAYMENT_MISMATCH", message: "Payment does not match this order. Please refresh and try again." };
  }
  return { ok: true };
}

/** PayPal for visit-visa packages: off unless enabled; when on, charge exactly the CURRENT package price. */
export function checkVisitVisaPayPal(enabled: boolean, order: GuardOrder, pkg: { price: number | string | null; active: boolean } | null): GuardResult {
  if (!enabled) return { ok: false, status: 403, code: "PAYPAL_NOT_AVAILABLE_FOR_VISIT_VISA", message: "PayPal isn't available for visit visa help yet. Please pay with M-Pesa." };
  if (String(order.status) !== "pending_payment") return { ok: false, status: 409, code: "ORDER_NOT_PAYABLE", message: "This order is not awaiting payment." };
  const current = Number(pkg?.price ?? 0);
  if (!pkg || pkg.active === false || !(current > 0) || current !== Number(order.amount)) {
    return { ok: false, status: 409, code: "PACKAGE_PRICE_CHANGED", message: "This package's price has changed. Please start a new order." };
  }
  return { ok: true };
}

/** After a confirmed payment: advance the order only if the amount paid covers what is due. */
export function paidAmountCoversOrder(paidKes: number, dueKes: number | string | null): boolean {
  const due = Number(dueKes ?? 0);
  return !(due > 0) || (Number.isFinite(paidKes) && paidKes >= due);
}
