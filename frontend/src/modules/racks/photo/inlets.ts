/** Kaltgeräte-Eingänge (C14) in der geraden Front finden: drei helle Stifte im Dreieck auf dunkler
 * Fläche. Alle Maße in Höheneinheiten; geprüft an vielen Rückseiten, lieber einer zu wenig. */
import type { Hole } from "./holes";
import { straighten, wholeOf, type Pixels } from "./pixels";

const LEVELS = [35, 45, 55, 65, 75, 90, 105, 125, 145, 170, 200];
/** So hoch muss eine Höheneinheit sein, damit die Stifte einzeln zu sehen sind */
const UNIT_MIN = 200;
/** Hohe Geräte nicht beliebig vergrößern: Die Suche hält so lange die Seite an */
const PIXELS_MOST = 6_000_000;
/** Mehr helle Flecken hat nur ein verrauschtes Bild */
const SPOTS_MAX = 4000;
/** Anteil dunkler Punkte um die Stifte und ihr Abstand in der Helligkeit */
const DARK_MIN = 0.92;
const GAP_MIN = 30;
const WIDTH = 0.62;
const HEIGHT = 0.5;

/** Heller Fleck: Mitte in Bildpunkten, Größe in Höheneinheiten, mittlere Helligkeit */
interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
  light: number;
}
interface Light {
  lum: Float32Array;
  w: number;
  h: number;
  unit: number;
}
interface Found extends Hole {
  dark: number;
}

function lightOf({ data, width: w, height: h }: Pixels, units: number): Light {
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    lum[i] = 0.3 * data[i * 4]! + 0.59 * data[i * 4 + 1]! + 0.11 * data[i * 4 + 2]!;
  }
  return { lum, w, h, unit: h / units };
}

/** Helle Flecken in der Größe eines Stifts, von links nach rechts */
function spotsOf({ lum, w, h, unit }: Light, level: number): Spot[] {
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const out: Spot[] = [];
  for (let start = 0; start < w * h; start += 1) {
    if (seen[start] || lum[start]! <= level) {
      continue;
    }
    let [x0, x1, y0, y1, count, sum] = [w, 0, h, 0, 0, 0];
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      const x = at % w;
      const y = (at - x) / w;
      count += 1;
      sum += lum[at]!;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const next of [x ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) {
        if (next >= 0 && next < w * h && !seen[next] && lum[next]! > level) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    const [wide, high] = [x1 - x0 + 1, y1 - y0 + 1];
    const small = (size: number) => size > unit * 0.018 && size < unit * 0.17;
    if (small(wide) && small(high) && count > wide * high * 0.45) {
      out.push({
        x: (x0 + x1 + 1) / 2,
        y: (y0 + y1 + 1) / 2,
        w: wide / unit,
        h: high / unit,
        light: sum / count,
      });
    }
  }
  return out.sort((a, b) => a.x - b.x);
}

/** Dieselbe Rechnung für quer und hochkant: `along` läuft vom Außenleiter zum Neutralleiter */
const turned = (upright: boolean) => ({
  along: (spot: Spot) => (upright ? spot.y : spot.x),
  across: (spot: Spot) => (upright ? spot.x : spot.y),
  thick: (spot: Spot) => (upright ? spot.h : spot.w),
  long: (spot: Spot) => (upright ? spot.w : spot.h),
});

/** Außen- und Neutralleiter: gleich große Stifte nebeneinander, quer zur Reihe */
function isPair(a: Spot, b: Spot, upright: boolean, unit: number) {
  const { along, across, thick, long } = turned(upright);
  const apart = (along(b) - along(a)) / unit;
  return (
    apart >= 0.22 &&
    apart <= 0.42 &&
    Math.abs(across(a) - across(b)) <= 0.035 * unit &&
    Math.abs(a.w - b.w) <= 0.035 &&
    Math.abs(a.h - b.h) <= 0.045 &&
    [a, b].every((spot) => thick(spot) <= long(spot) * 1.15 && long(spot) >= 0.045)
  );
}
/** Der Schutzleiter sitzt in der Mitte darüber oder darunter */
function isEarth(earth: Spot, a: Spot, b: Spot, upright: boolean, unit: number) {
  const { along, across, thick, long } = turned(upright);
  const off = Math.abs(across(earth) - (across(a) + across(b)) / 2) / unit;
  return (
    Math.abs(along(earth) - (along(a) + along(b)) / 2) <= 0.035 * unit &&
    off >= 0.04 &&
    off <= 0.17 &&
    Math.abs(earth.w - a.w) <= 0.05 &&
    Math.abs(earth.h - a.h) <= 0.06 &&
    thick(earth) <= long(earth) * 1.35 &&
    long(earth) >= 0.04
  );
}

/** Rahmen des Eingangs um drei Stifte; null, wenn die Fläche darum nicht dunkel ist */
function inletAt(
  light: Light,
  pins: readonly [Spot, Spot, Spot],
  upright: boolean,
  level: number,
): Found | null {
  const { lum, w, h, unit } = light;
  const { along, across } = turned(upright);
  const [a, b, earth] = pins;
  const line = (across(a) + across(b)) / 2;
  const mid = (along(a) + along(b)) / 2;
  const deep = line + (across(earth) - line) * 0.4;
  const [cx, cy] = upright ? [deep, mid] : [mid, deep];
  const reach = (along(b) - along(a)) / 2 + 0.075 * unit;
  const [rx, ry] = upright ? [0.16 * unit, reach] : [reach, 0.16 * unit];
  const limit = Math.min(level, Math.min(a.light, b.light, earth.light) - GAP_MIN);
  const onPin = (x: number, y: number) =>
    pins.some(
      (pin) =>
        Math.abs(x - pin.x) < (pin.w / 2 + 0.015) * unit &&
        Math.abs(y - pin.y) < (pin.h / 2 + 0.015) * unit,
    );
  let [all, dark] = [0, 0];
  for (let y = Math.round(cy - ry); y <= cy + ry; y += 1) {
    for (let x = Math.round(cx - rx); x <= cx + rx; x += 1) {
      const inside = x >= 0 && y >= 0 && x < w && y < h;
      if (!inside || !onPin(x, y)) {
        all += 1;
        dark += inside && lum[y * w + x]! < limit ? 1 : 0;
      }
    }
  }
  if (dark < all * DARK_MIN) {
    return null;
  }
  const [wide, high] = upright ? [HEIGHT, WIDTH] : [WIDTH, HEIGHT];
  return {
    x: (cx - (wide * unit) / 2) / w,
    y: (cy - (high * unit) / 2) / h,
    w: (wide * unit) / w,
    h: (high * unit) / h,
    dark: dark / all,
  };
}

function search(light: Light): Found[] {
  const { unit } = light;
  const found: Found[] = [];
  for (const level of LEVELS) {
    const spots = spotsOf(light, level);
    if (spots.length > SPOTS_MAX) {
      continue;
    }
    spots.forEach((a, index) => {
      // Nach x sortiert: nur die Nachbarn ansehen
      const near: Spot[] = [];
      for (let i = index + 1; i < spots.length && spots[i]!.x - a.x < 0.45 * unit; i += 1) {
        near.push(spots[i]!);
      }
      for (let i = index - 1; i >= 0 && a.x - spots[i]!.x < 0.2 * unit; i -= 1) {
        near.push(spots[i]!);
      }
      for (const upright of [false, true]) {
        for (const b of near.filter((spot) => isPair(a, spot, upright, unit))) {
          for (const earth of near.filter((spot) => isEarth(spot, a, b, upright, unit))) {
            const inlet = inletAt(light, [a, b, earth], upright, level);
            if (inlet) {
              found.push(inlet);
            }
          }
        }
      }
    });
  }
  return found;
}

const known = new WeakMap<Pixels, readonly Hole[]>();
/** Eingänge als Anteile des Bildes, von links nach rechts. Merkt sich das Ergebnis je Bild. */
export function findInlets(front: Pixels, units: number): readonly Hole[] {
  const before = known.get(front);
  if (before) {
    return before;
  }
  const wanted = Math.ceil(UNIT_MIN / (front.height / units));
  const by = Math.max(
    1,
    Math.min(wanted, Math.floor(Math.sqrt(PIXELS_MOST / (front.width * front.height)))),
  );
  const big =
    by > 1 ? straighten(front, wholeOf(front), front.width * by, front.height * by) : front;
  const light = lightOf(big, units);
  const out: Hole[] = [];
  const { w, h, unit } = light;
  // Dieselben Stifte bei mehreren Helligkeiten: die dunkelste Umgebung gilt
  for (const { x, y, w: wide, h: high } of search(light).sort((a, b) => b.dark - a.dark)) {
    const hole = { x, y, w: wide, h: high };
    const twice = out.some(
      (other) =>
        Math.abs(other.x + other.w / 2 - hole.x - hole.w / 2) * w < 0.45 * unit &&
        Math.abs(other.y + other.h / 2 - hole.y - hole.h / 2) * h < 0.35 * unit,
    );
    if (!twice) {
      out.push(hole);
    }
  }
  const inlets = out.sort((a, b) => a.x - b.x);
  known.set(front, inlets);
  return inlets;
}
