import { describe, expect, it } from "vitest";
import type { PortGroupInput } from "../api";
import { portRows } from "../PortRows";
import { findFront } from "./front";
import { findExtras, findPorts, inOrder, type Hole, type HoleGroup } from "./holes";
import { cut, isFront, shrink, startCorners } from "./image";
import {
  allEntered,
  blockOf,
  enterGroups,
  fromKindKey,
  kindKey,
  layoutOf,
  rowName,
  savedLayouts,
  targetsOf,
} from "./layout";
import { sizeFor, straighten, wholeOf, type Corners } from "./pixels";
import { blank, box, colorAt, productPhoto, switchFront } from "./testPictures";

const line = (count: number, x = 0): Hole[] =>
  Array.from({ length: count }, (_, index) => ({ x: x + index * 0.02, y: 0.2, w: 0.015, h: 0.3 }));
const block = (count: number, change: Partial<HoleGroup> = {}): HoleGroup => ({
  holes: line(count),
  rows: 1,
  kind: "kupfer",
  plug: "",
  order: "wechsel",
  ...change,
});
const input = (change: Partial<PortGroupInput>): PortGroupInput => ({
  id: null,
  kind: "kupfer",
  prefix: "",
  count: 4,
  side: "vorn",
  rows: 1,
  poe: null,
  flow: null,
  plug: null,
  ...change,
});

describe("Front im Foto", () => {
  it("findet ein frei gestelltes Gerät und schneidet es zu", () => {
    const photo = productPhoto();
    const found = findFront(photo, 1);
    expect(found?.sure).toBe(true);
    const wanted = [
      [170, 300],
      [1230, 300],
      [1230, 400],
      [170, 400],
    ];
    found!.corners.forEach((corner, index) => {
      expect(Math.abs(corner[0] - wanted[index]![0]!)).toBeLessThan(6);
      expect(Math.abs(corner[1] - wanted[index]![1]!)).toBeLessThan(4);
    });
    const front = cut(photo, found!.corners, 1);
    expect(isFront(front, 1)).toBe(true);
    expect(colorAt(front, 30, 50)).toEqual([150, 155, 165]);
  });

  it("findet auf einer leeren Fläche nichts und bietet einen Rahmen an", () => {
    const empty = blank(800, 600);
    expect(findFront(empty, 1)).toBeNull();
    const corners = startCorners(empty, 2);
    expect(sizeFor(corners, 2).fits).toBe(true);
    corners.flat().forEach((value) => expect(value).toBeGreaterThan(0));
  });

  it("zieht ein Trapez gerade", () => {
    const photo = blank(100, 100);
    // Links 60 hoch, rechts 20 hoch
    for (let x = 10; x < 90; x += 1) {
      const half = Math.round(30 - ((x - 10) / 80) * 20);
      box(photo, x, 50 - half, 1, half * 2, [200, 0, 0]);
    }
    const corners: Corners = [
      [12, 22],
      [88, 42],
      [88, 58],
      [12, 78],
    ];
    const flat = straighten(photo, corners, 40, 20);
    for (const [x, y] of [
      [1, 1],
      [38, 1],
      [38, 18],
      [1, 18],
      [20, 10],
    ] as const) {
      expect(colorAt(flat, x, y)).toEqual([200, 0, 0]);
    }
  });

  it("macht Durchsichtiges weiß und verkleinert im Seitenverhältnis", () => {
    const photo = blank(200, 100, [0, 0, 0]);
    photo.data.fill(0);
    const small = shrink(photo, 50);
    expect([small.width, small.height]).toEqual([50, 25]);
    expect(colorAt(small, 10, 10)).toEqual([255, 255, 255]);
  });

  it("erkennt ein schon zugeschnittenes Bild an seiner Form", () => {
    expect(isFront(switchFront(), 1)).toBe(true);
    expect(isFront(switchFront(), 2)).toBe(false);
    expect(sizeFor(wholeOf(blank(400, 400)), 1).fits).toBe(false);
  });
});

describe("Anschlüsse im Foto", () => {
  it("findet Kupfer in zwei Reihen und LWL, in der Reihenfolge der Nummern", () => {
    const groups = findPorts(switchFront(), 1);
    expect(groups.map(({ holes, rows, kind }) => [holes.length, rows, kind])).toEqual([
      [24, 2, "kupfer"],
      [4, 1, "lwl"],
    ]);
    const [one, two, three] = groups[0]!.holes;
    expect(one!.x).toBeCloseTo(300 / 1060, 2);
    expect(two!.x).toBeCloseTo(one!.x, 2);
    expect(two!.y).toBeGreaterThan(one!.y);
    expect(three!.x).toBeGreaterThan(one!.x);
    expect(findPorts(blank(1060, 100), 1)).toEqual([]);
  });

  it("zählt auf Wunsch unten zuerst oder Reihe für Reihe", () => {
    const [top, low, next] = [
      { x: 0, y: 0, w: 0.1, h: 0.2 },
      { x: 0, y: 0.5, w: 0.1, h: 0.2 },
      { x: 0.2, y: 0, w: 0.1, h: 0.2 },
    ];
    expect(inOrder([next, low, top], "wechsel")).toEqual([top, low, next]);
    expect(inOrder([next, low, top], "unten")).toEqual([low, top, next]);
    expect(inOrder([next, low, top], "reihen")).toEqual([top, next, low]);
    expect(inOrder([next, low, top], "eigene")).toEqual([next, low, top]);
  });

  it("findet Schilder, aber keine Anschlüsse doppelt", () => {
    const front = switchFront();
    box(front, 40, 40, 60, 20, [220, 30, 30]);
    const { labels, single } = findExtras(front, 1, findPorts(front, 1));
    expect(labels).toHaveLength(1);
    expect(labels[0]!.color).toBe("rgb(220,30,30)");
    expect(single).toEqual([]);
  });

  it("legt einen Block in einen Rahmen, an senkrechten Leisten von oben nach unten", () => {
    const flat = blockOf({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, 5, 2, 10);
    expect(flat).toHaveLength(5);
    expect(flat[1]!.x).toBe(flat[0]!.x);
    expect(flat[1]!.y).toBeGreaterThan(flat[0]!.y);
    const upright = blockOf({ x: 0.2, y: 0.1, w: 0.6, h: 0.8 }, 6, 1, 0.1);
    expect(new Set(upright.map((hole) => hole.x)).size).toBe(1);
    expect(upright[5]!.y).toBeGreaterThan(upright[0]!.y);
  });
});

describe("Bild und Zeilen", () => {
  const rows = portRows([
    input({ count: 24, rows: 2 }),
    input({ kind: "lwl", prefix: "SFP" }),
    input({ kind: "strom", prefix: "C13", side: "hinten", flow: "ausgang", plug: "C13" }),
  ]);

  it("ordnet nach Seite, Art, Steckerform und Anzahl zu", () => {
    const groups = [block(4, { kind: "lwl" }), block(24)];
    expect(targetsOf(groups, rows, "vorn").map((row) => row?.key)).toEqual([1, 0]);
    expect(targetsOf([block(4, { row: null })], rows, "vorn")).toEqual([null]);
    const power = (plug: "C13" | "C19") => [block(4, { kind: "strom", plug })];
    expect(targetsOf(power("C13"), rows, "hinten")[0]?.key).toBe(2);
    expect(targetsOf(power("C19"), rows, "hinten")).toEqual([null]);
    expect(rowName(rows[2]!)).toBe("4-mal C13");
    expect(fromKindKey(kindKey({ kind: "strom", plug: "C19" }))).toEqual({
      kind: "strom",
      plug: "C19",
    });
  });

  it("speichert nur, was zur Zeile passt, und bleibt im Bild", () => {
    const edge = [{ x: -0.1, y: 0.9, w: 0.2, h: 0.2 }];
    const [group] = layoutOf(
      [block(1, { holes: edge, row: 3 })],
      [...rows, { ...rows[0]!, key: 3, count: "1", prefix: " Mgmt " }],
      "vorn",
    );
    expect(group!.prefix).toBe("Mgmt");
    const [x, y, w, h] = group!.holes[0]!;
    expect([x, y]).toEqual([0, 0.9]);
    expect(x + w).toBeLessThanOrEqual(1);
    expect(y + h).toBeLessThanOrEqual(1);
    expect(allEntered([block(23)], rows, "vorn")).toBe(false);
    expect(layoutOf([block(23)], rows, "vorn")).toEqual([]);
  });

  it("trägt Blöcke ein: vorhandene Zeile angepasst, Rest als neue", () => {
    const next = enterGroups(
      [block(22, { rows: 2 }), block(2, { kind: "strom", plug: "C20", row: null }), block(3)],
      rows,
      "vorn",
      "switch",
    );
    expect(next.rows[0]).toMatchObject({ count: "22", rows: 2, prefix: "" });
    expect(next.rows.slice(3)).toMatchObject([
      { kind: "strom", prefix: "C20", plug: "C20", flow: "eingang", side: "vorn" },
      { kind: "kupfer", prefix: "Port", count: "3" },
    ]);
    expect(allEntered(next.groups, next.rows, "vorn")).toBe(true);
  });

  it("holt die gespeicherte Lage zurück", () => {
    const layout = layoutOf([block(24, { rows: 2 })], rows, "vorn");
    const photo = { url: "/f", width: 1, height: 1, layout };
    const back = savedLayouts({ vorn: photo, hinten: null }, rows);
    expect(back.hinten).toEqual([]);
    expect(layoutOf(back.vorn, rows, "vorn")).toEqual(layout);
    expect(savedLayouts({ vorn: photo, hinten: null }, []).vorn).toEqual([]);
  });
});
