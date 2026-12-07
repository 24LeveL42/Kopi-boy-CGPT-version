import "server-only";
import { createClient } from "@/lib/supabase/server";
import { cachedOrigin, geocodeCachedResult } from "@/lib/geocode-cache";
import type { LatLng } from "@/lib/home-location";
import {
  HAWKER_SEARCH_RADIUS_M,
  hawkerSwitchOn,
  openStatus,
  stallOpenStatus,
  walkingMinutes,
  withinWalkingLimit,
  type HawkerItem,
  type OpenStatus,
} from "@/lib/hawker";

/**
 * Hawker browse reads (Kopi Kaki Part 1). Everything goes through the normal
 * server Supabase client (publishable key + the customer's cookies), so RLS
 * only ever shows live centres and active stalls. Never the service role.
 * The customer's coordinates stay here: pages get foods, centres and stalls
 * only, never a latitude or longitude.
 */

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

// ---------------------------------------------------------------------------
// Feature switch
// ---------------------------------------------------------------------------

/** app_feature_flags.hawker.enabled. Any error (table missing, network) counts as off. */
export async function readHawkerFlag(supabase: ServerSupabase): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("app_feature_flags").select("enabled").eq("key", "hawker").maybeSingle<{ enabled: boolean | null }>();
    return !error && data?.enabled === true;
  } catch {
    return false;
  }
}

/** Whether hawker browse is on for this request (see hawkerSwitchOn for the ?hawker=1 rule). */
export async function isHawkerOn(force: boolean, supabase?: ServerSupabase): Promise<boolean> {
  const client = supabase ?? (await createClient());
  const flag = await readHawkerFlag(client);
  return hawkerSwitchOn(flag, force, { vercelEnv: process.env.VERCEL_ENV, nodeEnv: process.env.NODE_ENV });
}

// ---------------------------------------------------------------------------
// Where the customer is
// ---------------------------------------------------------------------------

/** New (uncached) OneMap lookups allowed per minute, per server instance, for signed-out customers. */
const SIGNED_OUT_LOOKUPS_PER_MINUTE = 30;
let lookupTimes: number[] = [];

/** Tests only. */
export function resetHawkerLookupLimitForTests() {
  lookupTimes = [];
}

function takeSignedOutLookup(): boolean {
  const now = Date.now();
  lookupTimes = lookupTimes.filter((t) => now - t < 60_000);
  if (lookupTimes.length >= SIGNED_OUT_LOOKUPS_PER_MINUTE) return false;
  lookupTimes.push(now);
  return true;
}

export type HawkerOrigin =
  | { ok: true; origin: LatLng; source: "postal-code" | "saved-address"; postalCode: string | null }
  | { ok: false; reason: "need-postal" | "invalid" | "not_found" | "unavailable" | "busy" };

async function savedAddress(supabase: ServerSupabase, userId: string) {
  const { data, error } = await supabase
    .from("customer_addresses")
    .select("postal_code, lat, lng")
    .eq("user_id", userId)
    .eq("is_default", true)
    .maybeSingle<{ postal_code: string | null; lat: number | string | null; lng: number | string | null }>();
  if (error || !data) return null;
  return data;
}

async function currentUserId(supabase: ServerSupabase): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * The location to search from: a postal code typed on the hawker screen,
 * else the signed-in customer's default saved address (its stored
 * coordinates, no OneMap call). With neither, the page asks for a postal
 * code (the browser first offers one remembered from checkout).
 */
export async function resolveHawkerOrigin(supabase: ServerSupabase, typedPostalCode: string | null): Promise<HawkerOrigin> {
  const userId = await currentUserId(supabase);

  if (typedPostalCode) {
    if (!/^\d{6}$/.test(typedPostalCode)) return { ok: false, reason: "invalid" };
    if (!userId && cachedOrigin(typedPostalCode) === undefined && !takeSignedOutLookup()) return { ok: false, reason: "busy" };
    const geo = await geocodeCachedResult(typedPostalCode);
    return geo.ok ? { ok: true, origin: geo.origin, source: "postal-code", postalCode: typedPostalCode } : { ok: false, reason: geo.reason };
  }

  if (userId) {
    const saved = await savedAddress(supabase, userId);
    const latitude = Number(saved?.lat);
    const longitude = Number(saved?.lng);
    if (saved?.lat != null && saved?.lng != null && Number.isFinite(latitude) && Number.isFinite(longitude)) {
      const code = saved.postal_code && /^\d{6}$/.test(saved.postal_code) ? saved.postal_code : null;
      return { ok: true, origin: { latitude, longitude }, source: "saved-address", postalCode: code };
    }
  }
  return { ok: false, reason: "need-postal" };
}

/** The postal code to put on a waitlist row: the typed one, else the saved address's. */
export async function waitlistPostalCode(supabase: ServerSupabase, typedPostalCode: string | null): Promise<{ postalCode: string | null; userId: string | null }> {
  const userId = await currentUserId(supabase);
  if (typedPostalCode && /^\d{6}$/.test(typedPostalCode)) return { postalCode: typedPostalCode, userId };
  if (!userId) return { postalCode: null, userId };
  const saved = await savedAddress(supabase, userId);
  const code = saved?.postal_code && /^\d{6}$/.test(saved.postal_code) ? saved.postal_code : null;
  return { postalCode: code, userId };
}

// ---------------------------------------------------------------------------
// Foods, centres, stalls
// ---------------------------------------------------------------------------

export interface HawkerFood {
  id: string;
  name: string;
  imageUrl: string | null;
}

export interface HawkerCentre {
  id: string;
  name: string;
  address: string | null;
  minutes: number;
  status: OpenStatus;
  stallCount: number;
}

export interface HawkerStall {
  id: string;
  name: string;
  unitNo: string | null;
  status: OpenStatus;
  items: HawkerItem[];
}

export type Loaded<T> = { ok: true; data: T } | { ok: false };

type FoodRow = { id: string; name: string; image_url: string | null; sort_order: number };
type CentreRow = { id: string; name: string; address: string | null; opening_hours: unknown; delivery_limit_m: number; straight_m: number; stall_count?: number | string };

function rpcArgs(origin: LatLng) {
  return { p_lat: origin.latitude, p_lng: origin.longitude, p_radius_m: HAWKER_SEARCH_RADIUS_M };
}

function walkable<T extends { straight_m: number; delivery_limit_m: number }>(rows: T[] | null): T[] {
  return (rows ?? []).filter((r) => withinWalkingLimit(Number(r.straight_m), Number(r.delivery_limit_m)));
}

/**
 * Food pictures near the customer: hawker_foods_near (1500 m straight line),
 * narrowed to foods sold at a centre that also passes the walking rule, so a
 * picture never leads to an empty list. If that narrowing read fails the
 * RPC's list is shown as is.
 */
export async function loadHawkerFoods(supabase: ServerSupabase, origin: LatLng): Promise<Loaded<HawkerFood[]>> {
  const [foods, centres] = await Promise.all([
    supabase.rpc("hawker_foods_near", rpcArgs(origin)),
    supabase.rpc("hawker_centres_near", rpcArgs(origin)),
  ]);
  if (foods.error || centres.error) return { ok: false };
  const all = ((foods.data as FoodRow[] | null) ?? []).map((f) => ({ id: f.id, name: f.name, imageUrl: f.image_url || null }));
  const centreIds = walkable(centres.data as CentreRow[] | null).map((c) => c.id);
  if (centreIds.length === 0 || all.length === 0) return { ok: true, data: [] };

  const stalls = await supabase.from("hawker_stalls").select("id").in("centre_id", centreIds).returns<{ id: string }[]>();
  if (stalls.error) return { ok: true, data: all };
  const stallIds = (stalls.data ?? []).map((s) => s.id);
  if (stallIds.length === 0) return { ok: true, data: [] };
  const items = await supabase.from("hawker_stall_items").select("food_id").in("stall_id", stallIds).not("food_id", "is", null).returns<{ food_id: string }[]>();
  if (items.error) return { ok: true, data: all };
  const sold = new Set((items.data ?? []).map((i) => i.food_id));
  return { ok: true, data: all.filter((f) => sold.has(f.id)) };
}

async function foodName(supabase: ServerSupabase, foodId: string): Promise<string | null> {
  const { data } = await supabase.from("hawker_foods").select("name").eq("id", foodId).maybeSingle<{ name: string }>();
  return data?.name ?? null;
}

/** Centres selling a food, nearest first, that pass the walking rule. */
export async function loadHawkerCentres(supabase: ServerSupabase, origin: LatLng, foodId: string, now: Date = new Date()): Promise<Loaded<{ foodName: string | null; centres: HawkerCentre[] }>> {
  const [rows, name] = await Promise.all([
    supabase.rpc("hawker_centres_for_food", { p_food: foodId, ...rpcArgs(origin) }),
    foodName(supabase, foodId),
  ]);
  if (rows.error) return { ok: false };
  const centres = walkable(rows.data as CentreRow[] | null)
    .sort((a, b) => Number(a.straight_m) - Number(b.straight_m))
    .map((c) => ({
      id: c.id,
      name: c.name,
      address: c.address ?? null,
      minutes: walkingMinutes(Number(c.straight_m)),
      status: openStatus(c.opening_hours, now),
      stallCount: Number(c.stall_count ?? 0),
    }));
  return { ok: true, data: { foodName: name, centres } };
}

type ItemRow = { id: string; stall_id: string; name: string; price_cents: number | null; price_type: string | null; price_checked_on: string | null; is_available: boolean | null };

/** The stalls at one centre that sell a food, with those items and prices. */
export async function loadHawkerStalls(
  supabase: ServerSupabase,
  centreId: string,
  foodId: string,
  now: Date = new Date()
): Promise<Loaded<{ centre: { id: string; name: string; address: string | null; status: OpenStatus } | null; foodName: string | null; stalls: HawkerStall[] }>> {
  const [centre, name, stalls] = await Promise.all([
    supabase.from("hawker_centres").select("id, name, address, opening_hours").eq("id", centreId).maybeSingle<{ id: string; name: string; address: string | null; opening_hours: unknown }>(),
    foodName(supabase, foodId),
    supabase.from("hawker_stalls").select("id, name, unit_no, opening_hours").eq("centre_id", centreId).order("name").returns<{ id: string; name: string; unit_no: string | null; opening_hours: unknown }[]>(),
  ]);
  if (centre.error || stalls.error) return { ok: false };
  if (!centre.data) return { ok: true, data: { centre: null, foodName: name, stalls: [] } };

  const stallRows = stalls.data ?? [];
  let items: ItemRow[] = [];
  if (stallRows.length > 0) {
    const read = await supabase
      .from("hawker_stall_items")
      .select("id, stall_id, name, price_cents, price_type, price_checked_on, is_available")
      .in("stall_id", stallRows.map((s) => s.id))
      .eq("food_id", foodId)
      .order("price_cents", { ascending: true, nullsFirst: false })
      .returns<ItemRow[]>();
    if (read.error) return { ok: false };
    items = read.data ?? [];
  }

  const byStall = new Map<string, HawkerItem[]>();
  for (const i of items) {
    const list = byStall.get(i.stall_id) ?? [];
    list.push({
      id: i.id,
      name: i.name,
      priceCents: i.price_cents == null ? null : Number(i.price_cents),
      priceType: i.price_type === "estimate" ? "estimate" : "listed",
      priceCheckedOn: i.price_checked_on,
      isAvailable: i.is_available !== false,
    });
    byStall.set(i.stall_id, list);
  }

  const hawkerStalls = stallRows
    .filter((s) => byStall.has(s.id))
    .map((s) => ({ id: s.id, name: s.name, unitNo: s.unit_no ?? null, status: stallOpenStatus(s.opening_hours, centre.data!.opening_hours, now), items: byStall.get(s.id)! }));

  return {
    ok: true,
    data: {
      centre: { id: centre.data.id, name: centre.data.name, address: centre.data.address ?? null, status: openStatus(centre.data.opening_hours, now) },
      foodName: name,
      stalls: hawkerStalls,
    },
  };
}
