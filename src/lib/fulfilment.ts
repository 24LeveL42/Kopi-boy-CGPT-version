/**
 * Self collect (pickup) — client-safe pieces. orders.fulfilment is
 * 'delivery' (the default) or 'pickup'; a missing or unknown value is a
 * delivery, so orders and databases from before self collect behave exactly
 * as they always have. The cook sets orders.collected_at when the food is
 * handed over (and marks it paid: the customer pays at the shop).
 */
export type Fulfilment = "delivery" | "pickup";

export function isPickup(order: { fulfilment?: string | null } | null | undefined): boolean {
  return order?.fulfilment === "pickup";
}

/** orders.cancel_reason when the cook cancelled a pickup order nobody collected. */
export const PICKUP_NOT_COLLECTED = "pickup_not_collected";
export const PICKUP_NOT_COLLECTED_MESSAGE = "Your order was cancelled because it wasn't collected.";

/** Checkout's payment box: delivery is paid by PayNow / QR after the cook accepts; pickup at the shop. */
export const DELIVERY_PAYMENT_TEXT = "PayNow / QR";
export const PICKUP_PAYMENT_TEXT = "Pay cash or PayNow at the shop when you collect.";
/** The order page, once a pickup order is accepted. */
export const PICKUP_COLLECT_TEXT = "Collect it and pay at the shop";

/** place_order's refusal when self collect isn't installed (no service role / no function), worded for the customer. */
export const PICKUP_UNAVAILABLE = "Self collect isn't available right now. Please choose delivery.";
