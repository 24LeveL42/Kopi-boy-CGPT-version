import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CartProvider } from "@/lib/cart-context";
import { selectKitchens, shopIconSrc, OPTIONAL_KITCHEN_COLUMNS, KITCHEN_COLUMNS } from "@/lib/kitchens";
import MerchantPage from "@/app/merchant/[id]/page";

const HERO = "https://example.supabase.co/storage/v1/object/public/kitchens/banner.jpg";
const LOGO = "https://example.supabase.co/storage/v1/object/public/kitchens/logo.png";

const db = vi.hoisted(() => ({
  kitchen: {} as Record<string, unknown>,
  /** When true, naming logo_image fails the kitchens read with 42703, like before the SQL runs. */
  logoMissing: false,
  columns: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {};
      let asked = "";
      builder.select = (columns: string) => {
        asked = columns;
        if (table === "kitchens" && columns.includes("business_name")) db.columns.push(columns);
        return builder;
      };
      for (const m of ["eq", "order", "in"]) builder[m] = () => builder;
      builder.maybeSingle = async () => {
        if (table !== "kitchens") return { data: null, error: null };
        if (db.logoMissing && asked.split(", ").includes("logo_image")) {
          return { data: null, error: { code: "42703", message: "column kitchens.logo_image does not exist" } };
        }
        const row: Record<string, unknown> = { id: "k-1", business_name: "Aunty May", category: "hawker", cuisine_type: "chinese", description: null, postal_sector: "46", ...db.kitchen };
        if (!asked.split(", ").includes("logo_image")) delete row.logo_image;
        return { data: row, error: null };
      };
      builder.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      builder.returns = async () => ({ data: [], error: null });
      return builder;
    },
  }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }), notFound: () => { throw new Error("notFound"); } }));
vi.mock("@/lib/order-actions", () => ({ placeOrder: vi.fn() }));
vi.mock("@/lib/pricing-actions", () => ({ quoteOrderPricing: vi.fn(async () => null) }));
vi.mock("@/lib/kitchen-actions", () => ({ isKitchenBlocked: vi.fn(async () => false) }));
vi.mock("@/lib/delivery-actions", () => ({ quoteDelivery: vi.fn() }));

async function renderPage() {
  const page = await MerchantPage({ params: Promise.resolve({ id: "k-1" }) });
  return render(<CartProvider>{page}</CartProvider>);
}

/** The original URL behind a next/image src (raw, or wrapped in /_next/image?url=...). */
function imageUrl(img: HTMLElement): string {
  const src = img.getAttribute("src") ?? "";
  const url = new URL(src, "http://localhost");
  return url.pathname === "/_next/image" ? url.searchParams.get("url") ?? "" : src;
}

const iconImg = () => screen.getByTestId("shop-icon").querySelector("img") as HTMLElement;
/** The banner is the first image on the page, inside the top section. */
const bannerImg = () => document.querySelector("section img") as HTMLElement;

afterEach(() => {
  cleanup();
  db.kitchen = {};
  db.logoMissing = false;
  db.columns = [];
});

describe("shopIconSrc — icon or banner", () => {
  it("uses logo_image when it is a usable URL", () => {
    expect(shopIconSrc(LOGO, HERO)).toBe(LOGO);
    expect(shopIconSrc(`  ${LOGO}  `, HERO)).toBe(LOGO);
    expect(shopIconSrc("/images/logo.png", HERO)).toBe("/images/logo.png");
  });

  it("falls back to the banner for null, missing, empty or blank", () => {
    for (const v of [null, undefined, "", "   "]) expect(shopIconSrc(v, HERO)).toBe(HERO);
  });

  it("falls back to the banner for values that aren't image URLs", () => {
    for (const v of ["not a url", "//cdn.example.com/x.png", "javascript:alert(1)", "data:image/png;base64,AAA", 42, {}]) {
      expect(shopIconSrc(v, HERO)).toBe(HERO);
    }
  });
});

describe("selectKitchens — extra optional columns", () => {
  it("adds them only to the read that asks, and the shared lists don't include logo_image", async () => {
    const asked: string[] = [];
    await selectKitchens(async (columns) => (asked.push(columns), { data: [], error: null }));
    await selectKitchens(async (columns) => (asked.push(columns), { data: [], error: null }), ["logo_image"]);
    expect(asked[0].split(", ")).not.toContain("logo_image");
    expect(asked[1].split(", ")).toContain("logo_image");
    expect([...KITCHEN_COLUMNS, ...OPTIONAL_KITCHEN_COLUMNS]).not.toContain("logo_image");
  });

  it("drops a missing extra column and retries, keeping the others", async () => {
    const asked: string[] = [];
    const result = await selectKitchens(async (columns) => {
      asked.push(columns);
      return columns.includes("logo_image")
        ? { data: null, error: { code: "42703", message: "column kitchens.logo_image does not exist" } }
        : { data: [{ id: "k-1" }], error: null };
    }, ["logo_image"]);
    expect(result.data).toEqual([{ id: "k-1" }]);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain("postal_sector");
    expect(asked[1]).not.toContain("logo_image");
  });
});

describe("Kitchen page — shop icon", () => {
  it("shows logo_image in the icon when set, and the banner keeps hero_image", async () => {
    db.kitchen = { hero_image: HERO, logo_image: LOGO };
    await renderPage();
    expect(imageUrl(iconImg())).toBe(LOGO);
    expect(imageUrl(bannerImg())).toBe(HERO);
    expect(db.columns[0].split(", ")).toContain("logo_image");
  });

  it("shows the banner in the icon when logo_image is null", async () => {
    db.kitchen = { hero_image: HERO, logo_image: null };
    await renderPage();
    expect(imageUrl(iconImg())).toBe(HERO);
    expect(imageUrl(bannerImg())).toBe(HERO);
  });

  it("shows the banner in the icon when logo_image is an empty string", async () => {
    db.kitchen = { hero_image: HERO, logo_image: "" };
    await renderPage();
    expect(imageUrl(iconImg())).toBe(HERO);
  });

  it("still shows the kitchen, icon = banner, when the logo_image column isn't installed yet", async () => {
    db.logoMissing = true;
    db.kitchen = { hero_image: HERO, logo_image: LOGO };
    await renderPage();
    expect(screen.getByRole("heading", { name: "Aunty May" })).toBeInTheDocument();
    expect(imageUrl(iconImg())).toBe(HERO);
    expect(imageUrl(bannerImg())).toBe(HERO);
    expect(db.columns).toHaveLength(2);
    expect(db.columns[1].split(", ")).not.toContain("logo_image");
  });

  it("switches the icon to the banner when the icon image fails to load", async () => {
    db.kitchen = { hero_image: HERO, logo_image: LOGO };
    await renderPage();
    fireEvent.error(iconImg());
    expect(imageUrl(iconImg())).toBe(HERO);
    expect(imageUrl(bannerImg())).toBe(HERO);
  });

  it("keeps the icon's box (size, rounding, border) unchanged", async () => {
    db.kitchen = { hero_image: HERO, logo_image: LOGO };
    await renderPage();
    const box = screen.getByTestId("shop-icon");
    expect(box).toHaveClass("kb-merchant-avatar");
    expect(iconImg()).toHaveAttribute("sizes", "68px");
    expect(iconImg()).toHaveClass("object-cover");
  });

  it("with no hero and no logo, icon and banner both use the category picture, as before", async () => {
    db.kitchen = { hero_image: null, logo_image: null };
    await renderPage();
    expect(imageUrl(iconImg())).toBe(imageUrl(bannerImg()));
  });
});
