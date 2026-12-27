import type { Editor, NodeViewRendererProps } from "@tiptap/react";
import { Table } from "@tiptap/extension-table";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import {
  canSort,
  clampWidth,
  hasHeader,
  saveWidths,
  shownWidths,
  sortedRows,
  storedWidths,
  type SortDirection,
} from "./tableData";

/** Überlange Wörter (z. B. Adressen) dürfen umbrechen, statt die Spalte beliebig zu dehnen */
const WORD_MAX = 320;
/** „An Inhalt anpassen“ macht eine Spalte höchstens so breit */
const FIT_MAX = 420;

export interface ReadSort {
  col: number;
  direction: SortDirection;
}

/** Tabellen eines Editors, damit React Griffe und Sortierknöpfe hineinzeichnen kann. */
class TableViews {
  private list: readonly DokuTableView[] = [];
  private version = 0;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getVersion = () => this.version;
  all = () => this.list;

  add(view: DokuTableView) {
    this.list = [...this.list, view];
    this.changed();
  }
  remove(view: DokuTableView) {
    this.list = this.list.filter((entry) => entry !== view);
    this.changed();
  }
  changed() {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }
}

const registry = new WeakMap<Editor, TableViews>();

export function tableViews(editor: Editor): TableViews {
  const known = registry.get(editor);
  if (known) {
    return known;
  }
  const views = new TableViews();
  registry.set(editor, views);
  return views;
}

let nextId = 0;

/**
 * Tabelle im Editor: ein Rahmen, der seitlich scrollt, darin die Tabelle und eine Ebene für
 * Griffe und Knöpfe (`layer`), darunter ein Platz für Hinweise (`note`). Die Breiten setzt sie
 * selbst, weil sie vom Inhalt abhängen (längstes Wort je Spalte).
 */
export class DokuTableView implements NodeView {
  readonly id = (nextId += 1);
  readonly dom = document.createElement("div");
  readonly wrapper = document.createElement("div");
  readonly table = document.createElement("table");
  readonly contentDOM = document.createElement("tbody");
  readonly layer = document.createElement("div");
  readonly note = document.createElement("div");
  widths: number[] = [];
  /** Reihenfolge nur für die lesende Person; das Dokument bleibt, wie es ist */
  sort: ReadSort | null = null;
  private readonly colgroup = document.createElement("colgroup");
  private readonly editor: Editor;
  private readonly getPos: NodeViewRendererProps["getPos"];
  private readonly sizes: ResizeObserver | null;
  private frame = 0;
  private gone = false;
  /** Platz im Rahmen beim letzten Verteilen */
  private space = -1;
  /** Breiten während des Ziehens, noch nicht im Dokument */
  private preview: { widths: number[]; least: number[] } | null = null;

  constructor(
    public node: PmNode,
    { editor, getPos }: Pick<NodeViewRendererProps, "editor" | "getPos">,
  ) {
    this.editor = editor;
    this.getPos = getPos;
    this.dom.className = "doku-table";
    this.wrapper.className = "tableWrapper";
    this.layer.className = "doku-table-layer";
    this.note.className = "doku-table-note";
    this.note.setAttribute("role", "status");
    for (const extra of [this.layer, this.note]) {
      extra.contentEditable = "false";
    }
    this.table.append(this.colgroup, this.contentDOM);
    this.wrapper.append(this.table, this.layer);
    this.dom.append(this.wrapper, this.note);
    this.contentDOM.addEventListener("click", this.onClick);
    this.sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(this.onResize);
    this.sizes?.observe(this.dom);
    tableViews(editor).add(this);
    this.schedule();
    // Mit der richtigen Schrift sind die Wörter anders breit
    void document.fonts?.ready.then(() => !this.gone && this.schedule());
  }

  get pos(): number | null {
    return this.getPos() ?? null;
  }
  get editable(): boolean {
    return this.editor.isEditable;
  }
  get header(): boolean {
    return hasHeader(this.node);
  }
  get sortable(): boolean {
    return canSort(this.node);
  }
  get sized(): boolean {
    return storedWidths(this.node).some((width) => width !== null);
  }

  /** Name einer Spalte für Beschriftungen */
  columnName(col: number): string {
    const title = this.header ? this.node.firstChild?.maybeChild(col)?.textContent.trim() : "";
    return title ? `„${title}“` : String(col + 1);
  }

  update(node: PmNode): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    this.schedule();
    return true;
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === "selection") {
      return this.layer.contains(mutation.target) || this.note.contains(mutation.target);
    }
    return !this.contentDOM.contains(mutation.target);
  }

  stopEvent(event: Event): boolean {
    const target = event.target as globalThis.Node;
    return this.layer.contains(target) || this.note.contains(target);
  }

  destroy() {
    this.gone = true;
    window.cancelAnimationFrame(this.frame);
    this.sizes?.disconnect();
    this.contentDOM.removeEventListener("click", this.onClick);
    tableViews(this.editor).remove(this);
  }

  // --- Breiten ---

  /** Breite einer Spalte beim Ziehen zeigen, noch ohne sie zu speichern. */
  previewWidth(col: number, width: number) {
    this.preview ??= { widths: [...this.widths], least: this.measure() };
    this.preview.widths[col] = clampWidth(width, this.preview.least[col]);
    this.layout();
  }

  /** Gezogene Breite speichern oder verwerfen. */
  endPreview(save: boolean) {
    const widths = this.preview?.widths;
    this.preview = null;
    if (save && widths) {
      this.save(widths);
    }
    this.layout();
  }

  /** Die übrigen Spalten behalten ihre jetzige Breite, damit nur die eine sich ändert. */
  setWidth(col: number, width: number) {
    const least = this.measure()[col];
    this.save(this.widths.map((old, at) => (at === col ? clampWidth(width, least) : old)));
  }

  fitWidth(col: number) {
    this.setWidth(col, this.measure(true)[col] ?? 0);
  }

  resetWidths() {
    this.save(null);
  }

  private save(widths: number[] | null) {
    if (this.pos !== null) {
      saveWidths(this.editor, this.pos, widths);
    }
  }

  /**
   * Platz je Spalte: für ihr längstes Wort, mit `whole` für ihre längste Zeile. Gemessen am
   * Inhalt selbst, weil Zellen auch Listen, Verweise oder Code enthalten.
   */
  private measure(whole = false): number[] {
    const { table, wrapper } = this;
    const scroll = wrapper.scrollLeft;
    const mode = whole ? "doku-table-whole" : "doku-table-words";
    table.classList.add("doku-table-measure", mode);
    const found = this.node.firstChild ? storedWidths(this.node).map(() => 0) : ([] as number[]);
    this.node.forEach((row, _offset, index) => {
      let col = 0;
      row.forEach((cell, _cellOffset, at) => {
        const span = Number(cell.attrs.colspan) || 1;
        if (span === 1 && !found[col] && !this.hasRowspan) {
          const dom = this.rowDom(index)?.children[at];
          found[col] = Math.ceil(dom?.getBoundingClientRect().width ?? 0);
        }
        col += span;
      });
    });
    table.classList.remove("doku-table-measure", mode);
    wrapper.scrollLeft = scroll;
    return found.map((width) => Math.min(width, whole ? FIT_MAX : WORD_MAX));
  }

  /** Mit verbundenen Zeilen stimmen die Plätze der Zellen nicht mit den Spalten überein. */
  private get hasRowspan(): boolean {
    let found = false;
    this.node.forEach((row) =>
      row.forEach((cell) => {
        found ||= cell.attrs.rowspan > 1;
      }),
    );
    return found;
  }

  /** Nur die Breite zählt; die Höhe ändert `layout` selbst. */
  private onResize = () => {
    if (this.wrapper.clientWidth !== this.space) {
      this.layout();
    }
  };

  private schedule() {
    window.cancelAnimationFrame(this.frame);
    this.frame = window.requestAnimationFrame(this.layout);
  }

  private layout = () => {
    const stored = this.preview?.widths ?? storedWidths(this.node);
    const least = this.preview?.least ?? this.measure();
    const fixed = stored.some((width) => width !== null);
    this.space = this.wrapper.clientWidth;
    this.dom.classList.toggle("doku-table-fixed", fixed);
    this.widths = shownWidths(stored, least, this.space);
    const total = this.widths.reduce((sum, width) => sum + width, 0);
    while (this.colgroup.children.length > this.widths.length) {
      this.colgroup.lastElementChild?.remove();
    }
    this.widths.forEach((width, col) => {
      const element =
        this.colgroup.children[col] ?? this.colgroup.appendChild(document.createElement("col"));
      (element as HTMLElement).style.width = `${width}px`;
    });
    // Nur wer nicht seitlich schieben muss, bekommt eine stehende Kopfzeile (styles.css)
    this.dom.classList.toggle("doku-table-fits", total <= this.space);
    this.table.style.width = fixed ? `${total}px` : "";
    this.table.style.minWidth = fixed ? "" : `${total}px`;
    if (!this.editable) {
      this.showForReading();
    }
    tableViews(this.editor).changed();
  };

  // --- Lesen: nur für sich sortieren ---

  /** Aufsteigend, absteigend, dann wieder die Reihenfolge der Seite. */
  cycleSort(col: number) {
    if (this.sort?.col !== col) {
      this.sort = { col, direction: "auf" };
    } else {
      this.sort = this.sort.direction === "auf" ? { col, direction: "ab" } : null;
    }
    this.layout();
  }

  clearSort() {
    this.sort = null;
    this.layout();
  }

  private rowDom(index: number): HTMLElement | null {
    let offset = 0;
    for (let row = 0; row < index; row += 1) {
      offset += this.node.child(row).nodeSize;
    }
    const pos = this.pos;
    const dom = pos === null ? null : this.editor.view.nodeDOM(pos + 1 + offset);
    return dom instanceof HTMLElement ? dom : null;
  }

  /**
   * Ordnet nur die Zeilen auf dem Bildschirm um. Beim Lesen wertet ProseMirror Änderungen am
   * DOM nicht aus; ändert jemand anders die Seite, stellt es seine Reihenfolge wieder her und
   * diese Funktion läuft erneut.
   */
  private showForReading() {
    const canSortHere = this.header && this.sortable;
    if (!canSortHere || (this.sort && this.sort.col >= this.widths.length)) {
      this.sort = null;
    }
    this.table.classList.toggle("doku-table-sortable", canSortHere);
    const pos = this.pos;
    const order =
      this.sort && pos !== null
        ? sortedRows(this.editor.view, pos, this.sort.col, this.sort.direction)
        : Array.from({ length: this.node.childCount }, (_, index) => index);
    const rows = order.map((index) => this.rowDom(index));
    rows.forEach((row, index) => {
      if (row && this.contentDOM.children[index] !== row) {
        this.contentDOM.insertBefore(row, this.contentDOM.children[index] ?? null);
      }
    });
    if (canSortHere) {
      const cells = Array.from(this.rowDom(0)?.children ?? []);
      cells.forEach((cell, col) => {
        const active = this.sort?.col === col ? this.sort.direction : null;
        cell.setAttribute(
          "aria-sort",
          active === "auf" ? "ascending" : active === "ab" ? "descending" : "none",
        );
      });
    }
    this.focusableWhenScrolling();
  }

  /** Lässt sich die Tabelle schieben, muss das auch mit der Tastatur gehen. */
  private focusableWhenScrolling() {
    if (this.wrapper.scrollWidth > this.wrapper.clientWidth) {
      this.wrapper.tabIndex = 0;
      this.wrapper.setAttribute("role", "region");
      this.wrapper.setAttribute("aria-label", "Tabelle, seitlich verschiebbar");
    } else {
      for (const name of ["tabindex", "role", "aria-label"]) {
        this.wrapper.removeAttribute(name);
      }
    }
  }

  private onClick = (event: MouseEvent) => {
    const target = event.target as Element;
    const cell = target.closest("th");
    const marked = window.getSelection()?.isCollapsed === false;
    if (
      this.editable ||
      !this.table.classList.contains("doku-table-sortable") ||
      !cell ||
      marked ||
      cell.parentElement !== this.rowDom(0) ||
      target.closest("a, button, input, select, textarea")
    ) {
      return;
    }
    this.cycleSort(Array.from(cell.parentElement?.children ?? []).indexOf(cell));
  };
}

/** Tabelle mit ziehbaren Spaltenbreiten und Sortieren. */
export const DokuTable = Table.extend({
  addNodeView() {
    return (props) => new DokuTableView(props.node, props);
  },
}).configure({ resizable: false });
