"use server";

import { createClient } from "@/lib/supabase/server";
import { geocodeCached } from "@/lib/geocode-cache";
import { NEW_KITCHENS_RADIUS_KM } from "@/lib/new-kitchens";
import { firstOrigin, kitchensWithin, type KitchenPoint, type ServerNearby } from "@/lib/home-location";
import { toRegion, type RegionCode } from "@/lib/regions";

const MAX_KITCHENS = 1000;

function cleanKitchens(kitchens: unknown): KitchenPoint[] {
  if (!Array.isArray(kitchens)) return [];
  return kitchens.slice(0, MAX_KITCHENS).flatMap((k) => {
    const id = typeof k?.id === "string" ? k.id : null;
    const latitude = Number(k?.latitude);
    const longitude = Number(k?.longitude);
    return id && Number.isFinite(latitude) && Number.isFinite(longitude) ? [{ id, latitude, longitude }] : [];
  });
}

/**
 * "New Kitchens Near You": which of the given kitchens are within
 * NEW_KITCHENS_RADIUS_KM of the signed-in customer's default saved address,
 * else of the postal code remembered from checkout. Returns kitchen ids only
 * — the customer's coordinates stay on the server. Signed-out customers get
 * "none" (no open geocoding proxy, same as lookupPostalCode), and the browser
 * then falls back to a location it already has (resolveNearby). Display only.
 */
export async function findNearbyKitchenIds(postalCode: string, kitchens: KitchenPoint[]): Promise<ServerNearby> {
  const none: ServerNearby = { source: "none", nearbyIds: [] };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return none;

  const code = String(postalCode ?? "").trim();
  const { source, origin } = await firstOrigin([
    [
      "saved-address",
      async () => {
        const { data, error } = await supabase
          .from("customer_addresses")
          .select("lat, lng")
          .eq("user_id", user.id)
          .eq("is_default", true)
          .maybeSingle<{ lat: number | string; lng: number | string }>();
        // A missing table (SQL not run yet) or any error just moves on to the postal code.
        if (error || !data) return null;
        const latitude = Number(data.lat);
        const longitude = Number(data.lng);
        return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
      },
    ],
    ["postal-code", () => (/^\d{6}$/.test(code) ? geocodeCached(code) : null)],
  ] as const);
  if (!origin || source === "none") return none;
  return { source, nearbyIds: kitchensWithin(origin, cleanKitchens(kitchens), NEW_KITCHENS_RADIUS_KM) };
}

/**
 * The customer's own region, for ordering the home page lists: the first two
 * digits of a postal code the app already has, looked up in
 * postal_sector_regions (public, Partner repo docs/supabase-regions.sql).
 * The signed-in customer's default saved address comes first, then the
 * postal code remembered from checkout. With neither the answer is null and
 * there is no region ordering. No geocoding, and only the region code goes
 * back to the browser. Any error is null too: display only.
 */
export async function findCustomerRegion(postalCode: string): Promise<RegionCode | null> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    let code: string | null = null;
    if (user) {
      const { data, error } = await supabase
        .from("customer_addresses")
        .select("postal_code")
        .eq("user_id", user.id)
        .eq("is_default", true)
        .maybeSingle<{ postal_code: string | null }>();
      if (!error && data?.postal_code && /^\d{6}$/.test(data.postal_code)) code = data.postal_code;
    }
    const remembered = String(postalCode ?? "").trim();
    if (!code && /^\d{6}$/.test(remembered)) code = remembered;
    if (!code) return null;

    const { data, error } = await supabase
      .from("postal_sector_regions")
      .select("region")
      .eq("sector", code.slice(0, 2))
      .maybeSingle<{ region: string | null }>();
    return error ? null : toRegion(data?.region);
  } catch {
    return null;
  }
}
