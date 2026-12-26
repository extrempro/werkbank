import type { Poe, PoeStandard, Port } from "./api";

/** „gemischt“: je Anschluss verschieden, die Gruppe lässt es dann, wie es ist */
export type PoeChoice = Poe | "gemischt";

export const PATCH = "patchfeld";

export const STANDARDS: Record<PoeStandard, string> = {
  "": "ohne Angabe",
  af: "PoE, bis 15 W (802.3af)",
  at: "PoE+, bis 30 W (802.3at)",
  bt: "PoE++, bis 90 W (802.3bt)",
};
const SHORT: Record<PoeStandard, string> = {
  "": "PoE",
  af: "PoE (af)",
  at: "PoE+ (at)",
  bt: "PoE++ (bt)",
};

/** Strom übers Kabel gibt es nicht an LWL- und Stromanschlüssen. */
export const canHavePoe = (portKind: string) => portKind !== "lwl" && portKind !== "strom";

/** Zur Wahl je Gerät: Ein Patchfeld liefert nichts, die Angabe gilt dort dem Gerät dahinter. */
export const poeChoices = (deviceKind: string): [Poe, string][] =>
  deviceKind === PATCH
    ? [
        ["", "nein"],
        ["braucht", "Gerät dahinter braucht PoE"],
      ]
    : [
        ["", "nein"],
        ["liefert", "liefert PoE"],
        ["braucht", "braucht PoE"],
      ];

/** „liefert PoE+ (at)“; leer ohne PoE */
export const poeText = ({ poe, poe_standard }: Pick<Port, "poe" | "poe_standard">) =>
  poe ? `${poe} ${SHORT[poe_standard]}` : "";

/** „1-24, 40“ */
export function numbersText(numbers: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const number of numbers) {
    const last = ranges.at(-1);
    if (last && last[1] === number - 1) {
      last[1] = number;
    } else {
      ranges.push([number, number]);
    }
  }
  return ranges.map(([from, to]) => (from === to ? String(from) : `${from}-${to}`)).join(", ");
}

/** Ist das eine Liste von Nummern bis `count`, z. B. „1-24, 40“? Leer heißt alle. */
export function numbersValid(text: string, count: number): boolean {
  return (
    text.trim() === "" ||
    text.split(",").every((part) => {
      const found = /^\s*(\d{1,2})(?:\s*(?:-|bis)\s*(\d{1,2}))?\s*$/.exec(part);
      const from = Number(found?.[1]);
      const to = Number(found?.[2] ?? found?.[1]);
      return found !== null && from >= 1 && from <= to && to <= count;
    })
  );
}

/** Je Angabe die Nummern, z. B. „liefert PoE+ (at) an 1-24“; gilt sie für alle, ohne Nummern. */
export function poeSummary(ports: readonly Port[]): string {
  const byText = new Map<string, number[]>();
  for (const port of ports) {
    const text = poeText(port);
    if (text) {
      byText.set(text, [...(byText.get(text) ?? []), port.number]);
    }
  }
  return [...byText]
    .map(([text, numbers]) =>
      numbers.length === ports.length ? text : `${text} an ${numbersText(numbers)}`,
    )
    .join("; ");
}

/** PoE einer vorhandenen Gruppe für die Maske */
export function groupPoe(ports: readonly Port[]): {
  role: PoeChoice;
  standard: PoeStandard;
  ports: string;
} {
  const some = ports.filter((port) => port.poe);
  const [first] = some;
  if (!first) {
    return { role: "", standard: "", ports: "" };
  }
  if (some.some((port) => poeText(port) !== poeText(first))) {
    return { role: "gemischt", standard: "", ports: "" };
  }
  return {
    role: first.poe,
    standard: first.poe_standard,
    ports: some.length === ports.length ? "" : numbersText(some.map((port) => port.number)),
  };
}

/** Gesperrt wird nichts: Ein Injektor dazwischen ist erlaubt. */
export const POE_WAY_OUT = "Das geht nur mit einem Injektor dazwischen.";
