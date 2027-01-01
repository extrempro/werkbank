/** Anschlüsse in der geraden Front finden: dunkle Öffnungen gleicher Größe, die in Reihen sitzen */
import type { Plug } from "../api";
import { middle, straighten, wholeOf, type Pixels } from "./pixels";

/** Ein Anschluss auf dem Bild: Ecke links oben und Größe, als Anteil von Breite und Höhe */
export interface Hole {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Zählweise bei zwei Reihen */
export type Order = "wechsel" | "unten" | "reihen" | "eigene";
/** Gleiche Anschlüsse, die zusammengehören */
export interface HoleGroup {
  /** in der Reihenfolge der Nummern */
  holes: Hole[];
  rows: number;
  kind: string;
  plug: Plug;
  order: Order;
  /** Zeile unter „Anschlüsse“ (PortRow.key); fehlt: passende wird gesucht */
  row?: number;
  /** Zeile vor einem Wechsel der Art: Gibt es keine passende, wird sie umgestellt */
  former?: number;
}

/** Nummern wie in der Werkbank: bei zwei Reihen abwechselnd oben und unten */
export function inOrder(holes: readonly Hole[], order: Order): Hole[] {
  const turn = order === "unten" ? -1 : 1;
  return order === "eigene"
    ? [...holes]
    : [...holes].sort((a, b) => {
        const column = Math.abs(a.x - b.x) > a.w / 2 ? a.x - b.x : 0;
        const row = Math.abs(a.y - b.y) > a.h / 2 ? (a.y - b.y) * turn : 0;
        return order === "reihen" ? row || column : column || row;
      });
}

type Limits = [number, number, number, number];
/** Breite und Höhe in Höheneinheiten: Öffnungen sind 11 bis 15 mm breit und 8 bis 14 mm hoch */
const PORT_SIZE: Limits = [0.17, 0.42, 0.14, 0.4];
function blobs(
  lum: Float32Array,
  w: number,
  h: number,
  level: number,
  unit: number,
  [w0, w1, h0, h1] = PORT_SIZE,
  fill = 0.55,
) {
  const seen = new Uint8Array(w * h),
    out: Hole[] = [],
    stack: number[] = [];
  for (let s = 0; s < w * h; s += 1) {
    if (seen[s] || lum[s]! > level) continue;
    let x0 = w,
      x1 = 0,
      y0 = h,
      y1 = 0,
      n = 0;
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!,
        x = i % w,
        y = (i - x) / w;
      n += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const k of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (k >= 0 && k < w * h && !seen[k] && lum[k]! <= level) {
          seen[k] = 1;
          stack.push(k);
        }
    }
    const bw = x1 - x0 + 1,
      bh = y1 - y0 + 1;
    if (
      bw > unit * w0 &&
      bw < unit * w1 &&
      bh > unit * h0 &&
      bh < unit * h1 &&
      bw / bh > (fill > 0.55 ? 0.35 : 0.75) &&
      bw / bh < (fill > 0.55 ? 4 : 2.1) &&
      n > bw * bh * fill
    )
      out.push({ x: x0, y: y0, w: bw, h: bh });
  }
  return out;
}
/** Gleich große Öffnungen, die auf einer oder zwei Höhen sitzen */
function clusters(all: Hole[], unit: number) {
  const left = new Set(all),
    groups: Hole[][] = [];
  while (left.size) {
    let best: Hole[] = [];
    for (const seed of left) {
      const same = [...left].filter(
        (b) => Math.abs(b.w - seed.w) < unit * 0.05 && Math.abs(b.h - seed.h) < unit * 0.06,
      );
      const line = same.filter((b) => Math.abs(b.y + b.h / 2 - seed.y - seed.h / 2) < unit * 0.05);
      // zweite Reihe: gleiche Spalten, andere Höhe
      const other = same.filter(
        (b) =>
          !line.includes(b) &&
          line.some(
            (a) =>
              Math.abs(a.x + a.w / 2 - b.x - b.w / 2) < unit * 0.07 &&
              Math.abs(a.y - b.y) > unit * 0.18 &&
              Math.abs(a.y - b.y) < unit * 0.6,
          ),
      );
      // Einzelne Buchsen über einer Reihe (Konsole, Management) sind keine zweite Reihe
      if (other.length < line.length * 0.6) other.length = 0;
      const y = other.length ? middle(other.map((b) => b.y + b.h / 2)) : 0;
      const pair = [...line, ...other.filter((b) => Math.abs(b.y + b.h / 2 - y) < unit * 0.05)];
      if (pair.length > best.length) best = pair;
    }
    best.forEach((b) => left.delete(b));
    if (best.length < 2) break;
    groups.push(best);
  }
  return groups;
}
/** Kupfer und LWL sitzen oft auf gleicher Höhe nebeneinander: an Lücken trennen, Gleiches wieder
 * zusammenlegen */
function split(group: Hole[], unit: number): Hole[][] {
  const sorted = [...group].sort((a, b) => a.x - b.x),
    width = middle(group.map((b) => b.w));
  const parts: Hole[][] = [];
  sorted.forEach((hole, index) => {
    const before = sorted.slice(Math.max(0, index - 2), index);
    const gap = before.length ? hole.x - Math.max(...before.map((b) => b.x + b.w)) : Infinity;
    if (gap > width * 0.45 || !parts.length) parts.push([hole]);
    else parts.at(-1)!.push(hole);
  });
  const of = (part: Hole[], pick: (b: Hole) => number) => middle(part.map(pick));
  const levels = (part: Hole[]) =>
    Math.max(...part.map((b) => b.y)) - Math.min(...part.map((b) => b.y)) > unit * 0.15 ? 2 : 1;
  const main = parts.reduce((a, b) => (b.length > a.length ? b : a));
  const out: Hole[][] = [];
  for (const part of parts) {
    const home = out.find((other) => {
      // Ein kleiner Teil gehört nur dazu, wenn Größe, Form und Höhe wirklich gleich sind
      const strict = part.length < main.length * 0.6 ? 0.5 : 1;
      return (
        Math.abs(of(part, (b) => b.w) - of(other, (b) => b.w)) < unit * 0.02 * strict &&
        Math.abs(of(part, (b) => b.h) - of(other, (b) => b.h)) < unit * 0.025 * strict &&
        Math.abs(Math.min(...part.map((b) => b.y)) - Math.min(...other.map((b) => b.y))) <
          unit * 0.025 &&
        levels(part) === levels(other)
      );
    });
    if (home) home.push(...part);
    else out.push(part);
  }
  return out;
}
/** Kleine Bilder vergrößern, sonst laufen benachbarte Öffnungen ineinander */
function enlarge(src: Pixels): Pixels {
  const by = Math.ceil(1100 / src.width);
  return by > 1 ? straighten(src, wholeOf(src), src.width * by, src.height * by) : src;
}
/** Ist die Netzwerkbuchse bei hellerer Stufe höher? Im Schatten zählt zuerst nur ihr unterer Teil,
 * und der ist so flach wie ein Schacht für LWL. Ein Schacht bleibt bei jeder Stufe flach. */
const grows = (hole: Hole, levels: readonly Hole[][]) =>
  levels.some((all) =>
    all.some(
      (b) =>
        Math.abs(b.x + b.w / 2 - hole.x - hole.w / 2) < hole.w * 0.15 &&
        b.w < hole.w * 1.25 &&
        // Höher wären zwei Reihen, die ineinanderlaufen
        b.h < hole.h * 1.9 &&
        b.y <= hole.y + 1 &&
        b.y + b.h >= hole.y + hole.h - 1 &&
        b.w / b.h < 1.25,
    ),
  );
export function findPorts(front: Pixels, units: number): HoleGroup[] {
  const { data, width: w, height: h } = enlarge(front);
  const unit = h / units,
    lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1)
    lum[i] = 0.3 * data[i * 4]! + 0.59 * data[i * 4 + 1]! + 0.11 * data[i * 4 + 2]!;
  let best: Hole[][] = [],
    top = 0;
  const found: Hole[][] = [];
  for (const level of [25, 35, 45, 55, 65, 80, 95, 115, 140]) {
    const holes = blobs(lum, w, h, level, unit);
    found.push(holes);
    const groups = clusters(holes, unit);
    const count = groups.reduce((sum, group) => sum + (group.length >= 4 ? group.length : 0), 0);
    if (count > top) {
      top = count;
      best = groups;
    }
  }
  const parts = best.flatMap((group) => split(group, unit)).filter((group) => group.length >= 2),
    most = Math.max(0, ...parts.map((group) => group.length));
  return parts
    .sort((a, b) => b.length - a.length)
    .map((group) => {
      const ys = group.map((b) => b.y + b.h / 2),
        line = (Math.max(...ys) + Math.min(...ys)) / 2,
        rows = Math.max(...ys) - Math.min(...ys) > unit * 0.15 ? 2 : 1;
      // Käfige für LWL sind breiter als hoch; wenige neben vielen Kupferbuchsen sind meist auch
      // welche. Nur ein Vorschlag, die Art ist wählbar.
      const copper = group.filter((b) => grows(b, found)).length > group.length * 0.8;
      const kind =
        (middle(group.map((b) => b.w / b.h)) > 1.45 && !copper) ||
        (group.length <= 8 && group.length * 3 <= most)
          ? "lwl"
          : "kupfer";
      // Gleiche Größe und Höhe je Reihe, damit es ordentlich aussieht
      const width = middle(group.map((b) => b.w)),
        height = middle(group.map((b) => b.h));
      const low = (b: Hole) => rows === 2 && b.y + b.h / 2 > line,
        top = (at: boolean) =>
          middle(group.filter((b) => low(b) === at).map((b) => b.y + b.h / 2)) - height / 2;
      const holes = group.map((b) => ({
        x: (b.x + b.w / 2 - width / 2) / w,
        y: top(low(b)) / h,
        w: width / w,
        h: height / h,
      }));
      return { rows, kind, plug: "", order: "wechsel", holes: inOrder(holes, "wechsel") };
    });
}

export interface Extras {
  vents: Hole[];
  single: Hole[];
  labels: (Hole & { color: string })[];
}

/** Was außer den Anschlüssen auffällt: Reihen von Lüftungslöchern, einzelne Buchsen, farbige
 * Schilder */
export function findExtras(front: Pixels, units: number, groups: readonly HoleGroup[]): Extras {
  const { data, width: w, height: h } = enlarge(front),
    unit = h / units,
    lum = new Float32Array(w * h),
    vivid = new Float32Array(w * h).fill(255);
  for (let i = 0; i < w * h; i += 1) {
    const r = data[i * 4]!,
      g = data[i * 4 + 1]!,
      b = data[i * 4 + 2]!,
      top = Math.max(r, g, b);
    lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
    if (top > 120 && top - Math.min(r, g, b) > top * 0.45) vivid[i] = 0;
  }
  const norm = (b: Hole): Hole => ({ x: b.x / w, y: b.y / h, w: b.w / w, h: b.h / h });
  const taken = groups.flatMap((group) => group.holes);
  const free = (b: Hole) =>
    !taken.some(
      (p) =>
        b.x < p.x + p.w * 1.1 &&
        b.x + b.w > p.x - p.w * 0.1 &&
        b.y < p.y + p.h * 1.25 &&
        b.y + b.h > p.y - p.h * 0.25,
    );
  let vents: Hole[] = [];
  for (const level of [20, 30, 40, 50, 65, 80]) {
    const small = blobs(lum, w, h, level, unit, [0.05, 0.3, 0.05, 0.2], 0.6),
      rows: Hole[] = [],
      left = new Set(small);
    for (const seed of small) {
      if (!left.has(seed)) continue;
      const row = [...left].filter(
        (b) =>
          Math.abs(b.y + b.h / 2 - seed.y - seed.h / 2) < unit * 0.03 &&
          Math.abs(b.w - seed.w) < unit * 0.06 &&
          Math.abs(b.h - seed.h) < unit * 0.05,
      );
      if (row.length < 8) continue;
      row.forEach((b) => left.delete(b));
      const bw = middle(row.map((b) => b.w)),
        bh = middle(row.map((b) => b.h)),
        y = middle(row.map((b) => b.y));
      rows.push(...row.map((b) => ({ x: b.x + b.w / 2 - bw / 2, y, w: bw, h: bh })));
    }
    if (rows.length > vents.length) vents = rows;
  }
  vents = vents.map(norm).filter(free);
  const single = [40, 55, 75]
    .map((level) =>
      // Buchsen füllen ihr Rechteck fast aus; runde Lüfter und Knöpfe nicht
      blobs(lum, w, h, level, unit, PORT_SIZE, 0.82)
        .filter((b) => b.w > b.h * 0.75 && b.w < b.h * 2.1)
        .map(norm)
        .filter(free)
        .filter(
          (b) =>
            !vents.some(
              (l) => l.x < b.x + b.w && l.x + l.w > b.x && l.y < b.y + b.h && l.y + l.h > b.y,
            ),
        ),
    )
    .reduce((a, b) => (b.length > a.length ? b : a))
    .slice(0, 4);
  const labels = blobs(vivid, w, h, 0, unit, [0.12, 4, 0.06, 0.5], 0.56)
    .map((b) => {
      const at = (Math.round(b.y + b.h * 0.12) * w + Math.round(b.x + b.w / 2)) * 4;
      return { ...norm(b), color: `rgb(${data[at]},${data[at + 1]},${data[at + 2]})` };
    })
    .filter(free);
  return { vents, single, labels };
}
