import type { ImportFile, ImportRow } from "./api";

/** Was sich übernehmen lässt: gewählt und mit allem, worauf die Zeile aufbaut. */
export function chosenRows(rows: readonly ImportRow[], off: ReadonlySet<string>): Set<string> {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const known = new Map<string, boolean>();
  const usable = (key: string): boolean => {
    const seen = known.get(key);
    if (seen !== undefined) {
      return seen;
    }
    const row = byKey.get(key);
    // Während der Suche schon eingetragen, damit ein Kreis nicht endlos läuft
    known.set(key, true);
    const result =
      row === undefined || (row.status !== "fehler" && !off.has(key) && row.needs.every(usable));
    known.set(key, result);
    return result;
  };
  return new Set(rows.filter((row) => usable(row.key)).map((row) => row.key));
}

/** Erste Zeile, wegen der diese nicht übernommen wird, obwohl sie gewählt ist. */
export function missingNeed(
  row: ImportRow,
  rows: readonly ImportRow[],
  chosen: ReadonlySet<string>,
): ImportRow | undefined {
  const missing = row.needs.find((key) => !chosen.has(key));
  return missing === undefined ? undefined : rows.find((entry) => entry.key === missing);
}

/** Wie der Server (csvfile.py): Hochkomma davor, damit kein Wert als Formel startet. */
function cell(value: string): string {
  const safe = /^'*(?:[=+\-@][^]|[\t\r])/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Die Zeilen mit Fehlern als CSV: zum Berichtigen und noch einmal Einlesen, mit dem Grund. */
export function errorCsv(file: ImportFile, rows: readonly ImportRow[]): string {
  const width = file.header.length;
  const lines = rows.map((row) => [
    ...Array.from({ length: width }, (_, index) => row.cells[index] ?? ""),
    row.reason,
  ]);
  return [[...file.header, "Grund"], ...lines].map((line) => line.map(cell).join(";")).join("\r\n");
}

/** „3 neu, 2 geändert“ */
export function countText(rows: readonly ImportRow[]): string {
  const parts = [
    [rows.filter((row) => row.status === "neu").length, "neu"],
    [rows.filter((row) => row.status === "geaendert").length, "geändert"],
  ] as const;
  return parts
    .filter(([count]) => count > 0)
    .map(([count, text]) => `${count} ${text}`)
    .join(", ");
}
