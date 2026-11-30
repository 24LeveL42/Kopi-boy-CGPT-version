import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Marketplace } from "@/components/Marketplace";
import { MerchantCard } from "@/components/MerchantCard";
import { CategoryPill } from "@/components/KitchenBadges";
import { CartProvider } from "@/lib/cart-context";
import MerchantPage from "@/app/merchant/[id]/page";
import { findCustomerRegion, findNearbyKitchenIds } from "@/lib/home-actions";
import {
  UNKNOWN_CATEGORY_IMAGE,
  UNKNOWN_CATEGORY_LABEL,
  categoryImage,
  categoryLabel,
  categoryPill,
  normaliseCategory,
} from "@/lib/categories";
import type { Merchant, MerchantCategory } from "@/lib/types";

const db = vi.hoisted(() => ({ category: "hawker" as unknown }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "in"]) builder[m] = () => builder;
      builder.maybeSingle = async () => ({
        data: table === "kitchens" ? { id: "k-1", business_name: "Aunty May", category: db.category, cuisine_type: "chinese", description: null, hero_image: null } : null,
        error: null,
      });
      builder.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      builder.returns = async () => ({ data: [], error: null });
      return builder;
    },
  }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }), notFound: () => { throw new Error("notFound"); } }));
vi.mock("@/lib/home-actions", () => ({ findNearbyKitchenIds: vi.fn(), findCustomerRegion: vi.fn() }));
vi.mock("@/lib/order-actions", () => ({ placeOrder: vi.fn() }));
vi.mock("@/lib/pricing-actions", () => ({ quoteOrderPricing: vi.fn(async () => null) }));
vi.mock("@/lib/kitchen-actions", () => ({ isKitchenBlocked: vi.fn(async () => false) }));
vi.mock("@/lib/delivery-actions", () => ({ quoteDelivery: vi.fn() }));
vi.mock("@/components/TopBar", () => ({ TopBar: () => null }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));

function kitchen(id: string, category: Merchant["category"]): Merchant {
  return {
    id, name: `Kitchen ${id}`, category, cuisine: "Chinese", area: null, blurb: "", rating: 0, ratingCount: 0, etaMinutes: 30, distanceKm: null,
    latitude: null, longitude: null, priceFrom: 5, heroImage: "/categories/hawkers.jpg", avatarImage: "/categories/hawkers.jpg", cuisineType: "chinese",
    menuHighlights: [], isNew: false, liveSince: null,
  };
}

const MERCHANTS = [
  kitchen("cook", "home-cook"),
  kitchen("stall", "hawker"),
  kitchen("resto", "restaurant"),
  kitchen("veg", "vegetarian"),
  kitchen("teh", "drinks-desserts"),
  kitchen("bake", "bakery"),
  kitchen("mystery", null),
];
const names = (el: HTMLElement) => within(el).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const tiles = () => screen.getByRole("tablist", { name: "Merchant categories" });

beforeEach(() => {
  vi.mocked(findNearbyKitchenIds).mockReset().mockResolvedValue({ source: "none", nearbyIds: [] });
  vi.mocked(findCustomerRegion).mockReset().mockResolvedValue(null);
  try {
    sessionStorage.clear();
    localStorage.clear();
  } catch {}
});
afterEach(() => cleanup());

describe("normaliseCategory", () => {
  it("keeps the live slugs", () => {
    for (const slug of ["home-cook", "hawker", "restaurant", "bakery", "vegetarian", "drinks-desserts"]) expect(normaliseCategory(slug)).toBe(slug);
  });

  it("maps the old Customer-app slugs", () => {
    expect(normaliseCategory("bulk-orders")).toBe("vegetarian");
    expect(normaliseCategory("drinks")).toBe("drinks-desserts");
    expect(normaliseCategory(" Drinks-Desserts ")).toBe("drinks-desserts");
  });

  it("returns null for anything unknown, never throws", () => {
    for (const raw of ["sushi-bar", "", "constructor", "__proto__", null, undefined, 42, {}]) expect(normaliseCategory(raw)).toBeNull();
  });
});

describe("unknown categories never crash", () => {
  it("gives a safe label, pill and photo", () => {
    const bogus = "sushi-bar" as MerchantCategory;
    for (const c of [null, undefined, bogus]) {
      expect(categoryLabel(c)).toBe(UNKNOWN_CATEGORY_LABEL);
      expect(categoryPill(c).bg).toBeTruthy();
      expect(categoryImage(c)).toBe(UNKNOWN_CATEGORY_IMAGE);
    }
    expect(categoryImage("restaurant")).toBe("/categories/hawkers.jpg");
    expect(categoryImage("vegetarian")).toBe("/categories/bulk-orders.jpg");
    expect(categoryImage("drinks-desserts")).toBe("/categories/drinks-desserts.jpg");
    expect(categoryImage("bakery")).toBe("/categories/bakers.jpg");
  });

  it("renders a card and a pill for a category we don't know", () => {
    const { container } = render(<><MerchantCard merchant={kitchen("x", "sushi-bar" as MerchantCategory)} /><CategoryPill category={null} /></>);
    expect(within(container).getAllByText("Local Seller").length).toBeGreaterThan(0);
  });

  it("renders the home page with an unknown kitchen listed under All", () => {
    render(<CartProvider><Marketplace merchants={[...MERCHANTS, kitchen("odd", "sushi-bar" as MerchantCategory)]} /></CartProvider>);
    const all = screen.getByRole("heading", { name: "All Cooks & Stalls" }).closest("section")!;
    expect(names(all)).toEqual(expect.arrayContaining(["Kitchen mystery", "Kitchen odd"]));
  });

  it("renders the kitchen page for an unknown category with no cover photo", async () => {
    db.category = "sushi-bar";
    render(<CartProvider>{await MerchantPage({ params: Promise.resolve({ id: "k-1" }) })}</CartProvider>);
    expect(screen.getByRole("heading", { name: "Aunty May" })).toBeInTheDocument();
    expect(screen.getByText("Local Seller")).toBeInTheDocument();
  });
});

describe("legacy slugs still render", () => {
  it.each([
    ["drinks", "Drinks & Desserts"],
    ["bulk-orders", "Vegetarian"],
  ])("kitchen page shows %s as %s", async (raw, label) => {
    db.category = raw;
    render(<CartProvider>{await MerchantPage({ params: Promise.resolve({ id: "k-1" }) })}</CartProvider>);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe("category tiles", () => {
  it("are in order, with no Bakery tile", () => {
    render(<CartProvider><Marketplace merchants={MERCHANTS} /></CartProvider>);
    expect(within(tiles()).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Home Cooks", "Hawkers", "Restaurants", "Vegetarian", "Drinks & Desserts", "All Cuisines"]);
  });

  it.each([
    ["Restaurants", "Kitchen resto"],
    ["Vegetarian", "Kitchen veg"],
    ["Drinks & Desserts", "Kitchen teh"],
  ])("%s shows only its kitchens", (tile, name) => {
    render(<CartProvider><Marketplace merchants={MERCHANTS} /></CartProvider>);
    fireEvent.click(within(tiles()).getByRole("tab", { name: tile }));
    const section = screen.getByRole("heading", { name: tile, level: 2 }).closest("section")!;
    expect(names(section)).toEqual([name]);
  });
});
