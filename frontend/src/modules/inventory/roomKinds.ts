/**
 * Arten von Räumen. Immer über `isTech` fragen und nie, ob eine Art eingetragen ist: Ein Flur hat
 * eine Art, ist aber kein Technikraum.
 */

/** Serverraum oder Etagenverteiler; nur dort stehen Racks */
export const isTech = (kind: string | null | undefined): boolean =>
  kind === "serverraum" || kind === "verteiler";

export const isHallway = (kind: string | null | undefined): boolean => kind === "flur";

/** „Raum 2.14“, aber „Flur 2“ und nicht „Raum Flur 2“ */
export const roomTitle = (name: string): string =>
  /^flur( |$)/i.test(name) ? name : `Raum ${name}`;

/** Flure zuunterst: Kleine Räume darin bleiben zu sehen und anzuklicken */
export const hallwaysFirst = <T extends { kind: string }>(rooms: readonly T[]): T[] =>
  [...rooms].sort((a, b) => Number(isHallway(b.kind)) - Number(isHallway(a.kind)));
