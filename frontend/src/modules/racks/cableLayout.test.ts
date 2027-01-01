import { describe, expect, it } from "vitest";
import type { Cassette, Frame, Mounted, Rack, TechRoom, WiredPort, Wiring } from "./api";
import { faceShapes } from "./deviceFace";
import {
  cassetteAt,
  croppedTo,
  UNIT,
  deviceAt,
  faceOf,
  pathOf,
  planOf,
  portAt,
  routeOf,
  slotX,
  startsOf,
  traceOf,
  wiresAt,
  wiresOf,
  type Section,
} from "./cableLayout";

const room = { id: 5, name: "0.01", kind: "serverraum" } as TechRoom;
const closet = { id: 6, name: "1.02", kind: "verteiler" } as TechRoom;
const port = (id: number, device: number, more: Partial<WiredPort> = {}): WiredPort => ({
  id,
  device_id: device,
  group_id: device,
  number: id % 10,
  name: String(id % 10),
  label: "",
  kind: "kupfer",
  side: "vorn",
  rows: 1,
  cable_id: null,
  fiber: "",
  ...more,
});
const device = (id: number, unit: number, more: Partial<Mounted> = {}) =>
  ({
    id,
    name: `gerät-${id}`,
    kind: "switch",
    unit,
    units: 1,
    side: "vorn",
    half_depth: false,
    ...more,
  }) as Mounted;
const rack = (id: number, units: number) => ({ id, name: `R${id}`, units }) as Rack;

// Switch 1 und Patchfeld 2 in einem Rack, Switch 3 daneben; die Strecke führt zu Patchfeld 4
const here: Section = {
  room,
  racks: [
    { rack: rack(1, 10), devices: [device(1, 9), device(2, 10)], upright: [] },
    {
      rack: rack(2, 6),
      devices: [device(3, 2, { side: "hinten", half_depth: true })],
      upright: [],
    },
  ],
  frames: [],
  ports: [port(11, 1), port(12, 1), port(21, 2), port(31, 3)],
};
const there: Section = {
  room: closet,
  racks: [{ rack: rack(3, 8), devices: [device(4, 8), device(5, 1)], upright: [] }],
  frames: [],
  ports: [port(41, 4)],
};
const wiring: Wiring = {
  outside: [],
  ports: here.ports,
  cables: [
    { id: 1, label: "K1", a: 11, b: 21 },
    { id: 2, label: "", a: 12, b: 31 },
  ],
  frames: [],
  lines: [{ run_id: 9, run: "S1", no: 4, a: 21, b: 41, room_id: 6, room: "1.02", fiber: "" }],
};
const wires = wiresOf(wiring);
const [cable, across, line] = wires as [
  (typeof wires)[number],
  (typeof wires)[number],
  (typeof wires)[number],
];

describe("Kabel im Raum", () => {
  it("benennt Kabel und feste Leitungen", () => {
    expect(wires.map((wire) => wire.name)).toEqual([
      "Kabel K1",
      "Kabel",
      "Feste Leitung S1, Nr. 4",
    ]);
    expect(line.room).toEqual({ id: 6, name: "1.02" });
    expect(cable.kind).toBe("kupfer");
  });

  it("folgt dem Weg durch Patchfelder und endet an Geräten", () => {
    const trace = traceOf(wires, [11]);
    expect([...trace.wires].sort()).toEqual(["k1", "s9-4"]);
    expect([...trace.ports].sort()).toEqual([11, 21, 41]);
    expect(traceOf(wires, [99]).wires.size).toBe(0);
  });

  it("ordnet zwei Reihen abwechselnd und bricht lange Reihen um", () => {
    const two = faceOf([port(1, 1, { rows: 2 }), port(2, 1, { rows: 2 })], 24);
    expect(two.get(1)?.x).toBe(two.get(2)?.x);
    expect(two.get(1)?.y).toBeLessThan(two.get(2)?.y ?? 0);
    const many = faceOf(
      Array.from({ length: 48 }, (_, index) => port(index + 1, 1)),
      24,
    );
    expect(many.get(1)?.x).toBe(many.get(25)?.x);
    expect(many.get(48)?.x).toBeLessThan(290);
  });

  it("stellt Racks nebeneinander auf den Boden und kennt die andere Seite", () => {
    const plan = planOf([here], wires, "vorn", false);
    const [one, two] = plan.racks;
    expect(two?.x).toBeGreaterThan(one?.x ?? 0);
    expect((two?.y ?? 0) - (one?.y ?? 0)).toBe(4 * 24);
    expect(plan.ports.get(11)?.visible).toBe(true);
    expect(plan.ports.get(31)?.visible).toBe(false);
    expect(planOf([here], wires, "hinten", false).ports.get(31)?.visible).toBe(true);
    // Verdeckte zuerst, damit davor sitzende Geräte darüber liegen
    expect(plan.devices.map((spot) => spot.device.id)).toEqual([3, 1, 2]);
    expect(plan.exits).toMatchObject([{ id: 6, name: "1.02" }]);
  });

  it("trifft Anschluss, Gerät und Kabel, das nächste zuerst", () => {
    const plan = planOf([here], wires, "vorn", false);
    const spot = plan.ports.get(11);
    expect(portAt(plan, [spot?.x ?? 0, spot?.y ?? 0])?.port.id).toBe(11);
    const first = plan.devices.find((entry) => entry.device.id === 1);
    expect(deviceAt(plan, [(first?.x ?? 0) + 5, (first?.y ?? 0) + 5])?.device.id).toBe(1);
    expect(portAt(plan, [0, 0])).toBeNull();
    expect(deviceAt(plan, [0, 0])).toBeNull();
    const routes = new Map([
      [
        "a",
        [
          [0, 0],
          [100, 0],
        ],
      ],
      [
        "b",
        [
          [0, 3],
          [100, 3],
        ],
      ],
    ] as [string, [number, number][]][]);
    expect(wiresAt(routes, [50, 2], 5)).toEqual(["b", "a"]);
    expect(wiresAt(routes, [50, 20], 5)).toEqual([]);
  });

  it("führt Kabel von Anschluss zu Anschluss, sonst zum Schild des Raums", () => {
    const plan = planOf([here], wires, "vorn", false);
    for (const wire of [cable, across]) {
      const route = routeOf(wire, plan);
      const [a, b] = [plan.ports.get(wire.a), plan.ports.get(wire.b)];
      expect(route[0]).toEqual([a?.x, a?.y]);
      expect(route.at(-1)).toEqual([b?.x, b?.y]);
    }
    expect(routeOf(line, plan).at(-1)).toEqual([
      (plan.exits[0]?.x ?? 0) + 6,
      plan.exits[0]?.y ?? 0,
    ]);
    expect(routeOf(line, planOf([here], [], "vorn", false))).toEqual([]);
    expect(pathOf(routeOf(cable, plan))).toMatch(/^M[\d. ]+L.*Q/);
  });

  it("setzt das Ziel hinter einen Trenner, am Handy darunter", () => {
    const goal = { ...there, part: true };
    const beside = planOf([here, goal], [], "vorn", false);
    const [divider] = beside.dividers;
    const target = beside.racks.at(-1);
    expect(divider).toMatchObject({ room: closet, below: false });
    expect(target?.x).toBeGreaterThan(divider?.x ?? Infinity);
    expect(divider?.x).toBeGreaterThan(beside.racks[1]?.x ?? Infinity);
    const below = planOf([here, goal], [], "vorn", true, 1);
    expect(below.racks.at(-1)?.x).toBe(below.racks[1]?.x);
    expect(below.racks.at(-1)?.y).toBeGreaterThan(below.dividers[0]?.y ?? Infinity);
    for (const plan of [beside, below]) {
      const [from, to] = [plan.ports.get(21), plan.ports.get(41)];
      expect(routeOf(line, plan)[0]).toEqual([from?.x, from?.y]);
      expect(routeOf(line, plan).at(-1)).toEqual([to?.x, to?.y]);
      expect(routeOf({ ...line, a: 41, b: 21 }, plan)[0]).toEqual([to?.x, to?.y]);
    }
  });

  it("stellt ganze Räume auf einen Boden und benennt jeden, ohne Weg dorthin", () => {
    const plan = planOf([here, there], [], "vorn", false);
    expect(plan.first).toBe(here.room);
    expect(plan.dividers).toMatchObject([{ room: closet, whole: true }]);
    const floor = plan.racks.map((rack) => rack.y + (rack.high - rack.low + 1) * UNIT);
    expect(new Set(floor).size).toBe(1);
    expect(planOf([here], [], "vorn", false).first).toBeNull();
    const phone = planOf([here, there], [], "vorn", true, 1);
    expect(phone.racks.at(-1)?.x).toBe(phone.racks[0]?.x);
    expect(phone.dividers[0]?.length).toBe(phone.width);
  });

  it("zeigt im Ausschnitt nur die Racks und Höhen am Weg", () => {
    const small = croppedTo(here, new Set([1, 2]));
    expect(small.racks.map((view) => view.range)).toEqual([[8, 10]]);
    const plan = planOf([small, croppedTo(there, new Set([4]))], [], "vorn", true);
    expect(plan.racks.map(({ low, high }) => [low, high])).toEqual([
      [8, 10],
      [7, 8],
    ]);
    expect(plan.devices.map((spot) => spot.device.id)).toEqual([1, 2, 4]);
  });
});

describe("Kabel aus Kassetten", () => {
  const cassette = (slot: number, cable_id: number | null, more: Partial<Cassette> = {}) =>
    ({
      id: slot,
      slot,
      label: "",
      kind: "kupfer",
      color: "blau",
      defect: false,
      cable_id,
      ...more,
    }) as Cassette;
  const frame = {
    id: 7,
    name: "kr-1",
    rack_id: 1,
    unit: 9,
    place: "",
    cassettes: [cassette(5, 1), cassette(6, 2), cassette(9, null)],
  } satisfies Frame;
  // Patchfeld 2 über dem Rahmen 7, Switch 1 darunter; Switch 3 im Rack daneben
  const section: Section = {
    room,
    racks: [
      {
        rack: rack(1, 10),
        devices: [device(2, 10), device(7, 9, { kind: "kassettenrahmen" }), device(1, 8)],
        upright: [],
      },
      { rack: rack(2, 6), devices: [device(3, 2)], upright: [] },
    ],
    frames: [frame],
    ports: [port(11, 1), port(12, 1), port(21, 2), port(31, 3)],
  };
  const all = wiresOf({
    ports: section.ports,
    cables: [
      { id: 1, label: "CU-0005", a: 11, b: 21 },
      { id: 2, label: "", a: 12, b: 31 },
    ],
    frames: [frame],
    lines: [],
    outside: [],
  });
  const [short, long] = all as [(typeof all)[number], (typeof all)[number]];
  const plan = planOf([section], all, "vorn", false);
  const spot = plan.devices.find((entry) => entry.device.id === 7);
  const seatAt = (slot: number) =>
    [(spot?.x ?? 0) + slotX(slot), (spot?.y ?? 0) + (spot?.h ?? 0) / 2] as const;

  it("nennt die Kassette und merkt sich den Rahmen am Weg", () => {
    expect(all.map(({ name }) => name)).toEqual([
      "Kabel CU-0005 (kr-1, Kassette 5)",
      "Kabel (kr-1, Kassette 6)",
    ]);
    expect([...traceOf(all, [11]).frames]).toEqual([7]);
    expect(startsOf(7, section.ports, all)).toEqual([11, 12]);
    expect(startsOf(1, section.ports, all)).toEqual([11, 12]);
  });

  it("führt das Kabel durch seinen Platz, direkt daneben ohne Umweg", () => {
    for (const [wire, slot, a, b] of [
      [short, 5, 11, 21],
      [long, 6, 12, 31],
    ] as const) {
      const route = routeOf(wire, plan);
      const [x, y] = seatAt(slot);
      expect(route).toContainEqual([x, y]);
      const ends = [a, b].map((id) => plan.ports.get(id));
      expect(route[0]).toEqual([ends[0]?.x, ends[0]?.y]);
      expect(route.at(-1)).toEqual([ends[1]?.x, ends[1]?.y]);
    }
    const left = plan.racks[0]?.x ?? 0;
    expect(routeOf(short, plan).every(([x]) => x > left && x < left + 300)).toBe(true);
    // Von hinten sieht man die Kassetten nicht: Dann geht es wie bei jedem Kabel
    const back = planOf([section], all, "hinten", false);
    expect(cassetteAt(back, seatAt(5))).toBeNull();
    expect(routeOf(short, back).length).toBeGreaterThan(1);
  });

  it("trifft gesteckte und freie Kassetten, leere Plätze nicht", () => {
    expect(cassetteAt(plan, seatAt(5))?.cassette.cable_id).toBe(1);
    expect(cassetteAt(plan, seatAt(9))).toMatchObject({ device: { id: 7 } });
    expect(cassetteAt(plan, seatAt(12))).toBeNull();
    expect(cassetteAt(plan, [0, 0])).toBeNull();
  });

  it("zeichnet jeden Zustand anders, hinten gar nicht", () => {
    const shapes = (cassettes: Cassette[], front = true) =>
      faceShapes(
        { kind: "kassettenrahmen", units: 1 },
        { width: 300, height: 22, unit: 24, front, free: true, cassettes },
      ).length;
    const empty = shapes([]);
    expect(empty - shapes([], false)).toBe(24);
    expect(shapes([cassette(1, 5)])).toBe(empty);
    expect(shapes([cassette(1, null)])).toBe(empty + 1);
    expect(shapes([cassette(1, null, { defect: true })])).toBe(empty + 2);
  });
});
