import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { BottomNav } from "@/components/BottomNav";
import { HawkerPostalForm } from "@/components/HawkerPostalForm";
import { HawkerWaitlistButton } from "@/components/HawkerWaitlistButton";
import { cheapestStallId, formatCheckedOn, formatPrice, hawkerHref, parseHawkerView, type HawkerView, type OpenStatus } from "@/lib/hawker";
import { isHawkerOn, loadHawkerCentres, loadHawkerFoods, loadHawkerStalls, resolveHawkerOrigin, type HawkerOrigin } from "@/lib/hawker-server";

/**
 * Hawker browse (Kopi Kaki Part 1): foods near you → centres within walking
 * distance → stalls and prices. Browse only: no cart, no ordering. Each step
 * lives in the address (?food=…&centre=…) so the phone's back button works.
 * With the hawker switch off this page sends the customer home.
 */

const LOCATION_ERROR: Record<Exclude<HawkerOrigin, { ok: true }>["reason"], string | null> = {
  "need-postal": null,
  invalid: "Please enter a 6-digit postal code.",
  not_found: "We couldn't find that postal code. Please check it and try again.",
  unavailable: "We can't look up postal codes right now. Please try again in a moment.",
  busy: "Lots of people are looking right now. Please try again in a minute.",
};

const FALLBACK_FOOD_IMAGE = "/categories/hawkers.jpg";

export default async function HawkerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const view = parseHawkerView(await searchParams);
  const supabase = await createClient();
  if (!(await isHawkerOn(view.force, supabase))) redirect("/");

  return (
    <div className="kb-app-shell min-h-screen pb-28">
      <main className="mx-auto max-w-md px-4 py-5 sm:px-6">
        <Body view={view} supabase={supabase} />
      </main>
      <BottomNav />
    </div>
  );
}

async function Body({ view, supabase }: { view: Required<HawkerView>; supabase: Awaited<ReturnType<typeof createClient>> }) {
  // The stall list needs no location: it's one centre's stalls.
  if (view.food && view.centre) return <StallsStep view={view} food={view.food} centre={view.centre} supabase={supabase} />;

  if (view.change) {
    return <><Intro /><HawkerPostalForm force={view.force} food={view.food} initial={view.pc ?? ""} /></>;
  }

  const origin = await resolveHawkerOrigin(supabase, view.pc);
  if (!origin.ok) {
    return (
      <>
        <Intro />
        <HawkerPostalForm force={view.force} food={view.food} initial={view.pc ?? ""} useRemembered={origin.reason === "need-postal"} error={LOCATION_ERROR[origin.reason]} />
      </>
    );
  }

  const where = <LocationLine view={view} origin={origin} />;
  if (view.food) return <CentresStep view={view} food={view.food} supabase={supabase} origin={origin} where={where} />;
  return <FoodsStep view={view} supabase={supabase} origin={origin} where={where} />;
}

function Intro() {
  return (
    <div className="kb-section-heading">
      <div><h2>Hawker food near you</h2><p>See what&apos;s cooking at hawker centres you can walk to.</p></div>
    </div>
  );
}

function LocationLine({ view, origin }: { view: Required<HawkerView>; origin: Extract<HawkerOrigin, { ok: true }> }) {
  const label = origin.source === "saved-address" ? "your saved address" : origin.postalCode;
  return (
    <p className="mt-1 text-xs font-semibold text-slate-500">
      Near {label} · <Link href={hawkerHref({ ...view, change: true, centre: null })} className="text-violet-700 underline">Change</Link>
    </p>
  );
}

function ErrorCard({ retry }: { retry: string }) {
  return (
    <div role="alert" className="kb-error-card mt-4">
      Something went wrong loading hawker food. <Link href={retry} className="underline">Try again</Link>
    </div>
  );
}

function OpenTag({ status }: { status: OpenStatus }) {
  if (status === "open") return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700">Open now</span>;
  if (status === "closed") return <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-extrabold text-slate-600">Closed now</span>;
  return null;
}

type Step = { view: Required<HawkerView>; supabase: Awaited<ReturnType<typeof createClient>> };
type LocatedStep = Step & { origin: Extract<HawkerOrigin, { ok: true }>; where: React.ReactNode };

async function FoodsStep({ view, supabase, origin, where }: LocatedStep) {
  const result = await loadHawkerFoods(supabase, origin.origin);
  return (
    <>
      <div className="kb-section-heading"><div><h2>Hawker food near you</h2></div></div>
      {where}
      {!result.ok ? (
        <ErrorCard retry={hawkerHref(view)} />
      ) : result.data.length === 0 ? (
        <div className="kb-empty-state mt-4">
          <p className="text-base font-extrabold text-slate-900">Coming soon to your area</p>
          <p className="mt-1 text-sm text-slate-500">No hawker centre within walking distance is on Kopi Boy yet. Join the waitlist and we&apos;ll tell you when it is.</p>
          <HawkerWaitlistButton force={view.force} postalCode={view.pc} />
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-3" aria-label="Foods">
          {result.data.map((food) => (
            <li key={food.id}>
              <Link href={hawkerHref({ force: view.force, pc: view.pc, food: food.id })} className="kb-merchant-card block">
                <div className="relative aspect-[4/3] bg-slate-100">
                  {/* Food photos can come from any host, so a plain img (next/image only allows listed hosts). */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={food.imageUrl || FALLBACK_FOOD_IMAGE} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                </div>
                <p className="px-3 py-2 text-sm font-extrabold text-slate-900">{food.name}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

async function CentresStep({ view, food: foodId, supabase, origin, where }: LocatedStep & { food: string }) {
  const result = await loadHawkerCentres(supabase, origin.origin, foodId);
  const back = hawkerHref({ force: view.force, pc: view.pc });
  const food = result.ok ? result.data.foodName : null;
  return (
    <>
      <Link href={back} className="text-xs font-bold text-violet-700">← All foods</Link>
      <div className="kb-section-heading mt-2"><div><h2>{food ?? "Hawker centres"} near you</h2><p>Nearest first. Walking times are estimates.</p></div></div>
      {where}
      {!result.ok ? (
        <ErrorCard retry={hawkerHref(view)} />
      ) : result.data.centres.length === 0 ? (
        <div className="kb-empty-state mt-4">
          <p className="text-base font-extrabold text-slate-900">None within walking distance</p>
          <p className="mt-1 text-sm text-slate-500">No hawker centre you can walk to sells {food ?? "this"} on Kopi Boy yet.</p>
          <Link href={back} className="mt-3 inline-block text-sm font-bold text-violet-700 underline">See other foods</Link>
        </div>
      ) : (
        <ul className="mt-4 space-y-3" aria-label="Hawker centres">
          {result.data.centres.map((c) => (
            <li key={c.id}>
              <Link href={hawkerHref({ force: view.force, pc: view.pc, food: foodId, centre: c.id })} className="kb-order-history-card">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-extrabold">{c.name}</p>
                  <OpenTag status={c.status} />
                </div>
                {c.address && <p className="mt-0.5 text-xs text-slate-500">{c.address}</p>}
                <p className="mt-2 text-xs font-semibold text-slate-600">
                  About {c.minutes} min walk · {c.stallCount} {c.stallCount === 1 ? "stall" : "stalls"} selling {food ?? "it"}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

async function StallsStep({ view, food: foodId, centre: centreId, supabase }: Step & { food: string; centre: string }) {
  const result = await loadHawkerStalls(supabase, centreId, foodId);
  const back = hawkerHref({ force: view.force, pc: view.pc, food: foodId });
  if (!result.ok) return <><Link href={back} className="text-xs font-bold text-violet-700">← All centres</Link><ErrorCard retry={hawkerHref(view)} /></>;
  const { centre, foodName, stalls } = result.data;
  if (!centre) {
    return (
      <>
        <Link href={back} className="text-xs font-bold text-violet-700">← All centres</Link>
        <div className="kb-empty-state mt-4"><p className="text-base font-extrabold text-slate-900">This hawker centre isn&apos;t available</p></div>
      </>
    );
  }
  const cheapest = cheapestStallId(stalls);
  return (
    <>
      <Link href={back} className="text-xs font-bold text-violet-700">← All centres</Link>
      <div className="kb-section-heading mt-2"><div><h2>{foodName ?? "Food"} at {centre.name}</h2>{centre.address && <p>{centre.address}</p>}</div></div>
      {centre.status === "closed" && <div role="status" className="mt-3 rounded-2xl bg-slate-200 p-3 text-sm font-semibold text-slate-700">Closed now. You can still look around.</div>}
      {stalls.length === 0 ? (
        <div className="kb-empty-state mt-4"><p className="text-sm text-slate-500">No stall here lists {foodName ?? "this food"} right now.</p></div>
      ) : (
        <ul className="mt-4 space-y-3" aria-label="Stalls">
          {stalls.map((s) => {
            const isCheapest = s.id === cheapest;
            return (
              <li key={s.id} data-testid={isCheapest ? "cheapest-stall" : undefined} className={`kb-cart-card ${isCheapest ? "ring-2 ring-emerald-500" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold text-slate-900">{s.name}</p>
                    {s.unitNo && <p className="text-xs text-slate-500">{s.unitNo}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {isCheapest && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-extrabold text-white">Cheapest</span>}
                    {centre.status !== "closed" && <OpenTag status={s.status} />}
                  </div>
                </div>
                <ul className="mt-3 divide-y divide-slate-100">
                  {s.items.map((item) => {
                    const checked = formatCheckedOn(item.priceCheckedOn);
                    return (
                      <li key={item.id} className={`py-2 ${item.isAvailable ? "" : "opacity-60"}`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-sm font-semibold text-slate-800">{item.name}</span>
                          <span className="shrink-0 text-right text-sm font-extrabold text-slate-900">
                            {item.priceCents != null ? formatPrice(item.priceCents) : ""}
                            {item.priceType === "estimate" && <span className="block text-[11px] font-semibold text-amber-700">estimated price</span>}
                          </span>
                        </div>
                        <div className="mt-0.5 flex gap-2 text-[11px] text-slate-500">
                          {!item.isAvailable && <span className="font-extrabold text-red-600">Sold out</span>}
                          {checked && <span>Price checked on {checked}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
      <section className="kb-cart-card mt-6 text-center">
        <p className="text-base font-extrabold text-slate-900">Ordering opens soon</p>
        <p className="mt-1 text-sm text-slate-500">Join the waitlist for {centre.name} and we&apos;ll tell you when you can order.</p>
        <HawkerWaitlistButton force={view.force} postalCode={view.pc} centreId={centre.id} label={`Join the waitlist for ${centre.name}`} />
      </section>
    </>
  );
}
