import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MenuItemRow } from "@/components/MenuItemRow";
import { CategoryPill, RegisteredBadge } from "@/components/KitchenBadges";
import { formatKitchenArea, loadKitchenRegions, selectKitchens, shopIconSrc } from "@/lib/kitchens";
import { ShopIcon } from "@/components/ShopIcon";
import { RegionTag } from "@/components/RegionTag";
import { BottomNav } from "@/components/BottomNav";
import { categoryImage, normaliseCategory } from "@/lib/categories";
import { groupsByMenuItem, type MenuOptionGroupRow } from "@/lib/menu-options";
import { PAUSED_BANNER, PAUSED_LABEL, sortSoldOutLast } from "@/lib/kitchen-availability";

type MenuRow = { id: string; name: string; price: number; photo_url: string | null; sold_out?: boolean | null };

/**
 * The kitchen's dishes, with menu_items.sold_out where that column exists.
 * Until the sold-out SQL runs, naming it fails the query (42703), so the
 * menu is read again without it: every dish then counts as available, as
 * before, and the menu never breaks over it.
 */
async function loadMenuItems(supabase: Awaited<ReturnType<typeof createClient>>, kitchenId: string): Promise<MenuRow[] | null> {
  const read = async (columns: string) => {
    const { data, error } = await supabase.from("menu_items").select(columns).eq("kitchen_id", kitchenId).order("created_at", { ascending: true });
    return { data: data as unknown as MenuRow[] | null, error };
  };
  const withSoldOut = await read("id, name, price, photo_url, sold_out");
  if (withSoldOut.error?.code !== "42703") return withSoldOut.data;
  return (await read("id, name, price, photo_url")).data;
}

export default async function MerchantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: kitchen } = await selectKitchens((columns) => supabase.from("kitchens").select(columns).eq("id", id).eq("is_live", true).maybeSingle<{
    id: string; business_name: string; category: string | null; cuisine_type: string; description: string | null; postal_sector?: string | null; business_uen?: string | null; hero_image?: string | null; logo_image?: string | null; is_blocked?: boolean; accepting_orders?: boolean | null;
  }>(), ["logo_image"]);
  if (!kitchen) notFound();
  const [menuRows, { data: ratingSummary }, { data: optionGroups }, regions] = await Promise.all([
    loadMenuItems(supabase, id),
    supabase.from("kitchen_rating_summary").select("average, rating_count").eq("kitchen_id", id).maybeSingle<{ average: number; rating_count: number }>(),
    // Add-on groups (docs/supabase-addons.sql), publicly readable for live
    // kitchens. Kept out of the menu_items select so a failure here still
    // shows the menu: dishes then look plain, and place_order still refuses
    // a missing required pick.
    supabase
      .from("menu_option_groups")
      .select("id, menu_item_id, name, required, max_picks, sort_order, menu_items!inner(kitchen_id), menu_options(id, name, price, sold_out, sort_order)")
      .eq("menu_items.kitchen_id", id)
      .returns<MenuOptionGroupRow[]>(),
    // kitchens.region on its own, never fatal: a failure only hides the tag.
    loadKitchenRegions(supabase, [id]),
  ]);
  const region = regions.get(kitchen.id) ?? null;
  const groups = groupsByMenuItem(optionGroups);
  const area = formatKitchenArea(kitchen.postal_sector);
  const blocked = kitchen.is_blocked === true;
  // The cook's own pause (kitchens.accepting_orders; missing = taking orders). Adding is disabled exactly as for blocked.
  const paused = !blocked && kitchen.accepting_orders === false;
  const menuItems = menuRows ? sortSoldOutLast(menuRows) : null;
  const availableCount = (menuItems ?? []).filter((item) => item.sold_out !== true).length;
  const cuisine = ({ chinese:"Chinese", halal:"Halal", indian:"Indian", western:"Western" } as Record<string,string>)[kitchen.cuisine_type] ?? kitchen.cuisine_type;
  const category = normaliseCategory(kitchen.category);
  const hero = kitchen.hero_image || categoryImage(category);
  // The small icon: kitchens.logo_image when set (read only here, dropped if the column isn't installed yet), else the banner as before.
  const icon = shopIconSrc(kitchen.logo_image, hero);
  return <div className="kb-app-shell min-h-screen pb-28">
    <section className="relative h-[280px] overflow-hidden sm:h-[330px]">
      <Image src={hero} alt="" fill sizes="100vw" className="object-cover" priority/><div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/15 to-black/10"/>
      <Link href="/" aria-label="Back" className="absolute left-4 top-4 z-10 grid h-11 w-11 place-items-center rounded-full bg-white/90 text-slate-900 shadow-lg">←</Link>
      <div className="absolute right-4 top-4 z-10 flex gap-2"><button className="grid h-11 w-11 place-items-center rounded-full bg-white/90 text-xl shadow-lg" aria-label="Share">↗</button><button className="grid h-11 w-11 place-items-center rounded-full bg-white/90 text-xl shadow-lg" aria-label="Favourite">♡</button></div>
      <div className="absolute inset-x-0 bottom-0 mx-auto max-w-3xl p-5 sm:p-8"><div className="flex items-end gap-3"><ShopIcon src={icon} fallback={hero}/><div className="min-w-0"><h1 className="truncate text-2xl font-black tracking-tight text-white sm:text-3xl">{kitchen.business_name}</h1><p className="mt-1 text-sm text-white/80">{cuisine}{area?` · ${area}`:""} · Local seller</p></div></div></div>
    </section>
    <main className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
      {blocked&&<div role="status" className="mt-4 rounded-2xl bg-slate-200 p-4 text-sm font-semibold text-slate-700">This kitchen is currently unavailable. You can&apos;t place orders right now.</div>}
      {paused&&<div role="status" data-testid="kitchen-paused" className="mt-4 rounded-2xl bg-slate-200 p-4 text-sm font-semibold text-slate-700">{PAUSED_BANNER}</div>}
      <section className="kb-merchant-summary"><div className="flex flex-wrap items-center gap-2"><CategoryPill category={category}/><RegionTag region={region}/>{kitchen.business_uen&&<RegisteredBadge uen={kitchen.business_uen} showUen/>}</div><div className="mt-3 flex items-center gap-2"><span className="font-extrabold text-amber-500">★ {ratingSummary?.average ? ratingSummary.average.toFixed(1):"New"}</span><span className="text-sm text-slate-500">{ratingSummary?.rating_count ?? 0} ratings</span><span className="text-slate-300">·</span><span className="text-sm font-semibold text-slate-600">25–40 min</span></div>{kitchen.description&&<p className="mt-4 text-sm leading-6 text-slate-600">{kitchen.description}</p>}<div className="kb-merchant-benefits"><div><b>◷</b><span>25–40 min<small>Delivery time</small></span></div><div><b>♧</b><span>Direct<small>Pay cook</small></span></div><div><b>✓</b><span>$0<small>Platform fee</small></span></div></div></section>
      <div className="kb-menu-tabs"><button className="is-active">Menu</button><button>Reviews</button><button>About</button></div>
      <section className="py-5"><div className="kb-section-heading mb-4"><div><h2>Menu</h2><p>{availableCount} items available</p></div></div>{menuItems&&menuItems.length>0?<div className="space-y-3">{menuItems.map(item=><MenuItemRow key={item.id} kitchenId={kitchen.id} kitchenName={kitchen.business_name} item={item} groups={groups.get(item.id)} unavailable={blocked||paused} unavailableLabel={paused?PAUSED_LABEL:undefined} soldOut={item.sold_out===true}/>)}</div>:<div className="kb-empty-state">This kitchen hasn&apos;t added any menu items yet.</div>}</section>
    </main>
    <BottomNav/>
  </div>;
}
