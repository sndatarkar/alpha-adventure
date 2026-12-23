import { describe, expect, it } from "vitest";
import { bookingTotal, readTripCost, tripCostInput } from "./tripCost";

const rates = {
  triple: { selling: "20999.50", discounted: "17999" },
  double: { selling: "22999", discounted: "" },
  single: { selling: "", discounted: "" },
};

describe("trip cost editor input", () => {
  it("stores exact paise and leaves an absent discount blank", () => {
    const result = tripCostInput.parse({ rates, notes: "", addons: [{ name: "Train upgrade", price: "0" }] });
    expect(result.rates.triple).toEqual({ selling: 2099950, discounted: 1799900 });
    expect(result.rates.double.discounted).toBeNull();
    expect(result.addons[0].price).toBe(0);
  });

  it("rejects discounts without a selling price or above it", () => {
    for (const selling of ["", "100"]) {
      expect(tripCostInput.safeParse({ rates: { ...rates, single: { selling, discounted: "200" } }, notes: "", addons: [] }).success).toBe(false);
    }
  });

  it("uses the first existing route as the fallback for legacy pricing", () => {
    expect(readTripCost({ rows: [{ double: 299900 }, { double: 349900 }] }).rates.double).toEqual({
      selling: 299900, discounted: null,
    });
  });
});

describe("booking total (mirrors price_booking, migration 0042)", () => {
  const base = { adults: 1, children: 0, adultUnit: 200, childUnit: 200, addonsTotal: 0, boardingTotal: 0 };

  it("adds the room-sharing rate on top of the trek price", () => {
    expect(bookingTotal({ ...base, roomLines: [{ unit: 249900, quantity: 1 }] })).toBe(250100);
    expect(bookingTotal({ ...base, roomLines: [{ unit: 349900, quantity: 1 }] })).toBe(350100);
  });

  it("follows a trek price change", () => {
    const rooms = [{ unit: 249900, quantity: 1 }];
    expect(bookingTotal({ ...base, adultUnit: 300000, roomLines: rooms })).toBe(549900);
  });

  it("sums mixed sharing, add-ons and boarding", () => {
    expect(bookingTotal({
      ...base, adults: 3, addonsTotal: 75000, boardingTotal: 30000,
      roomLines: [{ unit: 249900, quantity: 2 }, { unit: 299900, quantity: 1 }],
    })).toBe(905300);
  });

  it("is the trek price alone when there are no room rates", () => {
    expect(bookingTotal({ ...base, adults: 2, children: 1, childUnit: 100 })).toBe(500);
  });
});

describe("default room selection", () => {
  const input = { rates, notes: "", addons: [] };
  const manual = (room: string) => ({ mode: "manual", rule: "lowest", room });

  it("falls back to no default when missing or malformed", () => {
    const none = { mode: "manual", rule: "lowest", room: null };
    expect(tripCostInput.parse(input).selection).toEqual(none);
    expect(readTripCost(null).selection).toEqual(none);
    expect(readTripCost({ selection: { mode: "surprise" } }).selection).toEqual(none);
  });

  it("only accepts a starting room that has a price", () => {
    expect(tripCostInput.safeParse({ ...input, selection: manual("double") }).success).toBe(true);
    const bad = tripCostInput.safeParse({ ...input, selection: manual("single") });
    expect(bad.error?.issues[0].message).toBe("Choose a starting room that has a selling price.");
  });
});
