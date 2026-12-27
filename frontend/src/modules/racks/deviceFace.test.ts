import { describe, expect, it } from "vitest";
import { bodyOf, faceShapes } from "./deviceFace";

const at = (units: number, front = true, free = true) => ({
  width: 290,
  height: units * 24,
  unit: 24,
  front,
  free,
});
const count = (kind: string, units: number, front = true, free = true) =>
  faceShapes({ kind, units }, at(units, front, free)).length;

describe("Gezeichnete Blenden", () => {
  it("kennt je Art eine Farbe, auch für unbekannte", () => {
    expect(bodyOf("patchfeld")).not.toBe(bodyOf("switch"));
    expect(bodyOf("gibt-es-nicht")).toBe(bodyOf("sonstiges"));
  });

  it("zeichnet Schrauben je Höheneinheit, auch bei halben", () => {
    expect(count("switch", 0.5)).toBe(2);
    expect(count("switch", 1)).toBe(2);
    expect(count("switch", 3)).toBe(6);
  });

  it("zeichnet Laufwerke, Lüftung und Anzeige nur, wo keine Anschlüsse sitzen", () => {
    expect(count("server", 1)).toBe(2 + 4 * 3 + 2);
    expect(count("server", 2)).toBe(4 + 8 * 3 + 2);
    expect(count("speicher", 3)).toBe(6 + 12 * 3 + 2);
    expect(count("usv", 2)).toBe(4 + 2 + 7);
    expect(count("server", 1, false)).toBe(2 + 6);
    expect(count("server", 1, true, false)).toBe(2);
  });

  it("bleibt auf dem Gerät", () => {
    for (const kind of ["server", "speicher", "usv", "switch"]) {
      for (const units of [0.5, 1, 1.5, 4]) {
        for (const front of [true, false]) {
          for (const shape of faceShapes({ kind, units }, at(units, front))) {
            const [w, h] = shape.form === "rect" ? [shape.w, shape.h] : [shape.r, shape.r];
            expect(Math.min(w, h, shape.x, shape.y)).toBeGreaterThan(0);
            expect(shape.x + w).toBeLessThan(290);
            expect(shape.y + h).toBeLessThan(units * 24);
          }
        }
      }
    }
  });
});
