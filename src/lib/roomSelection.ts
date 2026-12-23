import { ROOM_TYPES, type RoomCounts, type RoomType, type TripCost } from "./tripCost";

export const ROOM_SLEEPS: Record<RoomType, number> = { triple: 3, double: 2, single: 1 };

const rateOf = (cost: TripCost, key: RoomType) => cost.rates[key].discounted ?? cost.rates[key].selling;

export function hasRoomDefault(cost: TripCost): boolean {
  const { mode, room } = cost.selection;
  if (mode === "manual") return room !== null && rateOf(cost, room) !== null;
  return ROOM_TYPES.some(({ key }) => rateOf(cost, key) !== null);
}

/** Travellers per room type that checkout starts with. All zero when the trek has no usable default. */
export function defaultRoomCounts(cost: TripCost, pax: number): RoomCounts {
  const none: RoomCounts = { triple: 0, double: 0, single: 0 };
  if (!hasRoomDefault(cost)) return none;
  const { mode, rule, room } = cost.selection;
  if (mode === "manual") return room ? { ...none, [room]: pax } : none;

  let best: { counts: RoomCounts; score: [number, number] } | undefined;
  // Largest rooms first, so a full tie keeps travellers in triple, then double.
  for (let triple = pax; triple >= 0; triple--) {
    for (let double = pax - triple; double >= 0; double--) {
      const counts = { triple, double, single: pax - triple - double };
      if (ROOM_TYPES.some(({ key }) => counts[key] > 0 && rateOf(cost, key) === null)) continue;
      let charge = 0;
      let empty = 0;
      for (const { key } of ROOM_TYPES) {
        const sleeps = ROOM_SLEEPS[key];
        charge += counts[key] * (rateOf(cost, key) ?? 0);
        empty += (sleeps - (counts[key] % sleeps)) % sleeps;
      }
      const score: [number, number] = rule === "lowest" ? [charge, empty] : [empty, charge];
      if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
        best = { counts, score };
      }
    }
  }
  return best?.counts ?? none;
}

/** What checkout shows and submits: the guest's choice, minus any type no longer on sale, or the default. */
export function currentRoomCounts(cost: TripCost, chosen: RoomCounts | null, pax: number): RoomCounts {
  if (!chosen) return defaultRoomCounts(cost, pax);
  const onSale = (key: RoomType) => rateOf(cost, key) === null ? 0 : chosen[key];
  return { triple: onSale("triple"), double: onSale("double"), single: onSale("single") };
}

/** The guest's own room choice after the group size changes; null means use the trek's default. */
export function nextRoomChoice(cost: TripCost, chosen: RoomCounts | null, nextPax: number): RoomCounts | null {
  if (!chosen || hasRoomDefault(cost)) return null;
  return chosen.triple + chosen.double + chosen.single > nextPax ? null : chosen;
}
