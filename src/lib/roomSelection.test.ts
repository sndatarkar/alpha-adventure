import { describe, expect, it } from "vitest";
import { readTripCost, type RoomSelection } from "./tripCost";
import { currentRoomCounts, defaultRoomCounts, hasRoomDefault, nextRoomChoice } from "./roomSelection";

const cost = (triple: number | null, double: number | null, single: number | null, selection?: Partial<RoomSelection>) =>
  readTripCost({
    rates: {
      triple: { selling: triple, discounted: null },
      double: { selling: double, discounted: null },
      single: { selling: single, discounted: null },
    },
    selection: { mode: "auto", rule: "lowest", room: null, ...selection },
  });
const counts = (triple: number, double: number, single: number) => ({ triple, double, single });

describe("defaultRoomCounts", () => {
  it("lowest price puts everyone in the cheapest room", () => {
    expect(defaultRoomCounts(cost(0, 1500, 4000), 5)).toEqual(counts(5, 0, 0));
  });
  it("compares discounted prices", () => {
    const c = cost(1000, 1500, null);
    c.rooms[1].discounted = 500;
    expect(defaultRoomCounts(c, 2)).toEqual(counts(0, 2, 0));
  });
  it("best fit leaves the fewest empty beds, then costs least", () => {
    const c = cost(0, 1500, 4000, { rule: "best_fit" });
    expect(defaultRoomCounts(c, 5)).toEqual(counts(3, 2, 0));
    expect(defaultRoomCounts(c, 1)).toEqual(counts(0, 0, 1));
  });
  it("breaks equal prices by empty beds and assigns everyone", () => {
    expect(defaultRoomCounts(cost(0, 0, 0), 5)).toEqual(counts(3, 2, 0));
    expect(defaultRoomCounts(cost(0, 0, 0), 6)).toEqual(counts(6, 0, 0));
  });
  it("manual starts everyone in the chosen room", () => {
    expect(defaultRoomCounts(cost(0, 1500, null, { mode: "manual", room: "double" }), 3)).toEqual(counts(0, 3, 0));
  });
  it.each([
    ["no default", cost(0, 1500, null, { mode: "manual" })],
    ["starting room lost its price", cost(0, 1500, null, { mode: "manual", room: "single" })],
    ["auto without any prices", cost(null, null, null)],
  ])("starts empty: %s", (_name, c) => {
    expect(hasRoomDefault(c)).toBe(false);
    expect(defaultRoomCounts(c, 4)).toEqual(counts(0, 0, 0));
  });
});

describe("defaultRoomCounts with an admin's own options", () => {
  const custom = (rooms: [string, number, number | null][], selection: Partial<RoomSelection> = {}) => readTripCost({
    rooms: rooms.map(([id, sleeps, selling]) => ({ id, name: id, sleeps, selling, discounted: null })),
    selection: { mode: "auto", rule: "best_fit", room: null, ...selection },
  });
  it("fits a group into the admin's room sizes", () => {
    expect(defaultRoomCounts(custom([["double", 2, 100], ["quad", 4, 100]]), 6)).toEqual({ double: 2, quad: 4 });
  });
  it("prefers larger rooms on a full tie, then the option listed first", () => {
    expect(defaultRoomCounts(custom([["double", 2, 0], ["quad", 4, 0]]), 4)).toEqual({ double: 0, quad: 4 });
    expect(defaultRoomCounts(custom([["tent", 2, 0], ["hut", 2, 0]]), 4)).toEqual({ tent: 4, hut: 0 });
  });
  it("starts everyone in a custom manual room", () => {
    expect(defaultRoomCounts(custom([["dorm", 8, 0], ["quad", 4, 50]], { mode: "manual", room: "quad" }), 3)).toEqual({ dorm: 0, quad: 3 });
  });
  it("stays quick at the limits: 20 options and 40 travellers", () => {
    const many = custom(Array.from({ length: 20 }, (_, i): [string, number, number] => [`r${i}`, (i % 8) + 1, i * 100]));
    const started = performance.now();
    const total = Object.values(defaultRoomCounts(many, 40)).reduce((sum, n) => sum + n, 0);
    expect(total).toBe(40);
    expect(performance.now() - started).toBeLessThan(200);
  });
  it("has no default once every option is removed", () => {
    expect(hasRoomDefault(custom([]))).toBe(false);
    expect(defaultRoomCounts(custom([]), 3)).toEqual({});
  });
});

describe("currentRoomCounts", () => {
  it("follows the default until the guest chooses", () => {
    expect(currentRoomCounts(cost(0, 1500, 4000), null, 5)).toEqual(counts(5, 0, 0));
    expect(currentRoomCounts(cost(0, 1500, 4000), counts(0, 2, 0), 2)).toEqual(counts(0, 2, 0));
  });
  it("drops travellers from a room type that lost its price mid-booking", () => {
    expect(currentRoomCounts(cost(0, null, 4000), counts(1, 2, 0), 3)).toEqual(counts(1, 0, 0));
  });
});

describe("nextRoomChoice", () => {
  it("returns to the default whenever the group changes", () => {
    expect(nextRoomChoice(cost(0, 1500, 4000), counts(0, 2, 0), 3)).toBeNull();
  });
  it("without a default, keeps rooms unless too few travellers remain", () => {
    const c = cost(0, 1500, 4000, { mode: "manual" });
    expect(nextRoomChoice(c, counts(0, 2, 0), 3)).toEqual(counts(0, 2, 0));
    expect(nextRoomChoice(c, counts(0, 2, 0), 1)).toBeNull();
  });
});
