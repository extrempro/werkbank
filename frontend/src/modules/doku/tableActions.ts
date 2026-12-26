import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { sortTable } from "./tableData";
import type { TableAction } from "./TableMenu";
import { tableViews, type DokuTableView } from "./tableView";

/** Ansicht der Tabelle, die vor `pos` beginnt. */
export function viewAt(editor: Editor, pos: number): DokuTableView | null {
  return (
    tableViews(editor)
      .all()
      .find((view) => view.pos === pos) ?? null
  );
}

/** Schreibmarke in die oberste Zelle der Spalte; die Befehle des Editors wirken dort. */
export function placeCaret(editor: Editor, view: DokuTableView, col: number): void {
  const pos = view.pos;
  if (pos === null) {
    return;
  }
  const cell = TableMap.get(view.node).positionAt(0, col, view.node);
  const { tr } = editor.state;
  editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1 + cell + 1))));
}

/** Sortieren und Breite einer Spalte (Menü der Spalte, am Handy auch „Mehr …“). */
export function sortAndWidthActions(
  editor: Editor,
  view: DokuTableView,
  col: number,
): TableAction[] {
  const sort = (direction: "auf" | "ab") => () => {
    if (view.pos !== null) {
      sortTable(editor, view.pos, col, direction);
      editor.commands.focus();
    }
  };
  return [
    {
      label: "Aufsteigend sortieren",
      icon: "pfeil-hoch",
      disabled: !view.sortable,
      run: sort("auf"),
    },
    {
      label: "Absteigend sortieren",
      icon: "pfeil-runter",
      disabled: !view.sortable,
      run: sort("ab"),
    },
    {
      label: "Breite an Inhalt anpassen",
      icon: "breite",
      divided: true,
      run: () => view.fitWidth(col),
    },
    {
      label: "Alle Spalten gleich breit",
      icon: "rueckgaengig",
      disabled: !view.sized,
      run: () => view.resetWidths(),
    },
  ];
}

export function columnActions(editor: Editor, view: DokuTableView, col: number): TableAction[] {
  return [
    ...sortAndWidthActions(editor, view, col),
    {
      label: "Spalte links einfügen",
      icon: "zurueck",
      divided: true,
      run: () => editor.chain().focus().addColumnBefore().run(),
    },
    {
      label: "Spalte rechts einfügen",
      icon: "weiter",
      run: () => editor.chain().focus().addColumnAfter().run(),
    },
    {
      label: "Spalte löschen",
      icon: "loeschen",
      danger: true,
      divided: true,
      disabled: TableMap.get(view.node).width <= 1,
      run: () => editor.chain().focus().deleteColumn().run(),
    },
  ];
}

export function rowActions(editor: Editor, rows: number): TableAction[] {
  return [
    {
      label: "Zeile darüber einfügen",
      icon: "pfeil-hoch",
      run: () => editor.chain().focus().addRowBefore().run(),
    },
    {
      label: "Zeile darunter einfügen",
      icon: "pfeil-runter",
      run: () => editor.chain().focus().addRowAfter().run(),
    },
    {
      label: "Zeile löschen",
      icon: "loeschen",
      danger: true,
      divided: true,
      disabled: rows <= 1,
      run: () => editor.chain().focus().deleteRow().run(),
    },
  ];
}
