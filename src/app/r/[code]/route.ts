import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  CLAIM_TIMEOUT_MS,
  REFERRAL_COOKIE,
  claimReferral,
  normaliseReferralCode,
  referralCookieOptions,
} from "@/lib/referrals";

/**
 * A home cook's share link: /r/KB-XXXX.
 * Always ends with a redirect to the home page and never shows anything,
 * so it can't reveal whether a code exists or whose it is.
 * A valid-looking code is kept in the httpOnly kb_ref cookie for 30 days
 * (claimed later in /auth/callback). If the customer is already signed in
 * we also try to claim it now; any failure or slow answer is ignored.
 */
export async function GET(request: Request, ctx: { params: Promise<{ code: string }> }) {
  const home = NextResponse.redirect(new URL("/", request.url));

  let code: string | null = null;
  try {
    code = normaliseReferralCode(decodeURIComponent((await ctx.params).code));
  } catch {
    code = null;
  }
  if (!code) return home;

  home.cookies.set(REFERRAL_COOKIE, code, referralCookieOptions());

  try {
    const supabase = await createClient();
    const signedIn = await Promise.race([
      supabase.auth.getUser().then((r) => !!r.data.user),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), CLAIM_TIMEOUT_MS)),
    ]);
    if (signedIn) await claimReferral(supabase, code, "link");
  } catch {
    // Ignored: the cookie is set, and the redirect must always happen.
  }
  return home;
}
