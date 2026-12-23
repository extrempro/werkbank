/**
 * Rechnen im Grundriss beim Einzeichnen der Räume. Alles in einer Zeichenfläche, die 1000 breit
 * ist und das Seitenverhältnis des Bilds hat: Winkel und Abstände stimmen also, anders als in
 * Prozent der Breite und Höhe.
 */

export type Pt = readonly [number, number];
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/** Hilfslinien und Punkte, an denen gerade etwas eingerastet ist */
export interface Guide {
  points: Pt[];
  lines: (readonly [Pt, Pt])[];
}

export const PLAN_WIDTH = 1000;
export const NO_GUIDE: Guide = { points: [], lines: [] };

export const mix = (a: Pt, b: Pt, t: number): Pt => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];
export const distance = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const shift = (points: readonly Pt[], by: Pt): Pt[] =>
  points.map((point) => [point[0] + by[0], point[1] + by[1]]);

export function boxOf(points: readonly Pt[]): Box {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

export function middle(points: readonly Pt[]): Pt {
  const box = boxOf(points);
  return [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
}

/** Seiten der Reihe nach, die letzte schließt den Umriss. */
export function sidesOf(points: readonly Pt[]): (readonly [Pt, Pt])[] {
  return points.map((point, index) => [point, points[(index + 1) % points.length] ?? point]);
}

export function contains(points: readonly Pt[], at: Pt): boolean {
  let inside = false;
  for (const [a, b] of sidesOf(points)) {
    if (
      a[1] > at[1] !== b[1] > at[1] &&
      at[0] < ((b[0] - a[0]) * (at[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** Nächster Punkt auf der Strecke von ``a`` nach ``b``. */
export function nearestOn(at: Pt, a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy || 1;
  const t = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / length;
  return mix(a, b, Math.max(0, Math.min(1, t)));
}

/** Rechteck aus zwei gegenüberliegenden Ecken, ab links oben im Uhrzeigersinn. */
export function quad(a: Pt, b: Pt): Pt[] {
  const box = boxOf([a, b]);
  return [
    [box.left, box.top],
    [box.right, box.top],
    [box.right, box.bottom],
    [box.left, box.bottom],
  ];
}

const turn = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Kreuzt sich keine Seite mit einer anderen? Genau prüft der Server beim Speichern. */
export function isSimple(points: readonly Pt[]): boolean {
  const sides = sidesOf(points);
  return !sides.some(([a, b], first) =>
    sides.some(([c, d], second) => {
      if (second < first + 2 || (first === 0 && second === sides.length - 1)) {
        return false;
      }
      // Echtes Kreuzen, oder eine Ecke liegt auf einer fremden Seite. Seiten, die nur auf
      // derselben Geraden liegen (U-Form), stören nicht.
      return (
        (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) ||
        [c, d].some((end) => distance(end, nearestOn(end, a, b)) < 0.01) ||
        [a, b].some((end) => distance(end, nearestOn(end, c, d)) < 0.01)
      );
    }),
  );
}

/** Verschiebt so weit zurück, dass alles auf dem Grundriss liegt. */
export function keepInside(points: readonly Pt[], height: number): Pt[] {
  const box = boxOf(points);
  const back = (low: number, high: number, size: number) =>
    low < 0 ? -low : high > size ? size - high : 0;
  return shift(points, [back(box.left, box.right, PLAN_WIDTH), back(box.top, box.bottom, height)]);
}

export const clampPoint = (point: Pt, height: number): Pt => [
  Math.min(PLAN_WIDTH, Math.max(0, point[0])),
  Math.min(height, Math.max(0, point[1])),
];

/**
 * Punkt einrasten: zuerst an Ecken der Nachbarn, dann an ihre Wände. Mit ``axis`` (Rechteck)
 * statt an Wände auf gleiche Höhe oder Breite mit einer Ecke.
 */
export function snapPoint(
  at: Pt,
  others: readonly (readonly Pt[])[],
  limit: number,
  axis: boolean,
): { point: Pt; guide: Guide } {
  let best: Pt | null = null;
  let far = limit;
  for (const corner of others.flat()) {
    const away = distance(corner, at);
    if (away < far) {
      far = away;
      best = corner;
    }
  }
  if (best) {
    return { point: best, guide: { points: [best], lines: [] } };
  }
  if (axis) {
    const next: [number, number] = [at[0], at[1]];
    const from: Pt[] = [];
    for (const key of [0, 1] as const) {
      let near = limit;
      let corner: Pt | null = null;
      for (const entry of others.flat()) {
        const away = Math.abs(entry[key] - at[key]);
        // Nur Ecken in der Nähe, sonst rastet es scheinbar grundlos ein
        if (away < near && distance(entry, at) < PLAN_WIDTH * 0.3) {
          near = away;
          corner = entry;
        }
      }
      if (corner) {
        next[key] = corner[key];
        from.push(corner);
      }
    }
    return {
      point: next,
      guide: from.length
        ? { points: [next], lines: from.map((corner) => [corner, next] as const) }
        : NO_GUIDE,
    };
  }
  for (const [a, b] of others.flatMap(sidesOf)) {
    const on = nearestOn(at, a, b);
    const away = distance(on, at);
    if (away < far) {
      far = away;
      best = on;
    }
  }
  return best
    ? { point: best, guide: { points: [best], lines: [] } }
    : { point: at, guide: NO_GUIDE };
}

const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const minus = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];

/** Seite eines Nachbarn, an die eine parallele Seite bündig passt; mit ``slide`` nur daran entlang. */
function flush(points: readonly Pt[], walls: (readonly [Pt, Pt])[], limit: number, slide?: Pt) {
  let best: { by: Pt; wall: readonly [Pt, Pt]; along: Pt } | null = null;
  let far = limit;
  for (const [a, b] of sidesOf(points)) {
    const length = distance(a, b) || 1;
    const own: Pt = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    for (const wall of walls) {
      const size = distance(...wall) || 1;
      const along: Pt = [(wall[1][0] - wall[0][0]) / size, (wall[1][1] - wall[0][1]) / size];
      // Fast parallel (bis etwa 3 Grad) und wirklich nebeneinander
      if (Math.abs(own[0] * along[1] - own[1] * along[0]) > 0.05) {
        continue;
      }
      const start = dot(minus(a, wall[0]), along);
      const end = dot(minus(b, wall[0]), along);
      if (Math.min(size, Math.max(start, end)) - Math.max(0, Math.min(start, end)) < 2) {
        continue;
      }
      const across: Pt = [-along[1], along[0]];
      const gap = -dot(minus(mix(a, b, 0.5), wall[0]), across);
      let by: Pt = [across[0] * gap, across[1] * gap];
      if (slide) {
        const share = dot(slide, across);
        if (Math.abs(share) < 0.3) {
          continue;
        }
        by = [(slide[0] * gap) / share, (slide[1] * gap) / share];
      }
      const away = Math.hypot(by[0], by[1]);
      if (away < far) {
        far = away;
        best = { by, wall, along };
      }
    }
  }
  return best;
}

/** Beim Verschieben: Ecke auf Ecke, sonst bündig an eine Wand und danach an eine zweite. */
export function snapMove(
  points: readonly Pt[],
  others: readonly (readonly Pt[])[],
  limit: number,
): { points: Pt[]; guide: Guide } {
  let by: Pt | null = null;
  let target: Pt | null = null;
  let far = limit;
  for (const corner of others.flat()) {
    for (const own of points) {
      const away = distance(own, corner);
      if (away < far) {
        far = away;
        by = minus(corner, own);
        target = corner;
      }
    }
  }
  if (by && target) {
    return { points: shift(points, by), guide: { points: [target], lines: [] } };
  }
  const walls = others.flatMap(sidesOf);
  const first = flush(points, walls, limit);
  if (!first) {
    return { points: [...points], guide: NO_GUIDE };
  }
  const moved = shift(points, first.by);
  const second = flush(moved, walls, limit, first.along);
  return {
    points: second ? shift(moved, second.by) : moved,
    guide: { points: [], lines: second ? [first.wall, second.wall] : [first.wall] },
  };
}

/** Ecke eines Rechtecks ziehen: Die gegenüberliegende bleibt, die beiden anderen gehen mit. */
export function dragRectCorner(points: readonly Pt[], index: number, to: Pt): Pt[] {
  const fixed = points[(index + 2) % 4];
  return fixed ? quad(fixed, to) : [...points];
}

/** Stelle für die Beschriftung: innen, möglichst weit weg von Wänden und Plätzen. */
export function labelPoint(points: readonly Pt[], avoid: readonly Pt[] = []): Pt {
  const box = boxOf(points);
  const sides = sidesOf(points);
  let best = middle(points);
  let far = -1;
  const steps = 12;
  for (let row = 1; row < steps; row += 1) {
    for (let column = 1; column < steps; column += 1) {
      const at: Pt = [
        box.left + ((box.right - box.left) * column) / steps,
        box.top + ((box.bottom - box.top) * row) / steps,
      ];
      if (!contains(points, at)) {
        continue;
      }
      const room = Math.min(
        ...sides.map(([a, b]) => distance(at, nearestOn(at, a, b))),
        ...avoid.map((spot) => distance(at, spot) * 0.8),
      );
      if (room > far) {
        far = room;
        best = at;
      }
    }
  }
  return best;
}

/** Vorschlag für einen neuen Raum: nächste freie Nummer neben der des nächsten Nachbarn. */
export function nextNumber(
  at: Pt,
  rooms: readonly { number: string; points: readonly Pt[] }[],
): string {
  const used = new Set(rooms.map((room) => room.number.toLowerCase()));
  const near = [...rooms].sort(
    (a, b) => distance(middle(a.points), at) - distance(middle(b.points), at),
  );
  for (const room of near) {
    const parts = /^(.*?)(\d{1,6})$/.exec(room.number);
    if (!parts) {
      continue;
    }
    const digits = parts[2] ?? "";
    const base = Number(digits);
    for (let step = 1; step < 100; step += 1) {
      for (const value of [base + step, base - step]) {
        const name = `${parts[1]}${String(value).padStart(digits.length, "0")}`;
        if (value > 0 && !used.has(name.toLowerCase())) {
          return name;
        }
      }
    }
  }
  return "";
}

/** Schild an einer Ecke: ``x`` und ``y`` sagen, wohin es von dort aus ragt (1 rechts bzw. unten). */
export interface TagSpot {
  at: Pt;
  x: 1 | -1;
  y: 1 | -1;
}

/**
 * Ecke für das Nummernschild in einem Raum mit Ecken, möglichst links oben und ohne Arbeitsplatz.
 * In der Mitte stünde es oft auf der Nummer, die schon im Grundriss gedruckt ist.
 */
export function tagSpot(
  points: readonly Pt[],
  size: readonly [number, number],
  avoid: readonly Pt[] = [],
): TagSpot {
  const box = boxOf(points);
  const inside = labelPoint(points);
  const spots = points.map((at) => {
    const x = at[0] <= inside[0] ? 1 : -1;
    const y = at[1] <= inside[1] ? 1 : -1;
    const center: Pt = [at[0] + (x * size[0]) / 2, at[1] + (y * size[1]) / 2];
    const near = Math.min(...avoid.map((spot) => distance(center, spot)));
    return {
      spot: { at, x, y } satisfies TagSpot,
      // Weniger ist besser: erst im Raum, dann frei von Plätzen, dann links oben
      rank:
        (contains(points, center) ? 0 : 100) +
        (near < size[0] ? 10 : 0) +
        (at[0] - box.left) / (box.right - box.left) +
        ((at[1] - box.top) / (box.bottom - box.top)) * 2,
    };
  });
  return spots.reduce((best, entry) => (entry.rank < best.rank ? entry : best)).spot;
}
