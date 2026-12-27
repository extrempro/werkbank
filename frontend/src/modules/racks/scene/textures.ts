/** Bilder für die 3D-Ansicht: Blenden der Geräte, Zahlen am Holm und Schilder. */
import { CanvasTexture, Sprite, SpriteMaterial, SRGBColorSpace, type WebGLRenderer } from "three";
import type { WiredPort } from "../api";
import { DEVICE_WIDTH, faceOf, NAME, UNIT } from "../cableLayout";
import { bodyOf, faceShapes } from "../deviceFace";
import type { Device3 } from "./space";

/** Dieselben Farben wie `--kabel-…` in styles.css; three.js liest keine CSS-Variablen */
export const WIRE_COLORS: Record<string, string> = {
  kupfer: "#2f7de1",
  lwl: "#0fa3a3",
  strom: "#d0435a",
  eigene: "#8f5bd6",
};
const FONT = "Inter, sans-serif";
/** Bildpunkte je Einheit der flachen Zeichnung; bei vielen Geräten gröber, das spart Speicher */
export const sharpFor = (devices: number) => (devices > 150 ? 2 : 4);

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  const pen = canvas.getContext("2d");
  if (!pen) {
    throw new Error("Kein 2D-Kontext");
  }
  return { canvas, pen };
}

function textureOf(canvas: HTMLCanvasElement, renderer?: WebGLRenderer) {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = renderer?.capabilities.getMaxAnisotropy() ?? 1;
  return texture;
}

function box(
  pen: CanvasRenderingContext2D,
  fill: string,
  [x, y, w, h]: readonly [number, number, number, number],
  radius = 0,
) {
  pen.fillStyle = fill;
  pen.beginPath();
  pen.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
  pen.fill();
}

function drawPorts(
  pen: CanvasRenderingContext2D,
  ports: readonly WiredPort[],
  height: number,
  artOf: (kind: string) => string,
) {
  const spots = faceOf(ports, height);
  for (const port of ports) {
    const spot = spots.get(port.id);
    if (spot) {
      const used = port.cable_id !== null;
      const w = Math.max(spot.w - 1, 1);
      const color = used ? (WIRE_COLORS[artOf(port.kind)] ?? "#8f5bd6") : "#10141a";
      box(
        pen,
        color,
        [spot.x - w / 2, spot.y - spot.h / 2, w, spot.h],
        port.kind === "lwl" ? w / 2 : 1.2,
      );
      box(
        pen,
        used ? "#fff" : "#59626f",
        [spot.x - w / 4, spot.y - spot.h / 4, w / 2, spot.h / 2],
        0.6,
      );
    }
  }
}

/** Eine Seite eines Geräts, gezeichnet wie in der flachen Ansicht */
export function faceTexture(
  { device, ports }: Device3,
  front: boolean,
  artOf: (kind: string) => string,
  renderer: WebGLRenderer,
  sharp: number,
) {
  const height = device.units * UNIT;
  const own = ports.filter((port) => (port.side === "vorn") === front);
  const { canvas, pen } = canvasOf(DEVICE_WIDTH * sharp, height * sharp);
  pen.scale(sharp, sharp);
  box(pen, "#0c0f14", [0, 0, DEVICE_WIDTH, height]);
  box(pen, bodyOf(device.kind), [0.6, 0.8, DEVICE_WIDTH - 1.2, height - 1.6], 1.8);
  const look = { width: DEVICE_WIDTH, height, unit: UNIT, front, free: own.length === 0 };
  for (const shape of faceShapes(device, look)) {
    if (shape.form === "rect") {
      box(pen, shape.fill, [shape.x, shape.y, shape.w, shape.h], shape.r);
    } else {
      box(
        pen,
        shape.fill,
        [shape.x - shape.r, shape.y - shape.r, shape.r * 2, shape.r * 2],
        shape.r,
      );
    }
  }
  drawPorts(pen, own, height, artOf);
  const plate = NAME - 12;
  const tall = Math.min(20, height - 3);
  box(pen, "#fff", [9, (height - tall) / 2, plate, tall], 2);
  pen.fillStyle = "#14171c";
  pen.font = `600 ${Math.min(14, height * 0.65)}px ${FONT}`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(device.name, 9 + plate / 2, height / 2 + 0.5, plate - 8);
  return textureOf(canvas, renderer);
}

/** Zahlen der Höheneinheiten am vorderen Holm */
export function numbersTexture(units: number, renderer: WebGLRenderer) {
  const { canvas, pen } = canvasOf(48, units * 40);
  box(pen, "#2b3446", [0, 0, 48, units * 40]);
  pen.fillStyle = "#cfd6e2";
  pen.font = `600 24px ${FONT}`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  for (let unit = 1; unit <= units; unit += 1) {
    pen.fillText(String(unit), 24, (units - unit + 0.5) * 40);
  }
  return textureOf(canvas, renderer);
}

/** Schild, das immer zur Kamera zeigt; `height` in Metern */
export function signOf(text: string, height: number, color = "#14213d", arrow = false): Sprite {
  const font = `700 52px ${FONT}`;
  const measure = canvasOf(1, 1).pen;
  measure.font = font;
  const start = arrow ? 84 : 30;
  const { canvas, pen } = canvasOf(measure.measureText(text).width + start + 30, 88);
  box(pen, color, [0, 0, canvas.width, 88], 18);
  pen.font = font;
  pen.textBaseline = "middle";
  pen.fillStyle = "#fff";
  pen.fillText(text, start, 46);
  if (arrow) {
    pen.strokeStyle = "#fff";
    pen.lineWidth = 6;
    pen.lineCap = "round";
    pen.lineJoin = "round";
    pen.stroke(new Path2D("M28 44h38M50 28l16 16l-16 16"));
  }
  const sprite = new Sprite(
    new SpriteMaterial({ map: textureOf(canvas), depthTest: false, transparent: true }),
  );
  sprite.scale.set((height * canvas.width) / 88, height, 1);
  sprite.renderOrder = 20;
  return sprite;
}
