import { downloadFile, postJson } from "../../api";
import { renderDiagram } from "./mermaid";

export type ExportFormat = "pdf" | "docx";
export type ExportScope = "seite" | "unterseiten" | "bereich";

export interface Diagram {
  code: string;
  /** PNG, Base64 */
  png: string;
}

export interface ExportOptions {
  scope: ExportScope;
  live: boolean;
  values: Record<string, string>;
  diagrams: Diagram[];
}

export interface ExportPreview {
  /** Die ersten Blätter als PNG (Base64) */
  sheets: string[];
  /** null: so lang, dass die Vorschau nur den Anfang zeichnet */
  total: number | null;
  pages: number;
  left_out: string[];
  placeholders: string[];
  has_live: boolean;
  /** Mermaid-Code, zu dem der Server noch ein Bild braucht */
  diagrams: string[];
}

const url = (pageId: string, what: string) => `/api/doku/pages/${pageId}/export/${what}`;

export function fetchPreview(pageId: string, options: ExportOptions): Promise<ExportPreview> {
  return postJson<ExportPreview>(url(pageId, "vorschau"), options);
}

/** Titel als Dateiname, ohne Zeichen, die Windows nicht erlaubt (wie export_api.py) */
export function exportName(title: string, format: ExportFormat): string {
  const name = title
    .replace(/[<>:"/\\|?*\p{C}]/gu, " ")
    .replace(/\s+/g, " ")
    .slice(0, 100)
    .replace(/^[. ]+|[. ]+$/g, "");
  return `${name || "Dokumentation"}.${format}`;
}

export function downloadExport(
  pageId: string,
  title: string,
  format: ExportFormat,
  options: ExportOptions,
): Promise<void> {
  return downloadFile(url(pageId, "datei"), { ...options, format }, exportName(title, format));
}

/** Größte Kante, die der Server annimmt (image_store.py) */
const SIDE_MAX = 4000;

/** Zeichnet ein Diagramm hell und mit doppelter Auflösung als PNG; null, wenn es nicht geht. */
export async function diagramPicture(code: string): Promise<Diagram | null> {
  const drawn = await renderDiagram(code, true);
  if (!drawn.ok) {
    return null;
  }
  const image = new Image();
  image.src = drawn.src;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const scale = Math.min(2, SIDE_MAX / drawn.width, SIDE_MAX / drawn.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(20, Math.round(drawn.width * scale));
  canvas.height = Math.max(20, Math.round(drawn.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    return null;
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL("image/png").split(",")[1];
  return png ? { code, png } : null;
}
