import type { Editor } from "@tiptap/react";
import type { Node as PmNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";

/* Tabellen der Doku: Breiten berechnen, Zeilen vergleichen und beides ins Dokument schreiben. */

export type SortDirection = "auf" | "ab";

/** Schmalste und breiteste Spalte in Pixeln */
export const COLUMN_MIN = 64;
export const COLUMN_MAX = 1200;
/** Schmalste Spalte ohne eigene Breite: weniger, wenn die Tabelle dann ganz in den Rahmen passt */
const AUTO_MIN = 150;
const AUTO_MIN_FITTING = 96;

// --- Breiten ---------------------------------------------------------------------------------

/** Gespeicherte Breite je Spalte; `null`, wo keine gesetzt ist. */
export function storedWidths(table: PmNode): (number | null)[] {
  const map = TableMap.get(table);
  const widths: (number | null)[] = Array.from({ length: map.width }, () => null);
  map.map.forEach((pos, index) => {
    const col = index % map.width;
    if (widths[col] !== null) {
      return;
    }
    const value: unknown = table.nodeAt(pos)?.attrs.colwidth;
    const width: unknown = Array.isArray(value) ? value[col - map.findCell(pos).left] : null;
    if (typeof width === "number" && width > 0) {
      widths[col] = width;
    }
  });
  return widths;
}

/** Breite auf das Erlaubte begrenzen; `least` ist der Platz für das längste Wort. */
export function clampWidth(width: number, least = 0): number {
  return Math.round(Math.min(Math.max(width, least, COLUMN_MIN), COLUMN_MAX));
}

/**
 * Breiten für die Anzeige. `least` ist je Spalte der Platz für ihr längstes Wort; darunter geht
 * keine Spalte, damit nichts mitten im Wort umbricht. Ohne eigene Breiten teilen sich die
 * Spalten den Platz; reicht er nicht, wird die Tabelle breiter und lässt sich schieben.
 */
export function shownWidths(
  stored: readonly (number | null)[],
  least: readonly number[],
  space: number,
): number[] {
  if (stored.some((width) => width !== null)) {
    return stored.map((width, col) => clampWidth(width ?? AUTO_MIN, least[col]));
  }
  const atLeast = (floor: number) =>
    stored.map((_, col) => Math.max(floor, clampWidth(0, least[col])));
  const tight = atLeast(AUTO_MIN_FITTING);
  const fits = tight.reduce((sum, width) => sum + width, 0) <= space;
  const smallest = fits ? tight : atLeast(AUTO_MIN);
  // Von der breitesten Mindestbreite abwärts: Wer mehr als den gleichen Anteil braucht, bekommt
  // es, die übrigen teilen sich den Rest.
  const shown = [...smallest];
  let rest = space;
  let left = shown.length;
  const widestFirst = smallest.map((_, col) => col).sort((a, b) => smallest[b]! - smallest[a]!);
  for (const col of widestFirst) {
    const width = Math.max(smallest[col] ?? 0, Math.floor(rest / left));
    shown[col] = width;
    rest -= width;
    left -= 1;
  }
  return shown;
}

/** Breiten an allen Zellen speichern; `null` verteilt die Spalten wieder gleichmäßig. */
export function saveWidths(editor: Editor, pos: number, widths: readonly number[] | null): void {
  const table = editor.state.doc.nodeAt(pos);
  if (table?.type.spec.tableRole !== "table") {
    return;
  }
  const map = TableMap.get(table);
  const tr = editor.state.tr;
  for (const cellPos of new Set(map.map)) {
    const cell = table.nodeAt(cellPos);
    if (cell) {
      const { left, right } = map.findCell(cellPos);
      const colwidth = widths?.slice(left, right).map((width) => clampWidth(width)) ?? null;
      tr.setNodeMarkup(pos + 1 + cellPos, undefined, { ...cell.attrs, colwidth });
    }
  }
  editor.view.dispatch(tr);
}

// --- Sortieren -------------------------------------------------------------------------------

const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/** „03.11.2026“ als vergleichbare Zahl, sonst `null`. */
function dateValue(text: string): number | null {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  return match ? Number(match[3]) * 10_000 + Number(match[2]) * 100 + Number(match[1]) : null;
}

/** „1.234,50 €“, „-3“ oder „80 %“ als Zahl, sonst `null` (z. B. bei IP-Adressen). */
function numberValue(text: string): number | null {
  const match = /^([-−]?)(\d{1,3}(?:\.\d{3})+|\d+)(,\d+)?\s*(?:€|%)?$/.exec(text);
  if (!match) {
    return null;
  }
  const value = Number(
    `${(match[2] ?? "").replaceAll(".", "")}${(match[3] ?? "").replace(",", ".")}`,
  );
  return match[1] ? -value : value;
}

/**
 * Reihenfolge der Werte als Liste ihrer Plätze. Sind alle Werte Daten oder Zahlen, zählt ihr
 * Wert, sonst das Alphabet mit Zahlen der Größe nach („Switch 9“ vor „Switch 10“). Leere Werte
 * stehen immer am Ende, gleiche behalten ihre Reihenfolge.
 */
export function sortOrder(values: readonly string[], direction: SortDirection): number[] {
  const texts = values.map((value) => value.replace(/\s+/g, " ").trim());
  const filled = texts.filter(Boolean);
  const reader = [dateValue, numberValue].find((read) => filled.every((t) => read(t) !== null));
  const compare = (a: string, b: string) =>
    reader ? (reader(a) ?? 0) - (reader(b) ?? 0) : collator.compare(a, b);
  const sign = direction === "auf" ? 1 : -1;
  return texts
    .map((_, index) => index)
    .sort((a, b) => {
      const left = texts[a] ?? "";
      const right = texts[b] ?? "";
      if (!left || !right) {
        return Number(!left) - Number(!right) || a - b;
      }
      return sign * compare(left, right) || a - b;
    });
}

/** Erste Zeile ist Kopfzeile */
export function hasHeader(table: PmNode): boolean {
  return table.firstChild?.firstChild?.type.spec.tableRole === "header_cell";
}

/** Sortieren geht ab zwei Zeilen und nur ohne verbundene Zellen (z. B. aus eingefügtem Text). */
export function canSort(table: PmNode): boolean {
  let simple = true;
  table.forEach((row) =>
    row.forEach((cell) => {
      simple &&= cell.attrs.colspan === 1 && cell.attrs.rowspan === 1;
    }),
  );
  return simple && table.childCount - Number(hasHeader(table)) > 1;
}

/** Text einer Zelle; bei Bausteinen wie Verweisen das, was auf der Seite steht. */
function cellText(view: EditorView, cell: PmNode, pos: number): string {
  const parts: string[] = [];
  cell.descendants((node, offset) => {
    if (node.isText) {
      parts.push(node.text ?? "");
    } else if (node.isLeaf) {
      parts.push(view.nodeDOM(pos + 1 + offset)?.textContent ?? "");
    } else if (node.isBlock) {
      parts.push(" ");
    }
  });
  return parts.join("");
}

/** Plätze der Zeilen (ab 0, mit Kopfzeile) in der Reihenfolge der Spalte `col`. */
export function sortedRows(
  view: EditorView,
  pos: number,
  col: number,
  direction: SortDirection,
): number[] {
  const table = view.state.doc.nodeAt(pos);
  if (!table) {
    return [];
  }
  const head = Number(hasHeader(table));
  const values: string[] = [];
  table.forEach((row, rowOffset, index) => {
    if (index < head) {
      return;
    }
    row.forEach((cell, cellOffset, at) => {
      if (at === col) {
        values.push(cellText(view, cell, pos + 1 + rowOffset + 1 + cellOffset));
      }
    });
  });
  const order = sortOrder(values, direction).map((index) => index + head);
  return head ? [0, ...order] : order;
}

/** Ordnet die Zeilen im Dokument um; gilt für alle und lässt sich rückgängig machen. */
export function sortTable(
  editor: Editor,
  pos: number,
  col: number,
  direction: SortDirection,
): void {
  const table = editor.state.doc.nodeAt(pos);
  if (!table || !canSort(table)) {
    return;
  }
  const order = sortedRows(editor.view, pos, col, direction);
  const head = Number(hasHeader(table));
  if (order.every((row, index) => row === index)) {
    return;
  }
  const start = pos + 1 + (head ? (table.firstChild?.nodeSize ?? 0) : 0);
  const end = pos + table.nodeSize - 1;
  // Erst die sortierten Zeilen anhängen, dann die alten löschen: In einem Schritt schriebe die
  // Live-Bearbeitung die Texte der Zeilen um, und Kommentare hingen danach an fremden Zeilen.
  // „Rückgängig“ fasst beides zusammen.
  const { tr } = editor.state;
  editor.view.dispatch(
    tr.insert(
      end,
      order.slice(head).map((row) => table.child(row)),
    ),
  );
  const removal = editor.state.tr.delete(start, end);
  const cell = TableMap.get(table).positionAt(head, col, table);
  removal.setSelection(TextSelection.near(removal.doc.resolve(pos + 1 + cell + 1)));
  editor.view.dispatch(removal);
}
