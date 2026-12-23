import { describe, expect, it } from "vitest";
import { boardingListSchema } from "./boarding";

const prices = (rows: { name: string; price: string }[]) => boardingListSchema.parse(rows).map(({ name, price }) => [name, price]);

describe("boarding points", () => {
  it("includes the first (default) point in the trek cost and keeps the other prices", () => {
    expect(prices([{ name: "Nagpur", price: "800" }, { name: "Pune", price: "500" }])).toEqual([["Nagpur", 0], ["Pune", 500]]);
  });
  it("accepts a trek without boarding points and caps the list at four", () => {
    expect(boardingListSchema.parse(undefined)).toEqual([]);
    expect(prices(Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`, price: "10" })))).toHaveLength(4);
  });
});
