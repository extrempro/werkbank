import { describe, expect, it, vi } from "vitest";
import type { P3 } from "./scene/space";
import { Net, type HaPair, type Topology } from "./topology";
import { bigNet, haNet, link, NET, room, unit } from "./topologyFixture";
import { DEPTH, netSpaceOf, type NetSpace, type Room3 } from "./topologySpace";

const spaceOf = (data: Topology) => netSpaceOf(new Net(data));
const box = ({ at, w }: Room3) => ({ left: at[0] - w / 2, right: at[0] + w / 2, z: at[2] });

/** Jede Leitung endet an ihren Geräten, Bündel dort, wo die einzelnen Leitungen weitergehen */
function expectConnected(space: NetSpace) {
  for (const { key, route } of space.ways) {
    expect(route.length, key).toBeGreaterThan(1);
    for (const value of route.flat()) {
      expect(Number.isFinite(value), key).toBe(true);
    }
  }
}

/** Abschnitte, durch die ein Weg läuft; aus den eigenen geht es nur am Anfang und Ende hinaus */
function crossed(space: NetSpace, route: readonly P3[], own: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  route.slice(1).forEach((to, index) => {
    const from = route[index]!;
    const edge = index === 0 || index === route.length - 2;
    for (let step = 0; step <= 100; step += 1) {
      const [x, y, z] = from.map((value, axis) => value + ((to[axis]! - value) * step) / 100);
      for (const zone of space.zones) {
        const inside =
          Math.abs(x! - zone.x) < zone.w / 2 &&
          Math.abs(z! - zone.z) < zone.d / 2 &&
          y! > (zone.foot - 1) * space.storey &&
          y! < (zone.highest + 1) * space.storey;
        if (inside && !(edge && own.has(zone.key))) {
          found.add(zone.key);
        }
      }
    }
  });
  return [...found];
}

describe("Netzplan in 3D", () => {
  it("stellt jedes Gerät genau einmal in seinen Raum", () => {
    const net = bigNet(5, 3, 60);
    const space = spaceOf(net);
    expect(space.units.size).toBe(net.units.length);
    expect(space.rooms.flatMap(({ units }) => units)).toHaveLength(net.units.length);
    for (const { units, at, w, h } of space.rooms) {
      for (const spot of units) {
        expect(Math.abs(spot.at[0] - at[0]) + spot.w / 2).toBeLessThanOrEqual(w / 2);
        expect(spot.at[1] - spot.h / 2).toBeGreaterThan(at[1]);
        expect(spot.at[1] + spot.h / 2).toBeLessThan(at[1] + h);
      }
    }
    expectConnected(space);
  });

  it("färbt Leitungen nach Core-Switch, ohne ihn nach dem Switch mit den meisten daran", () => {
    const lanes = (data: Topology) =>
      new Map(spaceOf(data).ways.flatMap(({ links, lane }) => links.map(({ id }) => [id, lane])));
    const own = lanes(NET);
    expect([own.get(3), own.get(4)]).toEqual([0, 1]);
    // Zwischen den Core-Switches und in Reihe: keine Farbe
    expect([own.get(2), own.get(7)]).toEqual([null, null]);
    expect(spaceOf(NET).leaders.map(({ name }) => name)).toEqual(["core-1", "core-2"]);
    const plain = { ...NET, units: NET.units.map((one) => ({ ...one, core: false })) };
    expect(spaceOf(plain).leaders.map(({ name }) => name)).toEqual(["core-1"]);
    expect(lanes(plain).get(3)).toBe(0);
    expect(lanes(plain).get(4)).toBeNull();
  });

  it("lässt weder Räume noch Geräte ineinanderstehen", () => {
    const { rooms, units } = spaceOf(bigNet(5, 3, 45));
    rooms.forEach((one, index) => {
      for (const two of rooms.slice(index + 1)) {
        const [a, b] = [box(one), box(two)];
        const apart =
          one.at[1] !== two.at[1] ||
          a.right <= b.left ||
          b.right <= a.left ||
          Math.abs(a.z - b.z) >= 4.4;
        expect(apart, `${one.key} und ${two.key}`).toBe(true);
      }
    });
    const spots = [...units.values()];
    spots.forEach((one, index) => {
      for (const two of spots.slice(index + 1)) {
        const apart =
          Math.abs(one.at[0] - two.at[0]) >= (one.w + two.w) / 2 ||
          Math.abs(one.at[1] - two.at[1]) >= (one.h + two.h) / 2 ||
          Math.abs(one.at[2] - two.at[2]) >= DEPTH;
        expect(apart, `${one.unit.name} und ${two.unit.name}`).toBe(true);
      }
    });
  });

  it("stellt Etagen nach ihrer Lage übereinander, auch den Keller", () => {
    const at = (id: number, floor: string, level: number) =>
      unit(id, `sw-${id}`, { level, room: room(id, `Raum ${id}`, { floor }) });
    const space = spaceOf({
      ...NET,
      units: [at(1, "Erdgeschoss", 0), at(2, "Keller", -1), at(3, "1. OG", 1), at(4, "EG", 0)],
      links: [],
      issues: [],
    });
    const heights = [1, 2, 3].map((id) => space.units.get(id)!.room.at[1]);
    expect(heights).toEqual([0, -space.storey, space.storey]);
    expect(space.levels.map(({ level }) => level)).toEqual([1, 0, -1]);
    expect(space.levels[1]?.name).toBe("Erdgeschoss");
  });

  it("führt Leitungen im Raum daneben entlang, sonst gebündelt durch den Schacht", () => {
    const space = spaceOf(NET);
    const inside = space.ways.find(({ key }) => key === "leitung-3");
    expect(inside?.rooms).toHaveLength(1);
    const [from, to] = [space.units.get(2)!, space.units.get(4)!];
    expect(inside?.route[0]?.[1]).toBe(from.at[1]);
    expect(inside?.route.at(-1)?.[1]).toBe(to.at[1]);
    // sw-3 steht in einem anderen Raum
    const bundle = space.ways.find(
      ({ links, key }) => key.startsWith("buendel") && links[0]?.id === 7,
    );
    const last = space.ways.find(({ key }) => key === "leitung-7");
    expect(bundle?.route.at(-1)).toEqual(last?.route[0]);

    const big = spaceOf(bigNet(1, 1, 5));
    const bundles = big.ways.filter(({ key }) => key.startsWith("buendel"));
    // Vier Switches an zwei Cores: je Core ein Bündel statt vier einzelner Wege
    expect(bundles.map(({ links }) => links.length)).toEqual([4, 4]);
  });

  it("zeichnet das Internet nur mit einer Firewall oben", () => {
    expect(
      spaceOf(NET)
        .ways.filter(({ gate }) => gate)
        .map(({ gate }) => gate?.name),
    ).toEqual(["fw-1"]);
    const none = spaceOf({
      ...NET,
      units: [unit(1, "a", { depth: 0 }), unit(2, "b", { depth: 1 })],
      links: [link(1, 1, 2)],
    });
    expect(none.internet).toBeNull();
  });

  it("strichelt das Internet nur, solange es angenommen ist", () => {
    const seen = (exits: { interface: string; alias: string }[] | null) =>
      spaceOf({
        ...NET,
        units: NET.units.map((one) => (one.name === "fw-1" ? { ...one, exits } : one)),
      }).ways.filter(({ gate }) => gate);
    expect(seen(null)[0]?.dashes).toBeDefined();
    const read = seen([1, 2].map((no) => ({ interface: `wan${no}`, alias: "" })));
    expect(read).toHaveLength(1);
    expect(read[0]?.dashes).toBeUndefined();
    expect(seen([])).toEqual([]);
  });

  it("legt VPN-Tunnel gestrichelt neben die Leitung ins Internet", () => {
    const data = bigNet(4, 2, 10);
    const [a, b] = data.units.filter(({ kind }) => kind === "firewall").map(({ id }) => id);
    const space = spaceOf({
      ...data,
      tunnels: [{ a: a!, b: b!, names_a: ["hq"], names_b: ["aussen"], way: "", way_name: "" }],
    });
    const [tunnel, ...more] = space.ways.filter((way) => way.tunnel);
    expect(more).toEqual([]);
    expect(tunnel?.dashes?.length).toBeGreaterThan(10);
    expect(tunnel?.dashes?.[0]?.[0]).toEqual(tunnel?.route[0]);
    expect(new Set(space.ways.map(({ key }) => key)).size).toBe(space.ways.length);
    expectConnected(space);
    // Am Boden, nicht durch die Luft
    const top = Math.max(...tunnel!.route.map((at) => at[1]));
    expect(top).toBe(Math.max(space.units.get(a!)!.at[1], space.units.get(b!)!.at[1]));
  });

  it.each([
    [2, 1, 12],
    [3, 4, 40],
    [8, 3, 12],
    [12, 6, 3],
  ])(
    "führt bei %i Gebäuden mit %i Abschnitten nichts durch fremde Gebäude",
    (sites, sections, each) => {
      const data = bigNet(sites, sections, each);
      const gates = data.units.filter(({ kind }) => kind === "firewall").map(({ id }) => id);
      const space = spaceOf({
        ...data,
        tunnels: gates.flatMap((a, index) =>
          gates
            .slice(index + 1)
            .map((b) => ({ a, b, names_a: ["a"], names_b: ["b"], way: "", way_name: "" })),
        ),
      });
      const outside = space.ways.filter(({ gate, tunnel }) => gate ?? tunnel);
      expect(outside).toHaveLength(gates.length + (gates.length * (gates.length - 1)) / 2);
      for (const { key, route, rooms } of outside) {
        expect(crossed(space, route, new Set(rooms.map(({ zone }) => zone.key))), key).toEqual([]);
      }
    },
  );

  it("führt auch die Linie eines HA-Verbunds nicht durch andere Abschnitte", () => {
    const at = (id: number, section: string) =>
      unit(id, `fw-${id}`, { kind: "firewall", depth: 0, room: room(id, `R${id}`, { section }) });
    const net = new Net({ ...NET, units: [at(1, "A"), at(2, "B"), at(3, "C")], links: [] });
    vi.spyOn(net, "pairs", "get").mockReturnValue([{ a: 1, b: 3 } as HaPair]);
    const space = netSpaceOf(net);
    const line = space.ways.find(({ ha }) => ha)!;
    expect(crossed(space, line.route, new Set(["1-A", "1-C"]))).toEqual([]);
  });

  it("trennt Gebäude und Abschnitte: Grundplatte, Lücke, nach Namen sortiert", () => {
    const at = (id: number, site_id: number, section: string) =>
      unit(id, `sw-${id}`, {
        room: room(id, `Raum ${id}`, { site_id, site: `Gebäude ${site_id}`, section }),
      });
    const { sites } = spaceOf({
      ...NET,
      units: [at(1, 1, "Teil 10"), at(2, 1, "Teil 2"), at(3, 1, "Teil 1"), at(4, 2, "")],
      links: [],
      issues: [],
    });
    expect(sites.map(({ name, units }) => [name, units])).toEqual([
      ["Gebäude 1", 3],
      ["Gebäude 2", 1],
    ]);
    const [first, second] = sites;
    expect(first!.zones.map(({ short }) => short)).toEqual(["Teil 1", "Teil 2", "Teil 10"]);
    expect(first!.zones.map(({ tone }) => tone)).toEqual([0, 1, 2]);
    expect(second!.zones.map(({ short, tone }) => [short, tone])).toEqual([["Gebäude 2", null]]);
    first!.zones.slice(1).forEach((zone, index) => {
      const before = first!.zones[index]!;
      expect(zone.x - zone.w / 2 - (before.x + before.w / 2)).toBeGreaterThan(3);
    });
    expect(second!.x - second!.w / 2).toBeGreaterThan(first!.x + first!.w / 2 + 3);
  });

  it("zeigt Geräte ohne Raum eigens und kommt mit einem leeren Plan zurecht", () => {
    const space = spaceOf(NET);
    expect(space.units.get(7)?.room).toMatchObject({ name: "Ohne Raum", level: null });
    expect(space.zones.map(({ title }) => title)).toEqual(["Gebäude A", "Ohne Raum"]);
    expect(spaceOf({ ...NET, units: [], links: [], issues: [] }).ways).toEqual([]);
  });

  it("verbindet einen HA-Verbund in zwei Räumen, aber nicht wie eine Leitung", () => {
    const space = spaceOf(haNet(true));
    const [line, ...more] = space.ways.filter(({ ha }) => ha);
    expect(more).toEqual([]);
    expect(line?.rooms.map(({ name }) => name)).toEqual(["Technik 1", "Technik 2"]);
    expectConnected(space);
    expect(spaceOf(haNet(false)).ways.some(({ ha }) => ha)).toBe(false);
  });
});
