import { describe, it, expect, vi, beforeEach } from "vitest";
import { placeOrder } from "@/lib/order-actions";
import { isKitchenBlocked } from "@/lib/kitchen-actions";
import { getKitchenOrderStatus, OPTIONAL_KITCHEN_COLUMNS } from "@/lib/kitchens";
import { createClient } from "@/lib/supabase/server";
import { quoteDeliveryForPostalCode } from "@/lib/delivery-quote";
import { createAdminClient } from "@/lib/supabase/admin";
import { createFakeAdmin, PLACE_ORDER_MISSING } from "./helpers/fake-admin";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/delivery-quote", () => ({ quoteDeliveryForPostalCode: vi.fn() }));

/**
 * Server side of "sold-out dishes + pause orders" (kitchens.accepting_orders,
 * menu_items.sold_out). Like place-order-blocked.test.ts: kitchens answer
 * from `kitchenResults` in order; menu_items from `menu(columns)`.
 */

type Result = { data: unknown; error: { code?: string; message: string } | null };

const KOPI = { id: "m1", name: "Kopi", price: 2 };

function makeSupabase(kitchenResults: Result[], menu: (columns: string) => Result = () => ({ data: [KOPI], error: null })) {
  const tables: string[] = [];
  const inserts: [string, unknown][] = [];
  const kitchenSelects: string[] = [];
  const menuSelects: string[] = [];
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "customer-1" } } })) },
    from: vi.fn((table: string) => {
      tables.push(table);
      let columns = "";
      const builder: Record<string, unknown> = {};
      builder.select = (cols: string) => {
        columns = cols;
        if (table === "kitchens") kitchenSelects.push(cols);
        if (table === "menu_items") menuSelects.push(cols);
        return builder;
      };
      builder.eq = () => builder;
      builder.in = async () => menu(columns);
      builder.maybeSingle = async () => kitchenResults.shift() ?? { data: null, error: null };
      builder.insert = (values: unknown) => {
        inserts.push([table, values]);
        return { select: () => ({ single: async () => ({ data: { id: "order-1" }, error: null }) }), then: (r: (v: unknown) => void) => r({ error: null }) };
      };
      return builder;
    }),
  };
  return { client, tables, inserts, kitchenSelects, menuSelects };
}

const ITEMS = [{ menuItemId: "m1", quantity: 1 }];
const DELIVERY = { postalCode: "310123", deliveryType: "normal" as const };
const OPEN = { data: { id: "k1", is_live: true, is_blocked: false, accepting_orders: true }, error: null };
const PAUSED = { data: { id: "k1", is_live: true, is_blocked: false, accepting_orders: false }, error: null };
const PAUSED_MESSAGE = "This kitchen isn't taking orders right now. Please try again later.";
const ITEM_GONE = "One of the items in your cart is no longer available.";

let admin: ReturnType<typeof createFakeAdmin>;

function useOldInsertPath() {
  admin = createFakeAdmin(() => ({ error: PLACE_ORDER_MISSING }));
  vi.mocked(createAdminClient).mockReturnValue(admin.client as never);
}

beforeEach(() => {
  vi.mocked(createClient).mockReset();
  admin = createFakeAdmin();
  vi.mocked(createAdminClient).mockReset().mockReturnValue(admin.client as never);
  vi.mocked(quoteDeliveryForPostalCode).mockReset().mockResolvedValue({ ok: true, address: "x", lat: 1.3, lng: 103.8, distanceKm: 3, fee: 3.3 });
});

describe("kitchens.accepting_orders is read with the other optional columns", () => {
  it("is in OPTIONAL_KITCHEN_COLUMNS, so selectKitchens drops it on 42703", () => {
    expect(OPTIONAL_KITCHEN_COLUMNS).toContain("accepting_orders");
  });
});

describe("getKitchenOrderStatus — paused", () => {
  const status = (results: Result[]) => {
    const sb = makeSupabase(results);
    return { sb, run: () => getKitchenOrderStatus(sb.client as never, "k1") };
  };

  it("reads accepting_orders from the database: false is paused", async () => {
    const { sb, run } = status([PAUSED]);
    await expect(run()).resolves.toBe("paused");
    expect(sb.kitchenSelects[0]).toContain("accepting_orders");
  });

  it("true or missing on the row is open", async () => {
    await expect(status([OPEN]).run()).resolves.toBe("open");
    await expect(status([{ data: { id: "k1", is_live: true }, error: null }]).run()).resolves.toBe("open");
  });

  it("blocked wins over paused", async () => {
    await expect(status([{ data: { id: "k1", is_live: true, is_blocked: true, accepting_orders: false }, error: null }]).run()).resolves.toBe("blocked");
  });

  it("drops only accepting_orders when that column doesn't exist yet, keeping the blocked check", async () => {
    const { sb, run } = status([
      { data: null, error: { code: "42703", message: "column kitchens.accepting_orders does not exist" } },
      { data: { id: "k1", is_live: true, is_blocked: true }, error: null },
    ]);
    await expect(run()).resolves.toBe("blocked");
    expect(sb.kitchenSelects[1]).toContain("is_blocked");
    expect(sb.kitchenSelects[1]).not.toContain("accepting_orders");
  });

  it("with neither column: is_live alone, as before", async () => {
    const { sb, run } = status([
      { data: null, error: { code: "42703", message: "column kitchens.is_blocked does not exist" } },
      { data: null, error: { code: "42703", message: "column kitchens.accepting_orders does not exist" } },
      { data: { id: "k1", is_live: true }, error: null },
    ]);
    await expect(run()).resolves.toBe("open");
    expect(sb.kitchenSelects[2]).toBe("id, is_live");
  });

  it("any other error means it can't check: unavailable (no order)", async () => {
    await expect(status([{ data: null, error: { code: "42501", message: "permission denied" } }]).run()).resolves.toBe("unavailable");
  });
});

describe("isKitchenBlocked — cart warning", () => {
  it('answers "paused" for a paused kitchen, true for blocked, false when open', async () => {
    vi.mocked(createClient).mockResolvedValueOnce(makeSupabase([PAUSED]).client as never);
    await expect(isKitchenBlocked("k1")).resolves.toBe("paused");
    vi.mocked(createClient).mockResolvedValueOnce(makeSupabase([{ data: { id: "k1", is_live: true, is_blocked: true }, error: null }]).client as never);
    await expect(isKitchenBlocked("k1")).resolves.toBe(true);
    vi.mocked(createClient).mockResolvedValueOnce(makeSupabase([OPEN]).client as never);
    await expect(isKitchenBlocked("k1")).resolves.toBe(false);
  });
});

describe("placeOrder — paused kitchen", () => {
  it("refuses with the paused message before place_order or any insert", async () => {
    const sb = makeSupabase([PAUSED]);
    vi.mocked(createClient).mockResolvedValue(sb.client as never);

    await expect(placeOrder("k1", ITEMS, DELIVERY)).resolves.toEqual({ ok: false, message: PAUSED_MESSAGE });
    expect(admin.client.rpc).not.toHaveBeenCalled();
    expect(sb.inserts).toEqual([]);
    expect(quoteDeliveryForPostalCode).not.toHaveBeenCalled();
  });

  it("maps place_order's kitchen_paused to the paused message", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase([OPEN]).client as never);
    admin = createFakeAdmin(() => ({ error: { code: "P0001", message: "kitchen_paused" } }));
    vi.mocked(createAdminClient).mockReturnValue(admin.client as never);

    await expect(placeOrder("k1", ITEMS, DELIVERY)).resolves.toEqual({ ok: false, message: PAUSED_MESSAGE });
  });

  it("maps place_order's item_unavailable (sold-out or hidden dish) to the item message", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase([OPEN]).client as never);
    admin = createFakeAdmin(() => ({ error: { code: "P0001", message: "item_unavailable" } }));
    vi.mocked(createAdminClient).mockReturnValue(admin.client as never);

    await expect(placeOrder("k1", ITEMS, DELIVERY)).resolves.toEqual({ ok: false, message: ITEM_GONE });
  });

  it("old insert path: refuses a paused kitchen too, inserting nothing", async () => {
    const sb = makeSupabase([PAUSED]);
    vi.mocked(createClient).mockResolvedValue(sb.client as never);
    useOldInsertPath();

    await expect(placeOrder("k1", ITEMS, DELIVERY)).resolves.toEqual({ ok: false, message: PAUSED_MESSAGE });
    expect(sb.inserts).toEqual([]);
  });

  it("old insert path: refuses when the kitchen can't be checked", async () => {
    const sb = makeSupabase([{ data: null, error: { code: "42501", message: "permission denied" } }]);
    vi.mocked(createClient).mockResolvedValue(sb.client as never);
    useOldInsertPath();

    const result = await placeOrder("k1", ITEMS, DELIVERY);
    expect(result.ok).toBe(false);
    expect(sb.inserts).toEqual([]);
  });
});

describe("placeOrder — old insert path and sold-out dishes", () => {
  it("refuses a sold-out dish and inserts nothing", async () => {
    const sb = makeSupabase([OPEN], () => ({ data: [{ ...KOPI, sold_out: true }], error: null }));
    vi.mocked(createClient).mockResolvedValue(sb.client as never);
    useOldInsertPath();

    await expect(placeOrder("k1", ITEMS, DELIVERY)).resolves.toEqual({ ok: false, message: ITEM_GONE });
    expect(sb.menuSelects[0]).toContain("sold_out");
    expect(sb.inserts).toEqual([]);
  });

  it("places a dish that isn't sold out", async () => {
    const sb = makeSupabase([OPEN], () => ({ data: [{ ...KOPI, sold_out: false }], error: null }));
    vi.mocked(createClient).mockResolvedValue(sb.client as never);
    useOldInsertPath();

    await expect(placeOrder("k1", ITEMS, DELIVERY)).resolves.toEqual({ ok: true, orderId: "order-1" });
    expect(sb.inserts.map(([t]) => t)).toEqual(["orders", "order_items"]);
  });

  it("before the sold_out column exists (42703), places the order as today", async () => {
    const sb = makeSupabase([OPEN], (columns) =>
      columns.includes("sold_out") ? { data: null, error: { code: "42703", message: "column menu_items.sold_out does not exist" } } : { data: [KOPI], error: null }
    );
    vi.mocked(createClient).mockResolvedValue(sb.client as never);
    useOldInsertPath();

    await expect(placeOrder("k1", ITEMS, DELIVERY)).resolves.toEqual({ ok: true, orderId: "order-1" });
    expect(sb.menuSelects).toHaveLength(2);
    expect(sb.menuSelects[1]).not.toContain("sold_out");
  });

  it("refuses when the dishes can't be checked (any other error)", async () => {
    const sb = makeSupabase([OPEN], () => ({ data: null, error: { code: "42501", message: "permission denied" } }));
    vi.mocked(createClient).mockResolvedValue(sb.client as never);
    useOldInsertPath();

    const result = await placeOrder("k1", ITEMS, DELIVERY);
    expect(result.ok).toBe(false);
    expect(sb.inserts).toEqual([]);
  });
});
