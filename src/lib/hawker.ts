/**
 * Kopi Kaki, Part 1: hawker browse. The rules that need no database, kept
 * here so they're tested on their own (tests/hawker.test.ts).
 */

/** Straight-line search radius for the hawker RPCs. The walking rule is applied after. */
export const HAWKER_SEARCH_RADIUS_M = 1500;
/** Straight line to estimated walking distance, until OneMap routing is added. */
export const WALKING_FACTOR = 1.3;
/** Walking speed used for the "about N min" estimate. */
export const WALKING_METRES_PER_MINUTE = 80;

export function estimatedWalkingMetres(straightMetres: number): number {
  return straightMetres * WALKING_FACTOR;
}

/** A centre is shown only when its estimated walking distance is within its own delivery_limit_m. */
export function withinWalkingLimit(straightMetres: number, deliveryLimitMetres: number): boolean {
  if (!Number.isFinite(straightMetres) || !Number.isFinite(deliveryLimitMetres)) return false;
  return estimatedWalkingMetres(straightMetres) <= deliveryLimitMetres;
}

/** Estimated walking minutes, rounded up (at least 1). Shown as "about N min". */
export function walkingMinutes(straightMetres: number): number {
  return Math.max(1, Math.ceil(estimatedWalkingMetres(straightMetres) / WALKING_METRES_PER_MINUTE));
}

// ---------------------------------------------------------------------------
// Opening hours
// ---------------------------------------------------------------------------

/** {"mon":["06:00","22:00"], "tue": null, ...}. null = closed that day; a missing key = unknown. */
export type OpeningHours = Partial<Record<DayKey, [string, string] | null>>;
export type OpenStatus = "open" | "closed" | "unknown";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
type DayKey = (typeof DAYS)[number];
export const HAWKER_TIME_ZONE = "Asia/Singapore";

function minutesOf(hhmm: unknown): number | null {
  if (typeof hhmm !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

/** Day of the week (0 = Sunday) and minutes past midnight, in Singapore time. */
export function singaporeClock(now: Date): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: HAWKER_TIME_ZONE, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

type Span = { open: number; close: number } | null | undefined;

/** A day's entry: a span, null (closed all day), or undefined (unknown / unreadable). */
function daySpan(hours: Record<string, unknown>, day: DayKey): Span {
  if (!Object.prototype.hasOwnProperty.call(hours, day)) return undefined;
  const value = hours[day];
  if (value === null) return null;
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const open = minutesOf(value[0]);
  const close = minutesOf(value[1]);
  return open === null || close === null ? undefined : { open, close };
}

/**
 * Open, closed or unknown right now, in Singapore time. A close earlier than
 * the open means past midnight, so yesterday's late hours count too. Equal
 * open and close means open all day. A null `opening_hours`, or no entry for
 * today, is "unknown": the app then shows nothing rather than "Closed".
 */
export function openStatus(hours: unknown, now: Date = new Date()): OpenStatus {
  if (!hours || typeof hours !== "object" || Array.isArray(hours)) return "unknown";
  const table = hours as Record<string, unknown>;
  const { day, minutes } = singaporeClock(now);
  if (day < 0) return "unknown";

  // Still running from yesterday's overnight hours?
  const yesterday = daySpan(table, DAYS[(day + 6) % 7]);
  if (yesterday && yesterday.close < yesterday.open && minutes < yesterday.close) return "open";

  const today = daySpan(table, DAYS[day]);
  if (today === undefined) return "unknown";
  if (today === null) return "closed";
  if (today.open === today.close) return "open";
  if (today.close > today.open) return minutes >= today.open && minutes < today.close ? "open" : "closed";
  return minutes >= today.open ? "open" : "closed";
}

/** A stall follows its own hours, or the centre's when it has none. */
export function stallOpenStatus(stallHours: unknown, centreHours: unknown, now: Date = new Date()): OpenStatus {
  return stallHours == null ? openStatus(centreHours, now) : openStatus(stallHours, now);
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

export interface HawkerItem {
  id: string;
  name: string;
  priceCents: number | null;
  priceType: "listed" | "estimate";
  priceCheckedOn: string | null;
  isAvailable: boolean;
}

export function formatPrice(cents: number): string {
  return `S$${(cents / 100).toFixed(2)}`;
}

/** "price checked on" date, e.g. 3 Dec 2026. The date column has no time, so it's read as is. */
export function formatCheckedOn(isoDate: string | null): string | null {
  const m = isoDate ? /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate) : null;
  if (!m) return null;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : null;
}

/** The cheapest price among a stall's available items that have a price, or null. */
export function lowestPrice(items: HawkerItem[]): number | null {
  let best: number | null = null;
  for (const item of items) {
    if (!item.isAvailable || item.priceCents == null) continue;
    if (best === null || item.priceCents < best) best = item.priceCents;
  }
  return best;
}

/** The stall to highlight as cheapest: only when 2 or more stalls have a price; ties go to the first. */
export function cheapestStallId(stalls: { id: string; items: HawkerItem[] }[]): string | null {
  let bestId: string | null = null;
  let best = Infinity;
  let priced = 0;
  for (const stall of stalls) {
    const price = lowestPrice(stall.items);
    if (price === null) continue;
    priced++;
    if (price < best) {
      best = price;
      bestId = stall.id;
    }
  }
  return priced >= 2 ? bestId : null;
}

// ---------------------------------------------------------------------------
// Feature switch and page addresses
// ---------------------------------------------------------------------------

/**
 * The hawker feature is on when app_feature_flags.hawker is enabled, or when
 * ?hawker=1 asks for it on a Vercel Preview (or local `next dev`). The URL
 * can never turn it on in Production.
 */
export function hawkerSwitchOn(flagEnabled: boolean, force: boolean, env: { vercelEnv?: string; nodeEnv?: string }): boolean {
  if (flagEnabled) return true;
  return force && (env.vercelEnv === "preview" || env.nodeEnv === "development");
}

export function forceParam(value: unknown): boolean {
  return value === "1" || (Array.isArray(value) && value[0] === "1");
}

export interface HawkerView {
  force?: boolean;
  /** A postal code the customer typed on the hawker screen. */
  pc?: string | null;
  food?: string | null;
  centre?: string | null;
  /** Show the postal code form even when a location is known. */
  change?: boolean;
}

/** The /hawker address for a view; ?hawker=1 is carried along so a Preview stays switched on. */
export function hawkerHref(view: HawkerView = {}): string {
  const params = new URLSearchParams();
  if (view.force) params.set("hawker", "1");
  if (view.pc) params.set("pc", view.pc);
  if (view.food) params.set("food", view.food);
  if (view.centre) params.set("centre", view.centre);
  if (view.change) params.set("change", "1");
  const query = params.toString();
  return query ? `/hawker?${query}` : "/hawker";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function one(value: unknown): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v.trim() : null;
}

/** Reads /hawker's search params; anything malformed is dropped. */
export function parseHawkerView(sp: Record<string, string | string[] | undefined>): Required<HawkerView> {
  const pc = one(sp.pc);
  const food = one(sp.food);
  const centre = one(sp.centre);
  return {
    force: forceParam(sp.hawker),
    pc: pc && /^\d{6}$/.test(pc) ? pc : null,
    food: food && UUID.test(food) ? food : null,
    centre: centre && UUID.test(centre) ? centre : null,
    change: one(sp.change) === "1",
  };
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
