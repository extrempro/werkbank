import type { ListedRack, Slot } from "./api";

export interface Gap {
  /** unterste Höheneinheit, in halben Schritten */
  unit: number;
  units: number;
}

/** Sitzt auf Höheneinheiten; die übrigen hängen senkrecht an der Seite */
export type Seated = Slot & { unit: number };
export const seated = (rack: ListedRack): Seated[] =>
  rack.slots.filter((slot): slot is Seated => slot.unit !== null);

/**
 * Freie Plätze am Stück, von unten nach oben. Wie `largest_gap` auf dem Server zählt nur, was vorn
 * und hinten frei ist: Dort passt auch ein Gerät ganzer Tiefe.
 */
export function gapsOf(rack: ListedRack): Gap[] {
  const taken = new Set<number>();
  for (const { unit, units } of seated(rack)) {
    for (let half = unit * 2; half < (unit + units) * 2; half += 1) {
      taken.add(half);
    }
  }
  const gaps: Gap[] = [];
  for (let half = 2; half < rack.units * 2 + 2; half += 1) {
    const last = gaps.at(-1);
    if (taken.has(half)) {
      continue;
    }
    if (last && (last.unit + last.units) * 2 === half) {
      last.units += 0.5;
    } else {
      gaps.push({ unit: half / 2, units: 0.5 });
    }
  }
  return gaps;
}

export const freeOf = (rack: ListedRack) => rack.units - rack.used;

/** Ab so vielen Zeichen zählt die Suche auch Geräte; ein einzelner Buchstabe träfe fast jedes Rack */
const NEEDLE_MIN = 2;

/** Geräte im Rack, deren Name den Suchtext enthält */
export function slotHits(rack: ListedRack, search: string): Slot[] {
  const needle = search.trim().toLocaleLowerCase("de");
  return needle.length < NEEDLE_MIN
    ? []
    : rack.slots.filter((slot) => slot.name.toLocaleLowerCase("de").includes(needle));
}
