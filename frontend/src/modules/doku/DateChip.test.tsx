import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/react";
import { DokuEditor } from "./DokuEditor";
import { dayFromToday, dayText, insertDay, validDay } from "./DateChip";
import { collectHeadings } from "./toc";
import type { DocJson } from "./api";

// jsdom misst keine Textstellen; der Editor braucht das beim Scrollen zur Schreibmarke
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

afterEach(cleanup);

const withDate = (type: string, attrs?: Record<string, unknown>): DocJson => ({
  type: "doc",
  content: [
    {
      type,
      ...(attrs ? { attrs } : {}),
      content: [
        { type: "text", text: "Wartung am " },
        { type: "date", attrs: { day: "2028-02-29" } },
      ],
    },
  ],
});

function setup(content: DocJson, editable = true) {
  let editor: Editor | null = null;
  const { container } = render(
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
  return { editor: editor as Editor, container };
}

const days = (editor: Editor) => {
  const found: unknown[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "date") {
      found.push(node.attrs.day);
    }
  });
  return found;
};

describe("Doku: Datum im Text", () => {
  it("nimmt nur Tage an, die auch der Server annimmt", () => {
    expect(validDay("2028-02-29")).toBe(true);
    for (const value of ["2027-02-29", "29.02.2028", "0002-01-01", "3000-01-01", "", null, 5]) {
      expect(validDay(value)).toBe(false);
    }
    expect(dayText("2028-02-29")).toBe("29.02.2028");
    expect(dayText(null)).toBe("Datum fehlt");
  });

  it("fügt über die Leiste ein: heute ist vorgewählt, „Morgen“ wählt den nächsten Tag", async () => {
    const { editor } = setup({ type: "doc", content: [{ type: "paragraph" }] });
    fireEvent.click(screen.getByRole("button", { name: "Datum einfügen" }));
    const dialog = await screen.findByRole("dialog", { name: "Datum einfügen" });
    const input = within(dialog).getByLabelText("Tag");
    expect(input).toHaveValue(dayFromToday());
    fireEvent.click(within(dialog).getByRole("button", { name: "Morgen" }));
    expect(input).toHaveValue(dayFromToday(1));

    // Leeres Feld: Hinweis statt Einfügen
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Einfügen" }));
    expect(within(dialog).getByText(/Wähle einen Tag/)).toBeVisible();
    expect(days(editor)).toEqual([]);

    fireEvent.change(input, { target: { value: "2028-02-29" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Einfügen" }));
    expect(days(editor)).toEqual(["2028-02-29"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ändert und entfernt per Klick auf das Datum", async () => {
    const { editor } = setup(withDate("paragraph"));
    fireEvent.click(await screen.findByRole("button", { name: "Datum ändern: 29.02.2028" }));
    let dialog = await screen.findByRole("dialog", { name: "Datum ändern" });
    fireEvent.change(within(dialog).getByLabelText("Tag"), { target: { value: "2028-03-01" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(days(editor)).toEqual(["2028-03-01"]);

    fireEvent.click(await screen.findByRole("button", { name: "Datum ändern: 01.03.2028" }));
    dialog = await screen.findByRole("dialog", { name: "Datum ändern" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Entfernen" }));
    await waitFor(() => expect(days(editor)).toEqual([]));
    expect(editor.getText()).toContain("Wartung am");
  });

  it("zeigt beim Lesen nur den Text, ohne Knopf", async () => {
    const { container } = setup(withDate("paragraph"), false);
    const time = await screen.findByText("29.02.2028");
    expect(time).toHaveAttribute("datetime", "2028-02-29");
    expect(time).toHaveAttribute("title", "Dienstag");
    expect(container.querySelector("button")).toBeNull();
  });

  it("bleibt beim Kopieren als HTML erhalten und zählt als Text der Überschrift", () => {
    const { editor } = setup(withDate("heading", { level: 2 }));
    expect(collectHeadings(editor.state.doc)[0]?.text).toBe("Wartung am 29.02.2028");
    const html = editor.getHTML();
    act(() => {
      editor.commands.setContent(html);
    });
    expect(days(editor)).toEqual(["2028-02-29"]);
    // Ungültige Tage aus fremdem HTML werden kein Datum
    act(() => {
      editor.commands.setContent('<p><time data-doku-day="2027-02-29">x</time></p>');
    });
    expect(days(editor)).toEqual([]);
    act(() => insertDay(editor, "2028-03-01"));
    expect(days(editor)).toEqual(["2028-03-01"]);
  });
});
