"use server";

import { createClient } from "@/lib/supabase/server";
import { INVITE_MESSAGES, claimReferral, inviteMessage, normaliseReferralCode } from "@/lib/referrals";

export type InviteCodeResult = { ok: boolean; message: string };

/**
 * The "Have an invite code?" box on the Account page. This exists because
 * the iPhone home-screen app does not keep the kb_ref cookie from a link.
 * A code with the wrong shape gets the same generic "can't be used" message
 * without asking the database. Returns a result object, never throws.
 */
export async function submitInviteCode(raw: string): Promise<InviteCodeResult> {
  const code = normaliseReferralCode(raw);
  if (!code) return { ok: false, message: INVITE_MESSAGES.refused };
  try {
    const supabase = await createClient();
    const reason = await claimReferral(supabase, code, "code");
    return { ok: reason === "claimed", message: inviteMessage(reason) };
  } catch {
    return { ok: false, message: INVITE_MESSAGES.failed };
  }
}
