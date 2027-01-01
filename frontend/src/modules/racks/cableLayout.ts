/**
 * Raumansicht mit Kabeln: wo Racks, Geräte, Anschlüsse und Kabel in der Zeichnung liegen, was
 * zusammen einen Weg bildet und was unter dem Zeiger liegt. Ohne React und ohne Browser.
 */
import type { Frame, Rack, RackView, Side, TechRoom, WiredPort, Wiring } from "./api";
import { FRAME, SLOTS, seatName } from "./cassettes";
import { edgeFrom, fittedIn, seenFrom, type Fitted } from "./layout";
import { portTitle } from "./parts";

export type Point = readonly [number, number];

const DEVICE = 290;
export const UNIT = 24;
/** Spalte mit den Zahlen der Höheneinheiten */
const NUMBERS = 26;
/** Gasse links und rechts der Racks, in der die Kabel senkrecht laufen */
const LANE = 48;
/** Darüber laufen die Kabel waagerecht von Rack zu Rack, darunter steht der Name des Racks */
const BUS = 58;
const HEAD = BUS + 28;
const FOOT = 14;
/** Schild zu einem anderen Raum: Platz für Nummer und Haus */
export const SIGN_WIDTH = 260;
const EXIT = SIGN_WIDTH + 14;
const DIVIDER = 40;
/** Breite einer senkrechten Leiste neben dem Rack samt Abstand */
export const STRIP = 34;
/** Rand der Höheneinheiten bis zu den Leisten */
const RIM = 8;
/** Platz für den Gerätenamen links auf der Blende */
export const NAME = 112;

/** Kabel oder eine Nummer einer festen Leitung */
export interface Wire {
  key: string;
  kind: string;
  /** Fasertyp; leer: kein LWL oder nicht angegeben */
  fiber: string;
  /** Kennung des Kabels; null: feste Leitung */
  cable: number | null;
  name: string;
  a: number;
  b: number;
  /** Raum am anderen Ende, wenn `b` nicht in diesem Raum liegt */
  room: { id: number | null; name: string } | null;
  /** Gerät ohne Rack am anderen Ende, z. B. „bs-1, Anschluss 8 (Raum 2.14)“ */
  to?: string;
  /** Kassette, aus der es kommt: durch sie läuft es in der Zeichnung */
  seat?: { frame: number; slot: number };
}

export function wiresOf(wiring: Wiring): Wire[] {
  const kinds = new Map(wiring.ports.map((port) => [port.id, port.kind]));
  const fibers = new Map(wiring.ports.map((port) => [port.id, port.fiber]));
  const seats = new Map(
    wiring.frames.flatMap(({ id, name, cassettes }) =>
      cassettes.map(({ cable_id, slot }) => [cable_id, { frame: id, slot, name }] as const),
    ),
  );
  const nameOf = (label: string, seat: { name: string; slot: number } | undefined) => {
    const name = label ? `Kabel ${label}` : "Kabel";
    return seat ? `${name} (${seatName({ device: seat.name, slot: seat.slot })})` : name;
  };
  return [
    ...wiring.cables.map((cable) => {
      const seat = seats.get(cable.id);
      return {
        key: `k${cable.id}`,
        kind: kinds.get(cable.a) ?? "",
        fiber: fibers.get(cable.a) ?? "",
        cable: cable.id,
        name: nameOf(cable.label, seat),
        a: cable.a,
        b: cable.b,
        room: null,
        ...(seat && { seat: { frame: seat.frame, slot: seat.slot } }),
      };
    }),
    ...wiring.lines.map((line) => ({
      key: `s${line.run_id}-${line.no}`,
      kind: kinds.get(line.a) ?? "",
      fiber: line.fiber,
      cable: null,
      name: `Feste Leitung ${line.run}, Nr. ${line.no}`,
      a: line.a,
      b: line.b,
      room: line.room ? { id: line.room_id, name: line.room } : null,
    })),
    ...wiring.outside.map((entry) => ({
      key: entry.cable_id === null ? `l${entry.b}` : `k${entry.cable_id}`,
      kind: kinds.get(entry.a) ?? "",
      // Eine Leitung in den Raum hat keinen; am Anschluss stünde der des Kabels vorn
      fiber: entry.cable_id === null ? "" : (fibers.get(entry.a) ?? ""),
      cable: entry.cable_id,
      name: entry.cable_id === null ? "Leitung in den Raum" : nameOf(entry.label, undefined),
      a: entry.a,
      b: entry.b,
      room: { id: null, name: entry.room },
      to: `${portTitle(entry.device, entry.port)} (${entry.room})`,
    })),
  ];
}

/** Je Raum ein Schild; was ohne Rack steht, teilt sich eines */
export function exitsOf(wires: readonly Wire[]): { id: number | null; name: string }[] {
  const names = new Map<number | null, Set<string>>();
  for (const { room } of wires) {
    if (room) {
      names.set(room.id, (names.get(room.id) ?? new Set()).add(room.name));
    }
  }
  return [...names].map(([id, all]) => ({
    id,
    name: all.size === 1 ? [...all][0]! : "Räume ohne Rack",
  }));
}

export interface Trace {
  wires: Set<string>;
  ports: Set<number>;
  /** Kassettenrahmen, durch die der Weg läuft */
  frames: Set<number>;
}

/** Alles, was von diesen Anschlüssen aus zusammenhängt; Patchfelder verbinden vorn und hinten. */
export function traceOf(wires: readonly Wire[], starts: readonly number[]): Trace {
  const at = new Map<number, Wire[]>();
  for (const wire of wires) {
    for (const end of [wire.a, wire.b]) {
      at.set(end, [...(at.get(end) ?? []), wire]);
    }
  }
  const found: Trace = { wires: new Set(), ports: new Set(starts), frames: new Set() };
  const open = [...starts];
  for (let port = open.pop(); port !== undefined; port = open.pop()) {
    for (const wire of at.get(port) ?? []) {
      found.wires.add(wire.key);
      if (wire.seat) {
        found.frames.add(wire.seat.frame);
      }
      for (const end of [wire.a, wire.b]) {
        if (!found.ports.has(end)) {
          found.ports.add(end);
          open.push(end);
        }
      }
    }
  }
  return found;
}

/** Anschlüsse, an denen die Wege eines Geräts beginnen; beim Rahmen die seiner Kassetten */
export const startsOf = (
  device: number,
  ports: readonly WiredPort[],
  wires: readonly Wire[],
): number[] => [
  ...ports.filter((port) => port.device_id === device).map((port) => port.id),
  ...wires.filter((wire) => wire.seat?.frame === device).map((wire) => wire.a),
];

/** Ein Raum in der Zeichnung: ganz mit allen Racks oder ein Ziel mit den Racks am Weg */
export interface Section {
  room: TechRoom;
  /** Ziel eines Wegs, nicht ganz zu sehen */
  part?: boolean;
  racks: (RackView & {
    /** Nur diese Höheneinheiten zeigen, von bis; ohne Angabe das ganze Rack */
    range?: readonly [number, number];
  })[];
  ports: WiredPort[];
  frames: readonly Frame[];
}

/**
 * Am Handy steht das Ziel unter dem Raum. Damit beides auf den Bildschirm passt, bleiben nur die
 * Racks am Weg und darin der Ausschnitt um seine Geräte.
 */
export function croppedTo(section: Section, devices: ReadonlySet<number>): Section {
  return {
    ...section,
    racks: section.racks.flatMap((view) => {
      if (!fittedIn(view).some((device) => devices.has(device.id))) {
        return [];
      }
      const near = view.devices.filter((device) => devices.has(device.id));
      if (near.length === 0) {
        // Nur eine senkrechte Leiste liegt am Weg: Sie reicht über das ganze Rack
        return [view];
      }
      const low = Math.floor(Math.min(...near.map((device) => device.unit))) - 1;
      const high = Math.ceil(Math.max(...near.map((device) => device.unit + device.units - 1))) + 1;
      return [{ ...view, range: [Math.max(1, low), Math.min(view.rack.units, high)] as const }];
    }),
  };
}

const rangeOf = (view: Section["racks"][number]) => view.range ?? ([1, view.rack.units] as const);
const unitsOf = (view: Section["racks"][number]) => rangeOf(view)[1] - rangeOf(view)[0] + 1;

export interface PlacedRack {
  rack: Rack;
  section: number;
  /** linke obere Ecke der Geräte */
  x: number;
  y: number;
  bus: number;
  /** gezeigte Höheneinheiten */
  low: number;
  high: number;
  /** Platz für senkrechte Leisten links und rechts davon */
  left: number;
  right: number;
}

export interface PlacedDevice {
  device: Fitted;
  x: number;
  y: number;
  w: number;
  h: number;
  /** false: sitzt auf der anderen Seite des Racks */
  visible: boolean;
}

export interface PlacedPort {
  port: WiredPort;
  device: Fitted;
  rack: PlacedRack;
  /** Mitte */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Rand des Geräts, an dem das Kabel zur Gasse läuft */
  edge: number;
  /** Bei senkrechten Leisten der Rand der Zeichnung, an dem sie hängen: Dort läuft das Kabel */
  strip?: "links" | "rechts";
  visible: boolean;
}

export interface Divider {
  room: TechRoom;
  x: number;
  y: number;
  /** waagerecht: Der Raum steht darunter (am Handy) */
  below: boolean;
  length: number;
  /** Der Raum ist ganz zu sehen, der Name führt nirgends hin */
  whole: boolean;
}

export interface Plan {
  /** Seite, von der man auf die Racks schaut */
  side: Side;
  width: number;
  height: number;
  racks: PlacedRack[];
  devices: PlacedDevice[];
  ports: Map<number, PlacedPort>;
  /** Kassetten nach der Nummer ihres Rahmens */
  frames: Map<number, Frame["cassettes"]>;
  /** Schilder zu Räumen, in die feste Leitungen führen */
  exits: { id: number | null; name: string; x: number; y: number }[];
  dividers: Divider[];
  /** Stehen mehrere Räume da, trägt auch der erste seinen Namen */
  first: TechRoom | null;
}

export const DEVICE_WIDTH = DEVICE;
const RACK_WIDTH = NUMBERS + DEVICE + LANE * 2;

/** Leisten am linken oder rechten Rand der Zeichnung, von außen nach innen */
const stripsAt = (view: RackView, side: Side, at: "links" | "rechts") =>
  view.upright.filter((device) => edgeFrom(device, side) === at);
const roomFor = (count: number) => (count > 0 ? RIM + count * STRIP : 0);
const widthOf = (view: RackView, side: Side) =>
  RACK_WIDTH +
  roomFor(stripsAt(view, side, "links").length) +
  roomFor(stripsAt(view, side, "rechts").length);

/** Lage der Anschlüsse auf einer Seite eines Geräts, von links; mehrere Gruppen nebeneinander. */
export function faceOf(ports: readonly WiredPort[], height: number) {
  const groups = new Map<number, WiredPort[]>();
  for (const port of ports) {
    groups.set(port.group_id, [...(groups.get(port.group_id) ?? []), port]);
  }
  // Sehr lange einzelne Reihen brechen um, sonst wären die Anschlüsse nur noch Striche
  const shape = [...groups.values()].map((list) => {
    const two = list[0]?.rows === 2 || (list.length > 32 && height >= UNIT);
    return { list, two, columns: two ? Math.ceil(list.length / 2) : list.length };
  });
  const gaps = Math.max(0, shape.length - 1) * 0.6;
  const columns = shape.reduce((sum, group) => sum + group.columns, 0) + gaps;
  const pitch = Math.min(13, (DEVICE - NAME - 10) / Math.max(columns, 1));
  const tall = shape.some((group) => group.two) ? Math.min(9, height / 2 - 2.5) : 10;
  const out = new Map<number, { x: number; y: number; w: number; h: number }>();
  let left = NAME + 4;
  for (const { list, two, columns: count } of shape) {
    list.forEach((port, index) => {
      // Wie am Gerät: zwei Reihen zählen abwechselnd oben und unten, umbrochene der Reihe nach
      const pairs = list[0]?.rows === 2;
      const column = !two ? index : pairs ? Math.floor(index / 2) : index % count;
      const low = two && (pairs ? index % 2 === 1 : index >= count);
      out.set(port.id, {
        x: left + (column + 0.5) * pitch,
        y: height / 2 + (two ? (low ? 1 : -1) * (tall / 2 + 0.75) : 0),
        w: pitch,
        h: Math.min(tall, height - 4),
      });
    });
    left += (count + 0.6) * pitch;
  }
  return out;
}

/** Dieselbe Teilung wie bei 24 Anschlüssen eines Patchfelds: Platz und Anschluss stehen übereinander */
const SLOT_PITCH = (DEVICE - NAME - 10) / SLOTS;
export const SLOT_WIDTH = SLOT_PITCH - 1.2;
/** Mitte eines Platzes auf der Vorderseite des Rahmens */
export const slotX = (slot: number) => NAME + 4 + (slot - 0.5) * SLOT_PITCH;

/** Breite einer senkrechten Leiste */
export const STRIP_WIDTH = STRIP - 4;

/** Lage der Dosen auf einer senkrechten Leiste, der Reihe nach von oben */
export function stripFaceOf(ports: readonly WiredPort[], height: number) {
  const out = new Map<number, { x: number; y: number; w: number; h: number }>();
  const groups = new Set(ports.map((port) => port.group_id)).size;
  const pitch = Math.min(18, (height - 12) / Math.max(ports.length + (groups - 1) * 0.6, 1));
  let y = 6;
  ports.forEach((port, position) => {
    if (position > 0 && ports[position - 1]?.group_id !== port.group_id) {
      y += pitch * 0.6;
    }
    out.set(port.id, { x: 9, y: y + pitch / 2, w: 11, h: Math.max(1, Math.min(11, pitch - 1)) });
    y += pitch;
  });
  return out;
}

/** Senkrechte Leisten über die ganze Höhe, die Anschlüsse der Reihe nach von oben */
function placeStrips(
  view: RackView,
  rack: PlacedRack,
  ports: ReadonlyMap<number, WiredPort[]>,
  side: Side,
  plan: Plan,
) {
  const h = (rack.high - rack.low + 1) * UNIT;
  for (const at of ["links", "rechts"] as const) {
    const strips = stripsAt(view, side, at);
    strips.forEach((device, index) => {
      const x =
        at === "links"
          ? rack.x - NUMBERS - rack.left + index * STRIP
          : rack.x + DEVICE + rack.right - (index + 1) * STRIP;
      const visible = device.side === side;
      plan.devices.push({ device, x: x + 2, y: rack.y, w: STRIP_WIDTH, h, visible });
      const own = ports.get(device.id) ?? [];
      const spots = stripFaceOf(own, h);
      for (const port of own) {
        const spot = spots.get(port.id);
        if (spot) {
          const y = rack.y + spot.y;
          // Eine Leiste hat nur eine Seite mit Dosen, egal was am Modell steht: die zur Person
          const place = { ...spot, x: x + 2 + spot.x, y, edge: y, strip: at, visible };
          plan.ports.set(port.id, { port, device, rack, ...place });
        }
      }
    });
  }
}

function placeRack(
  view: RackView,
  rack: PlacedRack,
  ports: ReadonlyMap<number, WiredPort[]>,
  side: Side,
  plan: Plan,
) {
  plan.racks.push(rack);
  placeStrips(view, rack, ports, side, plan);
  for (const device of view.devices) {
    if (device.unit < rack.low || device.unit + device.units - 1 > rack.high) {
      continue;
    }
    const visible = seenFrom(device, side);
    const y = rack.y + (rack.high + 1 - device.unit - device.units) * UNIT;
    const h = device.units * UNIT;
    plan.devices.push({ device, x: rack.x, y, w: DEVICE, h, visible });
    const own = ports.get(device.id) ?? [];
    for (const face of ["vorn", "hinten"] as const) {
      const at = faceOf(
        own.filter((port) => port.side === face),
        h,
      );
      // Die Vorderseite des Geräts zeigt zu der Seite des Racks, an der es sitzt
      const shown = visible && (face === "vorn") === (device.side === side);
      for (const port of own) {
        const spot = at.get(port.id);
        if (spot) {
          plan.ports.set(port.id, {
            port,
            device,
            rack,
            x: rack.x + (shown ? spot.x : DEVICE - spot.x),
            y: y + spot.y,
            w: spot.w,
            h: spot.h,
            edge: spot.y < h / 2 ? y + 1.5 : y + h - 1.5,
            visible: shown,
          });
        }
      }
    }
  }
}

/**
 * Legt die Räume aus: die ganzen, daneben (oder mit `below` darunter) die Ziele eines Wegs.
 * Darunter steht ein Ziel in der Spalte des Racks, von dem der Weg kommt (`column`).
 */
export function planOf(
  sections: readonly Section[],
  wires: readonly Wire[],
  side: Side,
  below: boolean,
  column = 0,
): Plan {
  const plan: Plan = {
    side,
    width: 0,
    height: 0,
    racks: [],
    devices: [],
    ports: new Map(),
    frames: new Map(
      sections.flatMap(({ frames }) => frames.map(({ id, cassettes }) => [id, cassettes] as const)),
    ),
    exits: [],
    dividers: [],
    first: sections.length > 1 ? (sections[0]?.room ?? null) : null,
  };
  const lastWhole = sections.filter((section) => !section.part).length - 1;
  // Mehrere ganze Räume stehen auf einem Boden, ein Ziel hängt mit dem ersten oben bündig
  const onFloor = !below && lastWhole > 0;
  const highest = Math.max(1, ...sections.flatMap(({ racks }) => racks.map(unitsOf)));
  let left = 0;
  let top = 0;
  sections.forEach((section, index) => {
    const tallest = onFloor ? highest : Math.max(1, ...section.racks.map(unitsOf));
    const height = HEAD + tallest * UNIT + FOOT;
    if (index > 0) {
      // Racks mit senkrechten Leisten sind breiter
      const above = sections.find(({ part, racks }) => !part && racks.length > column);
      const before = section.part ? (above?.racks ?? []).slice(0, column) : [];
      const start = below ? before.reduce((sum, view) => sum + widthOf(view, side), 0) : left;
      const whole = !section.part;
      plan.dividers.push({ room: section.room, x: start, y: top, below, length: 0, whole });
      if (below) {
        left = start;
        top += DIVIDER;
      } else {
        left += DIVIDER;
      }
    }
    const ports = new Map<number, WiredPort[]>();
    for (const port of section.ports) {
      ports.set(port.device_id, [...(ports.get(port.device_id) ?? []), port]);
    }
    for (const view of section.racks) {
      const strips = {
        left: roomFor(stripsAt(view, side, "links").length),
        right: roomFor(stripsAt(view, side, "rechts").length),
      };
      const x = left + LANE + strips.left + NUMBERS;
      const y = top + HEAD + (tallest - unitsOf(view)) * UNIT;
      const [low, high] = rangeOf(view);
      const rack = { rack: view.rack, section: index, x, y, bus: top + BUS, low, high, ...strips };
      placeRack(view, rack, ports, side, plan);
      left += widthOf(view, side);
    }
    if (index === lastWhole) {
      const exits = exitsOf(wires);
      if (exits.length > 0) {
        exits.forEach((exit, row) => plan.exits.push({ ...exit, x: left, y: top + 16 + row * 30 }));
        left += EXIT;
      }
    }
    plan.width = Math.max(plan.width, left);
    plan.height = Math.max(plan.height, top + height);
    if (below) {
      top += height;
    }
  });
  // Verdeckte zuerst: Davor sitzende Geräte liegen in der Zeichnung darüber
  plan.devices.sort((one, two) => Number(one.visible) - Number(two.visible));
  for (const divider of plan.dividers) {
    divider.length = !below ? plan.height : divider.whole ? plan.width : RACK_WIDTH;
  }
  return plan;
}

/** Fester, je Kabel verschiedener Versatz von -0,5 bis 0,5, damit Kabel nicht aufeinander liegen */
export const spread = (key: string, salt: number, steps: number) => {
  let sum = salt;
  for (const char of key) {
    sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  }
  return (sum % steps) / (steps - 1) - 0.5;
};

/** Was ein Kabel zum Zeichnen braucht: ein Anschluss oder der Platz einer Kassette */
type Anchor = Pick<PlacedPort, "rack" | "x" | "y" | "h" | "edge" | "strip">;

/** Rahmen, der seine Vorderseite mit den Kassetten zeigt */
const openFrame = (plan: Plan, id: number) =>
  plan.devices.find(
    ({ device, visible }) =>
      device.id === id && visible && device.kind === FRAME && device.side === plan.side,
  );

/** Platz einer Kassette als Punkt der Zeichnung; `towards`: Höhe, zu der das Kabel will */
function seatOf(wire: Wire, plan: Plan, towards: number): Anchor | null {
  const spot = wire.seat && openFrame(plan, wire.seat.frame);
  const rack =
    spot &&
    plan.racks.find(({ x, y, low, high }) => {
      const height = (high - low + 1) * UNIT;
      return x === spot.x && spot.y >= y && spot.y < y + height;
    });
  if (!spot || !rack || !wire.seat) {
    return null;
  }
  const y = spot.y + spot.h / 2;
  return {
    rack,
    x: spot.x + slotX(wire.seat.slot),
    y,
    h: spot.h,
    edge: towards < y ? spot.y + 1.5 : spot.y + spot.h - 1.5,
  };
}

/** Verlauf eines Kabels; schematisch, denn den echten kennt die Werkbank nicht. */
export function routeOf(wire: Wire, plan: Plan): Point[] {
  const a = plan.ports.get(wire.a);
  const b = plan.ports.get(wire.b);
  if (a && b && wire.seat) {
    const [one, two] = [seatOf(wire, plan, a.y), seatOf(wire, plan, b.y)];
    if (one && two) {
      // Das zweite Stück bekommt eine eigene Spur in der Gasse
      const half = (port: PlacedPort, seat: Anchor, key: string) =>
        pastRow(port, seat, plan) ?? between(port, seat, { ...wire, key }, plan);
      return [...half(a, one, wire.key), ...half(b, two, `${wire.key}b`).reverse().slice(1)];
    }
  }
  return between(a, b, wire, plan);
}

/**
 * Der Rahmen sitzt direkt über oder unter dem Gerät: Dann geht es gerade hinein. Aus der Reihe,
 * die vom Rahmen abgewandt ist, zwischen zwei Anschlüssen hindurch statt außen herum.
 */
function pastRow(port: PlacedPort, seat: Anchor, plan: Plan): Point[] | null {
  const own = plan.devices.find(({ device }) => device.id === port.device.id);
  const top = seat.y - seat.h / 2;
  if (!own || port.strip || port.rack !== seat.rack) {
    return null;
  }
  const above = own.y < top;
  const [edge, facing] = above ? [top, own.y + own.h] : [top + seat.h, own.y];
  const turned = above ? port.y < own.y + own.h / 2 - 1 : port.y > own.y + own.h / 2 + 1;
  if (Math.abs(edge - facing) >= UNIT / 2) {
    return null;
  }
  const x = turned ? port.x + port.w / 2 : port.x;
  const middle = (edge + facing) / 2 + (port.x % 1.4) - 0.7;
  return [
    [port.x, port.y],
    [x, port.y],
    [x, middle],
    [seat.x, middle],
    [seat.x, seat.y],
  ];
}

/** Von einem Anschluss zum anderen; fehlt einer, zum Schild seines Raums */
function between(a: Anchor | undefined, b: Anchor | undefined, wire: Wire, plan: Plan): Point[] {
  const start = a ?? b;
  if (!start) {
    return [];
  }
  const shift = spread(wire.key, 7, 13);
  // Von einer senkrechten Leiste geht es in die Gasse auf ihrer Seite, sonst quer über das Rack
  const lane = (port: Anchor, wanted: boolean) =>
    (port.strip ? port.strip === "rechts" : wanted)
      ? port.rack.x + DEVICE + port.rack.right + LANE / 2 + 2 + shift * (LANE - 12)
      : port.rack.x - NUMBERS - port.rack.left - LANE / 2 - 2 + shift * (LANE - 12);
  const bus = (port: Anchor) => port.rack.bus - 24 + spread(wire.key, 3, 17) * 44;
  const leave = (port: Anchor, x: number): Point[] => [
    [port.x, port.y],
    [port.x, port.edge],
    [x, port.edge],
  ];
  if (!a || !b) {
    const exit = plan.exits.find((entry) => entry.id === (wire.room?.id ?? null));
    if (!exit) {
      return [];
    }
    const x = lane(start, true);
    const turn = exit.x - 6 + shift * 10;
    return [
      ...leave(start, x),
      [x, bus(start)],
      [turn, bus(start)],
      [turn, exit.y],
      [exit.x + 6, exit.y],
    ];
  }
  if (a.rack === b.rack && a.strip && b.strip && a.strip !== b.strip) {
    // Von einer Seite zur anderen: oben über das Rack
    const [from, to] = [lane(a, false), lane(b, false)];
    return [...leave(a, from), [from, bus(a)], [to, bus(a)], ...leave(b, to).reverse()];
  }
  if (a.rack === b.rack && Math.abs(a.edge - b.edge) < UNIT / 2) {
    // Direkt übereinander: gerade verbinden statt außen herum
    const y = (a.edge + b.edge) / 2 + shift * 1.4;
    return [
      [a.x, a.y],
      [a.x, y],
      [b.x, y],
      [b.x, b.y],
    ];
  }
  if (a.rack === b.rack) {
    const x = lane(a.strip ? a : b, (a.x + b.x) / 2 > a.rack.x + DEVICE / 2);
    return [...leave(a, x), ...leave(b, x).reverse()];
  }
  if (a.rack.section !== b.rack.section && a.rack.bus !== b.rack.bus) {
    // Untereinander: in der Gasse am oberen Rack hinunter bis über das Ziel
    const [upper, lower] = a.rack.bus < b.rack.bus ? [a, b] : [b, a];
    const x = lane(upper, true);
    const to = lane(lower, true);
    const way: Point[] = [
      ...leave(upper, x),
      [x, bus(lower)],
      [to, bus(lower)],
      ...leave(lower, to).reverse(),
    ];
    return upper === a ? way : way.reverse();
  }
  const right = b.rack.x > a.rack.x;
  const from = lane(a, right);
  const to = lane(b, !right);
  return [...leave(a, from), [from, bus(a)], [to, bus(a)], ...leave(b, to).reverse()];
}

/** Pfad mit runden Ecken */
export function pathOf(points: readonly Point[]): string {
  const list = points.filter(
    (point, index) =>
      index === 0 || point[0] !== points[index - 1]?.[0] || point[1] !== points[index - 1]?.[1],
  );
  const text = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  return list
    .map((point, index) => {
      const before = list[index - 1];
      const after = list[index + 1];
      if (!before) {
        return `M${text(point)}`;
      }
      if (!after) {
        return `L${text(point)}`;
      }
      const near = (other: Point): Point => {
        const length = Math.hypot(other[0] - point[0], other[1] - point[1]);
        const part = Math.min(6, length / 2) / length;
        return [point[0] + (other[0] - point[0]) * part, point[1] + (other[1] - point[1]) * part];
      };
      return `L${text(near(before))}Q${text(point)} ${text(near(after))}`;
    })
    .join("");
}

const distance = ([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) => {
  const length = (bx - ax) ** 2 + (by - ay) ** 2;
  const part =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length));
  return Math.hypot(x - ax - part * (bx - ax), y - ay - part * (by - ay));
};

/** Kabel in der Nähe eines Punkts, das nächste zuerst: eine breitere Klickfläche als der Strich */
export function wiresAt(
  routes: ReadonlyMap<string, readonly Point[]>,
  point: Point,
  reach: number,
): string[] {
  const found: [number, string][] = [];
  for (const [key, route] of routes) {
    let best = Infinity;
    for (let index = 1; index < route.length; index += 1) {
      const from = route[index - 1];
      const to = route[index];
      if (from && to) {
        best = Math.min(best, distance(point, from, to));
      }
    }
    if (best <= reach) {
      found.push([best, key]);
    }
  }
  return found.sort((one, two) => one[0] - two[0]).map(([, key]) => key);
}

export function portAt(plan: Plan, [x, y]: Point): PlacedPort | null {
  for (const spot of plan.ports.values()) {
    if (
      spot.visible &&
      Math.abs(spot.x - x) <= spot.w / 2 &&
      Math.abs(spot.y - y) <= spot.h / 2 + 1
    ) {
      return spot;
    }
  }
  return null;
}

/** Kassette unter diesem Punkt, auch eine freie */
export function cassetteAt(plan: Plan, [x, y]: Point) {
  for (const [frame, cassettes] of plan.frames) {
    const spot = openFrame(plan, frame);
    if (spot && y >= spot.y && y <= spot.y + spot.h) {
      const cassette = cassettes.find(
        ({ slot }) => Math.abs(spot.x + slotX(slot) - x) <= SLOT_PITCH / 2,
      );
      if (cassette) {
        return { cassette, device: spot.device };
      }
    }
  }
  return null;
}

export const deviceAt = (plan: Plan, [x, y]: Point): PlacedDevice | null =>
  plan.devices.find(
    (spot) =>
      spot.visible && x >= spot.x && x <= spot.x + spot.w && y >= spot.y && y <= spot.y + spot.h,
  ) ?? null;
