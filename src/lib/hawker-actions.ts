"use server";

import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/hawker";
import { isHawkerOn, waitlistPostalCode } from "@/lib/hawker-server";

export type WaitlistResult = { ok: true } | { ok: false; message: string };

/**
 * Adds a hawker_waitlist row (signed-out customers may too; RLS allows the
 * insert). The browser sends only the typed postal code and, optionally, a
 * centre id: the note is built here from the centre's name, so no free text
 * comes from the browser. Insert only, nothing read back (customers can't
 * select the table).
 */
export async function joinHawkerWaitlist(input: { force?: boolean; postalCode?: string | null; centreId?: string | null }): Promise<WaitlistResult> {
  try {
    const supabase = await createClient();
    if (!(await isHawkerOn(input?.force === true, supabase))) return { ok: false, message: "This isn't available yet." };

    const typed = typeof input?.postalCode === "string" ? input.postalCode.trim() : null;
    const { postalCode, userId } = await waitlistPostalCode(supabase, typed);
    if (!postalCode) return { ok: false, message: "Enter your 6-digit postal code first." };

    let note: string | null = null;
    if (isUuid(input?.centreId)) {
      const { data } = await supabase.from("hawker_centres").select("name").eq("id", input.centreId).maybeSingle<{ name: string }>();
      if (data?.name) note = `Centre: ${data.name}`;
    }

    const { error } = await supabase.from("hawker_waitlist").insert({ user_id: userId, postal_code: postalCode, note });
    if (error) {
      console.error("hawker waitlist insert failed:", error.code ?? "unknown");
      return { ok: false, message: "Couldn't add you to the waitlist. Please try again." };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "Couldn't add you to the waitlist. Please try again." };
  }
}
