import { describe, it, expect } from "vitest";
import {
  cheapestStallId,
  estimatedWalkingMetres,
  formatCheckedOn,
  formatPrice,
  hawkerHref,
  hawkerSwitchOn,
  openStatus,
  parseHawkerView,
  stallOpenStatus,
  walkingMinutes,
  withinWalkingLimit,
  type HawkerItem,
} from "@/lib/hawker";

/** A moment given in Singapore time (UTC+8, no daylight saving). 2026-12-07 is a Monday. */
function sgt(isoLocal: string) {
  return new Date(`${isoLocal}+08:00`);
}

describe("walking rule", () => {
  it("estimates walking as straight line x 1.3", () => {
    expect(estimatedWalkingMetres(1000)).toBeCloseTo(1300);
  });

  it("shows a centre only when estimated walking is within its delivery_limit_m", () => {
    expect(withinWalkingLimit(769, 1000)).toBe(true); // 999.7 m
    expect(withinWalkingLimit(1000 / 1.3, 1000)).toBe(true); // exactly the limit
    expect(withinWalkingLimit(770, 1000)).toBe(false); // 1001 m
    expect(withinWalkingLimit(1500, 2000)).toBe(true); // 1950 m
    expect(withinWalkingLimit(1540, 2000)).toBe(false); // 2002 m
  });

  it("never shows a centre with a missing distance or limit", () => {
    expect(withinWalkingLimit(Number.NaN, 1000)).toBe(false);
    expect(withinWalkingLimit(100, Number.NaN)).toBe(false);
  });
});

describe("walking minutes", () => {
  it("is walking metres / 80, rounded up", () => {
    expect(walkingMinutes(800)).toBe(13); // 1040 m / 80 = 13
    expect(walkingMinutes(500)).toBe(9); // 650 / 80 = 8.125 -> 9
    expect(walkingMinutes(1000)).toBe(17); // 1300 / 80 = 16.25 -> 17
  });

  it("is at least 1 minute", () => {
    expect(walkingMinutes(0)).toBe(1);
    expect(walkingMinutes(10)).toBe(1);
  });
});

describe("opening hours (Asia/Singapore)", () => {
  const daily = { mon: ["06:00", "22:00"], tue: ["06:00", "22:00"], wed: null, thu: ["06:00", "22:00"], fri: ["06:00", "22:00"], sat: ["06:00", "22:00"], sun: ["06:00", "22:00"] };

  it("is open between open and close, closed outside", () => {
    expect(openStatus(daily, sgt("2026-12-07T12:00:00"))).toBe("open");
    expect(openStatus(daily, sgt("2026-12-07T06:00:00"))).toBe("open");
    expect(openStatus(daily, sgt("2026-12-07T05:59:00"))).toBe("closed");
    expect(openStatus(daily, sgt("2026-12-07T22:00:00"))).toBe("closed");
  });

  it("uses Singapore time, not the server's clock", () => {
    // 2026-12-07 23:30 UTC is Tue 07:30 in Singapore.
    expect(openStatus(daily, new Date("2026-12-07T23:30:00Z"))).toBe("open");
    // 2026-12-07 15:00 UTC is Mon 23:00 in Singapore.
    expect(openStatus(daily, new Date("2026-12-07T15:00:00Z"))).toBe("closed");
  });

  it("a null day is closed all day", () => {
    expect(openStatus(daily, sgt("2026-12-09T12:00:00"))).toBe("closed"); // Wednesday
  });

  it("close earlier than open runs past midnight", () => {
    const late = { mon: ["18:00", "02:00"], tue: null };
    expect(openStatus(late, sgt("2026-12-07T23:00:00"))).toBe("open"); // Mon night
    expect(openStatus(late, sgt("2026-12-08T01:30:00"))).toBe("open"); // Tue early, from Monday
    expect(openStatus(late, sgt("2026-12-08T02:00:00"))).toBe("closed");
    expect(openStatus(late, sgt("2026-12-07T17:00:00"))).toBe("closed");
  });

  it("is unknown (nothing shown) when hours are null, the day is missing, or the entry can't be read", () => {
    expect(openStatus(null, sgt("2026-12-07T12:00:00"))).toBe("unknown");
    expect(openStatus({ tue: ["06:00", "22:00"] }, sgt("2026-12-07T12:00:00"))).toBe("unknown");
    expect(openStatus({ mon: ["6am", "10pm"] }, sgt("2026-12-07T12:00:00"))).toBe("unknown");
    expect(openStatus("06:00-22:00", sgt("2026-12-07T12:00:00"))).toBe("unknown");
  });

  it("equal open and close means open all day; 24:00 closes at midnight", () => {
    expect(openStatus({ mon: ["00:00", "00:00"] }, sgt("2026-12-07T03:00:00"))).toBe("open");
    expect(openStatus({ mon: ["06:00", "24:00"] }, sgt("2026-12-07T23:59:00"))).toBe("open");
  });

  it("a stall without hours follows its centre", () => {
    expect(stallOpenStatus(null, daily, sgt("2026-12-09T12:00:00"))).toBe("closed");
    expect(stallOpenStatus({ wed: ["10:00", "14:00"] }, daily, sgt("2026-12-09T12:00:00"))).toBe("open");
  });
});

describe("feature switch", () => {
  it("is on when the database flag is on, anywhere", () => {
    expect(hawkerSwitchOn(true, false, { vercelEnv: "production", nodeEnv: "production" })).toBe(true);
  });

  it("OFF: ?hawker=1 cannot turn it on in Production", () => {
    expect(hawkerSwitchOn(false, true, { vercelEnv: "production", nodeEnv: "production" })).toBe(false);
    expect(hawkerSwitchOn(false, true, { vercelEnv: undefined, nodeEnv: "production" })).toBe(false);
    expect(hawkerSwitchOn(false, false, { vercelEnv: "preview", nodeEnv: "production" })).toBe(false);
  });

  it("?hawker=1 turns it on in a Preview deployment (and local dev)", () => {
    expect(hawkerSwitchOn(false, true, { vercelEnv: "preview", nodeEnv: "production" })).toBe(true);
    expect(hawkerSwitchOn(false, true, { nodeEnv: "development" })).toBe(true);
  });
});

describe("page addresses", () => {
  it("carries ?hawker=1 and the steps", () => {
    expect(hawkerHref()).toBe("/hawker");
    expect(hawkerHref({ force: true, pc: "544692", food: "f", centre: "c" })).toBe("/hawker?hawker=1&pc=544692&food=f&centre=c");
  });

  it("drops malformed params", () => {
    const id = "6f1c2a8e-1b2c-4d5e-8f90-123456789abc";
    expect(parseHawkerView({ hawker: "1", pc: "54469", food: "x", centre: id })).toEqual({ force: true, pc: null, food: null, centre: id, change: false });
    expect(parseHawkerView({ pc: "544692", food: id, change: "1" })).toEqual({ force: false, pc: "544692", food: id, centre: null, change: true });
  });
});

describe("prices", () => {
  const item = (o: Partial<HawkerItem>): HawkerItem => ({ id: "i", name: "Chicken rice", priceCents: 400, priceType: "listed", priceCheckedOn: null, isAvailable: true, ...o });

  it("formats S$x.xx and the checked-on date", () => {
    expect(formatPrice(450)).toBe("S$4.50");
    expect(formatPrice(1000)).toBe("S$10.00");
    expect(formatCheckedOn("2026-12-03")).toBe("3 Dec 2026");
    expect(formatCheckedOn(null)).toBeNull();
  });

  it("highlights the cheapest stall, ignoring sold-out and unpriced items", () => {
    const stalls = [
      { id: "a", items: [item({ priceCents: 450 })] },
      { id: "b", items: [item({ priceCents: 300, isAvailable: false }), item({ priceCents: 420 })] },
      { id: "c", items: [item({ priceCents: null, priceType: "estimate" })] },
    ];
    expect(cheapestStallId(stalls)).toBe("b");
  });

  it("highlights nothing with fewer than two priced stalls", () => {
    expect(cheapestStallId([{ id: "a", items: [item({})] }])).toBeNull();
    expect(cheapestStallId([{ id: "a", items: [item({})] }, { id: "b", items: [item({ priceCents: null })] }])).toBeNull();
  });
});
