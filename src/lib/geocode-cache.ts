import "server-only";
import { geocodePostalCode } from "@/lib/geocode";
import type { LatLng } from "@/lib/home-location";

const GEOCODE_TTL_MS = 24 * 60 * 60 * 1000;
const GEOCODE_CACHE_SIZE = 500;
// Postal code -> coordinates, per server instance. Postal codes don't move,
// so pages don't wait on OneMap for a code this instance has already seen.
const geocodeCache = new Map<string, { at: number; origin: LatLng | null }>();

/** The cached answer for a postal code: coordinates, null (known bad code), or undefined (not cached). */
export function cachedOrigin(postalCode: string): LatLng | null | undefined {
  const hit = geocodeCache.get(postalCode);
  return hit && Date.now() - hit.at < GEOCODE_TTL_MS ? hit.origin : undefined;
}

export type CachedGeocode = { ok: true; origin: LatLng } | { ok: false; reason: "invalid" | "not_found" | "unavailable" };

/** geocodePostalCode with the per-instance cache. "unavailable" (OneMap having a bad moment) is never remembered. */
export async function geocodeCachedResult(postalCode: string): Promise<CachedGeocode> {
  const hit = cachedOrigin(postalCode);
  if (hit !== undefined) return hit ? { ok: true, origin: hit } : { ok: false, reason: "not_found" };
  const geo = await geocodePostalCode(postalCode);
  if (!geo.ok && geo.reason === "unavailable") return geo;
  const origin = geo.ok ? { latitude: geo.lat, longitude: geo.lng } : null;
  geocodeCache.delete(postalCode);
  geocodeCache.set(postalCode, { at: Date.now(), origin });
  if (geocodeCache.size > GEOCODE_CACHE_SIZE) geocodeCache.delete(geocodeCache.keys().next().value!);
  return origin ? { ok: true, origin } : { ok: false, reason: geo.ok ? "not_found" : geo.reason };
}

/** Coordinates for a postal code, or null for any failure. */
export async function geocodeCached(postalCode: string): Promise<LatLng | null> {
  const result = await geocodeCachedResult(postalCode);
  return result.ok ? result.origin : null;
}
