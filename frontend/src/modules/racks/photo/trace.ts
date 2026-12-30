/** Foto flächig nachzeichnen: wenige Farben, glatte Kanten, kein Kleinkram. Nichts wird erfunden. */
import { PIXELS_MAX, straighten, wholeOf, type Pixels } from "./pixels";

type Color = [number, number, number];
const TONES = 12;
/** Kleinere Flächen gehen in ihrer Umgebung auf, in Bildpunkten */
const CRUMB = 60;

const farOf = (a: Color, r: number, g: number, b: number) =>
  (a[0] - r) ** 2 + (a[1] - g) ** 2 + (a[2] - b) ** 2;

/** Glättet Rauschen und kleine Schrift, Kanten bleiben */
function median(rgb: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
  const out = new Uint8ClampedArray(rgb);
  const box = new Uint8Array(9);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      for (let channel = 0; channel < 3; channel += 1) {
        let at = 0;
        for (let v = -1; v < 2; v += 1) {
          for (let u = -1; u < 2; u += 1) {
            box[at] = rgb[((y + v) * width + x + u) * 4 + channel]!;
            at += 1;
          }
        }
        box.sort();
        out[(y * width + x) * 4 + channel] = box[4]!;
      }
    }
  }
  return out;
}

function nearest(palette: readonly Color[], r: number, g: number, b: number) {
  let found = 0;
  let least = Infinity;
  palette.forEach((color, index) => {
    const far = farOf(color, r, g, b);
    if (far < least) {
      least = far;
      found = index;
    }
  });
  return found;
}

/** Die Farben des Fotos, zusammengefasst; Grautöne als Anfang */
function paletteOf(rgb: Uint8ClampedArray, count: number): Color[] {
  let palette = Array.from({ length: TONES }, (_, index): Color => {
    const tone = (index / (TONES - 1)) * 255;
    return [tone, tone, tone];
  });
  // Dazu die kräftigste Farbe, sonst geht sie zwischen den Grautönen unter
  let vivid = 60;
  let strongest: Color | null = null;
  for (let i = 0; i < count; i += 53) {
    const color: Color = [rgb[i * 4]!, rgb[i * 4 + 1]!, rgb[i * 4 + 2]!];
    const spread = Math.max(...color) - Math.min(...color);
    if (spread > vivid) {
      vivid = spread;
      strongest = color;
    }
  }
  if (strongest) {
    palette.push(strongest);
  }
  for (let round = 0; round < 8; round += 1) {
    const sums = palette.map(() => ({ color: [0, 0, 0] as Color, count: 0 }));
    for (let i = round; i < count; i += 23) {
      const [r, g, b] = [rgb[i * 4]!, rgb[i * 4 + 1]!, rgb[i * 4 + 2]!];
      const sum = sums[nearest(palette, r, g, b)]!;
      sum.color[0] += r;
      sum.color[1] += g;
      sum.color[2] += b;
      sum.count += 1;
    }
    palette = sums
      .filter((sum) => sum.count > 0)
      .map((sum) => sum.color.map((value) => value / sum.count) as Color);
  }
  // Fast gleiche Töne zusammenlegen, damit Verläufe keine Streifen werfen
  return palette.reduce<Color[]>(
    (list, color) =>
      list.some((other) => farOf(other, ...color) < 17 ** 2) ? list : [...list, color],
    [],
  );
}

/** Jeder Bildpunkt bekommt die häufigste Farbe seiner Umgebung */
function smooth(map: Uint8Array<ArrayBuffer>, width: number, height: number, colors: number) {
  const out = new Uint8Array(map);
  const votes = new Uint8Array(colors);
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      votes.fill(0);
      let most = 0;
      for (let v = -2; v < 3; v += 1) {
        for (let u = -2; u < 3; u += 1) {
          const color = map[(y + v) * width + x + u]!;
          votes[color]! += 1;
          if (votes[color]! > most) {
            most = votes[color]!;
            out[y * width + x] = color;
          }
        }
      }
    }
  }
  return out;
}

function dropCrumbs(map: Uint8Array, width: number) {
  const seen = new Uint8Array(map.length);
  for (let start = 0; start < map.length; start += 1) {
    if (seen[start]) {
      continue;
    }
    const part = [start];
    const own = map[start]!;
    let around = -1;
    seen[start] = 1;
    // Die Liste wächst beim Durchgehen
    for (const at of part) {
      const x = at % width;
      const sides = [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width];
      for (const next of sides) {
        if (next < 0 || next >= map.length) {
          continue;
        }
        if (map[next] !== own) {
          around = map[next]!;
        } else if (!seen[next]) {
          seen[next] = 1;
          part.push(next);
        }
      }
    }
    if (part.length < CRUMB && around >= 0) {
      for (const at of part) {
        map[at] = around;
      }
    }
  }
}

/** Farben einsetzen, die Kanten dabei leicht weichgezeichnet */
function colored(map: Uint8Array, palette: readonly Color[], width: number, height: number) {
  const data = new Uint8ClampedArray(map.length * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sum: Color = [0, 0, 0];
      let weight = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) {
        for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) {
          const part = u === x && v === y ? 3 : 1;
          const color = palette[map[v * width + u]!]!;
          sum[0] += color[0] * part;
          sum[1] += color[1] * part;
          sum[2] += color[2] * part;
          weight += part;
        }
      }
      const at = (y * width + x) * 4;
      data.set([sum[0] / weight, sum[1] / weight, sum[2] / weight, 255], at);
    }
  }
  return data;
}

export function trace(front: Pixels, width = PIXELS_MAX): Pixels {
  const height = Math.round((width * front.height) / front.width);
  let rgb = new Uint8ClampedArray(straighten(front, wholeOf(front), width, height).data);
  // Vergrößerte Bilder rauschen stärker
  for (let round = 0; round < (front.width < 1200 ? 3 : 1); round += 1) {
    rgb = median(rgb, width, height);
  }
  const palette = paletteOf(rgb, width * height);
  let map = new Uint8Array(width * height);
  for (let i = 0; i < map.length; i += 1) {
    map[i] = nearest(palette, rgb[i * 4]!, rgb[i * 4 + 1]!, rgb[i * 4 + 2]!);
  }
  for (let round = 0; round < 2; round += 1) {
    map = smooth(map, width, height, palette.length);
  }
  dropCrumbs(map, width);
  return { data: colored(map, palette, width, height), width, height };
}
