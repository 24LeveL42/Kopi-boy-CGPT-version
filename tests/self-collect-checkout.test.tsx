import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CartProvider } from "@/lib/cart-context";
import { CartView } from "@/components/CartView";
import { quoteDelivery } from "@/lib/delivery-actions";
import { placeOrder } from "@/lib/order-actions";

/** Self collect at checkout (CartView). Server side: self-collect-orders.test.ts; order page: self-collect-order-page.test.tsx. */

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/cart" }));
vi.mock("@/lib/order-actions", () => ({ placeOrder: vi.fn() }));
vi.mock("@/lib/pricing-actions", () => ({ quoteOrderPricing: vi.fn(async () => null) }));
vi.mock("@/lib/delivery-actions", () => ({ quoteDelivery: vi.fn() }));
vi.mock("@/lib/kitchen-actions", () => ({ isKitchenBlocked: vi.fn(async () => false) }));

const CART = {
  kitchenId: "k1",
  kitchenName: "Aunty May",
  items: [{ menuItemId: "m1", name: "Kopi", price: 2, quantity: 2 }],
};
const ADDRESS = "123 LORONG 1 TOA PAYOH SINGAPORE 310123";

function renderCheckout({ postalCode }: { postalCode?: string } = {}) {
  localStorage.setItem("kb-cart", JSON.stringify(CART));
  if (postalCode) localStorage.setItem("kb-delivery-postal-code", postalCode);
  render(
    <CartProvider>
      <CartView isSignedIn />
    </CartProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: /Proceed to Checkout/ }));
}

const toggle = () => screen.getByRole("switch", { name: "Self collect" });

beforeEach(() => {
  localStorage.clear();
  push.mockReset();
  vi.mocked(placeOrder).mockReset().mockResolvedValue({ ok: true, orderId: "order-1" });
  vi.mocked(quoteDelivery).mockReset().mockResolvedValue({ ok: true, address: ADDRESS, distanceKm: 3.04, fee: 3.3 });
});
afterEach(() => cleanup());

describe("Checkout — Self collect toggle", () => {
  it("is off by default, and checkout is exactly the delivery flow", async () => {
    renderCheckout({ postalCode: "310123" });

    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(await screen.findByText(`Found: ${ADDRESS}`)).toBeInTheDocument();
    expect(screen.getByLabelText("Delivery postal code")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Normal/ })).toBeInTheDocument();
    expect(screen.getByTestId("checkout-delivery-fee")).toHaveTextContent("$3.30");
    expect(screen.getByRole("button", { name: /Confirm Order/ })).toHaveTextContent("$7.30");
  });

  it("delivery's payment box says PayNow / QR only — no Cash", () => {
    renderCheckout({ postalCode: "310123" });
    expect(screen.getByTestId("payment-method-text")).toHaveTextContent(/^PayNow \/ QR$/);
    expect(screen.queryByText(/cash/i)).toBeNull();
  });

  it("ON: hides Normal/Express, the address and the delivery fee; total = food total; no OneMap lookup", async () => {
    renderCheckout();
    fireEvent.click(toggle());

    expect(toggle()).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("button", { name: /Normal/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Express/ })).toBeNull();
    expect(screen.queryByLabelText("Delivery postal code")).toBeNull();
    expect(screen.queryByTestId("delivery-fee-estimate")).toBeNull();
    expect(screen.queryByTestId("checkout-delivery-fee")).toBeNull();
    expect(screen.queryByText(/Delivery Fee/)).toBeNull();
    expect(screen.getByTestId("payment-method-text")).toHaveTextContent("Pay cash or PayNow at the shop when you collect.");
    const confirm = screen.getByRole("button", { name: /Confirm Order/ });
    expect(confirm).toHaveTextContent("$4.00");
    expect(confirm).toBeEnabled(); // no postal code needed
    expect(quoteDelivery).not.toHaveBeenCalled();
  });

  it("ON with a remembered postal code: still no quote, and the cart page hides its delivery fee row too", async () => {
    renderCheckout({ postalCode: "310123" });
    // The delivery quote for the remembered code may already be under way: turning self collect on drops it.
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.getByRole("button", { name: /Confirm Order/ })).toHaveTextContent("$4.00"));
    const quotes = vi.mocked(quoteDelivery).mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(screen.queryByTestId("cart-delivery-fee")).toBeNull();
    expect(screen.getByRole("button", { name: /Proceed to Checkout/ })).toHaveTextContent("$4.00");
    expect(vi.mocked(quoteDelivery).mock.calls.length).toBe(quotes);
  });

  it("places the order with fulfilment pickup, no delivery fields, and expects the food total", async () => {
    renderCheckout({ postalCode: "310123" });
    fireEvent.click(toggle());
    fireEvent.change(screen.getByLabelText(/Note for the kitchen/), { target: { value: " I'll come at 6 " } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Order/ }));

    await waitFor(() => expect(placeOrder).toHaveBeenCalledTimes(1));
    const [kitchenId, items, delivery, options] = vi.mocked(placeOrder).mock.calls[0];
    expect(kitchenId).toBe("k1");
    expect(items).toEqual([{ menuItemId: "m1", quantity: 2 }]);
    expect(delivery).toEqual({ fulfilment: "pickup", scheduledFor: null, notes: "I'll come at 6" });
    expect(options?.expected).toEqual({ foodTotal: 4, deliveryFee: 0 });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/orders/order-1"));
  });

  it("keeps scheduling as the pickup time", async () => {
    renderCheckout();
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: /Schedule/ }));

    const select = screen.getByLabelText("Pickup time") as HTMLSelectElement;
    expect(screen.getByRole("button", { name: /Confirm Order/ })).toBeDisabled();
    expect(screen.getByTestId("time-required")).toHaveTextContent("Choose a pickup time");
    const slot = select.querySelectorAll("option")[1].getAttribute("value")!;
    fireEvent.change(select, { target: { value: slot } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Order/ }));

    await waitFor(() => expect(placeOrder).toHaveBeenCalled());
    expect(vi.mocked(placeOrder).mock.calls[0][2]).toEqual({ fulfilment: "pickup", scheduledFor: slot, notes: null });
  });

  it("turning it back OFF restores the delivery flow", async () => {
    renderCheckout({ postalCode: "310123" });
    fireEvent.click(toggle());
    fireEvent.click(toggle());

    expect(await screen.findByText(`Found: ${ADDRESS}`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirm Order/ })).toHaveTextContent("$7.30");
    fireEvent.click(screen.getByRole("button", { name: /Confirm Order/ }));
    await waitFor(() => expect(placeOrder).toHaveBeenCalled());
    expect(vi.mocked(placeOrder).mock.calls[0][2]).toMatchObject({ deliveryType: "normal", postalCode: "310123" });
    expect(vi.mocked(placeOrder).mock.calls[0][2]).not.toHaveProperty("fulfilment");
  });
});
