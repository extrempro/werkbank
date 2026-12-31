import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate } from "../../router";
import { splitRoomName, type Floor, type FloorSpot, type Room } from "./api";
import { LocationsPage } from "./LocationsPage";
import { planSpots, PlanView, tagCorner } from "./PlanView";
import { PlanZoom } from "./PlanZoom";

vi.mock("../../router", async (original) => ({
  ...(await original<typeof import("../../router")>()),
  navigate: vi.fn(),
  useSearchParam: () => "",
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(navigate).mockClear();
  window.localStorage.clear();
});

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
    hardware: 0,
    workplaces: 0,
    workplaces_free: 0,
    people: [],
    ...extra,
  };
}

function spot(id: number, x: number, y: number, extra: Partial<FloorSpot> = {}): FloorSpot {
  return {
    id,
    number: `AP-00${id}`,
    room_id: 9,
    x,
    y,
    shared: false,
    positions: [{ number: "ST-004", name: "Einkauf", person_name: "Alex Beispiel" }],
    hardware: [],
    hardware_more: 0,
    ...extra,
  };
}

const floor: Floor = {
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
  rooms: [
    room(9, "2.14 - Lager", { workplaces: 2, workplaces_free: 1 }),
    room(10, "Teeküche", { x: 50 }),
  ],
  workplaces: [spot(1, 15, 15), spot(2, 18, 15, { positions: [] })],
};

describe("Raumname in Nummer und Nutzung", () => {
  it("trennt nur, wenn vorn eine Nummer mit Strich oder Doppelpunkt steht", () => {
    expect(splitRoomName("2.14 - Lager")).toEqual({ number: "2.14", description: "Lager" });
    expect(splitRoomName("R.205a – Kleine Werkstatt")).toEqual({
      number: "R.205a",
      description: "Kleine Werkstatt",
    });
    expect(splitRoomName("Raum 12: Technik")).toEqual({
      number: "Raum 12",
      description: "Technik",
    });
    for (const name of ["Lager", "2.14", "2.14 Lager", "Flur 2 - Nord", "201 - 203", "201-A"]) {
      expect(splitRoomName(name), name).toBeNull();
    }
  });
});

describe("Grundriss: Raumschild", () => {
  it("zeigt nur die Nummer, der ganze Name bleibt für Screenreader", () => {
    render(<PlanView floor={floor} selectedId={null} label="Grundriss" />);
    expect(screen.getByRole("button", { name: "2.14 - Lager" })).toHaveTextContent(/^2\.14$/);
    expect(screen.getByRole("button", { name: "Teeküche" })).toHaveTextContent("Teeküche");
  });

  it("weicht den Arbeitsplätzen aus", () => {
    const rect = { x: 10, y: 10, w: 20, h: 20 };
    expect(tagCorner(rect, [])).toBe("lo");
    expect(tagCorner(rect, [{ x: 15, y: 13 }])).toBe("ro");
    expect(
      tagCorner(rect, [
        { x: 15, y: 13 },
        { x: 25, y: 13 },
      ]),
    ).toBe("lu");
  });

  it("zeigt mit der Maus Name und Belegung des Raums", () => {
    render(<PlanView floor={floor} selectedId={null} label="Grundriss" />);
    const box = screen.getByRole("button", { name: "2.14 - Lager" }).parentElement!;
    fireEvent.pointerEnter(box, { pointerType: "mouse" });
    expect(screen.getByText("1 von 2 Arbeitsplätzen belegt")).toBeInTheDocument();
    fireEvent.pointerLeave(box, { pointerType: "mouse" });
    expect(screen.queryByText("1 von 2 Arbeitsplätzen belegt")).toBeNull();
  });
});

describe("Grundriss: kleine Technikräume", () => {
  const small = { x: 40, y: 40, w: 2, h: 2 };
  const tech: Floor = {
    ...floor,
    rooms: [
      room(20, "0.04", { ...small, kind: "serverraum" }),
      room(21, "0.05", { ...small, x: 70 }),
      room(22, "0.06", { kind: "verteiler" }),
    ],
    workplaces: [],
  };
  const lay = () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(1000);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        run: () => void;
        constructor(run: () => void) {
          this.run = run;
        }
        observe() {
          this.run();
        }
        unobserve() {}
        disconnect() {}
      },
    );
  };
  afterEach(() => vi.restoreAllMocks());

  it("gibt nur ihnen ein Fähnchen, ein Klick wählt den Raum", () => {
    lay();
    const onSelect = vi.fn();
    const { container, rerender } = render(
      <PlanView
        floor={tech}
        selectedId={null}
        label="Grundriss"
        onSelect={onSelect}
        flagsAround={[]}
      />,
    );
    const flags = container.querySelectorAll(".plan-flag");
    expect(flags).toHaveLength(1);
    expect(flags[0]).toHaveTextContent("0.04");
    fireEvent.click(flags[0] as Element);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 20 }));
    // Der Raum selbst bleibt der eine Knopf für Tastatur und Screenreader
    expect(screen.getAllByRole("button", { name: /0\.04/ })).toHaveLength(1);

    // Ausschnitte an anderer Stelle bekommen keine
    rerender(<PlanView floor={tech} selectedId={null} label="Grundriss" />);
    expect(container.querySelectorAll(".plan-flag")).toHaveLength(0);
  });

  it("fährt zum gewählten kleinen Raum und danach zurück", async () => {
    lay();
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => undefined }));
    const zoomed = (focus: { id: number; x: number; y: number; w: number; h: number } | null) => (
      <PlanZoom ratio="1 / 1" focus={focus}>
        <span>Plan</span>
      </PlanZoom>
    );
    const { rerender } = render(zoomed(null));
    const out = () => screen.getByRole("button", { name: "Grundriss verkleinern" });
    expect(out()).toBeDisabled();
    rerender(zoomed({ id: 20, ...small }));
    await waitFor(() => expect(out()).toBeEnabled());
    rerender(zoomed(null));
    await waitFor(() => expect(out()).toBeDisabled());
    // Danach ein großer Raum: so weit heraus, dass er ganz zu sehen ist, und zurück wie gehabt
    rerender(zoomed({ id: 20, ...small }));
    await waitFor(() => expect(out()).toBeEnabled());
    fireEvent.click(out());
    rerender(zoomed({ id: 23, x: 10, y: 10, w: 45, h: 45 }));
    await waitFor(() => expect(out()).toBeDisabled());
    // Von Hand gezoomt, während ein Raum gewählt ist: „Alle Räume“ führt trotzdem zurück
    rerender(zoomed({ id: 20, ...small }));
    await waitFor(() => expect(out()).toBeEnabled());
    fireEvent.click(out());
    rerender(zoomed(null));
    await waitFor(() => expect(out()).toBeDisabled());
    // Groß genug: Die Ansicht bleibt
    rerender(zoomed({ id: 22, x: 10, y: 10, w: 20, h: 20 }));
    await new Promise((done) => setTimeout(done, 50));
    expect(out()).toBeDisabled();
  });
});

describe("Grundriss: Arbeitsplätze", () => {
  const show = () => {
    const view = render(
      <PlanView floor={floor} selectedId={null} spots={planSpots(floor)} label="Grundriss" />,
    );
    return view.container;
  };

  it("öffnet mit der Maus direkt und kennzeichnet freie Plätze", () => {
    show();
    const first = screen.getByRole("button", { name: /^AP-001/ });
    fireEvent.pointerDown(first, { pointerType: "mouse" });
    fireEvent.click(first);
    expect(navigate).toHaveBeenCalledWith("/bestand/arbeitsplaetze/1");
    expect(first).not.toHaveClass("plan-spot-free");
    expect(screen.getByRole("button", { name: /^AP-002/ })).toHaveClass("plan-spot-free");
  });

  it("zählt Pool-Arbeitsplätze nie als frei", () => {
    const [entry] = planSpots({
      ...floor,
      workplaces: [spot(3, 15, 15, { positions: [], pool: true })],
    });
    expect(entry?.free).toBe(false);
    expect(entry?.title).toContain("Pool");
  });

  it("zeigt beim Antippen das Info-Fenster mit Knopf und schließt es daneben", () => {
    show();
    const first = screen.getByRole("button", { name: /^AP-001/ });
    fireEvent.pointerDown(first, { pointerType: "touch" });
    fireEvent.click(first);
    expect(navigate).not.toHaveBeenCalled();
    const link = screen.getByRole("link", { name: "Arbeitsplatz öffnen" });
    expect(link).toHaveAttribute("href", "/bestand/arbeitsplaetze/1");
    // Der Fokus wechselt vor dem Klick zum Knopf: Das Fenster muss stehen bleiben
    fireEvent.blur(first);
    fireEvent.pointerDown(link, { pointerType: "touch" });
    expect(screen.getByRole("link", { name: "Arbeitsplatz öffnen" })).toBeInTheDocument();
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(screen.queryByRole("link", { name: "Arbeitsplatz öffnen" })).toBeNull();
  });

  it("nimmt bei dichten Plätzen den nächsten zum Finger", () => {
    show();
    screen.getByRole("group", { name: "Grundriss" }).getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 500, height: 500, right: 500, bottom: 500 }) as DOMRect;
    // Getroffen wird die Fläche von AP-002 (90 px), der Finger liegt aber näher an AP-001 (75 px)
    const second = screen.getByRole("button", { name: /^AP-002/ });
    fireEvent.pointerDown(second, { pointerType: "touch" });
    fireEvent.click(second, { clientX: 78, clientY: 75 });
    expect(screen.getByRole("link", { name: "Arbeitsplatz öffnen" })).toHaveAttribute(
      "href",
      "/bestand/arbeitsplaetze/1",
    );
  });
});

describe("Standorte: Nummer und Nutzung trennen, Plätze ausblenden", () => {
  const tree = { cities: [{ id: 1, name: "Musterstadt", sites: [] }] };
  const after: Floor = {
    ...floor,
    rooms: [room(9, "2.14", { description: "Lager" }), room(10, "Teeküche", { x: 50 })],
  };

  function stub() {
    const calls: string[] = [];
    let done = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${url}`;
        calls.push(key);
        const body: Record<string, unknown> = {
          "GET /api/inventory/locations": tree,
          "GET /api/inventory/floors/4": done ? after : floor,
          "GET /api/inventory/floors/4/rooms/split": {
            total: 2,
            affected: 1,
            groups: [
              { kind: "aendern", count: 1, reason: "" },
              { kind: "nicht_moeglich", count: 1, reason: "vorn steht keine Nummer" },
            ],
            samples: [{ id: 9, title: "2.14", before: "2.14 - Lager", after: "2.14 · Lager" }],
          },
          "POST /api/inventory/floors/4/rooms/split": { affected: 1, unchanged: 0, skipped: 1 },
        };
        if (key.startsWith("POST")) {
          done = true;
        }
        return key in body
          ? new Response(JSON.stringify(body[key]), { status: 200 })
          : new Response("{}", { status: 404 });
      }),
    );
    return calls;
  }
  it("zeigt die Vorschau, ändert erst nach dem Bestätigen und meldet das Ergebnis", async () => {
    const calls = stub();
    render(<LocationsPage floorId={4} roomId={null} roles={["Standorte.Admin"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Aufteilung ansehen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("2.14 · Lager")).toBeInTheDocument();
    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "1 Raum ändern" }));
    expect(
      await screen.findByText("Bei 1 Raum sind Nummer und Nutzung getrennt."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aufteilung ansehen" })).toBeNull();
  });

  it("bietet Lesern die Aufteilung nicht an", async () => {
    stub();
    render(<LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />);
    await screen.findByRole("group", { name: "Grundriss Erdgeschoss" });
    expect(screen.queryByRole("button", { name: "Aufteilung ansehen" })).toBeNull();
  });

  it("blendet Raumnummern aus und merkt sich das, der Raum behält seinen Namen", async () => {
    stub();
    render(<LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Anzeigen" }));
    const box = screen.getByRole("checkbox", { name: "Raumnummern" });
    const plan = screen.getByRole("group", { name: "Grundriss Erdgeschoss" });
    expect(plan.querySelector(".plan-tag")).not.toBeNull();
    fireEvent.click(box);
    expect(plan.querySelector(".plan-tag")).toBeNull();
    expect(plan.querySelector(".plan-room-button")).toHaveAccessibleName();
    expect(window.localStorage.getItem("werkbank-grundriss-nummern")).toBe("aus");
  });

  it("blendet Arbeitsplätze aus und merkt sich das", async () => {
    stub();
    render(<LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Anzeigen" }));
    const box = screen.getByRole("checkbox", { name: "Arbeitsplätze" });
    expect(screen.getByRole("button", { name: /^AP-001/ })).toBeInTheDocument();
    fireEvent.click(box);
    await waitFor(() => expect(screen.queryByRole("button", { name: /^AP-001/ })).toBeNull());
    expect(window.localStorage.getItem("werkbank-grundriss-plaetze")).toBe("aus");
    // Der Knopf sagt, dass etwas fehlt
    expect(screen.getByRole("button", { name: "Anzeigen, 1 aus" })).toBeInTheDocument();
  });
});
