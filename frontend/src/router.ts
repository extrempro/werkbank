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

export function setLeaveGuard(guard: LeaveGuard | null): void {
  leaveGuard = guard;
  currentUrl = window.location.pathname + window.location.search;
}

function go(path: string): void {
  window.history.pushState(null, "", path);
  currentUrl = path;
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

export function navigate(path: string): void {
  if (path === window.location.pathname + window.location.search) return;
  if (leaveGuard) {
    leaveGuard(() => go(path));
    return;
  }
  go(path);
}

// Zurück und Vor im Browser: Mit Wächter erst zurück zur Seite, dann fragen. Der Listener
// steht vor allen anderen und hält sie an, solange gefragt wird.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => {
    const target = window.location.pathname + window.location.search;
    if (!leaveGuard || target === currentUrl) {
      currentUrl = target;
      return;
    }
    event.stopImmediatePropagation();
    window.history.pushState(null, "", currentUrl);
    leaveGuard(() => go(target));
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
