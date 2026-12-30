import { afterEach, describe, expect, it, vi } from "vitest";
import {
  between,
  CameraControl,
  heldIn,
  viewOf,
  wholeScale,
  wholeView,
  zoomedAt,
  type View,
} from "./cableCamera";
import type { Plan } from "./cableLayout";

const frame = { width: 1032, height: 632 };
const size = (width: number, height: number) => ({ width, height });

describe("Ausschnitt der Zeichnung", () => {
  it("zeigt alles, aber nie größer als das Original", () => {
    expect(wholeScale(frame, size(500, 400))).toBe(1);
    expect(wholeScale(frame, size(4000, 500))).toBe(0.25);
    expect(wholeScale(frame, size(1000, 2400))).toBe(0.25);
    expect(wholeView(frame, size(4000, 500))).toEqual({ x: 16, y: 60, scale: 0.25 });
  });

  it("lässt immer ein Stück der Zeichnung auf der Fläche", () => {
    const plan = size(1000, 600);
    expect(heldIn({ x: 9000, y: -9000, scale: 1 }, frame, plan)).toMatchObject({
      x: expect.closeTo(1032 - 412.8) as number,
      y: expect.closeTo(252.8 - 600) as number,
    });
    expect(heldIn({ x: 0, y: 0, scale: 0.01 }, frame, plan).scale).toBeCloseTo(0.6);
    expect(heldIn({ x: 0, y: 0, scale: 99 }, frame, plan).scale).toBe(2.6);
  });

  it("fährt nur zu einem Weg, der nicht ganz zu sehen ist", () => {
    const plan = size(4000, 600);
    const now = { x: 0, y: 0, scale: 1 };
    expect(viewOf({ left: 10, top: 10, right: 500, bottom: 300 }, now, frame, plan)).toBeNull();
    const to = viewOf({ left: 2000, top: 100, right: 2500, bottom: 300 }, now, frame, plan);
    expect(to).toEqual({ x: 516 - 2250, y: 316 - 200, scale: 1 });
    // Ein langer Weg verkleinert, bis Anfang und Ende passen
    const long = viewOf({ left: 0, top: 0, right: 2000, bottom: 300 }, now, frame, plan);
    expect(long?.scale).toBe(0.5);
  });

  it("hält beim Zoomen den Punkt unter dem Zeiger", () => {
    const now = { x: 40, y: 20, scale: 0.5 };
    const next = zoomedAt(now, 1.7, { x: 300, y: 200 }, 0.2);
    expect((300 - next.x) / next.scale).toBeCloseTo((300 - now.x) / now.scale);
    expect((200 - next.y) / next.scale).toBeCloseTo((200 - now.y) / now.scale);
  });

  it("beginnt und endet eine Fahrt genau an ihren Enden", () => {
    const from = { x: 10, y: 20, scale: 0.4 };
    const to = { x: -300, y: 50, scale: 1.2 };
    const first = between(from, to, 0, frame);
    expect(first.x).toBeCloseTo(from.x);
    expect(first.scale).toBeCloseTo(from.scale);
    expect(between(from, to, 0.999999, frame).x).toBeCloseTo(to.x, 1);
    expect(between(from, to, 1, frame)).toBe(to);
  });
});

describe("Kamera", () => {
  afterEach(() => vi.unstubAllGlobals());
  const planOf = (room: number, x: number, width = 1000) =>
    ({
      width,
      height: 600,
      dividers: [],
      racks: [{ rack: { id: 1, room: { id: room } }, x, y: 80 }],
    }) as unknown as Plan;
  const setUp = () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    let view: View | undefined;
    const camera = new CameraControl(document.createElement("div"), svg, (next) => (view = next));
    camera.resize(frame);
    camera.setPlan(planOf(5, 70));
    return {
      camera,
      left: () => Number(/-?[\d.]+/.exec(svg.style.transform)?.[0]),
      view: () => view,
    };
  };

  it("lässt das Rack liegen, wenn sich die Zeichnung ändert, und beginnt im neuen Raum neu", () => {
    const { camera, left } = setUp();
    const whole = left();
    camera.moveBy(-100, 0);
    expect(left()).toBe(whole - 100);
    camera.setPlan(planOf(5, 90));
    expect(left()).toBe(whole - 120);
    camera.setPlan(planOf(6, 90));
    expect(left()).toBe(whole);
  });

  it("bleibt bei „Alles zeigen“, auch wenn Fenster oder Zeichnung sich ändern", () => {
    const { camera, left } = setUp();
    camera.resize({ width: 2032, height: 1200 });
    expect(left()).toBe(516);
    camera.setPlan(planOf(5, 70, 2000));
    expect(left()).toBe(16);
  });

  it("beginnt mit einem lesbaren Ausschnitt, wenn alles zu klein wäre", () => {
    const { camera, view } = setUp();
    camera.setPlan(planOf(6, 70, 9000));
    expect(view()).toMatchObject({ scale: 0.45, all: false });
  });

  it("fährt weiter zum Ziel, wenn sich die Fläche unterwegs ändert", () => {
    const { camera, left } = setUp();
    camera.setPlan(planOf(6, 70, 9000));
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    let run: FrameRequestCallback = () => undefined;
    vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => {
      run = next;
      return 1;
    });
    const target = { left: 8000, top: 100, right: 8200, bottom: 200 };
    camera.goTo(target);
    camera.resize({ width: 1032, height: 900 });
    run(performance.now() + 1000);
    // Maßstab 0,7: Das Ziel steht in der Mitte der Fläche
    expect(left()).toBeCloseTo(516 - 8100 * 0.7);
    // Angekommen: Eine weitere Änderung bewegt nichts mehr
    camera.moveBy(-50, 0);
    camera.resize({ width: 1032, height: 700 });
    expect(left()).toBeCloseTo(516 - 8100 * 0.7 - 50);
  });

  it("gleitet bei reduzierter Bewegung nicht nach", () => {
    const { camera } = setUp();
    const frames = vi.fn();
    vi.stubGlobal("requestAnimationFrame", frames);
    camera.glide(2, 0);
    expect(frames).not.toHaveBeenCalled();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    camera.glide(2, 0);
    expect(frames).toHaveBeenCalled();
    camera.destroy();
  });
});
