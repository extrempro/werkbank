import { downloadFile, getJson, postJson } from "../../api";

/* Import und Export (Server: modules/exchange). Die Dateien liegen nur im Browser: Beim
   Übernehmen gehen sie noch einmal mit, der Server speichert sie nicht. */

export interface ExchangeColumn {
  name: string;
  help: string;
  required: boolean;
  /** nur zum Nachlesen, wird beim Import übergangen */
  info: boolean;
}

export interface ExchangeTable {
  key: string;
  title: string;
  /** Dateiname im Export */
  file: string;
  columns: ExchangeColumn[];
  /** Wirkt die Auswahl nach Bereich und Standort? */
  scoped: boolean;
  can_import: boolean;
}

interface Ref {
  id: number;
  name: string;
}

export interface Exchange {
  tables: ExchangeTable[];
  areas: Ref[];
  sites: Ref[];
  /** Bereiche, in die neue Einträge kommen dürfen */
  own_areas: Ref[];
}

export interface ExportRequest {
  tables: string[];
  area_id: number | null;
  site_id: number | null;
  template: boolean;
}

export type RowStatus = "neu" | "geaendert" | "fehler";

export interface ImportRow {
  key: string;
  table: string;
  /** Stelle in `files` */
  file: number;
  line: number;
  status: RowStatus;
  /** Kennung vorhandener Einträge, z. B. „R-12“ */
  ident: string;
  title: string;
  changes: { field: string; before: string; after: string }[];
  reason: string;
  /** Was aussieht, als hätte Excel es umgewandelt */
  hints: string[];
  /** Zeilen, ohne die diese nicht geht */
  needs: string[];
  /** Fingerabdruck: Kommt beim Übernehmen etwas anderes heraus, bleibt die Zeile weg */
  digest: string;
  /** nur bei Fehlern: die Zeile, wie sie in der Datei steht */
  cells: string[];
}

export interface ImportFile {
  name: string;
  /** Liste, zu der die Datei gehört; null: nicht erkannt */
  table: string | null;
  header: string[];
  ignored: string[];
  rows: number;
  unchanged: number;
  error: string;
}

export interface ImportResult {
  files: ImportFile[];
  rows: ImportRow[];
}

export interface UploadFile {
  name: string;
  /** Inhalt als Base64 */
  data: string;
}

export const fetchExchange = () => getJson<Exchange>("/api/austausch");

export const exportTables = (body: ExportRequest, filename: string) =>
  downloadFile("/api/austausch/export", body, filename);

export const previewImport = (files: UploadFile[], area_id: number | null) =>
  postJson<ImportResult>("/api/austausch/import/preview", { files, area_id }, { quiet: true });

export const applyImport = (
  files: UploadFile[],
  area_id: number | null,
  rows: Record<string, string>,
) => postJson<ImportResult>("/api/austausch/import/apply", { files, area_id, rows });
