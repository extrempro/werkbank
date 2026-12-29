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
  /** Core-Switches des größten Blocks, der welche hat, in der Reihenfolge ihrer Farben */
  leaders: NetUnit[];
}

export const NODE = { w: 138, h: 34 };
const CORE = { w: 164, h: 46 };
const WALL = { w: 164, h: 52 };
/** Abstand der Spalten und Zeilen */
const COLUMN = 176;
const ROW = 42;
/** Schrift über jedem Raum, in Zeilen */
const HEADING = 0.6;
const BLOCK_GAP = 96;
const CLOUD = { w: 132, h: 64 };
const MARGIN = 24;
/** Halbe Höhe der Gasse zwischen den beiden Reihen in der Mitte */
const HALF = 22;
/** Raum in der Mitte: Rand neben den Geräten und Platz für seinen Namen */
const HOME = { side: 20, name: 42, edge: 12 };
/** Sammelspuren beginnen hinter den Räumen in der Mitte */
const BUS = HALF + WALL.h + HOME.name + 10;
const heightIn = (unit: NetUnit) => (unit.kind === "switch" ? ROW : WALL.h + 10);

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
  flat: boolean;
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
function homeFrame({ room }: Home, spots: readonly Box[], under: string) {
  const left = Math.min(...spots.map(({ x, w }) => x - w / 2));
  const right = Math.max(...spots.map(({ x, w }) => x + w / 2));
  const ups = spots.some(({ head }) => head?.upper);
  const lows = spots.some(({ head }) => !head?.upper);
  const far = HALF + WALL.h;
  const top = ups ? -far - HOME.name : HALF - 8;
  const bottom = lows ? far + (ups ? HOME.edge : HOME.name) : -HALF + 8;
  const frame: Frame = {
    x: left - HOME.side,
    y: top,
    w: right - left + 2 * HOME.side,
    h: bottom - top,
    title: "",
    below: false,
  };
  const y = ups ? top + 18 : far + 18;
  const names: Label[] = [
    { x: left, y, text: room?.name ?? "Ohne Raum", room: room?.id },
    { x: left, y: y + 16, text: under, small: true },
  ];
  return { frame, names };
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
  const boxes: Box[] = [];
  const frames: Frame[] = [];
  const labels: Label[] = [];

  const { homes, seats, columns: across } = seatsOf(cores, walls);
  const spine = across * 210 + 2 * HOME.side;
  const titleOf = (section: Section) => (sections.length > 1 ? section.name || "Ohne Raum" : site);
  const wideOf = (column: readonly Room[]) =>
    column.some((room) => room.units.some(outside)) ? COLUMN + WALL.w - NODE.w : COLUMN;
  // Der Name steht im Rahmen: Auch neben einer einzelnen Spalte soll er hineinpassen
  const frameOf = (section: Section) =>
    Math.max(
      section.columns.reduce((sum, column) => sum + wideOf(column), 18),
      titleOf(section).length * 9 + 28,
    );
  const widthOf = (half: readonly Section[]) =>
    half.reduce((sum, section) => sum + frameOf(section) + 22, -22);
  const width = Math.max(flat ? 0 : spine, ...halves.map(widthOf));
  const start = (width - across * 210) / 2;
  const under = (home: Home) => (sections.length > 1 ? home.room?.section || site : site);
  for (const home of homes) {
    const spots = seats.get(home)!.map(({ unit, column, upper }): Box => {
      const size = sizeOf(unit);
      const at = mirror ? across - 1 - column : column;
      const lane = cores.includes(unit) ? cores.indexOf(unit) : cores.length + walls.indexOf(unit);
      const y = (upper ? -1 : 1) * (HALF + size.h / 2);
      return { unit, x: start + at * 210 + 105, y, ...size, head: { lane, upper }, block: number };
    });
    const { frame, names } = homeFrame(home, spots, under(home));
    boxes.push(...spots);
    frames.push(frame);
    labels.push(...names);
  }

  const edge = flat ? (halves[0].length > 0 ? 16 : 0) : BUS + 6 + heads.length * 8;
  halves.forEach((half, index) => {
    const down = index === 1;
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
      let from = x + 32;
      for (const column of section.columns) {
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
            boxes.push({ unit, ...at, ...size, head: null, block: number });
            cy += heightIn(unit);
          }
        }
        from += wideOf(column);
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
  ];
  return {
    boxes,
    frames,
    labels,
    flat,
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
    flat: rest.flat,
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
): { placed: Block[]; net: Point | null } {
  const [main, ...others] = blocks;
  if (!main) {
    return { placed: [], net: null };
  }
  const placed = [main];
  let x = main.right + (cloud ? CLOUD.w + BLOCK_GAP : 0) + BLOCK_GAP;
  const net: Point | null = cloud ? [main.right + 40 + CLOUD.w / 2, -86] : null;
  const room = Math.max(main.bottom - main.top, 800);
  let stack: Block[] = [];
  const height = (block: Block) => block.bottom - block.top + 56;
  const flush = () => {
    let y = -stack.reduce((sum, block) => sum + height(block), -56) / 2;
    for (const block of stack) {
      placed.push(moved(block, x, y - block.top));
      y += height(block);
    }
    x += Math.max(0, ...stack.map((block) => block.right)) + BLOCK_GAP;
    stack = [];
  };
  for (const block of others) {
    const used = stack.reduce((sum, entry) => sum + height(entry), 0);
    if (stack.length > 0 && used + height(block) > room) {
      flush();
    }
    stack.push(block);
  }
  flush();
  return { placed, net };
}

/** Oben im Plan und eine Firewall: Dort nimmt der Plan den Weg ins Internet an */
export const isGate = (unit: NetUnit) => unit.kind === "firewall" && unit.depth === 0;

/** Der ganze Plan. Bleibt trotz der Länge zusammen: Am Ende rückt alles um denselben Rand. */
export function drawingOf({ units, links }: Topology, moves: Moves = {}): NetDrawing {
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
  const { placed, net } = arranged(
    groups.map((group, index) =>
      blockOf(group, parent, index, group[0]?.room?.site ?? "Ohne Raum", index > 0),
    ),
    cloud,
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
    ...placed.map((block) => ({
      left: block.left - 30,
      right: block.right + 30,
      top: block.top - 30,
      bottom: block.bottom + 30,
    })),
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
    })),
    leaders: leaders.map(({ unit }) => unit),
  };
}

// --- Leitungen ---------------------------------------------------------------------------------

/** Sammelspur über oder unter der Mitte, je Gerät dort eine eigene */
const busOf = ({ spine, flat }: Alley, y: number, lane: number) =>
  flat ? spine - 8 + lane : spine + (y < spine ? -1 : 1) * (BUS + lane * 8);

/** Spur links neben der Spalte */
const trackOf = (box: Box, lane: number) => box.x - box.w / 2 - 8 - (lane % 3) * 6;

/** Aus der Mitte auf die Sammelspur: das obere Gerät links hinaus, das untere rechts */
const exitOf = (box: Box) => {
  const side = box.head?.upper ? -1 : 1;
  return box.x + side * (box.w / 2 + 14);
};

const pathOf = (points: readonly Point[]) =>
  points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join("");

/** Zwischen zwei Geräten derselben Spalte oder zweier Spalten */
function sideways(a: Box, b: Box, site: Alley): Point[] {
  // Eine Firewall ist breiter: Rechts an ihr vorbei geht es in ihrer ganzen Spalte
  const beside = (box: Box) => box.x - box.w / 2 + (site.flat ? WALL.w : box.w) + 5;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  if (Math.abs(dx) < 30) {
    if (Math.abs(dy) <= ROW * (1 + HEADING) + 1) {
      const x = Math.min(a.x, b.x);
      return [
        [x, a.y],
        [x, b.y],
      ];
    }
    const x = Math.max(beside(a), beside(b));
    return [
      [a.x, a.y],
      [x, a.y],
      [x, b.y],
      [b.x, b.y],
    ];
  }
  const side = dx > 0 ? 1 : -1;
  if (Math.abs(dx) <= COLUMN * 1.1) {
    const x = side > 0 ? b.x - b.w / 2 - 5 : beside(b);
    return [
      [a.x, a.y],
      [x, a.y],
      [x, b.y],
      [b.x, b.y],
    ];
  }
  const [from, to] = [beside(a), b.x - b.w / 2 - 4];
  const bus = busOf(site, b.y, -1);
  return [
    [a.x, a.y],
    [from, a.y],
    [from, bus],
    [to, bus],
    [to, b.y],
    [b.x, b.y],
  ];
}

/** Aus der Mitte zu einem Gerät in einer Spalte */
function outward(head: Box, node: Box, site: Alley): Point[] {
  const lane = head.head?.lane ?? 0;
  const exit = exitOf(head);
  const bus = busOf(site, node.y, lane);
  const track = trackOf(node, lane);
  const y = node.y + ((lane % 3) - 1) * 7;
  return [
    [head.x, head.y],
    [exit, head.y],
    [exit, bus],
    [track, bus],
    [track, y],
    [node.x, y],
  ];
}

const LANES = { internet: -15, vpn: -6, cable: 6 };

/** Zwischen zwei Geräten in der Mitte: gerade, wenn keines dazwischensteht, sonst durch die Gasse */
function betweenHeads(drawing: NetDrawing, a: Box, b: Box): Point[] {
  const { spine } = drawing.sites[a.block]!;
  const between = [...drawing.boxes.values()].some(
    (box) =>
      box.block === a.block &&
      box.head &&
      Math.abs(box.y - a.y) < 30 &&
      box.x > Math.min(a.x, b.x) &&
      box.x < Math.max(a.x, b.x),
  );
  if (Math.abs(a.x - b.x) < 30 || (Math.abs(a.y - b.y) < 30 && !between)) {
    return [
      [a.x, a.y],
      [b.x, Math.abs(a.x - b.x) < 30 ? b.y : a.y],
    ];
  }
  const [one, two] = [a.head!.lane, b.head!.lane];
  const y = spine + LANES.cable + ((one + two) % 3) * 6;
  const [from, to] = [a.x - 60 + (two % 5) * 9, b.x - 60 + (one % 5) * 9];
  return [
    [from, a.y],
    [from, y],
    [to, y],
    [to, b.y],
  ];
}

interface Lane {
  /** Höhe in der Gasse der Mitte */
  y: number;
  /** Platz an der Kante des Geräts */
  aside: number;
  /** Spur neben dem Standort */
  out: number;
}

/** Vom Gerät hinaus neben seinen Standort: der größte nach rechts, die übrigen nach links */
function leave(drawing: NetDrawing, box: Box, { y, aside, out }: Lane): Point[] {
  const site = drawing.sites[box.block]!;
  const x = box.block === 0 ? site.right + 12 + out : site.left - 12 - out;
  if (box.head) {
    const lane = site.spine + y;
    return [
      [box.x + aside, box.y],
      [box.x + aside, lane],
      [x, lane],
    ];
  }
  const own = box.y + (outside(box.unit) ? aside / 4 : 0);
  const free = ![...drawing.boxes.values()].some(
    (other) =>
      other.block === box.block &&
      Math.abs(other.y - own) < other.h / 2 + 2 &&
      (box.block === 0 ? other.x > box.x : other.x < box.x),
  );
  if (free) {
    return [
      [box.x, own],
      [x, own],
    ];
  }
  const bus = busOf(site, box.y, -1);
  const track = box.x - box.w / 2 - 4;
  return [
    [box.x, box.y],
    [track, box.y],
    [track, bus],
    [x, bus],
  ];
}

/** Höhe, auf der zwischen zwei Stellen kein Standort im Weg steht, mit möglichst kurzem Umweg */
function freeY(drawing: NetDrawing, [x1, y1]: Point, [x2, y2]: Point, out: number): number {
  const [from, to] = [Math.min(x1, x2), Math.max(x1, x2)];
  const inWay = drawing.sites.filter(({ left, right }) => right > from && left < to);
  const [cx, cy] = drawing.internet ?? [-1e6, 0];
  if (cx + CLOUD.w / 2 > from && cx - CLOUD.w / 2 < to && x1 !== cx && x2 !== cx) {
    const [top, bottom] = [cy - CLOUD.h / 2, cy + CLOUD.h / 2];
    inWay.push({ left: 0, right: 0, top, bottom, spine: 0, flat: true });
  }
  const gap = 10 + out;
  const spots = [y1, y2, ...inWay.flatMap(({ top, bottom }) => [top - gap, bottom + gap])].filter(
    (y) => inWay.every(({ top, bottom }) => y < top - 6 || y > bottom + 6),
  );
  const way = (y: number) => Math.abs(y - y1) + Math.abs(y - y2);
  return spots.reduce((best, y) => (way(y) < way(best) ? y : best), spots[0] ?? y1);
}

/** Zu einem anderen Standort: neben und zwischen den übrigen hindurch */
function across(drawing: NetDrawing, a: Box, b: Box, lane: Lane): Point[] {
  const [from, to] = [leave(drawing, a, lane), leave(drawing, b, lane)];
  const [one, two] = [from.at(-1)!, to.at(-1)!];
  const y = freeY(drawing, one, two, lane.out);
  return [...from, [one[0], y], [two[0], y], ...to.reverse()];
}

/** Weg einer Leitung als Pfad für SVG; die Enden liegen unter den Geräten */
export function wayOf(drawing: NetDrawing, link: NetLink): string {
  const a = drawing.boxes.get(link.a);
  const b = drawing.boxes.get(link.b);
  if (!a || !b) {
    return "";
  }
  if (a.block !== b.block) {
    return pathOf(
      across(drawing, a, b, {
        y: LANES.cable + (link.id % 3) * 6,
        aside: -20,
        out: 14 + (link.id % 4) * 5,
      }),
    );
  }
  if (a.head && b.head) {
    return pathOf(betweenHeads(drawing, a, b));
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
  const way = leave(drawing, gate, { y: LANES.internet, aside: 50, out: 0 });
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
  const lane = { y: LANES.vpn + (hub % 2) * 6, aside: 34 - (hub % 2) * 12, out: 7 + (hub % 2) * 4 };
  return pathOf(
    a.block === b.block && a.head && b.head
      ? betweenHeads(drawing, a, b)
      : a.block === b.block
        ? sideways(a, b, drawing.sites[a.block]!)
        : across(drawing, a, b, lane),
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
    return {
      d: pathOf([
        [from.x, from.y],
        [to.x, to.y],
      ]),
      // In den Spalten ist zwischen beiden kaum Platz: dort rechts neben der Schrift
      label: [(from.x + to.x) / 2 + (from.head ? 0 : 50), (from.y + to.y) / 2],
    };
  }
  const points =
    from.block !== to.block
      ? across(drawing, from, to, { y: LANES.cable + 12, aside: 0, out: 12 })
      : from.head && to.head
        ? betweenHeads(drawing, from, to)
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
