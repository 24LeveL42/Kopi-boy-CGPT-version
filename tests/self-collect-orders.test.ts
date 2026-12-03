import { describe, it, expect, vi, beforeEach } from "vitest";
import { placeOrder } from "@/lib/order-actions";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { quoteDeliveryForPostalCode } from "@/lib/delivery-quote";
import { parsePricingChange } from "@/lib/order-pricing";
import { buildOrderPushPayload } from "@/lib/order-push";
import { loadPickupAddress } from "@/lib/kitchens";
import { getHeader, getStage, isOrderFinished, type OrderRow } from "@/app/orders/[id]/page";
import { createFakeAdmin, PLACE_ORDER_MISSING } from "./helpers/fake-admin";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/delivery-quote", () => ({ quoteDeliveryForPostalCode: vi.fn() }));

/** Self collect (pickup), server side: place_order payload, stages, finished rule, wording. */

const ORDER_ID = "3b9e2c1a-5d4f-4e6a-9b8c-7d6e5f4a3b2c";
const REQUEST_ID = "4c8d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
const ITEMS = [{ menuItemId: "m1", quantity: 2 }];

function makeSupabase(kitchen: unknown = { id: "k1", is_live: true, is_blocked: false, accepting_orders: true }) {
  const tables: string[] = [];
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "customer-1" } } })) },
    from: vi.fn((table: string) => {
      tables.push(table);
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) builder[m] = () => builder;
      builder.maybeSingle = async () => ({ data: kitchen, error: null });
      builder.in = async () => ({ data: [], error: null });
      builder.insert = () => {
        throw new Error("the old insert path must never run for pickup");
      };
      return builder;
    }),
  };
  return { client, tables };
}

let admin: ReturnType<typeof createFakeAdmin>;

beforeEach(() => {
  vi.mocked(createClient).mockReset();
  admin = createFakeAdmin();
  vi.mocked(createAdminClient).mockReset().mockReturnValue(admin.client as never);
  vi.mocked(quoteDeliveryForPostalCode).mockReset();
});

describe("placeOrder — self collect", () => {
  it("sends p_delivery {fulfilment: pickup} only, and p_expected with food_total only", async () => {
    const sb = makeSupabase();
    vi.mocked(createClient).mockResolvedValue(sb.client as never);

    await expect(
      placeOrder("k1", ITEMS, { fulfilment: "pickup" }, { requestId: REQUEST_ID, expected: { foodTotal: 4, deliveryFee: 0 } })
    ).resolves.toEqual({ ok: true, orderId: "order-1" });

    expect(admin.calls).toHaveLength(1);
    const args = admin.calls[0].args;
    expect(args.p_delivery).toEqual({ fulfilment: "pickup" });
    expect(args.p_expected).toEqual({ food_total: 4 });
    expect(args.p_request_id).toBe(REQUEST_ID);
    expect(args.p_kitchen_id).toBe("k1");
    // No OneMap lookup, no quote, no address book.
    expect(quoteDeliveryForPostalCode).not.toHaveBeenCalled();
    expect(sb.tables).not.toContain("customer_addresses");
  });

  it("passes the pickup time and a trimmed note; ignores any delivery fields a caller adds", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase().client as never);
    const later = new Date(Date.now() + 3 * 60 * 60 * 1000);
    later.setUTCMinutes(0, 0, 0);
    const pickup = { fulfilment: "pickup", scheduledFor: later.toISOString(), notes: "  at 6pm  ", postalCode: "310123", deliveryType: "express", addressId: "x" };

    await placeOrder("k1", ITEMS, pickup as never, { expected: { foodTotal: 4, deliveryFee: 9 } });

    expect(admin.calls[0].args.p_delivery).toEqual({ fulfilment: "pickup", scheduled_for: later.toISOString(), notes: "at 6pm" });
    expect(admin.calls[0].args.p_expected).toEqual({ food_total: 4 });
  });

  it("refuses a past pickup time before anything else", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase().client as never);
    const result = await placeOrder("k1", ITEMS, { fulfilment: "pickup", scheduledFor: "2020-01-01T00:00:00Z" });
    expect(result.ok).toBe(false);
    expect(admin.calls).toHaveLength(0);
  });

  it("still refuses a paused or blocked kitchen", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase({ id: "k1", is_live: true, is_blocked: false, accepting_orders: false }).client as never);
    await expect(placeOrder("k1", ITEMS, { fulfilment: "pickup" })).resolves.toEqual({
      ok: false,
      message: "This kitchen isn't taking orders right now. Please try again later.",
    });
    vi.mocked(createClient).mockResolvedValue(makeSupabase({ id: "k1", is_live: true, is_blocked: true }).client as never);
    await expect(placeOrder("k1", ITEMS, { fulfilment: "pickup" })).resolves.toEqual({ ok: false, message: "This kitchen is currently unavailable." });
    expect(admin.calls).toHaveLength(0);
  });

  it("is refused, never placed as a delivery, when place_order isn't available", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase().client as never);
    admin = createFakeAdmin(() => ({ error: PLACE_ORDER_MISSING }));
    vi.mocked(createAdminClient).mockReturnValue(admin.client as never);
    await expect(placeOrder("k1", ITEMS, { fulfilment: "pickup" })).resolves.toEqual({
      ok: false,
      message: "Self collect isn't available right now. Please choose delivery.",
    });

    vi.mocked(createAdminClient).mockReturnValue(null as never);
    await expect(placeOrder("k1", ITEMS, { fulfilment: "pickup" })).resolves.toMatchObject({ ok: false });
  });

  it("a price change on pickup carries no delivery fee", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase().client as never);
    const details = JSON.stringify({ subtotal: 5, discount_total: 0, food_total: 5, delivery_fee: 3.3 });
    admin = createFakeAdmin(() => ({ error: { code: "P0001", message: "pricing_changed", details } }));
    vi.mocked(createAdminClient).mockReturnValue(admin.client as never);

    const result = await placeOrder("k1", ITEMS, { fulfilment: "pickup" }, { expected: { foodTotal: 4, deliveryFee: 0 } });
    expect(result).toMatchObject({ ok: false, pricingChanged: { foodTotal: 5, deliveryFee: 0, total: 5 } });
  });

  it("delivery orders are untouched: p_expected still carries the delivery fee", async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabase().client as never);
    vi.mocked(quoteDeliveryForPostalCode).mockResolvedValue({ ok: true, address: "x", lat: 1.3, lng: 103.8, distanceKm: 3, fee: 3.3 });
    await placeOrder("k1", ITEMS, { deliveryType: "normal", postalCode: "310123" }, { expected: { foodTotal: 4, deliveryFee: 3.3 } });
    expect(admin.calls[0].args.p_expected).toEqual({ food_total: 4, delivery_fee: 3.3 });
    expect(admin.calls[0].args.p_delivery).toMatchObject({ delivery_type: "normal", postal_code: "310123" });
    expect(admin.calls[0].args.p_delivery).not.toHaveProperty("fulfilment");
  });
});

describe("parsePricingChange", () => {
  it("pickup: delivery fee 0 even when DETAIL leaves it out", () => {
    const details = JSON.stringify({ subtotal: 5, discount_total: 1, food_total: 4 });
    expect(parsePricingChange(details)).toBeNull(); // delivery still needs a fee
    expect(parsePricingChange(details, { pickup: true })).toMatchObject({ foodTotal: 4, deliveryFee: 0, total: 4 });
  });
});

function order(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: ORDER_ID,
    kitchen_id: "k1",
    subtotal: 4,
    order_status: "accepted",
    payment_status: "unpaid",
    preparation_status: "not_started",
    created_at: "2026-12-04T02:00:00Z",
    decided_at: "2026-12-04T02:05:00Z",
    ready_at: null,
    fulfilment: "pickup",
    ...overrides,
  };
}

describe("getStage — pickup", () => {
  const COMPLETED = { status: "completed", accepted_at: null, completed_at: "2026-12-04T03:00:00Z" };

  it.each([
    [{ order_status: "placed", decided_at: null }, "Waiting for kitchen to accept", -1],
    [{}, "Accepted", 0.5],
    [{ preparation_status: "preparing" }, "Preparing", 1],
    [{ preparation_status: "ready", ready_at: "2026-12-04T02:30:00Z" }, "Ready for pickup", 2],
    [{ preparation_status: "ready", collected_at: "2026-12-04T02:40:00Z", payment_status: "paid" }, "Collected", 3],
  ] as const)("%o -> %s", (overrides, message, position) => {
    expect(getStage(order(overrides), null)).toMatchObject({ message, position });
  });

  it("never shows a rider stage, even if a delivery_request exists", () => {
    expect(getStage(order({ preparation_status: "ready" }), COMPLETED).message).toBe("Ready for pickup");
  });

  it("delivery stages are unchanged (missing fulfilment = delivery)", () => {
    expect(getStage(order({ fulfilment: undefined, preparation_status: "ready" }), null).message).toBe("Ready — looking for a rider");
    expect(getStage(order({ fulfilment: "delivery" }), COMPLETED).message).toBe("Delivered");
  });
});

describe("isOrderFinished", () => {
  it("pickup: finished once collected (or cancelled/rejected), not before", () => {
    expect(isOrderFinished(order({ preparation_status: "ready" }), [])).toBe(false);
    expect(isOrderFinished(order({ collected_at: "2026-12-04T02:40:00Z" }), [])).toBe(true);
    expect(isOrderFinished(order({ order_status: "cancelled", cancel_reason: "pickup_not_collected" }), [])).toBe(true);
    expect(isOrderFinished(order({ order_status: "rejected" }), [])).toBe(true);
  });

  it("delivery: unchanged — a completed delivery_request, and collected_at means nothing", () => {
    const delivery = order({ fulfilment: undefined, collected_at: "2026-12-04T02:40:00Z" });
    expect(isOrderFinished(delivery, [])).toBe(false);
    expect(isOrderFinished(delivery, [{ status: "completed", accepted_at: null, completed_at: "x" }])).toBe(true);
  });
});

describe("cancelled wording", () => {
  it("pickup_not_collected", () => {
    const o = order({ order_status: "cancelled", cancel_reason: "pickup_not_collected" });
    expect(getStage(o, null).message).toBe("Your order was cancelled because it wasn't collected.");
    expect(getHeader("cancelled", "Aunty May", "pickup_not_collected").subtitle).toBe("Your order was cancelled because it wasn't collected.");
  });

  it("not_paid_in_time and no reason keep their current text", () => {
    expect(getStage(order({ order_status: "cancelled", cancel_reason: "not_paid_in_time" }), null).message).toBe("Cancelled — payment not received in time");
    expect(getHeader("cancelled", "Aunty May", "not_paid_in_time").subtitle).toBe("Your payment wasn't received in time, so this order was cancelled.");
    expect(getStage(order({ order_status: "cancelled", cancel_reason: null }), null).message).toBe("Order was cancelled");
    expect(getHeader("cancelled", "Aunty May", null).subtitle).toBe("The kitchen won't prepare this order.");
  });
});

describe("push wording — pickup", () => {
  it("accepted: collect and pay at the shop, no proof deadline", () => {
    expect(buildOrderPushPayload("order_accepted", ORDER_ID, { fulfilment: "pickup", paymentWindowMinutes: 5 })?.body).toBe(
      "Your order was accepted. Collect it and pay at the shop."
    );
    expect(buildOrderPushPayload("order_accepted", ORDER_ID, { paymentWindowMinutes: 5 })?.body).toMatch(/send your proof within 5 minutes/);
  });

  it("paid on handover, and a no-show cancel", () => {
    expect(buildOrderPushPayload("payment_received", ORDER_ID, { fulfilment: "pickup" })?.body).toBe("Payment received. Enjoy your food!");
    expect(buildOrderPushPayload("payment_received", ORDER_ID, {})?.body).toBe("Payment received. Your food is being prepared.");
    expect(buildOrderPushPayload("order_cancelled", ORDER_ID, { cancelReason: "pickup_not_collected" })?.body).toBe(
      "Your order was cancelled because it wasn't collected."
    );
  });
});

describe("loadPickupAddress", () => {
  const supabaseWith = (result: { data: unknown; error: unknown } | Error) => ({
    rpc: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  });

  it("returns the first row from get_pickup_address for this order", async () => {
    const sb = supabaseWith({ data: [{ business_address: " Blk 1 Toa Payoh ", postal_code: "310001" }], error: null });
    await expect(loadPickupAddress(sb as never, ORDER_ID)).resolves.toEqual({ business_address: "Blk 1 Toa Payoh", postal_code: "310001" });
    expect(sb.rpc).toHaveBeenCalledWith("get_pickup_address", { p_order_id: ORDER_ID });
  });

  it("zero rows, an error, a missing function or a throw is null", async () => {
    await expect(loadPickupAddress(supabaseWith({ data: [], error: null }) as never, ORDER_ID)).resolves.toBeNull();
    await expect(loadPickupAddress(supabaseWith({ data: null, error: { code: "PGRST202", message: "missing" } }) as never, ORDER_ID)).resolves.toBeNull();
    await expect(loadPickupAddress(supabaseWith(new Error("network")) as never, ORDER_ID)).resolves.toBeNull();
  });
});

describe("hideMyOrder / hideAllMyPastOrders — collected pickup orders", () => {
  function rpcClient(result: { data: unknown; error: unknown }) {
    return {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "customer-1" } } })) },
      rpc: vi.fn(async () => result),
    };
  }

  it("hands the order straight to hide_my_order (the database decides finished), and reports success", async () => {
    const { hideMyOrder } = await import("@/lib/order-actions");
    const sb = rpcClient({ data: true, error: null });
    vi.mocked(createClient).mockResolvedValue(sb as never);
    await expect(hideMyOrder(ORDER_ID)).resolves.toEqual({ ok: true });
    expect(sb.rpc).toHaveBeenCalledWith("hide_my_order", { p_order_id: ORDER_ID });
  });

  it("Clear all calls hide_all_my_past_orders", async () => {
    const { hideAllMyPastOrders } = await import("@/lib/order-actions");
    const sb = rpcClient({ data: 2, error: null });
    vi.mocked(createClient).mockResolvedValue(sb as never);
    await expect(hideAllMyPastOrders()).resolves.toEqual({ ok: true });
    expect(sb.rpc).toHaveBeenCalledWith("hide_all_my_past_orders");
  });
});
