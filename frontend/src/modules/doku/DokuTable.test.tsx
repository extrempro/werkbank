import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/react";
import { DokuEditor } from "./DokuEditor";
import { tableSpot } from "./DokuTable";
import { confirmDialog } from "../../test/confirm";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  let editor: Editor | null = null;
  render(
    <DokuEditor
      editable
      label="Inhalt"
      content={{ type: "doc", content: [{ type: "paragraph" }] }}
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

describe("Doku: Tabellen", () => {
  it("fügt eine Tabelle in der gewählten Größe ein, mit oder ohne Kopfzeile", () => {
    const editor = setup();
    fireEvent.click(screen.getByRole("button", { name: /Baustein/ }));
    fireEvent.mouseDown(screen.getByRole("option", { name: /Tabelle/ }));
    const picker = screen.getByRole("dialog", { name: "Tabelle einfügen" });
    fireEvent.click(within(picker).getByRole("checkbox", { name: "Erste Zeile ist Kopfzeile" }));
    fireEvent.click(within(picker).getByRole("button", { name: "2 Zeilen × 4 Spalten" }));
    const spot = tableSpot(editor.state);
    expect(spot).toMatchObject({ rows: 2, cols: 4, header: false, row: 0, col: 0 });
    expect(screen.queryByRole("dialog", { name: "Tabelle einfügen" })).toBeNull();
  });

  it("bearbeitet Zeilen und Spalten über die Leiste und die Ränder", () => {
    const editor = setup();
    act(() => {
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    });
    const tools = screen.getByRole("toolbar", { name: "Tabelle" });
    expect(within(tools).getByText(/Kopfzeile, Spalte 1/)).toBeInTheDocument();
    const choose = (menu: string, action: string) => {
      fireEvent.click(within(tools).getByRole("button", { name: menu }));
      fireEvent.click(
        within(screen.getByRole("menu", { name: menu })).getByRole("menuitem", { name: action }),
      );
      expect(screen.queryByRole("menu")).toBeNull();
    };
    choose("Zeile", "Zeile darunter einfügen");
    expect(tableSpot(editor.state)?.rows).toBe(4);
    choose("Spalte", "Spalte rechts einfügen");
    expect(tableSpot(editor.state)?.cols).toBe(4);
    choose("Spalte", "Spalte löschen");
    expect(tableSpot(editor.state)?.cols).toBe(3);
    const header = () => {
      fireEvent.click(within(tools).getByRole("button", { name: "Tabelle" }));
      return screen.getByRole("menuitemcheckbox", { name: "Erste Zeile ist Kopfzeile" });
    };
    expect(header()).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemcheckbox"));
    expect(tableSpot(editor.state)?.header).toBe(false);
    expect(header()).toHaveAttribute("aria-checked", "false");
    fireEvent.click(within(tools).getByRole("button", { name: "Tabelle" }));
    expect(screen.queryByRole("menu")).toBeNull();
    choose("Zeile", "Zeile löschen");
    expect(tableSpot(editor.state)?.rows).toBe(3);
  });

  it("löscht die Tabelle erst nach Bestätigung", async () => {
    const editor = setup();
    act(() => {
      editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
    });
    const tools = screen.getByRole("toolbar", { name: "Tabelle" });
    fireEvent.click(within(tools).getByRole("button", { name: "Tabelle" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Tabelle löschen …" }));
    expect(tableSpot(editor.state)).not.toBeNull();
    await confirmDialog("Löschen");
    expect(tableSpot(editor.state)).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Tabelle" })).toBeNull();
  });
  it("bietet an der Zeile mit der Schreibmarke Einfügen und Löschen an, nicht an der Kopfzeile", () => {
    // jsdom kennt kein Layout; ohne Bezugselement zeichnet die Tabelle keine Ränder
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
    const editor = setup();
    act(() => {
      editor.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run();
    });
    const rowButton = () => screen.queryByRole("button", { name: /einfügen und löschen$/ });
    expect(rowButton()).toBeNull();
    act(() => {
      editor.commands.goToNextCell();
      editor.commands.goToNextCell();
    });
    const { row } = tableSpot(editor.state) ?? {};
    expect(row).toBe(1);
    const button = rowButton();
    if (!button) {
      throw new Error("Knopf an der Zeile fehlt");
    }
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("menuitem", { name: "Zeile darüber einfügen" }));
    expect(tableSpot(editor.state)).toMatchObject({ rows: 4, row: 2 });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
