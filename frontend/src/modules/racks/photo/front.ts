/** Front eines Geräts in einem Produktfoto finden: eine Fläche vor ruhigem Hintergrund, deren
 * waagerechte Kanten zur Höheneinheit passen. */
import { NARROW, ratioOf, WIDE, type Corners, type Pixels, type Point } from "./pixels";

export interface Found {
  corners: Corners;
  sure: boolean;
  score: number;
}

/** Breite zu Höhe je Höheneinheit beim schmalsten Gerät, das als Front zählt, etwa ein Switch mit
 * fünf Anschlüssen */
const SLIM = 3;
/** So viel der Breite des ganzen Geräts muss eine Front haben, sonst ist es nur ein Teil davon.
 * Schatten und Verläufe machen das Gerät breiter, darum nicht mehr */
const PART = 0.6;
/** So groß wird das Bild zum Suchen höchstens */
const WORK = 1000;
/** Abstand zur Farbe des Hintergrunds, ab dem ein Bildpunkt zum Gerät zählt */
const LEVELS = [18, 30, 50, 80, 120, 170, 230, 290];
function shrink(src: Pixels) {
  const step = Math.max(1, Math.max(src.width, src.height) / WORK);
  const w = Math.floor(src.width / step),
    h = Math.floor(src.height / step);
  const rgb = new Float32Array(w * h * 3),
    lum = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const x1 = Math.max(Math.floor(x * step) + 1, Math.floor((x + 1) * step)),
        y1 = Math.max(Math.floor(y * step) + 1, Math.floor((y + 1) * step));
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let v = Math.floor(y * step); v < y1; v += 1)
        for (let u = Math.floor(x * step); u < x1; u += 1) {
          const i = (v * src.width + u) * 4,
            a = src.data[i + 3]! / 255;
          r += src.data[i]! * a + 255 * (1 - a);
          g += src.data[i + 1]! * a + 255 * (1 - a);
          b += src.data[i + 2]! * a + 255 * (1 - a);
          n += 1;
        }
      const at = y * w + x;
      rgb[at * 3] = r / n;
      rgb[at * 3 + 1] = g / n;
      rgb[at * 3 + 2] = b / n;
      lum[at] = (0.3 * r + 0.59 * g + 0.11 * b) / n;
    }
  return { w, h, step, rgb, lum };
}
type Work = ReturnType<typeof shrink>;

/** Abstand jedes Bildpunkts zur Farbe des Randes und wie einheitlich dieser Rand ist */
function background({ w, h, rgb }: Work) {
  const rim: number[] = [];
  for (let x = 0; x < w; x += 1) rim.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y += 1) rim.push(y * w, y * w + w - 1);
  const median = [0, 1, 2].map(
    (c) => rim.map((i) => rgb[i * 3 + c]!).sort((a, b) => a - b)[rim.length >> 1]!,
  );
  const far = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1)
    far[i] = Math.hypot(
      rgb[i * 3]! - median[0]!,
      rgb[i * 3 + 1]! - median[1]!,
      rgb[i * 3 + 2]! - median[2]!,
    );
  return { far, calm: rim.filter((i) => far[i]! < 20).length / rim.length };
}

/** Äußerste Punkte der größten zusammenhängenden Fläche, die sich vom Hintergrund abhebt */
function outline(far: Float32Array, w: number, h: number, level: number) {
  const seen = new Uint8Array(w * h),
    stack: number[] = [];
  let best: number[] = [];
  for (let start = 0; start < w * h; start += 1) {
    if (seen[start] || far[start]! < level) continue;
    const part: number[] = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!,
        x = i % w;
      part.push(i);
      for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (n >= 0 && n < w * h && !seen[n] && far[n]! >= level) {
          seen[n] = 1;
          stack.push(n);
        }
    }
    if (part.length > best.length) best = part;
  }
  if (best.length < w * h * 0.01) return null;
  const top = new Float32Array(h).fill(Infinity),
    right = new Float32Array(h).fill(-1);
  for (const i of best) {
    const y = Math.floor(i / w),
      x = i % w;
    if (x < top[y]!) top[y] = x;
    if (x > right[y]!) right[y] = x;
  }
  return { left: top, right };
}
type Shape = NonNullable<ReturnType<typeof outline>>;

/** Rahmen um die ganze Fläche */
function frameOf({ left, right }: Shape): Corners {
  const rows = [...right.keys()].filter((y) => right[y]! >= 0);
  const x0 = Math.min(...rows.map((y) => left[y]!)),
    x1 = Math.max(...rows.map((y) => right[y]!)) + 1,
    y0 = rows[0]!,
    y1 = rows.at(-1)! + 1;
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}
const widthOf = ([a, b]: Corners) => b[0] - a[0];

/** Wie deutlich verläuft hier eine Kante, 0 bis 1 */
function edge({ lum, w, h }: Work, x0: number, y0: number, x1: number, y1: number) {
  let sum = 0,
    n = 0;
  for (let k = 2; k <= 98; k += 1) {
    const x = Math.round(x0 + ((x1 - x0) * k) / 100),
      y = Math.round(y0 + ((y1 - y0) * k) / 100);
    if (x < 0 || x >= w) continue;
    const at = (v: number) => lum[Math.min(h - 1, Math.max(0, v)) * w + x]!;
    sum += Math.max(-30, Math.min(30, at(y) - at(y - 1)));
    n += 1;
  }
  return n ? Math.abs(sum) / n / 30 : 0;
}
/** Verschiebt eine waagerechte Kante dorthin, wo das Bild wirklich eine hat */
function snap(
  work: Work,
  a: Point,
  b: Point,
  reach: number,
): { a: Point; b: Point; force: number } {
  let best = { a, b, force: -1 },
    top = -1;
  for (let i = -reach; i <= reach; i += 1)
    for (let j = -reach; j <= reach; j += 1) {
      if (Math.abs(i - j) > reach) continue;
      const force = edge(work, a[0], a[1] + i, b[0], b[1] + j),
        value = force - (0.12 * (Math.abs(i) + Math.abs(j))) / (2 * reach);
      if (value > top) {
        top = value;
        best = { a: [a[0], a[1] + i], b: [b[0], b[1] + j], force };
      }
    }
  return best;
}
/** Oberstes und unterstes Ende der senkrechten Außenkante einer Seite */
function sideEnds(line: Float32Array, sign: 1 | -1, tolerance: number): [Point, Point] | null {
  let outer = Infinity;
  line.forEach((x) => {
    if (Number.isFinite(x) && x >= 0) outer = Math.min(outer, x * sign);
  });
  const rows: number[] = [];
  line.forEach((x, y) => {
    if (Number.isFinite(x) && x >= 0 && x * sign - outer <= tolerance) rows.push(y);
  });
  return rows.length > 1
    ? [
        [outer * sign, rows[0]!],
        [outer * sign, rows.at(-1)! + 1],
      ]
    : null;
}

export function findFront(src: Pixels, units: number): Found | null {
  const work = shrink(src),
    { w, h, step } = work,
    { far, calm } = background(work);
  const low = NARROW / units,
    slim = SLIM / Math.max(1, units),
    high = WIDE / units;
  // Das ganze Gerät: die breiteste Fläche. Anschlüsse und Schilder heben sich stärker ab
  let whole: Corners | null = null;
  let best: { corners: Corners; score: number; sure: boolean } | null = null;
  for (const level of LEVELS) {
    const shape = outline(far, w, h, level);
    if (!shape) continue;
    const frame = frameOf(shape);
    if (!whole || widthOf(frame) > widthOf(whole)) whole = frame;
    for (const tolerance of [0.003, 0.01, 0.025]) {
      const left = sideEnds(shape.left, 1, tolerance * w),
        right = sideEnds(shape.right, -1, tolerance * w);
      if (!left || !right) continue;
      const height = (left[1][1] - left[0][1] + right[1][1] - right[0][1]) / 2;
      if (height < 6 || right[0][0] - left[0][0] < w * 0.2) continue;
      const reach = Math.max(1, Math.min(14, Math.round(height * 0.08)));
      const xr = right[0][0] + 1;
      const top = snap(work, left[0], [xr, right[0][1]], reach),
        bottom = snap(work, left[1], [xr, right[1][1]], reach);
      const corners: Corners = [top.a, top.b, bottom.b, bottom.a];
      const ratio = ratioOf(corners);
      const off = ratio < slim ? slim / ratio - 1 : ratio > high ? ratio / high - 1 : 0;
      const score =
        (xr - left[0][0]) / w -
        // Im Zweifel die übliche Breite: Schmaler wirkt auch eine Front samt Oberseite
        Math.min(0.3, Math.max(0, low / ratio - 1) * 4) +
        Math.min(top.force, 0.5) +
        Math.min(bottom.force, 0.5) -
        off * 4 -
        Math.abs(top.a[1] - top.b[1] - bottom.a[1] + bottom.b[1]) / height / 2;
      if (!best || score > best.score)
        best = {
          corners,
          score,
          sure:
            Math.abs(top.a[1] - top.b[1]) + Math.abs(bottom.a[1] - bottom.b[1]) <
              0.02 * (xr - left[0][0]) &&
            off < 0.04 &&
            calm > 0.9 &&
            top.force > 0.08 &&
            bottom.force > 0.15,
        };
    }
  }
  if (!best || !whole) return null;
  const part = widthOf(best.corners) < widthOf(whole) * PART;
  return {
    score: best.score,
    sure: best.sure && !part,
    corners: (part ? whole : best.corners).map(([x, y]) => [
      Math.min(src.width, x * step),
      Math.min(src.height, y * step),
    ]) as Corners,
  };
}
