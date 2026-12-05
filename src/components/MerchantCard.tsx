"use client";

import Image from "next/image";
import Link from "next/link";
import { useReducer, useSyncExternalStore } from "react";
import { Merchant } from "@/lib/types";
import { categoryLabel } from "@/lib/categories";
import { PAUSED_LABEL, UNAVAILABLE_LABEL } from "@/lib/kitchen-availability";
import type { DealBadgeKind } from "@/lib/deals";
import { CategoryPill, RegisteredBadge, formatRatingSummary } from "./KitchenBadges";
import { DealBadge } from "./DealBadge";
import { RegionTag } from "./RegionTag";
import { ShopIcon } from "./ShopIcon";

const FAV_KEY = "kb-favourites";
// The card doesn't follow other cards' toggles; it re-reads storage when it renders.
const noSubscribe = () => () => {};

function isFav(id: string) {
  try { return JSON.parse(localStorage.getItem(FAV_KEY) || "[]").includes(id) === true; } catch { return false; }
}

export function MerchantCard({ merchant, variant = "grid", dealBadge = null }: { merchant: Merchant; variant?: "grid" | "list"; dealBadge?: DealBadgeKind | null }) {
  const fav = useSyncExternalStore(noSubscribe, () => isFav(merchant.id), () => false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const toggle = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    try {
      const ids: string[] = JSON.parse(localStorage.getItem(FAV_KEY) || "[]");
      const next = ids.includes(merchant.id) ? ids.filter(id => id !== merchant.id) : [...ids, merchant.id];
      localStorage.setItem(FAV_KEY, JSON.stringify(next));
      rerender();
      window.dispatchEvent(new Event("kb-favourites-changed"));
    } catch {}
  };
  // Blocked by HQ, or paused by the cook (accepting_orders = false): still listed and still opens the kitchen page
  // (which explains it can't take orders), but faded, no hover. Blocked wins when both apply.
  const isBlocked = merchant.isBlocked === true;
  const paused = !isBlocked && merchant.acceptingOrders === false;
  const blocked = isBlocked || paused;
  const unavailableBadge = isBlocked ? <span data-testid="unavailable-badge" className="kb-unavailable-pill">{UNAVAILABLE_LABEL}</span>
    : paused && <span data-testid="paused-badge" className="kb-unavailable-pill">{PAUSED_LABEL}</span>;
  // Only when the kitchen has a live deal (deals data source, Phase C); never on a blocked or paused kitchen.
  const deal = !blocked && dealBadge;
  // Grid card name block. With a shop icon it sits to the icon's right; with none, the markup is exactly as before.
  const nameBlock = <div className="min-w-0"><h3 className="truncate text-[15px] font-extrabold text-white">{merchant.name}</h3><p className="mt-0.5 truncate text-xs text-white/80">{merchant.cuisine}{merchant.area?` · ${merchant.area}`:""}</p></div>;
  if (variant === "list") return (
    <Link href={`/merchant/${merchant.id}`} className={blocked ? "kb-merchant-list-card is-unavailable" : "kb-merchant-list-card group"}>
      <div className="kb-list-image"><Image src={merchant.heroImage} alt="" fill sizes="88px" className="object-cover transition duration-500 group-hover:scale-105" /></div>
      <div className="min-w-0 flex-1 py-1">
        <div className="flex items-start justify-between gap-2"><h3 className="truncate text-[15px] font-black text-slate-900">{merchant.name}</h3><button type="button" onClick={toggle} aria-label={fav ? "Remove favourite" : "Add favourite"} className={`kb-heart ${fav ? "is-fav" : ""}`}>{fav ? "♥" : "♡"}</button></div>
        <p className="mt-1 text-[11px] font-semibold text-slate-500">{merchant.cuisine} · {categoryLabel(merchant.category)}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-[11px] font-black text-amber-500">★ {merchant.rating > 0 ? merchant.rating.toFixed(1) : "New"}</span><span className="text-[10px] text-slate-400">({merchant.ratingCount ?? 0})</span><span className="text-[10px] text-slate-500">◷ {merchant.etaMinutes}–{merchant.etaMinutes + 15} min</span><RegionTag region={merchant.region} />{merchant.cuisineType === "halal" && <span className="kb-halal-pill">Halal</span>}{deal && <DealBadge kitchenId={merchant.id} kind={deal} variant="list" />}{unavailableBadge}</div>
      </div>
    </Link>
  );
  return <Link href={`/merchant/${merchant.id}`} className={blocked ? "kb-merchant-card is-unavailable" : "kb-merchant-card group"}>
    <div className="relative h-[176px] overflow-hidden sm:h-[190px]"><Image src={merchant.heroImage} alt="" fill sizes="(min-width:768px) 360px,92vw" className="object-cover transition duration-500 group-hover:scale-[1.04]"/>
      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent"/>
      {blocked?<span className="absolute left-3 top-3">{unavailableBadge}</span>:merchant.isNew&&<span className="kb-card-new">NEW</span>}
      {deal&&<DealBadge kitchenId={merchant.id} kind={deal} variant={merchant.isNew?"grid-below-new":"grid"}/>}
      <button type="button" onClick={toggle} aria-label={fav ? "Remove favourite" : "Add favourite"} className={`kb-card-heart ${fav ? "is-fav" : ""}`}>{fav ? "♥" : "♡"}</button>
      <div className="absolute inset-x-0 bottom-0 p-3.5"><div className="flex items-end justify-between gap-2">{merchant.shopIcon?<div className="flex min-w-0 items-center gap-2"><ShopIcon src={merchant.shopIcon} className="kb-card-shop-icon" sizes="32px"/>{nameBlock}</div>:nameBlock}<span data-testid="rating-summary" className="kb-rating-pill"><span aria-hidden="true">★ {merchant.rating>0?merchant.rating.toFixed(1):"New"}</span><span className="sr-only">{formatRatingSummary(merchant.rating,merchant.ratingCount??0)}</span></span></div></div>
    </div>
    <div className="p-3.5"><div className="flex items-center gap-1.5"><CategoryPill category={merchant.category}/><RegionTag region={merchant.region}/>{merchant.businessUen&&<RegisteredBadge uen={merchant.businessUen}/>}</div><div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>◷ {merchant.etaMinutes}–{merchant.etaMinutes+15} min</span><span>From <b className="text-slate-900">${merchant.priceFrom.toFixed(2)}</b></span></div>{merchant.menuHighlights[0]?.name&&<p className="mt-2 truncate text-sm font-bold text-slate-800">Popular · {merchant.menuHighlights[0].name}</p>}</div>
  </Link>;
}
