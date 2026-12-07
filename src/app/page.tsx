import { Marketplace } from "@/components/Marketplace";
import { getLiveMerchants } from "@/lib/kitchens";
import { getActiveDeals } from "@/lib/deals-server";
import { isHawkerOn } from "@/lib/hawker-server";
import { forceParam, hawkerHref } from "@/lib/hawker";

/**
 * Customer marketplace home — Feature #003.
 *
 * Reads real live kitchens from Supabase (see src/lib/kitchens.ts). Demo
 * data (src/lib/demo-data.ts) is no longer used here — it's kept only for
 * the filter-merchants test fixtures. Deals load alongside and come back
 * empty until their data source exists (src/lib/deals-server.ts).
 *
 * The Hawkers tile opens hawker browse (/hawker) only when the hawker switch
 * is on (src/lib/hawker.ts); otherwise it filters the list as before.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const force = forceParam((await searchParams).hawker);
  const [merchants, deals, hawkerOn] = await Promise.all([getLiveMerchants({ withShopIcons: true }), getActiveDeals(), isHawkerOn(force)]);
  return <Marketplace merchants={merchants} deals={deals} hawkerHref={hawkerOn ? hawkerHref({ force }) : null} />;
}
