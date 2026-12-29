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
 * und Firewall, darüber und darunter die übrigen Switches nach Abschnitt und Raum. Die Leitungen
 * laufen rechtwinklig: aus dem Core auf eine Sammelspur, von dort neben der Spalte zum Gerät.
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
export interface Label {
  x: number;
  y: number;
  text: string;
  /** Name des Standorts statt eines Raums */
  site?: boolean;
  /** Raum, dessen Ausfall ein Klick zeigt */
  room?: number;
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
  /** Linker Rand jedes Blocks */
  lefts: number[];
  /** Core-Switches des größten Blocks in der Reihenfolge ihrer Farben */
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

function sectionsOf(units: readonly NetUnit[], parent: ReadonlyMap<number, number>): Section[] {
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
  const rows = Math.max(6, Math.min(9, Math.ceil(Math.sqrt(units.length / 1.5))));
  return [...sections].map(([name, rooms]) => ({
    name,
    columns: columnsOf(
      [...rooms.values()].map((room) => ({ ...room, units: chained(room.units, parent) })),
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

/** Geräte in der Mitte: Core, Router und Firewall, sonst der Switch, an dem die meisten hängen */
function headsOf(units: readonly NetUnit[], parent: ReadonlyMap<number, number>): NetUnit[] {
  const heads = units.filter((unit) => unit.core || outside(unit));
  if (heads.some((unit) => !outside(unit))) {
    return heads;
  }
  const below = (unit: NetUnit) => units.filter((other) => parent.get(other.id) === unit.id).length;
  const [first] = units
    .filter((unit) => !outside(unit) && below(unit) > 1)
    .sort((a, b) => (a.depth ?? 99) - (b.depth ?? 99) || below(b) - below(a));
  return first ? [first, ...heads] : heads;
}

/** Mitglieder eines HA-Verbunds stehen beieinander */
const paired = (walls: readonly NetUnit[]) =>
  walls.flatMap((unit, index) => {
    const same = walls.filter((other) => anchorOf(other) === anchorOf(unit));
    return walls.indexOf(same[0]!) === index ? same : [];
  });

interface Block {
  boxes: Box[];
  frames: Frame[];
  labels: Label[];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const sizeOf = (unit: NetUnit) => (outside(unit) ? WALL : unit.core ? CORE : NODE);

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
  const heads = headsOf(units, parent);
  const cores = heads.filter((unit) => !outside(unit));
  const walls = paired(heads.filter(outside));
  const rest = units.filter((unit) => !heads.includes(unit));
  const sections = sectionsOf(rest, parent);
  const halves = halvesOf(sections);
  const boxes: Box[] = [];
  const frames: Frame[] = [];
  const labels: Label[] = [];

  // Mitte: je zwei übereinander, erst die Core-Switches, daneben Router und Firewalls
  const pairs = (list: readonly NetUnit[]) => Math.ceil(list.length / 2);
  const spine = (pairs(cores) + pairs(walls)) * 210 + (cores.length && walls.length ? 60 : 0);
  const titleOf = (section: Section) => (sections.length > 1 ? section.name || "Ohne Raum" : site);
  // Der Name steht im Rahmen: Auch neben einer einzelnen Spalte soll er hineinpassen
  const frameOf = (section: Section) =>
    Math.max(section.columns.length * COLUMN + 18, titleOf(section).length * 9 + 28);
  const widthOf = (half: readonly Section[]) =>
    half.reduce((sum, section) => sum + frameOf(section) + 22, -22);
  const width = Math.max(spine, ...halves.map(widthOf));
  const start = (width - spine) / 2;
  const place = (list: readonly NetUnit[], from: number, lanes: number) =>
    list.forEach((unit, index) => {
      const alone = list.length % 2 === 1 && index === list.length - 1;
      const upper = index % 2 === 0;
      const x = from + Math.floor(index / 2) * 210 + 105;
      boxes.push({
        unit,
        x: mirror ? width - x : x,
        y: alone ? 0 : upper ? -31 : 31,
        ...sizeOf(unit),
        head: { lane: lanes + index, upper },
        block: number,
      });
    });
  place(cores, start, 0);
  place(walls, start + pairs(cores) * 210 + (cores.length ? 60 : 0), cores.length);

  const edge = heads.length === 0 ? 0 : 74 + heads.length * 8;
  halves.forEach((half, index) => {
    const down = index === 1;
    let x = (width - widthOf(half)) / 2;
    const rows = Math.max(
      0,
      ...half.flatMap((section) =>
        section.columns.map((column) =>
          column.reduce((sum, room) => sum + room.units.length + HEADING, 0),
        ),
      ),
    );
    const height = rows * ROW + 44;
    for (const section of half) {
      const frame = frameOf(section);
      const y = down ? edge : -edge - height;
      frames.push({ x, y, w: frame, h: height, title: titleOf(section), below: down });
      section.columns.forEach((column, columnIndex) => {
        const cx = x + 32 + columnIndex * COLUMN + NODE.w / 2;
        const used = column.reduce((sum, room) => sum + room.units.length + HEADING, 0);
        let cy = down ? edge + 10 : -edge - 8 - used * ROW;
        for (const room of column) {
          labels.push({
            x: cx - NODE.w / 2,
            y: cy + HEADING * ROW - 6,
            text: room.name,
            room: room.id || undefined,
          });
          cy += HEADING * ROW;
          for (const unit of room.units) {
            boxes.push({ unit, x: cx, y: cy + ROW / 2, ...NODE, head: null, block: number });
            cy += ROW;
          }
        }
      });
      x += frame + 22;
    }
  });
  if (sections.length > 1 && site) {
    const top = Math.min(...frames.map((frame) => frame.y), -60);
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
  const leaders = shifted.filter(({ block, head, unit }) => block === 0 && head && !outside(unit));
  const middle = leaders[0] ?? shifted[0];
  return {
    width: Math.max(1, ...spots.map((spot) => spot.right)) - left + MARGIN,
    height: Math.max(1, ...spots.map((spot) => spot.bottom)) - top + MARGIN,
    origin: [-left, -top],
    start: middle ? [middle.x, middle.y] : [0, 0],
    boxes: new Map(shifted.map((box) => [box.unit.id, box])),
    frames: frames.map(shift),
    labels: labels.map(shift),
    internet: net && [net[0] - left, net[1] - top],
    lefts: placed.map((block) => block.left - left),
    leaders: leaders.map(({ unit }) => unit),
  };
}

// --- Leitungen ---------------------------------------------------------------------------------

/** Mittelachse eines Blocks: Dort liegt die Reihe mit Core und Firewall, wenn niemand sie verschiebt */
const spineOf = (drawing: NetDrawing, block: number): number => {
  const frames = [...drawing.boxes.values()].filter((box) => box.block === block && box.head);
  return frames.length > 0
    ? frames.reduce((sum, box) => sum + box.y, 0) / frames.length
    : drawing.origin[1];
};

/** Sammelspur über oder unter der Mitte, je Gerät dort eine eigene */
const busOf = (spine: number, y: number, lane: number) =>
  spine + (y < spine ? -1 : 1) * (64 + lane * 8);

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
function sideways(a: Box, b: Box, spine: number): Point[] {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  if (Math.abs(dx) < 30) {
    if (Math.abs(dy) <= ROW * (1 + HEADING) + 1) {
      return [
        [a.x, a.y],
        [b.x, b.y],
      ];
    }
    const x = Math.max(a.x + a.w / 2, b.x + b.w / 2) + 8;
    return [
      [a.x, a.y],
      [x, a.y],
      [x, b.y],
      [b.x, b.y],
    ];
  }
  const side = dx > 0 ? 1 : -1;
  if (Math.abs(dx) <= COLUMN * 1.1) {
    const x = b.x - side * (b.w / 2 + 5);
    return [
      [a.x, a.y],
      [x, a.y],
      [x, b.y],
      [b.x, b.y],
    ];
  }
  const [from, to] = [a.x + a.w / 2 + 8, b.x - b.w / 2 - 4];
  const bus = busOf(spine, b.y, -1);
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
function outward(head: Box, node: Box, spine: number): Point[] {
  const lane = head.head?.lane ?? 0;
  const exit = exitOf(head);
  const bus = busOf(spine, node.y, lane);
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

function betweenHeads(a: Box, b: Box): Point[] {
  if (Math.abs(a.x - b.x) < 60) {
    return [
      [a.x, a.y],
      [a.x, b.y],
    ];
  }
  const y = a.y + Math.sign(b.y - a.y) * 8;
  const side = b.x > a.x ? 1 : -1;
  const x = (a.x + side * (a.w / 2) + b.x - side * (b.w / 2)) / 2;
  return [
    [a.x, y],
    [x, y],
    [x, b.y],
    [b.x, b.y],
  ];
}

/** Zu einem anderen Standort: in der Lücke links von dessen Block */
function across(drawing: NetDrawing, a: Box, b: Box, id: number): Point[] {
  const [near, far] = a.block < b.block ? [a, b] : [b, a];
  const gap = (drawing.lefts[far.block] ?? 0) - 24 - (id % 4) * 7;
  const leave = (box: Box, side: 1 | -1): Point[] => {
    if (box.head) {
      return [[box.x, box.y + side * 9]];
    }
    const bus = busOf(spineOf(drawing, box.block), box.y, -1);
    const track = box.x - box.w / 2 - 4;
    return [
      [box.x, box.y],
      [track, box.y],
      [track, bus],
    ];
  };
  const [from, to] = [leave(near, 1), leave(far, 1)];
  const last = (points: Point[]) => points.at(-1)?.[1] ?? 0;
  return [...from, [gap, last(from)], [gap, last(to)], ...to.reverse()];
}

/** Weg einer Leitung als Pfad für SVG; die Enden liegen unter den Geräten */
export function wayOf(drawing: NetDrawing, link: NetLink): string {
  const a = drawing.boxes.get(link.a);
  const b = drawing.boxes.get(link.b);
  if (!a || !b) {
    return "";
  }
  if (a.block !== b.block) {
    return pathOf(across(drawing, a, b, link.id));
  }
  if (a.head && b.head) {
    return pathOf(betweenHeads(a, b));
  }
  const spine = spineOf(drawing, a.block);
  if (a.head) {
    return pathOf(outward(a, b, spine));
  }
  return pathOf(b.head ? outward(b, a, spine) : sideways(a, b, spine));
}

/** Von der Firewall zum Internet */
export function gateWay(drawing: NetDrawing, gate: Box): string {
  const [x, y] = drawing.internet ?? [0, 0];
  return pathOf([
    [gate.x, gate.y - 9],
    [x, gate.y - 9],
    [x, y],
  ]);
}

/** VPN-Tunnel als Bogen neben den Leitungen, damit er nicht wie ein Kabel aussieht */
export function tunnelWay(drawing: NetDrawing, { a, b }: NetTunnel): string {
  const [from, to] = [drawing.boxes.get(a), drawing.boxes.get(b)];
  if (!from || !to) {
    return "";
  }
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy) || 1;
  const out = Math.max(90, Math.min(length * 0.3, 420));
  // Immer nach unten, bei Geräten untereinander nach rechts
  const side = dx < 0 || (dx === 0 && dy > 0) ? -1 : 1;
  const x = (from.x + to.x) / 2 - (side * dy * out) / length;
  const low = (from.y + to.y) / 2 + (side * dx * out) / length;
  // Der Scheitel liegt auf halber Höhe: Er bleibt in der Zeichnung
  const y = Math.min(low, 2 * (drawing.height - 12) - (from.y + to.y) / 2);
  return `M${from.x} ${from.y}Q${x} ${y} ${to.x} ${to.y}`;
}

/** Zwischen zwei Mitgliedern eines HA-Verbunds; `label`: Platz für das Schild „HA“ */
export function haWay(drawing: NetDrawing, { a, b }: HaPair): { d: string; label: Point } | null {
  const [from, to] = [drawing.boxes.get(a), drawing.boxes.get(b)];
  return from && to
    ? {
        d: pathOf([
          [from.x, from.y],
          [to.x, to.y],
        ]),
        // Untereinander liegt das Schild auf beiden Kästchen: rechts neben der Schrift
        label: [(from.x + to.x) / 2 + (Math.abs(from.x - to.x) < 30 ? 50 : 0), (from.y + to.y) / 2],
      }
    : null;
}

/** Farbe einer Leitung: der Core-Switch, an dem sie hängt; null: keiner */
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
  return a?.head === null && b?.head === null && a.block === b.block;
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
