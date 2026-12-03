import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import OrderConfirmationPage, { type OrderRow } from "@/app/orders/[id]/page";
import OrdersPage from "@/app/orders/page";

/** The order page and order list for self collect (pickup) orders. */

const db = vi.hoisted(() => ({
  order: null as Record<string, unknown> | null,
  deliveries: [] as unknown[],
  kitchen: { business_name: "Aunty May", postal_sector: "310123" } as Record<string, unknown>,
  pickupAddress: { data: [{ business_address: "Blk 123 Lorong 1 Toa Payoh #01-01", postal_code: "310123" }], error: null } as { data: unknown; error: unknown },
  rpcCalls: [] as string[],
  rating: { data: null, error: null } as { data: { stars: number } | null; error: unknown },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "customer-1" } } }) },
    rpc(fn: string) {
      db.rpcCalls.push(fn);
      if (fn === "get_pickup_address") return Promise.resolve(db.pickupAddress);
      if (fn === "get_order_paynow") return Promise.resolve({ data: [{ paynow_type: "mobile", paynow_value: "91234567" }], error: null });
      if (fn === "get_order_active_delivery") return Promise.resolve({ data: "dr-1", error: null });
      return Promise.resolve({ data: [{ full_name: "Rider Raj", photo_url: null }], error: null });
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://x/signed" }, error: null }) }) },
    from(table: string) {
      const result = () => {
        if (table === "orders") return { data: db.order, error: null };
        if (table === "kitchens") return { data: db.kitchen, error: null };
        if (table === "ratings") return db.rating;
        if (table === "messages") return { data: null, error: null };
        if (table === "order_items") return { data: [{ id: "i1", name: "Kopi", price: 2, quantity: 2 }], error: null };
        if (table === "complaint_messages") return { count: 0, error: null };
        return { data: db.deliveries, error: null };
      };
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit", "is"]) builder[m] = () => builder;
      builder.maybeSingle = () => Promise.resolve(result());
      builder.returns = () => Promise.resolve(table === "orders" ? { data: db.order ? [db.order] : [], error: null } : result());
      builder.then = (resolve: (v: unknown) => void) => resolve(result());
      return builder;
    },
  }),
}));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/components/OrderRealtimeRefresher", () => ({ OrderRealtimeRefresher: () => null }));
vi.mock("@/components/RiderLocationMap", () => ({ RiderLocationMap: () => <div data-testid="rider-location-map" /> }));
vi.mock("@/components/CancelOrderButton", () => ({ CancelOrderButton: () => <div data-testid="cancel-order" /> }));
vi.mock("@/components/PaymentProofCard", () => ({ PaymentProofCard: () => <div data-testid="payment-proof-card" /> }));
vi.mock("@/components/OrderChat", () => ({ OrderChat: () => <div data-testid="order-chat" /> }));
vi.mock("@/components/PushNotifications", () => ({ PushPrompt: () => null }));
vi.mock("@/components/SupportChat", () => ({ SupportChatToggle: () => null }));
vi.mock("@/components/RemoveOrderButton", () => ({
  RemoveOrderButton: () => <div data-testid="remove-order" />,
  ClearPastOrdersButton: () => <div data-testid="clear-past-orders" />,
}));
vi.mock("@/components/RateOrder", () => ({
  RateOrder: () => <div data-testid="rate-order" />,
  OrderRating: ({ stars }: { stars: number }) => <div data-testid="order-rating">{stars}</div>,
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("notFound"); }, usePathname: () => "/orders" }));

function pickupOrder(overrides: Partial<OrderRow> = {}): OrderRow {
  return {
    id: "order-1",
    kitchen_id: "kitchen-1",
    subtotal: 4,
    food_total: 4,
    discount_total: 0,
    order_status: "placed",
    payment_status: "unpaid",
    preparation_status: "not_started",
    created_at: "2026-12-04T02:00:00Z",
    decided_at: null,
    ready_at: null,
    fulfilment: "pickup",
    collected_at: null,
    delivery_fee_estimate: 0,
    payment_due_at: null,
    ...overrides,
  };
}

async function renderPage(order: OrderRow) {
  db.order = order as unknown as Record<string, unknown>;
  const page = await OrderConfirmationPage({ params: Promise.resolve({ id: "order-1" }) });
  return render(page);
}

const stageText = () => screen.getByText((_, el) => el?.tagName === "P" && /rounded-full/.test(el.className) && el.closest("ol") === null);

beforeEach(() => {
  db.order = null;
  db.deliveries = [];
  db.kitchen = { business_name: "Aunty May", postal_sector: "310123" };
  db.pickupAddress = { data: [{ business_address: "Blk 123 Lorong 1 Toa Payoh #01-01", postal_code: "310123" }], error: null };
  db.rpcCalls = [];
  db.rating = { data: null, error: null };
});
afterEach(cleanup);

describe("Pickup order page — before the kitchen accepts", () => {
  it("shows only the postal sector, never the address, and doesn't ask for it", async () => {
    await renderPage(pickupOrder());

    expect(stageText()).toHaveTextContent("Waiting for kitchen to accept");
    const details = screen.getByTestId("pickup-details");
    expect(within(details).getByTestId("pickup-area")).toHaveTextContent("Postal sector 31");
    expect(details).toHaveTextContent("The pickup address appears here once the kitchen accepts your order.");
    expect(screen.queryByTestId("pickup-address")).toBeNull();
    expect(screen.queryByText(/Lorong 1/)).toBeNull();
    expect(db.rpcCalls).not.toContain("get_pickup_address");
    expect(screen.getByTestId("order-payment-line")).toHaveTextContent("Pay cash or PayNow at the shop when you collect.");
    expect(screen.getByTestId("cancel-order")).toBeInTheDocument(); // still cancellable while placed
  });
});

describe("Pickup order page — accepted", () => {
  it("shows the address from get_pickup_address and 'Collect it and pay at the shop'", async () => {
    await renderPage(pickupOrder({ order_status: "accepted", decided_at: "2026-12-04T02:05:00Z" }));

    expect(db.rpcCalls).toContain("get_pickup_address");
    expect(screen.getByTestId("pickup-address")).toHaveTextContent("Blk 123 Lorong 1 Toa Payoh #01-01");
    expect(screen.getByTestId("pickup-address")).toHaveTextContent("Postal code 310123");
    expect(screen.getByTestId("pickup-collect")).toHaveTextContent("Collect it and pay at the shop");
    expect(stageText()).toHaveTextContent("Accepted");
  });

  it("falls back to the postal sector when get_pickup_address returns nothing", async () => {
    db.pickupAddress = { data: [], error: null };
    await renderPage(pickupOrder({ order_status: "accepted", decided_at: "2026-12-04T02:05:00Z" }));
    expect(screen.queryByTestId("pickup-address")).toBeNull();
    expect(screen.getByTestId("pickup-area")).toHaveTextContent("Postal sector 31");
  });

  it("hides every delivery-only part: rider, arrival, Deliver to, delivery fee, PayNow upload and countdown", async () => {
    db.deliveries = [{ status: "accepted", accepted_at: "2026-12-04T02:10:00Z", completed_at: null }]; // must be ignored
    await renderPage(
      pickupOrder({
        order_status: "accepted",
        decided_at: "2026-12-04T02:05:00Z",
        preparation_status: "ready",
        ready_at: "2026-12-04T02:20:00Z",
        delivery_address_line: "SHOULD NOT SHOW",
        customer_postal_code: "999999",
        delivery_type: "normal",
        delivery_distance_km: 3,
      })
    );

    expect(stageText()).toHaveTextContent("Ready for pickup");
    expect(screen.queryByText(/looking for a rider/i)).toBeNull();
    expect(screen.queryByText(/Rider/)).toBeNull();
    expect(screen.queryByTestId("rider-location-map")).toBeNull();
    expect(screen.queryByTestId("order-chat")).toBeNull();
    expect(screen.queryByTestId("order-eta")).toBeNull();
    expect(screen.queryByTestId("order-delivery-address")).toBeNull();
    expect(screen.queryByTestId("order-postal-code")).toBeNull();
    expect(screen.queryByTestId("order-delivery-type")).toBeNull();
    expect(screen.queryByTestId("order-distance")).toBeNull();
    expect(screen.queryByText(/delivery fee/i)).toBeNull();
    expect(screen.queryByTestId("payment-proof-card")).toBeNull();
    expect(screen.queryByText(/PayNow to/)).toBeNull();
    expect(db.rpcCalls).not.toContain("get_order_paynow");
    expect(db.rpcCalls).not.toContain("get_order_rider");
    expect(screen.getByTestId("order-fulfilment")).toHaveTextContent("Self collect");
    expect(screen.getByTestId("order-total")).toHaveTextContent("$4.00");
  });

  it("uses the pickup progress steps", async () => {
    await renderPage(pickupOrder({ order_status: "accepted", decided_at: "2026-12-04T02:05:00Z", preparation_status: "preparing" }));
    const bar = screen.getByRole("list", { name: "Order progress" });
    expect(within(bar).getAllByRole("listitem").map((li) => li.textContent?.split(",")[0])).toEqual(["Accepted", "Preparing", "Ready for pickup", "Collected"]);
    expect(stageText()).toHaveTextContent("Preparing");
  });
});

describe("Pickup order page — collected and cancelled", () => {
  it("collected: Collected, no address card, payment received, and it can be rated", async () => {
    await renderPage(
      pickupOrder({
        order_status: "accepted",
        decided_at: "2026-12-04T02:05:00Z",
        preparation_status: "ready",
        payment_status: "paid",
        collected_at: "2026-12-04T02:40:00Z",
      })
    );
    expect(stageText()).toHaveTextContent("Collected");
    expect(screen.queryByTestId("pickup-details")).toBeNull();
    expect(screen.getByTestId("order-payment-line")).toHaveTextContent("Payment received");
    expect(screen.getByTestId("rate-order")).toBeInTheDocument();
  });

  it("not collected yet: no rating", async () => {
    await renderPage(pickupOrder({ order_status: "accepted", decided_at: "2026-12-04T02:05:00Z", preparation_status: "ready" }));
    expect(screen.queryByTestId("rate-order")).toBeNull();
  });

  it("cancelled for a no-show says why", async () => {
    await renderPage(pickupOrder({ order_status: "cancelled", cancel_reason: "pickup_not_collected", decided_at: "2026-12-04T03:00:00Z" }));
    expect(screen.getByRole("heading", { name: "Order cancelled" })).toBeInTheDocument();
    expect(screen.getAllByText("Your order was cancelled because it wasn't collected.").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("pickup-details")).toBeNull();
  });
});

describe("Delivery order page — unchanged", () => {
  it("a missing fulfilment is a delivery: PayNow card, arrival estimate and no pickup details", async () => {
    await renderPage(
      pickupOrder({ fulfilment: undefined, order_status: "accepted", decided_at: "2026-12-04T02:05:00Z", delivery_type: "normal", delivery_fee_estimate: 3.3, customer_postal_code: "310123" })
    );
    expect(screen.getByTestId("payment-proof-card")).toBeInTheDocument();
    expect(screen.getByTestId("order-eta")).toBeInTheDocument();
    expect(screen.getByTestId("order-postal-code")).toHaveTextContent("310123");
    expect(screen.queryByTestId("pickup-details")).toBeNull();
    expect(screen.queryByTestId("order-fulfilment")).toBeNull();
    expect(db.rpcCalls).not.toContain("get_pickup_address");
    expect(screen.getByRole("list", { name: "Order progress" })).toHaveAttribute("data-variant", "delivery");
  });
});

describe("Order list — pickup", () => {
  it("a collected pickup order is finished: Remove and Clear past orders show", async () => {
    db.order = { ...pickupOrder({ order_status: "accepted", collected_at: "2026-12-04T02:40:00Z" }), kitchens: { business_name: "Aunty May" }, delivery_requests: [] };
    render(await OrdersPage());
    expect(screen.getByTestId("order-history-row")).toHaveTextContent("Collected");
    expect(screen.getByTestId("remove-order")).toBeInTheDocument();
    expect(screen.getByTestId("clear-past-orders")).toBeInTheDocument();
  });

  it("a pickup order still waiting to be collected is not finished", async () => {
    db.order = { ...pickupOrder({ order_status: "accepted", preparation_status: "ready" }), kitchens: { business_name: "Aunty May" }, delivery_requests: [] };
    render(await OrdersPage());
    expect(screen.getByTestId("order-history-row")).toHaveTextContent("Ready for pickup");
    expect(screen.queryByTestId("remove-order")).toBeNull();
  });
});
