import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import OrdersPage from "@/app/orders/page";
import { hideAllMyPastOrders, hideMyOrder } from "@/lib/order-actions";

/**
 * /orders with self collect orders: reads fulfilment + collected_at, shows
 * the pickup wording, and treats a collected pickup order as a past
 * (finished) order — Remove and Clear all past orders, through the real
 * RemoveOrderButton.
 */

const db = vi.hoisted(() => ({
  orders: [] as Record<string, unknown>[],
  selects: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "customer-1" } } }) },
    from(table: string) {
      const builder: Record<string, unknown> = {};
      builder.select = (columns: string) => {
        if (table === "orders") db.selects.push(columns);
        return builder;
      };
      for (const m of ["eq", "order", "limit", "is"]) builder[m] = () => builder;
      builder.returns = () => Promise.resolve({ data: db.orders, error: null });
      return builder;
    },
  }),
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }), usePathname: () => "/orders" }));
vi.mock("@/lib/order-actions", () => ({ hideMyOrder: vi.fn(), hideAllMyPastOrders: vi.fn() }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kitchen_id: "k1",
    subtotal: 4,
    order_status: "accepted",
    payment_status: "unpaid",
    preparation_status: "not_started",
    created_at: "2026-12-04T02:00:00Z",
    decided_at: "2026-12-04T02:05:00Z",
    ready_at: null,
    kitchens: { business_name: `Kitchen ${id}` },
    delivery_requests: [],
    ...overrides,
  };
}

const card = (id: string) => screen.getByText(`Kitchen ${id}`).closest("li") as HTMLElement;

beforeEach(() => {
  db.orders = [];
  db.selects = [];
  refresh.mockReset();
  vi.mocked(hideMyOrder).mockReset().mockResolvedValue({ ok: true });
  vi.mocked(hideAllMyPastOrders).mockReset().mockResolvedValue({ ok: true });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Order list — self collect", () => {
  it("reads every order column (so fulfilment and collected_at arrive), not a named list", async () => {
    db.orders = [row("a", { fulfilment: "pickup", collected_at: "2026-12-04T02:40:00Z" })];
    render(await OrdersPage());
    expect(db.selects[0].split(",")[0].trim()).toBe("*");
  });

  it("shows the pickup stage wording and the no-show cancel wording", async () => {
    db.orders = [
      row("placed", { fulfilment: "pickup", order_status: "placed", decided_at: null }),
      row("accepted", { fulfilment: "pickup" }),
      row("preparing", { fulfilment: "pickup", preparation_status: "preparing" }),
      row("ready", { fulfilment: "pickup", preparation_status: "ready" }),
      row("collected", { fulfilment: "pickup", preparation_status: "ready", payment_status: "paid", collected_at: "2026-12-04T02:40:00Z" }),
      row("noshow", { fulfilment: "pickup", order_status: "cancelled", cancel_reason: "pickup_not_collected" }),
    ];
    render(await OrdersPage());
    expect(card("placed")).toHaveTextContent("Waiting for kitchen to accept");
    expect(card("accepted")).toHaveTextContent("Accepted");
    expect(card("preparing")).toHaveTextContent("Preparing");
    expect(card("ready")).toHaveTextContent("Ready for pickup");
    expect(card("collected")).toHaveTextContent("Collected");
    expect(card("noshow")).toHaveTextContent("Your order was cancelled because it wasn't collected.");
    expect(screen.queryByText(/rider/i)).toBeNull();
  });

  it("a collected pickup order is a past order: Remove on its card; orders in progress get none", async () => {
    db.orders = [
      row("delivering", { preparation_status: "ready" }), // delivery, still looking for a rider
      row("ready", { fulfilment: "pickup", preparation_status: "ready" }),
      row("collected", { fulfilment: "pickup", collected_at: "2026-12-04T02:40:00Z" }),
      row("delivered", { delivery_requests: [{ status: "completed", accepted_at: null, completed_at: "2026-12-04T03:00:00Z" }] }),
    ];
    render(await OrdersPage());
    expect(within(card("delivering")).queryByTestId("remove-order")).toBeNull();
    expect(within(card("ready")).queryByTestId("remove-order")).toBeNull();
    expect(within(card("collected")).getByTestId("remove-order")).toBeInTheDocument();
    expect(within(card("delivered")).getByTestId("remove-order")).toBeInTheDocument();
  });

  it("Remove on a collected pickup order hides that order and refreshes the list", async () => {
    db.orders = [row("collected", { fulfilment: "pickup", collected_at: "2026-12-04T02:40:00Z" })];
    render(await OrdersPage());
    fireEvent.click(within(card("collected")).getByTestId("remove-order"));
    await waitFor(() => expect(hideMyOrder).toHaveBeenCalledWith("collected"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Clear all past orders shows for a collected pickup order and runs", async () => {
    db.orders = [row("ready", { fulfilment: "pickup", preparation_status: "ready" }), row("collected", { fulfilment: "pickup", collected_at: "2026-12-04T02:40:00Z" })];
    render(await OrdersPage());
    fireEvent.click(screen.getByRole("button", { name: "Clear all past orders" }));
    await waitFor(() => expect(hideAllMyPastOrders).toHaveBeenCalledTimes(1));
  });

  it("no Clear all when the only pickup order is still waiting to be collected", async () => {
    db.orders = [row("ready", { fulfilment: "pickup", preparation_status: "ready" })];
    render(await OrdersPage());
    expect(screen.queryByRole("button", { name: "Clear all past orders" })).toBeNull();
  });
});
