import { describe, expect, it } from "vitest";
import { needsFlag, placeFlags, rememberLast, type Px } from "./planFlags";

const size = { width: 900, height: 400 };
const small = (id: number, x: number, y: number) => ({
  id,
  text: `0.9${id}`,
  box: { x, y, w: 14, h: 24 },
});
const touch = (a: Px, b: Px) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("Fähnchen kleiner Technikräume", () => {
  it("braucht nur ein Raum, in den sein Schild nicht passt oder der kaum zu treffen ist", () => {
    expect(needsFlag({ x: 0, y: 0, w: 14, h: 24 }, "0.91")).toBe(true);
    expect(needsFlag({ x: 0, y: 0, w: 120, h: 30 }, "0.91")).toBe(true);
    expect(needsFlag({ x: 0, y: 0, w: 120, h: 80 }, "0.91")).toBe(false);
  });

  it("liegt auch bei Räumen dicht nebeneinander frei und im Grundriss", () => {
    const rooms = [small(1, 300, 40), small(2, 318, 40), small(3, 336, 40), small(4, 354, 40)];
    const flags = [...placeFlags(rooms, [], size).values()];
    expect(flags).toHaveLength(4);
    flags.forEach((flag, index) => {
      expect(flag.x).toBeGreaterThanOrEqual(0);
      expect(flag.y).toBeGreaterThanOrEqual(0);
      expect(flag.x + flag.w).toBeLessThanOrEqual(size.width);
      expect(flag.y + flag.h).toBeLessThanOrEqual(size.height);
      expect(rooms.some((room) => touch(flag, room.box))).toBe(false);
      expect(flags.slice(index + 1).some((other) => touch(flag, other))).toBe(false);
    });
  });

  it("weicht einem Access Point aus", () => {
    const room = small(1, 400, 180);
    const free = placeFlags([room], [], size).get(1);
    expect(free).toBeDefined();
    const point = { box: free as Px, weight: 1600 };
    const moved = placeFlags([room], [point], size).get(1);
    expect(touch(moved as Px, point.box)).toBe(false);
  });

  it("darf nur bei schmalem Grundriss über ihm stehen", () => {
    const room = small(1, 100, 2);
    const rest = [{ box: { x: 0, y: 0, w: 300, h: 120 }, weight: 5000 }];
    const flat = { width: 300, height: 120 };
    expect(placeFlags([room], rest, flat, true).get(1)?.y).toBeLessThan(0);
    expect(placeFlags([room], rest, flat).get(1)?.y).toBeGreaterThanOrEqual(0);
  });
});

describe("rememberLast", () => {
  it("rechnet nur neu, wenn sich etwas ändert", () => {
    let runs = 0;
    const work = rememberLast((list: number[]) => {
      runs += 1;
      return list.length;
    });
    expect([work([1, 2]), work([1, 2]), work([1])]).toEqual([2, 2, 1]);
    expect(runs).toBe(2);
  });
});
