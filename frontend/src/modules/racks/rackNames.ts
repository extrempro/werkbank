/** Gerätenamen an den Racks: zeigen oder nicht und wie lange Namen kürzer werden. */
import { useSyncExternalStore } from "react";
import { readView, saveView } from "../../views";

const KEY = "werkbank-rack-namen";
/** Auf dieser Seite gewählt; ohne Speicher gilt die Wahl bis zum Neuladen */
let chosen: boolean | null = null;
// Erst beim Anzeigen gelesen: Der Stand des Kontos kommt nach dem Laden dieser Datei
const shown = () => chosen ?? readView(KEY) !== "aus";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Eine Wahl für „Racks“, „Kabel“ und „3D“ */
export const useNamesShown = () => useSyncExternalStore(subscribe, shown);

export function showNames(next: boolean) {
  chosen = next;
  saveView(KEY, next ? "an" : "aus");
  listeners.forEach((listener) => listener());
}

/** Das Ende unterscheidet die Geräte, darum fehlt bei Platzmangel die Mitte */
export const TAIL = 9;
export const isLong = (name: string) => name.length > TAIL + 3;

/** Neben Schildern wird es schon mit mittellangen Namen eng, ohne erst ab 17 Zeichen */
export const needsRoom = (name: string, tags: number) => name.length > (tags > 0 ? 8 : 16);

export function cutMiddle(name: string, length: number): string {
  if (name.length <= length) {
    return name;
  }
  const tail = Math.max(1, Math.min(TAIL, Math.ceil((length - 1) / 2)));
  return `${name.slice(0, Math.max(1, length - 1 - tail))}…${name.slice(-tail)}`;
}
