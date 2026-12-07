"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { hawkerHref } from "@/lib/hawker";
import { readPostalCode } from "@/lib/use-nearby-kitchens";
import { useIsClient } from "@/lib/use-is-client";
import { Spinner } from "./Spinner";

const HAWKER_POSTAL_KEY = "kb-hawker-postal-code";

/** The postal code last typed on the hawker screen, else the one remembered from checkout, or "". */
export function readHawkerPostalCode(): string {
  try {
    const saved = localStorage.getItem(HAWKER_POSTAL_KEY) ?? "";
    if (/^\d{6}$/.test(saved)) return saved;
  } catch {
    // Blocked storage: fall through to the checkout code.
  }
  return readPostalCode();
}

/**
 * Asks for a 6-digit postal code. With `useRemembered`, a code this device
 * already knows (typed here before, or from checkout) is used straight away
 * instead. The code only ever goes into the page address and this device's
 * storage; the server turns it into foods and centres.
 */
export function HawkerPostalForm({ force, food, initial = "", useRemembered = false, error }: { force: boolean; food?: string | null; initial?: string; useRemembered?: boolean; error?: string | null }) {
  const router = useRouter();
  const isClient = useIsClient();
  const [value, setValue] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const remembered = isClient && useRemembered ? readHawkerPostalCode() : "";

  useEffect(() => {
    if (remembered) router.replace(hawkerHref({ force, pc: remembered, food }));
  }, [remembered, force, food, router]);

  if (useRemembered && (!isClient || remembered)) {
    return <div role="status" className="flex items-center gap-2 py-8 text-sm font-semibold text-slate-600"><Spinner size={18} /> Finding hawker food near you…</div>;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const code = value.trim();
    if (!/^\d{6}$/.test(code)) {
      setProblem("Please enter a 6-digit postal code.");
      return;
    }
    setProblem(null);
    try {
      localStorage.setItem(HAWKER_POSTAL_KEY, code);
    } catch {
      // Blocked storage: it just isn't remembered.
    }
    startTransition(() => router.push(hawkerHref({ force, pc: code, food })));
  }

  const message = problem ?? error ?? null;
  return (
    <form onSubmit={submit} className="kb-cart-card mt-4" noValidate>
      <label htmlFor="hawker-postal" className="block text-sm font-extrabold text-slate-900">Your postal code</label>
      <p className="mt-1 text-xs text-slate-500">We use it to find hawker centres within walking distance.</p>
      <div className="mt-3 flex gap-2">
        <input
          id="hawker-postal"
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={6}
          placeholder="e.g. 544692"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 6))}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? "hawker-postal-error" : undefined}
          className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base font-semibold text-slate-900 outline-none focus:border-violet-500"
        />
        <button type="submit" disabled={pending} className="inline-flex items-center gap-2 rounded-2xl bg-violet-600 px-5 py-3 text-sm font-extrabold text-white disabled:opacity-60">
          {pending && <Spinner />} {pending ? "Finding…" : "Find food"}
        </button>
      </div>
      {message && <p id="hawker-postal-error" role="alert" className="mt-2 text-sm font-semibold text-red-600">{message}</p>}
    </form>
  );
}
