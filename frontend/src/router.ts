import { useEffect, useState } from "react";

/** Meldet jeden Seitenwechsel innerhalb der Werkbank. */
export const NAVIGATE_EVENT = "werkbank:navigate";

/** Kleiner Router ohne Abhängigkeit: Pfad aus der Adresszeile, Wechsel über die History-API. */
export function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener("popstate", update);
    window.addEventListener(NAVIGATE_EVENT, update);
    // Wechsel zwischen dem ersten Anzeigen und dem Anmelden der Listener
    update();
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);
  return path;
}

/**
 * Wächter beim Verlassen (components/LeaveGuard.tsx): bekommt eine Funktion, die den Wechsel
 * ausführt, und entscheidet, ob er sie aufruft. Nur einer zugleich.
 */
export type LeaveGuard = (proceed: () => void) => void;
let leaveGuard: LeaveGuard | null = null;
let currentUrl =
  typeof window === "undefined" ? "" : window.location.pathname + window.location.search;
let currentEntry: unknown = null;

export function setLeaveGuard(guard: LeaveGuard | null): void {
  leaveGuard = guard;
  currentUrl = window.location.pathname + window.location.search;
  currentEntry = window.history.state;
}

/** `state`: was im Verlauf des Browsers steht, also nur der Schlüssel (`stateOf`) */
function go(path: string, state: unknown): void {
  window.history.pushState(state, "", path);
  currentUrl = path;
  currentEntry = state;
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** Etwas tun, das die Seite verlässt (z. B. neu laden): mit Wächter erst fragen. */
export function withLeaveGuard(proceed: () => void): void {
  if (leaveGuard) {
    leaveGuard(proceed);
    return;
  }
  proceed();
}

/**
 * Was sich ein Eintrag im Verlauf des Browsers merkt. Suchtexte und Namen von Seiten stehen nur
 * hier im Speicher, im Verlauf bloß ein Schlüssel: Nach dem Abmelden (lädt die Seite neu) ist
 * alles weg, auch für die nächste Person im selben Tab. In der Adresse stünden sie in Protokollen.
 */
interface Entry {
  origin?: Origin;
  /** Eingaben einer Liste, z. B. der Suchtext (`useKept`) */
  kept?: Record<string, string>;
  /** Wie weit die Seite beim Verlassen gescrollt war (`usePagePosition`) */
  scroll?: number;
}

/** Seite, von der man über einen Link kam: Dorthin führt `BackLink` mit `toOrigin`. */
export interface Origin {
  url: string;
  label: string;
  /** Was sich diese Seite selbst gemerkt hat, samt ihrer eigenen Herkunft */
  entry: Entry | null;
}

/** So viele Seiten weit reicht der Weg zurück; danach gilt die Liste */
const TRAIL_MAX = 20;

/** So viele Einträge bleiben höchstens gemerkt */
const ENTRIES_MAX = 300;
const entries = new Map<string, Entry>();

const keyNow = (): string | null => (window.history.state as { key?: string } | null)?.key ?? null;

const entryNow = (): Entry | null => entries.get(keyNow() ?? "") ?? null;

function keep(key: string, entry: Entry): void {
  entries.set(key, entry);
  for (const old of entries.keys()) {
    if (entries.size <= ENTRIES_MAX) break;
    entries.delete(old);
  }
}

/** Legt den Eintrag ab und gibt, was dafür in den Verlauf gehört */
function stateOf(entry: Entry | null): { key: string } | null {
  if (!entry) {
    return null;
  }
  const key = newKey();
  keep(key, entry);
  return { key };
}

/** Der Zufall hält Schlüssel aus einer früheren Sitzung im selben Tab auseinander */
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function shorten(entry: Entry | null, left: number): Entry | null {
  if (!entry?.origin) {
    return entry;
  }
  const { origin, ...rest } = entry;
  return left <= 0
    ? rest
    : { ...rest, origin: { ...origin, entry: shorten(origin.entry, left - 1) } };
}

/** Je Pfad die Stelle beim letzten Verlassen, für „Zurück“ ohne gemerkte Herkunft */
const places = new Map<string, number>();

function keepPlace(path: string): number {
  const scroll = Math.round(window.scrollY);
  // Neu ans Ende: Verdrängt wird, was am längsten nicht mehr offen war
  places.delete(path);
  places.set(path, scroll);
  const [oldest] = places.keys();
  if (places.size > ENTRIES_MAX && oldest !== undefined) {
    places.delete(oldest);
  }
  return scroll;
}

/** Merkt sich vor dem Verlassen, wie weit die Seite gescrollt ist. */
function keepPosition(): void {
  const entry = { ...entryNow(), scroll: keepPlace(window.location.pathname) };
  const key = keyNow();
  if (key) {
    keep(key, entry);
    return;
  }
  window.history.replaceState(stateOf(entry), "");
  currentEntry = window.history.state;
}

let returning = false;

/** Führt `action` als „Zurück“ aus: Die Seite öffnet dort, wo man sie verlassen hat. */
export function asReturn(action: () => void): void {
  returning = true;
  try {
    action();
  } finally {
    returning = false;
  }
}

/** Der Eintrag für die nächste Seite: Sie beginnt oben, außer bei „Zurück“ (`asReturn`) */
function atStart(entry: Entry | null, path: string): Entry | null {
  const rest = { ...entry };
  delete rest.scroll;
  const scroll = returning ? places.get(pathOf(path)) : undefined;
  return scroll === undefined ? entry && rest : { ...rest, scroll };
}

/** Wie weit die gerade geöffnete Seite gescrollt war; null, wenn sie neu geöffnet ist */
export const positionNow = (): number | null => entryNow()?.scroll ?? null;

/** Name der Seite: `data-herkunft` im Kopf oder die Überschrift ohne Knöpfe */
function pageName(): string {
  const named = document.querySelector<HTMLElement>("main [data-herkunft]");
  if (named?.dataset.herkunft) {
    return named.dataset.herkunft;
  }
  const title = document.querySelector<HTMLElement>("main h1");
  if (!title) {
    return "";
  }
  const copy = title.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("button, [role='tooltip']").forEach((element) => element.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function here(): Entry | null {
  const label = pageName();
  const url = window.location.pathname + window.location.search;
  // Eine Adresse mit „//“ vorn wäre als Link eine fremde Seite
  return label && !/^\/[/\\]/.test(url)
    ? { origin: { url, label, entry: shorten(entryNow(), TRAIL_MAX - 1) } }
    : null;
}

const pathOf = (url: string) => new URL(url, window.location.origin).pathname;

let recording = false;

/** Führt `action` als Klick auf einen Link im Inhalt aus: Die nächste Seite kennt diese hier als
 *  Herkunft. Menü, Suche und Wechsel nach dem Speichern oder Löschen rufen `navigate` direkt. */
export function fromHere(action: () => void): void {
  recording = true;
  try {
    action();
  } finally {
    recording = false;
  }
}

/** Woher man auf diese Seite kam; null: Menü, Suche, Lesezeichen oder neuer Tab */
export function originNow(): Origin | null {
  return typeof window === "undefined" ? null : (entryNow()?.origin ?? null);
}

function open(path: string, state: unknown): void {
  if (path === window.location.pathname + window.location.search) return;
  if (leaveGuard) {
    leaveGuard(() => go(path, state));
    return;
  }
  go(path, state);
}

export function navigate(path: string): void {
  // Ein anderer Reiter oder ein Fenster auf derselben Seite ändert nichts an der Herkunft
  const same = pathOf(path) === window.location.pathname;
  if (!same) {
    keepPosition();
  }
  open(
    path,
    same ? window.history.state : stateOf(atStart(recording && !returning ? here() : null, path)),
  );
}

/** Zur Herkunft zurück, mit dem, was sie sich gemerkt hat; `url`: eine genauere Adresse von ihr */
export function navigateBack(origin: Origin, url = origin.url): void {
  keepPosition();
  // Eine genauere Adresse zeigt selbst, worum es geht, z. B. das Gerät an seinem neuen Platz
  open(url, stateOf(url === origin.url ? origin.entry : atStart(origin.entry, url)));
}

/** Abbrechen oder fertig: zurück, woher man kam, sonst zur Liste */
export function leaveTo(list: string): void {
  const origin = originNow();
  if (origin) {
    navigateBack(origin);
  } else {
    navigate(list);
  }
}

/** Zu einer gleichrangigen Seite (z. B. anderes Mitglied des Stacks): „Zurück“ bleibt dasselbe. */
export function navigateBeside(path: string): void {
  keepPosition();
  open(path, stateOf(atStart(entryNow(), path)));
}

/** Wie `useState`, nur steht der Wert nach „Zurück“ (Link oder Browser) wieder da. */
export function useKept(name: string, fallback = ""): [string, (value: string) => void] {
  const [value, setValue] = useState(() => entryNow()?.kept?.[name] ?? fallback);
  const change = (next: string) => {
    setValue(next);
    const entry = entryNow();
    const kept = { ...entry, kept: { ...entry?.kept, [name]: next } };
    const key = keyNow();
    if (key) {
      keep(key, kept);
      return;
    }
    window.history.replaceState(stateOf(kept), "");
    currentEntry = window.history.state;
  };
  return [value, change];
}

// Zurück und Vor im Browser: Mit Wächter erst zurück zur Seite, dann fragen. Der Listener
// steht vor allen anderen und hält sie an, solange gefragt wird.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => {
    const target = window.location.pathname + window.location.search;
    const entry: unknown = event.state;
    // Die Adresse ist schon die neue, gescrollt ist noch die alte Seite
    const left = (currentEntry as { key?: string } | null)?.key;
    if (pathOf(currentUrl) !== window.location.pathname) {
      const scroll = keepPlace(pathOf(currentUrl));
      if (left) {
        keep(left, { ...entries.get(left), scroll });
      }
    }
    if (!leaveGuard || target === currentUrl) {
      currentUrl = target;
      currentEntry = entry;
      return;
    }
    event.stopImmediatePropagation();
    window.history.pushState(currentEntry, "", currentUrl);
    leaveGuard(() => go(target, entry));
  });
}

/**
 * Ansicht beim Öffnen einer Liste aus der Adresse (`?ansicht=<wert>`), z. B. für Links aus den
 * Aufgaben; nur erlaubte Werte, sonst die Vorgabe. Gelesen wird einmal beim Öffnen.
 */
export function viewParam<T extends string>(allowed: readonly T[], fallback: T): T {
  if (typeof window === "undefined") {
    return fallback;
  }
  const value = new URLSearchParams(window.location.search).get("ansicht") ?? "";
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Alles hinter dem Fragezeichen der Adresse, für Listen mit mehreren Filtern darin. */
export function useAddress(): URLSearchParams {
  const [text, setText] = useState(() => window.location.search);
  useEffect(() => {
    const update = () => setText(window.location.search);
    window.addEventListener("popstate", update);
    window.addEventListener(NAVIGATE_EVENT, update);
    update();
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);
  return new URLSearchParams(text);
}

/** Wert eines Parameters aus der Adresszeile (z. B. `q` in `/suche?q=teams`), sonst leer. */
export function useSearchParam(name: string): string {
  const read = () => new URLSearchParams(window.location.search).get(name) ?? "";
  const [value, setValue] = useState(read);
  useEffect(() => {
    const update = () => setValue(new URLSearchParams(window.location.search).get(name) ?? "");
    window.addEventListener("popstate", update);
    window.addEventListener(NAVIGATE_EVENT, update);
    // Wechsel zwischen dem ersten Anzeigen und dem Anmelden der Listener
    update();
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, [name]);
  return value;
}
