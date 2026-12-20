import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast } from "./branding";
import { COLOR_THEMES } from "./colorTheme";

// Vitest läuft im Ordner frontend; CSS-Importe sind dort leer, daher direkt lesen
const CSS = readFileSync(resolve(process.cwd(), "src/farbthemes.css"), "utf8");

/* Prüft die Kontraste jedes Farbthemes (hell und dunkel) nach WCAG 2.2 AA. */

function palette(theme: string, mode: "hell" | "dunkel"): Record<string, string> {
  const selector =
    mode === "dunkel"
      ? `:root[data-farben="${theme}"][data-theme="dunkel"] {`
      : `:root[data-farben="${theme}"] {`;
  const start = CSS.indexOf(selector);
  expect(start, `${theme} ${mode} fehlt`).toBeGreaterThanOrEqual(0);
  const block = CSS.slice(start + selector.length, CSS.indexOf("}", start));
  const values: Record<string, string> = {};
  for (const match of block.matchAll(/--farbe-([a-z-]+):\s*(#[0-9a-f]{6});/g)) {
    values[match[1] ?? ""] = match[2] ?? "";
  }
  return values;
}

// Vordergrund, Hintergrund, Mindestkontrast
const PAIRS: readonly [string, string, number][] = [
  ["text", "grund", 4.5],
  ["text", "flaeche", 4.5],
  ["text-mittel", "flaeche", 4.5],
  ["text-leise", "flaeche", 4.5],
  ["text-leise", "grund", 4.5],
  ["text-leise", "neutral-flaeche", 4.5],
  ["link", "flaeche", 4.5],
  ["link", "grund", 4.5],
  ["modul", "grund", 4.5],
  ["auf-primaer", "primaer", 4.5],
  ["auswahl-text", "auswahl", 4.5],
  ["kopf-leise", "kopf", 4.5],
  ["kopf-leise", "kopf-flaeche", 4.5],
  ["blase-text", "blase", 4.5],
  ["primaer", "flaeche", 3],
  ["rand-kontrast", "flaeche", 3],
  ["akzent", "kopf", 3],
];

// Trennung von Flächen, Rändern und Auswahl (design.md, „Unterscheidbarkeit“); „Hoher Kontrast“
// trennt über schwarze bzw. weiße Ränder und ist ausgenommen
const SEPARATION: readonly [string, string, number][] = [
  ["flaeche", "grund", 1.12],
  ["rand", "flaeche", 1.4],
  ["auswahl", "flaeche", 1.2],
  ["hover", "flaeche", 1.08],
];

describe("Farbthemes", () => {
  for (const theme of COLOR_THEMES.filter((name) => name !== "werkbank")) {
    for (const mode of ["hell", "dunkel"] as const) {
      it(`${theme} ${mode} hält die Kontraste`, () => {
        const colors = palette(theme, mode);
        for (const [front, back, minimum] of PAIRS) {
          const value = contrast(colors[front] ?? "", colors[back] ?? "");
          expect(value, `${front} auf ${back}`).toBeGreaterThanOrEqual(minimum);
        }
        if (theme !== "kontrast") {
          for (const [front, back, minimum] of SEPARATION) {
            const value = contrast(colors[front] ?? "", colors[back] ?? "");
            expect(value, `${front} gegen ${back}`).toBeGreaterThanOrEqual(minimum);
          }
        }
      });
    }
  }
});
