# Room Sharing Defaults Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let admins choose an Auto or Manual starting room selection per trek, and pre-fill it at checkout.

**Architecture:** A `selection` object joins `rates` and `notes` in the `treks.trip_cost` JSON. Pure functions in `src/lib/roomSelection.ts` turn it into starting room counts. Checkout keeps only the guest's own changes in state and derives the default, so it always matches the group size.

**Tech Stack:** Next.js App Router, React, TypeScript, zod, Vitest, Tailwind (admin), `booking.css` (checkout).

**Spec:** [2026-12-23-room-sharing-defaults-design.md](../specs/2026-12-23-room-sharing-defaults-design.md)

## Global Constraints

- Phase 1 only: no custom types, locking, part-filled rule or room stock.
- No migration, no change to `price_booking`, booking schema or receipts.
- A trek with no saved `selection` behaves exactly as today.
- Prices are integer paise after parsing; the effective rate is `discounted ?? selling`.
- Triple sleeps 3, Double 2, Single 1. Only types with a non-null `selling` can be selected.
- `.env.local` may point at the live database. Do not save a trek or create a booking while testing without the user's go-ahead.

## Review Focus

1. The starting room's price is later removed: checkout starts at 0 and stays usable (Task 1).
2. Stored `selection` is malformed: treated as no default, page does not crash (Task 1).
3. The guest picks rooms, then changes the traveller count: totals never keep a stale assignment (Task 1, `nextRoomChoice`).
4. All room prices are 0 and the group is odd: result is stable and assigns everyone (Task 1).
5. An admin sets a default on a new trek but no room prices: the trek saves without a default (Task 2).

## Files

| File | Responsibility |
|---|---|
| `src/lib/tripCost.ts` (modify) | Setting's type, validation, reading from stored JSON |
| `src/lib/roomSelection.ts` (create) | Default counts and what happens when the group changes |
| `src/lib/roomSelection.test.ts` (create), `src/lib/tripCost.test.ts` (modify) | Unit tests |
| `src/app/admin/treks/RoomSelectionFields.tsx` (create) | Auto/Manual controls |
| `src/app/admin/treks/TripCostEditor.tsx` (modify) | Shows them in `RoomRateFields`, used by new and edit forms |
| `src/app/admin/treks/actions.ts`, `new/actions.ts`, `new/NewTrekForm.tsx`, `[slug]/edit/page.tsx` (modify) | Save and load |
| `src/app/(site)/book/[slug]/BookingFlow.tsx`, `booking.css` (modify) | Pre-filled rooms |
| `docs/BUSINESS_LOGIC.md` (modify) | Records the rule |

---

### Task 1: Setting and default calculation

**Files:** Modify `src/lib/tripCost.ts`, `src/lib/tripCost.test.ts`. Create `src/lib/roomSelection.ts`, `src/lib/roomSelection.test.ts`.

**Interfaces:**
- Consumes: `ROOM_TYPES`, `RoomType`, `RoomCounts`, `TripCost`.
- Produces in `tripCost.ts`:
  - `type RoomSelection = { mode: "auto" | "manual"; rule: "lowest" | "best_fit"; room: RoomType | null }`
  - `const DEFAULT_ROOM_SELECTION: RoomSelection = { mode: "manual", rule: "lowest", room: null }`
  - `tripCostInput` accepts optional `selection`, defaulting to the constant.
  - `TripCost` and the result of `readTripCost` always include `selection: RoomSelection`; `StoredTripCost` has `selection?: unknown`.
- Produces in `roomSelection.ts`:
  - `const ROOM_SLEEPS: Record<RoomType, number> = { triple: 3, double: 2, single: 1 }`
  - `hasRoomDefault(cost: TripCost): boolean`
  - `defaultRoomCounts(cost: TripCost, pax: number): RoomCounts`
  - `nextRoomChoice(cost: TripCost, chosen: RoomCounts | null, nextPax: number): RoomCounts | null` (`null` means "use the default")

- [ ] **Step 1: Write failing tests in `tripCost.test.ts`**

```ts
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
```

- [ ] **Step 2: Write failing tests in `roomSelection.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { readTripCost, type RoomSelection } from "./tripCost";
import { defaultRoomCounts, hasRoomDefault, nextRoomChoice } from "./roomSelection";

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
    c.rates.double.discounted = 500;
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
```

- [ ] **Step 3: Run** `npx vitest run src/lib/tripCost.test.ts src/lib/roomSelection.test.ts`. Expected: FAIL, `selection` undefined and `./roomSelection` not found.

- [ ] **Step 4: Extend `tripCost.ts`** as in Interfaces. Chain the starting-room check after the existing add-on refine, with the message in the test. `readTripCost` uses the selection schema's `safeParse` and falls back to `DEFAULT_ROOM_SELECTION`.

- [ ] **Step 5: Implement `roomSelection.ts`.** For Auto, loop triple from `pax` down to 0, then double from the remainder down to 0, with single taking the rest. Skip any mix that uses an unpriced type. Compare `[charge, empty]` for `lowest` and `[empty, charge]` for `best_fit`, replacing the best only when strictly smaller. Empty beds per type are `(sleeps - n % sleeps) % sleeps`.

- [ ] **Step 6: Run the Step 3 command.** Expected: PASS. Run `npm run typecheck`. Expected: no new errors.

- [ ] **Step 7: Commit** the four files: `Add default room selection rules`.

---

### Task 2: Admin controls and saving

**Files:** Create `src/app/admin/treks/RoomSelectionFields.tsx`. Modify `TripCostEditor.tsx`, `actions.ts`, `new/actions.ts`, `new/NewTrekForm.tsx`, `[slug]/edit/page.tsx` under `src/app/admin/treks/`.

**Interfaces:**
- Consumes: `RoomSelection`, `DEFAULT_ROOM_SELECTION`, `ROOM_TYPES`, `TripCostForm` from Task 1.
- Produces: `RoomSelectionFields({ value, rates, onChange }: { value: RoomSelection; rates: TripCostForm["rates"]; onChange: (next: RoomSelection) => void })`, default export.

- [ ] **Step 1: Build `RoomSelectionFields`** with native radio inputs in fieldsets, styled as bordered cards with the existing `line` and `primary` tokens. Use `useId()` for radio group names. Exact copy:

| Group | Option | Helper text |
|---|---|---|
| Default selection | Auto | The system fills rooms for the group size. |
| | Manual | You choose the starting room. |
| Auto rule | Lowest price | Smallest extra charge. |
| | Best fit | Fewest empty beds. This can choose a dearer room. |
| Starting room | Triple, Double, Single sharing | (none) |
| | No default | Guests choose every room themselves. |

  Show only the active mode's second group. List only room types whose `selling` is not blank, plus the currently chosen type if its price was cleared, with the helper "Add a selling price to use this room." End with: "Guests can change the rooms at checkout."

- [ ] **Step 2: Render it in `RoomRateFields`** between the price table and Pricing notes, using `value.selection ?? DEFAULT_ROOM_SELECTION`.

- [ ] **Step 3: Load and save.**
  - `[slug]/edit/page.tsx`: add `selection: cost.selection` to `initial.tripCost`.
  - `NewTrekForm.tsx`: start with `selection: DEFAULT_ROOM_SELECTION`.
  - `saveTripCost`: write `{ ...current.trip_cost, rates, notes, selection }`.
  - `createTrek`: add `selection: t.tripCost.selection` inside the existing `trip_cost` object. Keep its condition, so a trek with no prices or notes stores nothing.

- [ ] **Step 4: Verify.** Run `npm run typecheck`, `npm run lint` and `npm run test`. Expected: no new failures. In the preview, open a trek's edit page as admin, switch modes and clear a price, without saving. Expected: the groups swap and a cleared starting room shows its helper.

- [ ] **Step 5: Commit** the six files: `Let admins set default room selection`.

---

### Task 3: Pre-filled rooms at checkout

**Files:** Modify `src/app/(site)/book/[slug]/BookingFlow.tsx`, `src/app/(site)/book/[slug]/booking.css`, `docs/BUSINESS_LOGIC.md`.

**Interfaces:** Consumes `ROOM_SLEEPS`, `defaultRoomCounts`, `hasRoomDefault` and `nextRoomChoice` from Task 1. `page.tsx` needs no change because it already passes `readTripCost`'s result.

- [ ] **Step 1: Replace the state.** `const [chosenRooms, setChosenRooms] = useState<RoomCounts | null>(null)`, and after `pax`: `const roomCounts = chosenRooms ?? defaultRoomCounts(tripCost, pax)`. Remove the local `emptyRoomCounts`.

- [ ] **Step 2: Update the handlers.** `changeRoomCount` calls `setChosenRooms`. In `setPaxCount`, replace the reset line with `setChosenRooms(nextRoomChoice(tripCost, chosenRooms, newPax))`, where `newPax` is the new adults plus children. Both keep calling `resetDraft()`.

- [ ] **Step 3: Update the picker.**
  - With a default and `chosenRooms === null`, show "Suggested for your group. You can change it." under the legend.
  - With a default and `chosenRooms !== null`, show a `bk-linkbtn` button, "Use suggested rooms", that sets `null` and calls `resetDraft()`.
  - Under each selected type, show the room count, `Math.ceil(n / sleeps)`, as "1 room" or "2 rooms". Read `sleeps` from `ROOM_SLEEPS`.
  - Change the Extras description to "Check the rooms for your group." when a default exists; otherwise keep today's text.

- [ ] **Step 4: Record the rule** in `docs/BUSINESS_LOGIC.md`: the four settings, the traveller-change rule, and that the server prices submitted counts.

- [ ] **Step 5: Verify.** Run `npm run typecheck`, `npm run lint`, `npm run test` and `npm run build`. Expected: no new failures.

- [ ] **Step 6: Check in the preview.** On a trek without a setting, confirm rooms start at 0 as today. With the user's go-ahead to save a default on the demo trek `eureks`, or with a local database, check at desktop and 375px wide:
  - 5 travellers on Lowest price are fully assigned, and the summary shows the room charge.
  - Changing a room shows "Use suggested rooms", and that button restores the default.
  - Going back and changing the group size recalculates the rooms.

  Stop before Continue on the Extras step, because that creates a booking.

- [ ] **Step 7: Commit** the three files: `Pre-fill room sharing at checkout`.

---

## Done when

All three tasks pass their checks, a trek without a setting behaves as before, and the user has seen both screens. Nothing is pushed or deployed without the user asking.
