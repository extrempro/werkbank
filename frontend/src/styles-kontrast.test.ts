import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
 * Hält die Unterscheidbarkeit der Bausteine fest (design.md, „Unterscheidbarkeit“): Farbpaare,
 * an denen man Knöpfe, Auswahl und Hinweise erkennt, brauchen mindestens 3:1 (WCAG 1.4.11);
 * Flächen und Ränder, die Abschnitte trennen, eine Mindeststufe, damit sie nicht wieder
 * unsichtbar werden. Geprüft in hell und dunkel.
 */

const css = readFileSync("src/styles.css", "utf-8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Block ${selector} fehlt`);
  const body = css.slice(start, css.indexOf("\n}", start));
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6}|var\(--[a-z0-9-]+\));/gi)) {
    tokens[match[1] ?? ""] = (match[2] ?? "").toLowerCase();
  }
  return tokens;
}

/* Verweise wie `var(--farbe-primaer)` auf den Farbwert auflösen */
function resolved(tokens: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(tokens)) {
    let current = value;
    for (let step = 0; step < 5 && current.startsWith("var("); step += 1) {
      current = tokens[current.slice(6, -1)] ?? "";
    }
    out[name] = current;
  }
  return out;
}

const hell = resolved(block(":root"));
const dunkel = resolved({ ...block(":root"), ...block(':root[data-theme="dunkel"]') });

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const PAARE: readonly [string, string, string, number][] = [
  ["Rand von Nebenknöpfen und Feldern", "farbe-rand-kontrast", "farbe-flaeche", 3],
  ["Balken an der gewählten Zeile", "farbe-auswahl-balken", "farbe-auswahl", 4.5],
  ["Streifen Info", "farbe-info-streifen", "farbe-info-flaeche", 3],
  ["Streifen Warnung", "farbe-warn-streifen", "farbe-warn-flaeche", 3],
  ["Streifen OK", "farbe-ok-streifen", "farbe-ok-flaeche", 3],
  ["Streifen Fehler", "farbe-bad-streifen", "farbe-bad-flaeche", 3],
  ["Fokusrahmen", "farbe-fokus", "farbe-flaeche", 3],
  ["Text in der Auswahl", "farbe-auswahl-text", "farbe-auswahl", 4.5],
  ["Leiser Text auf dem Seitengrund", "farbe-text-leise", "farbe-grund", 4.5],
  ["Fläche gegen Seitengrund", "farbe-flaeche", "farbe-grund", 1.12],
  ["Rand von Abschnitten", "farbe-rand", "farbe-flaeche", 1.4],
  ["Gewählte Zeile", "farbe-auswahl", "farbe-flaeche", 1.2],
  ["Zeile unter der Maus", "farbe-hover", "farbe-flaeche", 1.08],
];

describe.each([
  ["hell", hell],
  ["dunkel", dunkel],
])("Unterscheidbarkeit (%s)", (_name, tokens) => {
  it.each(PAARE)("%s", (_label, vorne, hinten, minimum) => {
    const a = tokens[vorne];
    const b = tokens[hinten];
    expect(a, vorne).toBeDefined();
    expect(b, hinten).toBeDefined();
    expect(contrast(a ?? "", b ?? "")).toBeGreaterThanOrEqual(minimum);
  });
});
