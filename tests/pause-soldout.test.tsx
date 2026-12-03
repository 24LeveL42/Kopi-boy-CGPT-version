import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MerchantCard } from "@/components/MerchantCard";
import { MenuItemRow } from "@/components/MenuItemRow";
import { CartView } from "@/components/CartView";
import { CartProvider } from "@/lib/cart-context";
import { sortAvailableFirst, sortSoldOutLast } from "@/lib/kitchen-availability";
import { orderByCloseness } from "@/lib/regions";
import { isKitchenBlocked } from "@/lib/kitchen-actions";
import { quoteDelivery } from "@/lib/delivery-actions";
import MerchantPage from "@/app/merchant/[id]/page";
import type { MenuOptionGroup } from "@/lib/menu-options";
import type { Merchant } from "@/lib/types";

/**
 * Customer side of "sold-out dishes + pause orders": menu_items.sold_out and
 * kitchens.accepting_orders. Both columns may not exist yet, so every screen
 * must look exactly as today without them. Server side: pause-soldout-orders.test.ts.
 */

const db = vi.hoisted(() => ({
  kitchen: null as Record<string, unknown> | null,
  menuItems: [] as Record<string, unknown>[],
  soldOutColumn: true,
  menuSelects: [] as string[],
}));

// Like blocked-merchants.test.tsx, plus: menu_items answers 42703 when it is
// asked for sold_out before that column exists (db.soldOutColumn = false).
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      let columns = "";
      const builder: Record<string, unknown> = {};
      builder.select = (c: string) => {
        columns = c;
        if (table === "menu_items") db.menuSelects.push(c);
        return builder;
      };
      for (const m of ["eq", "order"]) builder[m] = () => builder;
      builder.maybeSingle = async () => ({ data: table === "kitchens" ? db.kitchen : null, error: null });
      builder.then = (resolve: (v: unknown) => void) => {
        if (!db.soldOutColumn && columns.includes("sold_out")) {
          return resolve({ data: null, error: { code: "42703", message: "column menu_items.sold_out does not exist" } });
        }
        // Without the column, rows don't carry it.
        resolve({
          data: db.soldOutColumn ? db.menuItems : db.menuItems.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "sold_out"))),
          error: null,
        });
      };
      builder.returns = async () => ({ data: [], error: null });
      return builder;
    },
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/order-actions", () => ({ placeOrder: vi.fn() }));
vi.mock("@/lib/pricing-actions", () => ({ quoteOrderPricing: vi.fn(async () => null) }));
vi.mock("@/lib/kitchen-actions", () => ({ isKitchenBlocked: vi.fn() }));
vi.mock("@/lib/delivery-actions", () => ({ quoteDelivery: vi.fn() }));

function merchant(overrides: Partial<Merchant> = {}): Merchant {
  return {
    id: "k-1",
    name: "Ah Seng Char Kway Teow",
    category: "hawker",
    cuisine: "Chinese",
    area: "Postal sector 31",
    blurb: "",
    rating: 4.5,
    ratingCount: 3,
    etaMinutes: 30,
    distanceKm: null,
    latitude: null,
    longitude: null,
    priceFrom: 5,
    heroImage: "/categories/hawkers.jpg",
    avatarImage: "/categories/hawkers.jpg",
    cuisineType: "chinese",
    menuHighlights: [{ name: "Char Kway Teow", price: 5 }],
    isNew: true,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  db.kitchen = null;
  db.menuItems = [];
  db.soldOutColumn = true;
  db.menuSelects = [];
  vi.mocked(isKitchenBlocked).mockReset().mockResolvedValue(false);
  vi.mocked(quoteDelivery).mockReset().mockResolvedValue({ ok: true, address: "1 TOA PAYOH", distanceKm: 3, fee: 3.3 });
});
afterEach(cleanup);

describe("MerchantCard — paused kitchen", () => {
  for (const variant of ["grid", "list"] as const) {
    it(`greys a paused kitchen's ${variant} card with "Not taking orders right now", still opening the shop`, () => {
      const { container } = render(<MerchantCard merchant={merchant({ acceptingOrders: false })} variant={variant} />);
      const link = within(container).getByRole("link");
      expect(link).toHaveClass("is-unavailable");
      expect(link).not.toHaveClass("group");
      const pill = within(container).getByTestId("paused-badge");
      expect(pill).toHaveTextContent("Not taking orders right now");
      expect(pill).toHaveClass("kb-unavailable-pill"); // the same grey pill as blocked
      expect(within(container).queryByTestId("unavailable-badge")).toBeNull();
      expect(link).toHaveAttribute("href", "/merchant/k-1");
    });

    it(`treats a missing accepting_orders (${variant}) as taking orders, like today`, () => {
      const { container } = render(<MerchantCard merchant={merchant({ acceptingOrders: undefined })} variant={variant} />);
      expect(within(container).getByRole("link")).not.toHaveClass("is-unavailable");
      expect(within(container).queryByTestId("paused-badge")).toBeNull();
    });
  }

  it("shows only the blocked pill when a kitchen is both blocked and paused", () => {
    const { container } = render(<MerchantCard merchant={merchant({ isBlocked: true, acceptingOrders: false })} />);
    expect(within(container).getByTestId("unavailable-badge")).toHaveTextContent("Currently unavailable");
    expect(within(container).queryByTestId("paused-badge")).toBeNull();
  });
});

describe("sorting — paused next to blocked", () => {
  it("sortAvailableFirst puts paused kitchens with blocked ones, after available, keeping order otherwise", () => {
    const list = [merchant({ id: "a", acceptingOrders: false }), merchant({ id: "b" }), merchant({ id: "c", isBlocked: true }), merchant({ id: "d", acceptingOrders: true })];
    expect(sortAvailableFirst(list).map((m) => m.id)).toEqual(["b", "d", "a", "c"]);
  });

  it("orderByCloseness keeps paused kitchens after every available one", () => {
    const list = [merchant({ id: "a", region: "north", acceptingOrders: false }), merchant({ id: "b", region: "east" })];
    expect(orderByCloseness(list, { customerRegion: "north" }).map((m) => m.id)).toEqual(["b", "a"]);
  });

  it("sortSoldOutLast keeps the menu order, sold-out dishes last", () => {
    const items = [{ id: "1", sold_out: true }, { id: "2" }, { id: "3", sold_out: false }, { id: "4", sold_out: true }, { id: "5", sold_out: null }];
    expect(sortSoldOutLast(items).map((i) => i.id)).toEqual(["2", "3", "5", "1", "4"]);
  });
});

describe("MenuItemRow — sold-out dish", () => {
  const ITEM = { id: "m1", name: "Kopi", price: 2, photo_url: null };
  const GROUPS: MenuOptionGroup[] = [
    { id: "g1", name: "Sugar", required: false, maxPicks: 1, options: [{ id: "o1", name: "Less sweet", price: 0, soldOut: false }] },
  ] as MenuOptionGroup[];

  function renderRow(props: Partial<Parameters<typeof MenuItemRow>[0]> = {}) {
    return render(
      <CartProvider>
        <MenuItemRow kitchenId="k1" kitchenName="Aunty May" item={ITEM} soldOut {...props} />
      </CartProvider>
    );
  }

  it("greys the row, shows a Sold out pill and disables +", () => {
    const { container } = renderRow();
    expect(container.querySelector("article")).toHaveClass("is-sold-out");
    expect(screen.getByTestId("sold-out-pill")).toHaveTextContent("Sold out");
    const add = screen.getByRole("button", { name: "Add Kopi to cart" });
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(localStorage.getItem("kb-cart")).toBeNull();
  });

  it("the detail sheet's button says Sold out and is disabled", () => {
    renderRow();
    fireEvent.click(screen.getByText("Kopi"));
    expect(screen.getByRole("button", { name: "Sold out" })).toBeDisabled();
  });

  it("with add-ons: + is disabled and the AddOnSheet never opens", () => {
    renderRow({ groups: GROUPS });
    const add = screen.getByRole("button", { name: "Add Kopi to cart" });
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText("Kopi"));
    expect(screen.getByRole("button", { name: "Sold out" })).toBeDisabled();
  });

  it("already in the cart: increase is disabled, − still removes it", () => {
    localStorage.setItem("kb-cart", JSON.stringify({ kitchenId: "k1", kitchenName: "Aunty May", items: [{ menuItemId: "m1", name: "Kopi", price: 2, quantity: 2 }] }));
    renderRow();
    expect(screen.getByRole("button", { name: "Increase Kopi quantity" })).toBeDisabled();
    const decrease = screen.getByRole("button", { name: "Decrease Kopi quantity" });
    expect(decrease).toBeEnabled();
    fireEvent.click(decrease);
    fireEvent.click(screen.getByRole("button", { name: "Decrease Kopi quantity" }));
    expect(screen.getByRole("button", { name: "Add Kopi to cart" })).toBeDisabled();
  });

  it("a dish that isn't sold out is unchanged", () => {
    const { container } = renderRow({ soldOut: false });
    expect(container.querySelector("article")).not.toHaveClass("is-sold-out");
    expect(screen.queryByTestId("sold-out-pill")).toBeNull();
    expect(screen.getByRole("button", { name: "Add Kopi to cart" })).toBeEnabled();
  });
});

describe("Merchant page — sold-out dishes and paused kitchen", () => {
  const KITCHEN = { id: "k-1", business_name: "Aunty May", category: "hawker", cuisine_type: "chinese", description: null, hero_image: null };
  const ITEMS = [
    { id: "m1", name: "Kopi", price: 2, photo_url: null, sold_out: true },
    { id: "m2", name: "Kaya Toast", price: 3, photo_url: null, sold_out: false },
    { id: "m3", name: "Teh", price: 1.8, photo_url: null, sold_out: false },
  ];

  async function renderPage() {
    const page = await MerchantPage({ params: Promise.resolve({ id: "k-1" }) });
    return render(<CartProvider>{page}</CartProvider>);
  }

  it("reads sold_out, counts only available dishes and lists sold-out ones last", async () => {
    db.kitchen = KITCHEN;
    db.menuItems = ITEMS;
    await renderPage();

    expect(db.menuSelects[0]).toContain("sold_out");
    expect(screen.getByText("2 items available")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Kaya Toast", "Teh", "Kopi"]);
    expect(screen.getByRole("button", { name: "Add Kopi to cart" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add Teh to cart" })).toBeEnabled();
    expect(screen.queryByTestId("kitchen-paused")).toBeNull();
  });

  it("still shows the whole menu, as today, before the sold_out column exists (42703 fallback)", async () => {
    db.kitchen = KITCHEN;
    db.menuItems = ITEMS;
    db.soldOutColumn = false;
    await renderPage();

    expect(db.menuSelects).toHaveLength(2);
    expect(db.menuSelects[1]).not.toContain("sold_out");
    expect(screen.getByText("3 items available")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Kopi", "Kaya Toast", "Teh"]);
    expect(screen.queryByTestId("sold-out-pill")).toBeNull();
    for (const b of screen.getAllByRole("button", { name: /^Add .* to cart$/ })) expect(b).toBeEnabled();
  });

  it("paused: shows the banner and disables adding exactly like blocked", async () => {
    db.kitchen = { ...KITCHEN, accepting_orders: false };
    db.menuItems = ITEMS;
    await renderPage();

    expect(screen.getByTestId("kitchen-paused")).toHaveTextContent("This kitchen isn't taking orders right now. Please check back later.");
    expect(screen.queryByText(/currently unavailable/i)).toBeNull();
    const addButtons = screen.getAllByRole("button", { name: /^Add .* to cart$/ });
    expect(addButtons).toHaveLength(3);
    for (const b of addButtons) expect(b).toBeDisabled();

    fireEvent.click(screen.getByText("Kaya Toast"));
    expect(screen.getByRole("button", { name: "Not taking orders right now" })).toBeDisabled();
    fireEvent.click(addButtons[0]);
    expect(localStorage.getItem("kb-cart")).toBeNull();
  });

  it("no accepting_orders on the row (column missing) means open, as today", async () => {
    db.kitchen = KITCHEN;
    db.menuItems = ITEMS.map((i) => ({ ...i, sold_out: false }));
    await renderPage();
    expect(screen.queryByTestId("kitchen-paused")).toBeNull();
    for (const b of screen.getAllByRole("button", { name: /^Add .* to cart$/ })) expect(b).toBeEnabled();
  });
});

describe("Cart + checkout — paused kitchen", () => {
  const CART = { kitchenId: "k1", kitchenName: "Aunty May", items: [{ menuItemId: "m1", name: "Kopi", price: 2, quantity: 1 }] };

  function renderCart() {
    localStorage.setItem("kb-cart", JSON.stringify(CART));
    localStorage.setItem("kb-delivery-postal-code", "310123");
    render(
      <CartProvider>
        <CartView isSignedIn />
      </CartProvider>
    );
  }

  it("explains the kitchen isn't taking orders and disables Confirm Order", async () => {
    vi.mocked(isKitchenBlocked).mockResolvedValue("paused");
    renderCart();

    expect(await screen.findByTestId("kitchen-paused")).toHaveTextContent("This kitchen isn't taking orders right now. Please try again later.");
    expect(screen.queryByTestId("kitchen-unavailable")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Proceed to Checkout/ }));
    await screen.findByText("Found: 1 TOA PAYOH");
    expect(screen.getByTestId("kitchen-paused")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirm Order/ })).toBeDisabled();
  });

  it("an open kitchen shows no notice", async () => {
    renderCart();
    fireEvent.click(screen.getByRole("button", { name: /Proceed to Checkout/ }));
    await screen.findByText("Found: 1 TOA PAYOH");
    await waitFor(() => expect(isKitchenBlocked).toHaveBeenCalled());
    expect(screen.queryByTestId("kitchen-paused")).toBeNull();
    expect(screen.getByRole("button", { name: /Confirm Order/ })).toBeEnabled();
  });
});
