import { isTech } from "../inventory/roomKinds";
import type { Area } from "./cableCamera";
import {
  exitsOf,
  anchorOf,
  type HaPair,
  type NetLink,
  type NetTunnel,
  type NetUnit,
  type Topology,
} from "./topology";

/*
 * Anordnung des Netzplans, reine Rechnung ohne DOM. Je Standort ein Block: in der Mitte Core-Switches
 * und Firewalls in ihren Räumen, darüber und darunter die übrigen Switches nach Abschnitt und Raum.
 * Ohne Core-Switch steht alles in Spalten, die Firewalls zuerst. Die Leitungen laufen rechtwinklig:
 * aus dem Core auf eine Sammelspur, von dort neben der Spalte zum Gerät; zu anderen Standorten neben
 * und zwischen den übrigen hindurch.
 */

export type Point = readonly [number, number];
/** Von Hand verschoben: Abstand zum automatischen Platz, je Gerät */
export type Moves = Readonly<Record<string, Point>>;

export interface Box {
  unit: NetUnit;
  /** Mitte */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Spalte, neben der seine Leitungen laufen; leer: in der Mitte */
  col: string;
  /** null: in einer Spalte; sonst Platz in der Mitte des Blocks */
  head: { lane: number; upper: boolean } | null;
  block: number;
}
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  /** Titel am unteren Rand */
  below: boolean;
  /** Raum im Feld seines Abschnitts */
  inner?: boolean;
  /** Gebäude um alle seine Abschnitte */
  building?: boolean;
  /** Raum ohne Rack, gestrichelt */
  loose?: boolean;
}
/** Ränder eines Standorts, an denen fremde Leitungen vorbeilaufen */
export interface Alley {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Höhe der Gasse zwischen den beiden Reihen in der Mitte */
  spine: number;
  /** Erste Spur rechts neben den Räumen der Mitte */
  beside: number;
  /** ohne Core-Switch: Firewalls stehen in den Spalten */
  flat: boolean;
  /** ohne Core-Switch, aber mit zwei Hälften: Die Sammelspuren laufen dazwischen */
  split: boolean;
  rails: Rails;
}
/** Spuren eines Standorts: Jede Leitung hat ihre eigene, was am selben Gerät hängt, teilt sie sich */
export interface Rails {
  /** Spalte → Spuren links und rechts daneben */
  left: ReadonlyMap<string, readonly string[]>;
  right: ReadonlyMap<string, readonly string[]>;
  /** Breite des breitesten Geräts der Spalte */
  wide: ReadonlyMap<string, number>;
  /** Sammelspuren über und unter der Mitte */
  up: readonly string[];
  down: readonly string[];
  /** Gasse zwischen den Reihen der Mitte */
  gap: readonly string[];
  /** neben den Räumen der Mitte, von der oberen zur unteren Hälfte */
  cross: readonly string[];
  /** Halbe Höhe der Gasse */
  half: number;
  /** Höhe der oberen und der unteren Reihe in der Mitte */
  rise: readonly [number, number];
  /** Gerät → was an seiner Seite bzw. Kante hinausgeht */
  ports: ReadonlyMap<string, readonly string[]>;
}
export interface Label {
  x: number;
  y: number;
  text: string;
  /** Raum, dessen Ausfall ein Klick zeigt */
  room?: number;
  /** kleiner darunter: Abschnitt oder Standort */
  small?: boolean;
  /** Raum ohne Rack: so breit und hoch ist sein gestrichelter Rahmen */
  loose?: { w: number; h: number };
}
export interface NetDrawing {
  width: number;
  height: number;
  /** Wo der Nullpunkt der Rechnung liegt; daran bleibt die Ansicht beim Verschieben stehen */
  origin: Point;
  /** Mitte des ersten Ausschnitts, wenn nicht alles lesbar hineinpasst */
  start: Point;
  boxes: ReadonlyMap<number, Box>;
  frames: Frame[];
  labels: Label[];
  /** Schild „Internet“; null: keine Firewall oben im Plan */
  internet: Point | null;
  /** in der Reihenfolge von `Box.block` */
  sites: Alley[];
  /** Spuren neben den Standorten */
  outer: readonly string[];
  /** Core-Switches des größten Blocks, der welche hat, in der Reihenfolge ihrer Farben */
  leaders: NetUnit[];
}

export const NODE = { w: 264, h: 40 };
const CORE = { w: 264, h: 52 };
const WALL = { w: 264, h: 52 };
/** Abstand der Geräte in der Mitte */
const HEAD = 352;
/** Abstand der Zeilen */
const ROW = 52;
/** Schrift über jedem Raum, in Zeilen */
const HEADING = 0.72;
const BLOCK_GAP = 96;
const CLOUD = { w: 132, h: 64 };
const MARGIN = 24;
/** Kleinste halbe Höhe der Gasse zwischen den beiden Reihen in der Mitte */
const HALF = 22;
/** Abstand zweier Spuren: neben einer Spalte, sonst */
const TRACK = 18;
const LANE = 18;
/** Raum in der Mitte: Rand neben den Geräten und Platz für seinen Namen */
const HOME = { side: 46, name: 46, edge: 16 };
/** Abstände der Leitungen zu Geräten, Räumen, Abschnitten und Standorten */
const AIR = {
  /** Spur links neben einem Gerät bis zu ihm, bis zum Gerät der Spalte davor und rechts daneben */
  near: 26,
  away: 28,
  beside: 20,
  /** Aus der Mitte: neben Core-Switch und Firewall hinaus */
  exit: 26,
  /** Gasse zwischen den Reihen der Mitte: bis zum Gerät, Rand des Raums und Rand des Abschnitts */
  lane: 42,
  room: 12,
  section: 24,
  /** Raum in der Mitte bis zu den Sammelspuren, von dort bis zum Abschnitt */
  bus: 28,
  field: 18,
  /** Rand eines Abschnitts um Spalten und um einen Raum in der Mitte, Lücke zum nächsten */
  pad: 16,
  host: 30,
  /** zwischen zwei Räumen der Mitte, die nebeneinanderstehen */
  homes: 92,
  between: 44,
  /** neben einem Standort und zwischen zweien */
  outer: 38,
  sites: 44,
  /** Standort ohne Core-Switch: Spuren darüber bzw. zwischen beiden Hälften */
  above: 26,
  split: 32,
};
/** Gebäude: Rand um seine Abschnitte und Platz für seinen Namen darüber */
// Name mit Symbol davor; `letter` reicht auch für die größere Schrift am Handy
const HOUSE = { pad: 28, name: 54, before: 60, letter: 15.5, longest: 34 };
/** Ungefähre Breite einer Spalte, bevor ihre Spuren feststehen */
const COLUMN = 340;
/** Sammelspuren beginnen hinter den Räumen in der Mitte */
const busAt = (half: number, rise: number) => half + rise + HOME.name + AIR.bus;
const heightIn = (unit: NetUnit) => (unit.kind === "switch" ? ROW : WALL.h + 24);

const outside = (unit: NetUnit) => unit.kind !== "switch";

interface Room {
  id: number;
  name: string;
  /** Raum ohne Rack */
  loose: boolean;
  units: NetUnit[];
}
interface Section {
  name: string;
  /** Räume je Spalte */
  columns: Room[][];
}

/** Direkt am selben Gerät hängende Nachbarn stehen untereinander: erst das nähere, dann seine Kette */
function chained(units: readonly NetUnit[], parent: ReadonlyMap<number, number>): NetUnit[] {
  const own = new Set(units.map((unit) => unit.id));
  const out: NetUnit[] = [];
  const add = (unit: NetUnit) => {
    if (own.delete(unit.id)) {
      out.push(unit);
      units.filter((other) => parent.get(other.id) === unit.id).forEach(add);
    }
  };
  units.filter((unit) => !own.has(parent.get(unit.id) ?? 0)).forEach(add);
  // Zeigen zwei aufeinander, bleibt trotzdem niemand übrig
  units.forEach(add);
  return out;
}

/** Rand des gestrichelten Rahmens neben den Geräten */
export const LOOSE = 8;
/** Büros und Flure: Racks gibt es nur in Technikräumen */
const noRacks = (room: NetUnit["room"]) => room !== null && !isTech(room.kind);

/** Räume auf Spalten verteilen; ein großer Raum bekommt mehrere */
function columnsOf(rooms: readonly Room[], rows: number): Room[][] {
  const columns: Room[][] = [];
  let used = Infinity;
  for (const { id, name, loose, units } of rooms) {
    for (let at = 0; at < units.length; at += rows) {
      const part = units.slice(at, at + rows);
      if (used + part.length > rows) {
        columns.push([]);
        used = 0;
      }
      columns.at(-1)?.push({ id, name: at === 0 ? name : `${name}, weiter`, loose, units: part });
      // Die Verteilung rechnet mit einer halben Zeile je Name, der Abstand darüber zählt nicht
      used += part.length + 0.56;
    }
  }
  return columns;
}

function sectionsOf(
  units: readonly NetUnit[],
  parent: ReadonlyMap<number, number>,
  least: number,
  fit: (section: string) => number,
): Section[] {
  const sections = new Map<string, Map<number, Room>>();
  for (const unit of units) {
    const name = unit.room?.section ?? "";
    const rooms = sections.get(name) ?? new Map<number, Room>();
    const room = rooms.get(unit.room?.id ?? 0) ?? {
      id: unit.room?.id ?? 0,
      name: unit.room?.name ?? "Ohne Raum",
      loose: noRacks(unit.room),
      units: [],
    };
    room.units.push(unit);
    rooms.set(unit.room?.id ?? 0, room);
    sections.set(name, rooms);
  }
  const rows = Math.max(least, Math.min(9, Math.ceil(Math.sqrt(units.length / 1.5))));
  return [...sections].map(([name, rooms]) => {
    const sorted = [...rooms.values()].map((room) => ({
      ...room,
      units: [
        ...paired(room.units.filter(outside)),
        ...chained(
          room.units.filter((unit) => !outside(unit)),
          parent,
        ),
      ],
    }));
    return { name, columns: flattened(sorted, rows, fit(name)) };
  });
}
/** So flach, wie es neben- statt untereinander in die Breite passt; Räume bleiben dafür ganz */
function flattened(rooms: readonly Room[], rows: number, fit: number): Room[][] {
  const most = Math.max(0, ...rooms.map(({ units }) => units.length));
  for (let flat = most; flat < rows; flat += 1) {
    const columns = columnsOf(rooms, flat);
    if (columns.length <= fit) {
      return columns;
    }
  }
  return columnsOf(rooms, rows);
}

/** Oben und unten etwa gleich breit; ein kleiner Block hat nur unten Geräte */
function halvesOf(sections: readonly Section[]): [Section[], Section[]] {
  const total = sections.reduce((sum, section) => sum + section.columns.length, 0);
  if (total <= 4) {
    return [[], [...sections]];
  }
  const top: Section[] = [];
  const bottom: Section[] = [];
  let used = 0;
  for (const section of sections) {
    const { name, columns } = section;
    if (sections.length === 1) {
      const half = Math.ceil(columns.length / 2);
      return [
        [{ name, columns: columns.slice(0, half) }],
        [{ name, columns: columns.slice(half) }],
      ];
    }
    if (used + columns.length / 2 <= total / 2) {
      top.push(section);
    } else {
      bottom.push(section);
    }
    used += columns.length;
  }
  return [top, bottom];
}

/** Geräte in der Mitte: Core, Router und Firewall. Ohne Core-Switch steht alles in den Spalten. */
const headsOf = (units: readonly NetUnit[]): NetUnit[] =>
  units.some((unit) => unit.core && !outside(unit))
    ? units.filter((unit) => unit.core || outside(unit))
    : [];

/** Mitglieder eines HA-Verbunds stehen beieinander */
const paired = (walls: readonly NetUnit[]) =>
  walls.flatMap((unit, index) => {
    const same = walls.filter((other) => anchorOf(other) === anchorOf(unit));
    return walls.indexOf(same[0]!) === index ? same : [];
  });

interface Block {
  rails: Rails;
  flat: boolean;
  split: boolean;
  spine: number;
  beside: number;
  boxes: Box[];
  frames: Frame[];
  labels: Label[];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const sizeOf = (unit: NetUnit) => (outside(unit) ? WALL : unit.core ? CORE : NODE);

/** Von der Mitte eines Geräts bis zu der Leitung, die neben ihm hinausführt */
const outOf = (unit: NetUnit) => sizeOf(unit).w / 2 + AIR.exit;

/** Höhe einer Spalte mit den Namen ihrer Räume */
const tall = (column: readonly Room[]) =>
  column.reduce(
    (sum, room) => sum + HEADING * ROW + room.units.reduce((all, unit) => all + heightIn(unit), 0),
    0,
  );

/** Raum in der Mitte des Standorts */
interface Home {
  room: NetUnit["room"];
  units: NetUnit[];
}
interface Seat {
  unit: NetUnit;
  column: number;
  upper: boolean;
}

/** Abschnitte, deren Feld die Räume in der Mitte umschließt: oben und unten */
interface Hosts {
  top: string | null;
  low: string | null;
}
function hostsOf(
  homes: readonly Home[],
  seats: ReadonlyMap<Home, Seat[]>,
  rest: readonly NetUnit[],
): Hosts {
  const common = (upper: boolean) => {
    const names = new Set(
      homes
        .filter((home) => seats.get(home)!.some((seat) => seat.upper === upper))
        .map(({ room }) => room?.section ?? ""),
    );
    const [name] = names;
    return names.size === 1 && rest.some(({ room }) => (room?.section ?? "") === name)
      ? name!
      : null;
  };
  return { top: common(true), low: common(false) };
}
/** Hälften, in denen der Abschnitt eines Raums der Mitte auf dessen Seite liegt */
function hostedHalves(
  sections: readonly Section[],
  { top, low }: Hosts,
  needs: readonly [Point, Point],
): [Section[], Section[]] {
  const halves: [Section[], Section[]] = [[], []];
  const size = (half: readonly Section[]) =>
    half.reduce((sum, { columns }) => sum + columns.length, 0);
  for (const section of sections) {
    const { name, columns } = section;
    if (name === top && name === low && columns.length > 1) {
      const half = Math.ceil(columns.length / 2);
      halves[0].push({ name, columns: columns.slice(0, half) });
      halves[1].push({ name, columns: columns.slice(half) });
    } else if (name === top && name !== low) {
      halves[0].push(section);
    } else if (name === low) {
      halves[1].push(section);
    }
  }
  // Große zuerst: So werden beide Reihen etwa gleich breit
  const others = sections
    .filter(({ name }) => name !== top && name !== low)
    .sort((a, b) => b.columns.length - a.columns.length);
  for (const section of others) {
    halves[size(halves[0]) <= size(halves[1]) ? 0 : 1].push(section);
  }
  const order = sections.map(({ name }) => name);
  const natural = (half: Section[]) =>
    half.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  // Beide Räume stehen übereinander, also müssen es auch ihre Abschnitte: Reihenfolge mit dem schmalsten Plan
  const ways = (half: Section[], host: string | null) => {
    const own = half.filter(({ name }) => name === host);
    const rest = half.filter(({ name }) => name !== host);
    return [half, [...own, ...rest], [...rest, ...own]];
  };
  const wide = (half: readonly Section[], host: string | null, [from, to]: Point) =>
    half.map(({ name, columns }) =>
      Math.max(columns.length * COLUMN, name === host ? to - from : 0),
    );
  let best: { width: number; halves: [Section[], Section[]] } | null = null;
  for (const one of ways(natural(halves[0]), top)) {
    for (const two of ways(natural(halves[1]), low)) {
      const { width } = placedRows(
        wide(one, top, needs[0]),
        one.findIndex(({ name }) => name === top),
        wide(two, low, needs[1]),
        two.findIndex(({ name }) => name === low),
        needs,
        top === low,
      );
      if (!best || width < best.width - 1) {
        best = { width, halves: [one, two] };
      }
    }
  }
  return best!.halves;
}
/**
 * Wie weit beide Reihen eingerückt sind, damit die Mitte unter bzw. über ihren Abschnitten steht;
 * `needs`: was der Raum der Mitte je Reihe braucht, gemessen vom Anfang der Mitte (`begin`)
 */
function placedRows(
  one: readonly number[],
  hostOne: number,
  two: readonly number[],
  hostTwo: number,
  needs: readonly [Point, Point],
  same: boolean,
) {
  const total = (row: readonly number[]) =>
    row.reduce((sum, w) => sum + w + AIR.between, -AIR.between);
  /** Wo die Mitte beginnen darf, damit ihr Raum im Feld seines Abschnitts steht */
  const span = (row: readonly number[], host: number, [lo, hi]: Point): Point => {
    const from = row.slice(0, host).reduce((sum, w) => sum + w + AIR.between, 0);
    return [from - lo, from + row[host]! - hi];
  };
  const [w1, w2] = [Math.max(0, total(one)), Math.max(0, total(two))];
  const spans = [
    hostOne >= 0 ? span(one, hostOne, needs[0]) : null,
    hostTwo >= 0 ? span(two, hostTwo, needs[1]) : null,
  ] as const;
  let by = (w1 - w2) / 2;
  if (spans[0] && spans[1]) {
    const [[a0, a1], [d0, d1]] = [spans[0], spans[1]];
    by = same ? a0 - d0 : Math.min(a1 - d0, Math.max(a0 - d1, by));
  }
  const offsets: Point = [Math.max(0, -by), Math.max(0, by)];
  const areas = spans.flatMap((area, row) => (area ? [area.map((x) => x + offsets[row]!)] : []));
  const width = Math.max(offsets[0] + w1, offsets[1] + w2);
  const from = Math.max(...areas.map(([x]) => x!));
  const to = Math.min(...areas.map(([, x]) => x!));
  const [lo, hi] = unitedOf(needs);
  const begin = areas.length > 0 ? (from + to) / 2 : (width - lo - hi) / 2;
  // Ein Raum ohne Feld seines Abschnitts darf breiter sein als alles andere: Dann rückt der Rest ein
  const left = Math.min(0, begin + lo);
  return {
    offsets: [offsets[0] - left, offsets[1] - left] as Point,
    width: Math.max(width, begin + hi) - left,
    begin: begin - left,
  };
}

/** Zwei Räume übereinander in der Mitte und ihre Spalten */
interface Pair {
  homes: readonly Home[];
  from: number;
  count: number;
}
/** Übrige Geräte eines Raums in der Mitte: Spalten rechts neben Core-Switch und Firewall */
interface Side {
  home: Home;
  upper: boolean;
  columns: { col: string; units: readonly NetUnit[] }[];
}
const ASIDE = 100;

/** Jeder Raum steht nur einmal im Plan: Was sonst noch in ihm ist, kommt mit in seinen Kasten */
function sidesOf(
  homes: readonly Home[],
  rest: readonly NetUnit[],
  parent: ReadonlyMap<number, number>,
  seats: ReadonlyMap<Home, Seat[]>,
): Side[] {
  let next = ASIDE;
  return homes.flatMap((home) => {
    const all = rest.filter(({ room }) => room?.id === home.room?.id);
    const units = [
      ...paired(all.filter(outside)),
      ...chained(
        all.filter((unit) => !outside(unit)),
        parent,
      ),
    ];
    // Stehen Core-Switches und Firewalls eines Raums in beiden Reihen, tun es auch die übrigen
    const rowsOf = new Set(seats.get(home)!.map(({ upper }) => upper));
    const half = Math.ceil(units.length / 2);
    const rows = rowsOf.size > 1 ? [units.slice(0, half), units.slice(half)] : [units];
    return rows
      .map((row, at): Side => {
        const tallest = Math.max(4, Math.ceil(row.length / 4));
        const columns = Array.from({ length: Math.ceil(row.length / tallest) }, (_, no) => ({
          no: next + no,
          units: row.slice(no * tallest, (no + 1) * tallest),
        }));
        // Lücke in der Zählung: Spalten verschiedener Räume sind keine Nachbarn
        next += columns.length + 1;
        const upper = rowsOf.size > 1 ? at === 0 : rowsOf.has(true);
        return {
          home,
          upper,
          columns: columns.map(({ no, units: own }) => ({
            col: `${upper ? 0 : 1}-${no}`,
            units: own,
          })),
        };
      })
      .filter(({ columns }) => columns.length > 0);
  });
}
const stackOf = (units: readonly NetUnit[]) => units.reduce((sum, unit) => sum + heightIn(unit), 0);
const riseOf = (sides: readonly Side[], upper: boolean) =>
  Math.max(
    WALL.h,
    ...sides
      .filter((side) => side.upper === upper)
      .flatMap(({ columns }) => columns.map(({ units }) => stackOf(units) - 8)),
  );

/** Breite neben Core-Switch und Firewall: die des breiteren der beiden Räume */
const asideIn = (pair: Pair, sides: readonly Side[], strip: (col: string) => number) =>
  Math.max(
    0,
    ...sides
      .filter(({ home }) => pair.homes.includes(home))
      .map(({ columns }) => columns.reduce((sum, { col }) => sum + strip(col), 0)),
  );
/**
 * Von wo bis wo die Räume der oberen und der unteren Reihe samt Rand reichen, gemessen vom Anfang der
 * Mitte. `lanes`: Leitungen zwischen beiden Hälften, rechts neben dem breiteren Raum.
 */
function needsOf(
  pairs: readonly Pair[],
  sides: readonly Side[],
  seats: ReadonlyMap<Home, Seat[]>,
  mirror: boolean,
  strip: (col: string) => number,
  lanes: number,
): [Point, Point] {
  const ends: [number[], number[]] = [[], []];
  let begin = 0;
  for (const pair of mirror ? [...pairs].reverse() : pairs) {
    for (const home of pair.homes) {
      const own = seats.get(home)!;
      // Nutzt ein Raum beide Reihen, zählt er für beide
      const rows = [...new Set(own.map(({ upper }) => (upper ? 0 : 1)))];
      const spots = own.map(({ column }) =>
        mirror ? pair.count - 1 - (column - pair.from) : column - pair.from,
      );
      const aside = sides
        .filter((side) => side.home === home)
        .map(({ columns }) => columns.reduce((sum, { col }) => sum + strip(col), 0));
      const from = begin + Math.min(...spots) * HEAD + (HEAD - CORE.w) / 2;
      const to = begin + (Math.max(...spots) + 1) * HEAD - (HEAD - CORE.w) / 2;
      const end = aside.length > 0 ? begin + pair.count * HEAD + Math.max(...aside) : to;
      for (const row of rows) {
        ends[row]!.push(from, Math.max(to, end));
      }
    }
    begin += pair.count * HEAD + asideIn(pair, sides, strip) + AIR.homes;
  }
  const rim = HOME.side + AIR.host;
  const beside = Math.max(0, ...ends.flat()) + HOME.side + LANE;
  return ends.map((row): Point => {
    if (row.length === 0) {
      return [0, 0];
    }
    const to = Math.max(...row) + rim;
    // Die Leitungen neben den Räumen laufen ganz im Feld oder ganz daneben, nie auf seinem Rand
    const crossed = lanes > 0 && to > beside - 2 * LANE;
    return [Math.min(...row) - rim, crossed ? Math.max(to, beside + (lanes + 1) * LANE) : to];
  }) as [Point, Point];
}

/** Liegen beide Räume im selben Abschnitt, hat er ein Feld über beide Reihen: so breit wie beide zusammen */
const sharedIf = (same: boolean, needs: [Point, Point]): [Point, Point] => {
  if (!same) {
    return needs;
  }
  const all = unitedOf(needs);
  return [all, all];
};
const unitedOf = ([one, two]: readonly [Point, Point]): Point => [
  Math.min(one[0], two[0]),
  Math.max(one[1], two[1]),
];

/** Je zwei Räume übereinander. Gehören sie zu zwei Abschnitten, steht einer oben, der andere unten. */
function couplesOf(homes: readonly Home[]): [Home | undefined, Home | undefined][] {
  const sections = [...new Set(homes.map(({ room }) => room?.section ?? ""))];
  const rows = [0, 1].map((row) =>
    homes.filter(({ room }, index) =>
      sections.length === 2 ? sections[row] === (room?.section ?? "") : index % 2 === row,
    ),
  );
  const count = Math.max(...rows.map(({ length }) => length));
  return Array.from({ length: count }, (_, at) => [rows[0]![at], rows[1]![at]]);
}

/**
 * Plätze in der Mitte: je Raum eine Reihe, zwei Räume übereinander. Steht alles in einem Raum, nutzt
 * er beide Reihen. Mitglieder eines HA-Verbunds stehen in derselben Spalte.
 */
function seatsOf(cores: readonly NetUnit[], walls: readonly NetUnit[]) {
  const homes: Home[] = [];
  for (const unit of [...cores, ...walls]) {
    const home = homes.find(({ room }) => room?.id === unit.room?.id);
    if (home) {
      home.units.push(unit);
    } else {
      homes.push({ room: unit.room, units: [unit] });
    }
  }
  const seats = new Map<Home, Seat[]>();
  if (homes.length === 1) {
    const from = Math.ceil(cores.length / 2);
    seats.set(homes[0]!, [
      ...cores.map((unit, index) => ({ unit, column: index >> 1, upper: index % 2 === 0 })),
      ...walls.map((unit, index) => ({
        unit,
        column: from + (index >> 1),
        upper: index % 2 === 0,
      })),
    ]);
    const count = from + Math.ceil(walls.length / 2);
    return { homes, seats, columns: count, pairs: [{ homes, from: 0, count }] };
  }
  const pairs: Pair[] = [];
  let base = 0;
  for (const two of couplesOf(homes)) {
    const both = two.filter((home) => home !== undefined);
    const low = Math.max(...both.map(({ units }) => units.filter((unit) => !outside(unit)).length));
    const anchors = [...new Set(both.flatMap(({ units }) => units.filter(outside).map(anchorOf)))];
    let most = low;
    two.forEach((home, row) => {
      if (!home) {
        return;
      }
      const taken = new Set<number>();
      const own = home.units.map((unit, at): Seat => {
        let column = outside(unit) ? low + anchors.indexOf(anchorOf(unit)) : at;
        while (taken.has(column)) {
          column += 1;
        }
        taken.add(column);
        most = Math.max(most, column + 1);
        return { unit, column: base + column, upper: row === 0 };
      });
      seats.set(home, own);
    });
    pairs.push({ homes: both, from: base, count: most });
    base += most;
  }
  return { homes, seats, columns: base, pairs };
}

/** Kasten eines Raums in der Mitte. Der Name steht außen: Zwischen den Reihen laufen Leitungen. */
function homeFrame(
  { room }: Home,
  spots: readonly Box[],
  under: string,
  half: number,
  rise: readonly [number, number],
) {
  const left = Math.min(...spots.map(({ x, w }) => x - w / 2));
  const right = Math.max(...spots.map(({ x, w }) => x + w / 2));
  const ups = spots.some(({ head }) => head?.upper);
  const lows = spots.some(({ head }) => head && !head.upper);
  const far = half + rise[1];
  const top = ups ? -half - rise[0] - HOME.name : half - AIR.room;
  const bottom = lows ? far + (ups ? HOME.edge : HOME.name) : -half + AIR.room;
  const frame: Frame = {
    x: left - HOME.side,
    y: top,
    w: right - left + 2 * HOME.side,
    h: bottom - top,
    title: "",
    below: false,
    loose: noRacks(room),
  };
  const y = ups ? top + 22 : far + 21;
  const names: Label[] = [
    { x: left, y, text: room?.name ?? "Ohne Raum", room: room?.id },
    ...(under ? [{ x: left, y: y + 16, text: under, small: true }] : []),
  ];
  return { frame, names };
}

/** Sammelt Spuren: je Ort eine Liste ohne Doppelte */
class Tracks {
  readonly rows = new Map<string, string[]>();
  add(place: string, key: string) {
    const row = this.rows.get(place) ?? [];
    if (!row.includes(key)) {
      this.rows.set(place, [...row, key]);
    }
  }
}
/** Verbindung zweier Geräte desselben Standorts oder eine, die ihn verlässt (`b` fehlt) */
export interface Wire {
  a: NetUnit;
  b: NetUnit | null;
  key: string;
}
/** Schlüssel für alles, was am selben Gerät in der Mitte hängt */
const seatOf = (id: number) => `sitz-${id}`;
/** Nummer der Spalte innerhalb ihrer Hälfte */
const columnNo = (col: string) => Number(col.split("-")[1]);
const halfNo = (col: string) => Number(col.split("-")[0]);
/** Obere und untere Reihe desselben Raums in der Mitte: Die Leitung läuft durch die Gasse dazwischen */
const throughMiddle = (a: string, b: string) =>
  halfNo(a) !== halfNo(b) && Math.min(columnNo(a), columnNo(b)) >= ASIDE;
/** Oben zuerst: Von dort geht die Leitung aus */
const trunkOf = (a: NetUnit, b: NetUnit) =>
  `reihe-${(a.depth ?? 99) <= (b.depth ?? 99) ? a.id : b.id}`;

/** Welche Leitung wo eine Spur braucht. Rechnet nur mit den Spalten, noch ohne Maße. */
function railsOf(
  wires: readonly Wire[],
  heads: readonly NetUnit[],
  cols: ReadonlyMap<number, { col: string; row: number; w: number }>,
  straight: (a: NetUnit, b: NetUnit) => boolean,
  outward: (col: string, row: number) => boolean,
  middle: (unit: NetUnit) => string,
  rise: readonly [number, number],
): Rails {
  const [left, right, ports, lanes] = [new Tracks(), new Tracks(), new Tracks(), new Tracks()];
  const wide = new Map<string, number>();
  for (const { col, w } of cols.values()) {
    wide.set(col, Math.max(wide.get(col) ?? 0, w));
  }
  const busOf = (col: string) => (halfNo(col) === 0 ? "up" : "down");
  for (const { a, b, key } of wires) {
    if (b === null) {
      const at = cols.get(a.id);
      if (!at) {
        lanes.add("gap", key);
        ports.add(middle(a), key);
      } else if (outward(at.col, at.row)) {
        ports.add(`${a.id}`, key);
      } else {
        ports.add(`${a.id}`, key);
        left.add(at.col, key);
        lanes.add(busOf(at.col), key);
      }
      continue;
    }
    const [one, two] = [cols.get(a.id), cols.get(b.id)];
    if (!one && !two) {
      if (!straight(a, b)) {
        lanes.add("gap", key);
        ports.add(middle(a), key);
        ports.add(middle(b), key);
      } else if (middle(a) === middle(b)) {
        ports.add(middle(a), key);
      }
    } else if (!one || !two) {
      const [head, node, at] = one ? [b, a, one] : [a, b, two!];
      const lane = seatOf(head.id);
      left.add(at.col, lane);
      ports.add(`${node.id}`, lane);
      lanes.add(busOf(at.col), lane);
    } else {
      const lane = trunkOf(a, b);
      const near = one.col === two.col;
      if (near && Math.abs(one.row - two.row) === 1) {
        continue;
      }
      if (near) {
        right.add(one.col, lane);
        ports.add(`${a.id}-rechts`, lane);
        ports.add(`${b.id}-rechts`, lane);
        continue;
      }
      if (throughMiddle(one.col, two.col)) {
        lanes.add("gap", lane);
        for (const [unit, { col }] of [
          [a, one],
          [b, two],
        ] as const) {
          left.add(col, lane);
          ports.add(`${unit.id}`, lane);
        }
        continue;
      }
      const [low, high, last, first] =
        columnNo(one.col) < columnNo(two.col) ? [a, b, one, two] : [b, a, two, one];
      left.add(first.col, lane);
      ports.add(`${low.id}-rechts`, lane);
      ports.add(`${high.id}`, lane);
      const apart = halfNo(one.col) !== halfNo(two.col);
      if (apart || columnNo(first.col) - columnNo(last.col) > 1) {
        right.add(last.col, lane);
        lanes.add(busOf(first.col), lane);
      }
      if (apart) {
        lanes.add(busOf(last.col), lane);
        lanes.add("cross", lane);
      }
    }
  }
  const order = [...heads.map((unit) => seatOf(unit.id))];
  const sorted = (rows: readonly string[]) =>
    [...rows].sort((x, y) => rankIn(order, x) - rankIn(order, y));
  const all = (tracks: Tracks) =>
    new Map([...tracks.rows].map(([place, rows]) => [place, sorted(rows)] as const));
  // Zum Internet ganz oben in der Gasse, dann VPN, dann Kabel
  const gap = [...(lanes.rows.get("gap") ?? [])].sort((x, y) => kindOf(x) - kindOf(y));
  // An der Kante stehen die Leitungen, die den Standort verlassen, außen
  const pins = new Map(
    [...all(ports)].map(([place, rows]) => [
      place,
      place.startsWith("m-") ? [...rows].sort((x, y) => gap.indexOf(y) - gap.indexOf(x)) : rows,
    ]),
  );
  return {
    left: all(left),
    right: all(right),
    wide,
    up: sorted(lanes.rows.get("up") ?? []),
    down: sorted(lanes.rows.get("down") ?? []),
    gap,
    cross: lanes.rows.get("cross") ?? [],
    half: Math.max(HALF, ((gap.length - 1) * LANE) / 2 + AIR.lane),
    rise,
    ports: pins,
  };
}
const kindOf = (key: string) => (key.startsWith("netz") ? 0 : key.startsWith("vpn") ? 1 : 2);
const rankIn = (order: readonly string[], key: string) => {
  const at = order.indexOf(key);
  return at < 0 ? order.length : at;
};
/** Ohne Mitte: alle Sammelspuren eines Standorts */
const busesOf = ({ up, down }: Rails) => [...new Set([...up, ...down])];
/** Platz neben einer Spalte */
const roomLeft = (rails: Rails, col: string) =>
  AIR.near + AIR.away + Math.max(0, (rails.left.get(col)?.length ?? 0) - 1) * TRACK;
const roomRight = (rails: Rails, col: string) => {
  const count = rails.right.get(col)?.length ?? 0;
  return count > 0 ? AIR.beside - 6 + count * TRACK : 4;
};

/** Kleinste Verschiebung, bei der möglichst wenige senkrechte Leitungen dicht an fremden laufen */
function nudgeOf(
  own: readonly { key: string; x: number }[],
  others: readonly { key: string; x: number }[],
): number {
  const tight = (by: number) =>
    own.reduce(
      (sum, one) =>
        sum +
        others.filter(({ key, x }) => key !== one.key && Math.abs(one.x + by - x) < 10).length,
      0,
    );
  const steps = Array.from({ length: 13 }, (_, no) => (no % 2 === 0 ? -1 : 1) * Math.ceil(no / 2));
  return steps
    .map((step) => ({ by: step * 3, count: tight(step * 3) }))
    .reduce((best, entry) => (entry.count < best.count ? entry : best)).by;
}

/**
 * Ein Standort um den Nullpunkt; `mirror`: Firewall links statt rechts, zum Internet hin.
 * Bleibt trotz der Länge zusammen: Jeder Schritt rechnet mit den Maßen der vorigen weiter.
 */
function blockOf(
  units: readonly NetUnit[],
  parent: ReadonlyMap<number, number>,
  number: number,
  site: string,
  mirror: boolean,
  wires: readonly Wire[],
): Block {
  const heads = headsOf(units);
  const cores = heads.filter((unit) => !outside(unit));
  const walls = paired(heads.filter(outside));
  const flat = heads.length === 0;
  // Ohne Core-Switch beginnt der Raum mit den Firewalls, er steht ganz links
  const first = new Set(flat ? units.filter(outside).map((unit) => unit.room?.id) : []);
  const rank = (unit: NetUnit) => (outside(unit) ? 0 : first.has(unit.room?.id) ? 1 : 2);
  const { homes, seats, pairs } = seatsOf(cores, walls);
  const others = units.filter((unit) => !heads.includes(unit)).sort((a, b) => rank(a) - rank(b));
  const sides = sidesOf(homes, others, parent, seats);
  const aside = new Set(sides.flatMap(({ columns }) => columns.flatMap((column) => column.units)));
  const rest = others.filter((unit) => !aside.has(unit));
  const roughly = needsOf(pairs, sides, seats, mirror, () => COLUMN, 0);
  // Im Feld um einen Raum der Mitte ist dessen Breite ohnehin da: Dort stehen die Räume nebeneinander
  const hosts = hostsOf(homes, seats, rest);
  const both = hosts.top === hosts.low;
  const fit = (name: string) => {
    const row = [hosts.top, hosts.low].indexOf(name);
    // Ein Feld über beide Reihen teilt seine Spalten schon auf oben und unten auf
    return both || row < 0 ? 0 : Math.floor((roughly[row]![1] - roughly[row]![0]) / COLUMN);
  };
  const sections = sectionsOf(rest, parent, flat ? 9 : 6, fit);
  // Auch der Raum in der Mitte zählt: Sonst fehlt der Name, wenn nur ein Abschnitt weitere Räume hat
  const several = new Set(units.map(({ room }) => room?.section ?? "")).size > 1;
  const hosted = hosts.top !== null || hosts.low !== null;
  const halves = hosted
    ? hostedHalves(sections, hosts, sharedIf(both, roughly))
    : halvesOf(sections);
  const hostIn = (index: number) => (index === 0 ? hosts.top : hosts.low);
  const isHost = (section: Section, index: number) =>
    section.name === hostIn(index) && hostIn(index) !== null;
  const split = flat && halves[0].length > 0;
  const boxes: Box[] = [];
  const frames: Frame[] = [];
  const labels: Label[] = [];

  const titleOf = (section: Section) => (several ? section.name || "Ohne Raum" : site);
  // Erst wer in welcher Spalte steht, dann die Spuren, dann die Maße
  const cols = new Map<number, { col: string; row: number; w: number }>();
  const colOf = new Map<readonly Room[], string>();
  const counts = halves.map((half, index) => {
    const columns = half.flatMap((section) => section.columns);
    columns.forEach((column, at) => {
      const col = `${index}-${at}`;
      colOf.set(column, col);
      column
        .flatMap((room) => room.units)
        .forEach((unit, row) => cols.set(unit.id, { col, row, w: sizeOf(unit).w }));
    });
    return columns.map((column) => column.flatMap((room) => room.units).length);
  });
  for (const { col, units: own } of sides.flatMap(({ columns }) => columns)) {
    own.forEach((unit, row) => cols.set(unit.id, { col, row, w: sizeOf(unit).w }));
  }
  const seatBy = new Map([...seats.values()].flat().map((seat) => [seat.unit.id, seat]));
  const pairOf = ({ column }: Seat) =>
    pairs.findIndex(({ from, count }) => column >= from && column < from + count);
  /** Zwischen zwei Paaren von Räumen stehen die übrigen Geräte des linken */
  const crowded = (one: Seat, two: Seat) => {
    const [low, high] = [pairOf(one), pairOf(two)].sort((x, y) => x - y) as [number, number];
    const between = mirror ? pairs.slice(low + 1, high + 1) : pairs.slice(low, high);
    return sides.some(
      ({ home, upper }) =>
        upper === one.upper && between.some(({ homes: own }) => own.includes(home)),
    );
  };
  const straight = (a: NetUnit, b: NetUnit) => {
    const [one, two] = [seatBy.get(a.id)!, seatBy.get(b.id)!];
    return (
      one.column === two.column ||
      (one.upper === two.upper &&
        !crowded(one, two) &&
        ![...seatBy.values()].some(
          ({ column, upper }) =>
            upper === one.upper &&
            column > Math.min(one.column, two.column) &&
            column < Math.max(one.column, two.column),
        ))
    );
  };
  // Zur Außenseite frei: niemand auf dieser Höhe daneben
  const free = (col: string) => columnNo(col) === (mirror ? 0 : counts[halfNo(col)]!.length - 1);
  const rails = railsOf(
    wires,
    heads,
    cols,
    straight,
    free,
    (unit) => `m-${seatBy.get(unit.id)!.column}`,
    [riseOf(sides, true), riseOf(sides, false)],
  );
  const strip = (col: string) =>
    roomLeft(rails, col) + rails.wide.get(col)! + roomRight(rails, col);
  const asideOf = (pair: Pair) => asideIn(pair, sides, strip);
  const needs = sharedIf(both, needsOf(pairs, sides, seats, mirror, strip, rails.cross.length));
  const { half: gasse } = rails;
  const wideOf = (column: readonly Room[]) => strip(colOf.get(column)!);
  // Der Name steht im Rahmen: Auch neben einer einzelnen Spalte soll er hineinpassen
  const frameOf = (section: Section) =>
    Math.max(
      section.columns.reduce((sum, column) => sum + wideOf(column), 2 * AIR.pad),
      titleOf(section).length * 9 + 28,
    );
  const wides = halves.map((half, index) =>
    half.map((section) =>
      Math.max(frameOf(section), isHost(section, index) ? needs[index]![1] - needs[index]![0] : 0),
    ),
  );
  const hostAt = halves.map((half, index) => half.findIndex((section) => isHost(section, index)));
  if (both && hostAt[0]! >= 0 && hostAt[1]! >= 0) {
    // Ein Feld über beide Hälften
    const most = Math.max(wides[0]![hostAt[0]!]!, wides[1]![hostAt[1]!]!);
    wides[0]![hostAt[0]!] = most;
    wides[1]![hostAt[1]!] = most;
  }
  const rowsAt = placedRows(wides[0]!, hostAt[0]!, wides[1]!, hostAt[1]!, needs, both);
  const { width } = rowsAt;
  /** Linker Rand der Geräte je Spalte */
  const places = new Map<string, number>();
  halves.forEach((half, index) => {
    let x = rowsAt.offsets[index]!;
    for (const [at, section] of half.entries()) {
      const spare = isHost(section, index)
        ? wides[index]![at]! -
          section.columns.reduce((sum, column) => sum + wideOf(column), 2 * AIR.pad)
        : 0;
      let from = x + AIR.pad + spare / 2;
      for (const column of section.columns) {
        const col = colOf.get(column)!;
        places.set(col, from + roomLeft(rails, col));
        from += wideOf(column);
      }
      x += wides[index]![at]! + AIR.between;
    }
  });
  const starts = new Map<Pair, number>();
  let begin = rowsAt.begin;
  for (const pair of mirror ? [...pairs].reverse() : pairs) {
    starts.set(pair, begin);
    for (const side of sides.filter(({ home }) => pair.homes.includes(home))) {
      let from = begin + pair.count * HEAD;
      for (const { col } of side.columns) {
        places.set(col, from + roomLeft(rails, col));
        from += strip(col);
      }
    }
    begin += pair.count * HEAD + asideOf(pair) + AIR.homes;
  }
  const headAt = (pair: Pair, column: number) => {
    const at = mirror ? pair.count - 1 - (column - pair.from) : column - pair.from;
    return starts.get(pair)! + at * HEAD + HEAD / 2;
  };
  // Leitungen der Mitte sollen nicht auf denen einer Spalte liegen: Dafür rückt sie ein Stück
  const own = [...seatBy.values()].map((seat) => ({
    key: seatOf(seat.unit.id),
    x: headAt(pairs[pairOf(seat)]!, seat.column) + (seat.upper ? -1 : 1) * outOf(seat.unit),
  }));
  const tracks = [...places].flatMap(([col, x]) => [
    ...(rails.left.get(col) ?? []).map((key, no) => ({
      ...{ key, inner: columnNo(col) >= ASIDE },
      x: x - AIR.near - no * TRACK,
    })),
    ...(rails.right.get(col) ?? []).map((key, no) => ({
      ...{ key, inner: columnNo(col) >= ASIDE },
      x: x + rails.wide.get(col)! + AIR.beside + no * TRACK,
    })),
  ]);
  const nudge = nudgeOf(
    [...own, ...tracks.filter(({ inner: aside }) => aside)],
    tracks.filter(({ inner: aside }) => !aside),
  );
  for (const [pair, x] of starts) {
    starts.set(pair, x + nudge);
  }
  // Das Gebäude steht an seinem Rahmen
  const under = (home: Home) => (several ? (home.room?.section ?? "") : "");
  const inner: Frame[] = [];
  for (const home of homes) {
    const pair = pairs.find((entry) => entry.homes.includes(home))!;
    const spots = seats.get(home)!.map(({ unit, column, upper }): Box => {
      const size = sizeOf(unit);
      const lane = cores.includes(unit) ? cores.indexOf(unit) : cores.length + walls.indexOf(unit);
      const y = (upper ? -1 : 1) * (gasse + size.h / 2);
      return {
        unit,
        col: `m-${column}`,
        x: headAt(pair, column),
        y,
        ...size,
        head: { lane, upper },
        block: number,
      };
    });
    for (const { upper, columns } of sides.filter((side) => side.home === home)) {
      for (const { col, units: own } of columns) {
        const x = places.get(col)! + nudge;
        let y = upper ? -gasse - stackOf(own) + 4 : gasse - 4;
        for (const unit of own) {
          const size = sizeOf(unit);
          const at = { x: x + size.w / 2, y: y + heightIn(unit) / 2 };
          spots.push({ unit, col, ...at, ...size, head: null, block: number });
          y += heightIn(unit);
        }
      }
    }
    const { frame, names } = homeFrame(home, spots, under(home), gasse, rails.rise);
    // Steht der Abschnitt schon am Feld darum, braucht der Raum ihn nicht noch einmal
    const held = spots
      .filter(({ head }) => head)
      .every(({ head }) => hostIn(head!.upper ? 0 : 1) === (home.room?.section ?? ""));
    if (held || !several) {
      frame.inner = true;
      names.splice(1);
    }
    boxes.push(...spots);
    inner.push(frame);
    labels.push(...names);
  }

  let spanned: Frame | null = null;
  for (const [index, half] of halves.entries()) {
    const down = index === 1;
    const lanes = (down ? rails.down : rails.up).length;
    // Ohne Mitte teilen sich beide Hälften eine Gasse, ohne obere Hälfte liegen die Spuren darüber
    const edge = !flat
      ? busAt(gasse, rails.rise[index]!) + AIR.field + lanes * LANE
      : split
        ? AIR.split + (Math.max(0, busesOf(rails).length - 1) * LANE) / 2
        : 0;
    let x = rowsAt.offsets[index]!;
    for (const [at, section] of half.entries()) {
      const frame = wides[index]![at]!;
      // Jedes Feld ist nur so hoch wie seine eigenen Geräte. Ohne Mitte laufen Leitungen zwischen den
      // Spalten an den Namen vorbei: Dort bleiben die Felder einer Reihe gleich hoch.
      const tallest = flat ? half.flatMap(({ columns }) => columns) : section.columns;
      const height = Math.max(0, ...tallest.map(tall)) + 44;
      const y = down ? edge : -edge - height;
      const host = isHost(section, index);
      // Das Feld reicht bis zu seinem Raum in der Mitte; liegen beide darin, über beide Reihen
      const alone = both && hostAt[1 - index]! < 0;
      const reach = !host
        ? edge
        : !both
          ? gasse - AIR.section
          : alone
            ? AIR.bus / 2 - busAt(gasse, rails.rise[1 - index]!)
            : 0;
      const upper = host && both && !alone && down ? spanned : null;
      if (upper) {
        upper.h += height + edge;
      } else {
        const field: Frame = {
          x,
          y: down ? reach : y,
          w: frame,
          h: height + edge - reach,
          title: titleOf(section),
          below: down,
        };
        frames.push(field);
        spanned = host ? field : spanned;
      }
      for (const column of section.columns) {
        const col = colOf.get(column)!;
        const from = places.get(col)!;
        let cy = down ? edge + 10 : -edge - 8 - tall(column);
        for (const room of column) {
          labels.push({
            x: from,
            y: cy + HEADING * ROW - 6,
            text: room.name,
            room: room.id || undefined,
            ...(room.loose && {
              loose: {
                w: NODE.w + 2 * LOOSE,
                h: HEADING * ROW + room.units.reduce((sum, unit) => sum + heightIn(unit), 0) - 4,
              },
            }),
          });
          cy += HEADING * ROW;
          for (const unit of room.units) {
            const size = outside(unit) ? WALL : NODE;
            const at = { x: from + size.w / 2, y: cy + heightIn(unit) / 2 };
            boxes.push({ unit, col, ...at, ...size, head: null, block: number });
            cy += heightIn(unit);
          }
        }
      }
      x += frame + AIR.between;
    }
  }
  const beside = Math.max(0, ...inner.map(({ x, w }) => x + w)) + LANE;
  frames.push(...inner);
  const ys = [
    ...boxes.flatMap(({ y, h }) => [y - h / 2, y + h / 2]),
    ...frames.flatMap(({ y, h }) => [y, y + h]),
    ...labels.map(({ y }) => y - 14),
    // Ohne Mitte laufen die Sammelspuren über dem Standort
    ...(flat && !split ? [4 - AIR.above - busesOf(rails).length * LANE] : []),
    // Gasse und Sammelspuren, auch ohne Räume dahinter: Sie laufen im Gebäude
    ...(!flat ? [-gasse, gasse] : []),
    ...(!flat && rails.up.length > 0
      ? [-busAt(gasse, rails.rise[0]) - rails.up.length * LANE]
      : []),
    ...(!flat && rails.down.length > 0
      ? [busAt(gasse, rails.rise[1]) + rails.down.length * LANE]
      : []),
  ];
  const block: Block = {
    ...{ rails, boxes, frames, labels, flat, split, beside },
    spine: 0,
    left: 0,
    right: width,
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
  return units[0]?.room ? housed(block, site, several) : block;
}

/** Name des Gebäudes, soweit er in den Rahmen passt */
export function houseName({ title, w }: Pick<Frame, "title" | "w">): string {
  const fits = Math.floor((w - HOUSE.before - 16) / HOUSE.letter);
  return title.length > fits ? `${title.slice(0, fits - 1).trimEnd()}…` : title;
}

/** Zeichnet das Gebäude um einen Standort; ohne Abschnitte ist es selbst das einzige Feld */
function housed(block: Block, title: string, sections: boolean): Block {
  const top = block.top - HOUSE.name;
  // Kleine Gebäude werden so breit wie ihr Name, sehr lange Namen kürzt der Plan
  const named = HOUSE.before + Math.min(title.length, HOUSE.longest) * HOUSE.letter + 16;
  const house: Frame = {
    ...{ x: -HOUSE.pad, y: top, title, below: false, building: true },
    w: Math.max(block.right + 2 * HOUSE.pad, named),
    h: block.bottom + HOUSE.pad - top,
  };
  const frames = [house, ...block.frames.filter(({ inner }) => sections || inner)];
  const { x, y, w, h } = house;
  return moved({ ...block, frames, left: x, right: x + w, top: y, bottom: y + h }, HOUSE.pad, 0);
}

const moved = ({ boxes, frames, labels, ...rest }: Block, dx: number, dy: number): Block => {
  const by = <T extends { x: number; y: number }>(entry: T) => ({
    ...entry,
    x: entry.x + dx,
    y: entry.y + dy,
  });
  return {
    boxes: boxes.map(by),
    frames: frames.map(by),
    labels: labels.map(by),
    rails: rest.rails,
    flat: rest.flat,
    split: rest.split,
    spine: rest.spine + dy,
    beside: rest.beside + dx,
    left: rest.left + dx,
    right: rest.right + dx,
    top: rest.top + dy,
    bottom: rest.bottom + dy,
  };
};

/** Der größte Standort links, die übrigen rechts daneben untereinander, dazwischen das Internet */
function arranged(
  blocks: readonly Block[],
  cloud: boolean,
  outer: number,
): { placed: Block[]; net: Point | null } {
  const [main, ...others] = blocks;
  if (!main) {
    return { placed: [], net: null };
  }
  const placed = [main];
  // Neben jedem Standort ist Platz für alle Spuren nach außen
  const beside = AIR.outer + 10 + outer * LANE;
  const gap = Math.max(BLOCK_GAP, beside + 10);
  let x = main.right + (cloud ? CLOUD.w + beside : 0) + gap;
  const net: Point | null = cloud ? [main.right + beside + CLOUD.w / 2, -86] : null;
  const room = Math.max(main.bottom - main.top, 800);
  let stack: Block[] = [];
  const between = AIR.sites + 2 * outer * LANE;
  const height = (block: Block) => block.bottom - block.top + between;
  const flush = () => {
    let y = -stack.reduce((sum, block) => sum + height(block), -between) / 2;
    for (const block of stack) {
      placed.push(moved(block, x, y - block.top));
      y += height(block);
    }
    x += Math.max(0, ...stack.map((block) => block.right)) + gap;
    stack = [];
  };
  for (const block of others) {
    const used = stack.reduce((sum, entry) => sum + height(entry), 0);
    // Mehr Platz für Leitungen soll die Anordnung nicht ändern: Die Grenze rechnet ohne ihn
    if (stack.length > 0 && used + height(block) - (stack.length + 1) * (between - 56) > room) {
      flush();
    }
    stack.push(block);
  }
  flush();
  return { placed, net };
}

/** Geht es an diesem Gerät ins Internet, sicher oder angenommen? */
export const isGate = (unit: NetUnit) => exitsOf(unit).length > 0;
/** Die ersten Leitungen aller Firewalls teilen sich eine Spur, die zweiten die nächste */
const exitKey = (index: number) => (index === 0 ? "netz" : `netz-${index}`);
const isExit = (key: string) => key.startsWith("netz");

const siteOf = (unit: NetUnit) => unit.room?.site_id ?? 0;
export const linkKey = (id: number) => `kabel-${id}`;
export const haKey = ({ a, b }: HaPair) => `ha-${a}-${b}`;
const tunnelKey = (hub: number) => `vpn-${hub}`;

/** Mitglieder eines HA-Verbunds, die einzeln im Plan stehen, je zwei aufeinanderfolgende */
const pairsOf = (units: readonly NetUnit[]): HaPair[] =>
  units.flatMap((unit) => {
    const ids = unit.ha?.members.map(({ unit_id }) => unit_id) ?? [];
    const next = ids[ids.indexOf(unit.id) + 1];
    return next !== undefined && next !== unit.id ? [{ a: unit.id, b: next }] : [];
  });

/** Alle Leitungen mit ihrer Spur; `outer`: die zwischen Standorten, die nächste zuerst */
function wiresOf(
  units: readonly NetUnit[],
  links: readonly NetLink[],
  tunnels: readonly NetTunnel[],
) {
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const wires: Wire[] = [];
  const outer: string[] = [];
  const add = (one: number, two: number, key: string) => {
    const [a, b] = [byId.get(one), byId.get(two)];
    if (!a || !b) {
      return;
    }
    if (siteOf(a) === siteOf(b)) {
      wires.push({ a, b, key });
      return;
    }
    wires.push({ a, b: null, key }, { a: b, b: null, key });
    if (!outer.includes(key)) {
      outer.push(key);
    }
  };
  for (const unit of units) {
    exitsOf(unit).forEach((_, index) => {
      wires.push({ a: unit, b: null, key: exitKey(index) });
      outer[index] = exitKey(index);
    });
  }
  const lanes = hubsOf(tunnels);
  tunnels.forEach((tunnel) => add(tunnel.a, tunnel.b, tunnelKey(lanes.get(tunnel) ?? 0)));
  links.forEach((link) => add(link.a, link.b, linkKey(link.id)));
  pairsOf(units).forEach((pair) => add(pair.a, pair.b, haKey(pair)));
  return { wires, outer };
}

/** Der ganze Plan, am Rand nur so viel Platz, wie Leitungen dort wirklich laufen */
export function drawingOf(data: Topology, moves: Moves = {}): NetDrawing {
  const drawing = planOf(data, moves);
  const lanes = hubsOf(data.tunnels);
  const points = [
    ...data.links.map((link) => wayOf(drawing, link)),
    ...data.tunnels.map((tunnel) => tunnelWay(drawing, tunnel, lanes.get(tunnel) ?? 0)),
    ...[...drawing.boxes.values()].flatMap((box) =>
      exitsOf(box.unit).map((_, index) => gateWay(drawing, box, index)),
    ),
    ...pairsOf(data.units).map((pair) => haWay(drawing, pair)?.d ?? ""),
  ]
    .filter(Boolean)
    .flatMap(pointsOf);
  const [dx, dy] = drawing.origin;
  const [xs, ys] = [points.map(([x]) => x - dx), points.map(([, y]) => y - dy)];
  const least = (values: readonly number[]) => values.reduce((a, b) => Math.min(a, b), 0);
  const most = (values: readonly number[]) => values.reduce((a, b) => Math.max(a, b), 0);
  return planOf(data, moves, {
    left: least(xs),
    right: most(xs),
    top: least(ys),
    bottom: most(ys),
  });
}

/** `ways`: Bereich, in dem Leitungen laufen; ohne ihn bleibt rundum Platz für alle. Bleibt trotz der Länge zusammen: Am Ende rückt alles um denselben Rand. */
function planOf({ units, links, tunnels }: Topology, moves: Moves, ways?: Area): NetDrawing {
  const byId = new Map(links.map((link) => [link.id, link]));
  const parent = new Map<number, number>();
  for (const unit of units) {
    const link = byId.get(unit.up[0] ?? 0);
    if (link) {
      parent.set(unit.id, link.a === unit.id ? link.b : link.a);
    }
  }
  const sites = new Map<number, NetUnit[]>();
  for (const unit of units) {
    const key = unit.room?.site_id ?? 0;
    sites.set(key, [...(sites.get(key) ?? []), unit]);
  }
  const groups = [...sites.values()].sort((a, b) => b.length - a.length);
  const cloud = units.some(isGate);
  const { wires, outer } = wiresOf(units, links, tunnels);
  const { placed, net } = arranged(
    groups.map((group, index) =>
      blockOf(
        group,
        parent,
        index,
        group[0]?.room?.site ?? "Ohne Raum",
        index > 0,
        wires.filter(({ a }) => group.includes(a)),
      ),
    ),
    cloud,
    outer.length,
  );
  const boxes = placed
    .flatMap((block) => block.boxes)
    .map((box) => {
      const [dx, dy] = moves[String(box.unit.id)] ?? [0, 0];
      return { ...box, x: box.x + dx, y: box.y + dy };
    });
  const frames = placed.flatMap((block) => block.frames);
  const labels = placed.flatMap((block) => block.labels);
  const spots: Area[] = [
    // Leitungen laufen auch über, unter und neben den Standorten
    ...(ways
      ? [ways]
      : placed.map((block) => ({
          left: block.left - AIR.outer - 8 - outer.length * LANE,
          right: block.right + AIR.outer + 8 + outer.length * LANE,
          top: block.top - 20 - outer.length * LANE,
          bottom: block.bottom + 20 + outer.length * LANE,
        }))),
    ...boxes.map(({ x, y, w, h }) => ({
      left: x - w / 2 - 24,
      right: x + w / 2 + 12,
      top: y - h / 2 - 12,
      bottom: y + h / 2,
    })),
    ...frames.map(({ x, y, w, h }) => ({ left: x, right: x + w, top: y, bottom: y + h })),
    ...labels.map(({ x, y }) => ({ left: x, right: x, top: y - 16, bottom: y })),
    ...(net
      ? [
          {
            left: net[0] - CLOUD.w / 2,
            right: net[0] + CLOUD.w / 2,
            top: net[1] - CLOUD.h / 2,
            bottom: net[1] + CLOUD.h / 2,
          },
        ]
      : []),
  ];
  const left = Math.min(0, ...spots.map((spot) => spot.left)) - MARGIN;
  const top = Math.min(0, ...spots.map((spot) => spot.top)) - MARGIN;
  const shift = <T extends { x: number; y: number }>(entry: T) => ({
    ...entry,
    x: entry.x - left,
    y: entry.y - top,
  });
  const shifted = boxes.map(shift);
  const cores = shifted.filter(({ head, unit }) => head && !outside(unit));
  // Hat der größte Standort keinen Core-Switch, erklärt die Legende die Farben des nächsten
  const leaders = cores.filter(({ block }) => block === cores[0]?.block);
  const middle = leaders.find(({ block }) => block === 0) ?? shifted[0];
  return {
    width: Math.max(1, ...spots.map((spot) => spot.right)) - left + MARGIN,
    height: Math.max(1, ...spots.map((spot) => spot.bottom)) - top + MARGIN,
    origin: [-left, -top],
    start: middle ? [middle.x, middle.y] : [0, 0],
    boxes: new Map(shifted.map((box) => [box.unit.id, box])),
    frames: frames.map(shift),
    labels: labels.map(shift),
    internet: net && [net[0] - left, net[1] - top],
    sites: placed.map((block) => ({
      left: block.left - left,
      right: block.right - left,
      top: block.top - top,
      bottom: block.bottom - top,
      spine: block.spine - top,
      beside: block.beside - left,
      flat: block.flat,
      split: block.split,
      rails: block.rails,
    })),
    outer,
    leaders: leaders.map(({ unit }) => unit),
  };
}

// --- Leitungen ---------------------------------------------------------------------------------

/** Platz in einer Reihe von Spuren; ohne eigene die erste */
const slot = (rows: readonly string[] | undefined, key: string) =>
  Math.max(0, rows?.indexOf(key) ?? 0);
/** Um die Mitte verteilt, höchstens `most` auseinander und zusammen nicht breiter als `space` */
function spread(rows: readonly string[] | undefined, key: string, most: number, space: number) {
  const count = rows?.length ?? 1;
  const step = count > 1 ? Math.min(most, space / (count - 1)) : 0;
  return (slot(rows, key) - (count - 1) / 2) * step;
}

/** Sammelspur über oder unter der Mitte, je Gerät dort eine eigene */
function busOf({ spine, flat, split, rails }: Alley, col: string, key: string) {
  const down = halfNo(col) === 1;
  if (flat) {
    const buses = busesOf(rails);
    return split
      ? spine + spread(buses, key, LANE, 1e6)
      : spine - AIR.above - slot(buses, key) * LANE;
  }
  const lane = slot(down ? rails.down : rails.up, key);
  return spine + (down ? 1 : -1) * (busAt(rails.half, rails.rise[down ? 1 : 0]) + lane * LANE);
}

/** Spur links neben der Spalte */
const trackOf = ({ rails }: Alley, box: Box, key: string) =>
  box.x - box.w / 2 - AIR.near - slot(rails.left.get(box.col), key) * TRACK;
/** Spur rechts neben der Spalte */
const besideOf = ({ rails }: Alley, box: Box, key: string) =>
  box.x -
  box.w / 2 +
  (rails.wide.get(box.col) ?? box.w) +
  AIR.beside +
  slot(rails.right.get(box.col), key) * TRACK;
/** Höhe, auf der eine Leitung am Gerät ankommt */
const entryOf = ({ rails }: Alley, box: Box, key: string, right = false) =>
  box.y + spread(rails.ports.get(`${box.unit.id}${right ? "-rechts" : ""}`), key, 14, box.h - 12);
/** Stelle an der Kante eines Geräts in der Mitte; beide Reihen teilen sich die Plätze ihrer Spalte */
const pinOf = ({ rails }: Alley, box: Box, key: string) =>
  box.x + spread(rails.ports.get(box.col), key, 18, box.w - 40);
const gapOf = ({ spine, rails }: Alley, key: string) => spine + spread(rails.gap, key, LANE, 1e6);

/** Aus der Mitte auf die Sammelspur: das obere Gerät links hinaus, das untere rechts */
const exitOf = (box: Box) => box.x + (box.head?.upper ? -1 : 1) * outOf(box.unit);

const pathOf = (points: readonly Point[]) =>
  points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join("");

const pointsOf = (d: string) =>
  d
    .slice(1)
    .split("L")
    .map((part) => part.split(" ").map(Number) as [number, number]);

/** Dieselben Ecken, abgerundet: So ist zu sehen, welche Leitung abbiegt und welche kreuzt */
export function rounded(d: string, most = 8): string {
  // Erst doppelte Punkte weg, dann die auf gerader Strecke: Sonst fehlt am Ende ein Stück
  const all = pointsOf(d).filter(([x, y], index, every) => {
    const before = every[index - 1];
    return !before || before[0] !== x || before[1] !== y;
  });
  const points = all.filter(([x, y], index) => {
    const [before, after] = [all[index - 1], all[index + 1]];
    return !(
      before &&
      after &&
      ((before[0] === x && after[0] === x) || (before[1] === y && after[1] === y))
    );
  });
  return points
    .map(([x, y], index) => {
      const [before, after] = [points[index - 1], points[index + 1]];
      if (!before || !after) {
        return `${index === 0 ? "M" : "L"}${x} ${y}`;
      }
      const [one, two] = [before, after].map(([px, py]) => {
        const far = Math.hypot(px - x, py - y) || 1;
        const by = Math.min(most, far / 2) / far;
        return `${x + (px - x) * by} ${y + (py - y) * by}`;
      });
      return `L${one}Q${x} ${y} ${two}`;
    })
    .join("");
}

/** Zwischen zwei Geräten derselben Spalte oder zweier Spalten */
function sideways(a: Box, b: Box, site: Alley): Point[] {
  const key = trunkOf(a.unit, b.unit);
  if (a.col === b.col) {
    const near = Math.abs(a.y - b.y) <= (a.h + b.h) / 2 + ROW * HEADING + 24;
    if (near && Math.abs(a.x - b.x) < 30) {
      const x = Math.min(a.x, b.x);
      return [
        [x, a.y],
        [x, b.y],
      ];
    }
    const x = Math.max(besideOf(site, a, key), besideOf(site, b, key));
    const [from, to] = [entryOf(site, a, key, true), entryOf(site, b, key, true)];
    return [
      [a.x, from],
      [x, from],
      [x, to],
      [b.x, to],
    ];
  }
  if (throughMiddle(a.col, b.col)) {
    const y = gapOf(site, key);
    const way = (box: Box): Point[] => {
      const [x, own] = [trackOf(site, box, key), entryOf(site, box, key)];
      return [
        [box.x, own],
        [x, own],
        [x, y],
      ];
    };
    return [...way(a), ...way(b).reverse()];
  }
  const [low, high] = columnNo(a.col) < columnNo(b.col) ? [a, b] : [b, a];
  const track = trackOf(site, high, key);
  const [from, to] = [entryOf(site, low, key, true), entryOf(site, high, key)];
  if (halfNo(a.col) === halfNo(b.col) && columnNo(high.col) - columnNo(low.col) === 1) {
    return [
      [low.x, from],
      [track, from],
      [track, to],
      [high.x, to],
    ];
  }
  const out = besideOf(site, low, key);
  const bus = busOf(site, high.col, key);
  // Zur anderen Hälfte neben den Räumen der Mitte vorbei; ohne Mitte teilen sich beide die Gasse
  const own = busOf(site, low.col, key);
  const aside = site.beside + slot(site.rails.cross, key) * LANE;
  return [
    [low.x, from],
    [out, from],
    [out, own],
    ...(own === bus
      ? []
      : ([
          [aside, own],
          [aside, bus],
        ] as const)),
    [track, bus],
    [track, to],
    [high.x, to],
  ];
}

/** Aus der Mitte zu einem Gerät in einer Spalte */
function outward(head: Box, node: Box, site: Alley): Point[] {
  const key = seatOf(head.unit.id);
  const exit = exitOf(head);
  const bus = busOf(site, node.col, key);
  const track = trackOf(site, node, key);
  const y = entryOf(site, node, key);
  const at = head.y + (head.head?.upper ? -10 : 10);
  return [
    [head.x, at],
    [exit, at],
    [exit, bus],
    [track, bus],
    [track, y],
    [node.x, y],
  ];
}

/** Zwischen zwei Geräten in der Mitte: gerade, wenn keines dazwischensteht, sonst durch die Gasse */
function betweenHeads(drawing: NetDrawing, a: Box, b: Box, key: string): Point[] {
  const site = drawing.sites[a.block]!;
  const between = [...drawing.boxes.values()].some(
    (box) =>
      box.block === a.block &&
      Math.abs(box.y - a.y) < 30 &&
      box.x > Math.min(a.x, b.x) &&
      box.x < Math.max(a.x, b.x),
  );
  if (Math.abs(a.x - b.x) < 30) {
    const x = pinOf(site, a, key);
    return [
      [x, a.y],
      [x, b.y],
    ];
  }
  if (Math.abs(a.y - b.y) < 30 && !between) {
    const y = a.y + (a.head?.upper ? 8 : -8);
    return [
      [a.x, y],
      [b.x, y],
    ];
  }
  const y = gapOf(site, key);
  const [from, to] = [pinOf(site, a, key), pinOf(site, b, key)];
  return [
    [from, a.y],
    [from, y],
    [to, y],
    [to, b.y],
  ];
}

/** Vom Gerät hinaus neben seinen Standort: der größte nach rechts, die übrigen nach links */
function leave(drawing: NetDrawing, box: Box, key: string): Point[] {
  const site = drawing.sites[box.block]!;
  const out = AIR.outer + slot(drawing.outer, key) * LANE;
  const x = box.block === 0 ? site.right + out : site.left - out;
  if (box.head) {
    const lane = gapOf(site, key);
    const pin = pinOf(site, box, key);
    return [
      [pin, box.y],
      [pin, lane],
      [x, lane],
    ];
  }
  const own = entryOf(site, box, key);
  if (!site.rails.left.get(box.col)?.includes(key)) {
    return [
      [box.x, own],
      [x, own],
    ];
  }
  const bus = busOf(site, box.col, key);
  const track = trackOf(site, box, key);
  return [
    [box.x, own],
    [track, own],
    [track, bus],
    [x, bus],
  ];
}

/** Höhe, auf der zwischen zwei Stellen kein Standort im Weg steht, mit möglichst kurzem Umweg */
function freeY(drawing: NetDrawing, [x1, y1]: Point, [x2, y2]: Point, out: number): number {
  const [from, to] = [Math.min(x1, x2), Math.max(x1, x2)];
  const inWay: { top: number; bottom: number }[] = drawing.sites.filter(
    ({ left, right }) => right > from && left < to,
  );
  const [cx, cy] = drawing.internet ?? [-1e6, 0];
  if (cx + CLOUD.w / 2 > from && cx - CLOUD.w / 2 < to && x1 !== cx && x2 !== cx) {
    const [top, bottom] = [cy - CLOUD.h / 2, cy + CLOUD.h / 2];
    inWay.push({ top, bottom });
  }
  const gap = AIR.outer - 4 + out;
  const free = (y: number) =>
    inWay.every(({ top, bottom }) => y < top - AIR.pad || y > bottom + AIR.pad);
  // Fast gleich hohe Standorte gelten als gleich hoch: Sonst rücken Spuren aufeinander
  const near = drawing.outer.length * LANE + 10;
  const level = (y: number, side: "top" | "bottom", most: (...all: number[]) => number) =>
    most(
      y,
      ...drawing.sites.map((site) => site[side]).filter((other) => Math.abs(other - y) < near),
    );
  const even = inWay.flatMap(({ top, bottom }) => [
    level(top, "top", Math.min) - gap,
    level(bottom, "bottom", Math.max) + gap,
  ]);
  const own = inWay.flatMap(({ top, bottom }) => [top - gap, bottom + gap]);
  const found = [y1, y2, ...even].filter(free);
  const spots = found.length > 0 ? found : own.filter(free);
  const way = (y: number) => Math.abs(y - y1) + Math.abs(y - y2);
  return spots.reduce((best, y) => (way(y) < way(best) ? y : best), spots[0] ?? y1);
}

/** Zu einem anderen Standort: neben und zwischen den übrigen hindurch */
function across(drawing: NetDrawing, a: Box, b: Box, key: string): Point[] {
  const [from, to] = [leave(drawing, a, key), leave(drawing, b, key)];
  const [one, two] = [from.at(-1)!, to.at(-1)!];
  const y = freeY(drawing, one, two, slot(drawing.outer, key) * LANE);
  return [...from, [one[0], y], [two[0], y], ...to.reverse()];
}

/** Weg einer Leitung als Pfad für SVG; die Enden liegen unter den Geräten */
export function wayOf(drawing: NetDrawing, link: NetLink): string {
  const a = drawing.boxes.get(link.a);
  const b = drawing.boxes.get(link.b);
  if (!a || !b) {
    return "";
  }
  const key = linkKey(link.id);
  if (a.block !== b.block) {
    return pathOf(across(drawing, a, b, key));
  }
  if (a.head && b.head) {
    return pathOf(betweenHeads(drawing, a, b, key));
  }
  const site = drawing.sites[a.block]!;
  if (a.head) {
    return pathOf(outward(a, b, site));
  }
  return pathOf(b.head ? outward(b, a, site) : sideways(a, b, site));
}

/** So breit ist die Unterseite der Wolke, an der die Leitungen ankommen */
const CLOUD_WIDTH = 100;
/** Von der Firewall zum Internet; `index`: die wievielte ihrer Leitungen */
export function gateWay(drawing: NetDrawing, gate: Box, index = 0): string {
  const cloud = drawing.internet ?? [0, 0];
  const way = leave(drawing, gate, exitKey(index));
  const [x, y] = way.at(-1)!;
  const free = freeY(drawing, [x, y], cloud, index * LANE);
  // Mehrere kommen nebeneinander an, um die Mitte verteilt
  const count = drawing.outer.filter(isExit).length;
  const step = Math.min(LANE, CLOUD_WIDTH / count);
  const at = cloud[0] + (index - (count - 1) / 2) * step;
  return pathOf([...way, [x, free], [at, free], [at, cloud[1]]]);
}

/** Tunnel derselben Firewall teilen sich eine Spur: zuerst die mit den meisten */
export function hubsOf(tunnels: readonly NetTunnel[]): Map<NetTunnel, number> {
  const lanes = new Map<NetTunnel, number>();
  const ways = [...new Set(tunnels.map(({ way }) => way))];
  for (const way of ways) {
    const from = Math.max(-1, ...lanes.values()) + 1;
    hubsIn(
      tunnels.filter((tunnel) => tunnel.way === way),
      from,
      lanes,
    );
  }
  return lanes;
}
function hubsIn(tunnels: readonly NetTunnel[], from: number, lanes: Map<NetTunnel, number>) {
  let left = [...tunnels];
  for (let lane = from; left.length > 0; lane += 1) {
    const count = new Map<number, number>();
    for (const id of left.flatMap(({ a, b }) => [a, b])) {
      count.set(id, (count.get(id) ?? 0) + 1);
    }
    const [hub] = [...count].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
    for (const tunnel of left.filter(({ a, b }) => a === hub || b === hub)) {
      lanes.set(tunnel, lane);
    }
    left = left.filter(({ a, b }) => a !== hub && b !== hub);
  }
}

/** VPN-Tunnel, gestrichelt neben der Leitung zum Internet her und um fremde Standorte herum */
export function tunnelWay(drawing: NetDrawing, tunnel: NetTunnel, hub: number): string {
  const [a, b] = [drawing.boxes.get(tunnel.a), drawing.boxes.get(tunnel.b)];
  if (!a || !b) {
    return "";
  }
  const key = tunnelKey(hub);
  return pathOf(
    a.block === b.block && a.head && b.head
      ? betweenHeads(drawing, a, b, key)
      : a.block === b.block
        ? // Zwei Wege zwischen denselben Firewalls lägen sonst aufeinander
          sideways(a, b, drawing.sites[a.block]!).map(([x, y]) =>
            tunnel.way === "eigen" ? [x + 6, y + 6] : [x, y],
          )
        : across(drawing, a, b, key),
  );
}

/** Steht zwischen zwei Geräten ein anderes, oder stehen sie versetzt? */
function apart(drawing: NetDrawing, a: Box, b: Box): boolean {
  if (Math.abs(a.x - b.x) > 1 && Math.abs(a.y - b.y) > 1) {
    return true;
  }
  return [...drawing.boxes.values()].some(
    (box) =>
      box !== a &&
      box !== b &&
      box.x + box.w / 2 > Math.min(a.x, b.x) &&
      box.x - box.w / 2 < Math.max(a.x, b.x) &&
      box.y + box.h / 2 > Math.min(a.y, b.y) &&
      box.y - box.h / 2 < Math.max(a.y, b.y),
  );
}

/** Zwischen zwei Mitgliedern eines HA-Verbunds; `label`: Platz für das Schild „HA“ */
export function haWay(drawing: NetDrawing, { a, b }: HaPair): { d: string; label: Point } | null {
  const [from, to] = [drawing.boxes.get(a), drawing.boxes.get(b)];
  if (!from || !to) {
    return null;
  }
  if (!apart(drawing, from, to)) {
    const shift =
      from.head && from.x === to.x
        ? pinOf(drawing.sites[from.block]!, from, haKey({ a, b })) - from.x
        : 0;
    return {
      d: pathOf([
        [from.x + shift, from.y],
        [to.x + shift, to.y],
      ]),
      // In den Spalten ist zwischen beiden kaum Platz: dort rechts neben der Schrift
      label: [(from.x + to.x) / 2 + shift + (from.head ? 0 : 50), (from.y + to.y) / 2],
    };
  }
  const points =
    from.block !== to.block
      ? across(drawing, from, to, haKey({ a, b }))
      : from.head && to.head
        ? betweenHeads(drawing, from, to, haKey({ a, b }))
        : sideways(from, to, drawing.sites[from.block]!);
  // Schild auf der längsten Strecke, sie liegt neben den Geräten
  const parts = points.slice(1).map((end, index) => [points[index]!, end] as const);
  const long = ([[x1, y1], [x2, y2]]: readonly [Point, Point]) =>
    Math.abs(x1 - x2) + Math.abs(y1 - y2);
  const [one, two] = parts.reduce((best, part) => (long(part) > long(best) ? part : best));
  return { d: pathOf(points), label: [(one[0] + two[0]) / 2, (one[1] + two[1]) / 2] };
}

/** Farbe einer Leitung im Netzplan: der Core-Switch, an dem sie hängt; null: keiner */
export function laneOf(drawing: NetDrawing, link: NetLink): number | null {
  const ends = [drawing.boxes.get(link.a), drawing.boxes.get(link.b)];
  if (link.across || ends[0]?.block !== ends[1]?.block) {
    return null;
  }
  const head = ends.find((box) => box?.head && !outside(box.unit));
  return head?.head ? head.head.lane % 3 : null;
}

/** Zwei Switches in Reihe, keiner davon in der Mitte des Blocks */
export function isRow(drawing: NetDrawing, link: NetLink): boolean {
  const [a, b] = [drawing.boxes.get(link.a), drawing.boxes.get(link.b)];
  return (
    a?.head === null && b?.head === null && a.block === b.block && !drawing.sites[a.block]!.flat
  );
}

/** Ausschnitt, in dem alle Geräte eines Raums stehen */
export function roomArea(drawing: NetDrawing, units: readonly NetUnit[]): Area | null {
  const areas = units.flatMap(({ id }) => {
    const box = drawing.boxes.get(id);
    return box ? [areaOf(box)] : [];
  });
  return areas.length > 0
    ? {
        left: Math.min(...areas.map(({ left }) => left)),
        right: Math.max(...areas.map(({ right }) => right)),
        top: Math.min(...areas.map(({ top }) => top)),
        bottom: Math.max(...areas.map(({ bottom }) => bottom)),
      }
    : null;
}

export const areaOf = (box: Box): Area => ({
  left: box.x - box.w / 2 - 40,
  right: box.x + box.w / 2 + 40,
  top: box.y - box.h / 2 - 30,
  bottom: box.y + box.h / 2 + 30,
});

/** Geschätzte Breite in Schriftgrößen: Großbuchstaben brauchen mehr Platz als kleine */
const broad = (text: string) =>
  [...text].reduce(
    (sum, sign) =>
      sum +
      (/[MWmw@%]/.test(sign)
        ? 0.92
        : /[A-ZÄÖÜ]/.test(sign)
          ? 0.7
          : /[.,:;|!'iIjl ]/.test(sign)
            ? 0.32
            : /[-ftr()/]/.test(sign)
              ? 0.42
              : 0.6),
    0,
  );

/** Name in der Mitte so weit gekürzt, dass er bei Schriftgröße `size` in `room` passt */
export function fittedName(name: string, room: number, size: number): string {
  for (let most = name.length; most > 5; most -= 1) {
    const text = shortName(name, most);
    if (broad(text) * size <= room) {
      return text;
    }
  }
  return shortName(name, 5);
}

/** Name, der in das Kästchen passt; Anfang und Ende bleiben, sie unterscheiden die Geräte */
export function shortName(name: string, most: number): string {
  if (name.length <= most) {
    return name;
  }
  const end = Math.ceil((most - 1) / 2);
  return `${name.slice(0, most - 1 - end)}…${name.slice(-end)}`;
}

/** Nächstes Gerät in dieser Richtung, für die Pfeiltasten */
export function neighborOf(drawing: NetDrawing, id: number, [dx, dy]: Point): Box | null {
  const from = drawing.boxes.get(id);
  if (!from) {
    return null;
  }
  let best: Box | null = null;
  let least = Infinity;
  for (const box of drawing.boxes.values()) {
    const [x, y] = [box.x - from.x, box.y - from.y];
    const along = x * dx + y * dy;
    const aside = Math.abs(x * dy) + Math.abs(y * dx);
    if (box !== from && along > 4 && along + aside * 3 < least) {
      least = along + aside * 3;
      best = box;
    }
  }
  return best;
}
