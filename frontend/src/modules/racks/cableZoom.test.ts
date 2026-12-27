import { describe, expect, it } from "vitest";
import type { Plan } from "./cableLayout";
import { scalesOf } from "./cableZoom";

const plan = (width: number, height: number, below?: boolean) =>
  ({ width, height, dividers: below === undefined ? [] : [{ below }] }) as unknown as Plan;
const frame = { width: 1000, height: 600 };

describe("Maßstab der Zeichnung", () => {
  it("zeigt möglichst alle Racks, aber nie unlesbar klein oder vergrößert", () => {
    expect(scalesOf(frame, plan(500, 500), null)).toEqual({ normal: 1, least: 1 });
    expect(scalesOf(frame, plan(1250, 500), null).normal).toBe(0.8);
    expect(scalesOf(frame, plan(4000, 500), null).normal).toBe(0.57);
  });

  it("lässt sich herauszoomen, bis Breite und Höhe passen", () => {
    expect(scalesOf(frame, plan(4000, 500), null).least).toBe(0.25);
    expect(scalesOf(frame, plan(1000, 2400), null).least).toBe(0.25);
  });

  it("wird mit einem Ziel daneben kleiner, darunter so breit wie der Rahmen", () => {
    expect(scalesOf(frame, plan(2400, 500, false), 400).normal).toBe(0.5);
    expect(scalesOf(frame, plan(9000, 500, false), 0).normal).toBe(0.31);
    expect(scalesOf(frame, plan(1250, 500, true), null).normal).toBe(0.8);
  });

  it("nimmt volle Größe, solange der Rahmen unbekannt ist", () => {
    expect(scalesOf({ width: 0, height: 0 }, plan(4000, 500), null)).toEqual({
      normal: 1,
      least: 1,
    });
  });
});
