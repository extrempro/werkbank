import type { Area } from "./cableCamera";
import {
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
}
/** Ränder eines Standorts, an denen fremde Leitungen vorbeilaufen */
export interface Alley {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Höhe der Gasse zwischen den beiden Reihen in der Mitte */
  spine: number;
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
  /** Halbe Höhe der Gasse */
  half: number;
  /** Gerät → was an seiner Seite bzw. Kante hinausgeht */
  ports: ReadonlyMap<string, readonly string[]>;
}
export interface Label {
  x: number;
  y: number;
  text: string;
  /** Name des Standorts statt eines Raums */
  site?: boolean;
  /** Raum, dessen Ausfall ein Klick zeigt */
  room?: number;
  /** kleiner darunter: Abschnitt oder Standort */
  small?: boolean;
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
const HEAD = 312;
/** Abstand der Zeilen */
const ROW = 48;
/** Schrift über jedem Raum, in Zeilen */
const HEADING = 0.56;
const BLOCK_GAP = 96;
const CLOUD = { w: 132, h: 64 };
const MARGIN = 24;
/** Kleinste halbe Höhe der Gasse zwischen den beiden Reihen in der Mitte */
const HALF = 22;
/** Abstand zweier Spuren: neben einer Spalte, sonst */
const TRACK = 18;
const LANE = 18;
/** Raum in der Mitte: Rand neben den Geräten und Platz für seinen Namen */
const HOME = { side: 20, name: 42, edge: 12 };
/** Sammelspuren beginnen hinter den Räumen in der Mitte */
const busAt = (half: number) => half + WALL.h + HOME.name + 12;
const heightIn = (unit: NetUnit) => (unit.kind === "switch" ? ROW : WALL.h + 20);

const outside = (unit: NetUnit) => unit.kind !== "switch";

interface Room {
  id: number;
  name: string;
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

/** Räume auf Spalten verteilen; ein großer Raum bekommt mehrere */
function columnsOf(rooms: readonly Room[], rows: number): Room[][] {
  const columns: Room[][] = [];
  let used = Infinity;
  for (const { id, name, units } of rooms) {
    for (let at = 0; at < units.length; at += rows) {
      const part = units.slice(at, at + rows);
      if (used + part.length + HEADING > rows + HEADING) {
        columns.push([]);
        used = 0;
      }
      columns.at(-1)?.push({ id, name: at === 0 ? name : `${name}, weiter`, units: part });
      used += part.length + HEADING;
    }
  }
  return columns;
}

function sectionsOf(
  units: readonly NetUnit[],
  parent: ReadonlyMap<number, number>,
  least: number,
): Section[] {
  const sections = new Map<string, Map<number, Room>>();
  for (const unit of units) {
    const name = unit.room?.section ?? "";
    const rooms = sections.get(name) ?? new Map<number, Room>();
    const room = rooms.get(unit.room?.id ?? 0) ?? {
      id: unit.room?.id ?? 0,
      name: unit.room?.name ?? "Ohne Raum",
      units: [],
    };
    room.units.push(unit);
    rooms.set(unit.room?.id ?? 0, room);
    sections.set(name, rooms);
  }
  const rows = Math.max(least, Math.min(9, Math.ceil(Math.sqrt(units.length / 1.5))));
  return [...sections].map(([name, rooms]) => ({
    name,
    columns: columnsOf(
      [...rooms.values()].map((room) => ({
        ...room,
        units: [
          ...paired(room.units.filter(outside)),
          ...chained(
            room.units.filter((unit) => !outside(unit)),
            parent,
          ),
        ],
      })),
      rows,
    ),
  }));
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
  boxes: Box[];
  frames: Frame[];
  labels: Label[];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const sizeOf = (unit: NetUnit) => (outside(unit) ? WALL : unit.core ? CORE : NODE);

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
    return { homes, seats, columns: from + Math.ceil(walls.length / 2) };
  }
  let base = 0;
  for (let index = 0; index < homes.length; index += 2) {
    const two = homes.slice(index, index + 2);
    const low = Math.max(...two.map(({ units }) => units.filter((unit) => !outside(unit)).length));
    const anchors = [...new Set(two.flatMap(({ units }) => units.filter(outside).map(anchorOf)))];
    let most = low;
    two.forEach((home, row) => {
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
    base += most;
  }
  return { homes, seats, columns: base };
}

/** Kasten eines Raums in der Mitte. Der Name steht außen: Zwischen den Reihen laufen Leitungen. */
function homeFrame({ room }: Home, spots: readonly Box[], under: string, half: number) {
  const left = Math.min(...spots.map(({ x, w }) => x - w / 2));
  const right = Math.max(...spots.map(({ x, w }) => x + w / 2));
  const ups = spots.some(({ head }) => head?.upper);
  const lows = spots.some(({ head }) => !head?.upper);
  const far = half + WALL.h;
  const top = ups ? -far - HOME.name : half - 8;
  const bottom = lows ? far + (ups ? HOME.edge : HOME.name) : -half + 8;
  const frame: Frame = {
    x: left - HOME.side,
    y: top,
    w: right - left + 2 * HOME.side,
    h: bottom - top,
    title: "",
    below: false,
  };
  const y = ups ? top + 18 : far + 21;
  const names: Label[] = [
    { x: left, y, text: room?.name ?? "Ohne Raum", room: room?.id },
    { x: left, y: y + 16, text: under, small: true },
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
      const [low, high, last, first] =
        columnNo(one.col) < columnNo(two.col) ? [a, b, one, two] : [b, a, two, one];
      left.add(first.col, lane);
      ports.add(`${low.id}-rechts`, lane);
      ports.add(`${high.id}`, lane);
      if (halfNo(one.col) !== halfNo(two.col) || columnNo(first.col) - columnNo(last.col) > 1) {
        right.add(last.col, lane);
        lanes.add(busOf(first.col), lane);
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
    half: Math.max(HALF, ((gap.length - 1) * LANE) / 2 + 14),
    ports: pins,
  };
}
const kindOf = (key: string) => (key === "netz" ? 0 : key.startsWith("vpn") ? 1 : 2);
const rankIn = (order: readonly string[], key: string) => {
  const at = order.indexOf(key);
  return at < 0 ? order.length : at;
};
/** Ohne Mitte: alle Sammelspuren eines Standorts */
const busesOf = ({ up, down }: Rails) => [...new Set([...up, ...down])];
/** Platz neben einer Spalte */
const roomLeft = (rails: Rails, col: string) =>
  30 + Math.max(0, (rails.left.get(col)?.length ?? 0) - 1) * TRACK;
const roomRight = (rails: Rails, col: string) => 4 + (rails.right.get(col)?.length ?? 0) * TRACK;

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
  const rest = units.filter((unit) => !heads.includes(unit)).sort((a, b) => rank(a) - rank(b));
  const sections = sectionsOf(rest, parent, flat ? 9 : 6);
  const halves = halvesOf(sections);
  const split = flat && halves[0].length > 0;
  const boxes: Box[] = [];
  const frames: Frame[] = [];
  const labels: Label[] = [];

  const { homes, seats, columns: across } = seatsOf(cores, walls);
  const spine = across * HEAD + 2 * HOME.side;
  const titleOf = (section: Section) => (sections.length > 1 ? section.name || "Ohne Raum" : site);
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
  const seatBy = new Map([...seats.values()].flat().map((seat) => [seat.unit.id, seat]));
  const straight = (a: NetUnit, b: NetUnit) => {
    const [one, two] = [seatBy.get(a.id)!, seatBy.get(b.id)!];
    return (
      one.column === two.column ||
      (one.upper === two.upper &&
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
  );
  const { half: gasse } = rails;
  const wideOf = (column: readonly Room[]) => {
    const col = colOf.get(column)!;
    return roomLeft(rails, col) + rails.wide.get(col)! + roomRight(rails, col);
  };
  // Der Name steht im Rahmen: Auch neben einer einzelnen Spalte soll er hineinpassen
  const frameOf = (section: Section) =>
    Math.max(
      section.columns.reduce((sum, column) => sum + wideOf(column), 12),
      titleOf(section).length * 9 + 28,
    );
  const widthOf = (half: readonly Section[]) =>
    half.reduce((sum, section) => sum + frameOf(section) + 22, -22);
  const width = Math.max(flat ? 0 : spine, ...halves.map(widthOf));
  const start = (width - across * HEAD) / 2;
  const under = (home: Home) => (sections.length > 1 ? home.room?.section || site : site);
  for (const home of homes) {
    const spots = seats.get(home)!.map(({ unit, column, upper }): Box => {
      const size = sizeOf(unit);
      const at = mirror ? across - 1 - column : column;
      const lane = cores.includes(unit) ? cores.indexOf(unit) : cores.length + walls.indexOf(unit);
      const y = (upper ? -1 : 1) * (gasse + size.h / 2);
      return {
        unit,
        col: `m-${column}`,
        x: start + at * HEAD + HEAD / 2,
        y,
        ...size,
        head: { lane, upper },
        block: number,
      };
    });
    const { frame, names } = homeFrame(home, spots, under(home), gasse);
    boxes.push(...spots);
    frames.push(frame);
    labels.push(...names);
  }

  halves.forEach((half, index) => {
    const down = index === 1;
    const lanes = (down ? rails.down : rails.up).length;
    // Ohne Mitte teilen sich beide Hälften eine Gasse, ohne obere Hälfte liegen die Spuren darüber
    const edge = !flat
      ? busAt(gasse) + 2 + lanes * LANE
      : split
        ? 16 + (Math.max(0, busesOf(rails).length - 1) * LANE) / 2
        : 0;
    let x = (width - widthOf(half)) / 2;
    const rows = Math.max(
      0,
      ...half.flatMap((section) => section.columns.map((column) => tall(column))),
    );
    const height = rows + 44;
    for (const section of half) {
      const frame = frameOf(section);
      const y = down ? edge : -edge - height;
      frames.push({ x, y, w: frame, h: height, title: titleOf(section), below: down });
      let from = x + 6;
      for (const column of section.columns) {
        const col = colOf.get(column)!;
        from += roomLeft(rails, col);
        let cy = down ? edge + 10 : -edge - 8 - tall(column);
        for (const room of column) {
          labels.push({
            x: from,
            y: cy + HEADING * ROW - 6,
            text: room.name,
            room: room.id || undefined,
          });
          cy += HEADING * ROW;
          for (const unit of room.units) {
            const size = outside(unit) ? WALL : NODE;
            const at = { x: from + size.w / 2, y: cy + heightIn(unit) / 2 };
            boxes.push({ unit, col, ...at, ...size, head: null, block: number });
            cy += heightIn(unit);
          }
        }
        from += rails.wide.get(col)! + roomRight(rails, col);
      }
      x += frame + 22;
    }
  });
  if (sections.length > 1 && site) {
    const top = Math.min(...frames.map((frame) => frame.y));
    labels.push({ x: 4, y: top - 12, text: site, site: true });
  }
  const ys = [
    ...boxes.flatMap(({ y, h }) => [y - h / 2, y + h / 2]),
    ...frames.flatMap(({ y, h }) => [y, y + h]),
    ...labels.map(({ y }) => y - 14),
    // Ohne Mitte laufen die Sammelspuren über dem Standort
    ...(flat && !split ? [-8 - busesOf(rails).length * LANE] : []),
  ];
  return {
    rails,
    boxes,
    frames,
    labels,
    flat,
    split,
    spine: 0,
    left: 0,
    right: width,
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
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
  const beside = 26 + outer * LANE;
  const gap = Math.max(BLOCK_GAP, beside + 10);
  let x = main.right + (cloud ? CLOUD.w + beside : 0) + gap;
  const net: Point | null = cloud ? [main.right + beside + CLOUD.w / 2, -86] : null;
  const room = Math.max(main.bottom - main.top, 800);
  let stack: Block[] = [];
  const between = 30 + 2 * outer * LANE;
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

/** Oben im Plan und eine Firewall: Dort nimmt der Plan den Weg ins Internet an */
export const isGate = (unit: NetUnit) => unit.kind === "firewall" && unit.depth === 0;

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
  for (const unit of units.filter(isGate)) {
    wires.push({ a: unit, b: null, key: "netz" });
    outer[0] = "netz";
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
    ...[...drawing.boxes.values()]
      .filter(({ unit }) => isGate(unit))
      .map((box) => gateWay(drawing, box)),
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
          left: block.left - 24 - outer.length * LANE,
          right: block.right + 24 + outer.length * LANE,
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
    return split ? spine + spread(buses, key, LANE, 1e6) : spine - 12 - slot(buses, key) * LANE;
  }
  const lane = slot(down ? rails.down : rails.up, key);
  return spine + (down ? 1 : -1) * (busAt(rails.half) + lane * LANE);
}

/** Spur links neben der Spalte */
const trackOf = ({ rails }: Alley, box: Box, key: string) =>
  box.x - box.w / 2 - 14 - slot(rails.left.get(box.col), key) * TRACK;
/** Spur rechts neben der Spalte */
const besideOf = ({ rails }: Alley, box: Box, key: string) =>
  box.x -
  box.w / 2 +
  (rails.wide.get(box.col) ?? box.w) +
  10 +
  slot(rails.right.get(box.col), key) * TRACK;
/** Höhe, auf der eine Leitung am Gerät ankommt */
const entryOf = ({ rails }: Alley, box: Box, key: string, right = false) =>
  box.y + spread(rails.ports.get(`${box.unit.id}${right ? "-rechts" : ""}`), key, 14, box.h - 12);
/** Stelle an der Kante eines Geräts in der Mitte; beide Reihen teilen sich die Plätze ihrer Spalte */
const pinOf = ({ rails }: Alley, box: Box, key: string) =>
  box.x + spread(rails.ports.get(box.col), key, 18, box.w - 40);
const gapOf = ({ spine, rails }: Alley, key: string) => spine + spread(rails.gap, key, LANE, 1e6);

/** Aus der Mitte auf die Sammelspur: das obere Gerät links hinaus, das untere rechts */
const exitOf = (box: Box) => {
  const side = box.head?.upper ? -1 : 1;
  return box.x + side * (box.w / 2 + 14);
};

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
  return [
    [low.x, from],
    [out, from],
    [out, bus],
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
      box.head &&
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
  const out = 16 + slot(drawing.outer, key) * LANE;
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
  const gap = 12 + out;
  const spots = [y1, y2, ...inWay.flatMap(({ top, bottom }) => [top - gap, bottom + gap])].filter(
    (y) => inWay.every(({ top, bottom }) => y < top - 6 || y > bottom + 6),
  );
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

/** Von der Firewall zum Internet */
export function gateWay(drawing: NetDrawing, gate: Box): string {
  const cloud = drawing.internet ?? [0, 0];
  const way = leave(drawing, gate, "netz");
  const [x, y] = way.at(-1)!;
  const free = freeY(drawing, [x, y], cloud, 0);
  return pathOf([...way, [x, free], [cloud[0], free], cloud]);
}

/** Tunnel derselben Firewall teilen sich eine Spur: zuerst die mit den meisten */
export function hubsOf(tunnels: readonly NetTunnel[]): Map<NetTunnel, number> {
  const lanes = new Map<NetTunnel, number>();
  let left = [...tunnels];
  for (let lane = 0; left.length > 0; lane += 1) {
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
  return lanes;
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
        ? sideways(a, b, drawing.sites[a.block]!)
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
