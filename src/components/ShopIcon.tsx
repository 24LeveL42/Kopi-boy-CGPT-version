"use client";

import Image from "next/image";
import { useState } from "react";

/**
 * A shop's small square icon. Shows `src`; if that image fails to load it
 * switches to `fallback` (the kitchen page passes the banner), or, with no
 * fallback (the shop cards), renders nothing so the card looks as before.
 * The kitchen page's box is .kb-merchant-avatar at 68px (the defaults).
 */
export function ShopIcon({ src, fallback = null, className = "kb-merchant-avatar", sizes = "68px" }: { src: string; fallback?: string | null; className?: string; sizes?: string }) {
  const [failed, setFailed] = useState(false);
  const shown = failed ? fallback : src;
  if (!shown) return null;
  return (
    <div className={className} data-testid="shop-icon">
      <Image
        key={shown}
        src={shown}
        alt=""
        fill
        sizes={sizes}
        className="object-cover"
        onError={failed ? undefined : () => setFailed(true)}
      />
    </div>
  );
}
