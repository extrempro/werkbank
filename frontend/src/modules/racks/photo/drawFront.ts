/** Gezeichnete Front eines Geräts. Lage und Zahl der Anschlüsse, Lüftung und Gehäusefarbe kommen
 * aus dem Foto; Blenden, Kontakte und Lämpchen sind Zierde. */
import type { Plug } from "../api";
import { findExtras, type Extras, type Hole, type HoleGroup } from "./holes";
import { middle, PIXELS_MAX, type Pixels } from "./pixels";
import { trace } from "./trace";

const DARK = "#16181d";
const GREEN = "#5ebe78";
const ORANGE = "#d9a441";
/** Ab so vielen Netzwerkanschlüssen in einem Block entsteht die Zeichnung aus Blenden und Buchsen */
const ROW_MIN = 4;

/** Zeichenfläche; Rechtecke kommen als Anteile des Bildes und gehen als Bildpunkte hinein */
class Sheet {
  readonly canvas = document.createElement("canvas");
  readonly c: CanvasRenderingContext2D;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.canvas.width = w;
    this.canvas.height = h;
    const context = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      throw new Error("Kein Zeichenbereich");
    }
    this.c = context;
  }
  box(x: number, y: number, w: number, h: number, radius: number, fill: string | CanvasGradient) {
    this.c.fillStyle = fill;
    this.c.beginPath();
    this.c.roundRect(x, y, w, h, radius);
    this.c.fill();
  }
  dot(x: number, y: number, radius: number, fill: string) {
    this.c.fillStyle = fill;
    this.c.beginPath();
    this.c.arc(x, y, radius, 0, Math.PI * 2);
    this.c.fill();
  }
  shape(points: readonly (readonly [number, number])[], fill: string) {
    this.c.fillStyle = fill;
    this.c.beginPath();
    points.forEach(([x, y]) => this.c.lineTo(x, y));
    this.c.closePath();
    this.c.fill();
  }
  at = (hole: Hole): Hole => ({
    x: hole.x * this.w,
    y: hole.y * this.h,
    w: hole.w * this.w,
    h: hole.h * this.h,
  });
  pixels = (): Pixels => this.c.getImageData(0, 0, this.w, this.h);
}

const lightness = (r: number, g: number, b: number) => r * 0.3 + g * 0.59 + b * 0.11;

function bodyColor({ data }: Pixels) {
  const usual = (channel: number) => {
    const values: number[] = [];
    for (let i = channel; i < data.length; i += 4 * 37) {
      values.push(data[i]!);
    }
    return values.sort((a, b) => a - b)[Math.floor(values.length * 0.45)] ?? 0;
  };
  const rgb = [usual(0), usual(1), usual(2)] as const;
  const light = lightness(...rgb);
  // Sehr dunkle Gehäuse etwas aufhellen, damit sich die Öffnungen abheben
  const lift = Math.max(0, 60 - light);
  return {
    fill: `rgb(${rgb.map((value) => Math.round(value + lift)).join(",")})`,
    dark: light < 130,
  };
}

/** Farbe zwischen den Öffnungen eines Blocks: die Blende, in der sie sitzen */
function plateColor(front: Pixels, block: readonly Hole[]): string | null {
  const tones = block.flatMap((hole) =>
    [
      [-0.07, 0.5],
      [0.1, -0.05],
      [1.07, 0.5],
      [0.5, 1.08],
    ].map(([right = 0, down = 0]) => {
      const x = Math.round((hole.x + hole.w * right) * front.width);
      const y = Math.round((hole.y + hole.h * down) * front.height);
      const row = Math.min(front.height - 1, Math.max(0, y)) * front.width;
      const at = (row + Math.min(front.width - 1, Math.max(0, x))) * 4;
      return lightness(front.data[at]!, front.data[at + 1]!, front.data[at + 2]!);
    }),
  );
  const light = tones.sort((a, b) => a - b)[Math.floor(tones.length * 0.6)] ?? 0;
  if (light > 150) {
    return "#e2e4e8";
  }
  return light > 95 ? "#a9aeb7" : null;
}

/** Nebeneinander sitzende Anschlüsse als Blöcke, wie sie am Gerät zusammenstehen */
function blocksOf(holes: readonly Hole[]): Hole[][] {
  const out: Hole[][] = [];
  for (const hole of [...holes].sort((a, b) => a.x - b.x)) {
    const last = out.at(-1);
    const end = last ? Math.max(...last.map((other) => other.x + other.w)) : 0;
    if (last && hole.x - end < hole.w * 0.32) {
      last.push(hole);
    } else {
      out.push([hole]);
    }
  }
  return out;
}

function around(holes: readonly Hole[]): Hole {
  const x = Math.min(...holes.map((hole) => hole.x));
  const y = Math.min(...holes.map((hole) => hole.y));
  return {
    x,
    y,
    w: Math.max(...holes.map((hole) => hole.x + hole.w)) - x,
    h: Math.max(...holes.map((hole) => hole.y + hole.h)) - y,
  };
}

/** Hochkant sitzende Steckerformen werden gedreht gezeichnet, sonst lägen die Stifte falsch */
function drawPlug(sheet: Sheet, { kind, plug }: HoleGroup, { x, y, w, h }: Hole) {
  const draw = kind === "lwl" ? drawFiber : drawFlatPlug;
  if (plug === "Schuko" || h < w * 1.1) {
    draw(sheet, plug, { x, y, w, h });
    return;
  }
  sheet.c.save();
  sheet.c.translate(x + w / 2, y + h / 2);
  sheet.c.rotate(Math.PI / 2);
  draw(sheet, plug, { x: -h / 2, y: -w / 2, w: h, h: w });
  sheet.c.restore();
}

/** Steckerform: Buchsen mit Schlitzen, Eingänge mit Stiften */
function drawFlatPlug(sheet: Sheet, plug: Plug, { x, y, w, h }: Hole) {
  sheet.box(x, y, w, h, 3, DARK);
  const size = Math.min(w, h);
  const cx = x + w / 2;
  const cy = y + h / 2;
  if (plug === "Schuko") {
    sheet.dot(cx, cy, size * 0.42, "#4b5260");
    sheet.dot(cx - size * 0.17, cy, size * 0.06, DARK);
    sheet.dot(cx + size * 0.17, cy, size * 0.06, DARK);
    return;
  }
  const inlet = plug === "C14" || plug === "C20";
  const big = plug === "C19" || plug === "C20";
  const a = size * (big ? 0.46 : 0.4);
  const b = size * (big ? 0.38 : 0.32);
  const cut = big ? 0 : size * 0.16;
  sheet.shape(
    [
      [cx - a + cut, cy - b],
      [cx + a - cut, cy - b],
      [cx + a, cy - b + cut],
      [cx + a, cy + b],
      [cx - a, cy + b],
      [cx - a, cy - b + cut],
    ],
    inlet ? "#2a2f38" : "#4b5260",
  );
  // C13 und C14: Kontakte senkrecht, C19 und C20: waagerecht
  const [pinW, pinH] = big ? [size * 0.18, size * 0.07] : [size * 0.07, size * 0.18];
  sheet.c.fillStyle = inlet ? "#d9dde4" : "#0c0f14";
  for (const [right, down] of [
    [0, -0.14],
    [-0.2, 0.12],
    [0.2, 0.12],
  ] as const) {
    sheet.c.fillRect(cx + right * size - pinW / 2, cy + down * size - pinH / 2, pinW, pinH);
  }
}

/** RJ45: Aussparung für die Rastnase und acht Kontakte; in der unteren Reihe andersherum */
function drawJack(sheet: Sheet, { x, y, w, h }: Hole, low: boolean) {
  const notch = h * 0.15;
  sheet.box(x, y, w, h, 2, DARK);
  sheet.box(x + w * 0.28, low ? y + h - 1 : y - notch + 1, w * 0.44, notch, 1, DARK);
  sheet.c.fillStyle = "#b8923a";
  for (let pin = 0; pin < 8; pin += 1) {
    const top = low ? y + h * 0.12 : y + h * 0.56;
    sheet.c.fillRect(x + w * (0.21 + pin * 0.077), top, Math.max(1.2, w * 0.03), h * 0.32);
  }
}

function drawCage(sheet: Sheet, { x, y, w, h }: Hole) {
  sheet.box(x, y, w, h, 2, "#121317");
  sheet.c.strokeStyle = "#4b5260";
  sheet.c.lineWidth = 2;
  sheet.c.strokeRect(x + w * 0.1, y + h * 0.14, w * 0.8, h * 0.72);
  sheet.shape(
    [
      [x + w * 0.4, y + h * 0.82],
      [x + w * 0.6, y + h * 0.82],
      [x + w * 0.5, y + h * 0.6],
    ],
    "#6b7280",
  );
}

/** QSFP: wie SFP, breiter und mit Bügel statt Rastnase */
function drawWideCage(sheet: Sheet, { x, y, w, h }: Hole) {
  sheet.box(x, y, w, h, 2, "#4b5260");
  sheet.box(x + w * 0.06, y + h * 0.13, w * 0.88, h * 0.74, 1, "#121317");
  sheet.box(x + w * 0.2, y + h * 0.6, w * 0.6, h * 0.12, 1, "#6b7280");
}

/** Buchsen für LWL: LC, SC und E2000 als Paar in einer Kupplung, ST rund, MPO eine für alle */
function drawFiber(sheet: Sheet, plug: Plug, hole: Hole) {
  const { x, y, w, h } = hole;
  if (plug === "" || plug === "SFP") {
    drawCage(sheet, hole);
    return;
  }
  if (plug === "QSFP") {
    drawWideCage(sheet, hole);
    return;
  }
  if (plug === "MPO") {
    sheet.box(x, y, w, h, 2, "#5b6675");
    sheet.box(x + w * 0.08, y + h * 0.24, w * 0.84, h * 0.54, 1, DARK);
    sheet.box(x + w * 0.36, y + h * 0.08, w * 0.28, h * 0.18, 1, DARK);
    for (let fiber = 0; fiber < 6; fiber += 1) {
      sheet.dot(x + w * (0.2 + fiber * 0.12), y + h * 0.51, Math.max(1, h * 0.06), "#7fd4e8");
    }
    return;
  }
  const size = Math.min(h * 0.72, w * (plug === "LC" ? 0.34 : 0.4));
  if (plug !== "ST") {
    sheet.box(x, y, w, h, 2, plug === "E2000" ? "#4f9d6a" : "#3f7dbd");
  }
  for (const side of [-1, 1]) {
    const cx = x + w * (0.5 + side * 0.23);
    const cy = y + h / 2;
    if (plug === "ST") {
      sheet.box(cx - size * 0.12, cy - size * 0.68, size * 0.24, size * 1.36, 1, "#aeb6c1");
      sheet.dot(cx, cy, size * 0.55, "#aeb6c1");
      sheet.dot(cx, cy, size * 0.36, DARK);
    } else {
      sheet.box(cx - size / 2, cy - size / 2, size, size, 1, DARK);
    }
    if (plug === "E2000") {
      // Die Klappe vor der Öffnung
      sheet.box(cx - size * 0.42, cy - size / 2, size * 0.84, size * 0.72, 1, "#dfe5ec");
    } else {
      sheet.dot(cx, cy, Math.max(1.2, size * 0.13), "#eef1f6");
    }
  }
}

/** Stacking-Buchse: zwei Öffnungen nebeneinander in einem Rahmen */
function drawStack(sheet: Sheet, { x, y, w, h }: Hole) {
  sheet.box(x, y, w, h, 2, "#4b5260");
  for (const left of [0.05, 0.53]) {
    sheet.box(x + w * left, y + h * 0.14, w * 0.42, h * 0.72, 1, DARK);
    sheet.box(x + w * (left + 0.07), y + h * 0.56, w * 0.28, h * 0.12, 1, "#6b7280");
  }
}

/** Wo die Nummer eines Anschlusses steht: über ihm, in der unteren Reihe darunter */
interface Mark {
  text: string;
  hole: Hole;
  low: boolean;
  x: number;
  /** obere Kante der Schrift */
  y: number;
}
function marksOf(sheet: Sheet, group: HoleGroup, size: number): Mark[] {
  const line = group.holes.reduce((sum, b) => sum + b.y + b.h / 2, 0) / group.holes.length;
  return group.holes.map((share, index) => {
    const hole = sheet.at(share);
    const low = group.rows === 2 && share.y + share.h / 2 > line;
    const away = group.kind === "kupfer" ? hole.h * 0.2 + 4 : 13;
    return {
      text: String(index + 1),
      hole,
      low,
      x: hole.x + hole.w / 2,
      y: low ? hole.y + hole.h + away : hole.y - away - size,
    };
  });
}

function drawBody(sheet: Sheet, fill: string) {
  const { c, w, h } = sheet;
  sheet.box(0, 0, w, h, 8, fill);
  const shade = c.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, "#ffffff1c");
  shade.addColorStop(0.12, "#ffffff08");
  shade.addColorStop(1, "#00000030");
  sheet.box(0, 0, w, h, 8, shade);
  c.strokeStyle = "#0007";
  c.lineWidth = 3;
  c.beginPath();
  c.roundRect(1.5, 1.5, w - 3, h - 3, 7);
  c.stroke();
}

function drawExtras(
  sheet: Sheet,
  { vents, labels, single }: Extras,
  marks: readonly Mark[],
  size: number,
) {
  // Lüftungsreihen, die unter den Nummern lägen, ganz weglassen statt sie zu durchlöchern
  const covered = new Map<number, number>();
  for (const vent of vents) {
    const { x, y, w, h } = sheet.at(vent);
    const hit = marks.some(
      (mark) =>
        x < mark.x + size * 0.6 &&
        x + w > mark.x - size * 0.6 &&
        y < mark.y + size - 2 &&
        y + h > mark.y + 2,
    );
    covered.set(vent.y, (covered.get(vent.y) ?? 0) + (hit ? 1 : 0));
  }
  for (const vent of vents.filter((entry) => (covered.get(entry.y) ?? 0) < 3)) {
    const { x, y, w, h } = sheet.at(vent);
    sheet.box(x, y, w, h, Math.min(w, h) * 0.25, "#101216");
  }
  // Rechts oben steht der Name
  for (const label of labels.filter((entry) => entry.x + entry.w < 0.85 || entry.y > 0.3)) {
    const { x, y, w, h } = sheet.at(label);
    sheet.box(x, y, w, h, 3, label.color);
  }
  for (const hole of single.map(sheet.at)) {
    const { x, y, w, h } = hole;
    sheet.box(x - 5, y - 6, w + 10, h + 12, 3, "#c9cdd4");
    if (w / h < 1.55) {
      drawJack(sheet, hole, false);
    } else {
      sheet.box(x, y, w, h, 2, DARK);
      sheet.box(x + 5, y + h * 0.42, w - 10, h * 0.22, 1, "#5c6472");
    }
  }
}

function drawGroup(sheet: Sheet, front: Pixels, group: HoleGroup, marks: readonly Mark[]) {
  const copper = group.kind === "kupfer";
  for (const block of blocksOf(group.holes)) {
    const { x, y, w, h } = sheet.at(around(block));
    const color = plateColor(front, block);
    const pad = copper ? middle(block.map((hole) => hole.h)) * sheet.h * 0.2 : 7;
    if (!copper) {
      sheet.box(x - 11, y - pad - 4, w + 22, h + pad * 2 + 8, 5, "#1d2026");
    }
    sheet.box(x - 7, y - pad, w + 14, h + pad * 2, 4, color ?? (copper ? "#6d737e" : "#8b919c"));
  }
  for (const { hole, low } of marks) {
    if (group.kind === "strom" || group.plug) {
      drawPlug(sheet, group, hole);
    } else if (copper) {
      const { x, y, w, h } = hole;
      const lamp = low ? y + h + 2 : y - h * 0.13 - 1;
      drawJack(sheet, hole, low);
      sheet.box(x + w * 0.02, lamp, w * 0.18, h * 0.12, 1, GREEN);
      sheet.box(x + w * 0.8, lamp, w * 0.18, h * 0.12, 1, ORANGE);
    } else if (group.kind === "stacking") {
      drawStack(sheet, hole);
    } else {
      drawCage(sheet, hole);
    }
  }
}

/** Name und Lämpchen rechts oben, wenn dort nichts sitzt */
function drawName(sheet: Sheet, name: string, unit: number, taken: readonly Hole[], ink: string) {
  const { c, w, h } = sheet;
  const size = Math.max(16, unit * 0.13);
  c.font = `700 ${size}px system-ui, sans-serif`;
  const wide = c.measureText(name).width;
  const free = (left: number, down: number) =>
    // Über den Anschlüssen steht noch ihre Nummer
    !taken.some((hole) => (hole.x + hole.w) * w > left && hole.y * h - size * 1.6 < down);
  if (wide > w * 0.3 || !free(w - 24 - wide, size + 26)) {
    return;
  }
  c.fillStyle = ink;
  c.textAlign = "right";
  c.textBaseline = "top";
  c.fillText(name, w - 18, 11);
  if (free(w - 96, size + 60)) {
    [ink, GREEN, GREEN].forEach((color, index) =>
      sheet.dot(w - 26 - index * 20, size + 25, 5, color),
    );
  }
}

function drawPorts(front: Pixels, groups: readonly HoleGroup[], name: string, units: number) {
  const sheet = new Sheet(PIXELS_MAX, Math.round((PIXELS_MAX * front.height) / front.width));
  const unit = sheet.h / units;
  const size = Math.max(12, Math.min(16, unit * 0.1));
  const { fill, dark } = bodyColor(front);
  const ink = dark ? "#eef1f6" : "#14213d";
  const extras = findExtras(front, units, groups);
  const marks = groups.map((group) => marksOf(sheet, group, size));
  drawBody(sheet, fill);
  drawExtras(sheet, extras, marks.flat(), size);
  groups.forEach((group, index) => drawGroup(sheet, front, group, marks[index]!));
  sheet.c.fillStyle = ink;
  sheet.c.font = `600 ${size}px system-ui, sans-serif`;
  sheet.c.textAlign = "center";
  sheet.c.textBaseline = "top";
  marks.flat().forEach((mark) => sheet.c.fillText(mark.text, mark.x, mark.y));
  const taken = [...groups.flatMap((group) => group.holes), ...extras.single, ...extras.vents];
  drawName(sheet, name, unit, taken, ink);
  return sheet.pixels();
}

/** Zugewiesene Steckdosen und Buchsen stehen sauber in ihrer Form über dem nachgezeichneten Foto */
function drawTraced(front: Pixels, groups: readonly HoleGroup[]) {
  const flat = trace(front);
  const known = groups.filter((group) => group.kind === "strom" || group.plug);
  if (known.length === 0) {
    return flat;
  }
  const sheet = new Sheet(flat.width, flat.height);
  sheet.c.putImageData(
    new ImageData(new Uint8ClampedArray(flat.data), flat.width, flat.height),
    0,
    0,
  );
  known.forEach((group) => group.holes.forEach((hole) => drawPlug(sheet, group, sheet.at(hole))));
  return sheet.pixels();
}

/** Mit Reihen von Netzwerkanschlüssen entsteht eine Zeichnung daraus. Alles andere (USV, Server)
 * erkennt man an seiner Form, deshalb wird dort das Foto flächig nachgezeichnet. */
export function drawFront(
  front: Pixels,
  groups: readonly HoleGroup[],
  name: string,
  units: number,
): Pixels {
  const rows = groups.some((group) => group.kind !== "strom" && group.holes.length >= ROW_MIN);
  return rows ? drawPorts(front, groups, name, units) : drawTraced(front, groups);
}
