/**
 * Festive background frames: which one shows today.
 *
 * ─── HOW TO EDIT THE DATES ────────────────────────────────────────────────
 * Everything you may want to change is in the two tables below.
 *  • Dates are Singapore dates, written as text: "MM-DD" for every-year
 *    windows, "YYYY-MM-DD" for one-year windows.
 *  • "from" and "to" are BOTH included (the frame shows on both days).
 *  • Windows must never overlap: a test fails if two of them do.
 *  • A day that is in no window shows no frame (the plain app).
 * After a change, run `npm test` to check the table.
 * ──────────────────────────────────────────────────────────────────────────
 */

export const FESTIVE_THEMES = ["christmas", "confetti", "national-day", "cny", "hari-raya", "deepavali"] as const;
export type FestiveTheme = (typeof FESTIVE_THEMES)[number];

type Window = { theme: FestiveTheme; from: string; to: string };

/**
 * THE RULE: a frame starts 14 days before the festival day and stops at the
 * end of the festival day itself (midnight, Singapore time).
 */

/**
 * Same dates every year ("MM-DD"). A window may cross New Year (from > to),
 * like New Year confetti from 26 Dec to 2 Jan.
 */
export const EVERY_YEAR_WINDOWS: readonly Window[] = [
  { theme: "christmas", from: "12-01", to: "12-25" }, // ends on Christmas Day
  { theme: "confetti", from: "12-26", to: "01-02" }, // New Year
  { theme: "national-day", from: "07-20", to: "08-09" }, // ends on National Day, 9 Aug
];

/**
 * Festivals that move each year ("YYYY-MM-DD"), 14 days before to the end
 * of the festival day. For Chinese New Year the "festival day" is Lantern
 * Festival (day 15 = day 1 + 14 days), so the frame runs from 14 days
 * before day 1 to the end of Lantern Festival.
 *
 * If two festivals overlap: a festival's own day always shows its own
 * frame, and the other days go to Chinese New Year. That is why 2029 and
 * 2030 have Chinese New Year in two pieces around Hari Raya Puasa.
 *
 * 2027 days are from MOM's official 2027 list (press release 18 Jun 2026).
 * 2028–2030 days are ESTIMATES: MOM had not published them yet. Check them
 * against MOM's list when it comes out (usually around June the year before).
 */
export const YEARLY_WINDOWS: readonly Window[] = [
  // 2027 — CONFIRMED (MOM)
  { theme: "cny", from: "2027-01-23", to: "2027-02-20" }, // CNY 6 Feb, Lantern 20 Feb
  { theme: "hari-raya", from: "2027-02-24", to: "2027-03-10" }, // Hari Raya Puasa 10 Mar
  { theme: "deepavali", from: "2027-10-14", to: "2027-10-28" }, // Deepavali 28 Oct

  // 2028 — ESTIMATED
  { theme: "cny", from: "2028-01-12", to: "2028-02-09" }, // CNY 26 Jan, Lantern 9 Feb
  { theme: "hari-raya", from: "2028-02-13", to: "2028-02-27" }, // Hari Raya Puasa ~27 Feb
  { theme: "deepavali", from: "2028-10-03", to: "2028-10-17" }, // Deepavali ~17 Oct

  // 2029 — ESTIMATED. CNY (13 Feb, Lantern 27 Feb) overlaps Hari Raya
  // Puasa (~15 Feb): Hari Raya keeps its own day, CNY gets the rest.
  { theme: "cny", from: "2029-01-30", to: "2029-02-14" }, // CNY 13 Feb
  { theme: "hari-raya", from: "2029-02-15", to: "2029-02-15" }, // Hari Raya Puasa ~15 Feb
  { theme: "cny", from: "2029-02-16", to: "2029-02-27" }, // Lantern 27 Feb
  { theme: "deepavali", from: "2029-10-22", to: "2029-11-05" }, // Deepavali ~5 Nov

  // 2030 — ESTIMATED. Same overlap as 2029, handled the same way.
  { theme: "cny", from: "2030-01-20", to: "2030-02-04" }, // CNY 3 Feb
  { theme: "hari-raya", from: "2030-02-05", to: "2030-02-05" }, // Hari Raya Puasa ~5 Feb
  { theme: "cny", from: "2030-02-06", to: "2030-02-17" }, // Lantern 17 Feb
  { theme: "deepavali", from: "2030-10-12", to: "2030-10-26" }, // Deepavali ~26 Oct
];

/**
 * Today's date in Singapore as "YYYY-MM-DD", whatever time zone the device
 * or server is set to. Singapore is UTC+8 all year (no daylight saving), the
 * same rule hero-slides.ts uses.
 */
export function singaporeDay(date: Date): string {
  return new Date(date.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

function inWindow(day: string, from: string, to: string): boolean {
  return from <= to ? day >= from && day <= to : day >= from || day <= to;
}

/** The frame for this moment, or null for no frame. */
export function pickFestiveTheme(date: Date): FestiveTheme | null {
  const day = singaporeDay(date);
  const monthDay = day.slice(5);
  for (const w of YEARLY_WINDOWS) if (inWindow(day, w.from, w.to)) return w.theme;
  for (const w of EVERY_YEAR_WINDOWS) if (inWindow(monthDay, w.from, w.to)) return w.theme;
  return null;
}

/**
 * Test override from the page address: ?theme=christmas forces a frame,
 * ?theme=none forces no frame. Anything else (or nothing) returns undefined,
 * meaning "use today's date".
 */
export function themeOverride(search: string): FestiveTheme | "none" | undefined {
  const match = /[?&]theme=([a-z-]+)/.exec(search);
  if (!match) return undefined;
  const value = match[1];
  if (value === "none") return "none";
  return (FESTIVE_THEMES as readonly string[]).includes(value) ? (value as FestiveTheme) : undefined;
}

export function festiveImage(theme: FestiveTheme): string {
  return `/festive/${theme}.webp`;
}
