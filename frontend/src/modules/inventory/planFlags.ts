/** Fähnchen für Räume, in die ihr Schild nicht passt: neben den Raum, wo gerade Platz ist. Alles in Pixeln der Anzeige. */
export interface Px {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Flag extends Px {
  line: readonly [number, number, number, number];
}
/** Schmaler als so viele Pixel: kleine Fähnchen, auch über und unter dem Grundriss */
export const NARROW = 560;
export const FLAG_HEIGHT = 26;
export const flagWidth = (text: string) => (text ? text.length * 8 + 32 : 28);
/** Passt das Schild nicht hinein, oder ist der Raum mit dem Finger kaum zu treffen? */
export const needsFlag = (room: Px, text: string) =>
  room.w < flagWidth(text) + 6 || room.h < 34 || Math.min(room.w, room.h) < 40;
const overlap = (a: Px, b: Px, pad = 0) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + pad) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + pad);
/** Weiter als so viele Pixel steht kein Fähnchen vom Raum weg */
const GAPS = [10, 22, 38, 58, 82, 110];
const REACH = 118;

/**
 * Merkt sich das letzte Ergebnis: Zeigen mit der Maus oder Ziehen zeichnet den Grundriss oft neu,
 * ohne dass sich an den Räumen etwas ändert.
 */
export function rememberLast<A extends unknown[], R>(work: (...args: A) => R) {
  let last: { key: string; result: R } | null = null;
  return (...args: A): R => {
    const key = JSON.stringify(args);
    if (last?.key !== key) {
      last = { key, result: work(...args) };
    }
    return last.result;
  };
}

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

export function placeFlags(
  rooms: readonly { id: number; box: Px; text: string }[],
  avoid: readonly { box: Px; weight: number }[],
  size: { width: number; height: number },
  /** Schmaler Grundriss: kleine Fähnchen, die auch über und unter ihm stehen dürfen */
  narrow = false,
): Map<number, Flag> {
  const sorted = [...rooms].sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y);
  // Wer zuerst dran ist, bekommt den besten Platz: mehrere Reihenfolgen versuchen, die günstigste nehmen
  const orders = [
    sorted,
    [...sorted].reverse(),
    ...sorted
      .slice(0, sorted.length > 8 ? 0 : 6)
      .map((first) => [first, ...sorted.filter((room) => room !== first)]),
  ];
  return orders
    .map((order) => tryOrder(order, rooms, avoid, size, narrow))
    .reduce((a, b) => (b.cost < a.cost ? b : a)).done;
}

type Rooms = readonly { id: number; box: Px; text: string }[];
function tryOrder(
  order: Rooms,
  allRooms: Rooms,
  allAvoid: readonly { box: Px; weight: number }[],
  size: { width: number; height: number },
  narrow: boolean,
) {
  let total = 0;
  const done = new Map<number, Flag>();
  const lines: Flag["line"][] = [];
  for (const { id, box, text } of order) {
    const w = narrow ? Math.max(26, text.length * 7 + 14) : flagWidth(text),
      h = narrow ? 22 : FLAG_HEIGHT,
      over = narrow ? 26 : 0,
      cx = box.x + box.w / 2,
      cy = box.y + box.h / 2;
    // Nur was in Reichweite liegt, kann stören
    const near = {
      x: box.x - REACH - w,
      y: box.y - REACH - h,
      w: box.w + 2 * (REACH + w),
      h: box.h + 2 * (REACH + h),
    };
    const rooms = allRooms.filter((other) => overlap(near, other.box, 1) > 0);
    const avoid = allAvoid.filter((entry) => overlap(near, entry.box, 1) > 0);
    let best: Flag | null = null,
      low = Infinity;
    for (const gap of GAPS) {
      const far = gap * (narrow ? 4 : 1.2);
      // Weiter weg wird es nur teurer
      if (far >= low) break;
      for (let step = 0; step < 24; step += 1) {
        const a = (step / 24) * 2 * Math.PI;
        const x = cx + Math.cos(a) * (box.w / 2 + gap + w / 2) - w / 2,
          y = cy + Math.sin(a) * (box.h / 2 + gap + h / 2) - h / 2;
        const at = { x, y, w, h };
        if (x < 2 || y < 2 - over || x + w > size.width - 2 || y + h > size.height - 2 + over)
          continue;
        const end = [clamp(cx, x, x + w), clamp(cy, y, y + h)] as const;
        const line = [
          clamp(end[0], box.x, box.x + box.w),
          clamp(end[1], box.y, box.y + box.h),
          end[0],
          end[1],
        ] as const;
        let cost = far + Math.abs(Math.sin(2 * a)) * 6;
        for (const other of done.values()) cost += overlap(at, other, 6) > 0 ? 1e4 : 0;
        for (const other of rooms) cost += overlap(at, other.box, 2) > 0 ? 900 : 0;
        for (const entry of avoid) cost += (overlap(at, entry.box, 2) / (w * h)) * entry.weight;
        if (cost >= low) continue;
        for (const entry of avoid)
          cost += entry.weight > 1000 && through(line, entry.box) ? 400 : 0;
        for (const other of lines) cost += cross(line, other) ? 500 : 0;
        for (const other of done.values()) cost += through(line, other) ? 700 : 0;
        for (const other of rooms) cost += other.id !== id && through(line, other.box) ? 300 : 0;
        if (cost < low) {
          low = cost;
          best = { ...at, line };
        }
      }
    }
    total += best ? low : 1e5;
    if (best) {
      done.set(id, best);
      lines.push(best.line);
    }
  }
  return { done, cost: total };
}
type Line = Flag["line"];
const side = (l: Line, x: number, y: number) =>
  Math.sign((l[2] - l[0]) * (y - l[1]) - (l[3] - l[1]) * (x - l[0]));
const cross = (a: Line, b: Line) =>
  side(a, b[0], b[1]) !== side(a, b[2], b[3]) && side(b, a[0], a[1]) !== side(b, a[2], a[3]);
const through = (l: Line, r: Px) =>
  cross(l, [r.x, r.y, r.x + r.w, r.y + r.h]) || cross(l, [r.x + r.w, r.y, r.x, r.y + r.h]);
