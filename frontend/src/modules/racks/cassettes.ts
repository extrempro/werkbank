/** Kassettenrahmen: Texte und Regeln, die Seite, Fenster und Zeichnung teilen. Ohne React. */
import type { Cassette, CassetteRef, Frame, FreeDevice, PluggedCassette } from "./api";

/** Art des Geräts */
export const FRAME = "kassettenrahmen";
/** Plätze in einem Rahmen, wie am Server (`SLOTS`) */
export const SLOTS = 24;
export const ALL_SLOTS: readonly number[] = Array.from({ length: SLOTS }, (_, index) => index + 1);

/** Farben der Kabel, wie `--kabelfarbe` in styles.css; three.js liest keine CSS-Variablen */
export const CASSETTE_COLORS: Record<string, string> = {
  blau: "#3b7de0",
  gelb: "#e0b020",
  gruen: "#2f9e5b",
  rot: "#d2463a",
  weiss: "#e8ebf0",
  schwarz: "#30343c",
  violett: "#9b5de5",
  grau: "#8a93a3",
};

export type CassetteState = "gesteckt" | "frei" | "defekt";
export const stateOf = ({ cable_id, defect }: Cassette): CassetteState =>
  cable_id !== null ? "gesteckt" : defect ? "defekt" : "frei";

/** „Cat.6a UTP, 1,8 m, Blau“ */
export const cassetteText = ({ cable_text, length_text, color_text }: Cassette) =>
  [cable_text, length_text, color_text].join(", ");

/** „kr-1, Kassette 5“ */
export const seatName = ({ device, slot }: Pick<CassetteRef, "device" | "slot">) =>
  `${device}, Kassette ${slot}`;

/** Text am Zeiger, „kr-1, Kassette 5 CU-0005 (frei)“ */
export const spokenSeat = (device: string, cassette: Cassette) =>
  [seatName({ device, slot: cassette.slot }), cassette.label, `(${stateOf(cassette)})`]
    .filter(Boolean)
    .join(" ");

/** „Kabel CU-0005 · kr-1, Kassette 5“ */
export const cableText = (label: string, cassette: CassetteRef | null | undefined) =>
  [`Kabel${label ? ` ${label}` : ""}`, cassette && seatName(cassette)].filter(Boolean).join(" · ");

/** „19 gesteckt, 3 frei, 1 defekt, 1 Platz leer“ */
export function countText(cassettes: readonly Cassette[]): string {
  const count = (state: CassetteState) =>
    cassettes.filter((entry) => stateOf(entry) === state).length;
  const empty = SLOTS - cassettes.length;
  return [
    `${count("gesteckt")} gesteckt`,
    `${count("frei")} frei`,
    count("defekt") > 0 && `${count("defekt")} defekt`,
    empty > 0 && `${empty} ${empty === 1 ? "Platz" : "Plätze"} leer`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Beide Enden, „SW-1, Anschluss 5 nach PF-1, Anschluss 5“; leer: eingezogen */
export const endsText = ({ ends }: Pick<PluggedCassette, "ends">) =>
  ends.map((end) => end.title).join(" nach ");

/** Liest „1-6, 9“; null: kein gültiger Text. Höchstens die Plätze eines Rahmens. */
export function parseSlots(text: string): number[] | null {
  const found = new Set<number>();
  for (const part of text.split(",")) {
    const match = /^\s*(\d{1,2})\s*(?:[-–]\s*(\d{1,2})\s*)?$/.exec(part);
    if (!match) {
      return null;
    }
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last > SLOTS || first > last) {
      return null;
    }
    for (let slot = first; slot <= last; slot += 1) {
      found.add(slot);
    }
  }
  return [...found].sort((one, two) => one - two);
}

/** „1-6, 9“ */
export function slotsText(slots: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const slot of slots) {
    const last = runs.at(-1);
    if (last && last[1] === slot - 1) {
      last[1] = slot;
    } else {
      runs.push([slot, slot]);
    }
  }
  return runs.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(", ");
}

/** Wo etwas im Rack sitzt; ohne Höheneinheit: seitlich */
export interface Seat {
  rack_id: number | null;
  unit: number | null;
}

/** Strecke in Höheneinheiten zwischen Rahmen und beiden Geräten; null: verschiedene Racks */
export function spanOf(seats: readonly Seat[]): number | null {
  const [first] = seats;
  if (seats.some(({ rack_id }) => rack_id === null || rack_id !== first?.rack_id)) {
    return null;
  }
  const units = seats.flatMap(({ unit }) => (unit === null ? [] : [unit]));
  return units.length === 0 ? 0 : Math.max(...units) - Math.min(...units);
}

/** Frei, heil und für diese Art von Anschluss */
export const usable = (cassette: Cassette, kind: string) =>
  cassette.kind === kind && stateOf(cassette) === "frei";

/** Zahl im Namen eines Anschlusses, „SFP 3“ → 3 */
export const numberIn = (name: string) => Number(/\d+/.exec(name)?.[0] ?? 0);

/**
 * Welche Kassette nimmt man wohl? Nur im selben Rack und nur, wenn sie laut Hersteller reicht: aus
 * dem nächsten Rahmen die, deren Platz der Nummer des Anschlusses am nächsten liegt. Sonst null,
 * dann ist ein loses Patchkabel gemeint.
 */
export function suggested(
  frames: readonly Frame[],
  kind: string,
  number: number,
  ends: readonly Seat[],
): Cassette | null {
  const away = (frame: Frame) => Math.abs((frame.unit ?? 0) - (ends[0]?.unit ?? 0));
  for (const frame of [...frames].sort((one, two) => away(one) - away(two))) {
    const span = spanOf([frame, ...ends]);
    if (span === null) {
      continue;
    }
    const [best] = frame.cassettes
      .filter((cassette) => usable(cassette, kind) && cassette.reach >= span)
      .sort((one, two) => Math.abs(one.slot - number) - Math.abs(two.slot - number));
    if (best) {
      return best;
    }
  }
  return null;
}

/** Hinweis, wenn die Kassette nicht oder nur knapp reicht; leer: alles in Ordnung */
export function reachHint(cassette: Cassette, frame: Seat, ends: readonly Seat[]): string {
  const span = spanOf([frame, ...ends]);
  if (span === null) {
    return "Rahmen und Geräte sitzen nicht im selben Rack. Ob die Kassette so weit reicht, kann die Werkbank nicht prüfen.";
  }
  return span > cassette.reach
    ? `Das könnte knapp werden: Zwischen dem höchsten und dem tiefsten Gerät liegen ${heCount(span)}, diese Kassette reicht laut Hersteller bis ${heCount(cassette.reach)}.`
    : "";
}

const heCount = (units: number) => `${String(units).replace(".", ",")} HE`;

/** Anschluss zur Wahl, aus der Liste der Geräte flach gemacht */
export interface FreeEnd {
  device: FreeDevice;
  port: FreeDevice["ports"][number];
}

export const freeEnds = (devices: readonly FreeDevice[]): FreeEnd[] =>
  devices.flatMap((device) => device.ports.map((port) => ({ device, port })));

/** Anschluss, der am ehesten gemeint ist: nah am Rahmen, mit der Nummer des Platzes */
export function nearestEnd(
  ends: readonly FreeEnd[],
  frame: Seat,
  slot: number,
  /** das andere Ende; dorthin soll es nicht zurückgehen */
  without: number | null = null,
): FreeEnd | null {
  const far = ({ device }: FreeEnd) => Math.abs((device.unit ?? 0) - (frame.unit ?? 0));
  const off = ({ port }: FreeEnd) => Math.abs(numberIn(port.name) - slot);
  const [best] = ends
    .filter(({ device }) => device.rack_id === frame.rack_id && device.id !== without)
    .sort((one, two) => far(one) - far(two) || off(one) - off(two));
  return best ?? null;
}
