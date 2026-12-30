import { encodeWebp, type SmallImage } from "../../../components/resizeImage";
import {
  NARROW,
  ratioOf,
  sizeFor,
  straighten,
  WIDE,
  wholeOf,
  type Corners,
  type Pixels,
} from "./pixels";

/** Größere Fotos werden beim Lesen verkleinert, damit der Speicher am Handy reicht */
const READ_MAX = 4000;

function contextOf(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Kein Zeichenbereich");
  }
  return context;
}

/** Scheitert, wenn der Browser das Bild nicht lesen kann. */
export async function readPixels(file: Blob): Promise<Pixels> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, READ_MAX / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = contextOf(canvas);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

export function paint(canvas: HTMLCanvasElement, { data, width, height }: Pixels) {
  canvas.width = width;
  canvas.height = height;
  const context = contextOf(canvas);
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return context;
}

export function cut(pixels: Pixels, corners: Corners, units: number, max?: number): Pixels {
  const { width, height } = sizeFor(corners, units, max);
  return straighten(pixels, corners, width, height);
}

/** Das ganze Bild in seinem Seitenverhältnis, längste Seite höchstens `max` */
export function shrink(pixels: Pixels, max: number): Pixels {
  const scale = Math.min(1, max / Math.max(pixels.width, pixels.height));
  const size = (value: number) => Math.max(1, Math.round(value * scale));
  return straighten(pixels, wholeOf(pixels), size(pixels.width), size(pixels.height));
}

/** Schon eng zugeschnitten: Das Bild hat die Form eines Geräts dieser Höhe */
export function isFront(pixels: Pixels, units: number) {
  const ratio = ratioOf(wholeOf(pixels)) * units;
  return ratio > NARROW * 0.97 && ratio < WIDE * 1.03;
}

/** Als Bild zum Speichern und zum Ansehen; ohne Aufnahmeort und andere Zusatzangaben */
export function encodePixels(pixels: Pixels): Promise<SmallImage> {
  const canvas = document.createElement("canvas");
  return encodeWebp(canvas, paint(canvas, pixels));
}

/** Nichts erkannt: ein Rahmen in der Mitte, passend zur Höhe, zum Zurechtziehen */
export function startCorners({ width, height }: Pixels, units: number): Corners {
  const ratio = 10.2 / units;
  const w = Math.min(width * 0.8, height * 0.8 * ratio);
  const h = w / ratio;
  const x = (width - w) / 2;
  const y = (height - h) / 2;
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}
