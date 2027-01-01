/** Erfundene Geräte als Bildpunkte für die Tests; keine Bilder von Herstellern */
import type { Pixels } from "./pixels";

export type Rgb = [number, number, number];
export function blank(width: number, height: number, color: Rgb = [255, 255, 255]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const pixels = { data, width, height };
  box(pixels, 0, 0, width, height, color);
  return pixels;
}
export function box(pixels: Pixels, x: number, y: number, w: number, h: number, color: Rgb) {
  for (let row = y; row < y + h; row += 1) {
    for (let column = x; column < x + w; column += 1) {
      pixels.data.set(color, (row * pixels.width + column) * 4);
    }
  }
}
export const colorAt = ({ data, width }: Pixels, x: number, y: number) => [
  ...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3),
];

const HOLE: Rgb = [15, 15, 15];
/** 1 HE, 24 Kupfer in zwei Reihen und vier LWL in einer */
export function switchFront(): Pixels {
  const front = blank(1060, 100, [150, 155, 165]);
  for (let index = 0; index < 24; index += 1) {
    box(front, 300 + (index >> 1) * 36, 16 + (index % 2) * 38, 28, 26, HOLE);
  }
  for (let index = 0; index < 4; index += 1) {
    box(front, 830 + index * 48, 54, 38, 20, HOLE);
  }
  return front;
}
/** 1 HE von hinten: vier Doppelbuchsen und zwei Kaltgeräte-Eingänge, einer davon hochkant */
export function switchBack(): Pixels {
  const back = blank(2120, 200, [170, 175, 180]);
  for (let index = 0; index < 8; index += 1) {
    box(back, 300 + (index >> 1) * 150 + (index % 2) * 54, 90, 50, 44, HOLE);
  }
  const PIN: Rgb = [215, 218, 222];
  box(back, 1440, 50, 120, 100, HOLE);
  for (const [x, y] of [
    [1500, 85],
    [1470, 110],
    [1530, 110],
  ] as const) {
    box(back, x - 5, y - 10, 10, 20, PIN);
  }
  box(back, 1850, 40, 100, 120, HOLE);
  for (const [x, y] of [
    [1885, 100],
    [1910, 70],
    [1910, 130],
  ] as const) {
    box(back, x - 10, y - 5, 20, 10, PIN);
  }
  return back;
}
/** Dieselbe Front, frei gestellt auf weißem Grund; links oben bei 170, 300 */
export function productPhoto(): Pixels {
  const photo = blank(1400, 700);
  const front = switchFront();
  for (let y = 0; y < front.height; y += 1) {
    const row = front.data.slice(y * front.width * 4, (y + 1) * front.width * 4);
    photo.data.set(row, ((300 + y) * photo.width + 170) * 4);
  }
  return photo;
}
/** Kleines weißes Gerät mit acht Netzwerkbuchsen, leicht von oben auf weißem Grund. Die Front liegt
 * bei 110, 400 und ist 820 mal 176 groß; über den ersten vier Buchsen sitzt ein dunkles Schild. */
export function smallDevice(): Pixels {
  const photo = blank(1040, 1000);
  for (let row = 0; row < 80; row += 1) {
    const inset = Math.round(60 - row * 0.75);
    box(photo, 110 + inset, 320 + row, 820 - inset * 2, 1, [228, 228, 228]);
  }
  box(photo, 110, 400, 820, 176, [90, 92, 95]);
  box(photo, 113, 403, 814, 170, [240, 240, 240]);
  box(photo, 150, 452, 300, 28, [50, 50, 52]);
  for (let index = 0; index < 8; index += 1) {
    const x = 156 + index * 75 + (index > 3 ? 20 : 0);
    // Oben im Schatten heller als unten: Bei dunkler Stufe zählt nur der flache untere Teil
    box(photo, x, 490, 62, 18, [70, 70, 70]);
    box(photo, x, 508, 62, 32, HOLE);
  }
  return photo;
}
