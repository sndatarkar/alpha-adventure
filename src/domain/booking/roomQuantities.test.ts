import { describe, expect, it } from "vitest";
import { createDraftSchema } from "./schema";

const id = "00000000-0000-4000-8000-000000000001";
const parse = (quantities: unknown) => createDraftSchema.safeParse({
  trek_id: id, departure_id: id, adults: 2, children: 1, contact_name: "Test", room_selection: { quantities },
}).success;

describe("room quantities in a booking", () => {
  it("accepts any option ids that cover every traveller", () => {
    expect(parse({ triple: 3, double: 0, single: 0 })).toBe(true);
    expect(parse({ [id]: 2, dorm: 1 })).toBe(true);
  });
  it("rejects wrong totals, bad counts and oversized input", () => {
    expect(parse({ dorm: 2 })).toBe(false);
    expect(parse({ dorm: 4, quad: -1 })).toBe(false);
    expect(parse({ dorm: 1.5, quad: 1.5 })).toBe(false);
    expect(parse({ ["x".repeat(41)]: 3 })).toBe(false);
    expect(parse(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`r${i}`, i < 3 ? 1 : 0])))).toBe(false);
  });
});
