import type { Rack, TechRoom } from "./api";
import { roomsBySite } from "./roomList";

/** Liste mit `id` an Stelle `index`; über den Rand hinaus bleibt es am Rand. */
export function moved(ids: readonly number[], id: number, index: number): number[] {
  const rest = ids.filter((entry) => entry !== id);
  const place = Math.max(0, Math.min(index, rest.length));
  return [...rest.slice(0, place), id, ...rest.slice(place)];
}

export const sameOrder = (left: readonly number[], right: readonly number[]) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

const LAST = Number.MAX_SAFE_INTEGER;

/** Raum für Raum, darin von links nach rechts; Racks ohne Platz am Ende, dort zählt der Name. */
export const byPlace = (left: Rack, right: Rack) =>
  left.room.name.localeCompare(right.room.name, "de", { numeric: true }) ||
  left.room.id - right.room.id ||
  (left.position ?? LAST) - (right.position ?? LAST);

/** Stelle jedes Raums in der Reihenfolge der Übersicht: Standort, Serverräume, Abschnitt, Etage */
export const roomRanks = (rooms: TechRoom[]): ReadonlyMap<number, number> =>
  new Map(
    roomsBySite(rooms)
      .flatMap((site) => site.rooms)
      .map((room, index) => [room.id, index]),
  );

/** Wie `byPlace`, die Räume aber in der Reihenfolge der Übersicht */
export const byRank = (ranks: ReadonlyMap<number, number>) => (left: Rack, right: Rack) =>
  (ranks.get(left.room.id) ?? LAST) - (ranks.get(right.room.id) ?? LAST) || byPlace(left, right);
