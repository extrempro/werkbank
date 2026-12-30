/**
 * Gewählte Ansichten am Konto (`/api/ansichten`): Sortierung und Gruppierung der Listen und die
 * Schalter für Racks, Standorte und Grundrisse. So sehen Listen auf jedem Gerät gleich aus.
 *
 * Gelesen wird immer aus dem Browser (sofort da, auch ohne Netz); nach der Anmeldung holt
 * `loadViews` den Stand des Kontos dorthin. Was sich nicht senden ließ, bleibt vorgemerkt und geht
 * beim nächsten Speichern oder Laden mit. Breiten, Größen und Filter gehören nicht hierher: Breiten
 * hängen am Bildschirm, und gemerkte Filter ließen später unbemerkt Einträge fehlen.
 */

import { getJson, putJson } from "./api";

const BASE = "/api/ansichten";
/** Wem die Ansichten in diesem Browser gehören und welche der Server noch nicht hat */
const NOTE_KEY = "werkbank-ansichten";
/** Länger wartet die Oberfläche beim Start nicht auf den Stand des Kontos */
const WAIT_MS = 1500;
/** Grenze des Servers (core/views.py) */
const VALUE_MAX = 200;

/** Sortierung und Gruppierung heißen immer „…-ansicht“, der Schalter für Stacks hängt daran */
const LIST_KEY = /^werkbank-[a-z0-9-]+-ansicht(-stacks)?$/;
const SWITCH_KEYS: readonly string[] = [
  "werkbank-rack-darstellung",
  "werkbank-rack-namen",
  "werkbank-racks-seite",
  "werkbank-grundriss-plaetze",
  "werkbank-grundriss-nummern",
  "werkbank-grundriss-access-points",
];

export const isViewKey = (key: string) => LIST_KEY.test(key) || SWITCH_KEYS.includes(key);

interface Note {
  konto: string;
  offen: string[];
}

function readNote(): Note | null {
  try {
    const value: unknown = JSON.parse(readView(NOTE_KEY) ?? "null");
    if (value && typeof value === "object") {
      const { konto, offen } = value as { konto?: unknown; offen?: unknown };
      if (typeof konto === "string" && Array.isArray(offen)) {
        return { konto, offen: offen.filter((key) => typeof key === "string" && isViewKey(key)) };
      }
    }
  } catch {
    // unlesbar: wie beim ersten Mal
  }
  return null;
}

/** Gemerkte Ansicht; null: nichts gemerkt oder Speicher gesperrt. */
export function readView(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Speicher gesperrt: gilt nur bis zum Verlassen der Seite
  }
}

const writeNote = (note: Note) => write(NOTE_KEY, JSON.stringify(note));

function localKeys(): string[] {
  try {
    return Object.keys(window.localStorage).filter(isViewKey);
  } catch {
    return [];
  }
}

/** Merkt eine Ansicht im Browser und am Konto. */
export function saveView(key: string, value: string): void {
  write(key, value);
  const note = readNote();
  if (note && isViewKey(key)) {
    writeNote({ ...note, offen: [...new Set([...note.offen, key])] });
    void send();
  }
}

let sending = false;

/** Schickt alles Vorgemerkte, eine Anfrage nach der anderen, damit die letzte Wahl gewinnt. */
async function send(): Promise<void> {
  if (sending) {
    return;
  }
  sending = true;
  try {
    for (let note = readNote(); note && note.offen.length > 0; note = readNote()) {
      const values: Record<string, string> = {};
      for (const key of note.offen) {
        const value = readView(key);
        if (value && value.length <= VALUE_MAX) {
          values[key] = value;
        }
      }
      if (Object.keys(values).length > 0) {
        await putJson(BASE, { werte: values }, { quiet: true });
      }
      const now = readNote();
      if (now?.konto !== note.konto) {
        return;
      }
      const sent = note.offen;
      // Inzwischen noch einmal geändert: bleibt vorgemerkt
      const changed = (key: string) => key in values && readView(key) !== values[key];
      writeNote({ ...now, offen: now.offen.filter((key) => !sent.includes(key) || changed(key)) });
    }
  } catch {
    // Bleibt vorgemerkt bis zum nächsten Speichern oder Laden
  } finally {
    sending = false;
  }
}

async function load(account: string): Promise<void> {
  let note = readNote();
  if (note && note.konto !== account) {
    // Anderes Konto im selben Browser: dessen Ansichten weder zeigen noch übernehmen
    localKeys().forEach((key) => window.localStorage.removeItem(key));
    note = { konto: account, offen: [] };
    writeNote(note);
  }
  const body = await getJson<{ werte?: unknown } | null>(BASE);
  const values = body?.werte;
  if (!values || typeof values !== "object") {
    return;
  }
  const known = Object.entries(values).filter(
    (entry): entry is [string, string] => isViewKey(entry[0]) && typeof entry[1] === "string",
  );
  // Beim ersten Mal kommt ans Konto, was nur dieser Browser weiß; sonst gilt der Stand des Kontos
  const pending =
    readNote()?.offen ?? localKeys().filter((key) => !known.some(([other]) => other === key));
  known.filter(([key]) => !pending.includes(key)).forEach(([key, value]) => write(key, value));
  writeNote({ konto: account, offen: pending });
  void send();
}

/** Holt die Ansichten des Kontos; ohne Antwort geht es nach kurzer Zeit mit denen im Browser weiter. */
export function loadViews(account: string | undefined): Promise<void> {
  if (!account) {
    return Promise.resolve();
  }
  return Promise.race([
    load(account).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, WAIT_MS)),
  ]);
}
