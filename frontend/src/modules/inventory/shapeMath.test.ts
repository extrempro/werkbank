import { describe, expect, it } from "vitest";
import { boxOf, isSimple, quad, sidesOf, type Pt } from "./planGeometry";
import {
  closeSquare,
  combine,
  dragSquare,
  isRectangle,
  simplify,
  slideSide,
  snapToWalls,
  squarePoint,
  type Combine,
} from "./shapeMath";

const HALL = quad([100, 100], [500, 160]);
const area = (points: readonly Pt[]) =>
  Math.abs(sidesOf(points).reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0) / 2);

function shape(room: readonly Pt[], rect: readonly Pt[], how: Combine): Pt[] {
  const joined = combine(room, rect, how);
  if ("problem" in joined) {
    throw new Error(joined.problem);
  }
  expect(isSimple(joined.points)).toBe(true);
  return joined.points;
}
const problem = (room: readonly Pt[], rect: readonly Pt[], how: Combine) => {
  const joined = combine(room, rect, how);
  return "problem" in joined ? joined.problem : "";
};

describe("Rechteck anbauen", () => {
  it.each([
    ["T, nur berührend", quad([250, 160], [310, 400]), 8, 24000 + 60 * 240],
    ["T, überlappend", quad([250, 130], [310, 400]), 8, 24000 + 60 * 240],
    ["Kreuz", quad([250, 40], [310, 400]), 12, 24000 + 60 * 300],
    ["L", quad([440, 160], [500, 400]), 6, 24000 + 60 * 240],
    ["bündig verlängert", quad([500, 100], [600, 160]), 4, 30000],
    ["schon darin", quad([200, 110], [300, 150]), 4, 24000],
    ["ganz darüber", quad([50, 50], [600, 300]), 4, 550 * 250],
  ] as const)("%s", (_, rect, corners, size) => {
    const points = shape(HALL, rect, "plus");
    expect(points).toHaveLength(corners);
    expect(area(points)).toBeCloseTo(size, 3);
  });

  it("geht unabhängig von der Richtung, in der gezeichnet wurde", () => {
    const rect = quad([250, 160], [310, 400]);
    expect(shape([...HALL].reverse(), [...rect].reverse(), "plus")).toHaveLength(8);
  });

  it("baut auch an schräge Räume an", () => {
    const slanted: Pt[] = [
      [100, 100],
      [300, 140],
      [280, 300],
      [90, 260],
    ];
    const points = shape(slanted, quad([150, 200], [200, 400]), "plus");
    expect(points.length).toBeGreaterThan(6);
    expect(boxOf(points).bottom).toBe(400);
  });

  it("nennt den Grund, wenn kein einzelner Umriss entsteht", () => {
    expect(problem(HALL, quad([600, 300], [700, 400]), "plus")).toMatch(/berühren/);
    const open = shape(
      shape(HALL, quad([100, 160], [160, 400]), "plus"),
      quad([440, 160], [500, 400]),
      "plus",
    );
    expect(problem(open, quad([100, 380], [500, 440]), "plus")).toMatch(/Rundgang/);
  });
});

describe("Rechteck ausschneiden", () => {
  const room = quad([100, 100], [500, 400]);

  it.each([
    ["Ecke", quad([400, 300], [600, 500]), 6, 120000 - 100 * 100],
    ["Nische an der Wand", quad([250, 80], [300, 200]), 8, 120000 - 50 * 100],
    ["ganze Seite", quad([400, 50], [600, 500]), 4, 300 * 300],
  ] as const)("%s", (_, rect, corners, size) => {
    const points = shape(room, rect, "minus");
    expect(points).toHaveLength(corners);
    expect(area(points)).toBeCloseTo(size, 3);
  });

  it.each([
    ["Loch", quad([200, 200], [300, 300]), /Loch/],
    ["zwei Teile", quad([250, 50], [300, 450]), /zwei Teile/],
    ["daneben", quad([600, 100], [700, 200]), /neben dem Raum/],
    ["alles weg", quad([50, 50], [600, 500]), /nichts übrig/],
  ] as const)("lehnt ab: %s", (_, rect, reason) => {
    expect(problem(room, rect, "minus")).toMatch(reason);
  });
});

describe("Rechte Winkel", () => {
  it("lässt überflüssige Ecken weg", () => {
    expect(
      simplify([
        [0, 0],
        [50, 0],
        [100, 0],
        [100, 100],
        [100, 100],
        [0, 100],
      ]),
    ).toHaveLength(4);
  });

  it("schließt mit der fehlenden Ecke", () => {
    const points = closeSquare([
      [0, 0],
      [100, 0],
      [100, 60],
    ]);
    expect(points).toHaveLength(4);
    expect(isRectangle(points)).toBe(true);
  });

  it("nimmt beim Ziehen einer Ecke die Nachbarn mit", () => {
    const ell: Pt[] = [
      [0, 0],
      [100, 0],
      [100, 50],
      [40, 50],
      [40, 90],
      [0, 90],
    ];
    const points = dragSquare(ell, 2, [120, 60]);
    expect(points[1]).toEqual([120, 0]);
    expect(points[3]).toEqual([40, 60]);
    expect(points[4]).toEqual([40, 90]);
  });

  it("verschiebt eine Wand nur quer", () => {
    expect(slideSide(quad([0, 0], [100, 50]), 1, [130, 999])).toEqual(quad([0, 0], [130, 50]));
  });

  it("rastet auf gleicher Höhe mit Ecken und an Wänden ein", () => {
    const start: Pt = [100, 100];
    expect(squarePoint([297, 104], start, [], [start], 8).point).toEqual([297, 100]);
    const wall = quad([300, 50], [400, 200]);
    expect(squarePoint([297, 104], start, [wall], [start], 8).point).toEqual([300, 100]);
    const draft: Pt[] = [
      [100, 300],
      [500, 300],
      [500, 100],
    ];
    const back = squarePoint([103, 98], [500, 100], [], draft, 8);
    expect(back.point).toEqual([100, 100]);
    expect(back.guide.lines).toHaveLength(1);
  });

  it("findet lange Wände, deren Ecken weit weg sind", () => {
    const near = snapToWalls([300, 156], HALL, 8);
    expect(near.point).toEqual([300, 160]);
    expect(near.guide.lines).toHaveLength(1);
    expect(snapToWalls([300, 130], HALL, 8).point).toEqual([300, 130]);
  });
});
