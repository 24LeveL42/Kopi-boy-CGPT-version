"use client";

import { useState, useTransition } from "react";
import { joinHawkerWaitlist } from "@/lib/hawker-actions";
import { Spinner } from "./Spinner";

/** "Join the waitlist" for an area (no centre) or for one centre. */
export function HawkerWaitlistButton({ force, postalCode, centreId, label = "Join the waitlist" }: { force: boolean; postalCode: string | null; centreId?: string | null; label?: string }) {
  const [state, setState] = useState<"idle" | "joined">("idle");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (state === "joined") {
    return <p role="status" className="mt-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">You&apos;re on the waitlist. We&apos;ll let you know when ordering opens.</p>;
  }

  function join() {
    setError(null);
    startTransition(async () => {
      const result = await joinHawkerWaitlist({ force, postalCode, centreId: centreId ?? null }).catch(() => ({ ok: false as const, message: "Couldn't add you to the waitlist. Please try again." }));
      if (result.ok) setState("joined");
      else setError(result.message);
    });
  }

  return (
    <div className="mt-3">
      <button type="button" onClick={join} disabled={pending} className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-violet-600 px-5 py-3 text-sm font-extrabold text-white disabled:opacity-60">
        {pending && <Spinner />} {pending ? "Joining…" : label}
      </button>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
    </div>
  );
}
