import { describe, expect, it } from "vitest";
import { Net, type Topology } from "./topology";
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

  it("führt VPN-Tunnel gestrichelt über die Dächer", () => {
    const data = bigNet(4, 2, 10);
    const [a, b] = data.units.filter(({ kind }) => kind === "firewall").map(({ id }) => id);
    const space = spaceOf({
      ...data,
      tunnels: [{ a: a!, b: b!, names_a: ["hq"], names_b: ["aussen"] }],
    });
    const dashes = space.ways.filter(({ tunnel }) => tunnel);
    expect(dashes.length).toBeGreaterThan(10);
    expect(new Set(space.ways.map(({ key }) => key)).size).toBe(space.ways.length);
    expectConnected(space);
    const top = Math.max(...dashes.flatMap(({ route }) => route.map((at) => at[1])));
    expect(top).toBeGreaterThan(Math.max(...[...space.units.values()].map(({ at }) => at[1])));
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
