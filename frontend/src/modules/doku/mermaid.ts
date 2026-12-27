/**
 * Mermaid-Diagramme in der Doku: Der Code steht in einem Codeblock mit der Sprache „mermaid“,
 * gezeichnet wird nur im Browser. Mermaid wird erst geladen, wenn eine Seite ein Diagramm hat.
 *
 * Sicherheit: `securityLevel: "strict"` (keine Klick-Aktionen, kein HTML in Beschriftungen,
 * Bereinigung mit DOMPurify), und das Ergebnis kommt als Bild (`<img>` mit SVG als data-URL)
 * auf die Seite, nicht als HTML. Ein Bild führt keine Skripte aus und lädt nichts nach. Die CSP
 * der Werkbank bleibt unverändert.
 *
 * Messen unter der CSP: Mermaid misst Beschriftungen in einem unsichtbaren SVG auf der Seite.
 * Dessen eingebettetes `<style>` blockt die CSP (`style-src 'self'`), gemessen würde also ohne
 * Schrift und ohne `text-anchor: middle`, im Bild aber mit. Dann sitzen Beschriftungen schief
 * (z. B. in Zylindern zu weit links). Deshalb übernimmt die Seite die Styles des Diagrammtyps
 * vorher als eigenes Stylesheet über das CSSOM (`adoptedStyleSheets`, von der CSP nicht
 * betroffen), nur für die Zeichenelemente und nur während des Zeichnens.
 */

type Mermaid = (typeof import("mermaid"))["default"];

/** Schrift des Diagramms: Systemschrift, die das Bild ohne Nachladen genauso darstellt. */
export const DIAGRAM_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Länge des Codes, ab der nicht mehr gezeichnet wird (wie die Vorgabe von Mermaid). */
export const DIAGRAM_MAX_CHARS = 50_000;

export type DiagramResult =
  | { ok: true; src: string; alt: string; width: number; height: number }
  | { ok: false; error: string };

let loading: Promise<Mermaid> | null = null;
let theme: string | null = null;
let queue: Promise<unknown> = Promise.resolve();
let counter = 0;

const RENDER_PREFIX = "doku-diagramm-";
/** Styles je Darstellung und Diagrammtyp (aus einem ersten Zeichnen gewonnen). */
const sheets = new Map<string, CSSStyleSheet>();

/** Schlüssel für die Styles: Darstellung und erstes Wort; mit Einstellungen im Code keiner. */
export function styleKey(text: string, wanted: string): string | null {
  if (text.startsWith("%%") || text.startsWith("---")) {
    return null;
  }
  const word = /^\S+/.exec(text)?.[0];
  return word ? `${wanted}:${word}` : null;
}

/** Macht aus dem `<style>` eines gezeichneten Diagramms Regeln für alle Zeichenelemente. */
export function styleRules(svg: string, id: string): string {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  const css = parsed.querySelector("style")?.textContent ?? "";
  return css.split(`#${id}`).join(`svg[id^="${RENDER_PREFIX}"]`);
}

function canAdopt(): boolean {
  return typeof CSSStyleSheet !== "undefined" && "adoptedStyleSheets" in document;
}

async function styleSheetFor(
  mermaid: Mermaid,
  text: string,
  wanted: string,
): Promise<CSSStyleSheet | null> {
  const key = styleKey(text, wanted);
  if (!canAdopt()) {
    return null;
  }
  const known = key ? sheets.get(key) : undefined;
  if (known) {
    return known;
  }
  counter += 1;
  const id = `${RENDER_PREFIX}${counter}`;
  try {
    const { svg } = await mermaid.render(id, text);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styleRules(svg, id));
    if (key) {
      sheets.set(key, sheet);
    }
    return sheet;
  } finally {
    document.getElementById(`d${id}`)?.remove();
  }
}

function currentTheme(): "dark" | "default" {
  return document.documentElement.dataset.theme === "dunkel" ? "dark" : "default";
}

async function mermaidFor(wanted: "dark" | "default"): Promise<Mermaid> {
  loading ??= import("mermaid").then((module) => module.default);
  const mermaid = await loading;
  if (theme !== wanted) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: wanted,
      fontFamily: DIAGRAM_FONT,
      // reines SVG statt HTML in foreignObject: misst sich ohne Styles der Seite und wirkt
      // im Bild genauso
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      // Zeitpläne nicht so breit wie das unsichtbare Zeichenelement, sonst wird die Schrift
      // im Bild winzig
      gantt: {
        useWidth: 720,
        fontSize: 13,
        sectionFontSize: 13,
        barHeight: 24,
        axisFormat: "%d.%m.",
      },
      maxTextSize: DIAGRAM_MAX_CHARS,
      suppressErrorRendering: true,
    });
    theme = wanted;
  }
  return mermaid;
}

const TYPE_LABELS: Record<string, string> = {
  flowchart: "Flussdiagramm",
  "flowchart-v2": "Flussdiagramm",
  sequence: "Ablaufdiagramm",
  gantt: "Zeitplan",
  class: "Klassendiagramm",
  classDiagram: "Klassendiagramm",
  er: "ER-Diagramm",
  state: "Zustandsdiagramm",
  stateDiagram: "Zustandsdiagramm",
  mindmap: "Mindmap",
  pie: "Kreisdiagramm",
  timeline: "Zeitstrahl",
  journey: "Ablauf aus Nutzersicht",
  gitGraph: "Git-Verlauf",
};

/** Macht aus dem SVG von Mermaid ein Bild mit fester Größe und Beschreibung. */
export function toImage(svg: string): DiagramResult {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = parsed.documentElement;
  if (root.nodeName !== "svg" || parsed.querySelector("parsererror")) {
    return { ok: false, error: "Das Diagramm konnte nicht gezeichnet werden." };
  }
  const box = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const width = Math.ceil(box[2] ?? 0) || 600;
  const height = Math.ceil(box[3] ?? 0) || 300;
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  root.removeAttribute("style");
  const title = root.querySelector(":scope > title")?.textContent?.trim();
  const description = root.querySelector(":scope > desc")?.textContent?.trim();
  const kind = TYPE_LABELS[root.getAttribute("aria-roledescription") ?? ""] ?? "Diagramm";
  const alt = [title || kind, description].filter(Boolean).join(": ");
  const text = new XMLSerializer().serializeToString(root);
  return {
    ok: true,
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`,
    alt,
    width,
    height,
  };
}

/** Meldung von Mermaid in einer Form, die man lesen kann (erste Zeilen, ohne Stapel). */
export function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lines = raw
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(0, 4);
  return lines.join("\n") || "Das Diagramm enthält einen Fehler.";
}

/**
 * Zeichnet ein Diagramm. Aufrufe laufen nacheinander (Mermaid zeichnet nicht parallel). Mit
 * `light` immer hell, z. B. für eine Datei zum Drucken.
 */
export function renderDiagram(code: string, light = false): Promise<DiagramResult> {
  const run = async (): Promise<DiagramResult> => {
    const text = code.trim();
    if (!text) {
      return { ok: false, error: "Noch kein Diagramm: Schreib den Mermaid-Code in den Block." };
    }
    if (text.length > DIAGRAM_MAX_CHARS) {
      return { ok: false, error: "Das Diagramm ist zu groß zum Zeichnen." };
    }
    let sheet: CSSStyleSheet | null = null;
    try {
      const wanted = light ? "default" : currentTheme();
      const mermaid = await mermaidFor(wanted);
      sheet = await styleSheetFor(mermaid, text, wanted);
      if (sheet) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      counter += 1;
      const { svg } = await mermaid.render(`${RENDER_PREFIX}${counter}`, text);
      return toImage(svg);
    } catch (error) {
      return { ok: false, error: errorText(error) };
    } finally {
      if (sheet) {
        const adopted = sheet;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (item) => item !== adopted,
        );
      }
      // Mermaid lässt bei Fehlern manchmal sein Zeichenelement stehen (Kennung mit „d“ davor)
      document.getElementById(`d${RENDER_PREFIX}${counter}`)?.remove();
    }
  };
  const next = queue.then(run, run);
  queue = next;
  return next;
}
