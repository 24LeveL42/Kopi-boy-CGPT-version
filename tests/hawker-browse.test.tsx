import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Marketplace } from "@/components/Marketplace";
import { CartProvider } from "@/lib/cart-context";
import Home from "@/app/page";
import HawkerPage from "@/app/hawker/page";
import { joinHawkerWaitlist } from "@/lib/hawker-actions";
import { isHawkerOn, loadHawkerCentres, loadHawkerFoods, loadHawkerStalls, resetHawkerLookupLimitForTests, resolveHawkerOrigin } from "@/lib/hawker-server";
import { geocodePostalCode } from "@/lib/geocode";
import type { Merchant } from "@/lib/types";

// ---------------------------------------------------------------------------
// A small fake of the server Supabase client: tables, rpc and auth.
// ---------------------------------------------------------------------------

const db = vi.hoisted(() => ({
  flag: false as boolean | null,
  user: null as { id: string } | null,
  tables: {} as Record<string, Record<string, unknown>[]>,
  rpc: {} as Record<string, Record<string, unknown>[]>,
  inserts: [] as { table: string; values: unknown }[],
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  failTable: null as string | null,
}));

function fakeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: db.user } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      db.rpcCalls.push({ name, args });
      return { data: db.rpc[name] ?? [], error: null };
    },
    from(table: string) {
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      const rows = () => {
        if (table === "app_feature_flags") return db.flag === null ? [] : [{ key: "hawker", enabled: db.flag }];
        return (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      };
      const result = () => (db.failTable === table ? { data: null, error: { code: "XX000" } } : { data: rows(), error: null });
      const builder: Record<string, unknown> = {
        select: () => builder,
        order: () => builder,
        returns: () => builder,
        eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), builder),
        in: (col: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), builder),
        not: (col: string) => (filters.push((r) => r[col] != null), builder),
        maybeSingle: async () => {
          const r = result();
          return { data: r.data?.[0] ?? null, error: r.error };
        },
        insert: async (values: unknown) => {
          db.inserts.push({ table, values });
          return { error: null };
        },
        then: (resolve: (v: unknown) => void) => resolve(result()),
      };
      return builder;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));
vi.mock("@/lib/geocode", () => ({ geocodePostalCode: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => router,
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/kitchens", () => ({ getLiveMerchants: vi.fn(async () => []) }));
vi.mock("@/lib/deals-server", () => ({ getActiveDeals: vi.fn(async () => []) }));
vi.mock("@/lib/home-actions", () => ({ findNearbyKitchenIds: vi.fn(async () => ({ source: "none", nearbyIds: [] })), findCustomerRegion: vi.fn(async () => null) }));
vi.mock("@/components/TopBar", () => ({ TopBar: () => null }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));

const CENTRE_NEAR = "11111111-1111-4111-8111-111111111111";
const CENTRE_FAR = "22222222-2222-4222-8222-222222222222";
const FOOD = "33333333-3333-4333-8333-333333333333";
const OTHER_FOOD = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  db.flag = false;
  db.user = null;
  db.tables = {};
  db.rpc = {};
  db.inserts = [];
  db.rpcCalls = [];
  db.failTable = null;
  router.push.mockClear();
  vi.mocked(geocodePostalCode).mockReset();
  resetHawkerLookupLimitForTests();
  vi.stubEnv("VERCEL_ENV", "production");
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function kitchen(id: string, category: Merchant["category"]): Merchant {
  return {
    id, name: `Kitchen ${id}`, category, cuisine: "Chinese", area: null, blurb: "", rating: 0, ratingCount: 0, etaMinutes: 30, distanceKm: null,
    latitude: null, longitude: null, priceFrom: 5, heroImage: "/categories/hawkers.jpg", avatarImage: "/categories/hawkers.jpg", cuisineType: "chinese",
    menuHighlights: [], isNew: false, liveSince: null,
  };
}

// ---------------------------------------------------------------------------
// Switch OFF: exactly as today
// ---------------------------------------------------------------------------

describe("hawker switch OFF", () => {
  it("the Hawkers tile still filters the home list and never leaves the page", () => {
    render(<CartProvider><Marketplace merchants={[kitchen("stall", "hawker"), kitchen("cook", "home-cook")]} /></CartProvider>);
    fireEvent.click(screen.getByRole("tab", { name: "Hawkers" }));
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "Hawkers" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Kitchen stall")).toBeTruthy();
    expect(screen.queryByText("Kitchen cook")).toBeNull();
  });

  it("the home page gives the tile no hawker link, even with ?hawker=1 in Production", async () => {
    const page = (await Home({ searchParams: Promise.resolve({ hawker: "1" }) })) as { props: { hawkerHref: string | null } };
    expect(page.props.hawkerHref).toBeNull();
  });

  it("a missing flag row counts as off", async () => {
    db.flag = null;
    expect(await isHawkerOn(false)).toBe(false);
  });

  it("/hawker sends the customer home", async () => {
    await expect(HawkerPage({ searchParams: Promise.resolve({ hawker: "1", pc: "544692" }) })).rejects.toThrow("redirect:/");
    expect(geocodePostalCode).not.toHaveBeenCalled();
  });

  it("the waitlist action refuses and inserts nothing", async () => {
    const result = await joinHawkerWaitlist({ force: true, postalCode: "544692" });
    expect(result.ok).toBe(false);
    expect(db.inserts).toEqual([]);
  });
});

describe("hawker switch ON", () => {
  it("the Hawkers tile opens hawker browse; other tiles still filter", () => {
    render(<CartProvider><Marketplace merchants={[kitchen("stall", "hawker")]} hawkerHref="/hawker" /></CartProvider>);
    fireEvent.click(screen.getByRole("tab", { name: "Hawkers" }));
    expect(router.push).toHaveBeenCalledWith("/hawker");
    fireEvent.click(screen.getByRole("tab", { name: "Home Cooks" }));
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it("the database flag turns it on; ?hawker=1 does in a Preview", async () => {
    db.flag = true;
    const on = (await Home({ searchParams: Promise.resolve({}) })) as { props: { hawkerHref: string | null } };
    expect(on.props.hawkerHref).toBe("/hawker");

    db.flag = false;
    vi.stubEnv("VERCEL_ENV", "preview");
    const forced = (await Home({ searchParams: Promise.resolve({ hawker: "1" }) })) as { props: { hawkerHref: string | null } };
    expect(forced.props.hawkerHref).toBe("/hawker?hawker=1");
  });
});

// ---------------------------------------------------------------------------
// Data: location, walking rule, no coordinates out
// ---------------------------------------------------------------------------

const ORIGIN = { latitude: 1.38, longitude: 103.88 };

describe("where the customer is", () => {
  it("a signed-in customer's saved address is used without calling OneMap", async () => {
    db.user = { id: "u1" };
    db.tables.customer_addresses = [{ user_id: "u1", is_default: true, postal_code: "544692", lat: "1.38", lng: "103.88" }];
    const origin = await resolveHawkerOrigin(fakeClient() as never, null);
    expect(origin).toEqual({ ok: true, origin: ORIGIN, source: "saved-address", postalCode: "544692" });
    expect(geocodePostalCode).not.toHaveBeenCalled();
  });

  it("with no saved address and no code, it asks for a postal code", async () => {
    expect(await resolveHawkerOrigin(fakeClient() as never, null)).toEqual({ ok: false, reason: "need-postal" });
  });

  it("a typed code goes through OneMap; a bad answer is reported", async () => {
    vi.mocked(geocodePostalCode).mockResolvedValueOnce({ ok: true, lat: 1.38, lng: 103.88, address: "x" });
    expect(await resolveHawkerOrigin(fakeClient() as never, "544692")).toMatchObject({ ok: true, origin: ORIGIN, source: "postal-code" });
    vi.mocked(geocodePostalCode).mockResolvedValueOnce({ ok: false, reason: "unavailable" });
    expect(await resolveHawkerOrigin(fakeClient() as never, "111111")).toEqual({ ok: false, reason: "unavailable" });
  });

  it("caps new signed-out OneMap lookups per minute", async () => {
    vi.mocked(geocodePostalCode).mockResolvedValue({ ok: false, reason: "unavailable" });
    for (let i = 0; i < 30; i++) await resolveHawkerOrigin(fakeClient() as never, String(600000 + i));
    expect(await resolveHawkerOrigin(fakeClient() as never, "700000")).toEqual({ ok: false, reason: "busy" });
    expect(geocodePostalCode).toHaveBeenCalledTimes(30);
  });
});

function centreRow(id: string, straight: number, limit: number, extra: Record<string, unknown> = {}) {
  return { id, name: `Centre ${id.slice(0, 1)}`, address: "1 Road", postal_code: "540000", lat: 1.39, lng: 103.89, opening_hours: null, delivery_limit_m: limit, straight_m: straight, ...extra };
}

describe("centres for a food", () => {
  it("searches 1500 m, keeps only walkable centres, nearest first, and returns no coordinates", async () => {
    db.rpc.hawker_centres_for_food = [centreRow(CENTRE_FAR, 900, 1000, { stall_count: 1 }), centreRow(CENTRE_NEAR, 400, 1000, { stall_count: 2 })];
    db.tables.hawker_foods = [{ id: FOOD, name: "Chicken rice" }];
    const result = await loadHawkerCentres(fakeClient() as never, ORIGIN, FOOD);
    expect(db.rpcCalls[0]).toEqual({ name: "hawker_centres_for_food", args: { p_food: FOOD, p_lat: 1.38, p_lng: 103.88, p_radius_m: 1500 } });
    expect(result.ok && result.data.foodName).toBe("Chicken rice");
    // 900 m x 1.3 = 1170 m > 1000 m limit, so only the near one.
    expect(result.ok && result.data.centres).toEqual([{ id: CENTRE_NEAR, name: "Centre 1", address: "1 Road", minutes: 7, status: "unknown", stallCount: 2 }]);
    expect(JSON.stringify(result)).not.toMatch(/lat|lng|straight/);
  });
});

describe("foods near you", () => {
  it("lists only foods sold at a walkable centre", async () => {
    db.rpc.hawker_foods_near = [{ id: FOOD, name: "Chicken rice", image_url: null, sort_order: 1 }, { id: OTHER_FOOD, name: "Laksa", image_url: null, sort_order: 2 }];
    db.rpc.hawker_centres_near = [centreRow(CENTRE_NEAR, 400, 1000), centreRow(CENTRE_FAR, 1400, 1000)];
    db.tables.hawker_stalls = [{ id: "s1", centre_id: CENTRE_NEAR }, { id: "s2", centre_id: CENTRE_FAR }];
    db.tables.hawker_stall_items = [{ stall_id: "s1", food_id: FOOD }, { stall_id: "s2", food_id: OTHER_FOOD }];
    const result = await loadHawkerFoods(fakeClient() as never, ORIGIN);
    expect(result).toEqual({ ok: true, data: [{ id: FOOD, name: "Chicken rice", imageUrl: null }] });
  });

  it("is empty (coming soon) when no centre is walkable", async () => {
    db.rpc.hawker_foods_near = [{ id: FOOD, name: "Chicken rice", image_url: null, sort_order: 1 }];
    db.rpc.hawker_centres_near = [centreRow(CENTRE_FAR, 1400, 1000)];
    expect(await loadHawkerFoods(fakeClient() as never, ORIGIN)).toEqual({ ok: true, data: [] });
  });
});

describe("stalls at a centre", () => {
  it("shows stalls selling the food with their items; stalls without it are left out", async () => {
    db.tables.hawker_centres = [{ id: CENTRE_NEAR, name: "Buangkok Hawker Centre", address: "70 Compassvale", opening_hours: null }];
    db.tables.hawker_foods = [{ id: FOOD, name: "Chicken rice" }];
    db.tables.hawker_stalls = [
      { id: "s1", centre_id: CENTRE_NEAR, name: "TEST Stall A", unit_no: "#01-01", opening_hours: null },
      { id: "s2", centre_id: CENTRE_NEAR, name: "TEST Stall B", unit_no: null, opening_hours: null },
    ];
    db.tables.hawker_stall_items = [
      { id: "i1", stall_id: "s1", food_id: FOOD, name: "Chicken rice", price_cents: 450, price_type: "listed", price_checked_on: "2026-12-07", is_available: true },
      { id: "i2", stall_id: "s2", food_id: OTHER_FOOD, name: "Laksa", price_cents: 500, price_type: "listed", price_checked_on: null, is_available: true },
    ];
    const result = await loadHawkerStalls(fakeClient() as never, CENTRE_NEAR, FOOD);
    expect(result.ok && result.data.stalls.map((s) => s.name)).toEqual(["TEST Stall A"]);
    expect(result.ok && result.data.stalls[0].items[0]).toEqual({ id: "i1", name: "Chicken rice", priceCents: 450, priceType: "listed", priceCheckedOn: "2026-12-07", isAvailable: true });
  });

  it("a read error is an error state, not an empty list", async () => {
    db.failTable = "hawker_stalls";
    expect(await loadHawkerStalls(fakeClient() as never, CENTRE_NEAR, FOOD)).toEqual({ ok: false });
  });
});

describe("waitlist (switch on)", () => {
  it("inserts the postal code and the centre name as the note, never returning a row", async () => {
    db.flag = true;
    db.tables.hawker_centres = [{ id: CENTRE_NEAR, name: "Buangkok Hawker Centre" }];
    const result = await joinHawkerWaitlist({ postalCode: "544692", centreId: CENTRE_NEAR });
    expect(result).toEqual({ ok: true });
    expect(db.inserts).toEqual([{ table: "hawker_waitlist", values: { user_id: null, postal_code: "544692", note: "Centre: Buangkok Hawker Centre" } }]);
  });

  it("asks for a postal code when there is none", async () => {
    db.flag = true;
    expect(await joinHawkerWaitlist({})).toEqual({ ok: false, message: "Enter your 6-digit postal code first." });
    expect(db.inserts).toEqual([]);
  });
});

