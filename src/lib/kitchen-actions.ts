"use server";

import { createClient } from "@/lib/supabase/server";
import { getKitchenOrderStatus } from "@/lib/kitchens";

/**
 * Lets the cart warn before checkout when its kitchen has been blocked by HQ
 * or paused by its cook. Display only — placeOrder() re-checks on its own.
 * true = blocked, "paused" = not taking orders right now, false = neither
 * (so a plain truthy check still means "can't order"). Never a reason.
 */
export async function isKitchenBlocked(kitchenId: string): Promise<boolean | "paused"> {
  const supabase = await createClient();
  const status = await getKitchenOrderStatus(supabase, String(kitchenId ?? ""));
  if (status === "paused") return "paused";
  return status === "blocked";
}
