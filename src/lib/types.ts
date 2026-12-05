/**
 * Domain types — Feature #001 scope.
 *
 * Only what the customer marketplace needs to render is modeled here.
 * Order/payment/delivery/rating state machines from the handover doc
 * (sections 24) are intentionally NOT modeled yet — they belong to
 * Features #005–#010. Do not expand this file to cover them early;
 * add a new file per feature so this stays a marketplace-only model.
 */

import type { RegionCode } from "./regions";

/** Live kitchens.category slugs. Raw values go through normaliseCategory (src/lib/categories.ts). */
export type MerchantCategory = "home-cook" | "hawker" | "restaurant" | "bakery" | "vegetarian" | "drinks-desserts";

export type CuisineType = "chinese" | "halal" | "indian" | "western";

export interface CuisineDef {
  id: CuisineType | "all";
  label: string;
}

export interface CategoryDef {
  id: MerchantCategory | "all";
  label: string;
}

export interface MenuHighlight {
  name: string;
  price: number; // SGD
}

export interface Merchant {
  id: string;
  name: string;
  /** Null when the kitchen's category is missing or unknown: shown as "Local Seller", listed only under All. */
  category: MerchantCategory | null;
  cuisine: string;
  /**
   * "Postal sector 31" (formatKitchenArea in src/lib/kitchens.ts) — the only
   * location shown to customers, never the street address or full postal
   * code. Null when the cook hasn't set kitchens.postal_sector.
   */
  area: string | null;
  blurb: string;
  rating: number; // 0-5, average of ratings (0 when ratingCount is 0)
  ratingCount: number;
  etaMinutes: number;
  // null until the customer has shared their location (see
  // src/lib/use-customer-location.ts) and the kitchen has coordinates of its
  // own — computed client-side via Haversine, not stored on the kitchen row.
  distanceKm: number | null;
  /** Rounded to 2 decimals (about 1.1 km) — never the kitchen's exact spot (loadKitchenLocations). */
  latitude: number | null;
  longitude: number | null;
  priceFrom: number; // SGD, cheapest menu item
  heroImage: string;
  avatarImage: string;
  cuisineType: CuisineType;
  menuHighlights: MenuHighlight[];
  /** Inside its first NEW_KITCHEN_DAYS since liveSince (src/lib/new-kitchens.ts) — backs the green NEW pill. */
  isNew?: boolean;
  /** When the kitchen went live: kitchens.live_since once that column exists, else created_at. Null when unreadable. */
  liveSince?: string | null;
  /** The cook's own cover photo (kitchens.hero_image) — null when heroImage is only the category picture. */
  coverImage?: string | null;
  /** The first menu item photo, if any — the hero slide's second choice after the cover photo. */
  menuPhoto?: string | null;
  /** From the cook's HQ-approved application (never self-set) — backs the "Registered business" badge. */
  businessUen?: string | null;
  /** HQ has blocked this cook (kitchens.is_blocked) — shown as "Currently unavailable", no new orders. */
  isBlocked?: boolean;
  /** The cook is taking orders (kitchens.accepting_orders). Missing or unreadable counts as true; false shows "Not taking orders right now". */
  acceptingOrders?: boolean;
  /** North / South / East / West (kitchens.region, via loadKitchenRegions). Null when unknown or unreadable. */
  region?: RegionCode | null;
  /** The shop's own small icon (kitchens.logo_image via shopIconUrl), home page only. Null = no icon, card as before. */
  shopIcon?: string | null;
}
