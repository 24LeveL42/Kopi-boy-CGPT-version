"use client";

import { useEffect, useSyncExternalStore } from "react";
import { festiveImage, pickFestiveTheme, themeOverride, type FestiveTheme } from "@/lib/festive-themes";

/**
 * Decorative festive frame behind the whole app (see festive-themes.ts for
 * the dates). Purely decorative: no clicks, no text, nothing stored.
 *
 * The theme is worked out in the browser, so it changes on the right
 * Singapore day without a redeploy. The server renders nothing, and the
 * browser draws the frame only after it has started up, so there is never a
 * server/browser mismatch. It checks again whenever the tab comes back into
 * view, so a tab left open overnight still flips.
 *
 * Old-browser safe on purpose (an old Android tablet runs Chrome 87): the
 * styles in globals.css use only position: fixed, background-image/size/
 * position, opacity and pointer-events. If the image fails to load the page
 * just shows its plain background.
 */

function subscribe(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function currentTheme(): FestiveTheme | null {
  const override = themeOverride(window.location.search);
  if (override === "none") return null;
  return override ?? pickFestiveTheme(new Date());
}

const serverTheme = () => null;

export function FestiveFrame() {
  const theme = useSyncExternalStore(subscribe, currentTheme, serverTheme);

  // While a frame shows, page shells go see-through (globals.css) so the
  // frame is visible between cards. Cards stay solid white above it.
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement.classList;
    root.add("kb-festive-on");
    return () => root.remove("kb-festive-on");
  }, [theme]);

  if (!theme) return null;
  const style = { backgroundImage: `url(${festiveImage(theme)})` };
  return (
    <div className="kb-festive-frame" aria-hidden="true" data-theme={theme}>
      <div className="kb-festive-side kb-festive-left" style={style} />
      <div className="kb-festive-side kb-festive-right" style={style} />
    </div>
  );
}
