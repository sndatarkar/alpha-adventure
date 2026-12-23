import { describe, expect, it } from "vitest";
import { boardingListSchema } from "./boarding";

type Row = { name: string; price: string; is_default?: boolean };
const saved = (rows: Row[]) => boardingListSchema.parse(rows).map(({ name, price, is_default }) => [name, price, is_default]);

describe("boarding points", () => {
  it("includes the point the admin marked as default, keeping its place in the list", () => {
    expect(saved([{ name: "Nagpur", price: "800" }, { name: "Pune", price: "500", is_default: true }]))
      .toEqual([["Nagpur", 800, false], ["Pune", 0, true]]);
  });
  it("does not treat the first point as the default when none is marked", () => {
    expect(saved([{ name: "Nagpur", price: "800" }, { name: "Pune", price: "500" }]))
      .toEqual([["Nagpur", 800, false], ["Pune", 500, false]]);
  });
  it("allows only one default, so a second one keeps its price", () => {
    expect(saved([{ name: "Nagpur", price: "800", is_default: true }, { name: "Pune", price: "500", is_default: true }]))
      .toEqual([["Nagpur", 0, true], ["Pune", 500, false]]);
  });
  it("accepts a trek without boarding points and caps the list at four", () => {
    expect(boardingListSchema.parse(undefined)).toEqual([]);
    expect(saved(Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`, price: "10" })))).toHaveLength(4);
  });
});
