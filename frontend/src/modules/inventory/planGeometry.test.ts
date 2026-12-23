import { describe, expect, it } from "vitest";
import {
  contains,
  dragRectCorner,
  isSimple,
  keepInside,
  labelPoint,
  nextNumber,
  quad,
  snapMove,
  snapPoint,
  tagSpot,
  type Pt,
} from "./planGeometry";

const neighbour = quad([100, 100], [200, 200]);
const slanted: Pt[] = [
  [300, 100],
  [400, 140],
  [360, 240],
  [260, 200],
];

describe("Einrasten", () => {
  it("nimmt zuerst eine Ecke, dann die Wand", () => {
    expect(snapPoint([205, 196], [neighbour], 14, false).point).toEqual([200, 200]);
    expect(snapPoint([206, 150], [neighbour], 14, false).point).toEqual([200, 150]);
    expect(snapPoint([230, 150], [neighbour], 14, false).point).toEqual([230, 150]);
  });

  it("richtet beim Rechteck an der Höhe des Nachbarn aus", () => {
    const { point, guide } = snapPoint([260, 105], [neighbour], 14, true);
    expect(point).toEqual([260, 100]);
    expect(guide.lines).toHaveLength(1);
  });

  it("legt einen Raum beim Verschieben bündig an die Wand", () => {
    const { points, guide } = snapMove(quad([208, 130], [280, 170]), [neighbour], 12);
    expect(points[0]).toEqual([200, 130]);
    expect(guide.lines).toHaveLength(1);
  });

  it("legt auch schräge Räume bündig aneinander", () => {
    // gleiche Neigung, 6 neben der rechten Seite und ein Stück nach unten versetzt
    const start = slanted.map<Pt>(([x, y]) => [x + 100 + 4 - 12, y + 40 + 3 + 30]);
    const { points, guide } = snapMove(start, [slanted], 12);
    const [a, b] = [slanted[1]!, slanted[2]!];
    const off = (at: Pt) =>
      Math.abs((b[0] - a[0]) * (at[1] - a[1]) - (b[1] - a[1]) * (at[0] - a[0])) / 107.7;
    expect(guide.lines).toHaveLength(1);
    expect(off(points[0]!)).toBeLessThan(0.01);
    expect(off(points[3]!)).toBeLessThan(0.01);
  });

  it("lässt den Raum ohne Nachbarn in der Nähe, wo er ist", () => {
    const room = quad([500, 500], [600, 600]);
    expect(snapMove(room, [neighbour], 12).points).toEqual(room);
  });
});

describe("Umriss", () => {
  it("erkennt gekreuzte Seiten", () => {
    expect(isSimple(slanted)).toBe(true);
    expect(isSimple([slanted[0]!, slanted[2]!, slanted[1]!, slanted[3]!])).toBe(false);
    // U-Form: zwei Seiten auf einer Geraden, die sich nicht berühren
    const angles: Pt[] = [
      [0, 0],
      [30, 0],
      [30, 50],
      [60, 50],
      [60, 0],
      [90, 0],
      [90, 90],
      [0, 90],
    ];
    expect(isSimple(angles)).toBe(true);
    // Einschnitt bis auf die untere Seite
    expect(isSimple(angles.map(([x, y]) => [x, y === 50 ? 90 : y]))).toBe(false);
  });

  it("zieht am Rechteck nur die Ecke und ihre Nachbarn", () => {
    expect(dragRectCorner(neighbour, 2, [250, 300])).toEqual(quad([100, 100], [250, 300]));
  });

  it("bleibt auf dem Grundriss", () => {
    expect(keepInside(quad([-20, 50], [80, 720]), 700)[0]).toEqual([0, 30]);
  });

  it("beschriftet innen, auch bei einem Winkel", () => {
    const angle: Pt[] = [
      [0, 0],
      [300, 0],
      [300, 60],
      [60, 60],
      [60, 300],
      [0, 300],
    ];
    expect(contains(angle, labelPoint(angle))).toBe(true);
  });
});

describe("Nummer vorschlagen", () => {
  const rooms = [
    { number: "2.11", points: quad([0, 0], [100, 100]) },
    { number: "2.12", points: quad([100, 0], [200, 100]) },
    { number: "Lager", points: quad([200, 0], [300, 100]) },
  ];
  it("nimmt die nächste freie neben dem Nachbarn", () => {
    expect(nextNumber([260, 50], rooms)).toBe("2.13");
    expect(nextNumber([10, 50], rooms)).toBe("2.10");
  });
  it("schlägt ohne Nummern nichts vor", () => {
    expect(nextNumber([0, 0], [rooms[2]!])).toBe("");
  });
});

describe("Nummernschild", () => {
  it("steht links oben an der Ecke und ragt in den Raum", () => {
    expect(tagSpot(neighbour, [40, 20])).toEqual({ at: [100, 100], x: 1, y: 1 });
  });
  it("weicht einem Arbeitsplatz aus", () => {
    expect(tagSpot(neighbour, [40, 20], [[115, 110]])).toEqual({ at: [200, 100], x: -1, y: 1 });
  });
  it("bleibt in schrägen Räumen mit der Mitte im Raum", () => {
    const { at, x, y } = tagSpot(slanted, [40, 20]);
    expect(slanted).toContainEqual(at);
    expect(contains(slanted, [at[0] + x * 20, at[1] + y * 10])).toBe(true);
  });
});
