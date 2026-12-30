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

function go(path: string, entry: unknown): void {
  window.history.pushState(entry, "", path);
  currentUrl = path;
  currentEntry = entry;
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

/** Was sich ein Eintrag im Verlauf des Browsers merkt; nie in der Adresse, sonst stünde ein
 *  Suchtext mit Namen in Protokollen. */
interface Entry {
  origin?: Origin;
  /** Eingaben einer Liste, z. B. der Suchtext (`useKept`) */
  kept?: Record<string, string>;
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

const entryNow = (): Entry | null => window.history.state as Entry | null;

function shorten(entry: Entry | null, left: number): Entry | null {
  if (!entry?.origin) {
    return entry;
  }
  const { origin, ...rest } = entry;
  return left <= 0
    ? rest
    : { ...rest, origin: { ...origin, entry: shorten(origin.entry, left - 1) } };
}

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
  return label ? { origin: { url, label, entry: shorten(entryNow(), TRAIL_MAX - 1) } } : null;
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

function open(path: string, entry: Entry | null): void {
  if (path === window.location.pathname + window.location.search) return;
  if (leaveGuard) {
    leaveGuard(() => go(path, entry));
    return;
  }
  go(path, entry);
}

export function navigate(path: string): void {
  // Ein anderer Reiter oder ein Fenster auf derselben Seite ändert nichts an der Herkunft
  const same = pathOf(path) === window.location.pathname;
  open(path, same ? entryNow() : recording ? here() : null);
}

/** Zur Herkunft zurück, mit dem, was sie sich gemerkt hat; `url`: eine genauere Adresse von ihr */
export function navigateBack(origin: Origin, url = origin.url): void {
  open(url, origin.entry);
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
  open(path, entryNow());
}

/** Wie `useState`, nur steht der Wert nach „Zurück“ (Link oder Browser) wieder da. */
export function useKept(name: string, fallback = ""): [string, (value: string) => void] {
  const [value, setValue] = useState(() => entryNow()?.kept?.[name] ?? fallback);
  const change = (next: string) => {
    setValue(next);
    const entry = entryNow();
    window.history.replaceState({ ...entry, kept: { ...entry?.kept, [name]: next } }, "");
  };
  return [value, change];
}

// Zurück und Vor im Browser: Mit Wächter erst zurück zur Seite, dann fragen. Der Listener
// steht vor allen anderen und hält sie an, solange gefragt wird.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => {
    const target = window.location.pathname + window.location.search;
    const entry: unknown = event.state;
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
