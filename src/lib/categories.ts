import type { MerchantCategory } from "./types";

/**
 * The one place the Customer app knows kitchen categories. The slugs match
 * the live kitchens.category values the Partner app writes. Every label,
 * pill colour, fallback photo and home tile is read from here, so a new
 * category is added once.
 */

/** Label for one kitchen (pill, card subtitle, hero slide). */
export const CATEGORY_LABEL: Record<MerchantCategory, string> = {
  "home-cook": "Home Cook",
  hawker: "Hawker",
  restaurant: "Restaurant",
  bakery: "Bakery",
  vegetarian: "Vegetarian",
  "drinks-desserts": "Drinks & Desserts",
};

/** Shown when a kitchen's category is missing or not one we know. */
export const UNKNOWN_CATEGORY_LABEL = "Local Seller";

/**
 * Old Customer-app slugs that never matched the live database. Still
 * accepted so an older row or cached value keeps rendering.
 */
const LEGACY_CATEGORY: Record<string, MerchantCategory> = {
  "bulk-orders": "vegetarian",
  drinks: "drinks-desserts",
};

/**
 * Maps a raw kitchens.category value to a known category, or null when it's
 * missing or unknown. Never throws: a null kitchen still renders, with the
 * fallback label, pill and photo, and is listed only under "All".
 */
export function normaliseCategory(raw: unknown): MerchantCategory | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(CATEGORY_LABEL, value)) return value as MerchantCategory;
  return Object.prototype.hasOwnProperty.call(LEGACY_CATEGORY, value) ? LEGACY_CATEGORY[value] : null;
}

export function categoryLabel(category: MerchantCategory | null | undefined): string {
  return category ? CATEGORY_LABEL[category] ?? UNKNOWN_CATEGORY_LABEL : UNKNOWN_CATEGORY_LABEL;
}

const CATEGORY_PILL: Record<MerchantCategory, { bg: string; fg: string }> = {
  "home-cook": { bg: "var(--kb-cat-homecook-bg)", fg: "var(--kb-cat-homecook-fg)" },
  hawker: { bg: "var(--kb-cat-hawker-bg)", fg: "var(--kb-cat-hawker-fg)" },
  restaurant: { bg: "var(--kb-cat-restaurant-bg)", fg: "var(--kb-cat-restaurant-fg)" },
  bakery: { bg: "var(--kb-cat-bakery-bg)", fg: "var(--kb-cat-bakery-fg)" },
  vegetarian: { bg: "var(--kb-cat-vegetarian-bg)", fg: "var(--kb-cat-vegetarian-fg)" },
  "drinks-desserts": { bg: "var(--kb-cat-drinks-bg)", fg: "var(--kb-cat-drinks-fg)" },
};
const UNKNOWN_PILL = { bg: "var(--kb-cat-other-bg)", fg: "var(--kb-cat-other-fg)" };

export function categoryPill(category: MerchantCategory | null | undefined): { bg: string; fg: string } {
  return (category && CATEGORY_PILL[category]) || UNKNOWN_PILL;
}

const CATEGORY_IMAGE: Record<MerchantCategory, string> = {
  "home-cook": "/categories/home-cooks.jpg",
  hawker: "/categories/hawkers.jpg",
  restaurant: "/categories/hawkers.jpg", // temporary until a restaurant photo exists
  bakery: "/categories/bakers.jpg",
  vegetarian: "/categories/bulk-orders.jpg",
  "drinks-desserts": "/categories/drinks-desserts.jpg",
};
export const UNKNOWN_CATEGORY_IMAGE = "/categories/home-cooks.jpg";

/** The category photo used when a kitchen has no cover photo of its own. */
export function categoryImage(category: MerchantCategory | null | undefined): string {
  return (category && CATEGORY_IMAGE[category]) || UNKNOWN_CATEGORY_IMAGE;
}

export interface CategoryTile {
  id: MerchantCategory | "all";
  label: string;
  image: string;
}

/** Home page tiles, in order. Bakery has no tile; its kitchens show under All. */
export const CATEGORY_TILES: CategoryTile[] = [
  { id: "home-cook", label: "Home Cooks", image: CATEGORY_IMAGE["home-cook"] },
  { id: "hawker", label: "Hawkers", image: CATEGORY_IMAGE.hawker },
  { id: "restaurant", label: "Restaurants", image: CATEGORY_IMAGE.restaurant },
  { id: "vegetarian", label: "Vegetarian", image: CATEGORY_IMAGE.vegetarian },
  { id: "drinks-desserts", label: "Drinks & Desserts", image: CATEGORY_IMAGE["drinks-desserts"] },
  { id: "all", label: "All Cuisines", image: "/categories/home-cooks.jpg" },
];

/** Results heading when a category is chosen: the tile's plural label. */
export function categoryHeading(category: MerchantCategory): string {
  return CATEGORY_TILES.find((t) => t.id === category)?.label ?? CATEGORY_LABEL[category] ?? UNKNOWN_CATEGORY_LABEL;
}
