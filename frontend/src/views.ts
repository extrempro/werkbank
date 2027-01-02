/**
 * Gewählte Ansichten am Konto (`/api/ansichten`): Sortierung und Gruppierung der Listen und die
 * Schalter für Racks, Standorte und Grundrisse, dazu die zuletzt gewählten Abteilungen. So sehen Listen auf jedem Gerät gleich aus.
 *
 * Gelesen wird immer aus dem Browser (sofort da, auch ohne Netz); nach der Anmeldung holt
 * `loadViews` den Stand des Kontos dorthin. Was sich nicht senden ließ, bleibt vorgemerkt und geht
 * beim nächsten Speichern oder Laden mit. Breiten, Größen und Filter gehören nicht hierher: Breiten
 * hängen am Bildschirm, und gemerkte Filter ließen später unbemerkt Einträge fehlen.
 */

import { ApiError, getJson, putJson } from "./api";

const BASE = "/api/ansichten";
/** Wem die Ansichten in diesem Browser gehören und welche der Server noch nicht hat */
const NOTE_KEY = "werkbank-ansichten";
/** Länger wartet die Oberfläche beim Start nicht auf den Stand des Kontos */
const WAIT_MS = 1500;
/** Was der Server annimmt (core/views.py); alle Ansichten der Oberfläche passen hinein */
const KEY_FORM = /^(?=.{1,80}$)werkbank-[a-z0-9]+(-[a-z0-9]+)*$/;
const VALUE_FORM = /^[\x20-\x7e]{1,200}$/;

/** Sortierung und Gruppierung heißen immer „…-ansicht“, der Schalter für Stacks hängt daran */
const LIST_KEY = /-ansicht(-stacks)?$/;
const SWITCH_KEYS: readonly string[] = [
  "werkbank-rack-darstellung",
  "werkbank-rack-namen",
  "werkbank-racks-seite",
  "werkbank-grundriss-plaetze",
  "werkbank-grundriss-nummern",
  "werkbank-grundriss-access-points",
  // Zuletzt gewählte Abteilungen (components/recentChoice.ts)
  "werkbank-abteilung-zuletzt",
];

export const isViewKey = (key: string) =>
  KEY_FORM.test(key) && (LIST_KEY.test(key) || SWITCH_KEYS.includes(key));

interface Note {
  konto: string;
  offen: string[];
  /** Noch nie mit dem Konto abgeglichen: Die bisherige Wahl aus dem Browser kommt noch dazu */
  neu: boolean;
}

/** Konto dieses Tabs; in einem anderen Tab kann sich inzwischen jemand anders angemeldet haben */
let account: string | null = null;
/** Seit Beginn des Ladens gewählt: Eine späte Antwort des Servers darf das nicht überschreiben */
let chosen = new Set<string>();

function readNote(): Note | null {
  try {
    const value: unknown = JSON.parse(readView(NOTE_KEY) ?? "null");
    if (value && typeof value === "object") {
      const { konto, offen, neu } = value as Record<string, unknown>;
      if (typeof konto === "string" && Array.isArray(offen)) {
        return {
          konto,
          offen: offen.filter((key) => typeof key === "string" && isViewKey(key)),
          neu: neu === true,
        };
      }
    }
  } catch {
    // unlesbar: wie beim ersten Mal
  }
  return null;
}

/** Vermerk, solange er zum Konto dieses Tabs gehört */
function ownNote(): Note | null {
  const note = readNote();
  return note?.konto === account ? note : null;
}

/** Gemerkte Ansicht; null: nichts gemerkt oder Speicher gesperrt. */
export function readView(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    // Speicher gesperrt oder voll: gilt nur bis zum Verlassen der Seite
    return false;
  }
}

const writeNote = (note: Note) => write(NOTE_KEY, JSON.stringify(note));

/** Merkt eine Ansicht im Browser und am Konto. */
export function saveView(key: string, value: string): void {
  if (!account || !isViewKey(key)) {
    write(key, value);
    return;
  }
  const note = readNote();
  if (note && note.konto !== account) {
    // Der Browser gehört inzwischen einem anderen Konto: gilt nur bis zum Verlassen der Seite
    return;
  }
  write(key, value);
  chosen.add(key);
  if (note) {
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
    for (let note = ownNote(); note && note.offen.length > 0; note = ownNote()) {
      const sent = note.offen;
      const values: Record<string, string> = {};
      for (const key of sent) {
        const value = readView(key);
        if (value && VALUE_FORM.test(value)) {
          values[key] = value;
        }
      }
      if (Object.keys(values).length > 0) {
        await putJson(BASE, { werte: values }, { quiet: true }).catch((error: unknown) => {
          // Abgelehntes nicht ewig wiederholen, sonst käme auch nichts anderes mehr ans Konto
          if (!(error instanceof ApiError && error.status === 422)) {
            throw error;
          }
        });
      }
      const now = ownNote();
      // Inzwischen noch einmal geändert: noch einmal senden
      const again = sent.filter((key) => key in values && readView(key) !== values[key]);
      const rest = now?.offen.filter((key) => !sent.includes(key)) ?? [];
      if (!now || !writeNote({ ...now, offen: [...rest, ...again] })) {
        return;
      }
    }
  } catch {
    // Bleibt vorgemerkt bis zum nächsten Speichern oder Laden
  } finally {
    sending = false;
  }
}

async function load(konto: string): Promise<void> {
  const before = readNote();
  if (before?.konto !== konto) {
    if (before) {
      // Anderes Konto im selben Browser: dessen Ansichten weder zeigen noch übernehmen
      Object.keys(window.localStorage)
        .filter(isViewKey)
        .forEach((key) => window.localStorage.removeItem(key));
    }
    writeNote({ konto, offen: [], neu: !before });
  }
  const values = (await getJson<{ werte?: unknown } | null>(BASE))?.werte;
  const note = ownNote();
  if (!note || account !== konto || !values || typeof values !== "object") {
    return;
  }
  const known = Object.entries(values).filter(
    (entry): entry is [string, string] => isViewKey(entry[0]) && typeof entry[1] === "string",
  );
  for (const [key, value] of known) {
    if (!note.offen.includes(key) && !chosen.has(key)) {
      write(key, value);
    }
  }
  // Beim ersten Mal kommt ans Konto, was nur dieser Browser weiß; sonst gilt der Stand des Kontos
  const only = note.neu
    ? Object.keys(window.localStorage).filter(
        (key) => isViewKey(key) && !known.some(([other]) => other === key),
      )
    : [];
  writeNote({ konto, offen: [...new Set([...note.offen, ...only])], neu: false });
  void send();
}

/** Holt die Ansichten des Kontos; ohne Antwort geht es nach kurzer Zeit mit denen im Browser weiter. */
export function loadViews(konto: string | undefined): Promise<void> {
  account = konto ?? null;
  chosen = new Set();
  if (!konto) {
    return Promise.resolve();
  }
  return Promise.race([
    load(konto).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, WAIT_MS)),
  ]);
}
