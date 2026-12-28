/** Farben je Bereich aus der eigenen Sicht (`/me`). */
export function colorsOf(areas: { id: number; color?: string }[]): Record<number, string> {
  return Object.fromEntries(areas.map((area) => [area.id, area.color ?? ""]));
}
