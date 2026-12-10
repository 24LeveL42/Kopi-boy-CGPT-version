"use client";

import { useState, useTransition } from "react";
import { submitInviteCode } from "@/lib/referral-actions";
import { INVITE_MESSAGES } from "@/lib/referrals";

/** "Have an invite code?" on the Account page (signed-in customers only). */
export function InviteCodeBox() {
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || !code.trim()) return;
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await submitInviteCode(code);
        setMessage(result.message);
        if (result.ok) setCode("");
      } catch {
        setMessage(INVITE_MESSAGES.failed);
      }
    });
  }

  return (
    <form className="kb-signout-card mt-4" onSubmit={onSubmit}>
      <label htmlFor="invite-code" className="text-sm font-extrabold text-slate-800">
        Have an invite code?
      </label>
      <p className="mt-1 text-xs text-slate-500">If a home cook gave you a code, type it here.</p>
      <div className="mt-3 flex gap-2">
        <input
          id="invite-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="KB-XXXX"
          maxLength={20}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
        />
        <button type="submit" disabled={pending || !code.trim()} className="kb-primary-button shrink-0 px-4">
          {pending ? "Checking…" : "Add"}
        </button>
      </div>
      {message ? (
        <p role="status" className="mt-3 text-sm text-slate-700">
          {message}
        </p>
      ) : null}
    </form>
  );
}
