import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/react";
import { useState } from "react";
import { DokuEditor } from "./DokuEditor";
import { DokuToc } from "./DokuToc";
import { collectHeadings } from "./toc";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const h = (level: number, text: string) => ({
  type: "heading",
  attrs: { level },
  content: text ? [{ type: "text", text }] : undefined,
});

const DOC = {
  type: "doc",
  content: [
    { type: "toc", attrs: { levels: 2, numbered: true } },
    h(1, "Überblick"),
    h(2, "Ziele"),
    h(3, "Kleinkram"),
    h(1, "Zeitplan"),
    h(2, ""),
    h(2, "Täglich"),
  ],
};

function Page({ editable = false }: { editable?: boolean }) {
  const [editor, setEditor] = useState<Editor | null>(null);
  return (
    <>
      <DokuEditor editable={editable} label="Inhalt" content={DOC} onReady={setEditor} />
      <DokuToc editor={editor} onHide={() => undefined} />
    </>
  );
}

describe("Inhaltsverzeichnis", () => {
  it("sammelt Überschriften mit Nummern und lässt leere aus", () => {
    let editor: Editor | null = null;
    render(
      <DokuEditor
        editable={false}
        label="Inhalt"
        content={DOC}
        onReady={(current) => {
          editor = current;
        }}
      />,
    );
    const found = collectHeadings((editor as unknown as Editor).state.doc);
    expect(found.map((x) => `${x.number} ${x.text}`)).toEqual([
      "1 Überblick",
      "1.1 Ziele",
      "1.1.1 Kleinkram",
      "2 Zeitplan",
      "2.1 Täglich",
    ]);
    expect(collectHeadings((editor as unknown as Editor).state.doc, 1)).toHaveLength(2);
  });

  it("zeigt „Auf dieser Seite“ und den Baustein mit den gewählten Ebenen", async () => {
    render(<Page />);
    const side = await screen.findByRole("navigation", { name: "Inhalt der Seite" });
    expect(
      within(side)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Überblick", "Ziele", "Kleinkram", "Zeitplan", "Täglich"]);
    const block = screen.getByRole("navigation", { name: "Inhaltsverzeichnis" });
    // Ebene 3 fehlt im Baustein (bis Ebene 2), nummeriert
    expect(
      within(block)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["1 Überblick", "1.1 Ziele", "2 Zeitplan", "2.1 Täglich"]);
    const heading = screen.getByRole("heading", { name: "Zeitplan" });
    const scroll = vi.fn();
    heading.scrollIntoView = scroll;
    fireEvent.click(within(side).getByRole("link", { name: "Zeitplan" }));
    await vi.waitFor(() => expect(scroll).toHaveBeenCalled());
  });

  it("stellt den Baustein ein und folgt neuen Überschriften", async () => {
    let editor: Editor | null = null;
    render(
      <DokuEditor
        editable
        label="Inhalt"
        content={DOC}
        onReady={(current) => {
          editor = current;
        }}
      />,
    );
    const block = screen.getByRole("navigation", { name: "Inhaltsverzeichnis" });
    fireEvent.click(screen.getByRole("button", { name: "Inhaltsverzeichnis einstellen" }));
    const dialog = await screen.findByRole("dialog", { name: "Inhaltsverzeichnis einstellen" });
    fireEvent.change(within(dialog).getByLabelText("Überschriften bis Ebene"), {
      target: { value: "1" },
    });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Nummeriert" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await vi.waitFor(() =>
      expect(
        within(block)
          .getAllByRole("link")
          .map((a) => a.textContent),
      ).toEqual(["Überblick", "Zeitplan"]),
    );
    act(() => {
      (editor as unknown as Editor)
        .chain()
        .insertContentAt((editor as unknown as Editor).state.doc.content.size, h(1, "Neu"))
        .run();
    });
    await vi.waitFor(() =>
      expect(
        within(block)
          .getAllByRole("link")
          .map((a) => a.textContent),
      ).toContain("Neu"),
    );
  });
});
