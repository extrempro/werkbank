import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Photos } from "../api";
import { ModelPhotos, type PhotoDraft } from "../ModelPhotos";
import type { PortRow } from "../PortRows";
import { layoutOf, savedLayouts, type Layouts } from "./layout";
import { blank, productPhoto, switchBack, switchFront } from "./testPictures";

const { read, encode, draw, search } = vi.hoisted(() => ({
  search: vi.fn(),
  read: vi.fn(),
  encode: vi.fn(),
  draw: vi.fn(),
}));
vi.mock("./image", async (original) => ({
  ...(await original<object>()),
  readPixels: read,
  encodePixels: encode,
  paint: vi.fn(),
}));
vi.mock("./search", async (original) => {
  const real = await original<typeof import("./search")>();
  return { ...real, searchPorts: search.mockImplementation(real.searchPorts) };
});
vi.mock("./drawFront", () => ({ drawFront: draw }));

const state: { rows: PortRow[]; layouts: Layouts; draft: PhotoDraft } = {
  rows: [],
  layouts: { vorn: [], hinten: [] },
  draft: {},
};
function Stage({
  kind = "switch",
  saved = null,
  first = [],
}: {
  kind?: string;
  saved?: Photos | null;
  first?: PortRow[];
}) {
  const [draft, setDraft] = useState<PhotoDraft>({});
  const [rows, setRows] = useState(first);
  const [layouts, setLayouts] = useState(() => savedLayouts(saved, first));
  const [name, setName] = useState("SW-24");
  Object.assign(state, { rows, layouts, draft });
  return (
    <>
      <button type="button" onClick={() => setName("SW-48")}>
        umbenennen
      </button>
      <ModelPhotos
        units={1}
        name={name}
        deviceKind={kind}
        rows={rows}
        saved={saved}
        draft={draft}
        layouts={layouts}
        onChange={(side, value) => setDraft((current) => ({ ...current, [side]: value }))}
        onLayout={(side, groups) =>
          setLayouts((current) => ({
            ...current,
            [side]: groups ?? savedLayouts(saved, first)[side],
          }))
        }
        onRows={setRows}
        onBusy={vi.fn()}
      />
    </>
  );
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const pick = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const open = (title: string) =>
  fireEvent.click(
    within(screen.getByRole("region", { name: title })).getByRole("button", {
      name: /^Foto (hinzufügen|und Anschlüsse bearbeiten)$/,
    }),
  );
const choose = (title = "Vorderseite") => {
  open(title);
  fireEvent.change(screen.getByLabelText(/^Foto wählen/), {
    target: { files: [new File(["x"], "bild.png", { type: "image/png" })] },
  });
};
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const take = async () => {
  press("Übernehmen");
  await closed();
};
/** Das Bild ist hier 1 mal 1 Bildpunkt groß: Orte sind Anteile */
const stage = () => {
  const found = document.querySelector<HTMLElement>(".photo-stage")!;
  found.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1, height: 1 }) as DOMRect;
  return found;
};
const drag = (from: [number, number], to = from) => {
  const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, button: 0 });
  fireEvent.pointerDown(stage(), at(from));
  fireEvent.pointerMove(stage(), at(to));
  fireEvent.pointerUp(stage(), at(to));
};

beforeEach(() => {
  // Erfundene Zeiger kennt jsdom nicht
  vi.spyOn(HTMLElement.prototype, "setPointerCapture").mockReturnValue();
  read.mockResolvedValue(switchFront());
  draw.mockReturnValue(blank(10, 5));
  // Die Vorschau verrät die Größe des Bildes, aus dem sie entstand
  encode.mockImplementation(({ width, height }: { width: number; height: number }) =>
    Promise.resolve({
      data: new Blob(["x"]),
      width: 1060,
      height: 100,
      preview: `data:,${width}x${height}`,
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Foto zuschneiden", () => {
  it("geht bei sicherem Fund gleich zu den Anschlüssen und lässt die Ecken nachstellen", async () => {
    read.mockResolvedValue(productPhoto());
    render(<Stage />);
    choose();
    expect(await screen.findByText("24-mal Kupfer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anschlüsse" })).toHaveAttribute(
      "aria-current",
      "step",
    );
    press("Zurück");
    const corner = screen.getByRole("button", { name: /^Ecke rechts oben/ });
    for (let turn = 0; turn < 10; turn += 1) {
      fireEvent.keyDown(corner, { key: "ArrowLeft", shiftKey: true });
    }
    press("Wieder wie erkannt");
    press("Weiter");
    expect(await screen.findByText("24-mal Kupfer")).toBeInTheDocument();
    await take();
    const img = screen.getByAltText("Vorderseite, Vorschau");
    expect(img.getAttribute("src")).toMatch(/^data:,10\d\dx/);
  });

  it("fragt nach, wenn kein Gerät zu erkennen ist, und nimmt auf Wunsch das ganze Bild", async () => {
    read.mockResolvedValue(blank(800, 600));
    render(<Stage />);
    choose();
    expect(await screen.findByText(/^Das Gerät ist nicht sicher erkannt/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Wieder wie erkannt" })).toBeNull();
    press("Ganzes Bild nehmen");
    expect(screen.queryByRole("button", { name: /^Ecke/ })).toBeNull();
    press("Doch zuschneiden");
    expect(screen.getByRole("button", { name: /^Ecke links oben/ })).toBeInTheDocument();
    press("Ganzes Bild nehmen");
    press("Weiter");
    expect(await screen.findByText("Welche Anschlüsse sind zu sehen?")).toBeInTheDocument();
    await take();
    expect(screen.getByAltText("Vorderseite, Vorschau")).toHaveAttribute("src", "data:,800x600");
    expect(screen.getByText("Keine Anschlüsse im Bild")).toBeInTheDocument();
  });

  it("nimmt den neuen Zuschnitt auch auf dem Umweg über das Foto", async () => {
    read.mockResolvedValue(productPhoto());
    render(<Stage />);
    choose();
    await screen.findByText("24-mal Kupfer");
    press("Zurück");
    press("Ganzes Bild nehmen");
    press("Zurück");
    press("Weiter");
    // Das ganze Bild: Anschlüsse sucht die Werkbank darauf nicht
    expect(await screen.findByText("Welche Anschlüsse sind zu sehen?")).toBeInTheDocument();
  });

  it("sucht auch dann nach Anschlüssen, wenn der unsichere Fund stimmte", async () => {
    read.mockResolvedValue(blank(800, 600));
    render(<Stage />);
    choose();
    await screen.findByText("Sitzen die vier Ecken auf den Ecken des Geräts?");
    press("Weiter");
    expect(await screen.findByRole("button", { name: "Übernehmen" })).toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("übernimmt nichts mehr, wenn das Fenster schon zu ist", async () => {
    let finish: (result: unknown) => void = () => undefined;
    encode.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<Stage />);
    choose();
    await screen.findByText("24-mal Kupfer");
    press("Übernehmen");
    await waitFor(() => expect(encode).toHaveBeenCalled());
    press("Fotofenster schließen");
    press("Verwerfen");
    await closed();
    finish({ data: new Blob(["x"]), width: 1060, height: 100, preview: "data:," });
    await Promise.resolve();
    expect(state).toMatchObject({ rows: [], draft: {} });
  });

  it("lässt hochkant fotografierte Leisten ganz", async () => {
    read.mockResolvedValue(blank(100, 1000));
    render(<Stage kind="leiste" />);
    choose("Rückseite");
    await screen.findByRole("button", { name: "Übernehmen" });
    await take();
    expect(screen.getByAltText("Rückseite, Vorschau")).toHaveAttribute("src", "data:,100x1000");
  });

  it("zeichnet auf Wunsch und bietet nach neuem Namen das Anpassen an", async () => {
    render(<Stage />);
    choose();
    await screen.findByText("24-mal Kupfer");
    press("Gezeichnet");
    await waitFor(() => expect(draw).toHaveBeenCalled());
    await take();
    expect(screen.getByAltText("Vorderseite, Vorschau")).toHaveAttribute("src", "data:,10x5");
    expect(draw.mock.calls[0]!.slice(2)).toEqual(["SW-24", 1]);
    expect(screen.queryByRole("button", { name: "Bild anpassen" })).toBeNull();
    press("umbenennen");
    press("Bild anpassen");
    await waitFor(() => expect(draw.mock.lastCall!.slice(2)).toEqual(["SW-48", 1]));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Bild anpassen" })).toBeNull());
  });

  it("fragt vor dem Schließen, wenn etwas verloren ginge", async () => {
    render(<Stage />);
    open("Vorderseite");
    fireEvent.keyDown(document, { key: "Escape" });
    await closed();
    choose();
    await screen.findByText("24-mal Kupfer");
    press("Fotofenster schließen");
    expect(screen.getByText("Foto verwerfen?")).toBeInTheDocument();
    press("Verwerfen");
    await closed();
    expect(state).toMatchObject({ rows: [], draft: {} });
  });
});

describe("Anschlüsse auf dem Bild", () => {
  it("trägt gefundene Anschlüsse beim Übernehmen selbst ein", async () => {
    render(<Stage />);
    choose();
    await screen.findByText("24-mal Kupfer");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Trägt am Modell ein: 24-mal Kupfer (neu), 4-mal LWL (neu)",
    );
    press(/^24-mal Kupfer/);
    pick("Zählt", "unten");
    await take();
    expect(state.rows).toMatchObject([
      { kind: "kupfer", count: "24", rows: 2, side: "vorn" },
      { kind: "lwl", count: "4", prefix: "SFP" },
    ]);
    expect(layoutOf(state.layouts.vorn, state.rows, "vorn")).toHaveLength(2);
    const [one, two] = state.layouts.vorn[0]!.holes;
    expect(one!.y).toBeGreaterThan(two!.y);
    // Wieder geöffnet ist alles noch da; was vom Bild kommt, bleibt als Zeile
    open("Vorderseite");
    expect(screen.getByRole("status")).toHaveTextContent("4-mal LWL (schon da)");
    press(/^4-mal LWL/);
    press("Alle 4 vom Bild nehmen");
    await take();
    expect(state.layouts.vorn).toHaveLength(1);
    expect(state.rows).toHaveLength(2);
  });

  it("tauscht Nummern und nimmt einzelne vom Bild", async () => {
    render(<Stage />);
    choose();
    await screen.findByText("24-mal Kupfer");
    fireEvent.click(stage(), { clientX: 310 / 1060, clientY: 0.3 });
    expect(screen.getByLabelText("Einzelner Anschluss")).toHaveValue("1");
    pick("Hat in Wirklichkeit Nummer", "2");
    expect(screen.getByLabelText("Einzelner Anschluss")).toHaveValue("2");
    press("Nummer 2 vom Bild nehmen");
    expect(screen.getByText("23-mal Kupfer")).toBeInTheDocument();
    await take();
    const [first] = state.layouts.vorn[0]!.holes;
    expect(first!.y).toBeGreaterThan(0.5);
  });

  it("macht aus zwei Öffnungen dicht nebeneinander einen LC-Anschluss", async () => {
    const holes = [0.1, 0.13, 0.2, 0.23].map((x) => ({ x, y: 0.3, w: 0.028, h: 0.3 }));
    const found = { id: 1, kind: "kupfer", plug: "" as const, rows: 1, holes };
    search.mockReturnValueOnce([{ ...found, order: "wechsel" }]);
    render(<Stage kind="patchfeld" />);
    choose();
    fireEvent.click(await screen.findByRole("button", { name: /^4-mal Kupfer/ }));
    press("Andere Art");
    press(/^LC klein/);
    expect(screen.getByRole("button", { name: /^2-mal LC/ })).toHaveFocus();
    // Doch einzelne: Der Weg zurück nimmt keine Öffnung weg
    press("Andere Art");
    press(/^SFP/);
    expect(screen.getByRole("button", { name: /^4-mal SFP/ })).toBeInTheDocument();
    press("Andere Art");
    press(/^LC klein/);
    await take();
    expect(state.rows).toMatchObject([{ kind: "lwl", plug: "LC", prefix: "LC", count: "2" }]);
    // Schon eingetragen: Eine andere Form ändert die Anzahl nicht mehr
    open("Vorderseite");
    press(/^2-mal LC/);
    press("Andere Art");
    press(/^SFP/);
    await take();
    expect(state.rows).toMatchObject([{ kind: "lwl", plug: "SFP", count: "2" }]);
  });

  it("fragt hinten nach der Art und erkennt Stromeingänge", async () => {
    read.mockResolvedValue(switchBack());
    render(<Stage />);
    choose("Rückseite");
    expect(await screen.findByText("Stimmt das so?")).toBeInTheDocument();
    expect(screen.getByText("2-mal Kaltgeräte-Eingang")).toBeInTheDocument();
    press(/^4-mal Stacking/);
    press("Übernehmen");
    expect(screen.getByText(/^Sag zuerst bei/)).toBeInTheDocument();
    press(/^LWL Form offen/);
    await take();
    expect(state.rows).toMatchObject([
      { kind: "lwl", prefix: "SFP", count: "4", side: "hinten" },
      { kind: "strom", plug: "C14", flow: "eingang", prefix: "Netzteil", count: "2" },
    ]);
    // Doch Stacking: dieselbe Zeile wird umgestellt, keine zweite angelegt
    open("Rückseite");
    press(/^4-mal LWL/);
    press("Andere Art");
    press(/^Stacking/);
    expect(screen.getByRole("button", { name: /^4-mal Stacking/ })).toHaveFocus();
    await take();
    expect(state.rows).toMatchObject([
      { kind: "stacking", prefix: "Stack", count: "4" },
      { kind: "strom" },
    ]);
  });

  it("setzt Anschlüsse per Klick, per Rahmen und mit den Pfeiltasten", async () => {
    render(<Stage kind="server" />);
    choose();
    expect(await screen.findByText("Welche Anschlüsse sind zu sehen?")).toBeInTheDocument();
    press(/^Kupfer/);
    expect(screen.getByRole("button", { name: "Fertig" })).toHaveFocus();
    drag([310 / 1060, 0.3]);
    drag([310 / 1060, 0.65]);
    // Schon gesetzt: zählt nicht doppelt
    drag([312 / 1060, 0.3]);
    expect(screen.getByText(/Auf dem Bild: 2\./)).toBeInTheDocument();
    // Esc beendet nur das Einzeichnen
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByText("2-mal Kupfer")).toBeInTheDocument();
    press("Weitere Anschlüsse einzeichnen");
    press(/^LWL/);
    drag([0.75, 0.3], [0.92, 0.9]);
    const count = () => screen.getByRole("group", { name: "Anzahl" }).textContent;
    const before = count();
    press("Mehr Anschlüsse");
    expect(count()).not.toBe(before);
    press("Weitere Anschlüsse einzeichnen");
    press(/^Große Kaltgeräte-Buchse/);
    press("Rahmen mit Pfeiltasten setzen");
    expect(screen.getByRole("button", { name: /^Rahmen, erste Ecke/ })).toHaveFocus();
    const corner = screen.getByRole("button", { name: /^Rahmen, zweite Ecke/ });
    fireEvent.keyDown(corner, { key: "ArrowRight", shiftKey: true });
    press("Rahmen nehmen");
    await take();
    expect(state.layouts.vorn.map(({ kind, plug }) => [kind, plug])).toEqual([
      ["kupfer", ""],
      ["lwl", ""],
      ["strom", "C19"],
    ]);
    expect(state.rows[2]).toMatchObject({ kind: "strom", plug: "C19", flow: "ausgang" });
  });
});

describe("Gespeichertes Foto", () => {
  const holes = [0.1, 0.2].map((x): [number, number, number, number] => [x, 0.2, 0.05, 0.4]);
  const saved: Photos = {
    vorn: { url: "/foto", width: 1060, height: 100, layout: [{ prefix: "SFP", holes }] },
    hinten: null,
  };
  const row: PortRow = {
    key: 0,
    id: null,
    kind: "lwl",
    custom: "",
    prefix: "SFP",
    count: "2",
    side: "vorn",
    rows: 1,
    poe: "",
    poeStandard: "",
    poePorts: "",
    flow: "",
    plug: "",
  };

  it("ändert nur die Anschlüsse, das Bild bleibt", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("bild"))),
    );
    render(<Stage saved={saved} first={[row]} />);
    open("Vorderseite");
    expect(await screen.findByText("2-mal LWL")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zuschnitt" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Gezeichnet" })).toBeNull();
    press(/^2-mal LWL/);
    pick("Einzelner Anschluss", "1");
    press("Nummer 1 vom Bild nehmen");
    expect(screen.getByRole("button", { name: /^1-mal LWL/ })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("1-mal LWL (bisher 2)");
    await take();
    expect(state.draft).toEqual({});
    expect(state.rows).toMatchObject([{ kind: "lwl", prefix: "SFP", count: "1" }]);
    expect(encode).not.toHaveBeenCalled();
  });

  it("sagt, wenn es sich nicht laden lässt, und nimmt ein neues", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("", { status: 404 }))),
    );
    render(<Stage saved={saved} first={[row]} />);
    open("Vorderseite");
    expect(await screen.findByText(/^Das gespeicherte Foto lässt sich nicht/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Foto wählen/)).toBeEnabled();
  });

  it("warnt, wenn Zeilen und Bild auseinanderlaufen", () => {
    render(<Stage saved={saved} first={[{ ...row, count: "4" }]} />);
    expect(screen.getByText(/passen nicht mehr zusammen/)).toBeInTheDocument();
    press("Foto der Vorderseite entfernen");
    expect(state.draft).toEqual({ vorn: "weg" });
    expect(screen.queryByText(/passen nicht mehr zusammen/)).toBeNull();
    press("Foto der Vorderseite behalten");
    expect(state.draft.vorn).toBeUndefined();
  });
});
