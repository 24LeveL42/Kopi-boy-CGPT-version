import { describe, it, expect, afterEach } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  EVERY_YEAR_WINDOWS,
  FESTIVE_THEMES,
  YEARLY_WINDOWS,
  festiveImage,
  pickFestiveTheme,
  singaporeDay,
  themeOverride,
} from "@/lib/festive-themes";

/** Noon on a Singapore day, so the time of day never matters. */
const sg = (day: string) => new Date(`${day}T12:00:00+08:00`);
const pick = (day: string) => pickFestiveTheme(sg(day));

function shift(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Every Singapore day of a year with its theme, from the tables directly. */
function expandedWindows(year: number) {
  const days: { day: string; theme: string }[] = [];
  for (const w of YEARLY_WINDOWS) {
    if (!w.from.startsWith(String(year))) continue;
    for (let d = w.from; d <= w.to; d = shift(d, 1)) days.push({ day: d, theme: w.theme });
  }
  for (const w of EVERY_YEAR_WINDOWS) {
    const from = `${year}-${w.from}`;
    const to = w.from <= w.to ? `${year}-${w.to}` : `${year + 1}-${w.to}`;
    for (let d = from; d <= to; d = shift(d, 1)) days.push({ day: d, theme: w.theme });
  }
  return days;
}

describe("festive date table", () => {
  it("is well formed", () => {
    for (const w of EVERY_YEAR_WINDOWS) {
      expect(w.from).toMatch(/^\d\d-\d\d$/);
      expect(w.to).toMatch(/^\d\d-\d\d$/);
    }
    for (const w of YEARLY_WINDOWS) {
      expect(w.from).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(w.to).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(w.from <= w.to).toBe(true);
      expect(singaporeDay(sg(w.from))).toBe(w.from); // a real calendar day
    }
  });

  it("has no two windows on the same day (2026–2031)", () => {
    for (let year = 2026; year <= 2031; year++) {
      const seen = new Map<string, string>();
      for (const { day, theme } of expandedWindows(year)) {
        expect(seen.get(day), `${day} is in both ${seen.get(day)} and ${theme}`).toBeUndefined();
        seen.set(day, theme);
      }
    }
  });

  it("has a picture for every theme", () => {
    for (const theme of FESTIVE_THEMES) {
      expect(existsSync(join(process.cwd(), "public", festiveImage(theme)))).toBe(true);
    }
  });
});

describe("pickFestiveTheme: every window's first and last day, and the days either side", () => {
  const owners = new Map<string, string>();
  for (let year = 2026; year <= 2031; year++) for (const { day, theme } of expandedWindows(year)) owners.set(day, theme);

  const windows = [
    ...YEARLY_WINDOWS.map((w) => ({ ...w, label: `${w.theme} ${w.from}..${w.to}` })),
    ...[2027, 2028, 2029, 2030].flatMap((year) =>
      EVERY_YEAR_WINDOWS.map((w) => ({
        theme: w.theme,
        from: `${year}-${w.from}`,
        to: w.from <= w.to ? `${year}-${w.to}` : `${year + 1}-${w.to}`,
        label: `${w.theme} ${year}`,
      })),
    ),
  ];

  for (const w of windows) {
    it(w.label, () => {
      expect(pick(w.from)).toBe(w.theme);
      expect(pick(w.to)).toBe(w.theme);
      // Just outside: either no frame, or the next/previous festival's own window.
      expect(pick(shift(w.from, -1))).toBe(owners.get(shift(w.from, -1)) ?? null);
      expect(pick(shift(w.to, 1))).toBe(owners.get(shift(w.to, 1)) ?? null);
      expect(pick(shift(w.from, -1))).not.toBe(w.theme);
      expect(pick(shift(w.to, 1))).not.toBe(w.theme);
    });
  }
});

describe("pickFestiveTheme: hand-checked days", () => {
  it.each([
    ["2026-11-30", null],
    ["2026-12-01", "christmas"],
    ["2026-12-25", "christmas"], // Christmas Day: last day of the Christmas frame
    ["2026-12-26", "confetti"],
    ["2026-12-31", "confetti"],
    ["2027-01-01", "confetti"],
    ["2027-01-02", "confetti"],
    ["2027-01-03", null],
    ["2027-01-22", null],
    ["2027-01-23", "cny"], // 14 days before CNY day 1
    ["2027-02-06", "cny"], // CNY day 1 (MOM)
    ["2027-02-20", "cny"], // Lantern Festival: last day
    ["2027-02-21", null],
    ["2027-02-23", null],
    ["2027-02-24", "hari-raya"], // 14 days before
    ["2027-03-10", "hari-raya"], // Hari Raya Puasa (MOM): last day
    ["2027-03-11", null],
    ["2027-06-15", null], // middle of the year: plain app
    ["2027-07-19", null],
    ["2027-07-20", "national-day"],
    ["2027-08-09", "national-day"], // National Day: last day
    ["2027-08-10", null],
    ["2027-10-13", null],
    ["2027-10-14", "deepavali"], // 14 days before
    ["2027-10-28", "deepavali"], // Deepavali (MOM): last day
    ["2027-10-29", null],
    ["2028-02-09", "cny"],
    ["2028-02-10", null],
    ["2028-02-27", "hari-raya"],
    ["2028-02-28", null],
    ["2028-10-17", "deepavali"],
    ["2028-10-18", null],
    ["2029-02-13", "cny"],
    ["2029-02-14", "cny"],
    ["2029-02-15", "hari-raya"], // Hari Raya's own day wins the overlap
    ["2029-02-16", "cny"],
    ["2029-02-27", "cny"], // Lantern Festival
    ["2029-02-28", null],
    ["2029-11-05", "deepavali"],
    ["2029-11-06", null],
    ["2030-02-03", "cny"],
    ["2030-02-04", "cny"],
    ["2030-02-05", "hari-raya"],
    ["2030-02-06", "cny"],
    ["2030-02-17", "cny"], // Lantern Festival
    ["2030-02-18", null],
    ["2030-10-26", "deepavali"],
    ["2030-10-27", null],
  ])("%s → %s", (day, theme) => {
    expect(pick(day)).toBe(theme);
  });

  it("crosses New Year: 31 Dec and 1 Jan are both confetti", () => {
    expect(pickFestiveTheme(new Date("2027-12-31T23:59:59+08:00"))).toBe("confetti");
    expect(pickFestiveTheme(new Date("2028-01-01T00:00:00+08:00"))).toBe("confetti");
  });
});

describe("pickFestiveTheme uses Singapore time, never the device's", () => {
  const savedTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = savedTz;
  });

  it("flips exactly at Singapore midnight", () => {
    expect(pickFestiveTheme(new Date("2026-11-30T23:59:59+08:00"))).toBeNull();
    expect(pickFestiveTheme(new Date("2026-12-01T00:00:00+08:00"))).toBe("christmas");
    expect(pickFestiveTheme(new Date("2026-12-25T23:59:59+08:00"))).toBe("christmas");
    expect(pickFestiveTheme(new Date("2026-12-26T00:00:00+08:00"))).toBe("confetti");
    // A festival frame lasts to the very end of the festival day, then stops.
    expect(pickFestiveTheme(new Date("2027-03-10T23:59:59+08:00"))).toBe("hari-raya");
    expect(pickFestiveTheme(new Date("2027-03-11T00:00:00+08:00"))).toBeNull();
  });

  it("a server in New York at 11 a.m. on 30 Nov is already 1 Dec in Singapore", () => {
    process.env.TZ = "America/New_York";
    const nyMorning = new Date("2026-11-30T11:00:00-05:00"); // 00:00 on 1 Dec in Singapore
    expect(nyMorning.getDate()).toBe(30);
    expect(singaporeDay(nyMorning)).toBe("2026-12-01");
    expect(pickFestiveTheme(nyMorning)).toBe("christmas");
    expect(pickFestiveTheme(new Date("2026-11-30T10:59:59-05:00"))).toBeNull();
  });

  it("a server in UTC late on 2 Jan is already 3 Jan in Singapore", () => {
    process.env.TZ = "UTC";
    expect(pickFestiveTheme(new Date("2027-01-02T15:59:59Z"))).toBe("confetti");
    expect(pickFestiveTheme(new Date("2027-01-02T16:00:00Z"))).toBeNull();
  });
});

describe("themeOverride", () => {
  it.each([
    ["?theme=christmas", "christmas"],
    ["?theme=national-day", "national-day"],
    ["?q=x&theme=cny", "cny"],
    ["?theme=none", "none"],
    ["?theme=halloween", undefined],
    ["?theme=", undefined],
    ["", undefined],
    ["?mytheme=cny", undefined],
  ])("%s → %s", (search, expected) => {
    expect(themeOverride(search)).toBe(expected);
  });
});
