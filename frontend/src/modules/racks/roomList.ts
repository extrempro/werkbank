import type { Rack, RacksData, Run, TechRoom } from "./api";
import { kindText } from "./parts";

/** Feste Leitungen, die zwei Räume direkt verbinden */
export interface RoomLink {
  runs: number;
  /** z. B. „LWL“ */
  kinds: string[];
}

/**
 * Räume, zu denen von `own` aus eine feste Leitung führt.
 * Kabel in einen anderen Raum gibt es nur zu Geräten ohne Rack, darum zählen nur feste Leitungen.
 */
export function linkedRooms(runs: readonly Run[], own: number): Map<number, RoomLink> {
  const links = new Map<number, RoomLink>();
  for (const run of runs) {
    const [a, b] = [run.a.room?.id, run.b.room?.id];
    if (a === undefined || b === undefined || a === b) {
      continue;
    }
    const ends = a === own ? [b] : b === own ? [a] : [];
    for (const id of ends) {
      const known = links.get(id);
      links.set(id, {
        runs: (known?.runs ?? 0) + 1,
        kinds: [...new Set([...(known?.kinds ?? []), run.kind_text])],
      });
    }
  }
  return links;
}

export const runCount = (count: number) =>
  count === 1 ? "1 feste Leitung" : `${count} feste Leitungen`;

/** Zahl der Racks je Raum */
export function rackCounts(racks: readonly Rack[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const { room } of racks) {
    counts.set(room.id, (counts.get(room.id) ?? 0) + 1);
  }
  return counts;
}

export interface SiteRooms {
  id: number;
  name: string;
  rooms: TechRoom[];
}

/**
 * Räume je Standort, Serverräume zuerst. Sonst gilt die Reihenfolge des Servers: Abschnitt, Etage
 * (von unten nach oben, das gibt der Name nicht her) und Name.
 */
export function roomsBySite(rooms: RacksData["rooms"]): SiteRooms[] {
  const sites = new Map<number, SiteRooms>();
  for (const room of rooms) {
    const site = sites.get(room.site_id) ?? { id: room.site_id, name: room.site, rooms: [] };
    site.rooms.push(room);
    sites.set(room.site_id, site);
  }
  const rank = (room: TechRoom) => (room.kind === "serverraum" ? 0 : 1);
  return [...sites.values()].map((site) => ({
    ...site,
    rooms: site.rooms.sort((left, right) => rank(left) - rank(right)),
  }));
}

/**
 * Passt der Raum zur Suche? Jedes Wort muss vorkommen; ein einzelner Buchstabe gehört zum Wort
 * davor, damit „haus b 1.09“ nicht jeden Raum mit einem „b“ findet. `wholeKind`: Die Art zählt nur
 * als ganzes Wort, damit „server“ Geräte findet und nicht jeden Serverraum.
 */
export function matchesRoom(room: TechRoom, search: string, wholeKind = false): boolean {
  const lower = (value: string) => value.toLocaleLowerCase("de");
  const text = lower(
    [
      wholeKind ? "" : kindText(room),
      room.name,
      room.description,
      room.site,
      room.section,
      room.floor,
    ].join(" "),
  );
  const parts: string[] = [];
  for (const word of lower(search).split(/\s+/).filter(Boolean)) {
    const before = parts.at(-1);
    if (before !== undefined && /^\p{L}$/u.test(word)) {
      parts[parts.length - 1] = `${before} ${word}`;
    } else {
      parts.push(word);
    }
  }
  const kind = lower(kindText(room));
  return parts.every((part) => text.includes(part) || (wholeKind && part === kind));
}
