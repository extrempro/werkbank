/**
 * Raumansicht in 3D: wo Racks, Geräte, Anschlüsse und Kabel stehen, in Metern. Rechts ist +x, oben
 * +y, nach vorn +z. Ohne three.js und ohne Browser, damit es sich allein prüfen lässt.
 */
import type { Edge, Mounted, Rack, TechRoom, WiredPort } from "../api";
import {
  DEVICE_WIDTH,
  faceOf,
  spread,
  STRIP_WIDTH,
  stripFaceOf,
  UNIT,
  type Section,
  type Wire,
} from "../cableLayout";
import { edgeFrom, type Fitted } from "../layout";

export type P3 = readonly [number, number, number];

/** Höheneinheit und Breite eines 19-Zoll-Geräts */
export const U = 0.04445;
export const WIDTH = 0.4826;
/** Sockel unter der ersten Höheneinheit */
export const BASE = 0.07;
const PITCH = 0.78;
/** Platz zwischen zwei Räumen; in der Mitte steht die Wand */
const GAP = 0.8;
/** Vordere und hintere Holme, bündig damit sitzen die Geräte */
const RAIL = 0.41;
/** Außenkante des Gestells und der Platz daneben, halb bis zum nächsten Rack */
const POST = 0.303;
const STRIP_ROOM = 0.085;

const DEPTH: Record<string, number> = {
  patchfeld: 0.12,
  leiste: 0.08,
  kabelfuehrung: 0.1,
  fachboden: 0.4,
  blende: 0.03,
  switch: 0.4,
  router: 0.4,
  firewall: 0.4,
  server: 0.7,
  speicher: 0.62,
  usv: 0.62,
};
export const depthOf = ({ kind, half_depth }: Pick<Mounted, "kind" | "half_depth">) =>
  half_depth ? Math.min(DEPTH[kind] ?? 0.3, 0.3) : (DEPTH[kind] ?? 0.5);

export interface Rack3 {
  rack: Rack;
  x: number;
  height: number;
}
export interface Device3 {
  device: Fitted;
  ports: WiredPort[];
  /** Mitte */
  at: P3;
  width: number;
  height: number;
  depth: number;
}
export interface Port3 {
  port: WiredPort;
  device: Fitted;
  at: P3;
  rackX: number;
  /** 1: zeigt nach vorn, -1: nach hinten */
  facing: 1 | -1;
}
export interface Exit3 {
  id: number | null;
  name: string;
  at: P3;
}
export interface Space {
  racks: Rack3[];
  devices: Device3[];
  ports: Map<number, Port3>;
  /** Wand vor jedem weiteren Raum */
  walls: { room: TechRoom; x: number }[];
  first: { room: TechRoom; x: number };
  exits: Exit3[];
  left: number;
  right: number;
  /** Höhe des höchsten Racks und der Kabeltrasse darüber */
  height: number;
  tray: number;
}

/** Anschluss auf der Blende (Maße der flachen Zeichnung) → Punkt im Raum */
export function pointOn(
  { at, width, height, depth }: Device3,
  x: number,
  y: number,
  facing: 1 | -1,
): P3 {
  const units = (height / U) * UNIT;
  return [
    at[0] + facing * (x / DEVICE_WIDTH - 0.5) * width,
    at[1] + (0.5 - y / units) * height,
    at[2] + (facing * depth) / 2,
  ];
}

/** Wohin eine Seite des Geräts zeigt: Hinten eingebaute Geräte stehen andersherum. */
export const facingOf = (device: Pick<Mounted, "side">, side: "vorn" | "hinten"): 1 | -1 =>
  (side === "vorn") === (device.side === "vorn") ? 1 : -1;

function placeDevices(section: Section, rack: Rack3, space: Space) {
  const view = section.racks.find((entry) => entry.rack.id === rack.rack.id);
  for (const device of view?.devices ?? []) {
    const height = device.units * U;
    const depth = depthOf(device);
    const placed: Device3 = {
      device,
      ports: section.ports.filter((port) => port.device_id === device.id),
      at: [
        rack.x,
        BASE + (device.unit - 1) * U + height / 2,
        (device.side === "vorn" ? 1 : -1) * (RAIL - depth / 2),
      ],
      width: WIDTH,
      height,
      depth,
    };
    space.devices.push(placed);
    for (const side of ["vorn", "hinten"] as const) {
      const own = placed.ports.filter((port) => port.side === side);
      const spots = faceOf(own, device.units * UNIT);
      const facing = facingOf(device, side);
      for (const port of own) {
        const spot = spots.get(port.id);
        if (spot) {
          const at = pointOn(placed, spot.x, spot.y, facing);
          space.ports.set(port.id, { port, device, at, rackX: rack.x, facing });
        }
      }
    }
  }
}

/** Senkrechte Leisten außen am Gestell, an der Seite, an der sie festgeschraubt sind */
function placeStrips(section: Section, rack: Rack3, space: Space) {
  const view = section.racks.find((entry) => entry.rack.id === rack.rack.id);
  const height = rack.rack.units * U;
  for (const side of ["vorn", "hinten"] as const) {
    for (const edge of ["links", "rechts"] satisfies readonly Edge[]) {
      // Links und rechts von vorn gesehen, die äußere Leiste zuerst
      const strips = (view?.upright ?? []).filter(
        (device) => device.side === side && edgeFrom(device, "vorn") === edge,
      );
      const pitch = Math.min(0.042, STRIP_ROOM / Math.max(strips.length, 1));
      strips.forEach((device, index) => {
        const facing = side === "vorn" ? 1 : -1;
        const outer = POST + (strips.length - index - 0.5) * pitch;
        const placed: Device3 = {
          device,
          ports: section.ports.filter((port) => port.device_id === device.id),
          at: [rack.x + (edge === "links" ? -outer : outer), BASE + height / 2, facing * 0.42],
          width: pitch - 0.004,
          height,
          depth: 0.05,
        };
        space.devices.push(placed);
        const spots = stripFaceOf(placed.ports, rack.rack.units * UNIT);
        for (const port of placed.ports) {
          const spot = spots.get(port.id);
          if (spot) {
            const x = (spot.x / STRIP_WIDTH) * DEVICE_WIDTH;
            const at = pointOn(placed, x, spot.y, facing);
            space.ports.set(port.id, { port, device, at, rackX: rack.x, facing });
          }
        }
      });
    }
  }
}

/** Stellt alle Räume nebeneinander; `leaving` sind Kabel, die zu Schildern am Rand führen. */
export function spaceOf(sections: readonly Section[], leaving: readonly Wire[]): Space {
  const racks = sections.flatMap((section) => section.racks);
  const height = Math.max(1, ...racks.map(({ rack }) => rack.units)) * U + 0.14;
  const [first] = sections;
  const space: Space = {
    racks: [],
    devices: [],
    ports: new Map(),
    walls: [],
    first: { room: first!.room, x: 0 },
    exits: [],
    left: 0,
    right: 0,
    height,
    tray: height + 0.2,
  };
  sections.forEach((section, index) => {
    if (index > 0) {
      space.walls.push({ room: section.room, x: space.right + GAP / 2 });
      space.right += GAP;
    }
    for (const { rack } of section.racks) {
      const placed = { rack, x: space.right + PITCH / 2, height: rack.units * U + 0.14 };
      space.racks.push(placed);
      placeDevices(section, placed, space);
      placeStrips(section, placed, space);
      space.right += PITCH;
    }
  });
  const rooms = new Map(
    leaving.flatMap((wire) => (wire.room ? [[wire.room.id, wire.room.name] as const] : [])),
  );
  space.exits = [...rooms].map(([id, name], row) => ({
    id,
    name,
    at: [space.right + 0.75, space.tray + 0.02 - row * 0.17, 0],
  }));
  return space;
}

const p0 = ({ at, facing }: Port3, reach: number): P3[] => [
  at,
  [at[0], at[1], at[2] + facing * reach],
];

/** Verlauf eines Kabels: am Holm entlang, zwischen Racks über die Trasse; schematisch wie flach. */
export function routeIn(wire: Wire, space: Space): P3[] {
  const a = space.ports.get(wire.a);
  const b = space.ports.get(wire.b);
  const start = a ?? b;
  if (!start) {
    return [];
  }
  const shift = spread(wire.key, 7, 13);
  const row = spread(wire.key, 3, 11);
  const reach = 0.035 + (row + 0.5) * 0.022;
  const rail = (port: Port3) => port.facing * 0.452 + row * 0.02;
  const beside = (port: Port3, side: number) => port.rackX + side * (0.258 + shift * 0.022);
  const top = space.tray + shift * 0.03;
  const lane = row * 0.27;
  const leave = (port: Port3, x: number): P3[] => {
    const [, y, z] = port.at;
    return [...p0(port, reach), [x, y, z + port.facing * reach], [x, y, rail(port)]];
  };
  if (!a || !b) {
    const exit = space.exits.find(({ id }) => id === (wire.room?.id ?? null));
    if (!exit) {
      return [];
    }
    const x = beside(start, 1);
    const turn = exit.at[0] - 0.07 + shift * 0.03;
    return [
      ...leave(start, x),
      [x, top, rail(start)],
      [x, top, lane],
      [turn, top, lane],
      [turn, exit.at[1], lane],
      [exit.at[0], exit.at[1], 0],
    ];
  }
  if (a.rackX === b.rackX) {
    const x = beside(a, Math.sign((a.at[0] + b.at[0]) / 2 - a.rackX) || 1);
    return [...leave(a, x), [x, b.at[1], rail(a)], ...leave(b, x).reverse()];
  }
  const side = Math.sign(b.rackX - a.rackX);
  const from = beside(a, side);
  const to = beside(b, -side);
  return [
    ...leave(a, from),
    [from, top, rail(a)],
    [from, top, lane],
    [to, top, lane],
    [to, top, rail(b)],
    ...leave(b, to).reverse(),
  ];
}
