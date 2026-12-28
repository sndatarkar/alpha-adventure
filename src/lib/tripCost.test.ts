import { describe, expect, it } from "vitest";
import { DEFAULT_ROOMS, bookingTotal, gstAmount, readTripCost, roomsToForm, tripCostInput } from "./tripCost";

const room = (id: string, name: string, sleeps: string, selling: string, discounted = "") => ({ id, name, sleeps, selling, discounted });
const rooms = [room("triple", "Triple sharing", "3", "20999.50", "17999"), room("double", "Double sharing", "2", "22999"), room("single", "Single sharing", "1", "")];
const input = { rooms, notes: "", addons: [] };
const firstError = (value: unknown) => tripCostInput.safeParse(value).error?.issues[0].message;

describe("trip cost editor input", () => {
  it("stores exact paise and leaves an absent discount blank", () => {
    const result = tripCostInput.parse({ ...input, addons: [{ name: "Train upgrade", price: "0" }] });
    expect(result.rooms[0]).toEqual({ id: "triple", name: "Triple sharing", sleeps: 3, selling: 2099950, discounted: 1799900 });
    expect(result.rooms[1].discounted).toBeNull();
    expect(result.addons[0].price).toBe(0);
  });

  it("rejects discounts without a selling price or above it", () => {
    for (const selling of ["", "100"]) {
      expect(tripCostInput.safeParse({ ...input, rooms: [room("single", "Single", "1", selling, "200")] }).success).toBe(false);
    }
  });

  it("accepts any mix of the admin's own options, including none", () => {
    expect(tripCostInput.parse({ ...input, rooms: [room("q", " Quad ", "4", "500"), room("d", "Dorm bed", "8", "0")] }).rooms.map(({ name }) => name)).toEqual(["Quad", "Dorm bed"]);
    expect(tripCostInput.parse({ ...input, rooms: [] }).rooms).toEqual([]);
    const many = (n: number) => Array.from({ length: n }, (_, i) => room(`r${i}`, `Room ${i}`, "2", "1"));
    expect(tripCostInput.safeParse({ ...input, rooms: many(20) }).success).toBe(true);
    expect(firstError({ ...input, rooms: many(21) })).toBe("Add up to 20 sharing options.");
  });

  it("explains what to fix in an option", () => {
    expect(firstError({ ...input, rooms: [room("q", " ", "4", "500")] })).toBe("Enter a name for each sharing option.");
    for (const sleeps of ["", "0", "21", "2.5"]) {
      expect(firstError({ ...input, rooms: [room("q", "Quad", sleeps, "500")] })).toBe("Enter how many people each option sleeps, from 1 to 20.");
    }
    expect(firstError({ ...input, rooms: [room("a", "Quad", "4", "1"), room("b", "quad", "4", "2")] })).toBe("Give each sharing option a different name.");
  });
});

describe("reading stored trip costs", () => {
  it("uses the first existing route as the fallback for legacy pricing", () => {
    expect(readTripCost({ rows: [{ double: 299900 }, { double: 349900 }] }).rooms[1]).toEqual({
      id: "double", name: "Double sharing", sleeps: 2, selling: 299900, discounted: null,
    });
  });

  it("turns the old three rates into options", () => {
    const none = { selling: null, discounted: null };
    const cost = readTripCost({ rates: { triple: { selling: 100, discounted: 50 }, double: none, single: none } });
    expect(cost.rooms.map(({ id, sleeps, selling }) => [id, sleeps, selling])).toEqual([["triple", 3, 100], ["double", 2, null], ["single", 1, null]]);
  });

  it("prefers saved options over old rates, even when all were removed", () => {
    const rates = { triple: { selling: 1, discounted: null }, double: { selling: 1, discounted: null }, single: { selling: 1, discounted: null } };
    expect(readTripCost({ rates, rooms: [] }).rooms).toEqual([]);
  });

  it("round-trips through the admin form", () => {
    const saved = tripCostInput.parse(input);
    expect(roomsToForm(readTripCost(saved).rooms)).toEqual([{ ...rooms[0], selling: "20999.5" }, rooms[1], rooms[2]]);
    expect(roomsToForm(readTripCost(null).rooms)).toEqual(DEFAULT_ROOMS);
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
  const manual = (id: string) => ({ mode: "manual", rule: "lowest", room: id });

  it("falls back to no default when missing or malformed", () => {
    const none = { mode: "manual", rule: "lowest", room: null };
    expect(tripCostInput.parse(input).selection).toEqual(none);
    expect(readTripCost(null).selection).toEqual(none);
    expect(readTripCost({ selection: { mode: "surprise" } }).selection).toEqual(none);
  });

  it("includes the default room in the trek cost, whatever was typed for it", () => {
    const prices = (id: string) => tripCostInput.parse({ ...input, selection: manual(id) }).rooms.map(({ selling, discounted }) => [selling, discounted]);
    expect(prices("triple")).toEqual([[0, null], [2299900, null], [null, null]]);
    expect(prices("single")).toEqual([[2099950, 1799900], [2299900, null], [0, null]]);
    const badDiscount = [room("q", "Quad", "4", "", "500")];
    expect(tripCostInput.safeParse({ ...input, rooms: badDiscount, selection: manual("q") }).success).toBe(true);
  });

  it("keeps every price in auto mode and when there is no default", () => {
    for (const selection of [{ ...manual("triple"), mode: "auto" }, { ...manual("triple"), room: null }]) {
      expect(tripCostInput.parse({ ...input, selection }).rooms[0].selling).toBe(2099950);
    }
  });

  it("refuses a default room that was removed", () => {
    expect(firstError({ ...input, selection: manual("gone") })).toBe("Choose a default room from this trek's sharing options.");
  });
});

describe("GST", () => {
  it("is added on top and rounded to the rupee", () => {
    expect(gstAmount(1799900, 5)).toBe(90000);
    expect(gstAmount(1799900, 0)).toBe(0);
    expect(gstAmount(1000, 5)).toBe(100); // exactly half a rupee rounds up
  });

  it("accepts a blank or decimal rate and rejects anything else", () => {
    const rate = (gst?: string) => tripCostInput.parse({ ...input, gst }).gst;
    expect([rate(), rate(""), rate("5"), rate("2.5"), rate("40")]).toEqual([0, 0, 5, 2.5, 40]);
    for (const gst of ["-5", "41", "5%", "abc"]) expect(firstError({ ...input, gst })).toBe("Enter a GST rate from 0 to 40, for example 5.");
  });

  it("reads treks saved without a rate as no GST", () => {
    expect(readTripCost({}).gst).toBe(0);
    expect(readTripCost({ gst_percent: 5 }).gst).toBe(5);
  });
});
