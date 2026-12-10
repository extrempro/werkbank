import { act, fireEvent, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/react";
import { DokuEditor, DIAGRAM_EXAMPLE } from "./DokuEditor";
import type { DocJson } from "./api";
import { errorText, styleKey, styleRules, toImage } from "./mermaid";

const render_ = vi.hoisted(() => vi.fn());
vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render: render_ } }));

afterEach(() => {
  cleanup();
  render_.mockReset();
});

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 320px;" viewBox="0 0 320.5 140" aria-roledescription="flowchart-v2"><title>Ablauf</title><desc>Vom Antrag zur Freigabe</desc><g><text>A</text></g></svg>';

describe("Doku: Diagramme (Mermaid)", () => {
  it("macht aus dem SVG ein Bild mit fester Größe und Beschreibung", () => {
    const image = toImage(SVG);
    expect(image).toMatchObject({
      ok: true,
      alt: "Ablauf: Vom Antrag zur Freigabe",
      width: 321,
      height: 140,
    });
    if (!image.ok) throw new Error("kein Bild");
    expect(image.src.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    const svg = decodeURIComponent(image.src.split(",")[1] ?? "");
    expect(svg).toContain('width="321"');
    expect(svg).not.toContain("max-width");
  });

  it("nennt ohne Titel die Art des Diagramms", () => {
    const image = toImage(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" aria-roledescription="gantt"/>',
    );
    expect(image.ok && image.alt).toBe("Zeitplan");
    expect(toImage("<html/>").ok).toBe(false);
  });

  it("übernimmt die Styles des Diagramms für das Messen unter der CSP", () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" id="doku-diagramm-7"><style>#doku-diagramm-7{font-size:16px;}#doku-diagramm-7 .node .label text{text-anchor:middle;}</style></svg>';
    expect(styleRules(svg, "doku-diagramm-7")).toBe(
      'svg[id^="doku-diagramm-"]{font-size:16px;}svg[id^="doku-diagramm-"] .node .label text{text-anchor:middle;}',
    );
    expect(styleRules("<svg/>", "x")).toBe("");
    // je Darstellung und Diagrammtyp; mit Einstellungen im Code nicht zwischengespeichert
    expect(styleKey("flowchart TD\n A --> B", "dark")).toBe("dark:flowchart");
    expect(styleKey("%%{init: {}}%%\nflowchart TD", "default")).toBeNull();
    expect(styleKey("---\ntitle: x\n---\ngraph TD", "default")).toBeNull();
  });

  it("kürzt Fehlermeldungen auf die ersten Zeilen", () => {
    expect(
      errorText(new Error("Parse error on line 2:\na --> \n---^\nExpecting X\nmehr\nnoch mehr")),
    ).toBe("Parse error on line 2:\na -->\n---^\nExpecting X");
    expect(errorText("")).toBe("Das Diagramm enthält einen Fehler.");
  });

  it("zeichnet im Codeblock „Mermaid“ ein Bild; beim Lesen ist der Code eingeklappt", async () => {
    render_.mockResolvedValue({ svg: SVG });
    const content: DocJson = {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "mermaid" },
          content: [{ type: "text", text: DIAGRAM_EXAMPLE }],
        },
      ],
    };
    const { container } = render(<DokuEditor editable={false} label="Inhalt" content={content} />);
    expect(await screen.findByRole("img", { name: /^Ablauf/ })).toBeInTheDocument();
    expect(render_).toHaveBeenCalledWith(
      expect.stringMatching(/^doku-diagramm-/),
      DIAGRAM_EXAMPLE.trim(),
    );
    expect(container.querySelector(".doku-code")).toHaveClass("doku-code-hidden");
    const toggle = screen.getByRole("button", { name: "Code anzeigen" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    act(() => toggle.click());
    expect(container.querySelector(".doku-code")).not.toHaveClass("doku-code-hidden");
  });

  it("zeigt beim Bearbeiten das Diagramm, den Code auf Wunsch, Fehler als Meldung", async () => {
    render_.mockRejectedValue(new Error("Parse error on line 1:\nExpecting 'NEWLINE'"));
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
    act(() => {
      (editor as unknown as Editor)
        .chain()
        .insertContent({
          type: "codeBlock",
          attrs: { language: "mermaid" },
          content: [{ type: "text", text: "flowchart LR\n  A -->" }],
        })
        .run();
    });
    expect(
      await screen.findByText("Das Diagramm kann nicht gezeichnet werden.", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Parse error on line 1/)).toBeInTheDocument();
    // Ohne Schreibmarke im Block nur die Grafik; „Code anzeigen“ blendet ihn ein
    const toggle = screen.getByRole("button", { name: "Code anzeigen" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".doku-code-hidden")).not.toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Code ausblenden" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(document.querySelector(".doku-code-hidden")).toBeNull();
  });
});
