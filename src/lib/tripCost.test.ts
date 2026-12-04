import { describe, expect, it } from "vitest";
import { tripCostInput } from "./tripCost";

describe("trip cost editor input", () => {
  const row = { route: " Shimla - Shimla ", note: "", double: "16999.50", triple: "" };

  it("stores exact paise and preserves an unavailable room option", () => {
    const result = tripCostInput.parse({ rows: [row], notes: "", addons: [{ name: "Train upgrade", price: "0" }] });
    expect(result.rows[0]).toEqual({ route: "Shimla - Shimla", note: "", double: 1699950, triple: null });
    expect(result.addons[0].price).toBe(0);
  });

  it("rejects rows without a price and add-ons with missing or invalid prices", () => {
    expect(tripCostInput.safeParse({ rows: [{ ...row, double: "" }], notes: "", addons: [] }).success).toBe(false);
    for (const price of ["", "-1", "1.001"]) {
      expect(tripCostInput.safeParse({ rows: [row], notes: "", addons: [{ name: "Upgrade", price }] }).success).toBe(false);
    }
  });
});
