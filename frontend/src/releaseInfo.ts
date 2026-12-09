/**
 * Kleine Angaben zu den Neuigkeiten, die überall gebraucht werden (Kontomenü, Rückmeldungen,
 * „Was ist neu“). Die Texte selbst stehen in release-notes.ts und werden erst auf der Seite
 * „Neuigkeiten“ geladen, damit sie nicht jede Seite größer machen.
 */

declare const __APP_VERSION__: string;

/** Laufende Version (aus package.json; die oberste Version in release-notes.ts ist dieselbe). */
export const CURRENT_VERSION: string = __APP_VERSION__;

const SEEN_KEY = "werkbank-neuigkeiten-gesehen";

/** Zuletzt geöffnete Version der Neuigkeiten, null, wenn noch nie. */
export function lastSeenRelease(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

/** true, wenn die Person die Neuigkeiten der aktuellen Version noch nicht geöffnet hat. */
export function hasUnseenRelease(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) !== CURRENT_VERSION;
  } catch {
    return false;
  }
}

export function markReleaseSeen(): void {
  try {
    window.localStorage.setItem(SEEN_KEY, CURRENT_VERSION);
  } catch {
    // Speicher gesperrt: Der Hinweis „neu“ bleibt dann stehen.
  }
}

function parts(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

/** Vergleich nach SemVer (nur Zahlen): negativ, wenn a älter ist als b. */
export function compareVersions(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

/** Läuft diese Version schon (ist sie höchstens so neu wie die laufende)? */
export function isReleased(version: string): boolean {
  return compareVersions(version, CURRENT_VERSION) <= 0;
}
