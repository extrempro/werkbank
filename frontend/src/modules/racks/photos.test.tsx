import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Catalog, Mounted, Photos, RackModel, RoomData } from "./api";
import { blank, switchFront } from "./photo/testPictures";
import { ModelsPage } from "./ModelsPage";
import { fillsPlace } from "./RackDrawing";
import { RoomPage } from "./RoomPage";

const { read, encode } = vi.hoisted(() => ({ read: vi.fn(), encode: vi.fn() }));
// jsdom hat keine Zeichenfläche: Lesen und Verpacken des Bildes sind nachgestellt
vi.mock("./photo/image", async (original) => ({
  ...(await original<object>()),
  readPixels: read,
  encodePixels: encode,
  paint: vi.fn(),
}));

const front = { url: "/api/racks/modelle/3/foto/vorn?v=1", width: 800, height: 80, layout: [] };
const back = { ...front, url: "/api/racks/modelle/3/foto/hinten?v=2" };
const none: Photos = { vorn: null, hinten: null };
const model: RackModel = {
  id: 3,
  name: "Switch 24",
  kind: "switch",
  kind_text: "Switch",
  passive: false,
  units: 1,
  half_depth: false,
  ports: [],
  ports_text: "",
  inventory_model: null,
  photos: { vorn: front, hinten: null },
  build: "",
  devices: 0,
  former: [],
  old_names: [],
};
const catalog: Catalog = {
  models: [model],
  fields: [],
  kinds: [{ key: "switch", name: "Switch", rule: "aktiv" }],
  inventory_models: [],
  roles: [],
  can_create_roles: true,
  role_areas: [],
  can_create: true,
  can_manage: true,
};

type Answer = (method: string, path: string) => { status?: number; body: unknown };
/** Antwortet auf alles und merkt sich „Methode Adresse“ */
function serve(answer: Answer): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push(`${method} ${path}`);
      const { status = 200, body } =
        path === "/api/racks/kabelnummern"
          ? { body: { ranges: [], can_edit: false } }
          : answer(method, path);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}
const changes = (calls: string[]) => calls.filter((call) => !call.startsWith("GET"));
type Title = "Vorderseite" | "Rückseite";
const card = (title: Title) => within(screen.getByRole("region", { name: title }));
const photoWindow = (title: Title) =>
  within(screen.getByRole("dialog", { name: new RegExp(`^${title}`) }));
/** Fotofenster öffnen und eine Datei wählen */
const choose = (title: Title, file: File) => {
  fireEvent.click(card(title).getByRole("button", { name: /^Foto (hinzufügen|und Anschlüsse)/ }));
  fireEvent.change(photoWindow(title).getByLabelText(/^Foto wählen/), {
    target: { files: [file] },
  });
};
const apply = async (title: Title) => {
  const button = await photoWindow(title).findByRole("button", { name: "Übernehmen" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(card(title).getByAltText(`${title}, Vorschau`)).toBeInTheDocument());
};
const SMALL = { data: new Blob(["klein"], { type: "image/webp" }), width: 800, height: 80 };
const picture = new File(["x"], "switch.png", { type: "image/png" });

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  // Eine eng zugeschnittene Front: Sie gilt ohne Nachfrage
  read.mockResolvedValue(switchFront());
  encode.mockResolvedValue({ ...SMALL, preview: "data:image/webp;base64,eA==" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const save = () =>
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Modell anlegen" }),
  );

describe("Fotos am Modell", () => {
  it("lädt ein neues hoch und entfernt das alte erst beim Speichern", async () => {
    window.history.replaceState(null, "", "/?auswahl=modell-3");
    const calls = serve((method) => ({ body: method === "GET" ? catalog : { id: 3 } }));
    render(<ModelsPage />);
    expect(await screen.findAllByText("mit Foto von vorn")).not.toHaveLength(0);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    fireEvent.click(screen.getByRole("button", { name: "Foto der Vorderseite entfernen" }));
    expect(screen.getByText("Wird beim Speichern entfernt.")).toBeInTheDocument();
    choose("Rückseite", picture);
    await photoWindow("Rückseite").findByRole("button", { name: "Übernehmen" });
    // Hinten ist die Art geraten: Erst nach der Antwort geht es weiter
    fireEvent.click(photoWindow("Rückseite").getByRole("button", { name: "Übernehmen" }));
    for (const kind of ["Kupfer", "LWL"]) {
      fireEvent.click(
        await screen.findByRole("button", { name: new RegExp(`^${kind} (RJ|Form)`) }),
      );
    }
    await apply("Rückseite");
    expect(changes(calls)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("„Switch 24“ ist gespeichert.")).toBeInTheDocument();
    expect(changes(calls)).toEqual([
      "PUT /api/racks/modelle/3",
      "DELETE /api/racks/modelle/3/foto/vorn",
      "PUT /api/racks/modelle/3/foto/hinten",
      "PUT /api/racks/modelle/3/foto/hinten/anschluesse",
    ]);
  });

  it("nimmt nur Bilder und sagt es an der Fläche", async () => {
    window.history.replaceState(null, "", "/?auswahl=modell-3");
    serve(() => ({ body: catalog }));
    render(<ModelsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    await screen.findByText("Fotos (freiwillig)");
    const again = (file: File) =>
      fireEvent.change(screen.getByLabelText(/^Foto wählen/), { target: { files: [file] } });
    choose("Rückseite", new File(["<svg/>"], "bild.svg", { type: "image/svg+xml" }));
    expect(await screen.findByText("Das geht nur mit PNG, JPEG oder WebP.")).toBeInTheDocument();
    read.mockRejectedValueOnce(new Error("kaputt"));
    again(picture);
    expect(await screen.findByText("Das Bild lässt sich nicht lesen.")).toBeInTheDocument();
    read.mockResolvedValueOnce(blank(800, 16));
    again(picture);
    expect(await screen.findByText("Das Bild ist zu klein oder zu schmal.")).toBeInTheDocument();
    fireEvent.click(photoWindow("Rückseite").getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByAltText("Rückseite, Vorschau")).toBeNull();
  });

  it("sperrt die Knöpfe, solange ein Bild entsteht", async () => {
    window.history.replaceState(null, "", "/?auswahl=modell-3");
    serve(() => ({ body: catalog }));
    render(<ModelsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    fireEvent.click(await screen.findByRole("button", { name: "Foto der Vorderseite entfernen" }));
    choose("Vorderseite", picture);
    expect(screen.getByText("Bild wird vorbereitet …")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Foto wählen/)).toBeDisabled();
    let finish: (image: unknown) => void = () => undefined;
    encode.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const button = await screen.findByRole("button", { name: "Übernehmen" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(encode).toHaveBeenCalled());
    expect(button).toBeDisabled();
    finish({ ...SMALL, height: 16, preview: "data:,schmal" });
    expect(await screen.findByText("Das Bild ist zu klein oder zu schmal.")).toBeInTheDocument();
    encode.mockResolvedValue({ ...SMALL, preview: "data:,gut" });
    await apply("Vorderseite");
    expect(screen.getByAltText("Vorderseite, Vorschau")).toHaveAttribute("src", "data:,gut");
  });

  it("nimmt ein schon entferntes Foto als erledigt und behält den Fokus", async () => {
    window.history.replaceState(null, "", "/?auswahl=modell-3");
    serve((method) =>
      method === "DELETE"
        ? { status: 404, body: { detail: "Dieses Foto gibt es nicht mehr." } }
        : { body: method === "GET" ? catalog : { id: 3 } },
    );
    render(<ModelsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    const button = await screen.findByRole("button", { name: "Foto der Vorderseite entfernen" });
    // Der Dialog setzt den Fokus nach dem Öffnen selbst; erst danach darf der Test ihn setzen
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Switch 24 bearbeiten" })).toHaveFocus(),
    );
    button.focus();
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Foto der Vorderseite behalten" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("„Switch 24“ ist gespeichert.")).toBeInTheDocument();
  });

  it("legt ein neues Modell nach einem Fehler beim Foto nicht doppelt an", async () => {
    window.history.replaceState(null, "", "/?auswahl=modell-neu");
    let broken = true;
    const calls = serve((method, path) => {
      if (path.includes("/foto/") && broken) {
        return { status: 413, body: { detail: "Das Foto ist größer als 1 MB." } };
      }
      return { body: method === "GET" ? catalog : { id: 9 } };
    });
    render(<ModelsPage />);
    fireEvent.change(await screen.findByLabelText(/^Name des Modells/), {
      target: { value: "Switch 48" },
    });
    fireEvent.change(screen.getByLabelText(/^Art/), { target: { value: "switch" } });
    choose("Vorderseite", picture);
    await apply("Vorderseite");
    save();
    expect(
      await screen.findByText(/Das Modell ist gespeichert, ein Foto aber nicht/),
    ).toBeInTheDocument();
    broken = false;
    // Das Modell gibt es jetzt, also wird es bearbeitet
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() =>
      expect(changes(calls)).toEqual([
        "POST /api/racks/modelle",
        "PUT /api/racks/modelle/9/foto/vorn",
        "PUT /api/racks/modelle/9",
        "PUT /api/racks/modelle/9/foto/vorn",
        // Auf dem Foto eines Switches erkennt die Werkbank die Anschlüsse
        "PUT /api/racks/modelle/9/foto/vorn/anschluesse",
      ]),
    );
  });
});

describe("Fotos im Rack", () => {
  const device: Mounted = {
    id: 1,
    name: "sw-01",
    kind: "switch",
    kind_text: "Switch",
    active: true,
    unit: 1,
    units: 1,
    side: "vorn",
    half_depth: false,
    can_edit: false,
    photos: { vorn: front, hinten: back },
    model: "",
    stack: null,
    media: [],
  };
  const rack = { id: 5, name: "A1", units: 4, used: 1, note: "", can_edit: false };
  const room = (photos: Photos) =>
    ({
      room: { id: 5, name: "0.01", description: "", kind: "serverraum" },
      racks: [{ rack, devices: [{ ...device, photos }], upright: [] }],
      loose: [],
      has_plan: false,
      can_create: false,
      can_order: false,
      runs: [],
    }) as unknown as RoomData;
  const shown = () =>
    document.querySelector<HTMLImageElement>(".rack-photo")?.getAttribute("src") ?? null;

  it("zeigt je Seite das passende Foto und merkt sich „Fotos“ aus", async () => {
    serve(() => ({ body: room(device.photos) }));
    const view = render(<RoomPage id={5} />);
    expect(await screen.findByRole("link", { name: /sw-01/ })).toBeInTheDocument();
    expect(shown()).toBe(front.url);
    expect(document.querySelector(".rack-device-kind")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hinten" }));
    expect(shown()).toBe(back.url);
    const photos = screen.getByRole("button", { name: "Fotos", pressed: true });
    fireEvent.click(photos);
    expect(photos).toHaveAttribute("aria-pressed", "false");
    expect(shown()).toBeNull();
    view.unmount();
    render(<RoomPage id={5} />);
    await screen.findByRole("link", { name: /sw-01/ });
    expect(shown()).toBeNull();
  });

  it("zeigt die Zeichnung, wenn sich ein Foto nicht laden lässt", async () => {
    serve(() => ({ body: room(device.photos) }));
    render(<RoomPage id={5} />);
    await screen.findByRole("link", { name: /sw-01/ });
    fireEvent.error(document.querySelector(".rack-photo")!);
    expect(shown()).toBeNull();
    expect(document.querySelector(".rack-device-kind")).toHaveTextContent("Switch");
  });

  it("verzerrt nur, was ohnehin fast passt", () => {
    expect(fillsPlace(front, 1)).toBe(true);
    expect(fillsPlace(front, 2)).toBe(false);
    expect(fillsPlace({ ...front, height: 800 }, 1)).toBe(false);
  });

  it("bietet ohne Fotos keine Auswahl an", async () => {
    serve(() => ({ body: room(none) }));
    render(<RoomPage id={5} />);
    await screen.findByRole("link", { name: /sw-01/ });
    expect(screen.queryByRole("button", { name: "Fotos" })).toBeNull();
  });
});
