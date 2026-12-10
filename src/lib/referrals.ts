/*
 * Merchant referrals (customer side).
 *
 * A home cook shares a link /r/KB-XXXX or a code KB-XXXX. The live database
 * function claim_referral(p_code, p_source) decides everything and answers
 * with ONE word; it never says whose code it is. This file only:
 *   - checks a code's shape (so junk never reaches the database or a cookie),
 *   - holds the kb_ref cookie name and settings,
 *   - calls claim_referral safely: it never throws and gives up after
 *     CLAIM_TIMEOUT_MS, so a slow or broken database can never hold up
 *     sign-in or the /r/ redirect,
 *   - turns the answer into the plain message shown in the Account page.
 */

/** "KB-" + 4 characters, without the easily confused 0 O 1 I L. */
export const REFERRAL_CODE_PATTERN = /^KB-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;

export const REFERRAL_COOKIE = "kb_ref";
export const REFERRAL_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days, in seconds
export const CLAIM_TIMEOUT_MS = 2000;

export type ReferralSource = "link" | "code";

export const CLAIM_REASONS = [
  "claimed",
  "not_signed_in",
  "off",
  "not_customer",
  "already_claimed",
  "has_orders",
  "too_old",
  "invalid",
] as const;
export type ClaimReason = (typeof CLAIM_REASONS)[number];

/** Trims and uppercases, then returns the code, or null if it is not a valid shape. */
export function normaliseReferralCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return REFERRAL_CODE_PATTERN.test(code) ? code : null;
}

/** Settings for the kb_ref cookie. httpOnly: page scripts can never read it. */
export function referralCookieOptions(maxAge: number = REFERRAL_COOKIE_MAX_AGE) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

/** Reads one cookie from a request's Cookie header. */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  const parts = header.split(";");
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) {
      const value = part.slice(eq + 1);
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * Calls claim_referral and returns its one-word answer, or null if it failed,
 * answered something unexpected, or took longer than timeoutMs. Never throws.
 */
export async function claimReferral(
  supabase: RpcClient,
  code: string,
  source: ReferralSource,
  timeoutMs: number = CLAIM_TIMEOUT_MS,
): Promise<ClaimReason | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const call = Promise.resolve(supabase.rpc("claim_referral", { p_code: code, p_source: source }));
    const slow = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const result = await Promise.race([call, slow]);
    if (!result || result.error) return null;
    const word = result.data;
    return typeof word === "string" && (CLAIM_REASONS as readonly string[]).indexOf(word) !== -1
      ? (word as ClaimReason)
      : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const INVITE_MESSAGES = {
  claimed: "Thanks! Your invite code was added.",
  off: "Invite codes are not open yet.",
  refused: "This code can't be used on your account.",
  failed: "Sorry, we couldn't check that code just now. Please try again.",
} as const;

/**
 * The message for the Account page. Every "no" gets the same words, so the
 * box never hints whether a code exists or why it was refused.
 * null (error or too slow) asks the customer to try again.
 */
export function inviteMessage(reason: ClaimReason | null): string {
  if (reason === null) return INVITE_MESSAGES.failed;
  if (reason === "claimed") return INVITE_MESSAGES.claimed;
  if (reason === "off") return INVITE_MESSAGES.off;
  return INVITE_MESSAGES.refused;
}
