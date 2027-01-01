/** Bilder für die 3D-Ansicht: Blenden der Geräte, Zahlen am Holm und Schilder. */
import { CanvasTexture, Sprite, SpriteMaterial, SRGBColorSpace, type WebGLRenderer } from "three";
import type { WiredPort } from "../api";
import { DEVICE_WIDTH, faceOf, NAME, STRIP_WIDTH, stripFaceOf, UNIT } from "../cableLayout";
import { bodyOf, faceShapes, FIBRE_BODY, fibrePair, fibreStrip } from "../deviceFace";
import { isUpright, mediaOf } from "../layout";
import { cutMiddle } from "../rackNames";
import { U, type Device3 } from "./space";

/** Je Art aus `artOf` wie `--kabel-…` in styles.css; three.js liest keine CSS-Variablen. In hellem
 *  und dunklem Design gleich, darum Strom grau: Anthrazit ginge vor den Gehäusen unter. */
export const WIRE_COLORS: Record<string, string> = {
  kupfer: "#2f7de1",
  "lwl-single": "#d9a514",
  "lwl-multi": "#0fa3a3",
  lwl: "#86b3b1",
  strom: "#8d97a6",
  eigene: "#8f5bd6",
};
const FONT = "Inter, sans-serif";
/** Bildpunkte je Einheit der flachen Zeichnung; bei vielen Geräten gröber, das spart Speicher */
export const sharpFor = (devices: number) => (devices > 150 ? 2 : 4);

export function canvasOf(width: number, height: number) {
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

const dot = (pen: CanvasRenderingContext2D, fill: string, x: number, y: number, r: number) =>
  box(pen, fill, [x - r, y - r, r * 2, r * 2], r);

/** Was die Seite eines Geräts über das Gerät hinaus braucht */
export interface FaceLook {
  artOf: (kind: string, fiber: string) => string;
  /** Name auf der Blende */
  names: boolean;
}

function drawPorts(
  pen: CanvasRenderingContext2D,
  ports: readonly WiredPort[],
  spots: ReturnType<typeof faceOf>,
  artOf: (kind: string, fiber: string) => string,
) {
  for (const port of ports) {
    const spot = spots.get(port.id);
    if (spot) {
      const used = port.cable_id !== null;
      const w = Math.max(spot.w - 1, 1);
      const pair = fibrePair(port.kind, w, spot.h);
      const color = used ? (WIRE_COLORS[artOf(port.kind, port.fiber)] ?? "#8f5bd6") : "#10141a";
      const core = used ? "#fff" : "#59626f";
      if (pair) {
        for (const y of [spot.y - pair.dy, spot.y + pair.dy]) {
          if (used) {
            // Hebt die Farbe vom petrolfarbenen Gehäuse ab
            dot(pen, "#10141a", spot.x, y, pair.r + 0.6);
          }
          dot(pen, color, spot.x, y, used ? pair.r - 0.6 : pair.r);
          dot(pen, core, spot.x, y, pair.r * 0.4);
        }
        continue;
      }
      if (used && port.kind === "lwl") {
        const edge = [
          spot.x - w / 2 - 0.6,
          spot.y - spot.h / 2 - 0.6,
          w + 1.2,
          spot.h + 1.2,
        ] as const;
        box(pen, "#10141a", [...edge], w / 2 + 0.6);
      }
      box(
        pen,
        color,
        [spot.x - w / 2, spot.y - spot.h / 2, w, spot.h],
        port.kind === "lwl" ? w / 2 : 1.2,
      );
      box(pen, core, [spot.x - w / 4, spot.y - spot.h / 4, w / 2, spot.h / 2], 0.6);
    }
  }
}

/** Senkrechte Leiste: Dosen von oben nach unten, der Name gedreht daneben */
function stripTexture(
  { device, ports, height: tall }: Device3,
  front: boolean,
  artOf: (kind: string, fiber: string) => string,
  renderer: WebGLRenderer,
  sharp: number,
) {
  const height = (tall / U) * UNIT;
  const { canvas, pen } = canvasOf(STRIP_WIDTH * sharp, height * sharp);
  pen.scale(sharp, sharp);
  box(pen, bodyOf(device.kind), [0, 0, STRIP_WIDTH, height]);
  if (front) {
    drawPorts(pen, ports, stripFaceOf(ports, height), artOf);
  }
  pen.translate(front && ports.length > 0 ? STRIP_WIDTH - 7.5 : STRIP_WIDTH / 2, height / 2);
  pen.rotate(-Math.PI / 2);
  pen.fillStyle = "#e8edf5";
  pen.font = `600 11px ${FONT}`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(device.name, 0, 3, height - 12);
  return textureOf(canvas, renderer);
}

/** Eine Seite eines Geräts, gezeichnet wie in der flachen Ansicht */
export function faceTexture(
  spot: Device3,
  front: boolean,
  { artOf, names }: FaceLook,
  renderer: WebGLRenderer,
  sharp: number,
) {
  const { device, ports, cassettes } = spot;
  if (isUpright(device)) {
    return stripTexture(spot, front, artOf, renderer, sharp);
  }
  const height = device.units * UNIT;
  const own = ports.filter((port) => (port.side === "vorn") === front);
  const { canvas, pen } = canvasOf(DEVICE_WIDTH * sharp, height * sharp);
  pen.scale(sharp, sharp);
  box(pen, "#0c0f14", [0, 0, DEVICE_WIDTH, height]);
  box(pen, bodyOf(device.kind, mediaOf(device)), [0.6, 0.8, DEVICE_WIDTH - 1.2, height - 1.6], 1.8);
  const spots = faceOf(own, height);
  const strip = fibreStrip(
    mediaOf(device),
    own.flatMap(({ id, kind }) => {
      const spot = spots.get(id);
      return spot ? [{ kind, spot }] : [];
    }),
  );
  if (strip) {
    box(pen, FIBRE_BODY, [strip.x, 0.8, strip.w, height - 1.6]);
  }
  const look = {
    width: DEVICE_WIDTH,
    height,
    unit: UNIT,
    front,
    free: own.length === 0,
    cassettes,
  };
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
  drawPorts(pen, own, spots, artOf);
  if (!names) {
    return textureOf(canvas, renderer);
  }
  const plate = NAME - 12;
  const tall = Math.min(20, height - 3);
  box(pen, "#fff", [9, (height - tall) / 2, plate, tall], 2);
  pen.fillStyle = "#14171c";
  pen.font = `600 ${Math.min(14, height * 0.65)}px ${FONT}`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(cutMiddle(device.name, 16), 9 + plate / 2, height / 2 + 0.5, plate - 8);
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
