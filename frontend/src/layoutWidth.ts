/**
 * Inhaltsbreite „Normal“ oder „Breiter“ (Konto › Darstellung, Kontomenü). „Breiter“ gibt
 * Tabellen, Matrizen und Rastern mehr Platz; Fließtext behält seine Lesebreite (styles.css).
 * Die Auswahl gilt für diesen Browser (localStorage), wie die übrige Darstellung.
 * Beim Laden der Seite setzt public/theme.js den ersten Stand.
 */

import { useSyncExternalStore } from "react";

export type WidthChoice = "normal" | "breiter";

export const WIDTH_KEY = "werkbank-breite";

export function storedWidth(): WidthChoice {
  try {
    return window.localStorage.getItem(WIDTH_KEY) === "breiter" ? "breiter" : "normal";
  } catch {
    return "normal";
  }
}

/** Setzt data-breite am Wurzelelement; „normal“ entfernt es. */
export function applyWidth(choice: WidthChoice = storedWidth()): void {
  if (choice === "breiter") {
    document.documentElement.dataset.breite = "breiter";
  } else {
    delete document.documentElement.dataset.breite;
  }
}

export function saveWidth(choice: WidthChoice): void {
  try {
    if (choice === "breiter") {
      window.localStorage.setItem(WIDTH_KEY, "breiter");
    } else {
      window.localStorage.removeItem(WIDTH_KEY);
    }
  } catch {
    // Speicher gesperrt: Die Auswahl gilt dann nur bis zum Neuladen.
  }
  applyWidth(choice);
}

/** Übernimmt eine Auswahl aus einem anderen Tab. */
export function watchWidth(): () => void {
  const update = () => applyWidth();
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

function subscribe(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-breite"],
  });
  return () => observer.disconnect();
}

const current = (): WidthChoice =>
  document.documentElement.dataset.breite === "breiter" ? "breiter" : "normal";

/** Aktuelle Breite; ändert sich mit, wenn umgeschaltet wird (Konto, Kontomenü, anderer Tab). */
export function useWidth(): WidthChoice {
  return useSyncExternalStore(subscribe, current);
}
