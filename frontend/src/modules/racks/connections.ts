import type { OwnArea } from "../network/ownArea";
import type { Ref } from "../network/subnetsApi";
import type { Connection, ConnectionStop, Run, TechRoom } from "./api";
import { fibersOf, fibersText } from "./fiber";
import { portTitle, roomLabel, roomPlace } from "./parts";

export type GroupBy = "geraet" | "raum" | "keine";
export type SortBy = "von" | "nach" | "eingetragen";

/** Eine Verbindung von einem ihrer Enden aus gesehen */
export interface View {
  connection: Connection;
  from: ConnectionStop;
  to: ConnectionStop;
  stops: readonly ConnectionStop[];
}
export interface ViewGroup {
  key: string;
  /** Gibt der Gruppe Gerät oder Raum; ohne Gruppierung irgendeine */
  head: ConnectionStop;
  views: View[];
}
/** Was die Liste außer den Verbindungen selbst braucht */
export interface Places {
  rooms: readonly TechRoom[];
  areas: readonly Ref[];
  own_areas: readonly OwnArea[];
}

const text = (left: string, right: string) => left.localeCompare(right, "de", { numeric: true });

export const roomOf = (rooms: readonly TechRoom[], id: number | null) =>
  rooms.find((room) => room.id === id);

/** Umgedreht hängt jede Station an der, die bisher nach ihr kam */
const turned = (stops: readonly ConnectionStop[]): ConnectionStop[] =>
  stops.map((stop, index) => ({ ...stop, via: stops[index + 1]?.via ?? null })).reverse();

function viewsOf(connection: Connection): View[] {
  return [connection.stops, turned(connection.stops)].flatMap((stops) => {
    const from = stops[0];
    const to = stops.at(-1);
    return from && to ? [{ connection, from, to, stops }] : [];
  });
}

/** Was am Ziel steht: Access Point, Beschriftung der Dose, Gerät oder nichts davon */
export function targetOf({ connection, to }: View) {
  if (to.access_point) {
    return { kind: "ap" as const, title: `Access Point ${to.access_point}` };
  }
  if (connection.open_ends.includes(to.port_id)) {
    return { kind: "offen" as const, title: "Ziel offen" };
  }
  // Ohne Beschriftung nur, wenn im Kreis gesteckt ist: Dann steht das Patchfeld selbst da
  return to.patch && to.label
    ? { kind: "dose" as const, title: to.label }
    : { kind: "geraet" as const, title: to.device };
}

const COMPARE: Record<SortBy, (left: View, right: View) => number> = {
  von: (left, right) =>
    text(left.from.device, right.from.device) || text(left.from.port, right.from.port),
  nach: (left, right) =>
    text(targetOf(left).title, targetOf(right).title) || text(left.to.port, right.to.port),
  eingetragen: (left, right) =>
    text(left.connection.created_at ?? "", right.connection.created_at ?? ""),
};

/** Netzgeräte zuerst: Dort sucht man meist */
const RANK = ["switch", "router", "firewall", "server", "speicher"];
const rank = ({ device_kind: kind }: ConnectionStop) => RANK.indexOf(kind) + 1 || RANK.length + 1;

/**
 * Gruppiert steht eine Verbindung an jedem ihrer Enden, von dort aus gezeichnet: So zeigt jedes
 * Gerät und jeder Raum wirklich alles. Ein Patchfeld bekommt nur dann eine Gruppe, wenn es an
 * beiden Enden keins anderer Art gibt.
 */
export function groupViews(
  connections: readonly Connection[],
  { by, sort, rooms }: { by: GroupBy; sort: { key: SortBy; up: boolean }; rooms: Places["rooms"] },
): ViewGroup[] {
  const groups = new Map<string, ViewGroup>();
  for (const connection of connections) {
    const views = viewsOf(connection);
    const active = views.filter(({ from }) => !from.patch);
    const seen = new Set<string>();
    for (const view of by === "keine" || active.length === 0 ? views.slice(0, 1) : active) {
      const { device_id: device, room_id: room } = view.from;
      const key = by === "keine" ? "" : String(by === "raum" ? (room ?? 0) : device);
      // Beide Enden im selben Raum: einmal genügt
      if (!seen.has(key) || by === "geraet") {
        seen.add(key);
        const group = groups.get(key) ?? { key, head: view.from, views: [] };
        group.views.push(view);
        groups.set(key, group);
      }
    }
  }
  const order = new Map(rooms.map((room, index) => [room.id, index]));
  const place = ({ room_id: id }: ConnectionStop) => order.get(id ?? 0) ?? rooms.length;
  const compare = (left: View, right: View) =>
    COMPARE[sort.key](left, right) * (sort.up ? 1 : -1) ||
    COMPARE.von(left, right) ||
    left.connection.id - right.connection.id;
  return [...groups.values()]
    .map((group) => ({ ...group, views: group.views.sort(compare) }))
    .sort(
      ({ head: left }, { head: right }) =>
        place(left) - place(right) ||
        rank(left) - rank(right) ||
        text(left.device, right.device) ||
        left.device_id - right.device_id,
    );
}

/** Womit die Suche eine Verbindung findet: alles, was auf dem Weg liegt */
export function connectionTexts(connection: Connection, rooms: readonly TechRoom[]) {
  return [
    connection.kind_text,
    fibersText(fibersOf(connection)),
    ...connection.stops.flatMap((stop) => {
      const room = roomOf(rooms, stop.room_id);
      return [
        portTitle(stop.device, stop.port),
        stop.label,
        stop.place,
        stop.plug,
        stop.access_point,
        stop.via?.name,
        ...(room ? [roomLabel(room), roomPlace(room)] : []),
      ];
    }),
  ];
}

/** Je Nummer einer festen Leitung die Verbindung, die hindurchgeht */
export function usedLines(
  run: Pick<Run, "id">,
  connections: readonly Connection[],
): Map<number, Connection> {
  return new Map(
    connections.flatMap((connection) =>
      connection.stops.flatMap(({ via }) =>
        via?.type === "strecke" && via.id === run.id ? [[via.no ?? 0, connection] as const] : [],
      ),
    ),
  );
}
