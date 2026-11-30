import Image from "next/image";
import { CATEGORY_TILES } from "@/lib/categories";
import { MerchantCategory } from "@/lib/types";
export function CategoryGrid({active,onSelect}:{active:MerchantCategory|"all";onSelect:(id:MerchantCategory|"all")=>void}) {
 return <div className="kb-category-grid" role="tablist" aria-label="Merchant categories">{CATEGORY_TILES.map(t=>{const on=active===t.id;return <button key={t.label} role="tab" aria-selected={on} onClick={()=>onSelect(t.id)} className={`kb-category-card ${on?"is-active":""}`}><Image src={t.image} alt="" fill sizes="120px" className="object-cover"/><span className="kb-category-shade"/><span className="relative z-10">{t.label}</span></button>})}</div>;
}
