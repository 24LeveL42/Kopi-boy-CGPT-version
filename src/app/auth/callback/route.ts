import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { REFERRAL_COOKIE, claimReferral, normaliseReferralCode, readCookie, referralCookieOptions } from "@/lib/referrals";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  // ?next= comes from the URL, so anyone can set it: only a plain path on
  // this site is followed (e.g. "@evil.com" would make `${origin}${next}`
  // https://yoursite@evil.com). Anything else goes home.
  const next = safeRedirectPath(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const response = NextResponse.redirect(new URL(next, origin));
      // Invite link (see /r/[code]): claim it, then drop the cookie. Any
      // error or slow answer is ignored; the redirect above never changes.
      try {
        const saved = readCookie(request, REFERRAL_COOKIE);
        if (saved !== null) {
          const refCode = normaliseReferralCode(saved);
          if (refCode) await claimReferral(supabase, refCode, "link");
          response.cookies.set(REFERRAL_COOKIE, "", referralCookieOptions(0));
        }
      } catch {
        // Ignored: sign-in must work exactly as before.
      }
      return response;
    }
  }

  return NextResponse.redirect(new URL("/login?error=auth-failed", origin));
}
