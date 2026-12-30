import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawFront } from "./drawFront";
import { findPorts, type HoleGroup } from "./holes";
import { trace } from "./trace";
import { blank, box, colorAt, switchFront } from "./testPictures";

/** jsdom hat keine Zeichenfläche; diese merkt sich, was geschrieben und gemalt wird */
const texts: string[] = [];
const calls: string[] = [];
beforeEach(() => {
  texts.length = 0;
  calls.length = 0;
  const context = new Proxy(
    {},
    {
      get: (_, name: string) => {
        if (name === "measureText") {
          return () => ({ width: 60 });
        }
        if (name === "createLinearGradient") {
          return () => ({ addColorStop: vi.fn() });
        }
        if (name === "getImageData") {
          return (_x: number, _y: number, width: number, height: number) => blank(width, height);
        }
        return (...args: unknown[]) => {
          calls.push(name);
          if (name === "fillText") {
            texts.push(String(args[0]));
          }
        };
      },
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Gezeichnete Front", () => {
  it("nummeriert jeden Anschluss und schreibt den Namen dazu, wenn Platz ist", () => {
    const front = switchFront();
    const drawing = drawFront(front, findPorts(front, 1), "SW-24", 1);
    expect(drawing.width).toBe(1600);
    expect(drawing.width / drawing.height).toBeCloseTo(10.6, 1);
    expect(texts.filter((text) => /^\d+$/.test(text))).toHaveLength(28);
    expect(texts).toContain("SW-24");
  });

  it("zeichnet Geräte ohne Netzwerkreihen aus dem Foto nach, Steckdosen in ihrer Form", () => {
    const front = blank(200, 40, [40, 40, 40]);
    const outlets: HoleGroup = {
      holes: [
        { x: 0.1, y: 0.2, w: 0.1, h: 0.5 },
        { x: 0.3, y: 0.2, w: 0.1, h: 0.5 },
      ],
      rows: 1,
      kind: "strom",
      plug: "Schuko",
      order: "wechsel",
    };
    drawFront(front, [], "USV", 2);
    expect(calls).toEqual([]);
    drawFront(front, [outlets], "USV", 2);
    // je Dose die Mulde und zwei Löcher
    expect(calls.filter((name) => name === "arc")).toHaveLength(6);
    for (const plug of ["C13", "C14", "C19", "C20"] as const) {
      calls.length = 0;
      drawFront(front, [{ ...outlets, plug }], "USV", 2);
      expect(calls.filter((name) => name === "fillRect")).toHaveLength(6);
    }
    expect(texts).toEqual([]);
  });

  it("behält Flächen und Farben und lässt Kleinkram weg", () => {
    const front = blank(400, 80, [40, 40, 40]);
    box(front, 40, 20, 120, 40, [200, 30, 30]);
    box(front, 300, 40, 2, 2, [250, 250, 250]);
    const flat = trace(front);
    const at = (x: number, y: number) =>
      colorAt(flat, Math.round((x / 400) * flat.width), Math.round((y / 80) * flat.height));
    expect(at(100, 40)[0]).toBeGreaterThan(150);
    expect(at(250, 40)[0]).toBeLessThan(80);
    expect(at(301, 41)[0]).toBeLessThan(80);
  });
});
