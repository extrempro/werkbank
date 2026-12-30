import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plug } from "../api";
import { drawFront } from "./drawFront";
import { findExtras, findPorts, type HoleGroup } from "./holes";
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
    // Alle Formen in einem Durchgang: Das Nachzeichnen dauert
    const iec = (["C13", "C14", "C19", "C20"] as const).map((plug) => ({ ...outlets, plug }));
    drawFront(front, [outlets, ...iec], "USV", 2);
    // Schuko: je Dose die Mulde und zwei Löcher, sonst drei Kontakte
    expect(calls.filter((name) => name === "arc")).toHaveLength(6);
    expect(calls.filter((name) => name === "fillRect")).toHaveLength(24);
    expect(texts).toEqual([]);
  });

  it("dreht hochkant sitzende Stecker und zeichnet Stacking als Doppelbuchse", () => {
    const front = blank(1060, 100, [40, 40, 40]);
    const at = (x: number, w: number, h: number) => ({ x, y: 0.2, w, h });
    const inlet: HoleGroup = {
      holes: [at(0.8, 0.05, 0.3), at(0.9, 0.03, 0.6)],
      rows: 1,
      kind: "strom",
      plug: "C14",
      order: "wechsel",
    };
    const stack = [0.1, 0.2, 0.3, 0.4].map((x) => at(x, 0.06, 0.25));
    drawFront(front, [inlet, { ...inlet, holes: stack, kind: "stacking", plug: "" }], "SW", 1);
    expect(calls.filter((name) => name === "rotate")).toHaveLength(1);
    expect(calls.filter((name) => name === "restore")).toHaveLength(1);
    // Kein Käfig: Der hätte einen Rahmen
    expect(calls).not.toContain("strokeRect");
  });

  it("zeichnet jede LWL-Form anders, auch auf dem nachgezeichneten Foto", () => {
    const front = blank(1060, 100, [40, 40, 40]);
    const group = (plug: Plug, x: number, count: number): HoleGroup => ({
      holes: Array.from({ length: count }, (_, at) => ({
        x: x + at * 0.03,
        y: 0.3,
        w: 0.025,
        h: 0.2,
      })),
      rows: 1,
      kind: "lwl",
      plug,
      order: "wechsel",
    });
    const plugs = ["SFP", "QSFP", "LC", "SC", "ST", "E2000", "MPO"] as const;
    const signs = plugs.map((plug) => {
      calls.length = 0;
      drawFront(front, [group(plug, 0.1, 4)], "", 1);
      return calls.join(" ");
    });
    // LC und SC unterscheiden sich nur in der Größe
    expect(new Set(signs).size).toBe(plugs.length - 1);
    // Zwei Anschlüsse ergeben keine Reihe: Das Foto wird nachgezeichnet, die Buchsen stehen darin
    calls.length = 0;
    drawFront(front, [group("LC", 0.1, 2)], "", 1);
    expect(calls.filter((name) => name === "arc")).toHaveLength(4);
    expect(texts.filter((text) => /^\d+$/.test(text))).toHaveLength(28);
  });

  it("hält runde Lüfter nicht für einzelne Buchsen", () => {
    const front = blank(1060, 100, [170, 170, 170]);
    for (let y = -15; y <= 15; y += 1) {
      const half = Math.round(Math.sqrt(225 - y * y));
      box(front, 500 - half, 50 + y, half * 2, 1, [10, 10, 10]);
    }
    box(front, 700, 35, 28, 26, [10, 10, 10]);
    const { single } = findExtras(front, 1, []);
    expect(single).toHaveLength(1);
    expect(single[0]!.x).toBeCloseTo(700 / 1060, 2);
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
