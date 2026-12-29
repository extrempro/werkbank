/**
 * Lage der Geräte für die 3D-Ansicht: Etagen übereinander, darauf die Räume mit ihren Switches.
 * Gerechnet ohne three.js. Die Lage auf der Etage ist schematisch, der Grundriss zählt nicht.
 */
import type { TechRoom } from "./api";
import type { P3 } from "./scene/space";
import type { HaPair, Net, NetLink, NetTunnel, NetUnit } from "./topology";
import { drawingOf, isGate, laneOf } from "./topologyLayout";

/** Gerät in 3D; `at` ist seine Mitte */
export interface Unit3 {
  unit: NetUnit;
  at: P3;
  w: number;
  h: number;
  room: Room3;
}
export interface Room3 {
  key: string;
  name: string;
  zone: Zone3;
  /** null: ohne Raum, gehört zu keiner Etage */
  level: number | null;
  units: Unit3[];
  /** Mitte, am Boden */
  at: P3;
  w: number;
  h: number;
}
/** Gebäudeabschnitt mit seinen Etagen; ohne Abschnitte der ganze Standort */
export interface Zone3 {
  key: string;
  title: string;
  /** für das Schild: nur der Abschnitt, wenn der Standort mehrere hat */
  short: string;
  /** Mitte */
  x: number;
  z: number;
  w: number;
  d: number;
  lowest: number;
  highest: number;
  /** Geräte ohne Raum */
  loose: boolean;
}
/** Leitung oder Bündel von Leitungen, die denselben Weg nehmen */
export interface Way3 {
  key: string;
  route: P3[];
  links: NetLink[];
  /** Farbe wie im Netzplan; null: grau */
  lane: number | null;
  /** Räume an beiden Enden */
  rooms: Room3[];
  /** Weg dieser Firewall ins Internet */
  gate?: NetUnit;
  /** Ein Strich dieses VPN-Tunnels */
  tunnel?: NetTunnel;
  /** Linie zwischen zwei Mitgliedern eines HA-Verbunds */
  ha?: HaPair;
}
export interface NetSpace {
  zones: Zone3[];
  rooms: Room3[];
  units: ReadonlyMap<number, Unit3>;
  ways: Way3[];
  internet: P3 | null;
  /** Höhe einer Etage */
  storey: number;
  /** Etagen von oben nach unten, mit ihrem häufigsten Namen */
  levels: { level: number; name: string }[];
  /** Geräte, von denen die farbigen Leitungen ausgehen */
  leaders: NetUnit[];
}

export const DEPTH = 1.5;
export const ROOM_DEPTH = 4.4;
const SWITCH = { w: 3.1, h: 0.3 };
const BIG = { w: 3.6, h: 0.62 };
const GAP = 0.06;
const BIG_GAP = 0.23;
/** Geräte übereinander; mehr stehen in einer zweiten Spalte */
const STACK = 10;
const COLUMN = 5;
/** Mindestens so viele Räume nebeneinander; sehr viele bilden ein Quadrat */
const IN_ROW = 3;
const ROOM_GAP = 1;
const ROW = 6.4;
/** Platz links auf jeder Etage, dort steigen die Leitungen auf */
const SHAFT = 2;
const SITE_GAP = 10;
const BEHIND = 9;
/** So weit liegen Leitungen verschiedener Farben auseinander */
const LANE = 0.3;

const isBig = (unit: NetUnit) => unit.kind !== "switch" || unit.core;
const sizeOf = (unit: NetUnit) => (isBig(unit) ? BIG : SWITCH);
const stepOf = (unit: NetUnit) => sizeOf(unit).h + (isBig(unit) ? BIG_GAP : GAP);

/** Gruppen in der Reihenfolge ihres ersten Eintrags */
function groups<T>(list: readonly T[], keyOf: (entry: T) => string): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const entry of list) {
    const key = keyOf(entry);
    const group = found.get(key);
    if (group) {
      group.push(entry);
    } else {
      found.set(key, [entry]);
    }
  }
  return found;
}

/** Firewalls und Core-Switches oben, dann in der Reihenfolge der Liste, je Spalte ein Stapel */
function columnsOf(units: readonly NetUnit[]): NetUnit[][] {
  const rank = (unit: NetUnit) => (unit.kind !== "switch" ? 0 : unit.core ? 1 : 2);
  const sorted = [...units].sort((one, two) => rank(one) - rank(two));
  return Array.from({ length: Math.ceil(sorted.length / STACK) }, (_, index) =>
    sorted.slice(index * STACK, (index + 1) * STACK),
  );
}
const heightOf = (column: readonly NetUnit[]) =>
  column.reduce((sum, unit) => sum + stepOf(unit), 0);

interface Draft {
  key: string;
  room: TechRoom | null;
  level: number;
  columns: NetUnit[][];
  w: number;
}

const NO_ROOM = "ohne";

/** Räume eines Abschnitts auf seine Etagen stellen; `left` und `front` sind seine Kanten */
function placeZone(
  names: Pick<Zone3, "key" | "title" | "short">,
  drafts: readonly Draft[],
  left: number,
  front: number,
  storey: number,
): { zone: Zone3; rooms: Room3[] } {
  const byLevel = [...groups(drafts, ({ level }) => String(level)).values()];
  const inRow = Math.max(IN_ROW, ...byLevel.map(({ length }) => Math.ceil(Math.sqrt(length))));
  const rowsOf = (list: readonly Draft[]) =>
    Array.from({ length: Math.ceil(list.length / inRow) }, (_, index) =>
      list.slice(index * inRow, (index + 1) * inRow),
    );
  const widthOf = (row: readonly Draft[]) => row.reduce((sum, { w }) => sum + w + ROOM_GAP, 0);
  const w = SHAFT + Math.max(...byLevel.flatMap(rowsOf).map(widthOf));
  const rows = Math.max(...byLevel.map((list) => rowsOf(list).length));
  const d = rows * ROW + 2.6;
  const levels = drafts.map(({ level }) => level);
  const zone: Zone3 = {
    ...names,
    x: left + w / 2,
    z: front - d / 2,
    w,
    d,
    lowest: Math.min(...levels),
    highest: Math.max(...levels),
    loose: drafts.every(({ room }) => !room),
  };
  const first = front - 0.5 - ROOM_DEPTH / 2;
  const rooms = byLevel.flatMap((list) =>
    rowsOf(list).flatMap((row, index) => {
      let x = left + SHAFT;
      return row.map((draft) => {
        const at: P3 = [x + draft.w / 2, draft.level * storey, first - index * ROW];
        x += draft.w + ROOM_GAP;
        const room: Room3 = {
          key: draft.key,
          name: draft.room?.name ?? "Ohne Raum",
          zone,
          level: draft.room ? draft.level : null,
          units: [],
          at,
          w: draft.w,
          h: storey - 1.5,
        };
        room.units = draft.columns.flatMap((column, place) => {
          const middle = at[0] + (place - (draft.columns.length - 1) / 2) * COLUMN;
          let y = at[1] + 0.3 + heightOf(column);
          return column.map((unit): Unit3 => {
            const { w: width, h } = sizeOf(unit);
            y -= stepOf(unit);
            return { unit, at: [middle, y + h / 2, at[2] + 0.4], w: width, h, room };
          });
        });
        return room;
      });
    }),
  );
  return { zone, rooms };
}

const near = (one: P3, two: P3) =>
  Math.hypot(one[0] - two[0], one[1] - two[1], one[2] - two[2]) < 0.01;

/** Im selben Raum: rechts neben den Geräten, zwischen zwei Spalten hinten herum */
function insideWay(a: Unit3, b: Unit3, link: NetLink, lane: number | null): Way3 {
  const out = 0.35 + (link.id % 4) * 0.1;
  const start = ({ at, w }: Unit3): P3 => [at[0] + w / 2, at[1], at[2]];
  const [from, to] = [start(a), start(b)];
  const between = (): P3[] => {
    if (a.at[0] === b.at[0]) {
      const x = Math.max(from[0], to[0]) + out;
      return [
        [x, from[1], from[2]],
        [x, to[1], to[2]],
      ];
    }
    const back = a.at[2] - DEPTH / 2 - 0.3;
    return [
      [from[0] + out, from[1], from[2]],
      [from[0] + out, from[1], back],
      [to[0] + out, from[1], back],
      [to[0] + out, to[1], back],
      [to[0] + out, to[1], to[2]],
    ];
  };
  return {
    key: `leitung-${link.id}`,
    route: [from, ...between(), to],
    links: [link],
    lane,
    rooms: [a.room],
  };
}

/** Leitungen im selben Raum laufen rechts neben den Geräten, sonst durch den Schacht */
function waysOf(
  net: Net,
  units: ReadonlyMap<number, Unit3>,
  zones: readonly Zone3[],
  storey: number,
) {
  const drawing = drawingOf(net.data);
  const ground = Math.min(...zones.map(({ lowest }) => lowest)) * storey - 0.6;
  const ways: Way3[] = [];
  const bundles = new Map<string, Way3>();
  /** Linke Seite des Geräts, der Weg daneben hinab und hinaus zum Schacht seines Abschnitts */
  const leave = ({ at, w, room }: Unit3, aside: number): { side: P3; foot: P3; shaft: P3 } => {
    const { zone } = room;
    const x = at[0] - w / 2 - 0.4 - aside * 0.5;
    const y = room.at[1] + 0.12 + aside * 0.4;
    return {
      side: [at[0] - w / 2, at[1], at[2]],
      foot: [x, y, at[2]],
      shaft: [zone.x - zone.w / 2 + 0.5 + aside, y, zone.z - zone.d / 2 + 0.4 + aside],
    };
  };
  for (const link of net.data.links) {
    const [a, b] = [units.get(link.a), units.get(link.b)];
    if (!a || !b) {
      continue;
    }
    const lane = laneOf(drawing, link);
    if (a.room === b.room) {
      ways.push(insideWay(a, b, link, lane));
      continue;
    }
    const aside = (lane ?? 3) * LANE;
    const [start, end] = [leave(a, aside), leave(b, aside)];
    const rooms = [a.room, b.room];
    const key = `buendel-${a.unit.id}-${b.room.key}-${end.foot[0]}-${lane}`;
    const bundle = bundles.get(key);
    if (bundle) {
      bundle.links.push(link);
    } else {
      const low = ground - aside * 0.4;
      const between: P3[] =
        a.room.zone === b.room.zone
          ? []
          : [
              [start.shaft[0], low, start.shaft[2]],
              [end.shaft[0], low, start.shaft[2]],
              [end.shaft[0], low, end.shaft[2]],
            ];
      const route: P3[] = [
        start.side,
        [start.foot[0], start.side[1], start.side[2]],
        start.foot,
        [start.foot[0], start.foot[1], start.shaft[2]],
        start.shaft,
        ...between,
        end.shaft,
        [end.foot[0], end.foot[1], end.shaft[2]],
        end.foot,
      ];
      const made: Way3 = {
        key,
        route: route.filter((point, index) => index === 0 || !near(point, route[index - 1]!)),
        links: [link],
        lane,
        rooms,
      };
      bundles.set(key, made);
      ways.push(made);
    }
    ways.push({
      key: `leitung-${link.id}`,
      route: [end.foot, [end.foot[0], end.side[1], end.side[2]], end.side],
      links: [link],
      lane,
      rooms,
    });
  }
  return { ways, leaders: drawing.leaders };
}

/** Internet rechts neben dem ersten Standort, davor laufen die Leitungen der Firewalls dorthin */
function gatesOf(net: Net, units: ReadonlyMap<number, Unit3>, right: number) {
  const gates = net.data.units.filter(isGate).flatMap((unit) => units.get(unit.id) ?? []);
  if (gates.length === 0) {
    return { internet: null, ways: [] };
  }
  const front = 2;
  const internet: P3 = [right + SITE_GAP / 2, (gates[0]?.at[1] ?? 0) + 3, front];
  const ways = gates.map(({ unit, at, room }): Way3 => ({
    key: `internet-${unit.id}`,
    route: [
      [at[0], at[1], at[2] + DEPTH / 2],
      [at[0], at[1], front],
      [internet[0], at[1], front],
      internet,
    ],
    links: [],
    lane: null,
    rooms: [room],
    gate: unit,
  }));
  return { internet, ways };
}

/** Striche je Tunnel */
const DASHES = 22;

/** HA-Verbund in zwei Räumen: ein Bogen vor den Geräten, damit er nicht wie ein Kabel aussieht */
function pairsOf(net: Net, units: ReadonlyMap<number, Unit3>): Way3[] {
  return net.pairs.flatMap((pair) => {
    const [a, b] = [units.get(pair.a), units.get(pair.b)];
    if (!a || !b) {
      return [];
    }
    const out = Math.max(a.at[2], b.at[2]) + DEPTH / 2 + 1.4;
    const front = ({ at }: Unit3): P3 => [at[0], at[1], at[2] + DEPTH / 2];
    return [
      {
        key: `ha-${pair.a}-${pair.b}`,
        route: [front(a), [a.at[0], a.at[1], out], [b.at[0], b.at[1], out], front(b)],
        links: [],
        lane: null,
        rooms: [a.room, b.room],
        ha: pair,
      },
    ];
  });
}

/** VPN-Tunnel als gestrichelter Bogen über den Dächern */
function tunnelsOf(net: Net, units: ReadonlyMap<number, Unit3>, roof: number): Way3[] {
  return net.data.tunnels.flatMap((tunnel, index) => {
    const [a, b] = [units.get(tunnel.a), units.get(tunnel.b)];
    if (!a || !b) {
      return [];
    }
    // Scheitel über dem höchsten Dach, jeder Tunnel etwas höher
    const top = 2 * (roof + 3 + (index % 5) * 1.2) - (a.at[1] + b.at[1]) / 2;
    const at = (share: number): P3 => {
      const bend = (from: number, over: number, to: number) =>
        (1 - share) ** 2 * from + 2 * share * (1 - share) * over + share ** 2 * to;
      return [
        bend(a.at[0], (a.at[0] + b.at[0]) / 2, b.at[0]),
        bend(a.at[1], top, b.at[1]),
        bend(a.at[2], (a.at[2] + b.at[2]) / 2, b.at[2]),
      ];
    };
    return Array.from({ length: DASHES }, (_, dash): Way3 => ({
      key: `vpn-${tunnel.a}-${tunnel.b}-${dash}`,
      route: [0, 0.3, 0.6].map((step) => at((dash + step + 0.2) / DASHES)),
      links: [],
      lane: null,
      rooms: [a.room, b.room],
      tunnel,
    }));
  });
}

/** Etagen mit dem Namen, der dort am häufigsten steht */
function levelsOf(units: readonly NetUnit[]): NetSpace["levels"] {
  const byLevel = groups(
    units.filter(({ room }) => room),
    ({ level }) => String(level ?? 0),
  );
  return [...byLevel.values()]
    .map((list) => {
      const names = [...groups(list, ({ room }) => room?.floor ?? "").entries()];
      const [name] = names.sort((one, two) => two[1].length - one[1].length)[0]!;
      return { level: list[0]!.level ?? 0, name };
    })
    .sort((one, two) => two.level - one.level);
}

/** Bleibt zusammen: Jeder Schritt braucht den Platz, den der vorige belegt hat */
export function netSpaceOf(net: Net): NetSpace {
  const { units: all } = net.data;
  const drafts = [...groups(all, ({ room }) => (room ? String(room.id) : NO_ROOM))].map(
    ([key, units]): Draft => {
      const columns = columnsOf(units);
      return {
        key,
        room: units[0]!.room,
        level: units[0]!.level ?? 0,
        columns,
        w: columns.length * COLUMN + 0.8,
      };
    },
  );
  const storey = Math.max(
    5,
    ...drafts.flatMap(({ columns }) => columns.map((column) => heightOf(column) + 2.2)),
  );
  // Der größte Standort zuerst, die übrigen zu zweit hintereinander daneben
  const sites = [...groups(drafts, ({ room }) => (room ? String(room.site_id) : NO_ROOM)).values()];
  const size = (list: readonly Draft[]) =>
    list[0]?.room ? list.reduce((sum, { columns }) => sum + columns.flat().length, 0) : 0;
  sites.sort((one, two) => size(two) - size(one));

  const zones: Zone3[] = [];
  const rooms: Room3[] = [];
  const build = (site: readonly Draft[], from: number, front: number) => {
    let left = from;
    let depth = 0;
    const sections = [...groups(site, ({ room }) => room?.section ?? "").entries()];
    const several = sections.length > 1;
    for (const [section, list] of sections) {
      const room = list[0]?.room;
      const name = room?.site ?? "Ohne Raum";
      const made = placeZone(
        {
          key: `${room?.site_id ?? NO_ROOM}-${section}`,
          title: several && section ? `${name}, ${section}` : name,
          short: several && section ? section : name,
        },
        list,
        left,
        front,
        storey,
      );
      zones.push(made.zone);
      rooms.push(...made.rooms);
      left += made.zone.w + 0.4;
      depth = Math.max(depth, made.zone.d);
    }
    return { right: left, depth };
  };
  const [first, ...others] = sites;
  const right = first ? build(first, 0, 0).right : 0;
  let left = right + SITE_GAP;
  for (let index = 0; index < others.length; index += 2) {
    const [near, far] = others.slice(index, index + 2);
    const one = build(near!, left, 0);
    const two = far && build(far, left, -one.depth - BEHIND);
    left = Math.max(one.right, two?.right ?? 0) + SITE_GAP / 2;
  }
  const units = new Map(
    rooms.flatMap((room) => room.units.map((entry) => [entry.unit.id, entry] as const)),
  );
  if (units.size === 0) {
    return {
      zones,
      rooms,
      units,
      ways: [],
      internet: null,
      storey,
      levels: [],
      leaders: [],
    };
  }
  const { ways, leaders } = waysOf(net, units, zones, storey);
  const gates = gatesOf(net, units, right);
  const roof = Math.max(...zones.map(({ highest }) => highest + 1)) * storey;
  return {
    zones,
    rooms,
    units,
    ways: [...ways, ...gates.ways, ...tunnelsOf(net, units, roof), ...pairsOf(net, units)],
    internet: gates.internet,
    storey,
    levels: levelsOf(all),
    leaders,
  };
}
