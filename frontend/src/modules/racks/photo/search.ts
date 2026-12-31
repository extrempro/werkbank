/** Was die Werkbank auf dem Foto von selbst findet, und das Einrasten beim Klick */
import type { Side } from "../api";
import type { PortForm } from "../plugs";
import { findPorts, inOrder, type Hole, type HoleGroup } from "./holes";
import { findInlets } from "./inlets";
import { middle, NARROW, ratioOf, type Corners, type Pixels, type Point } from "./pixels";

/** Bei diesen Arten nach Netzwerkanschlüssen suchen: Gitter und Laufwerke sehen ihnen zu ähnlich */
const WITH_PORTS = ["switch", "router", "firewall", "patchfeld"];

/** Anschlüsse auf dem Bild, während sie bearbeitet werden */
export interface Block extends HoleGroup {
  id: number;
  /** Die Art ist geraten und muss bestätigt werden */
  check?: boolean;
  /** gezogener Rahmen: Damit lässt sich die Anzahl noch ändern */
  frame?: Hole;
  /** einzelne Öffnungen vor dem Zusammenfassen zu Paaren */
  openings?: Hole[];
}
let last = 0;
export function blockWith(group: HoleGroup & Pick<Block, "check" | "frame">): Block {
  last += 1;
  return { ...group, id: last };
}

export const holds = (hole: Hole, [x, y]: Point) =>
  x >= hole.x && x <= hole.x + hole.w && y >= hole.y && y <= hole.y + hole.h;
const centerOf = (hole: Hole): Point => [hole.x + hole.w / 2, hole.y + hole.h / 2];

/** Stacking-Buchsen haben zwei Öffnungen dicht nebeneinander: Je zwei sind ein Anschluss.
 * null: So sitzen sie hier nicht. */
export function pairsOf(holes: readonly Hole[]): Hole[] | null {
  const line = [...holes].sort((a, b) => a.x - b.x);
  if (line.length < 4 || line.length % 2 === 1) {
    return null;
  }
  const inPairs = line.slice(1).every((hole, index) => {
    const before = line[index]!;
    const gap = (hole.x - before.x - before.w) / line[0]!.w;
    return index % 2 === 0 ? gap <= 0.25 : gap >= 0.4;
  });
  return inPairs
    ? line.flatMap((hole, index) => {
        const next = line[index + 1];
        return index % 2 === 0 && next ? [{ ...hole, w: next.x + next.w - hole.x }] : [];
      })
    : null;
}

/** Passt die Front zur Größe ihrer Anschlüsse? Bei schmalen Geräten sagt die Form allein zu wenig:
 * Ein Feld mit Anschlüssen oder die Front samt Oberseite sieht ebenso aus. Eine Netzwerkbuchse und
 * ein Schacht für LWL sind etwa 14 mm breit, eine Höheneinheit gut dreimal so viel. */
export function fitsPorts(corners: Corners, units: number, blocks: readonly HoleGroup[]) {
  const ratio = ratioOf(corners) * units;
  if (ratio >= NARROW * 0.96) {
    return true;
  }
  const holes = blocks
    .filter(({ kind }) => kind === "kupfer" || kind === "lwl")
    .flatMap((block) => block.holes);
  const share = 1 / (ratio * middle(holes.map((hole) => hole.w)));
  return holes.length >= 4 && share > 2.4 && share < 4;
}

/** Stromeingänge nur hinten: Vorn hält die Suche zu leicht anderes dafür. Welche Art eine Öffnung
 * hinten hat, ist am Bild nicht sicher zu sehen, deshalb fragt die Werkbank dort nach. */
export function searchPorts(front: Pixels, units: number, side: Side, deviceKind: string): Block[] {
  const back = side === "hinten";
  const inlets = back ? findInlets(front, units) : [];
  const groups = WITH_PORTS.includes(deviceKind) ? findPorts(front, units) : [];
  const network = groups.flatMap((group) => {
    const holes = group.holes.filter(
      (hole) => !inlets.some((inlet) => holds(inlet, centerOf(hole))),
    );
    if (holes.length < 2) {
      return [];
    }
    const pairs = back && group.rows === 1 ? pairsOf(holes) : null;
    return [
      pairs
        ? blockWith({ ...group, kind: "stacking", holes: pairs, check: true })
        : blockWith({ ...group, holes, check: back }),
    ];
  });
  const power = { kind: "strom", plug: "C14", rows: 1, order: "wechsel" } as const;
  return inlets.length > 0
    ? [...network, blockWith({ ...power, holes: inOrder(inlets, "wechsel") })]
    : network;
}

/** Zusammenhängende dunkle Fläche um einen Bildpunkt */
function openingAt({ data, width: w, height: h }: Pixels, cx: number, cy: number, level: number) {
  const dark = (at: number) =>
    0.3 * data[at * 4]! + 0.59 * data[at * 4 + 1]! + 0.11 * data[at * 4 + 2]! <= level;
  const seen = new Set<number>();
  const stack: number[] = [];
  const visit = (x: number, y: number) => {
    const at = y * w + x;
    if (x >= 0 && y >= 0 && x < w && y < h && !seen.has(at) && dark(at)) {
      seen.add(at);
      stack.push(at);
    }
  };
  for (let y = cy - 3; y <= cy + 3; y += 1) {
    for (let x = cx - 3; x <= cx + 3; x += 1) {
      visit(x, y);
    }
  }
  let [x0, x1, y0, y1] = [w, 0, h, 0];
  // Größer ist kein Anschluss, sondern das Gehäuse
  while (stack.length > 0 && seen.size < 60_000) {
    const at = stack.pop()!;
    const x = at % w;
    const y = (at - x) / w;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Höhe einer Höheneinheit in Millimetern */
const UNIT_MM = 44.45;
/** Höheneinheiten, die das Bild wirklich zeigt. Ein ganzes Bild oder eine senkrechte Leiste hat
 * eine andere Form als eine Front dieser Höhe; dann zählt die übliche Breite. */
export function shownUnits({ width, height }: Pixels, units: number) {
  const near = (width / height) * units;
  if (near > 6 && near < 16) {
    return units;
  }
  const mm = height > width * 1.5 ? width / 50 : width / 440;
  return height / mm / UNIT_MM;
}

/** Klick auf einen Anschluss: die passende dunkle Öffnung dort, sonst ein Rahmen üblicher Größe */
export function snap(front: Pixels, units: number, point: Point, form: PortForm): Hole {
  if (form.plug === "C14") {
    const inlet = findInlets(front, units).find((hole) => holds(hole, point));
    if (inlet) {
      return inlet;
    }
  }
  const { width, height } = front;
  const mm = height / units / UNIT_MM;
  const [wide, high] = form.size;
  const fits = (w: number, h: number, sizeW: number, sizeH: number) =>
    w > sizeW * 0.6 && w < sizeW * 1.35 && h > sizeH * 0.55 && h < sizeH * 1.4;
  const [cx, cy] = [Math.round(point[0] * width), Math.round(point[1] * height)];
  for (const level of [115, 95, 80, 65, 50, 35]) {
    const { x, y, w, h } = openingAt(front, cx, cy, level);
    // Steckdosen und Buchsen für LWL sitzen auch hochkant
    if (
      fits(w / mm, h / mm, wide, high) ||
      (form.plug !== "" && fits(w / mm, h / mm, high, wide))
    ) {
      return { x: x / width, y: y / height, w: w / width, h: h / height };
    }
  }
  const [w, h] = [(wide * mm) / width, (high * mm) / height];
  const inside = (start: number, size: number) =>
    Math.min(Math.max(0, start), Math.max(0, 1 - size));
  return { x: inside(point[0] - w / 2, w), y: inside(point[1] - h / 2, h), w, h };
}

/** Rahmen um viele gleiche Anschlüsse: Reihen und Anzahl aus der üblichen Größe geschätzt */
export function guessCount(front: Pixels, units: number, frame: Hole, form: PortForm) {
  const mm = front.height / units / UNIT_MM;
  const [wide, high] = [(frame.w * front.width) / mm, (frame.h * front.height) / mm];
  const rows = form.kind !== "strom" && high > form.size[1] * 1.6 ? 2 : 1;
  // Senkrechte Leisten: Die Anschlüsse sitzen untereinander
  const length = high > wide * 1.5 ? high : wide;
  const each = Math.max(1, Math.round(length / (form.size[0] * 1.08)));
  return { rows, count: Math.min(48, each) * rows };
}
