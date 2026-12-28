/**
 * Feste Farben für Einträge, die man an der Farbe wiederfindet (Ticket-Bereiche, Rollen der
 * Rack-Geräte). Dieselben Schlüssel wie im Backend (core/palette.py); der Name steht immer dabei.
 */
export const PALETTE = [
  "blau",
  "petrol",
  "violett",
  "orange",
  "gruen",
  "rot",
  "pink",
  "grau",
] as const;

export type PaletteColor = (typeof PALETTE)[number];

export const PALETTE_LABELS: Record<PaletteColor, string> = {
  blau: "Blau",
  petrol: "Petrol",
  violett: "Violett",
  orange: "Orange",
  gruen: "Grün",
  rot: "Rot",
  pink: "Pink",
  grau: "Grau",
};

/** Bekannter Schlüssel; Unbekanntes wird grau. */
export const paletteColor = (color: string | undefined): PaletteColor =>
  PALETTE.find((known) => known === color) ?? "grau";

/** CSS-Klasse, die die Farbe als `--bereich` setzt */
export const paletteClass = (color: string | undefined) => `bereich-${paletteColor(color)}`;

/** Für `ColorChoice` */
export const PALETTE_OPTIONS = PALETTE.map((value) => ({
  value,
  label: PALETTE_LABELS[value],
  className: paletteClass(value),
}));

/** Am wenigsten genutzte Farbe, bei Gleichstand die erste; so wählt auch der Server. */
export function freeColor(rows: readonly { color?: string }[]): PaletteColor {
  const used = (color: PaletteColor) => rows.filter((row) => row.color === color).length;
  return PALETTE.reduce((best, color) => (used(color) < used(best) ? color : best));
}
