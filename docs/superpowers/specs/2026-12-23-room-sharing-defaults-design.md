# Room sharing defaults: design

Date: 2026-12-23. Status: direction and build order approved in conversation.

## Why

At checkout every guest starts with 0 travellers in each room type and cannot
continue until all are assigned by hand. Admins cannot suggest a room. We want
rooms already filled in, with the admin deciding how, and the guest still free
to change them.

## Build order

1. **Phase 1 (this design in detail):** Auto and Manual defaults on the existing
   Triple, Double and Single types.
2. **Phase 2:** custom room types (name, sleeps, badge, on/off), locking the
   guest's selection, and the part-filled rooms setting.
3. **Phase 3:** rooms available per departure date.

Phases 2 and 3 change the SQL price calculation and booking records, so each
gets its own design and plan.

## Phase 1 behaviour

Each trek stores one default selection:

| Setting | Result at checkout |
|---|---|
| Auto, Lowest price | Smallest total room charge; ties go to fewest empty beds |
| Auto, Best fit | Fewest empty beds; ties go to smallest total charge |
| Manual, a room type | Every traveller starts in the room the admin chose |
| Manual, No default | Starts at 0, exactly as today |

- Triple sleeps 3, Double 2, Single 1. The charge is per traveller: the
  discounted price if set, otherwise the selling price. Any remaining tie puts
  more travellers in Triple, then Double.
- Only room types with a selling price can be selected.
- Treks with no saved setting use Manual, No default, so existing treks do not change.
- When an admin first switches a trek to Auto, the rule starts on Lowest price.
- Guests can always change the rooms. After a change they can return to the
  default with "Use suggested rooms".
- If the number of travellers changes on a trek with a default, the default is
  recalculated. Without a default, today's behaviour stays: rooms are kept
  unless fewer travellers remain than are assigned.
- The room charge always shows in the price summary before payment.
- Manual with a room that has no selling price is refused on save.

## Constraints

- No migration. The setting lives in the existing `treks.trip_cost` JSON.
- The server still prices the booking from the submitted counts. The default is
  a starting point in the browser and is never trusted for price.

## Non-goals

Custom types, locking, part-filled rules, room stock, and changes to receipts.

## Approaches

1. **Defaults on the existing types first (chosen).** Gives most of the checkout
   benefit without touching pricing SQL. Custom types come later.
2. **Everything at once.** One release, but it mixes a screen change with a
   pricing and booking-record change, so a mistake is harder to isolate.
3. **One fixed default room only.** Smallest, but cannot adapt to group size.

## Calls made while writing this up

- Locking and part-filled rooms move to phase 2: both need server enforcement,
  otherwise a guest could bypass them.
- Best fit can choose a dearer room (one traveller gets a Single). The admin
  screen says so next to the option.
