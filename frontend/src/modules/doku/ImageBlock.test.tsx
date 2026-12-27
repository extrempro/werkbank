import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/react";
import { resizeImage } from "../../components/resizeImage";
import type { DocJson } from "./api";
import { DokuEditor } from "./DokuEditor";
import { percentAt } from "./ImageResize";

vi.mock("../../components/resizeImage", () => ({ resizeImage: vi.fn() }));

const PAGE = "00000000-0000-4000-8000-000000000001";
const IMAGE = "11111111-1111-4111-8111-111111111111";
const OTHER = "00000000-0000-4000-8000-000000000002";
const COPY = "22222222-2222-4222-8222-222222222222";

// jsdom misst keine Textstellen; der Editor braucht das beim Scrollen zur Schreibmarke
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.mocked(resizeImage).mockResolvedValue({
    data: new Blob(["x"], { type: "image/png" }),
    width: 800,
    height: 600,
    preview: "data:image/png;base64,AAAA",
  });
  send.mockReset();
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Anfragen an die Bilder; der Editor fragt daneben nach der Adresse des Tresors */
const imageCalls = () => send.mock.calls.map(([url]) => url).filter((url) => /images/.test(url));

const answer = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );

const attrs = {
  id: IMAGE,
  alt: "Startfenster",
  caption: "Schritt 1",
  percent: 60,
  width: 800,
  height: 600,
};
const withImage: DocJson = {
  type: "doc",
  content: [{ type: "image", attrs }, { type: "paragraph" }],
};

function setup(content: DocJson, editable = true) {
  let editor: Editor | null = null;
  const { container } = render(
    <DokuEditor
      editable={editable}
      label="Inhalt"
      pageId={PAGE}
      content={content}
      onReady={(current) => {
        editor = current;
      }}
    />,
  );
  return { editor: editor as unknown as Editor, container };
}

const images = (editor: Editor) => {
  const found: Record<string, unknown>[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "image") {
      found.push({ ...node.attrs });
    }
  });
  return found;
};

const file = (type = "image/png", name = "bild.png") => new File(["abc"], name, { type });

describe("Doku: Bilder", () => {
  it("fügt ein Bild mit Beschreibung ein; ohne geht es nicht weiter", async () => {
    send.mockImplementation(() => answer(201, { id: IMAGE, width: 800, height: 600 }));
    const { editor } = setup({ type: "doc", content: [{ type: "paragraph" }] });
    fireEvent.click(screen.getByRole("button", { name: "Bild einfügen" }));
    const dialog = await screen.findByRole("dialog", { name: "Bild einfügen" });
    const insert = within(dialog).getByRole("button", { name: "Einfügen" });

    fireEvent.click(insert);
    expect(within(dialog).getByText("Wähle ein Bild aus.")).toBeVisible();

    const input = within(dialog).getByLabelText(/Bild \(PNG/);
    fireEvent.change(input, { target: { files: [file("image/svg+xml", "a.svg")] } });
    expect(await within(dialog).findByText("Das geht nur mit PNG, JPEG oder WebP.")).toBeVisible();

    fireEvent.change(input, { target: { files: [file()] } });
    expect(await within(dialog).findByAltText("Vorschau des Bilds")).toBeVisible();
    fireEvent.click(insert);
    expect(within(dialog).getByText(/Beschreibe kurz/)).toBeVisible();
    expect(imageCalls()).toEqual([]);

    fireEvent.change(within(dialog).getByLabelText(/Beschreibung/), {
      target: { value: " Startfenster " },
    });
    fireEvent.change(within(dialog).getByLabelText("Bildunterschrift"), {
      target: { value: "Schritt 1" },
    });
    fireEvent.click(within(dialog).getByLabelText("Mittel"));
    fireEvent.click(insert);
    await waitFor(() => expect(images(editor)).toEqual([attrs]));
    expect(imageCalls()).toEqual([`/api/doku/pages/${PAGE}/images`]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("nennt den Grund, wenn der Server das Bild ablehnt, und behält die Eingaben", async () => {
    send.mockImplementation(() =>
      answer(409, { detail: "Die Seite ist gesperrt (Ina Beispiel)." }),
    );
    const { editor } = setup({ type: "doc", content: [{ type: "paragraph" }] });
    // Bildschirmfoto aus der Zwischenablage
    fireEvent.paste(editor.view.dom, {
      clipboardData: { files: [file()], getData: () => "", types: ["Files"] },
    });
    const dialog = await screen.findByRole("dialog", { name: "Bild einfügen" });
    await within(dialog).findByAltText("Vorschau des Bilds");
    const alt = within(dialog).getByLabelText(/Beschreibung/);
    fireEvent.change(alt, { target: { value: "Startfenster" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Einfügen" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("gesperrt");
    expect(alt).toHaveValue("Startfenster");
    expect(images(editor)).toEqual([]);
  });

  it("fragt bei mehreren hineingezogenen Dateien nacheinander", async () => {
    send.mockImplementation(() => answer(201, { id: IMAGE, width: 800, height: 600 }));
    const { editor } = setup({ type: "doc", content: [{ type: "paragraph" }] });
    editor.view.posAtCoords = () => ({ pos: 1, inside: 0 });
    fireEvent.drop(editor.view.dom, {
      dataTransfer: { files: [file(), file("image/png", "zwei.png")], getData: () => "" },
    });
    for (const [name, note] of [
      ["bild.png", true],
      ["zwei.png", false],
    ] as const) {
      const dialog = await screen.findByRole("dialog", { name: "Bild einfügen" });
      expect(await within(dialog).findByText(name)).toBeVisible();
      expect(within(dialog).queryByText(/Danach kommt noch ein Bild/) !== null).toBe(note);
      await within(dialog).findByAltText("Vorschau des Bilds");
      fireEvent.change(within(dialog).getByLabelText(/Beschreibung/), { target: { value: name } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Einfügen" }));
      await waitFor(() => expect(images(editor).map((entry) => entry.alt)).toContain(name));
    }
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ändert die Angaben und entfernt mit Rückfrage", async () => {
    const { editor } = setup(withImage);
    fireEvent.click(await screen.findByAltText("Startfenster"));
    fireEvent.click(await screen.findByRole("button", { name: "Ändern" }));
    const dialog = await screen.findByRole("dialog", { name: "Bild ändern" });
    expect(within(dialog).queryByLabelText(/Bild \(PNG/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/Beschreibung/), { target: { value: "Neu" } });
    fireEvent.click(within(dialog).getByLabelText("Klein"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(images(editor)).toEqual([{ ...attrs, alt: "Neu", percent: 30 }]);
    // Danach ist das Bild wieder gewählt
    await act(() => new Promise((resolve) => window.setTimeout(resolve, 20)));

    fireEvent.click(await screen.findByRole("button", { name: "Entfernen" }));
    const ask = await screen.findByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: "Entfernen" }));
    await waitFor(() => expect(images(editor)).toEqual([]));
    expect(imageCalls()).toEqual([]);
  });

  it("zeigt beim Lesen Bild und Unterschrift, größer im Fenster, sonst die Beschreibung", async () => {
    const { container } = setup(withImage, false);
    const image = await screen.findByAltText("Startfenster");
    expect(image).toHaveAttribute("src", `/api/doku/pages/${PAGE}/images/${IMAGE}`);
    expect(screen.getByText("Schritt 1").tagName).toBe("FIGCAPTION");
    fireEvent.click(image);
    expect(screen.queryByRole("toolbar", { name: "Bild" })).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Schließen" }));
    fireEvent.click(screen.getByRole("button", { name: "Startfenster, größer ansehen" }));
    const dialog = await screen.findByRole("dialog", { name: "Bild: Startfenster" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.error(image);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/lässt sich nicht anzeigen: Startfenster/)).toBeVisible();
  });

  it("übernimmt Bilder von einer anderen Seite als Kopie", async () => {
    send.mockImplementation(() => answer(200, { id: COPY, width: 800, height: 600 }));
    const { editor } = setup(withImage);
    // Kopiert auf der anderen Seite
    const html = editor.getHTML().replace(`data-page="${PAGE}"`, `data-page="${OTHER}"`);
    expect(html).toContain(`data-page="${OTHER}"`);
    act(() => void editor.commands.clearContent());
    fireEvent.paste(editor.view.dom, {
      clipboardData: {
        files: [],
        types: ["text/html"],
        getData: (type: string) => (type === "text/html" ? html : ""),
      },
    });
    await waitFor(() => expect(images(editor)).toEqual([{ ...attrs, id: COPY }]));
    expect(imageCalls()).toEqual([`/api/doku/pages/${PAGE}/images/copy`]);
    const sent = send.mock.calls.find(([url]) => /copy/.test(url))?.[1].body;
    expect(JSON.parse(String(sent))).toEqual({ page_id: OTHER, image_id: IMAGE });

    // Fremdes HTML: keine Adressen, keine ungültigen Kennungen
    act(
      () =>
        void editor.commands.setContent(
          '<figure data-doku-image="../x"></figure><img src="https://example.com/a.png"><p>Text</p>',
        ),
    );
    expect(images(editor)).toEqual([]);
  });

  it("zeigt Rahmen, Leiste und Griff nur am gewählten Bild", async () => {
    const { editor, container } = setup(withImage);
    const bar = () => screen.queryByRole("toolbar", { name: "Bild" });
    const image = await screen.findByAltText("Startfenster");
    expect(bar()).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();

    fireEvent.click(image);
    await waitFor(() => expect(bar()).toBeVisible());
    expect(container.querySelector("figure")).toHaveAttribute("data-gewaehlt");
    const steps = within(bar() as HTMLElement);
    expect(steps.getByRole("button", { name: "Mittel" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(steps.getByRole("button", { name: "Klein" }));
    expect(images(editor)).toEqual([{ ...attrs, percent: 30 }]);
    // Das Bild bleibt gewählt
    await waitFor(() =>
      expect(steps.getByRole("button", { name: "Klein" })).toHaveAttribute("aria-pressed", "true"),
    );

    // Alles markiert ist kein gewähltes Bild
    act(() => void editor.commands.selectAll());
    await waitFor(() => expect(bar()).toBeNull());
    act(() => void editor.commands.setNodeSelection(0));
    await waitFor(() => expect(bar()).toBeVisible());
  });

  it("führt mit Tab in die Leiste und mit Esc zurück in den Text", async () => {
    const { editor } = setup(withImage);
    fireEvent.click(await screen.findByAltText("Startfenster"));
    const small = await screen.findByRole("button", { name: "Klein" });
    fireEvent.keyDown(editor.view.dom, { key: "Tab" });
    expect(small).toHaveFocus();
    fireEvent.keyDown(small, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Bild" })).toBeNull());
    expect(editor.state.selection.from).toBe(2);
    // Ebenso, wenn der Fokus noch im Text steht
    act(() => void editor.commands.setNodeSelection(0));
    await screen.findByRole("button", { name: "Klein" });
    fireEvent.keyDown(editor.view.dom, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Bild" })).toBeNull());
  });

  it("ändert die Breite am Griff mit den Pfeiltasten und zeigt sie gleich", async () => {
    const { editor, container } = setup(withImage);
    fireEvent.click(await screen.findByAltText("Startfenster"));
    const handle = await screen.findByRole("slider", { name: "Breite des Bilds" });
    expect(handle).toHaveAttribute("aria-valuetext", "60 % · Mittel");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(images(editor)).toEqual([{ ...attrs, percent: 55 }]);
    fireEvent.keyDown(handle, { key: "End" });
    expect(images(editor)).toEqual([{ ...attrs, percent: 100 }]);
    await waitFor(() => expect(container.querySelector("figure")?.style.width).toBe("100%"));
  });

  it("rechnet gezogene Pixel in Prozent um", () => {
    expect(percentAt(350, 700)).toBe(50);
    expect(percentAt(410, 700)).toBe(60);
    expect(percentAt(900, 700)).toBe(100);
    expect(percentAt(690, 700)).toBe(100);
    // Nie schmaler als 120 Pixel
    expect(percentAt(5, 700)).toBe(18);
  });
});
