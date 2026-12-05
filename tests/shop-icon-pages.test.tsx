import { describe, it, expect, vi } from "vitest";
import { getLiveMerchants } from "@/lib/kitchens";
import Home from "@/app/page";
import FavouritesPage from "@/app/favourites/page";

vi.mock("@/lib/kitchens", () => ({ getLiveMerchants: vi.fn(async () => []) }));
vi.mock("@/lib/deals-server", () => ({ getActiveDeals: vi.fn(async () => []) }));

describe("Which pages read shop icons", () => {
  it("the home page asks for them (its grid cards show the icon)", async () => {
    vi.mocked(getLiveMerchants).mockClear();
    await Home();
    expect(getLiveMerchants).toHaveBeenCalledWith({ withShopIcons: true });
  });

  it("Favourites does not (its list cards have no icon)", async () => {
    vi.mocked(getLiveMerchants).mockClear();
    await FavouritesPage();
    expect(getLiveMerchants).toHaveBeenCalledWith();
  });
});
