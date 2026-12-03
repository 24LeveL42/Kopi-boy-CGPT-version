/**
 * Blocked merchants — client-safe pieces. A kitchen is blocked when HQ (Boss
 * app) sets its cook's profiles.is_active = false; the database mirrors that
 * onto kitchens.is_blocked (docs/supabase-blocked-merchants.sql). Customers
 * are never told why — only these fixed strings.
 */
export const UNAVAILABLE_LABEL = "Currently unavailable";
export const UNAVAILABLE_ORDER_MESSAGE = "This kitchen is currently unavailable.";

/**
 * Paused kitchens: the cook has switched off kitchens.accepting_orders
 * (default true; a missing column means "taking orders", as before).
 */
export const PAUSED_LABEL = "Not taking orders right now";
export const PAUSED_BANNER = "This kitchen isn't taking orders right now. Please check back later.";
export const PAUSED_ORDER_MESSAGE = "This kitchen isn't taking orders right now. Please try again later.";

/** A dish the cook has marked menu_items.sold_out. */
export const SOLD_OUT_LABEL = "Sold out";

/** Blocked by HQ or paused by the cook: listed, but can't take new orders. */
export function isClosedForOrders(m: { isBlocked?: boolean; acceptingOrders?: boolean }): boolean {
  return m.isBlocked === true || m.acceptingOrders === false;
}

/** Available kitchens first, blocked or paused ones after; otherwise keeps the given order. */
export function sortAvailableFirst<T extends { isBlocked?: boolean; acceptingOrders?: boolean }>(merchants: T[]): T[] {
  return [...merchants].sort((a, b) => Number(isClosedForOrders(a)) - Number(isClosedForOrders(b)));
}

/** Dishes that can be ordered first, sold-out ones last; otherwise keeps the given order. */
export function sortSoldOutLast<T extends { sold_out?: boolean | null }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => Number(a.sold_out === true) - Number(b.sold_out === true));
}
