import { readView, saveView } from "../views";

/** Zuletzt gewählte Abteilungen, für alle Masken gemeinsam und je Person am Konto */
export const RECENT_DEPARTMENTS = "werkbank-abteilung-zuletzt";

/** So viele stehen oben in der Auswahl */
export const RECENT_SHOWN = 3;
/** Ein paar mehr gemerkt: Gibt es eine Abteilung nicht mehr, rückt die nächste nach */
const RECENT_KEPT = 6;

/** Kennungen der zuletzt gewählten Einträge, neueste zuerst; Unlesbares zählt nicht. */
export function recentChoices(key: string): number[] {
  return (readView(key) ?? "")
    .split(",")
    .filter((part) => /^[1-9]\d{0,9}$/.test(part))
    .map(Number)
    .slice(0, RECENT_KEPT);
}

export function rememberChoice(key: string, id: number): void {
  const ids = [id, ...recentChoices(key).filter((other) => other !== id)];
  saveView(key, ids.slice(0, RECENT_KEPT).join(","));
}
