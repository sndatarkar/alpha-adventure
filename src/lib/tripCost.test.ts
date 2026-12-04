import { describe, expect, it } from "vitest";
import { readTripCost, tripCostInput } from "./tripCost";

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
