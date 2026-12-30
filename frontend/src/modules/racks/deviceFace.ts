/**
 * Gezeichnete Vorder- und Rückseiten der Geräte: einfache Formen, abgeleitet aus Art und Höhe des
 * Geräts, denn wie es wirklich aussieht, weiß die Werkbank nicht. Ohne React und ohne Browser.
 */

import type { Cassette } from "./api";
import { SLOT_WIDTH, slotX } from "./cableLayout";
import { ALL_SLOTS, CASSETTE_COLORS, FRAME, stateOf } from "./cassettes";

export type Shape =
  | { form: "rect"; x: number; y: number; w: number; h: number; r: number; fill: string }
  | { form: "circle"; x: number; y: number; r: number; fill: string };

const COLORS: Record<string, string> = {
  patchfeld: "#c8ced8",
  kabelfuehrung: "#4a5160",
  fachboden: "#6b7280",
  blende: "#565d6b",
  firewall: "#dfe3ea",
  switch: "#333c4a",
  router: "#28303c",
  server: "#3b414b",
  speicher: "#23272e",
  usv: "#1d2026",
  leiste: "#1d2026",
  kassettenrahmen: "#23272e",
};
const LIGHT = new Set(["patchfeld", "firewall"]);
const HOLE = "#0c0f14";
const DISPLAY = "#0b3b44";
const LAMP = "#5be08a";
/** Bereich rechts vom Namen, in dem Laufwerke, Anzeigen und Lüftung sitzen */
const FROM = 104;
const TO = 258;

/** Patchfeld mit LWL; heller als Switches, dunkler als Patchfelder mit Kupfer */
export const FIBRE_BODY = "#58aaa8";

/** Farbe des Gehäuses; ein Patchfeld nur mit LWL hat seine eigene */
export const bodyOf = (kind: string, media: readonly string[] = []) =>
  media.join() === "lwl" ? FIBRE_BODY : (COLORS[kind] ?? "#3f4651");

type Spot = { x: number; w: number };

/** Führt ein Patchfeld beides: der Streifen hinter den LWL-Anschlüssen, sonst null */
export function fibreStrip(
  media: readonly string[],
  spots: readonly { kind: string; spot: Spot }[],
): Spot | null {
  const own = spots.flatMap(({ kind, spot }) => (kind === "lwl" ? [spot] : []));
  if (media.length < 2 || own.length === 0) {
    return null;
  }
  const x = Math.min(...own.map((spot) => spot.x - spot.w / 2)) - 2;
  return { x, w: Math.max(...own.map((spot) => spot.x + spot.w / 2)) + 2 - x };
}

/**
 * LWL-Anschluss als Faserpaar: zwei runde Buchsen mit Abstand `dy` zur Mitte. In zwei Reihen ist
 * dafür kein Platz (null), dort wäre nicht zu sehen, welche zusammengehören.
 */
export const fibrePair = (kind: string, w: number, h: number) =>
  kind === "lwl" && h > 9 ? { r: Math.min(w / 2, h / 4 - 0.15), dy: h / 4 } : null;

/** Laufwerke: je Höheneinheit eine Reihe zu vier, bei Servern ab zwei Einheiten acht hohe */
function bays(kind: string, height: number, unit: number): Shape[] {
  const high = kind === "server" && height > unit;
  const columns = high ? 8 : 4;
  const rows = high ? 1 : Math.max(1, Math.floor(height / unit));
  const w = (TO - FROM) / columns;
  const h = (height - 6) / rows;
  return [
    ...Array.from({ length: columns * rows }, (_, index): Shape[] => {
      const x = FROM + (index % columns) * w;
      const y = 3 + Math.floor(index / columns) * h;
      return [
        { form: "rect", x: x + 1, y: y + 1, w: w - 2, h: h - 2, r: 1, fill: "#5c6472" },
        { form: "rect", x: x + 2.2, y: y + 2.2, w: w - 4.4, h: h - 4.4, r: 1, fill: "#474e5a" },
        { form: "circle", x: x + 4.6, y: y + h - 4.4, r: 1.1, fill: LAMP },
      ];
    }).flat(),
    { form: "circle", x: 269, y: height / 2, r: 4, fill: "#8b93a1" },
    { form: "circle", x: 269, y: height / 2, r: 2.2, fill: LAMP },
  ];
}

const slots = (x: number, count: number, height: number, inset: number): Shape[] =>
  Array.from({ length: count }, (_, index) => ({
    form: "rect",
    x: x + index * 9,
    y: inset,
    w: 4,
    h: height - inset * 2,
    r: 1.5,
    fill: HOLE,
  }));

/** 24 Plätze in der Farbe ihres Kabels: gefüllt gesteckt, Umriss frei, Punkt defekt, dunkel leer */
function cassetteShapes(cassettes: readonly Cassette[], height: number): Shape[] {
  return ALL_SLOTS.flatMap((slot): Shape[] => {
    const cassette = cassettes.find((entry) => entry.slot === slot);
    const x = slotX(slot) - SLOT_WIDTH / 2;
    const plate = (fill: string, inset = 0): Shape => ({
      form: "rect",
      x: x + inset,
      y: 4 + inset,
      w: SLOT_WIDTH - inset * 2,
      h: height - 8 - inset * 2,
      r: 1,
      fill,
    });
    if (!cassette) {
      return [plate(HOLE)];
    }
    const color = CASSETTE_COLORS[cassette.color] ?? "#8a93a3";
    switch (stateOf(cassette)) {
      case "gesteckt":
        return [plate(color)];
      case "frei":
        return [plate(color), plate("#14171c", 0.9)];
      case "defekt":
        return [
          plate("#5c6472"),
          plate("#14171c", 0.9),
          { form: "circle", x: slotX(slot), y: height / 2, r: 1.5, fill: "#ff6b5e" },
        ];
    }
  });
}

/**
 * Alles auf dem Gehäuse außer Name und Anschlüssen, von links oben des Geräts aus gemessen.
 * `free`: Auf dieser Seite sitzen keine Anschlüsse, dort ist Platz für Laufwerke und Lüftung.
 */
export function faceShapes(
  { kind, units }: { kind: string; units: number },
  {
    width,
    height,
    unit,
    front,
    free,
    cassettes = [],
  }: {
    width: number;
    height: number;
    unit: number;
    front: boolean;
    free: boolean;
    /** Nur am Kassettenrahmen */
    cassettes?: readonly Cassette[];
  },
): Shape[] {
  const screws = Array.from({ length: Math.max(1, Math.floor(units)) }, (_, index) =>
    [4.5, width - 4.5].map((x): Shape => ({
      form: "circle",
      x,
      y: units < 1 ? height / 2 : (index + 0.5) * unit,
      r: 1.8,
      fill: LIGHT.has(kind) ? "#8b93a1" : HOLE,
    })),
  ).flat();
  if (kind === FRAME && front) {
    return [...screws, ...cassetteShapes(cassettes, height)];
  }
  if (!free || !["server", "speicher", "usv"].includes(kind)) {
    return screws;
  }
  if (!front) {
    return [...screws, ...slots(183, 6, height, height > unit ? 6 : 3)];
  }
  if (kind !== "usv") {
    return [...screws, ...bays(kind, height, unit)];
  }
  const h = Math.min(32, height - 8);
  return [
    ...screws,
    { form: "rect", x: 122, y: (height - h) / 2, w: 55, h, r: 2.5, fill: DISPLAY },
    { form: "rect", x: 130, y: height / 2 - 1.5, w: 32, h: 3, r: 1.5, fill: "#7fe3ea" },
    ...slots(200, 7, height, height > unit ? 10 : 4),
  ];
}
