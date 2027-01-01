import { describe, expect, it } from "vitest";
import type { PortGroupInput } from "../api";
import { formOf } from "../plugs";
import { portInput, portProblems, portRows, type PortRow } from "../PortRows";
import { findFront } from "./front";
import { findExtras, findPorts, inOrder, type Hole, type HoleGroup } from "./holes";
import { cut, isFront, shrink, startCorners } from "./image";
import {
  allEntered,
  blockOf,
  enterGroups,
  followed,
  gapsOf,
  layoutOf,
  likeRows,
  linesOf,
  parted,
  savedLayouts,
  targetsOf,
} from "./layout";
import { findInlets } from "./inlets";
import { fitsPorts, guessCount, pairsOf, searchPorts, shownUnits, snap } from "./search";
import { sizeFor, straighten, wholeOf, type Corners } from "./pixels";
import {
  blank,
  box,
  colorAt,
  productPhoto,
  smallDevice,
  switchBack,
  switchFront,
} from "./testPictures";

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

  it("findet ein schmales Gerät ohne seine Oberseite und seine Netzwerkbuchsen", () => {
    const photo = smallDevice();
    const found = findFront(photo, 1);
    expect(found?.sure).toBe(true);
    const wanted = wholeOf(blank(820, 176)).map(([x, y]) => [x + 110, y + 400]);
    found!.corners.forEach((corner, index) => {
      expect(Math.abs(corner[0] - wanted[index]![0]!)).toBeLessThan(6);
      expect(Math.abs(corner[1] - wanted[index]![1]!)).toBeLessThan(4);
    });
    const front = cut(photo, found!.corners, 1);
    expect(front.width / front.height).toBeCloseTo(820 / 176, 0);
    const groups = searchPorts(front, 1, "vorn", "switch");
    expect(groups.map(({ holes, kind }) => [holes.length, kind])).toEqual([[8, "kupfer"]]);
    expect(fitsPorts(found!.corners, 1, groups)).toBe(true);
    // Mit der Oberseite ist die Front für ihre Anschlüsse zu hoch
    const withTop: Corners = [
      [110, 290],
      [930, 290],
      [930, 576],
      [110, 576],
    ];
    const high = cut(photo, withTop, 1);
    expect(fitsPorts(withTop, 1, searchPorts(high, 1, "vorn", "switch"))).toBe(false);
    // Ohne Anschlüsse sagt die Form eines schmalen Geräts zu wenig, volle Rackbreite reicht
    expect(fitsPorts(found!.corners, 1, [])).toBe(false);
    expect(fitsPorts(wholeOf(switchFront()), 1, [])).toBe(true);
  });

  it("nimmt eine schmale helle Oberseite nicht zur Front", () => {
    const photo = productPhoto();
    box(photo, 170, 285, 1060, 15, [200, 203, 208]);
    const found = findFront(photo, 1);
    expect(found?.sure).toBe(true);
    expect(Math.abs(found!.corners[0][1] - 300)).toBeLessThan(4);
  });

  it("bleibt bei einem Schatten neben dem Gerät bei der Front", () => {
    const photo = blank(1600, 700);
    box(photo, 110, 396, 1380, 24, [225, 225, 225]);
    const front = switchFront();
    for (let y = 0; y < front.height; y += 1) {
      const row = front.data.slice(y * front.width * 4, (y + 1) * front.width * 4);
      photo.data.set(row, ((300 + y) * photo.width + 270) * 4);
    }
    const found = findFront(photo, 1);
    expect(found?.sure).toBe(true);
    expect(Math.abs(found!.corners[0][0] - 270)).toBeLessThan(6);
    expect(Math.abs(found!.corners[1][0] - 1330)).toBeLessThan(6);
  });

  it("hält ein Teil des Geräts nie für die Front und nimmt dann das ganze", () => {
    const photo = blank(1000, 700);
    // Fast quadratisches Gerät, nur das Schild darauf hat die Form einer Front
    box(photo, 100, 60, 800, 580, [225, 225, 225]);
    box(photo, 300, 300, 420, 40, [20, 20, 20]);
    const found = findFront(photo, 1);
    expect(found?.sure).toBe(false);
    expect(found!.corners).toEqual([
      [100, 60],
      [900, 60],
      [900, 640],
      [100, 640],
    ]);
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

describe("Rückseite", () => {
  const c14 = formOf({ kind: "strom", plug: "C14" })!;
  const near = (hole: Hole, x: number, y: number) => {
    expect(Math.abs((hole.x + hole.w / 2) * 2120 - x)).toBeLessThan(10);
    expect(Math.abs((hole.y + hole.h / 2) * 200 - y)).toBeLessThan(10);
  };

  it("findet Kaltgeräte-Eingänge an ihren drei Stiften, quer und hochkant", () => {
    const [flat, upright, ...more] = findInlets(switchBack(), 1);
    expect(more).toEqual([]);
    near(flat!, 1500, 100);
    near(upright!, 1900, 100);
    expect(flat!.w * 2120).toBeGreaterThan(flat!.h * 200);
    expect(upright!.h * 200).toBeGreaterThan(upright!.w * 2120);
    expect(findInlets(switchFront(), 1)).toEqual([]);
  });

  it("fasst Doppelbuchsen zusammen und fragt nach der Art", () => {
    const found = searchPorts(switchBack(), 1, "hinten", "switch");
    expect(found.map(({ kind, plug, holes, check }) => [kind, plug, holes.length, check])).toEqual([
      ["stacking", "", 4, true],
      ["strom", "C14", 2, undefined],
    ]);
    // Bei Servern nur Strom: Gitter sehen Anschlüssen zu ähnlich
    expect(searchPorts(switchBack(), 1, "hinten", "server")).toHaveLength(1);
    // Vorn keine Stromsuche und keine Nachfrage
    const front = searchPorts(switchFront(), 1, "vorn", "switch");
    expect(front.map(({ kind, check }) => [kind, check])).toEqual([
      ["kupfer", false],
      ["lwl", false],
    ]);
    expect(pairsOf(line(4))).toBeNull();
    expect(pairsOf(line(3))).toBeNull();
  });

  it("rastet beim Klick ein und nimmt sonst die übliche Größe", () => {
    const back = switchBack();
    near(snap(back, 1, [1505 / 2120, 0.45], c14), 1500, 100);
    const copper = formOf({ kind: "kupfer", plug: "" })!;
    const front = switchFront();
    const hole = snap(front, 1, [310 / 1060, 0.3], copper);
    expect([hole.x * 1060, hole.y * 100, hole.w * 1060, hole.h * 100].map(Math.round)).toEqual([
      300, 16, 28, 26,
    ]);
    // Neben jeder Öffnung, am Rand: bleibt im Bild
    const free = snap(front, 1, [0, 0], copper);
    expect([free.x, free.y]).toEqual([0, 0]);
    expect(free.w * 1060).toBeCloseTo((15 / 44.45) * 100, 0);
  });

  it("schätzt Anzahl und Reihen aus dem Rahmen, auch an senkrechten Leisten", () => {
    const copper = formOf({ kind: "kupfer", plug: "" })!;
    const frame = { x: 0.28, y: 0.1, w: 0.41, h: 0.8 };
    expect(guessCount(switchFront(), 1, frame, copper)).toEqual({ rows: 2, count: 24 });
    expect(shownUnits(blank(1060, 100), 1)).toBe(1);
    // 50 mm breit und einen Meter hoch
    const strip = blank(50, 1000);
    expect(shownUnits(strip, 1)).toBeCloseTo(1000 / 44.45, 1);
    const all = { x: 0.1, y: 0, w: 0.8, h: 0.6 };
    expect(guessCount(strip, shownUnits(strip, 1), all, c14)).toEqual({ rows: 1, count: 21 });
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
    const power = (plug: "C13" | "C19") => [block(4, { kind: "strom", plug })];
    expect(targetsOf(power("C13"), rows, "hinten")[0]?.key).toBe(2);
    expect(targetsOf(power("C19"), rows, "hinten")).toEqual([null]);
    // Ohne Steckerform passt eine Zeile, wenn die Richtung stimmt; das Bild ergänzt sie
    const open = [{ ...rows[2]!, plug: "" as const }];
    expect(targetsOf(power("C19"), open, "hinten")[0]?.key).toBe(2);
    expect(targetsOf([block(1, { kind: "strom", plug: "C14" })], open, "hinten")).toEqual([null]);
  });

  it("teilt Steckmodule nebeneinander, wenn die Zeilen so aufgeteilt sind", () => {
    const modules = block(8, {
      kind: "lwl",
      holes: [0, 1, 2, 3, 6, 7, 8, 9].map((at) => ({
        x: 0.5 + at * 0.03,
        y: 0.3,
        w: 0.02,
        h: 0.4,
      })),
    });
    const lwl = (prefix: string, count: number) => input({ kind: "lwl", prefix, count });
    const sizes = (...groups: ReturnType<typeof lwl>[]) =>
      likeRows([modules], portRows(groups), "vorn").map(({ holes }) => holes.length);
    expect(gapsOf(modules)).toEqual([4]);
    expect(sizes(lwl("", 16), lwl("A", 4), lwl("B", 4))).toEqual([4, 4]);
    expect(sizes(lwl("A", 8))).toEqual([8]);
    expect(sizes(lwl("A", 3), lwl("B", 5))).toEqual([8]);
    expect(sizes()).toEqual([8]);
    // Von Hand geteilt: Der erste behält die Zeile, der zweite findet seine
    const rows = portRows([lwl("A", 8), lwl("B", 4)]);
    const next = enterGroups(parted({ ...modules, row: 0 }, [4]), rows, "vorn", "switch");
    expect(next.rows.map(({ prefix, count }) => [prefix, count])).toEqual([
      ["A", "4"],
      ["B", "4"],
    ]);
  });

  it("behält die LWL-Form der Zeile, wenn das Bild sie offen lässt", () => {
    const rows = portRows([
      input({ kind: "lwl", prefix: "A", count: 2 }),
      input({ kind: "lwl", prefix: "B", count: 4, plug: "SFP" }),
    ]);
    // Gefunden wird nur „LWL“; es zählt die passende Anzahl
    const [found] = likeRows([block(4, { kind: "lwl" })], rows, "vorn");
    expect(found).toMatchObject({ kind: "lwl", plug: "SFP" });
    const next = enterGroups([block(4, { kind: "lwl" })], rows, "vorn", "switch");
    expect(next.rows.map(({ plug }) => plug)).toEqual(["", "SFP"]);
    expect(next.groups).toMatchObject([{ plug: "SFP", row: 1 }]);
    // Eine Form auf dem Bild ergänzt die Zeile ohne
    const drawn = enterGroups([block(2, { kind: "lwl", plug: "LC" })], rows, "vorn", "switch");
    expect(drawn.rows.map(({ prefix, plug }) => [prefix, plug])).toEqual([
      ["A", "LC"],
      ["B", "SFP"],
    ]);
    // Unter „Anschlüsse“ geändert oder weggenommen: Der Block folgt
    for (const plug of ["LC", ""] as const) {
      const changed = [rows[0]!, { ...rows[1]!, plug }];
      expect(followed(next.groups, changed)[0]).toMatchObject({ plug });
    }
  });

  it("ändert die Form an derselben Zeile, auch zurück auf ohne Angabe", () => {
    const rows = portRows([
      input({ kind: "lwl", prefix: "A" }),
      input({ kind: "lwl", prefix: "B", plug: "SFP" }),
    ]);
    const changed = (plug: "QSFP" | "") => block(4, { kind: "lwl", plug, former: 1 });
    const next = enterGroups([changed("QSFP")], rows, "vorn", "switch");
    expect(next.rows.map(({ prefix, plug }) => [prefix, plug])).toEqual([
      ["A", ""],
      ["B", "QSFP"],
    ]);
    const open = enterGroups([changed("")], rows, "vorn", "switch");
    expect(open.rows.map(({ prefix, plug }) => [prefix, plug])).toEqual([
      ["A", ""],
      ["B", ""],
    ]);
    expect(open.groups[0]!.row).toBe(1);
  });

  it("vertauscht beim Wechsel der Form keine Zeilen und kürzt keine andere", () => {
    const lwl = (prefix: string, plug: PortRow["plug"], count = 4) =>
      input({ kind: "lwl", prefix, plug, count });
    const both = portRows([lwl("A", "LC"), lwl("B", "SC")]);
    const [b, a] = [1, 0].map((former) => block(4, { kind: "lwl", plug: "", former }));
    const next = enterGroups([b!, a!], both, "vorn", "switch");
    expect(next.groups.map(({ row }) => row)).toEqual([1, 0]);
    expect(next.rows.map(({ plug }) => plug)).toEqual(["", ""]);
    // „B“ hat schon die neue Form, ist aber nicht eingezeichnet
    const rest = portRows([lwl("A", "LC"), lwl("B", "SC", 8)]);
    const one = enterGroups(
      [block(4, { kind: "lwl", plug: "SC", former: 0 })],
      rest,
      "vorn",
      "switch",
    );
    expect(one.rows.map(({ prefix, plug, count }) => [prefix, plug, count])).toEqual([
      ["A", "SC", "4"],
      ["B", "SC", "8"],
    ]);
    const power = portRows([
      input({ kind: "strom", prefix: "A", plug: "C13" }),
      input({ kind: "strom", prefix: "B", plug: "C19", count: 8 }),
    ]);
    const dose = [block(4, { kind: "strom", plug: "C19", former: 0 })];
    expect(targetsOf(dose, power, "vorn")[0]?.prefix).toBe("A");
  });

  it("schickt die Steckerform nur mit, wenn sie zur Art passt", () => {
    const sent = (kind: string, plug: PortRow["plug"]) =>
      portInput(portRows([{ ...input({ kind }), plug }]), "switch").map((entry) => [
        entry.plug,
        entry.flow,
      ]);
    expect(sent("lwl", "LC")).toEqual([["LC", ""]]);
    expect(sent("lwl", "C13")).toEqual([["", ""]]);
    expect(sent("kupfer", "LC")).toEqual([["", ""]]);
    expect(sent("strom", "C13")).toEqual([["C13", "ausgang"]]);
    expect(sent("strom", "LC")).toEqual([["", ""]]);
  });

  it("übernimmt eine neue Art der Zeile und nimmt nie einen gebrauchten Schlüssel", () => {
    const { groups, rows: mine } = enterGroups([block(4)], [], "vorn", "switch");
    const changed = [{ ...mine[0]!, kind: "lwl" }];
    expect(followed(groups, changed)[0]).toMatchObject({ kind: "lwl", row: mine[0]!.key });
    const again = enterGroups([block(2)], [], "vorn", "switch");
    expect(again.rows[0]!.key).not.toBe(mine[0]!.key);
    expect(layoutOf(groups, [{ ...again.rows[0]!, kind: "strom" }], "vorn")).toEqual([]);
  });

  it("gibt den Platz einer gelöschten oder verschobenen Zeile keiner anderen", () => {
    const [a, b] = portRows([
      input({ kind: "lwl", prefix: "A" }),
      input({ kind: "lwl", prefix: "B" }),
    ]) as [PortRow, PortRow];
    const drawn = [block(4, { kind: "lwl", row: a.key })];
    expect(layoutOf(drawn, [a, b], "vorn")).toMatchObject([{ prefix: "A" }]);
    for (const rows of [[b], [{ ...a, side: "hinten" as const }, b]]) {
      expect(layoutOf(drawn, rows, "vorn")).toEqual([]);
      expect(allEntered(drawn, rows, "vorn")).toBe(false);
    }
  });

  it("kürzt lange Arten für die Bezeichnung und warnt vor zu vielen Zeilen", () => {
    const own = [1, 2].map(() => block(4, { kind: "Glasfaser Spezialmodul XY" }));
    const { rows } = enterGroups(own, [], "vorn", "switch");
    expect(rows.map(({ prefix }) => prefix)).toEqual([
      "Glasfaser Spezialm",
      "Glasfaser Spezialm B",
    ]);
    const many = portRows(Array.from({ length: 13 }, (_, at) => input({ prefix: `P${at}` })));
    expect(portProblems(many.slice(1), "switch")).toEqual([]);
    expect(portProblems(many, "switch")).toMatchObject([
      { text: expect.stringMatching(/^Mehr als 12 Zeilen/) as string },
    ]);
  });

  it("erkennt zwei Reihen auch bei einzeln gesetzten Anschlüssen", () => {
    const at = (x: number, y: number) => ({ x, y, w: 0.02, h: 0.3 });
    expect(linesOf([at(0.1, 0.1), at(0.1, 0.5), at(0.13, 0.1)])).toBe(2);
    expect(linesOf([at(0.1, 0.1), at(0.13, 0.12)])).toBe(1);
    // Senkrechte Leiste
    expect(linesOf([at(0.1, 0.1), at(0.1, 0.5)])).toBe(1);
  });

  it("stellt die Zeile um, wenn sich die Art eines Blocks ändert", () => {
    const before = enterGroups([block(4, { kind: "lwl" })], [], "hinten", "switch");
    expect(before.rows).toMatchObject([{ kind: "lwl", prefix: "SFP" }]);
    const { row, ...changed } = { ...before.groups[0]!, kind: "stacking" };
    const next = enterGroups([{ ...changed, former: row }], before.rows, "hinten", "switch");
    expect(next.rows).toMatchObject([{ kind: "stacking", prefix: "Stack", count: "4" }]);
    // Eine eigene Bezeichnung bleibt
    const named = [{ ...before.rows[0]!, prefix: "Uplink" }];
    const kept = enterGroups([{ ...changed, former: row }], named, "hinten", "switch");
    expect(kept.rows).toMatchObject([{ kind: "stacking", prefix: "Uplink" }]);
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
      [block(22, { rows: 2 }), block(2, { kind: "strom", plug: "C20" }), block(3)],
      rows,
      "vorn",
      "switch",
    );
    expect(next.rows[0]).toMatchObject({ count: "22", rows: 2, prefix: "" });
    expect(next.rows.slice(3)).toMatchObject([
      { kind: "strom", prefix: "Netzteil", plug: "C20", flow: "eingang", side: "vorn" },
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
