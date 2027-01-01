import type { Cassette, Connection } from "./api";
import type { PickDef } from "./GroupedList";

/** Fasertyp an LWL: Singlemode und Multimode dürfen sich auf einem Weg nicht treffen */
export const FIBERS = [
  { value: "os2", label: "Singlemode OS2" },
  { value: "os1", label: "Singlemode OS1" },
  { value: "om5", label: "Multimode OM5" },
  { value: "om4", label: "Multimode OM4" },
  { value: "om3", label: "Multimode OM3" },
  { value: "om2", label: "Multimode OM2" },
  { value: "om1", label: "Multimode OM1" },
] as const;

export const FIBER_PARAM = "faser";
const MODES = [
  { value: "single", label: "Singlemode" },
  { value: "multi", label: "Multimode" },
  { value: "gemischt", label: "Passt nicht zusammen" },
  { value: "offen", label: "nicht angegeben" },
];

/** „Singlemode OS2“; leer: nicht angegeben */
export const fiberText = (fiber: string) =>
  FIBERS.find((entry) => entry.value === fiber)?.label ?? "";
const modeOf = (fiber: string) =>
  fiber.startsWith("os") ? "single" : fiber.startsWith("om") ? "multi" : "";

/** Farbe und Strich eines Kabels (styles.css, „Kabelarten“). Bei LWL zählt der Fasertyp; treffen
 *  sich auf einem Weg beide, gilt die Farbe für „nicht angegeben“. */
export function lookOf(kind: string, ...fibers: readonly string[]) {
  const modes = new Set(kind === "lwl" ? fibers.map(modeOf).filter(Boolean) : []);
  return { "data-art": kind, "data-faser": modes.size === 1 ? [...modes][0] : undefined };
}

/** Arten in der Zeichnung und in 3D, je mit eigener Farbe; alle eigenen Arten teilen sich eine */
export const ART_NAMES: Record<string, string> = {
  kupfer: "Kupfer",
  "lwl-single": "Singlemode",
  "lwl-multi": "Multimode",
  lwl: "LWL ohne Angabe",
  strom: "Strom",
  eigene: "andere Arten",
};
export function artOf(kind: string, fiber = ""): string {
  const mode = kind === "lwl" ? modeOf(fiber) : "";
  return mode ? `lwl-${mode}` : ["kupfer", "lwl", "strom"].includes(kind) ? kind : "eigene";
}
/** Attribute für die Gestaltung zu einer Art aus `artOf` */
export function artLook(art: string) {
  const [kind, mode] = art.split("-");
  return { "data-art": kind, "data-faser": mode };
}

/** Eine Kassette nennt ihren Fasertyp vorn im Schlüssel, „om4-lc-lc“ */
export const fiberOfCassette = ({ kind, cable }: Pick<Cassette, "kind" | "cable">) =>
  kind === "lwl" ? cable.slice(0, 3) : "";

/** Treffen sich auf diesem Weg Single- und Multimode? */
export const isMixed = (fibers: readonly string[]) =>
  new Set(fibers.map(modeOf).filter(Boolean)).size > 1;

/** Warnung zu einem Weg; leer: passt, oder es ist zu wenig angegeben */
export function fiberHint(fibers: readonly string[]): string {
  const known = [...new Set(fibers.map(fiberText).filter(Boolean))];
  return isMixed(fibers)
    ? `Auf diesem Weg treffen sich ${known.join(" und ")}. So kommt meist kein Link zustande; nimm überall denselben Fasertyp.`
    : "";
}

/** Was auf dem Weg angegeben ist, kurz: „Singlemode OS2“, „Multimode OM3, OM4“ */
export function fibersText(fibers: readonly string[]): string {
  const known = FIBERS.filter(({ value }) => fibers.includes(value));
  if (isMixed(fibers)) {
    return known.map(({ label }) => label).join(" und ");
  }
  return known
    .map(({ label, value }, index) => (index > 0 ? value.toUpperCase() : label))
    .join(", ");
}

/** Fasertyp je Kabel und fester Leitung eines LWL-Wegs; leer, wo keiner angegeben ist */
export const fibersOf = ({ kind, stops }: Connection): string[] =>
  kind === "lwl"
    ? stops.flatMap(({ via }) => (via && via.type !== "leitung" ? [via.fiber] : []))
    : [];

const passes = (fibers: readonly string[], value: string) =>
  value === "gemischt"
    ? isMixed(fibers)
    : fibers.some((fiber) => (modeOf(fiber) || "offen") === value);

/** Filter „Fasertyp“; zur Wahl steht, was vorkommt. `of` liefert bei allem außer LWL nichts. */
export const fiberPick = <T>(
  rows: readonly T[],
  of: (row: T) => readonly string[],
): PickDef<T> => ({
  param: FIBER_PARAM,
  label: "Fasertyp",
  options: MODES.filter(({ value }) => rows.some((row) => passes(of(row), value))),
  test: (row, value) => passes(of(row), value),
});
