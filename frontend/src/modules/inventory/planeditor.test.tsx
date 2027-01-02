import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Floor, Room, RoomBody } from "./api";
import { PlanEditor } from "./PlanEditor";

// Zeichenfläche 1024 × 1024: der Grundriss (quadratisch, 1000) liegt mit 12 Rand im Maßstab 1
const EDGE = 12;

function room(id: number, name: string, extra: Partial<Room> = {}): Room {
  return {
    id,
    name,
    description: "",
    kind: "",
    x: 10,
    y: 10,
    w: 20,
    h: 20,
    corners: null,
    hardware: 0,
    workplaces: 0,
    workplaces_free: 0,
    people: [],
    ...extra,
  };
}

const start: Floor = {
  id: 4,
  name: "Erdgeschoss",
  position: 0,
  section_id: 3,
  section: "Bauteil A",
  site_id: 2,
  site: "Haus Nord",
  city_id: 1,
  city: "Musterstadt",
  plan: { url: "/plan", width: 1000, height: 1000, rotation: 0 },
  rooms: [room(1, "0.11"), room(2, "0.12", { x: 60 })],
  workplaces: [],
};

let floor: Floor;
let calls: { method: string; body: RoomBody | null }[];
let refuse: boolean;

/** Kleiner Server: legt an, ändert und löscht wie die Schnittstelle. */
function serve(url: string, init?: RequestInit) {
  const method = init?.method ?? "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as RoomBody) : null;
  calls.push({ method, body });
  if (refuse) {
    return Promise.resolve(
      new Response(JSON.stringify({ detail: "Diesen Raum gibt es auf dieser Etage schon." }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  const id = Number(url.split("/").pop());
  const saved = body && { ...body, corners: body.corners?.length ? [...body.corners] : null };
  if (method === "POST" && saved) {
    const next = Math.max(...floor.rooms.map((entry) => entry.id)) + 1;
    floor = { ...floor, rooms: [...floor.rooms, { ...room(next, ""), ...saved }] };
  } else if (method === "PUT" && saved) {
    floor = {
      ...floor,
      rooms: floor.rooms.map((entry) => (entry.id === id ? { ...entry, ...saved } : entry)),
    };
  } else if (method === "DELETE") {
    floor = { ...floor, rooms: floor.rooms.filter((entry) => entry.id !== id) };
  }
  return Promise.resolve(
    new Response(JSON.stringify(floor), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

beforeEach(() => {
  floor = structuredClone(start);
  calls = [];
  refuse = false;
  vi.stubGlobal("fetch", vi.fn(serve));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 1000 + 2 * EDGE,
    height: 1000 + 2 * EDGE,
    right: 1024,
    bottom: 1024,
  } as DOMRect);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Editor({ onClose = () => undefined }: { onClose?: () => void }) {
  const [shown, setShown] = useState(floor);
  return <PlanEditor floor={shown} selectedId={null} onFloor={setShown} onClose={onClose} />;
}

const canvas = () => screen.getByRole("img", { name: /Grundriss Erdgeschoss/ });
const at = (x: number, y: number, pointerType = "touch", pointerId = 1) => ({
  clientX: x + EDGE,
  clientY: y + EDGE,
  pointerType,
  pointerId,
  button: 0,
});
const tap = (x: number, y: number) => {
  fireEvent.pointerDown(canvas(), at(x, y));
  fireEvent.pointerUp(canvas(), at(x, y));
};
const drag = (from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(canvas(), at(...from));
  fireEvent.pointerMove(canvas(), at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2));
  fireEvent.pointerMove(canvas(), at(...to));
  fireEvent.pointerUp(canvas(), at(...to));
};
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const free = () => fireEvent.click(screen.getByRole("checkbox", { name: "Rechtwinklig" }));
const last = () => calls.at(-1);

describe("Räume einzeichnen", () => {
  it("legt ein Rechteck mit zwei Antippern an und schlägt die nächste Nummer vor", async () => {
    render(<Editor />);
    press("Rechteck");
    tap(605, 505);
    tap(805, 705);
    expect(screen.getByLabelText(/Nummer oder Name/)).toHaveValue("0.13");
    fireEvent.change(screen.getByLabelText("Nutzung oder Beschreibung"), {
      target: { value: "Lager" },
    });
    press("Raum anlegen");
    await waitFor(() => expect(screen.getByLabelText("Raum")).toHaveValue("3"));
    // Links rastet auf die Kante von 0.12 ein (600), der Rest bleibt
    expect(last()).toEqual({
      method: "POST",
      body: {
        name: "0.13",
        description: "Lager",
        kind: "",
        x: 60,
        y: 50.5,
        w: 20.5,
        h: 20,
        corners: [],
      },
    });
  });

  it("legt einen Technikraum gleich mit seiner Art an, auch beim Wiederholen", async () => {
    render(<Editor />);
    press("Rechteck");
    tap(605, 505);
    tap(805, 705);
    const kinds = within(screen.getByRole("group", { name: "Art des Raums" }));
    expect(kinds.getByRole("button", { name: "Raum" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(kinds.getByRole("button", { name: "Etagenverteiler" }));
    press("Raum anlegen");
    await waitFor(() => expect(screen.getByLabelText("Raum")).toHaveValue("3"));
    expect(last()?.body).toMatchObject({ name: "0.13", kind: "verteiler" });
    press("Rückgängig");
    await waitFor(() => expect(last()?.method).toBe("DELETE"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Wiederholen" })).toBeEnabled());
    press("Wiederholen");
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(last()).toMatchObject({ method: "POST", body: { kind: "verteiler" } });
  });

  it("färbt Räume schon beim Einzeichnen nach ihrer Art", async () => {
    floor = { ...floor, rooms: [room(1, "0.11"), room(2, "0.12", { x: 60, kind: "verteiler" })] };
    render(<Editor />);
    const outline = (number: string) =>
      within(canvas() as HTMLElement)
        .getByText(number)
        .closest("g");
    expect(outline("0.11")).not.toHaveClass("plan-outline-tech");
    expect(outline("0.12")).toHaveClass("plan-outline-tech");

    press("Rechteck");
    tap(400, 400);
    tap(500, 500);
    const drawn = () => canvas().querySelector(".plan-outline-on");
    expect(drawn()).not.toHaveClass("plan-outline-tech");
    fireEvent.click(screen.getByRole("button", { name: "Serverraum" }));
    expect(drawn()).toHaveClass("plan-outline-tech");
    expect(drawn()?.querySelector(".plan-hatched")).toBeInTheDocument();

    // Der nächste Raum beginnt wieder ohne Art
    press("Verwerfen");
    tap(400, 400);
    tap(500, 500);
    expect(drawn()).not.toHaveClass("plan-outline-tech");
  });

  it("rastet nicht ein, wenn es ausgeschaltet ist", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Einrasten" }));
    press("Rechteck");
    drag([605, 505], [805, 705]);
    press("Raum anlegen");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body).toMatchObject({ x: 60.5, y: 50.5, w: 20, h: 20 });
  });

  it("zeichnet einen schrägen Raum mit Ecken", async () => {
    render(<Editor />);
    free();
    press("Ecken");
    for (const [x, y] of [
      [400, 500],
      [550, 540],
      [510, 690],
      [360, 650],
    ] as const) {
      tap(x, y);
    }
    // Erste Ecke noch einmal: schließt den Raum
    tap(404, 503);
    press("Raum anlegen");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body).toMatchObject({
      x: 36,
      y: 50,
      w: 19,
      h: 19,
      corners: [
        [40, 50],
        [55, 54],
        [51, 69],
        [36, 65],
      ],
    });
  });

  it("lehnt gekreuzte Seiten ab, ohne zu speichern", () => {
    render(<Editor />);
    free();
    press("Ecken");
    for (const [x, y] of [
      [400, 500],
      [600, 700],
      [600, 500],
      [400, 700],
    ] as const) {
      tap(x, y);
    }
    press("Raum schließen");
    expect(screen.getByRole("alert")).toHaveTextContent("nicht kreuzen");
    expect(calls).toHaveLength(0);
  });

  it("verschiebt erst nach der Auswahl und macht rückgängig", async () => {
    render(<Editor />);
    // Nicht ausgewählt: Ziehen bewegt nur den Grundriss
    drag([200, 200], [250, 260]);
    expect(calls).toHaveLength(0);
    press("Ganzen Grundriss zeigen");

    tap(200, 200);
    expect(screen.getByLabelText("Raum")).toHaveValue("1");
    drag([200, 200], [250, 460]);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body).toMatchObject({ name: "0.11", x: 15, y: 36 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Rückgängig" })).toBeEnabled());
    press("Rückgängig");
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(last()?.body).toMatchObject({ x: 10, y: 10, w: 20, h: 20 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Wiederholen" })).toBeEnabled());
    press("Wiederholen");
    await waitFor(() => expect(last()?.body).toMatchObject({ x: 15, y: 36 }));
  });

  it("ändert beim Rechteck die Ecke und beim Raum mit Ecken nur sie", async () => {
    render(<Editor />);
    tap(200, 200);
    drag([300, 300], [340, 360]);
    await waitFor(() => expect(last()?.body).toMatchObject({ x: 10, y: 10, w: 24, h: 26 }));
    press("Ecken einzeln ändern");
    await waitFor(() => expect(last()?.body?.corners).toHaveLength(4));
    await waitFor(() => expect(screen.queryByText("Ecken einzeln ändern")).toBeNull());
    drag([340, 360], [380, 420]);
    await waitFor(() => expect(last()?.body?.corners?.[2]).toEqual([38, 42]));
    expect(last()?.body?.corners?.[0]).toEqual([10, 10]);
  });

  it("speichert Feinschritte gesammelt, auch für eine Ecke", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<Editor />);
    fireEvent.change(screen.getByLabelText("Raum"), { target: { value: "1" } });
    press("Nach rechts");
    press("Nach rechts");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowDown", shiftKey: true });
    expect(calls).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(calls).toHaveLength(1);
    expect(last()?.body).toMatchObject({ x: 10.2, y: 11, w: 20, h: 20 });
    fireEvent.change(screen.getByLabelText("Feinschritte für"), { target: { value: "2" } });
    press("Nach unten");
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(last()?.body).toMatchObject({ x: 10.2, y: 11, w: 20, h: 20.1 });
  });

  it("holt einen gelöschten Raum zurück", async () => {
    render(<Editor />);
    tap(200, 200);
    press("Raum löschen");
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Raum löschen" }),
    );
    await waitFor(() => expect(last()?.method).toBe("DELETE"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Rückgängig" })).toBeEnabled());
    press("Rückgängig");
    await waitFor(() =>
      expect(last()).toMatchObject({ method: "POST", body: { name: "0.11", x: 10 } }),
    );
    // Noch einmal vor: löscht den neu angelegten Raum, nicht den alten
    await waitFor(() => expect(screen.getByRole("button", { name: "Wiederholen" })).toBeEnabled());
    press("Wiederholen");
    await waitFor(() => expect(floor.rooms.map((entry) => entry.name)).toEqual(["0.12"]));
  });

  it("zeigt den Fehler am Namen und behält den neuen Raum", async () => {
    refuse = true;
    render(<Editor />);
    press("Rechteck");
    press("Rechteck in die Mitte setzen");
    press("Raum anlegen");
    expect(await screen.findByText("Diesen Raum gibt es auf dieser Etage schon.")).toBeVisible();
    expect(screen.getByLabelText(/Nummer oder Name/)).toBeVisible();
  });

  it("zoomt mit zwei Fingern, ohne zu zeichnen", () => {
    render(<Editor />);
    press("Rechteck");
    const shown = () => canvas().querySelector("g")?.getAttribute("transform");
    const before = shown();
    fireEvent.pointerDown(canvas(), at(400, 500, "touch", 1));
    fireEvent.pointerDown(canvas(), at(600, 500, "touch", 2));
    fireEvent.pointerMove(canvas(), at(800, 500, "touch", 2));
    expect(shown()).toContain("scale(2)");
    fireEvent.pointerUp(canvas(), at(800, 500, "touch", 2));
    fireEvent.pointerUp(canvas(), at(400, 500, "touch", 1));
    expect(screen.queryByRole("form", { name: "Neuer Raum" })).toBeNull();
    press("Ganzen Grundriss zeigen");
    expect(shown()).toBe(before);
  });

  it("nimmt bei schnellem Rückgängig den letzten Schritt, auch wenn er noch speichert", async () => {
    render(<Editor />);
    tap(200, 200);
    drag([200, 200], [200, 500]);
    fireEvent.change(screen.getByLabelText("Raum"), { target: { value: "2" } });
    press("Nach unten");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "z", ctrlKey: true });
    await waitFor(() => expect(calls).toHaveLength(3));
    // Raum 2 geht zurück, Raum 1 bleibt verschoben
    expect(last()?.body).toMatchObject({ name: "0.12", y: 10 });
    await waitFor(() => expect(floor.rooms[0]?.y).toBe(40));
  });

  it("findet einen zurückgeholten Raum beim nächsten Schritt unter der neuen Kennung", async () => {
    render(<Editor />);
    tap(200, 200);
    drag([200, 200], [200, 500]);
    press("Raum löschen");
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Raum löschen" }),
    );
    await waitFor(() => expect(last()?.method).toBe("DELETE"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "z", ctrlKey: true });
    fireEvent.keyDown(dialog, { key: "z", ctrlKey: true });
    await waitFor(() =>
      expect(floor.rooms.find((entry) => entry.name === "0.11")).toMatchObject({ id: 3, y: 10 }),
    );
  });

  it("bleibt offen, wenn beim Schließen das Speichern scheitert", async () => {
    const onClose = vi.fn();
    render(<Editor onClose={onClose} />);
    tap(200, 200);
    press("Nach rechts");
    refuse = true;
    press("Fertig");
    expect(await screen.findByRole("alert")).toHaveTextContent("gibt es auf dieser Etage schon");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("verschiebt nichts, solange die Rückfrage offen ist", () => {
    render(<Editor />);
    tap(200, 200);
    press("Raum löschen");
    const shown = () => canvas().querySelector(".plan-outline-on polygon")?.getAttribute("points");
    const before = shown();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "ArrowDown" });
    expect(shown()).toBe(before);
  });

  it("fügt eine Ecke durch Antippen oder per Knopf ein und entfernt sie wieder", async () => {
    floor = {
      ...floor,
      rooms: [
        room(1, "0.11", {
          corners: [
            [10, 10],
            [30, 10],
            [30, 30],
            [10, 30],
          ],
        }),
      ],
    };
    render(<Editor />);
    free();
    tap(200, 250);
    // Punkt mitten auf der oberen Seite
    tap(200, 100);
    await waitFor(() => expect(last()?.body?.corners).toHaveLength(5));
    expect(last()?.body?.corners?.[1]).toEqual([20, 10]);
    press("Ecke danach einfügen");
    await waitFor(() => expect(last()?.body?.corners).toHaveLength(6));
    expect(last()?.body?.corners?.[2]).toEqual([25, 10]);
    press("Ecke entfernen");
    await waitFor(() => expect(last()?.body?.corners).toHaveLength(5));
  });

  it("nennt Arbeitsplätze, die nach dem Verkleinern außerhalb liegen", async () => {
    floor = {
      ...floor,
      workplaces: [
        {
          id: 7,
          number: "AP-007",
          room_id: 1,
          x: 28,
          y: 28,
          shared: false,
          positions: [],
          hardware: [],
          hardware_more: 0,
        },
      ],
    };
    render(<Editor />);
    tap(200, 200);
    drag([300, 300], [240, 240]);
    expect(await screen.findByText(/AP-007/)).toBeVisible();
  });

  it("zeichnet einen kleinen Raum neben einem Nachbarn, ohne dass Einrasten ihn schluckt", async () => {
    render(<Editor />);
    press("Rechteck");
    tap(605, 505);
    tap(612, 511);
    // Der Grundriss fährt heran, damit sich die Punkte greifen lassen
    const [first, second] = (
      canvas().querySelector(".plan-outline-on polygon")?.getAttribute("points") ?? ""
    )
      .split(" ")
      .map((point) => Number(point.split(",")[0]));
    expect(Math.abs((second ?? 0) - (first ?? 0))).toBeGreaterThan(100);
    press("Raum anlegen");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body).toMatchObject({ x: 60, y: 50.5, w: 1.2, h: 0.6 });
  });

  it("lehnt einen Raum unter der kleinsten Größe mit Hinweis ab", () => {
    render(<Editor />);
    press("Rechteck");
    tap(405, 505);
    tap(407, 540);
    expect(screen.getByText(/Zieh ihn etwas größer auf/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Raum anlegen" })).not.toBeInTheDocument();
  });

  it("zeigt beim Ziehen mit dem Finger eine Lupe, mit der Maus nicht", () => {
    render(<Editor />);
    press("Rechteck");
    const lens = () => document.querySelector(".plan-lens");
    for (const [type, shown] of [
      ["mouse", false],
      ["touch", true],
    ] as const) {
      fireEvent.pointerDown(canvas(), at(400, 400, type));
      fireEvent.pointerMove(canvas(), at(440, 440, type));
      expect(lens() !== null, type).toBe(shown);
      fireEvent.pointerCancel(canvas(), at(440, 440, type));
      expect(lens()).toBeNull();
    }
  });

  it("wählt einen kleinen Technikraum über sein Fähnchen und fährt heran", () => {
    floor = {
      ...floor,
      rooms: [
        ...floor.rooms,
        room(3, "0.13", { x: 45, y: 60, w: 2, h: 2, kind: "serverraum" }),
        room(4, "0.14", { x: 45, y: 80, w: 2, h: 2 }),
      ],
    };
    render(<Editor />);
    // Nur Technikräume bekommen ein Fähnchen
    const flags = () => canvas().querySelectorAll(".plan-flag-svg");
    expect(flags()).toHaveLength(1);
    expect(flags()[0]).toHaveTextContent("0.13");
    const box = flags()[0]?.querySelector("rect");
    const middle = (from: string, side: string) =>
      Number(box?.getAttribute(from)) + Number(box?.getAttribute(side)) / 2 - EDGE;
    tap(middle("x", "width"), middle("y", "height"));
    expect(screen.getByLabelText("Raum")).toHaveValue("3");
    expect(flags()).toHaveLength(0);
  });

  it("holt einen Raum aus dem Auswahlfeld ins Bild, auch wenn er groß ist", () => {
    floor = {
      ...floor,
      rooms: [...floor.rooms, room(3, "0.13", { x: 90, y: 90, w: 2, h: 2, kind: "verteiler" })],
    };
    render(<Editor />);
    const choose = (value: string) =>
      fireEvent.change(screen.getByLabelText("Raum"), { target: { value } });
    choose("3");
    choose("1");
    const spots = (canvas().querySelector(".plan-outline-on polygon")?.getAttribute("points") ?? "")
      .split(/[ ,]/)
      .map(Number);
    expect(spots).toHaveLength(8);
    expect(Math.min(...spots)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...spots)).toBeLessThanOrEqual(1024);
  });

  it("schließt mit Esc Schritt für Schritt und speichert vorher", async () => {
    const onClose = vi.fn();
    render(<Editor onClose={onClose} />);
    tap(200, 200);
    press("Nach rechts");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(last()?.body).toMatchObject({ x: 10.1 });
  });
});

describe("Flure und freie Formen", () => {
  it("legt einen Flur mit eigener Farbe an und schlägt seinen Namen vor", async () => {
    floor = { ...floor, rooms: [...floor.rooms, room(3, "Flur", { kind: "flur", x: 40, y: 90 })] };
    render(<Editor />);
    press("Rechteck");
    tap(100, 400);
    tap(900, 460);
    press("Flur");
    expect(screen.getByLabelText(/Nummer oder Name/)).toHaveValue("Flur 2");
    expect(document.querySelector(".plan-outline-on.plan-outline-flur")).toBeTruthy();
    expect(document.querySelector(".plan-hatched")).toBeNull();
    press("Raum anlegen");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body).toMatchObject({ name: "Flur 2", kind: "flur", corners: [] });
    expect(await screen.findByText("Flur 2 ist angelegt.")).toBeTruthy();
  });

  it("lässt einen eigenen Namen stehen, wenn die Art wechselt", () => {
    render(<Editor />);
    press("Rechteck");
    tap(100, 400);
    tap(900, 460);
    fireEvent.change(screen.getByLabelText(/Nummer oder Name/), { target: { value: "0.20" } });
    press("Flur");
    expect(screen.getByLabelText(/Nummer oder Name/)).toHaveValue("0.20");
  });

  it("wählt im Flur den Raum darin, nicht den Flur", () => {
    floor = {
      ...floor,
      rooms: [room(1, "0.11"), room(3, "Flur", { kind: "flur", x: 0, y: 0, w: 100, h: 100 })],
    };
    render(<Editor />);
    tap(200, 200);
    expect(screen.getByLabelText("Raum")).toHaveValue("1");
    tap(800, 800);
    expect(screen.getByLabelText("Raum")).toHaveValue("3");
  });

  it("hält Seiten beim Zeichnen gerade und schließt rechtwinklig", async () => {
    render(<Editor />);
    press("Ecken");
    // Ungenau getippt, es fehlt die letzte Ecke
    for (const [x, y] of [
      [400, 500],
      [700, 512],
      [690, 650],
    ] as const) {
      tap(x, y);
    }
    press("Raum schließen");
    press("Raum anlegen");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body).toMatchObject({ x: 40, y: 50, w: 30, h: 15, corners: [] });
  });

  it("baut ein Rechteck an, daraus wird ein T", async () => {
    render(<Editor />);
    tap(200, 200);
    press("Rechteck anbauen");
    drag([160, 300], [240, 450]);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body?.corners).toHaveLength(8);
    expect(last()?.body).toMatchObject({ x: 10, y: 10, w: 20, h: 35 });
    // Der Raum bleibt gewählt, das Werkzeug ist fertig
    expect(screen.getByLabelText("Raum")).toHaveValue("1");
    press("Rückgängig");
    await waitFor(() => expect(last()?.body?.corners).toEqual([]));
  });

  it("schneidet mit zwei Antippern aus und lehnt ein Loch mit Grund ab", async () => {
    render(<Editor />);
    tap(200, 200);
    press("Rechteck ausschneiden");
    tap(150, 150);
    tap(250, 250);
    expect(screen.getByRole("alert")).toHaveTextContent("Loch mitten im Raum");
    expect(calls).toHaveLength(0);
    // Noch im selben Schritt: diesmal bis über die Ecke hinaus
    tap(200, 200);
    tap(330, 330);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body?.corners).toEqual([
      [10, 10],
      [30, 10],
      [30, 20],
      [20, 20],
      [20, 30],
      [10, 30],
    ]);
  });

  it("bricht das Anbauen mit Esc ab, ohne etwas zu ändern", () => {
    render(<Editor />);
    tap(200, 200);
    press("Rechteck anbauen");
    expect(screen.getByRole("heading", { name: "Rechteck anbauen" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("heading", { name: "Rechteck anbauen" })).toBeNull();
    expect(screen.getByLabelText("Raum")).toHaveValue("1");
    expect(calls).toHaveLength(0);
  });

  it("verschiebt mit dem kleinen Punkt die ganze Wand", async () => {
    render(<Editor />);
    tap(200, 200);
    drag([300, 200], [380, 215]);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(last()?.body).toMatchObject({ x: 10, y: 10, w: 28, h: 20, corners: [] });
  });
});
