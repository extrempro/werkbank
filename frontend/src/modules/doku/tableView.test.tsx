import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/react";
import Collaboration from "@tiptap/extension-collaboration";
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { anchorFromSelection, anchorRange } from "./commentMarks";
import { DokuEditor } from "./DokuEditor";
import { sortTable, storedWidths } from "./tableData";
import { DokuTable } from "./tableView";

afterEach(cleanup);

const ROWS = [
  ["Gerät", "Geprüft am"],
  ["Switch 10", "03.11.2026"],
  ["Switch 9", "21.01.2026"],
  ["Drucker", "02.12.2025"],
];

function tableJson(rows: string[][], options: { header?: boolean; span?: boolean } = {}) {
  const { header = true, span = false } = options;
  return {
    type: "doc",
    content: [
      {
        type: "table",
        content: rows.map((row, at) => ({
          type: "tableRow",
          content: (span && at === 1 ? row.slice(0, 1) : row).map((text) => ({
            type: header && at === 0 ? "tableHeader" : "tableCell",
            attrs: { colspan: span && at === 1 ? row.length : 1, rowspan: 1, colwidth: null },
            content: [{ type: "paragraph", content: [{ type: "text", text }] }],
          })),
        })),
      },
      { type: "paragraph" },
    ],
  } satisfies JSONContent;
}

function show(content: JSONContent, editable: boolean): Editor {
  let editor: Editor | null = null;
  render(
    <DokuEditor
      editable={editable}
      label="Inhalt"
      content={content}
      onReady={(current) => {
        editor = current;
      }}
    />,
  );
  if (!editor) {
    throw new Error("Editor fehlt");
  }
  return editor as Editor;
}

const firstCells = (root: ParentNode) =>
  Array.from(root.querySelectorAll("tr")).map((row) => row.children[0]?.textContent);

const inDocument = (editor: Editor) => {
  const names: string[] = [];
  editor.state.doc.firstChild?.forEach((row) => names.push(row.firstChild?.textContent ?? ""));
  return names;
};

const widthsOf = (editor: Editor) => {
  const table = editor.state.doc.firstChild;
  return table ? storedWidths(table) : [];
};

describe("Doku-Tabellen: Bearbeiten", () => {
  it("sortiert die Zeilen im Dokument über das Menü der Spalte, Rückgängig in einem Schritt", async () => {
    const editor = show(tableJson(ROWS), true);
    fireEvent.click(await screen.findByRole("button", { name: /Spalte „Geprüft am“: sortieren/ }));
    const menu = screen.getByRole("menu", { name: "Spalte „Geprüft am“" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Aufsteigend sortieren" }));
    expect(inDocument(editor)).toEqual(["Gerät", "Drucker", "Switch 9", "Switch 10"]);
    act(() => {
      editor.commands.undo();
    });
    expect(inDocument(editor)).toEqual(ROWS.map((row) => row[0]));
  });

  it("sortiert ein Datum aus dem Kalender nach dem Tag", async () => {
    const content = tableJson([["Geprüft am"], ["03.11.2026"], ["21.01.2026"], ["02.12.2025"]]);
    const rows = content.content[0]?.content ?? [];
    const days = ["2026-11-03", "2026-01-21", "2025-12-02"];
    const table = {
      type: "table",
      content: rows.map((row, at) =>
        at === 0
          ? row
          : {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "date", attrs: { day: days[at - 1] } }],
                    },
                  ],
                },
              ],
            },
      ),
    };
    const editor = show({ type: "doc", content: [table, { type: "paragraph" }] }, true);
    fireEvent.click(await screen.findByRole("button", { name: /Spalte „Geprüft am“: sortieren/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Aufsteigend sortieren" }));
    const sorted: unknown[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "date") {
        sorted.push(node.attrs.day);
      }
    });
    expect(sorted).toEqual(["2025-12-02", "2026-01-21", "2026-11-03"]);
  });

  it("schließt das Menü mit Esc und gibt den Fokus zurück; Pfeiltasten wechseln den Eintrag", async () => {
    show(tableJson(ROWS), true);
    const button = await screen.findByRole("button", { name: /Spalte „Gerät“: sortieren/ });
    fireEvent.click(button);
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("ändert die Breite mit den Pfeiltasten, hält alle Breiten fest und setzt sie zurück", async () => {
    const editor = show(tableJson(ROWS), true);
    const handle = await screen.findByRole("separator", { name: "Breite der Spalte „Gerät“" });
    const before = Number(handle.getAttribute("aria-valuenow"));
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    const [first, second] = widthsOf(editor);
    expect(first).toBe(before + 10);
    expect(second).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Spalte „Gerät“: sortieren/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Alle Spalten gleich breit" }));
    expect(widthsOf(editor)).toEqual([null, null]);
  });

  it("bietet Sortieren bei verbundenen Zellen nicht an", async () => {
    show(tableJson(ROWS, { span: true }), true);
    fireEvent.click(await screen.findByRole("button", { name: /Spalte „Gerät“: sortieren/ }));
    expect(screen.getByRole("menuitem", { name: "Aufsteigend sortieren" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Breite an Inhalt anpassen" })).toBeEnabled();
  });
});

describe("Doku-Tabellen: Lesen", () => {
  it("sortiert nur die Anzeige: aufsteigend, absteigend, Reihenfolge der Seite", async () => {
    const editor = show(tableJson(ROWS), false);
    const table = screen.getByRole("table");
    fireEvent.click(
      await screen.findByRole("button", { name: "Spalte „Gerät“ aufsteigend sortieren" }),
    );
    expect(firstCells(table)).toEqual(["Gerät", "Drucker", "Switch 9", "Switch 10"]);
    expect(within(table).getByRole("columnheader", { name: "Gerät" })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    expect(screen.getByText(/Nur für dich nach Spalte „Gerät“ aufsteigend/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Spalte „Gerät“ absteigend sortieren" }));
    expect(firstCells(table)).toEqual(["Gerät", "Switch 10", "Switch 9", "Drucker"]);
    expect(inDocument(editor)).toEqual(ROWS.map((row) => row[0]));
    fireEvent.click(screen.getByRole("button", { name: "Reihenfolge der Seite" }));
    expect(firstCells(table)).toEqual(ROWS.map((row) => row[0]));
    expect(screen.queryByText(/Nur für dich/)).toBeNull();
  });

  it("zeigt weder Griffe noch Sortierknöpfe ohne Kopfzeile", async () => {
    show(tableJson(ROWS, { header: false }), false);
    await waitFor(() => expect(document.querySelectorAll("col")).toHaveLength(2));
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByRole("button", { name: /sortieren/ })).toBeNull();
  });
});

describe("Doku-Tabellen: Kommentare", () => {
  it("hängt nach dem Sortieren keinen Kommentar an eine fremde Zeile", () => {
    const editor = new Editor({
      extensions: [
        StarterKit.configure({ undoRedo: false }),
        DokuTable,
        TableRow,
        TableHeader,
        TableCell,
        Collaboration.configure({ document: new Y.Doc(), field: "default" }),
      ],
    });
    editor.commands.setContent(tableJson(ROWS));
    let at = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.text === "Switch 10") {
        at = pos;
      }
    });
    editor.commands.setTextSelection({ from: at, to: at + "Switch 10".length });
    const marked = anchorFromSelection(editor);
    if (!marked) {
      throw new Error("Anker fehlt");
    }
    const text = () => {
      const range = anchorRange(editor.state, marked.anchor);
      return range && editor.state.doc.textBetween(range.from, range.to);
    };
    expect(text()).toBe("Switch 10");
    sortTable(editor, 0, 0, "auf");
    expect(inDocument(editor)).toEqual(["Gerät", "Drucker", "Switch 9", "Switch 10"]);
    expect([null, "", "Switch 10"]).toContain(text());
    editor.destroy();
  });
});
