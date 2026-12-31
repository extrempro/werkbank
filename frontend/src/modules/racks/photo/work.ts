/** Der Stand im Fotofenster: gelesenes Bild, Zuschnitt, Darstellung und Anschlüsse darauf */
import type { SmallImage } from "../../../components/resizeImage";
import type { Side } from "../api";
import { drawFront } from "./drawFront";
import { findFront } from "./front";
import type { HoleGroup } from "./holes";
import { cut, encodePixels, isFront, readPixels, shrink, startCorners } from "./image";
import { PIXELS_MAX, wholeOf, type Corners, type Pixels } from "./pixels";
import { blockWith, fitsPorts, searchPorts, type Block } from "./search";

export const TYPES = ["image/png", "image/jpeg", "image/webp"];
const FILE_MAX = 20 * 1024 * 1024;
/** Grenze des Servers für das fertige Bild */
const UPLOAD_MAX = 1024 * 1024;
const PIXELS_MIN = 20;

export type Look = "foto" | "zeichnung";
export interface Work {
  /** Name der Datei; null: das gespeicherte Foto, es ist schon zugeschnitten */
  file: string | null;
  pixels: Pixels;
  corners: Corners;
  /** ganzes Bild statt der Front */
  whole: boolean;
  /** erkannte Ecken; null: nichts gefunden */
  found: Corners | null;
  sure: boolean;
  /** zugeschnitten; `cutAt` sagt, aus welcher Wahl */
  front: Pixels;
  cutAt: Corners | "ganz";
  look: Look;
  units: number;
  /** steht auf der Zeichnung */
  name: string;
  blocks: Block[];
}
/** Was das Fenster über das Modell weiß */
export interface About {
  side: Side;
  units: number;
  name: string;
  deviceKind: string;
}

/** Text für den Nutzer, warum das Bild nicht geht */
export class Unfit extends Error {}

const frontOf = ({
  pixels,
  corners,
  whole,
  units,
}: Pick<Work, "pixels" | "corners" | "whole" | "units">) =>
  whole ? shrink(pixels, PIXELS_MAX) : cut(pixels, corners, units);

/** Datei lesen, Front suchen und bei sicherem Fund gleich die Anschlüsse */
export async function readWork(
  file: File,
  { side, units, name, deviceKind }: About,
): Promise<Work> {
  if (!TYPES.includes(file.type)) {
    throw new Unfit("Das geht nur mit PNG, JPEG oder WebP.");
  }
  if (file.size > FILE_MAX) {
    throw new Unfit("Die Datei ist größer als 20 MB.");
  }
  const pixels = await readPixels(file);
  if (Math.min(pixels.width, pixels.height) < PIXELS_MIN) {
    throw new Unfit("Das Bild ist zu klein oder zu schmal.");
  }
  // Hochkant: eine senkrechte Leiste. Sie hat keine Front über die Rackbreite
  const upright = pixels.height > pixels.width * 1.5;
  const tight = isFront(pixels, units);
  const found = tight || upright ? null : findFront(pixels, units);
  const corners = tight ? wholeOf(pixels) : (found?.corners ?? startCorners(pixels, units));
  const front = frontOf({ pixels, corners, whole: upright, units });
  const blocks =
    !upright && (tight || found?.sure) ? searchPorts(front, units, side, deviceKind) : [];
  const sure =
    tight || upright || (found !== null && found.sure && fitsPorts(corners, units, blocks));
  return {
    file: file.name,
    pixels,
    corners,
    whole: upright,
    found: tight ? corners : (found?.corners ?? null),
    sure,
    front,
    cutAt: upright ? "ganz" : corners,
    look: "foto",
    units,
    name,
    blocks: sure ? blocks : [],
  };
}

/** Das gespeicherte Foto wieder öffnen, um seine Anschlüsse zu ändern */
export async function savedWork(
  url: string,
  groups: readonly HoleGroup[],
  { units, name }: About,
): Promise<Work> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Unfit("Das gespeicherte Foto lässt sich nicht laden. Versuch es später noch einmal.");
  }
  const pixels = await readPixels(await response.blob());
  return {
    file: null,
    pixels,
    corners: wholeOf(pixels),
    whole: true,
    found: null,
    sure: true,
    front: pixels,
    cutAt: "ganz",
    look: "foto",
    units,
    name,
    blocks: groups.map(blockWith),
  };
}

/** Passt der Zuschnitt noch zur Wahl der Ecken? */
export const isCut = ({ whole, corners, cutAt }: Work) => cutAt === (whole ? "ganz" : corners);

/** Zuschneiden und die Anschlüsse suchen. Ist beides schon geschehen, bleibt alles; bei einem
 * unsicheren Fund fehlt die Suche noch, auch wenn die Ecken stimmten. */
export function recut(work: Work, { side, deviceKind }: About): Work {
  if (work.sure && isCut(work)) {
    return work;
  }
  const front = frontOf(work);
  return {
    ...work,
    sure: true,
    front,
    cutAt: work.whole ? "ganz" : work.corners,
    blocks: work.whole ? [] : searchPorts(front, work.units, side, deviceKind),
  };
}

/** Nach neuer Größe oder neuem Namen des Modells. Die Anschlüsse bleiben: Ihre Lage ist ein Anteil
 * des Bildes, und der Ausschnitt ist derselbe. */
export function refitted(work: Work, units: number, name: string): Work {
  const next = { ...work, units, name };
  return work.file === null ? next : { ...next, front: frontOf(next) };
}
export const isOutdated = (work: Work, units: number, name: string) =>
  work.file !== null &&
  ((!work.whole && work.units !== units) || (work.look === "zeichnung" && work.name !== name));

export const drawingOf = ({ front, blocks, name, units }: Work) =>
  drawFront(front, blocks, name, units);

/** Fertiges Bild zum Speichern, geprüft, bevor es zum Server geht */
export async function imageOf(work: Work): Promise<SmallImage> {
  const image = await encodePixels(work.look === "zeichnung" ? drawingOf(work) : work.front);
  if (image.data.size > UPLOAD_MAX) {
    throw new Unfit("Das Bild ist auch verkleinert noch größer als 1 MB.");
  }
  if (Math.min(image.width, image.height) < PIXELS_MIN) {
    throw new Unfit("Das Bild ist zu klein oder zu schmal.");
  }
  return image;
}
export const problemText = (problem: unknown) =>
  problem instanceof Unfit ? problem.message : "Das Bild lässt sich nicht lesen.";
/** Erst die Meldung zeichnen lassen: Das Rechnen hält die Seite an */
export const soon = () => new Promise((resolve) => window.setTimeout(resolve, 30));
