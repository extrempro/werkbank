/**
 * Farbthemes (Konto › Darstellung): fünf feste Themes, je hell und dunkel (farbthemes.css).
 *
 * Es gilt das eigene Theme der Person, wenn die Verwaltung die Wahl erlaubt, sonst der Standard
 * aus der Verwaltung (kommt mit dem Branding, auch ohne Anmeldung). Das Ergebnis steht als
 * `data-farben` am Dokument („werkbank“ ohne Attribut) und wird im Browser gemerkt, damit
 * public/theme.js es vor dem ersten Bild setzen kann.
 */

import { useSyncExternalStore } from "react";
import { getBranding, onBrandingChange, type Branding } from "./branding";

export const COLOR_THEMES = ["werkbank", "petrol", "graphit", "aubergine", "kontrast"] as const;
export type ColorTheme = (typeof COLOR_THEMES)[number];

export const COLOR_THEME_LABELS: Record<ColorTheme, string> = {
  werkbank: "Werkbank",
  petrol: "Petrol",
  graphit: "Graphit",
  aubergine: "Aubergine",
  kontrast: "Hoher Kontrast",
};

export const COLOR_THEME_HINTS: Record<ColorTheme, string> = {
  werkbank: "Nachtblau, Blau und Orange.",
  petrol: "Ruhig und frisch, Sand als Akzent.",
  graphit: "Zurückhaltend, Blau als einzige Farbe.",
  aubergine: "Warm und kräftig, Koralle als Akzent.",
  kontrast: "Schwarze Ränder, keine blassen Töne.",
};

export const COLOR_THEME_KEY = "werkbank-farben";

export function isColorTheme(value: unknown): value is ColorTheme {
  return typeof value === "string" && (COLOR_THEMES as readonly string[]).includes(value);
}

/** Welches Theme gilt: das eigene, wenn erlaubt, sonst der Standard. */
export function effectiveColorTheme(
  personal: ColorTheme | null,
  branding: Pick<Branding, "color_theme" | "color_theme_choice">,
): ColorTheme {
  const fallback = isColorTheme(branding.color_theme) ? branding.color_theme : "werkbank";
  return branding.color_theme_choice !== false && personal ? personal : fallback;
}

/** Setzt das Theme am Dokument und merkt es für das nächste Laden. */
export function applyColorTheme(theme: ColorTheme): void {
  const root = document.documentElement;
  if (theme === "werkbank") {
    delete root.dataset.farben;
  } else {
    root.dataset.farben = theme;
  }
  try {
    window.localStorage.setItem(COLOR_THEME_KEY, theme);
  } catch {
    // Speicher gesperrt: beim nächsten Laden kurz die Standardfarben
  }
}

let personal: ColorTheme | null = null;

function sync(): void {
  applyColorTheme(effectiveColorTheme(personal, getBranding()));
}

/** Eigenes Theme nach der Anmeldung oder einer Auswahl; null: Standard der Verwaltung. */
export function setPersonalColorTheme(theme: string | null | undefined): void {
  personal = isColorTheme(theme) ? theme : null;
  sync();
}

export function personalColorTheme(): ColorTheme | null {
  return personal;
}

/** Beim Start: auf ein neues Branding (Standard, Wahl erlaubt) reagieren. */
export function watchColorTheme(): () => void {
  sync();
  return onBrandingChange(sync);
}

export function currentColorTheme(): ColorTheme {
  const value = document.documentElement.dataset.farben;
  return isColorTheme(value) ? value : "werkbank";
}

function subscribe(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-farben"],
  });
  return () => observer.disconnect();
}

/** Gerade angezeigtes Theme. */
export function useColorTheme(): ColorTheme {
  return useSyncExternalStore(subscribe, currentColorTheme);
}
