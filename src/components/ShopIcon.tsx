"use client";

import Image from "next/image";
import { useState } from "react";

/**
 * The small square icon next to the shop name on the kitchen page. Shows
 * `src` (the shop's own icon, or already the banner when there is none) and
 * switches to `fallback` (the banner) if that image fails to load. Same
 * sizing, rounding and border as before: the box is .kb-merchant-avatar.
 */
export function ShopIcon({ src, fallback }: { src: string; fallback: string }) {
  const [failed, setFailed] = useState(false);
  const shown = failed ? fallback : src;
  return (
    <div className="kb-merchant-avatar" data-testid="shop-icon">
      <Image
        key={shown}
        src={shown}
        alt=""
        fill
        sizes="68px"
        className="object-cover"
        onError={shown === fallback ? undefined : () => setFailed(true)}
      />
    </div>
  );
}
