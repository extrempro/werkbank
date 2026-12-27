import type { FgPolicy, FgSection } from "./api";

/* Gliederung und Texte der Policy-Liste, ohne Oberfläche (testbar). */

export type PolicyView = "gruppe" | "paare" | "keine";

/** Ein Block der Liste: eine Sequence Group oder ein Interface-Paar. */
export interface PolicyBlock {
  key: string;
  title: string;
  info: string;
  rows: FgPolicy[];
}

export function selectionKey(row: { device: string; id: number }): string {
  return `${row.device}:${row.id}`;
}

export function actionText(action: string): string {
  if (action === "accept") {
    return "Erlaubt";
  }
  return action === "deny" ? "Gesperrt" : action === "ipsec" ? "IPsec" : action;
}

/** Profile, die wirklich etwas prüfen („no-inspection“ steht in jeder Policy ohne Profile). */
export function protection(row: Pick<FgPolicy, "profiles">): string[] {
  return Object.entries(row.profiles)
    .filter(([key, value]) => key !== "ssl" || value !== "no-inspection")
    .map(([key]) => key);
}

function count(number: number): string {
  return number === 1 ? "1 Policy" : `${number} Policies`;
}

/**
 * Policies nach den Abschnitten des Geräts. Ein Abschnitt endet, wo die nächste Gruppe beginnt:
 * Kommt ein Name mehrfach vor, bleiben die Abschnitte getrennt, sonst stimmte die Reihenfolge
 * nicht mehr. Abschnitte ohne Treffer der Suche entfallen.
 */
export function bySection(
  rows: readonly FgPolicy[],
  sections: readonly FgSection[],
): PolicyBlock[] {
  return sections.flatMap((section) => {
    const own = rows.filter((row) => row.position >= section.first && row.position <= section.last);
    if (own.length === 0) {
      return [];
    }
    const size = section.last - section.first + 1;
    const same = sections.filter((other) => section.name && other.name === section.name);
    const info = [
      own.length < size ? `${own.length} von ${count(size)}` : count(size),
      size === 1 ? `Pos. ${section.first}` : `Pos. ${section.first} bis ${section.last}`,
      same.length > 1 && `Abschnitt ${same.indexOf(section) + 1} von ${same.length}`,
    ].filter(Boolean);
    return [
      {
        key: `gruppe|${section.first}`,
        title: section.name || "Ohne Gruppe",
        info: info.join(" · "),
        rows: own,
      },
    ];
  });
}

export function byPair(rows: readonly FgPolicy[]): PolicyBlock[] {
  const pairs = new Map<string, FgPolicy[]>();
  for (const row of rows) {
    const own = pairs.get(row.pair);
    if (own) {
      own.push(row);
    } else {
      pairs.set(row.pair, [row]);
    }
  }
  return [...pairs].map(([pair, own]) => ({
    key: `paar|${pair}`,
    title: pair,
    info: count(own.length),
    rows: own,
  }));
}
