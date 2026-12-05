import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MerchantCard } from "@/components/MerchantCard";
import { getLiveMerchants, shopIconSrc, shopIconUrl } from "@/lib/kitchens";
import type { Merchant } from "@/lib/types";

const HERO = "https://example.supabase.co/storage/v1/object/public/kitchens/banner.jpg";
const LOGO = "https://example.supabase.co/storage/v1/object/public/kitchens/logo.png";

const db = vi.hoisted(() => ({
  kitchens: [] as Record<string, unknown>[],
  logoMissing: false,
  kitchenColumns: [] as string[],
}));

// Enough of the query builder for getLiveMerchants: every chain method returns
// the builder, and returns() / then() resolve per table. Only the main
// kitchens read (the one naming business_name) is logged and can fail on
// logo_image like before its SQL runs.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      let asked = "";
      const builder: Record<string, unknown> = {};
      builder.select = (columns: string) => {
        asked = columns;
        if (table === "kitchens" && columns.includes("business_name")) db.kitchenColumns.push(columns);
        return builder;
      };
      for (const m of ["eq", "in", "order"]) builder[m] = () => builder;
      const result = () => {
        if (table !== "kitchens" || !asked.includes("business_name")) return { data: [], error: null };
        const cols = asked.split(", ");
        if (db.logoMissing && cols.includes("logo_image")) return { data: null, error: { code: "42703", message: "column kitchens.logo_image does not exist" } };
        return { data: db.kitchens.map((k) => Object.fromEntries(Object.entries(k).filter(([c]) => cols.includes(c)))), error: null };
      };
      builder.returns = async () => result();
      builder.then = (resolve: (v: unknown) => void) => resolve(result());
      return builder;
    },
  }),
}));

function kitchen(overrides: Record<string, unknown> = {}) {
  return { id: "k-1", business_name: "Aunty May", category: "hawker", cuisine_type: "indian", description: null, hero_image: HERO, postal_sector: "46", ...overrides };
}

function merchant(overrides: Partial<Merchant> = {}): Merchant {
  return {
    id: "k-1",
    name: "Aunty May",
    category: "hawker",
    cuisine: "Indian",
    area: "Postal sector 46",
    blurb: "",
    rating: 0,
    ratingCount: 0,
    etaMinutes: 30,
    distanceKm: null,
    latitude: null,
    longitude: null,
    priceFrom: 5,
    heroImage: HERO,
    avatarImage: HERO,
    cuisineType: "indian",
    menuHighlights: [{ name: "Thosai", price: 5 }],
    ...overrides,
  };
}

/** The original URL behind a next/image src (raw, or wrapped in /_next/image?url=...). */
function imageUrl(img: Element): string {
  const src = img.getAttribute("src") ?? "";
  const url = new URL(src, "http://localhost");
  return url.pathname === "/_next/image" ? url.searchParams.get("url") ?? "" : src;
}

afterEach(() => {
  cleanup();
  db.kitchens = [];
  db.logoMissing = false;
  db.kitchenColumns = [];
});

describe("shopIconUrl — the shared icon check", () => {
  it("keeps usable URLs and drops everything else", () => {
    expect(shopIconUrl(LOGO)).toBe(LOGO);
    expect(shopIconUrl(` ${LOGO} `)).toBe(LOGO);
    for (const v of [null, undefined, "", "  ", "not a url", "//cdn.example.com/x.png", "javascript:alert(1)", 7]) expect(shopIconUrl(v)).toBeNull();
  });

  it("is what the kitchen page's shopIconSrc uses, with the banner as fallback", () => {
    expect(shopIconSrc(LOGO, HERO)).toBe(LOGO);
    expect(shopIconSrc("", HERO)).toBe(HERO);
  });
});

describe("MerchantCard (grid) — shop icon", () => {
  it("shows the icon at the bottom-left of the banner, with the name and area to its right", () => {
    const { container } = render(<MerchantCard merchant={merchant({ shopIcon: LOGO })} />);
    const icon = screen.getByTestId("shop-icon");
    expect(icon).toHaveClass("kb-card-shop-icon");
    expect(imageUrl(icon.querySelector("img")!)).toBe(LOGO);
    // Icon, then the name block, in one row.
    const row = icon.parentElement!;
    expect(row.children[0]).toBe(icon);
    expect(within(row.children[1] as HTMLElement).getByRole("heading", { name: "Aunty May" })).toBeInTheDocument();
    expect(row.children[1]).toHaveTextContent("Indian · Postal sector 46");
    // The banner is unchanged: still the first image, still hero.
    expect(imageUrl(container.querySelector("img")!)).toBe(HERO);
  });

  it("with no icon, renders exactly as before (no icon, no wrapper)", () => {
    const none = render(<MerchantCard merchant={merchant()} />).container.innerHTML;
    cleanup();
    const nullIcon = render(<MerchantCard merchant={merchant({ shopIcon: null })} />).container.innerHTML;
    cleanup();
    const emptyIcon = render(<MerchantCard merchant={merchant({ shopIcon: "" })} />).container.innerHTML;
    expect(nullIcon).toBe(none);
    expect(emptyIcon).toBe(none);
    expect(screen.queryByTestId("shop-icon")).toBeNull();
    // The name block sits straight in the bottom row, as before.
    const nameBlock = screen.getByRole("heading", { name: "Aunty May" }).parentElement!;
    expect(nameBlock).toHaveClass("min-w-0");
    expect(nameBlock.parentElement).toHaveClass("flex", "items-end", "justify-between", "gap-2");
  });

  it("removes the icon when it fails to load, leaving the name and banner", () => {
    const { container } = render(<MerchantCard merchant={merchant({ shopIcon: LOGO })} />);
    fireEvent.error(screen.getByTestId("shop-icon").querySelector("img")!);
    expect(screen.queryByTestId("shop-icon")).toBeNull();
    expect(screen.getByRole("heading", { name: "Aunty May" })).toBeInTheDocument();
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(imageUrl(container.querySelector("img")!)).toBe(HERO);
  });

  it("the list card (All Cooks, Favourites) is unchanged and shows no icon", () => {
    render(<MerchantCard merchant={merchant({ shopIcon: LOGO })} variant="list" />);
    expect(screen.queryByTestId("shop-icon")).toBeNull();
  });
});

describe("getLiveMerchants — logo_image only when asked for", () => {
  it("withShopIcons reads logo_image and sets shopIcon", async () => {
    db.kitchens = [kitchen({ logo_image: LOGO }), kitchen({ id: "k-2", logo_image: null }), kitchen({ id: "k-3", logo_image: "  " }), kitchen({ id: "k-4", logo_image: "not a url" })];
    const merchants = await getLiveMerchants({ withShopIcons: true });
    expect(db.kitchenColumns[0].split(", ")).toContain("logo_image");
    const icons = Object.fromEntries(merchants.map((m) => [m.id, m.shopIcon]));
    expect(icons).toEqual({ "k-1": LOGO, "k-2": null, "k-3": null, "k-4": null });
    // The banner is still hero_image.
    expect(merchants.every((m) => m.heroImage === HERO)).toBe(true);
  });

  it("still loads the list, without icons, when the logo_image column doesn't exist", async () => {
    db.logoMissing = true;
    db.kitchens = [kitchen({ logo_image: LOGO })];
    const merchants = await getLiveMerchants({ withShopIcons: true });
    expect(merchants).toHaveLength(1);
    expect(merchants[0].shopIcon).toBeNull();
    expect(db.kitchenColumns).toHaveLength(2);
    expect(db.kitchenColumns[1].split(", ")).not.toContain("logo_image");
  });

  it("by default (Favourites) never asks for logo_image", async () => {
    db.kitchens = [kitchen({ logo_image: LOGO })];
    const merchants = await getLiveMerchants();
    expect(db.kitchenColumns.every((c) => !c.split(", ").includes("logo_image"))).toBe(true);
    expect(merchants[0].shopIcon).toBeNull();
  });
});
