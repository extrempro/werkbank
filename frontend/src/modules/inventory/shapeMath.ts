/**
 * Formen von Räumen zusammensetzen: Rechteck anbauen oder ausschneiden, rechte Winkel halten.
 * Gerechnet wird in derselben Zeichenfläche wie in `planGeometry.ts` (1000 breit).
 */
import {
  contains,
  distance,
  nearestOn,
  NO_GUIDE,
  sidesOf,
  type Guide,
  type Pt,
} from "./planGeometry";

type Edge = [Pt, Pt];

/** Näher gilt als derselbe Punkt; gespeichert wird auf 0,1 genau */
const EPS = 0.08;
/** So schief darf eine Seite sein und gilt noch als waagerecht oder senkrecht */
const STRAIGHT = 0.8;
/** Kleinere Flächen entstehen nur durch Rundung */
const SLIVER = 1;
/** Weiter entfernte Ecken bieten keine gleiche Höhe an, sonst rastet es scheinbar grundlos ein */
const NEARBY = 300;

const same = (a: Pt, b: Pt) => distance(a, b) < EPS;
const cross = (a: Pt, b: Pt, c: Pt) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Mit Vorzeichen: im Uhrzeigersinn positiv, so zeigt ein Loch seine Gegenrichtung */
const area = (points: readonly Pt[]) =>
  sidesOf(points).reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0) / 2;
const clockwise = (points: readonly Pt[]) =>
  area(points) < 0 ? [...points].reverse() : [...points];

const level = (a: Pt, b: Pt) => Math.abs(a[1] - b[1]) < STRAIGHT;
const upright = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < STRAIGHT;
/** Waagerecht oder senkrecht? */
export const isStraight = (a: Pt, b: Pt) => level(a, b) || upright(a, b);

/** Doppelte Ecken und Ecken mitten auf einer geraden Seite weglassen */
export function simplify(points: readonly Pt[]): Pt[] {
  const needless = (list: readonly Pt[]) =>
    list.findIndex((point, index) => {
      const before = list[(index + list.length - 1) % list.length] ?? point;
      const after = list[(index + 1) % list.length] ?? point;
      const away = Math.abs(cross(before, after, point)) / (distance(before, after) || 1);
      return same(before, point) || away < EPS;
    });
  let out = [...points];
  // Nacheinander: Nach jeder entfernten Ecke hat die nächste andere Nachbarn
  for (let drop = needless(out); drop >= 0 && out.length > 3; drop = needless(out)) {
    out = out.filter((_, index) => index !== drop);
  }
  return out;
}

export const isRectangle = (points: readonly Pt[]) =>
  points.length === 4 &&
  sidesOf(points).every(([a, b]) => Math.abs(a[0] - b[0]) < EPS || Math.abs(a[1] - b[1]) < EPS);

// --- Anbauen und ausschneiden ------------------------------------------------------------------

/** Seiten von ``own`` überall teilen, wo ``other`` sie schneidet oder berührt */
function splitSides(own: readonly Pt[], other: readonly Pt[]): Edge[] {
  return sidesOf(own).flatMap(([a, b]) => {
    const cuts: Pt[] = [a, b];
    for (const [c, d] of sidesOf(other)) {
      cuts.push(...[c, d].filter((end) => same(nearestOn(end, a, b), end)));
      const [fromA, fromB] = [cross(c, d, a), cross(c, d, b)];
      if (cross(a, b, c) * cross(a, b, d) < 0 && fromA * fromB < 0) {
        const t = fromA / (fromA - fromB);
        cuts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    cuts.sort((one, two) => distance(a, one) - distance(a, two));
    const parts: Edge[] = [];
    let start = a;
    for (const cut of cuts) {
      if (!same(start, cut)) {
        parts.push([start, cut]);
        start = cut;
      }
    }
    return parts;
  });
}

type Where = "innen" | "außen" | "rand" | "rand-gegen";

/** Wo liegt das Stück Wand zum anderen Umriss? Auf dem Rand zählt auch die Richtung. */
function whereIs([a, b]: Edge, other: readonly Pt[]): Where {
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  for (const [c, d] of sidesOf(other)) {
    const skew = Math.abs(cross(c, d, a) - cross(c, d, b)) / (distance(c, d) || 1);
    if (same(nearestOn(mid, c, d), mid) && skew < EPS * 2) {
      const along = (b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1]);
      return along > 0 ? "rand" : "rand-gegen";
    }
  }
  return contains(other, mid) ? "innen" : "außen";
}

/** Stücke zu geschlossenen Umrissen verketten; null, wenn einer offen bleibt */
function chain(edges: readonly Edge[]): Pt[][] | null {
  const left = [...edges];
  const loops: Pt[][] = [];
  for (let first = left.shift(); first; first = left.shift()) {
    const [start] = first;
    const loop = [start];
    let end = first[1];
    while (!same(end, start)) {
      const at = end;
      const next = left.findIndex(([from]) => same(from, at));
      const [edge] = next < 0 ? [] : left.splice(next, 1);
      if (!edge) {
        return null;
      }
      loop.push(at);
      end = edge[1];
    }
    loops.push(loop);
  }
  return loops;
}

export type Combine = "plus" | "minus";
export type Joined = { points: Pt[] } | { problem: string };

const NOTHING_LEFT = "Damit bliebe vom Raum nichts übrig.";

/** Rechteck an den Raum anbauen oder aus ihm ausschneiden. Das Ergebnis ist immer ein Umriss. */
export function combine(room: readonly Pt[], rect: readonly Pt[], how: Combine): Joined {
  const plus = how === "plus";
  const own = clockwise(room);
  const other = clockwise(rect);
  const kept = splitSides(own, other).filter((edge) => {
    const where = whereIs(edge, other);
    return where === "außen" || where === (plus ? "rand" : "rand-gegen");
  });
  const added = splitSides(other, own)
    .filter((edge) => whereIs(edge, own) === (plus ? "außen" : "innen"))
    // Beim Ausschneiden läuft die neue Wand andersherum
    .map(([a, b]): Edge => (plus ? [a, b] : [b, a]));
  if (kept.length + added.length === 0) {
    return { problem: NOTHING_LEFT };
  }
  const loops = chain([...kept, ...added]);
  if (!loops) {
    return { problem: "Diese Form lässt sich nicht bilden. Zieh das Rechteck etwas anders auf." };
  }
  const real = loops.filter((loop) => Math.abs(area(loop)) > SLIVER);
  if (real.some((loop) => area(loop) < 0)) {
    return {
      problem: plus
        ? "So entstünde ein Rundgang mit Loch in der Mitte. Zeichne ihn als zwei Räume."
        : "Ein Loch mitten im Raum geht nicht. Zieh das Rechteck bis an eine Wand.",
    };
  }
  if (real.length > 1) {
    return {
      problem: plus
        ? "Das Rechteck muss den Raum berühren."
        : "Damit würde der Raum in zwei Teile zerfallen.",
    };
  }
  const points = simplify(real[0] ?? []);
  if (points.length < 3) {
    return { problem: NOTHING_LEFT };
  }
  if (!plus && Math.abs(area(points) - area(own)) < SLIVER) {
    return {
      problem: "Das Rechteck liegt neben dem Raum. Zieh es über den Teil, der wegfallen soll.",
    };
  }
  return { points };
}

// --- Rechte Winkel -----------------------------------------------------------------------------

/** Letzte Ecke ergänzen, damit auch die schließende Seite gerade ist */
export function closeSquare(points: readonly Pt[]): Pt[] {
  const first = points[0];
  const last = points.at(-1);
  const before = points.at(-2);
  if (!first || !last || !before || points.length < 3) {
    return [...points];
  }
  if (isStraight(last, first)) {
    return simplify(points);
  }
  const corner: Pt = level(before, last) ? [last[0], first[1]] : [first[0], last[1]];
  return simplify([...points, corner]);
}

/** Ecke ziehen; die Nachbarn gehen so mit, dass gerade Seiten gerade bleiben */
export function dragSquare(points: readonly Pt[], index: number, to: Pt): Pt[] {
  const count = points.length;
  const old = points[index];
  if (!old) {
    return [...points];
  }
  const neighbours = [(index + count - 1) % count, (index + 1) % count];
  return points.map((point, at): Pt => {
    if (at === index) {
      return to;
    }
    if (!neighbours.includes(at)) {
      return point;
    }
    return level(point, old) ? [point[0], to[1]] : upright(point, old) ? [to[0], point[1]] : point;
  });
}

/** Ganze Wand ab der Ecke ``index`` quer zu sich verschieben */
export function slideSide(points: readonly Pt[], index: number, to: Pt): Pt[] {
  const next = (index + 1) % points.length;
  const [a, b] = [points[index], points[next]];
  if (!a || !b) {
    return [...points];
  }
  return points.map((point, at): Pt => {
    if (at !== index && at !== next) {
      return point;
    }
    return level(a, b) ? [point[0], to[1]] : [to[0], point[1]];
  });
}

/**
 * Nächste Ecke beim Zeichnen: nur waagerecht oder senkrecht von ``from``. Rastet auf gleicher
 * Höhe mit anderen Ecken und dort ein, wo der Weg auf eine Wand trifft.
 */
export function squarePoint(
  at: Pt,
  from: Pt,
  others: readonly (readonly Pt[])[],
  draft: readonly Pt[],
  limit: number,
): { point: Pt; guide: Guide } {
  const along = Math.abs(at[0] - from[0]) >= Math.abs(at[1] - from[1]) ? 0 : 1;
  const across = along === 0 ? 1 : 0;
  const onLine = (value: number): Pt => (along === 0 ? [value, from[1]] : [from[0], value]);
  const spots: { value: number; corner: Pt | null }[] = [
    // Eigene Ecken immer, auch weit weg: So schließt sich der Umriss gerade
    ...draft.slice(0, -1).map((corner) => ({ value: corner[along], corner })),
    ...others
      .flat()
      .filter((corner) => distance(corner, onLine(at[along])) < NEARBY)
      .map((corner) => ({ value: corner[along], corner })),
    ...others
      .flatMap(sidesOf)
      .filter(([a, b]) => (a[across] - from[across]) * (b[across] - from[across]) < 0)
      .map(([a, b]) => {
        const t = (from[across] - a[across]) / (b[across] - a[across]);
        return { value: a[along] + (b[along] - a[along]) * t, corner: null };
      }),
  ];
  let best: (typeof spots)[number] | null = null;
  let far = limit;
  for (const spot of spots) {
    const away = Math.abs(spot.value - at[along]);
    if (away < far) {
      far = away;
      best = spot;
    }
  }
  if (!best) {
    return { point: onLine(at[along]), guide: NO_GUIDE };
  }
  const point = onLine(best.value);
  return { point, guide: { points: [point], lines: best.corner ? [[best.corner, point]] : [] } };
}

/** Auf die Höhe der Wände des eigenen Raums einrasten, auch wenn ihre Ecken weit weg sind */
export function snapToWalls(
  at: Pt,
  walls: readonly Pt[],
  limit: number,
): { point: Pt; guide: Guide } {
  const point: [number, number] = [at[0], at[1]];
  const lines: (readonly [Pt, Pt])[] = [];
  for (const key of [0, 1] as const) {
    const [near] = sidesOf(walls)
      .filter(([a, b]) => Math.abs(a[key] - b[key]) <= STRAIGHT)
      .map((wall) => ({ wall, away: Math.abs(wall[0][key] - at[key]) }))
      .filter(({ away }) => away < limit)
      .sort((one, two) => one.away - two.away);
    if (near) {
      point[key] = near.wall[0][key];
      lines.push(near.wall);
    }
  }
  return { point, guide: { points: [], lines } };
}
