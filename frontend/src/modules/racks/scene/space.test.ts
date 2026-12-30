import { describe, expect, it } from "vitest";
import type { Mounted, Rack, TechRoom, WiredPort } from "../api";
import type { Section, Wire } from "../cableLayout";
import { BASE, depthOf, facingOf, routeIn, spaceOf, U } from "./space";

const mounted = (id: number, unit: number, more: Partial<Mounted> = {}) =>
  ({
    id,
    name: `G${id}`,
    kind: "switch",
    unit,
    units: 1,
    side: "vorn",
    half_depth: false,
    ...more,
  }) as Mounted;
const port = (id: number, device: number, side: "vorn" | "hinten" = "vorn") =>
  ({
    id,
    device_id: device,
    group_id: device,
    number: 1,
    name: "1",
    kind: "kupfer",
    side,
    rows: 1,
  }) as WiredPort;
const section = (id: number, racks: Mounted[][], ports: WiredPort[]): Section => ({
  frames: [],
  room: { id, name: `R${id}` } as TechRoom,
  racks: racks.map((devices, index) => ({
    rack: { id: id * 10 + index, name: `R${index}`, units: 42 } as Rack,
    devices,
  })) as Section["racks"],
  ports,
});
const wire = (a: number, b: number, room: Wire["room"] = null) =>
  ({ key: `k${a}-${b}`, a, b, name: "", kind: "kupfer", room }) as Wire;

const own = section(
  1,
  [[mounted(1, 1), mounted(2, 40, { side: "hinten" })], [mounted(3, 5)]],
  [port(11, 1), port(12, 1, "hinten"), port(21, 2), port(31, 3)],
);
const other = section(2, [[mounted(4, 3)]], [port(41, 4)]);

describe("Raum in 3D", () => {
  it("stellt Räume nebeneinander, dazwischen eine Wand", () => {
    const space = spaceOf([own, other], []);
    expect(space.racks).toHaveLength(3);
    const [one, two, three] = space.racks.map(({ x }) => x) as [number, number, number];
    expect(one).toBeLessThan(two);
    expect(space.walls).toHaveLength(1);
    expect(space.walls[0]?.x).toBeGreaterThan(two);
    expect(space.walls[0]?.x).toBeLessThan(three);
    expect(space.right).toBeGreaterThan(three);
  });

  it("setzt Geräte auf ihre Höheneinheit und Anschlüsse auf ihre Seite", () => {
    const space = spaceOf([own], []);
    const [first, back] = space.devices;
    expect(first?.at[1]).toBeCloseTo(BASE + U / 2);
    expect(first?.at[2]).toBeGreaterThan(0);
    expect(back?.at[2]).toBeLessThan(0);
    expect(space.ports.get(11)?.at[2]).toBeGreaterThan(space.ports.get(12)?.at[2] ?? Infinity);
    // Hinten eingebaut zeigt die Vorderseite des Geräts nach hinten
    expect(space.ports.get(21)?.facing).toBe(-1);
    expect(facingOf({ side: "hinten" }, "hinten")).toBe(1);
    expect(depthOf({ kind: "server", half_depth: true })).toBe(0.3);
  });

  it("führt Kabel von Anschluss zu Anschluss, zwischen Racks über die Trasse", () => {
    const space = spaceOf([own, other], []);
    for (const [a, b] of [
      [11, 21],
      [11, 31],
      [31, 41],
    ] as const) {
      const route = routeIn(wire(a, b), space);
      expect(route[0]).toEqual(space.ports.get(a)?.at);
      expect(route.at(-1)).toEqual(space.ports.get(b)?.at);
      const highest = Math.max(...route.map(([, y]) => y));
      expect(highest > space.height).toBe(a !== 11 || b !== 21);
    }
    expect(routeIn(wire(98, 99), space)).toEqual([]);
  });

  it("führt Kabel in nicht gezeigte Räume zu einem Schild am Rand", () => {
    const away = wire(11, 99, { id: 7, name: "1.02" });
    const space = spaceOf([own], [away, wire(31, 98, { id: 7, name: "1.02" })]);
    expect(space.exits).toMatchObject([{ id: 7, name: "1.02" }]);
    expect(routeIn(away, space).at(-1)?.[0]).toBeGreaterThan(space.right);
    expect(routeIn(wire(11, 99, { id: 8, name: "x" }), space)).toEqual([]);
  });
});
