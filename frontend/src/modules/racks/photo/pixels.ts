/** Bildpunkte eines Fotos und das Geradeziehen; rechnet ohne Paket, ohne Server und ohne Browser */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
export type Point = [number, number];
/** Links oben, rechts oben, rechts unten, links unten; in Pixeln des Originals */
export type Corners = [Point, Point, Point, Point];

/** Breite zu Höhe je Höheneinheit: 17,2 Zoll (ohne Winkel) bis 19 Zoll (mit), je 1,75 Zoll */
export const NARROW = 9.6;
export const WIDE = 11.1;

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const ratioOf = ([tl, tr, br, bl]: Corners) =>
  (distance(tl, tr) + distance(bl, br)) / Math.max(1, distance(tl, bl) + distance(tr, br));
export const wholeOf = ({ width, height }: Pixels): Corners => [
  [0, 0],
  [width, 0],
  [width, height],
  [0, height],
];
export const middle = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Reicht auch für die große Ansicht am Gerät */
export const PIXELS_MAX = 1600;
/** Breite und Höhe des Ergebnisses. Leichte Verkürzung durch schräge Sicht gleicht die
 * Höheneinheit aus; schmale Geräte behalten ihre Form. */
export function sizeFor(corners: Corners, units: number, max = PIXELS_MAX) {
  const ratio = ratioOf(corners),
    low = NARROW / units,
    high = WIDE / units;
  const near = ratio > low * 0.85 && ratio < high * 1.3;
  const right = near ? Math.min(high, Math.max(low, ratio)) : ratio;
  const width = Math.min(
    max,
    Math.round(Math.max(distance(corners[0], corners[1]), distance(corners[3], corners[2]))),
  );
  return { width: Math.max(1, width), height: Math.max(1, Math.round(width / right)), fits: near };
}

/** Projektive Abbildung vom Einheitsquadrat auf die vier Ecken */
function mapping([a, b, c, d]: Corners) {
  const dx1 = b[0] - c[0],
    dx2 = d[0] - c[0],
    sx = a[0] - b[0] + c[0] - d[0],
    dy1 = b[1] - c[1],
    dy2 = d[1] - c[1],
    sy = a[1] - b[1] + c[1] - d[1];
  const det = dx1 * dy2 - dx2 * dy1,
    g = (sx * dy2 - dx2 * sy) / det,
    k = (dx1 * sy - sx * dy1) / det;
  return (u: number, v: number): Point => {
    const n = g * u + k * v + 1;
    return [
      ((b[0] - a[0] + g * b[0]) * u + (d[0] - a[0] + k * d[0]) * v + a[0]) / n,
      ((b[1] - a[1] + g * b[1]) * u + (d[1] - a[1] + k * d[1]) * v + a[1]) / n,
    ];
  };
}
export function straighten(src: Pixels, corners: Corners, width: number, height: number): Pixels {
  const out = new Uint8ClampedArray(width * height * 4),
    map = mapping(corners);
  // Beim Verkleinern mehrere Punkte mitteln, sonst flimmern feine Kanten
  const many = Math.max(1, Math.min(4, Math.round(distance(corners[0], corners[1]) / width)));
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const sum = [0, 0, 0];
      for (let q = 0; q < many * many; q += 1) {
        const [px, py] = map(
          (x + ((q % many) + 0.5) / many) / width,
          (y + (Math.floor(q / many) + 0.5) / many) / height,
        );
        const sx = Math.min(src.width - 1, Math.max(0, px - 0.5)),
          sy = Math.min(src.height - 1, Math.max(0, py - 0.5));
        const x0 = Math.floor(sx),
          y0 = Math.floor(sy),
          x1 = Math.min(src.width - 1, x0 + 1),
          y1 = Math.min(src.height - 1, y0 + 1),
          fx = sx - x0,
          fy = sy - y0;
        for (const [i, f] of [
          [y0 * src.width + x0, (1 - fx) * (1 - fy)],
          [y0 * src.width + x1, fx * (1 - fy)],
          [y1 * src.width + x0, (1 - fx) * fy],
          [y1 * src.width + x1, fx * fy],
        ] as const) {
          const a = src.data[i * 4 + 3]! / 255;
          for (let c = 0; c < 3; c += 1) sum[c]! += f * (src.data[i * 4 + c]! * a + 255 * (1 - a));
        }
      }
      const at = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) out[at + c] = sum[c]! / (many * many);
      out[at + 3] = 255;
    }
  return { data: out, width, height };
}
