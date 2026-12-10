import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@/lib/supabase/server";
import {
  INVITE_MESSAGES,
  REFERRAL_COOKIE,
  claimReferral,
  inviteMessage,
  normaliseReferralCode,
  readCookie,
  referralCookieOptions,
} from "@/lib/referrals";
import { submitInviteCode } from "@/lib/referral-actions";
import { GET as referralLink } from "@/app/r/[code]/route";
import { GET as authCallback } from "@/app/auth/callback/route";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

type Rpc = (fn: string, args: Record<string, unknown>) => unknown;

/** A pretend Supabase client: signed in or not, with a scripted rpc and session exchange. */
function fakeSupabase(opts: { user?: boolean; rpc?: Rpc; exchangeError?: boolean; getUserThrows?: boolean } = {}) {
  const rpc = vi.fn(opts.rpc ?? (async () => ({ data: "off", error: null })));
  const client = {
    rpc,
    auth: {
      getUser: vi.fn(async () => {
        if (opts.getUserThrows) throw new Error("auth down");
        return { data: { user: opts.user ? { id: "customer-1" } : null } };
      }),
      exchangeCodeForSession: vi.fn(async () => ({ error: opts.exchangeError ? { message: "bad code" } : null })),
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return client as typeof client & Parameters<typeof claimReferral>[0];
}

const ORIGIN = "https://kopi-boy.example";
const req = (pathAndQuery: string, cookie?: string) =>
  new Request(ORIGIN + pathAndQuery, cookie ? { headers: { cookie } } : undefined);
const params = (code: string) => ({ params: Promise.resolve({ code }) });

beforeEach(() => {
  vi.mocked(createClient).mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("normaliseReferralCode", () => {
  it.each([
    ["KB-7K3M", "KB-7K3M"],
    ["kb-7k3m", "KB-7K3M"],
    ["  KB-ABCD ", "KB-ABCD"],
    ["KB-2345", "KB-2345"],
    ["KB-WXYZ", "KB-WXYZ"],
    ["KB-ABCD\n", "KB-ABCD"],
  ])("accepts %j as %j", (raw, want) => {
    expect(normaliseReferralCode(raw)).toBe(want);
  });

  it.each([
    "",
    "KB-",
    "KB-ABC",
    "KB-ABCDE",
    "KB-AB0D", // 0 is not used
    "KB-AB1D", // 1 is not used
    "KB-ABOD", // O is not used
    "KB-ABID", // I is not used
    "KB-ABLD", // L is not used
    "KBABCD",
    "XB-ABCD",
    "KB-AB D",
    "KB_ABCD",
    "KB-ABCD; path=/",
  ])("rejects %j", (raw) => {
    expect(normaliseReferralCode(raw)).toBeNull();
  });

  it("rejects things that are not text", () => {
    expect(normaliseReferralCode(undefined)).toBeNull();
    expect(normaliseReferralCode(null)).toBeNull();
    expect(normaliseReferralCode(1234)).toBeNull();
  });
});

describe("readCookie", () => {
  it("finds the named cookie among others", () => {
    expect(readCookie(req("/", "a=1; kb_ref=KB-ABCD; sb-x=y"), "kb_ref")).toBe("KB-ABCD");
    expect(readCookie(req("/", "xkb_ref=KB-ABCD"), "kb_ref")).toBeNull();
    expect(readCookie(req("/"), "kb_ref")).toBeNull();
  });
});

describe("claimReferral", () => {
  it("passes the code and source to the database and returns its word", async () => {
    const db = fakeSupabase({ rpc: async () => ({ data: "claimed", error: null }) });
    await expect(claimReferral(db, "KB-ABCD", "code")).resolves.toBe("claimed");
    expect(db.rpc).toHaveBeenCalledWith("claim_referral", { p_code: "KB-ABCD", p_source: "code" });
  });

  it("returns null on an error, a throw, an unknown word or a slow answer, and never throws", async () => {
    expect(await claimReferral(fakeSupabase({ rpc: async () => ({ data: null, error: { message: "x" } }) }), "KB-ABCD", "link")).toBeNull();
    expect(await claimReferral(fakeSupabase({ rpc: () => { throw new Error("boom"); } }), "KB-ABCD", "link")).toBeNull();
    expect(await claimReferral(fakeSupabase({ rpc: async () => { throw new Error("boom"); } }), "KB-ABCD", "link")).toBeNull();
    expect(await claimReferral(fakeSupabase({ rpc: async () => ({ data: "merchant-42", error: null }) }), "KB-ABCD", "link")).toBeNull();
    const never = fakeSupabase({ rpc: () => new Promise(() => {}) });
    expect(await claimReferral(never, "KB-ABCD", "link", 20)).toBeNull();
  });
});

describe("cookie settings", () => {
  it("is httpOnly, SameSite=Lax, path / and 30 days; Secure only in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(referralCookieOptions()).toEqual({ httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 2592000 });
    vi.stubEnv("NODE_ENV", "development");
    expect(referralCookieOptions().secure).toBe(false);
  });
});

describe("/r/[code]", () => {
  it("valid code, signed out: saves the cookie and goes home without asking the database", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const db = fakeSupabase({ user: false });
    const res = await referralLink(req("/r/kb-7k3m"), params("kb-7k3m"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(ORIGIN + "/");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("kb_ref=KB-7K3M");
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Secure/i);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("valid code, signed in: also claims it as 'link', then goes home", async () => {
    const db = fakeSupabase({ user: true, rpc: async () => ({ data: "claimed", error: null }) });
    const res = await referralLink(req("/r/KB-7K3M"), params("KB-7K3M"));
    expect(db.rpc).toHaveBeenCalledWith("claim_referral", { p_code: "KB-7K3M", p_source: "link" });
    expect(res.headers.get("location")).toBe(ORIGIN + "/");
    expect(res.headers.get("set-cookie")).toContain("kb_ref=KB-7K3M");
  });

  it("signed in but the claim throws or the sign-in check fails: still saves the cookie and goes home", async () => {
    fakeSupabase({ user: true, rpc: () => { throw new Error("db down"); } });
    let res = await referralLink(req("/r/KB-7K3M"), params("KB-7K3M"));
    expect(res.headers.get("location")).toBe(ORIGIN + "/");
    expect(res.headers.get("set-cookie")).toContain("kb_ref=KB-7K3M");

    fakeSupabase({ getUserThrows: true });
    res = await referralLink(req("/r/KB-7K3M"), params("KB-7K3M"));
    expect(res.headers.get("location")).toBe(ORIGIN + "/");
    expect(res.headers.get("set-cookie")).toContain("kb_ref=KB-7K3M");

    vi.mocked(createClient).mockRejectedValue(new Error("no client"));
    res = await referralLink(req("/r/KB-7K3M"), params("KB-7K3M"));
    expect(res.headers.get("location")).toBe(ORIGIN + "/");
  });

  it.each(["KB-0000", "hello", "KB-ABCDE", "%E0%A4%A", "KB-ABCD%3B%20Path%3D%2F"])(
    "invalid code %j: goes home, sets nothing, asks nothing",
    async (raw) => {
      const db = fakeSupabase({ user: true });
      const res = await referralLink(req("/r/" + raw), params(raw));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(ORIGIN + "/");
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(db.rpc).not.toHaveBeenCalled();
      expect(db.auth.getUser).not.toHaveBeenCalled();
    },
  );

  it("valid and invalid codes give the same page: a redirect home with no body", async () => {
    fakeSupabase({ user: false });
    const good = await referralLink(req("/r/KB-7K3M"), params("KB-7K3M"));
    const bad = await referralLink(req("/r/nope"), params("nope"));
    expect(good.status).toBe(bad.status);
    expect(good.headers.get("location")).toBe(bad.headers.get("location"));
    expect(await good.text()).toBe(await bad.text());
  });
});

describe("/auth/callback", () => {
  const login = (cookie?: string, next = "/orders") => req(`/auth/callback?code=abc&next=${encodeURIComponent(next)}`, cookie);

  it("with no invite cookie: redirects exactly as before and sets no extra cookie", async () => {
    const db = fakeSupabase();
    const res = await authCallback(login());
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(ORIGIN + "/orders");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("claims the saved code as 'link' after sign-in, then deletes the cookie", async () => {
    const db = fakeSupabase({ rpc: async () => ({ data: "claimed", error: null }) });
    const res = await authCallback(login("sb=1; kb_ref=KB-7K3M"));
    expect(db.auth.exchangeCodeForSession).toHaveBeenCalledWith("abc");
    expect(db.rpc).toHaveBeenCalledWith("claim_referral", { p_code: "KB-7K3M", p_source: "link" });
    expect(db.auth.exchangeCodeForSession.mock.invocationCallOrder[0]).toBeLessThan(db.rpc.mock.invocationCallOrder[0]);
    expect(res.headers.get("location")).toBe(ORIGIN + "/orders");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/kb_ref=;/);
    expect(cookie).toMatch(/Max-Age=0/);
    expect(cookie).toMatch(/Path=\//);
  });

  it.each([
    ["throws", (() => { throw new Error("db down"); }) as Rpc],
    ["rejects", (async () => { throw new Error("db down"); }) as Rpc],
    ["errors", (async () => ({ data: null, error: { message: "x" } })) as Rpc],
    ["says off", (async () => ({ data: "off", error: null })) as Rpc],
    ["says already_claimed", (async () => ({ data: "already_claimed", error: null })) as Rpc],
  ])("when the claim %s: same redirect, cookie still deleted", async (_label, rpc) => {
    fakeSupabase({ rpc });
    const res = await authCallback(login("kb_ref=KB-7K3M"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(ORIGIN + "/orders");
    expect(res.headers.get("set-cookie")).toMatch(/kb_ref=;.*Max-Age=0/);
  });

  it("when the claim never answers: gives up after 2 seconds, same redirect, cookie deleted", async () => {
    vi.useFakeTimers();
    fakeSupabase({ rpc: () => new Promise(() => {}) });
    const pending = authCallback(login("kb_ref=KB-7K3M"));
    await vi.advanceTimersByTimeAsync(2000);
    const res = await pending;
    expect(res.headers.get("location")).toBe(ORIGIN + "/orders");
    expect(res.headers.get("set-cookie")).toMatch(/kb_ref=;.*Max-Age=0/);
  });

  it("a bad saved code is not sent to the database but the cookie is still deleted", async () => {
    const db = fakeSupabase();
    const res = await authCallback(login("kb_ref=junk"));
    expect(db.rpc).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(ORIGIN + "/orders");
    expect(res.headers.get("set-cookie")).toMatch(/kb_ref=;.*Max-Age=0/);
  });

  it("keeps the old safe-redirect rule for ?next=", async () => {
    fakeSupabase();
    const res = await authCallback(login("kb_ref=KB-7K3M", "@evil.com"));
    expect(res.headers.get("location")).toBe(ORIGIN + "/");
  });

  it("failed sign-in: same error redirect as before, no claim, cookie kept for next time", async () => {
    const db = fakeSupabase({ exchangeError: true });
    const res = await authCallback(login("kb_ref=KB-7K3M"));
    expect(res.headers.get("location")).toBe(ORIGIN + "/login?error=auth-failed");
    expect(db.rpc).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();

    const noCode = await authCallback(req("/auth/callback", "kb_ref=KB-7K3M"));
    expect(noCode.headers.get("location")).toBe(ORIGIN + "/login?error=auth-failed");
  });

  it("the referral step in the callback sits inside try/catch after the session exchange", () => {
    const src = readFileSync(path.join(process.cwd(), "src/app/auth/callback/route.ts"), "utf8");
    const exchange = src.indexOf("exchangeCodeForSession");
    const tryAt = src.indexOf("try {");
    const claimAt = src.indexOf("claimReferral(");
    expect(exchange).toBeGreaterThan(-1);
    expect(tryAt).toBeGreaterThan(exchange);
    expect(claimAt).toBeGreaterThan(tryAt);
    expect(src.indexOf("catch", claimAt)).toBeGreaterThan(claimAt);
  });
});

describe("invite code box messages", () => {
  it.each([
    ["claimed", "Thanks! Your invite code was added."],
    ["off", "Invite codes are not open yet."],
    ["already_claimed", "This code can't be used on your account."],
    ["has_orders", "This code can't be used on your account."],
    ["too_old", "This code can't be used on your account."],
    ["not_customer", "This code can't be used on your account."],
    ["invalid", "This code can't be used on your account."],
    ["not_signed_in", "This code can't be used on your account."],
  ] as const)("%s → %j", (reason, text) => {
    expect(inviteMessage(reason)).toBe(text);
  });

  it("a failure or slow answer asks to try again", () => {
    expect(inviteMessage(null)).toBe(INVITE_MESSAGES.failed);
  });

  it("submitInviteCode sends the tidied code as 'code' and returns the message", async () => {
    const db = fakeSupabase({ rpc: async () => ({ data: "claimed", error: null }) });
    await expect(submitInviteCode(" kb-7k3m ")).resolves.toEqual({ ok: true, message: INVITE_MESSAGES.claimed });
    expect(db.rpc).toHaveBeenCalledWith("claim_referral", { p_code: "KB-7K3M", p_source: "code" });
  });

  it("submitInviteCode: off and refusals are not ok; a bad shape never reaches the database", async () => {
    fakeSupabase({ rpc: async () => ({ data: "off", error: null }) });
    await expect(submitInviteCode("KB-7K3M")).resolves.toEqual({ ok: false, message: INVITE_MESSAGES.off });
    fakeSupabase({ rpc: async () => ({ data: "has_orders", error: null }) });
    await expect(submitInviteCode("KB-7K3M")).resolves.toEqual({ ok: false, message: INVITE_MESSAGES.refused });
    const db = fakeSupabase();
    await expect(submitInviteCode("hello")).resolves.toEqual({ ok: false, message: INVITE_MESSAGES.refused });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("submitInviteCode never throws", async () => {
    vi.mocked(createClient).mockRejectedValue(new Error("down"));
    await expect(submitInviteCode("KB-7K3M")).resolves.toEqual({ ok: false, message: INVITE_MESSAGES.failed });
  });

  it("the cookie name is kb_ref", () => {
    expect(REFERRAL_COOKIE).toBe("kb_ref");
  });
});
