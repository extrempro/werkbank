import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Photo } from "../api";
import type { NewPhoto } from "../ModelPhotos";
import type { PortRow } from "../PortRows";
import type { HoleGroup } from "./holes";
import { layoutOf } from "./layout";
import { PhotoField } from "./PhotoField";
import { blank, productPhoto, switchFront } from "./testPictures";

const { read, encode, draw } = vi.hoisted(() => ({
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
vi.mock("./drawFront", () => ({ drawFront: draw }));

const state: { rows: PortRow[]; groups: HoleGroup[]; value: NewPhoto | "weg" | undefined } = {
  rows: [],
  groups: [],
  value: undefined,
};
function Stage({
  kind = "switch",
  side = "vorn" as const,
  saved = null,
  first = [],
}: {
  kind?: string;
  side?: "vorn" | "hinten";
  saved?: Photo | null;
  first?: HoleGroup[];
}) {
  const [value, setValue] = useState<NewPhoto | "weg" | undefined>();
  const [groups, setGroups] = useState<HoleGroup[]>(first);
  const [rows, setRows] = useState<PortRow[]>([]);
  const [name, setName] = useState("SW-24");
  Object.assign(state, { rows, groups, value });
  return (
    <>
      <button type="button" onClick={() => setName("SW-48")}>
        umbenennen
      </button>
      <PhotoField
        side={side}
        units={1}
        name={name}
        deviceKind={kind}
        rows={rows}
        groups={groups}
        saved={saved}
        value={value}
        onChange={setValue}
        onGroups={(next) => setGroups(next ?? first)}
        onRows={setRows}
        onBusy={vi.fn()}
      />
    </>
  );
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const choose = () =>
  fireEvent.change(screen.getByLabelText(/^(Vorder|Rück)seite \(/), {
    target: { files: [new File(["x"], "bild.png", { type: "image/png" })] },
  });
const pick = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  read.mockResolvedValue(switchFront());
  draw.mockReturnValue(blank(10, 5));
  // Die Vorschau verrät die Breite des Bildes, aus dem sie entstand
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
  vi.clearAllMocks();
});

describe("Foto zuschneiden", () => {
  it("nimmt eine sicher erkannte Front ohne Nachfrage und lässt die Ecken nachstellen", async () => {
    read.mockResolvedValue(productPhoto());
    render(<Stage />);
    choose();
    expect(await screen.findByText("Zugeschnitten und gerade gezogen.")).toBeInTheDocument();
    const before = screen.getByAltText("Vorderseite, Vorschau").getAttribute("src");
    press("Ecken anpassen");
    const corner = screen.getByRole("button", { name: /^Ecke rechts oben/ });
    for (let turn = 0; turn < 10; turn += 1) {
      fireEvent.keyDown(corner, { key: "ArrowLeft", shiftKey: true });
    }
    await waitFor(() => expect(encode).toHaveBeenCalledTimes(2));
    press("Ecken übernehmen");
    await waitFor(() =>
      expect(screen.getByAltText("Vorderseite, Vorschau").getAttribute("src")).not.toBe(before),
    );
  });

  it("fragt nach, wenn kein Gerät zu erkennen ist, und nimmt auf Wunsch das ganze Bild", async () => {
    read.mockResolvedValue(blank(800, 600));
    render(<Stage />);
    choose();
    expect(await screen.findByText(/^Das Gerät ist nicht erkannt/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Wieder wie erkannt" })).toBeNull();
    press("Ganzes Bild nehmen");
    await waitFor(() =>
      expect(screen.getByAltText("Vorderseite, Vorschau")).toHaveAttribute("src", "data:,800x600"),
    );
    expect(screen.queryByRole("button", { name: "Gezeichnet" })).toBeNull();
    press("Doch zuschneiden");
    expect(await screen.findByRole("button", { name: /^Ecke links oben/ })).toBeInTheDocument();
  });

  it("lässt hochkant fotografierte Leisten ganz", async () => {
    read.mockResolvedValue(blank(100, 1000));
    render(<Stage kind="leiste" side="hinten" />);
    choose();
    expect(await screen.findByAltText("Rückseite, Vorschau")).toHaveAttribute(
      "src",
      "data:,100x1000",
    );
    expect(screen.getByRole("button", { name: "Doch zuschneiden" })).toBeInTheDocument();
  });

  it("zeichnet auf Wunsch und bietet nach neuem Namen das Anpassen an", async () => {
    render(<Stage />);
    choose();
    await screen.findByText("Zugeschnitten und gerade gezogen.");
    press("Gezeichnet");
    await waitFor(() =>
      expect(screen.getByAltText("Vorderseite, Vorschau")).toHaveAttribute("src", "data:,10x5"),
    );
    expect(draw.mock.calls[0]!.slice(2)).toEqual(["SW-24", 1]);
    expect(screen.queryByRole("button", { name: "Bild anpassen" })).toBeNull();
    press("umbenennen");
    press("Bild anpassen");
    await waitFor(() =>
      expect(draw).toHaveBeenLastCalledWith(expect.anything(), state.groups, "SW-48", 1),
    );
  });

  it("sucht nur bei Geräten mit Netzwerkanschlüssen von selbst", async () => {
    render(<Stage kind="usv" side="hinten" />);
    choose();
    await screen.findByAltText("Rückseite, Vorschau");
    expect(state.groups).toEqual([]);
    press("Anschlüsse im Foto suchen");
    expect(state.groups).toHaveLength(2);
  });
});

describe("Anschlüsse auf dem Bild", () => {
  it("trägt gefundene Anschlüsse als Zeilen ein und meldet Abweichungen", async () => {
    render(<Stage />);
    choose();
    expect(await screen.findByText("Block 1: 24-mal Kupfer")).toBeInTheDocument();
    expect(screen.getByText(/^Noch nicht alle Blöcke passen/)).toBeInTheDocument();
    press("Bei den Anschlüssen eintragen");
    expect(state.rows).toMatchObject([
      { kind: "kupfer", count: "24", rows: 2, side: "vorn" },
      { kind: "lwl", count: "4", prefix: "SFP" },
    ]);
    expect(screen.getByText(/^Alle Blöcke stehen oben/)).toBeInTheDocument();
    press("Block 2 vom Bild nehmen");
    expect(layoutOf(state.groups, state.rows, "vorn")).toHaveLength(1);
    pick("Zählweise von Block 1", "unten");
    expect(state.groups[0]!.holes[0]!.y).toBeGreaterThan(state.groups[0]!.holes[1]!.y);
  });

  it("tauscht Nummern und nimmt einzelne vom Bild", async () => {
    render(<Stage />);
    choose();
    await screen.findByText("Block 1: 24-mal Kupfer");
    const stage = document.querySelector(".photo-stage")!;
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1, height: 1 }) as DOMRect;
    const [one, two] = state.groups[0]!.holes;
    fireEvent.click(stage, { clientX: one!.x + 0.001, clientY: one!.y + 0.01 });
    expect(screen.getByLabelText("Anschluss")).toHaveValue("1");
    expect(screen.getByRole("button", { name: "Tauschen" })).toBeDisabled();
    pick("Tauschen mit Nummer", "2");
    press("Tauschen");
    expect(state.groups[0]!.holes.slice(0, 2)).toEqual([two, one]);
    expect(screen.getByLabelText("Anschluss")).toHaveValue("2");
    press("Vom Bild nehmen");
    expect(state.groups[0]!.holes).toHaveLength(23);
    expect(state.groups[0]!.holes[0]).toEqual(two);
  });

  it("fügt einen Block Steckdosen am gespeicherten Foto hinzu", () => {
    const saved = { url: "/foto", width: 1600, height: 160, layout: [] };
    render(<Stage kind="leiste" side="hinten" saved={saved} />);
    press("Block hinzufügen");
    pick("Anzahl", "6");
    pick("Reihen", "1");
    pick("Art", "strom:C19");
    const corner = screen.getByRole("button", { name: /^Rahmen, zweite Ecke/ });
    fireEvent.keyDown(corner, { key: "ArrowRight", shiftKey: true });
    press("Block übernehmen");
    expect(state.groups).toMatchObject([{ kind: "strom", plug: "C19", rows: 1 }]);
    expect(state.groups[0]!.holes).toHaveLength(6);
    press("Bei den Anschlüssen eintragen");
    expect(state.rows).toMatchObject([
      { kind: "strom", plug: "C19", flow: "ausgang", prefix: "C19", count: "6", side: "hinten" },
    ]);
    const item = within(screen.getByRole("list")).getByRole("listitem");
    expect(within(item).getByLabelText("Zeile von Block 1")).toHaveDisplayValue("6-mal C19");
    pick("Zeile von Block 1", "");
    expect(screen.getByRole("button", { name: "Bei den Anschlüssen eintragen" })).toBeVisible();
  });
});
