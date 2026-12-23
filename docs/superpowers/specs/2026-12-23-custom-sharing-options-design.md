# Custom sharing options: design

Date: 2026-12-23. Approved in conversation. Extends
[room sharing defaults](2026-12-23-room-sharing-defaults-design.md).

## Why

Admins can only price Triple, Double and Single. They want to add as many
sharing options per trek as they need, such as a quad or a dorm.

## Behaviour

- Per trek, admins add, rename and remove sharing options: name, sleeps (1 to
  20), selling cost and discounted cost. Limit 20 per trek, names unique.
- New treks start with Triple, Double and Single, which can also be removed.
- An option without a selling cost is hidden from guests.
- Checkout lists options in the admin's order, with the admin's names.
- Auto and Manual work with every priced option. A full tie in Auto puts more
  travellers in larger rooms, then in options listed earlier.
- The Manual default room is included in the trek cost, so it has no cost boxes
  and is saved at 0. Other options keep their extra charge. Checkout shows
  "Included" for any option at 0.
- Removing the Manual default room returns the trek to "No default".
- Treks saved before this keep their three types until an admin saves them.
- New bookings store each option's name and price, so later edits do not change
  receipts. Receipts for older bookings are unchanged.

## Data

- `treks.trip_cost.rooms`: `[{ id, name, sleeps, selling, discounted }]`, paise.
  When present it replaces `rates` for reading and pricing. The original types
  keep the ids `triple`, `double` and `single`.
- `bookings.room_selection.quantities`: option id to travellers. Stored `lines`
  gain `label`.
- Migration 0046 teaches `price_booking` to read `rooms`. Treks without `rooms`
  and single-route legacy bookings are priced as before.

## Release order

Apply migration 0046 to the live database before deploying the code. It is safe
with the current live code. The reverse order would break bookings on treks
saved with the new form.

Once a trek is saved with the new form, do not roll the code back: the older
code edits and shows `rates`, while pricing uses `rooms`. Fix forward instead,
and avoid editing treks in admin while a deploy is in progress.

## Approaches

1. **List of options in the existing trek JSON (chosen).** One small migration,
   and older data keeps working.
2. **A new table of options.** Cleaner for reporting, but needs access rules, a
   data move and more queries for a list only read with its trek.
3. **More fixed types (quad, dorm).** No real flexibility.

## Not included

Badges, locking, part-filled rules, reordering and room stock.
