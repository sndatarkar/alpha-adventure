import { roomRate, type RoomCounts, type RoomOption, type TripCost } from "./tripCost";

const priced = (room: RoomOption) => roomRate(room) !== null;
const startingRoom = (cost: TripCost) => cost.rooms.find((room) => room.id === cost.selection.room && priced(room));

export function hasRoomDefault(cost: TripCost): boolean {
  return cost.selection.mode === "manual" ? startingRoom(cost) !== undefined : cost.rooms.some(priced);
}

type Mix = { score: [number, number]; counts: RoomCounts };

/** Travellers per room option that checkout starts with. All zero when the trek has no usable default. */
export function defaultRoomCounts(cost: TripCost, pax: number): RoomCounts {
  const none: RoomCounts = Object.fromEntries(cost.rooms.map(({ id }) => [id, 0]));
  if (!hasRoomDefault(cost)) return none;
  const { mode, rule } = cost.selection;
  if (mode === "manual") return { ...none, [startingRoom(cost)!.id]: pax };

  // best[n] is the best way to place n travellers in the options seen so far. Options are added
  // smallest first and trying most travellers first, so a full tie favours larger, then earlier, options.
  const options = cost.rooms.filter(priced).sort((a, b) => b.sleeps - a.sleeps).reverse();
  let best: (Mix | undefined)[] = [{ score: [0, 0], counts: {} }];
  for (const option of options) {
    const rate = roomRate(option) ?? 0;
    best = Array.from({ length: pax + 1 }, (_, travellers) => {
      let top: Mix | undefined;
      for (let here = travellers; here >= 0; here--) {
        const rest = best[travellers - here];
        if (!rest) continue;
        const charge = here * rate;
        const empty = (option.sleeps - (here % option.sleeps)) % option.sleeps;
        const add = rule === "lowest" ? [charge, empty] : [empty, charge];
        const score: [number, number] = [rest.score[0] + add[0], rest.score[1] + add[1]];
        if (!top || score[0] < top.score[0] || (score[0] === top.score[0] && score[1] < top.score[1])) {
          top = { score, counts: { ...rest.counts, [option.id]: here } };
        }
      }
      return top;
    });
  }
  return { ...none, ...best[pax]?.counts };
}

/** What checkout shows and submits: the guest's choice, minus any option no longer on sale, or the default. */
export function currentRoomCounts(cost: TripCost, chosen: RoomCounts | null, pax: number): RoomCounts {
  if (!chosen) return defaultRoomCounts(cost, pax);
  return Object.fromEntries(cost.rooms.map((room) => [room.id, priced(room) ? chosen[room.id] ?? 0 : 0]));
}

/** The guest's own room choice after the group size changes; null means use the trek's default. */
export function nextRoomChoice(cost: TripCost, chosen: RoomCounts | null, nextPax: number): RoomCounts | null {
  if (!chosen || hasRoomDefault(cost)) return null;
  return Object.values(chosen).reduce((sum, count) => sum + count, 0) > nextPax ? null : chosen;
}
