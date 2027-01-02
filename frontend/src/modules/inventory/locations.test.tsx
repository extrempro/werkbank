import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clampRect,
  firstFloorId,
  levelPath,
  locationPath,
  parseLocationPath,
  pointToPlan,
  pointToView,
  rectFromPoints,
  rectToPlan,
  rectToView,
  searchLocations,
  showRooms,
  type Floor,
  type Hardware,
  type Locations,
} from "./api";
import { navigate } from "../../router";
import { HardwareDetailPage } from "./HardwareDetailPage";
import { LocationsPage } from "./LocationsPage";
import { PlanView } from "./PlanView";

vi.mock("../../router", async (original) => ({
  ...(await original<typeof import("../../router")>()),
  navigate: vi.fn(),
  useSearchParam: () => "",
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes)
        .filter(
          (route) => `${method} ${url}` === route || `${method} ${url}`.startsWith(`${route}?`),
        )
        .sort((left, right) => right.length - left.length)[0];
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

const tree: Locations = {
  cities: [
    {
      id: 1,
      name: "Musterstadt",
      sites: [
        {
          id: 2,
          name: "Haus Nord",
          sections: [
            {
              id: 3,
              name: "Bauteil A",
              floors: [
                {
                  id: 4,
                  name: "Erdgeschoss",
                  position: 0,
                  has_plan: true,
                  rooms: [
                    { id: 9, name: "Büro 0.12", description: "Empfang", kind: "" },
                    { id: 10, name: "Lager", description: "", kind: "" },
                  ],
                  workplaces_free: 3,
                },
                {
                  id: 5,
                  name: "1. Obergeschoss",
                  position: 1,
                  has_plan: false,
                  rooms: [],
                  workplaces_free: 0,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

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
  plan: { url: "/api/inventory/floors/4/plan?v=abc", width: 1600, height: 1000, rotation: 0 },
  rooms: [
    {
      id: 9,
      name: "Büro 0.12",
      description: "Büro",
      kind: "",
      x: 10,
      y: 10,
      w: 20,
      h: 15,
      hardware: 1,
      workplaces: 1,
      workplaces_free: 0,
      people: [{ name: "Ina Beispiel", oid: "o-ina" }],
    },
    {
      id: 10,
      name: "Lager",
      description: "",
      kind: "",
      x: 50,
      y: 40,
      w: 10,
      h: 10,
      hardware: 0,
      workplaces: 0,
      workplaces_free: 0,
      people: [],
    },
  ],
  workplaces: [
    {
      id: 2,
      number: "AP-002",
      room_id: 9,
      x: 15,
      y: 14,
      shared: false,
      positions: [{ number: "ST-004", name: "Einkauf", person_name: "Alex Beispiel" }],
      hardware: [{ name: "Notebook A", kind: "Notebook" }],
      hardware_more: 2,
    },
  ],
};

/** Öffnet „Anzeigen“ über dem Grundriss */
function openSwitches() {
  fireEvent.click(screen.getByRole("button", { name: /^Anzeigen/ }));
}

describe("Standorte: Hilfsfunktionen", () => {
  it("baut und liest die Pfade", () => {
    expect(locationPath(4)).toBe("/bestand/standorte/etage/4");
    expect(locationPath(4, 9)).toBe("/bestand/standorte/etage/4/raum/9");
    expect(parseLocationPath("/bestand/standorte")).toEqual({ floorId: null, roomId: null });
    expect(parseLocationPath("/bestand/standorte/etage/4/raum/9")).toEqual({
      floorId: 4,
      roomId: 9,
    });
    expect(parseLocationPath("/bestand/standorte/etage/x")).toBeNull();
    expect(parseLocationPath("/bestand/standorte/abschnitt/3")).toEqual({
      floorId: null,
      roomId: null,
      node: { level: "abschnitt", id: 3 },
    });
    expect(parseLocationPath("/bestand/standorte/gebaeude/3")).toBeNull();
    expect(levelPath("stadt", 1)).toBe("/bestand/standorte/stadt/1");
  });

  it("begrenzt Rechtecke auf den Grundriss", () => {
    expect(clampRect({ x: -5, y: 95, w: 20, h: 10 })).toEqual({ x: 0, y: 90, w: 20, h: 10 });
    expect(clampRect({ x: 1.234, y: 2, w: 0.2, h: 300 })).toEqual({
      x: 1.23,
      y: 0,
      w: 0.3,
      h: 100,
    });
    expect(rectFromPoints({ x: 40, y: 30 }, { x: 10, y: 50 })).toEqual({
      x: 10,
      y: 30,
      w: 30,
      h: 20,
    });
  });

  it("dreht Punkte und Rechtecke für die Anzeige und zurück", () => {
    const point = { x: 10, y: 20 };
    expect(pointToView(point, 90)).toEqual({ x: 80, y: 10 });
    expect(pointToView(point, 180)).toEqual({ x: 90, y: 80 });
    expect(pointToView(point, 270)).toEqual({ x: 20, y: 90 });
    for (const rotation of [0, 90, 180, 270] as const) {
      expect(pointToPlan(pointToView(point, rotation), rotation)).toEqual(point);
      const rect = { x: 10, y: 20, w: 30, h: 15 };
      expect(rectToPlan(rectToView(rect, rotation), rotation)).toEqual(rect);
    }
    // Quer wird hoch: Breite und Höhe tauschen
    expect(rectToView({ x: 10, y: 20, w: 30, h: 15 }, 90)).toEqual({ x: 65, y: 10, w: 15, h: 30 });
  });

  it("sucht Räume und Etagen und gruppiert die Raumauswahl", () => {
    const hits = searchLocations(tree, "büro");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: "Raum", href: "/bestand/standorte/etage/4/raum/9" });
    expect(searchLocations(tree, "nord")[0]).toMatchObject({
      kind: "Standort",
      href: "/bestand/standorte/standort/2",
    });
    expect(searchLocations(tree, " ")).toEqual([]);
    expect(firstFloorId(tree)).toBe(4);
    expect(firstFloorId({ cities: [] })).toBeNull();
  });
});

describe("Standorte: gedrehter Grundriss", () => {
  it("dreht Bild, Räume und Plätze, speichert aber ungedreht", () => {
    const turned: Floor = { ...floor, plan: { ...floor.plan!, rotation: 90 } };
    const onPlace = vi.fn();
    render(
      <PlanView
        floor={turned}
        selectedId={null}
        spots={[{ id: 2, x: 15, y: 14, label: "AP-002", on: true }]}
        placing
        label="Grundriss"
        onPlace={onPlace}
      />,
    );
    const box = screen.getByRole("group", { name: "Grundriss" });
    // Hochkant: Seitenverhältnis getauscht, Bild gedreht
    expect(box.style.aspectRatio).toBe("1000 / 1600");
    expect(box.querySelector("img")).toHaveClass("plan-image-turn-90");
    const room = screen.getByRole("button", { name: "Büro 0.12" }).parentElement!;
    expect(room.style.left).toBe("75%");
    expect(room.style.top).toBe("10%");
    expect(room.style.width).toBe("15%");
    expect(room.style.height).toBe("20%");
    const spot = box.querySelector<HTMLElement>(".plan-spot")!;
    expect(spot.style.left).toBe("86%");
    expect(spot.style.top).toBe("15%");
    // Klick in der Anzeige oben rechts = oben links im ungedrehten Bild
    box.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 100, height: 160, right: 100, bottom: 160 }) as DOMRect;
    fireEvent.pointerDown(box, { clientX: 90, clientY: 16 });
    expect(onPlace).toHaveBeenCalledWith({ x: 10, y: 10 });
  });
});

describe("Standorte: Seite", () => {
  it("zeigt Baum, Grundriss und Räume für Leser ohne Bearbeitung", async () => {
    stubFetch({
      "GET /api/inventory/locations": tree,
      "GET /api/inventory/floors/4": floor,
    });
    render(<LocationsPage floorId={4} roomId={9} roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("heading", { name: "Erdgeschoss" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Raum Büro 0.12" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Räume bearbeiten" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Standorte pflegen" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Raum, Etage oder Standort suchen"), {
      target: { value: "lager" },
    });
    expect(screen.getAllByText("Lager").length).toBeGreaterThan(0);
  });

  it("speichert die Lage eines Raums über die Zahlenfelder", async () => {
    const calls = stubFetch({
      "GET /api/inventory/locations": tree,
      "GET /api/inventory/floors/4": floor,
      "PUT /api/inventory/rooms/10": floor,
    });
    render(<LocationsPage floorId={4} roomId={10} roles={["Standorte.Admin"]} />);
    expect(await screen.findByRole("heading", { name: "Raum Lager" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Von links"), { target: { value: "95,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Etagenverteiler" }));
    fireEvent.click(screen.getByRole("button", { name: "Raum speichern" }));
    await vi.waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.body).toEqual({
      name: "Lager",
      description: "",
      kind: "verteiler",
      x: 90,
      y: 40,
      w: 10,
      h: 10,
    });
  });
});

describe("Standorte: Technik und Büro", () => {
  const techTree: Locations = structuredClone(tree);
  techTree.cities[0]!.sites[0]!.sections[0]!.floors[0]!.rooms[1]!.kind = "serverraum";
  const [office, tech] = floor.rooms;
  const techFloor: Floor = {
    ...floor,
    rooms: [office!, { ...tech!, kind: "serverraum", description: "Zentrale Technik" }],
  };
  const rack = {
    id: 7,
    name: "ra-001",
    room: {
      id: 10,
      name: "Lager",
      description: "",
      kind: "serverraum",
      floor_id: 4,
      floor: "Erdgeschoss",
      section: "Bauteil A",
      site_id: 2,
      site: "Haus Nord",
    },
    units: 42,
    used: 5,
    devices: 2,
    area: { id: 1, name: "Bereich Eins" },
  };
  // So antwortet der Server ohne „IT-Bestand“: Felder aus dem Bestand fehlen ganz
  const openRoutes = {
    "GET /api/racks": { racks: [rack], rooms: [] },
    "GET /api/racks/standorte": {
      cities: techTree.cities.map((city) => ({
        ...city,
        sites: city.sites.map((site) => ({
          ...site,
          sections: site.sections.map((section) => ({
            ...section,
            floors: section.floors.map((entry) => ({
              id: entry.id,
              name: entry.name,
              position: entry.position,
              has_plan: entry.has_plan,
              rooms: entry.rooms.map((room) => ({
                ...room,
                description: room.kind ? room.description : "",
              })),
            })),
          })),
        })),
      })),
    },
    "GET /api/racks/etage/4": {
      ...techFloor,
      plan: { ...floor.plan!, url: "/api/racks/etage/4/plan?v=abc" },
      workplaces: undefined,
      rooms: techFloor.rooms.map(({ id, name, description, kind, x, y, w, h }) => ({
        id,
        name,
        description: kind ? description : "",
        kind,
        x,
        y,
        w,
        h,
        corners: null,
      })),
    },
  };

  it("filtert Baum und Zahlen nach der Art", () => {
    const only = showRooms(techTree, "technik").cities[0]!.sites[0]!.sections[0]!.floors[0]!;
    expect(only.rooms.map((room) => room.name)).toEqual(["Lager"]);
    expect(only.workplaces_free).toBe(0);
    expect(showRooms(techTree, "alle")).toBe(techTree);
    expect(searchLocations(techTree, "serverraum")).toEqual([
      expect.objectContaining({ name: "Lager", path: expect.stringContaining("Serverraum") }),
    ]);
  });

  it("zeigt anderen Abteilungen Räume und Racks, fragt aber nie den Bestand", async () => {
    const calls = stubFetch(openRoutes);
    render(<LocationsPage floorId={4} roomId={9} roles={["Racks.Reader"]} />);
    expect(await screen.findByRole("heading", { name: "Raum Büro 0.12" })).toBeTruthy();
    const side = screen.getByRole("region", { name: "Raum Büro 0.12" });
    expect(within(side).getByText("Büro & übrige")).toBeTruthy();
    expect(within(side).getByText(/sieht nur, wer „IT-Bestand“ lesen darf/)).toBeTruthy();
    expect(within(side).queryByText(/Hardware|Lage:/)).toBeNull();
    openSwitches();
    expect(screen.queryByLabelText("Arbeitsplätze")).toBeNull();
    expect(screen.queryByRole("button", { name: "Räume bearbeiten" })).toBeNull();
    expect(screen.getByText(/ändert es die IT/)).toBeTruthy();
    expect(calls.every((call) => call.url.startsWith("/api/racks"))).toBe(true);
    // Rack suchen führt zum Raum im Grundriss
    fireEvent.change(screen.getByLabelText("Raum, Rack, Etage oder Standort suchen"), {
      target: { value: "ra-001" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /ra-001/ }));
    expect(vi.mocked(navigate)).toHaveBeenLastCalledWith("/bestand/standorte/etage/4/raum/10");
  });

  it("öffnet mit „Standorte: Lesen“ nur die Standorte, ohne Racks und Access Points", async () => {
    const calls = stubFetch(openRoutes);
    render(<LocationsPage floorId={4} roomId={null} roles={["Standorte.Reader"]} />);
    expect(await screen.findByRole("group", { name: "Räume dieser Etage" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Räume bearbeiten" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.map((call) => call.url).sort()).toEqual([
      "/api/racks/etage/4",
      "/api/racks/standorte",
    ]);
  });

  it("lässt mit „Standorte: Verwalten“ Räume ändern, ohne Angaben aus dem Bestand", async () => {
    const calls = stubFetch({
      "GET /api/inventory/locations": techTree,
      "GET /api/inventory/floors/4": {
        ...techFloor,
        workplaces: [],
        rooms: techFloor.rooms.map((room) => ({
          ...room,
          description: room.kind ? room.description : "Besprechung",
          hardware: 0,
          workplaces: 0,
          workplaces_free: 0,
          people: [],
        })),
      },
    });
    render(
      <LocationsPage floorId={4} roomId={9} roles={["Standorte.Reader", "Standorte.Admin"]} />,
    );
    expect(await screen.findByRole("button", { name: "Räume bearbeiten" })).toBeTruthy();
    const side = screen.getByRole("region", { name: "Raum Büro 0.12" });
    expect(within(side).getByText("Besprechung")).toBeTruthy();
    expect(within(side).getByRole("button", { name: "Raum speichern" })).toBeTruthy();
    expect(within(side).getByText(/^Arbeitsplätze, Personen und Geräte sieht nur/)).toBeTruthy();
    expect(within(side).queryByText(/keine Hardware/)).toBeNull();
    expect(screen.queryByText(/ändert es die IT/)).toBeNull();
    expect(calls.map((call) => call.url).sort()).toEqual([
      "/api/inventory/floors/4",
      "/api/inventory/locations",
    ]);
  });

  it("lässt mit „IT-Bestand: Bearbeiten“ allein keine Räume ändern", async () => {
    stubFetch({ "GET /api/inventory/locations": tree, "GET /api/inventory/floors/4": floor });
    render(<LocationsPage floorId={4} roomId={10} roles={["Bestand.Editor"]} />);
    expect(await screen.findByRole("heading", { name: "Raum Lager" })).toBeTruthy();
    for (const name of ["Räume bearbeiten", "Etage bearbeiten", "Raum speichern"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByText("Neue Stadt")).toBeNull();
  });

  it("nennt am Technikraum die Racks und führt von dort wieder zurück", async () => {
    stubFetch(openRoutes);
    render(<LocationsPage floorId={4} roomId={10} roles={["Racks.Reader"]} />);
    expect(await screen.findByRole("link", { name: "ra-001" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/10?rack=7&von=standorte",
    );
    expect(screen.getByText(/von 42 HE belegt, 2 Geräte · Bereich Bereich Eins/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Racks in diesem Raum" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/10?von=standorte",
    );
    const side = screen.getByRole("region", { name: "Raum Lager" });
    expect(within(side).getByText("Serverraum · Zentrale Technik")).toBeTruthy();
  });

  it("zeigt nur Technik oder nur Büros und wählt einen Raum ab, der nicht passt", async () => {
    stubFetch({
      "GET /api/inventory/locations": techTree,
      "GET /api/inventory/floors/4": techFloor,
    });
    const { rerender } = render(
      <LocationsPage floorId={4} roomId={9} roles={["Bestand.Reader"]} />,
    );
    const plan = await screen.findByRole("group", { name: "Grundriss Erdgeschoss" });
    expect(within(plan).getByRole("button", { name: "Lager, Serverraum" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Technik" }));
    expect(vi.mocked(navigate)).toHaveBeenLastCalledWith("/bestand/standorte/etage/4");
    rerender(<LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />);
    expect(within(plan).queryByRole("button", { name: "Büro 0.12" })).toBeNull();
    openSwitches();
    expect(screen.queryByLabelText("Arbeitsplätze")).toBeNull();
    const list = screen.getByRole("group", { name: "Räume dieser Etage" });
    expect(within(list).getByRole("region", { name: /Technik/ })).toBeTruthy();
    expect(within(list).queryByRole("region", { name: /Büro/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Erdgeschoss/ })).toHaveTextContent("1 Technikraum");
    fireEvent.click(screen.getByRole("button", { name: "Büro & übrige" }));
    expect(within(plan).queryByRole("button", { name: "Lager, Serverraum" })).toBeNull();
  });

  it("zeigt ohne Grundriss nur die Liste", async () => {
    stubFetch({
      ...openRoutes,
      "GET /api/racks/etage/4": { ...openRoutes["GET /api/racks/etage/4"], plan: null },
    });
    render(<LocationsPage floorId={4} roomId={null} roles={["Racks.Reader"]} />);
    expect(await screen.findByText(/keinen Grundriss, deshalb nur die Liste/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Grundriss Erdgeschoss" })).toBeNull();
    expect(screen.getByRole("button", { name: /Lager.*1 Rack/ })).toBeTruthy();
  });
});

describe("Standorte: Aufbau", () => {
  it("zeigt den Raum neben dem Grundriss mit seinen Arbeitsplätzen", async () => {
    stubFetch({
      "GET /api/inventory/locations": tree,
      "GET /api/inventory/floors/4": floor,
    });
    render(<LocationsPage floorId={4} roomId={9} roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("heading", { name: "Raum Büro 0.12" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "AP-002" })).toHaveAttribute(
      "href",
      "/bestand/arbeitsplaetze/2",
    );
    // Pfad zum Anklicken statt Text
    expect(screen.getByRole("link", { name: "Bauteil A" })).toHaveAttribute(
      "href",
      "/bestand/standorte/abschnitt/3",
    );
    // Die Liste bleibt unter dem Grundriss, der gewählte Raum ist markiert
    const list = screen.getByRole("group", { name: "Räume dieser Etage" });
    const chosen = within(list).getByRole("button", { name: /Büro 0\.12/ });
    expect(chosen).toHaveAttribute("aria-current", "true");
    // Zeigt man auf eine Zeile, hebt der Grundriss den Raum hervor
    const plan = screen.getByRole("group", { name: "Grundriss Erdgeschoss" });
    const other = within(list).getByRole("button", { name: /Lager/ });
    expect(plan.querySelectorAll(".plan-room-on")).toHaveLength(1);
    fireEvent.focus(other);
    expect(plan.querySelectorAll(".plan-room-on")).toHaveLength(2);
    fireEvent.click(other);
    expect(vi.mocked(navigate)).toHaveBeenCalledWith("/bestand/standorte/etage/4/raum/10");
    fireEvent.click(screen.getByRole("button", { name: "Alle Räume" }));
    expect(vi.mocked(navigate)).toHaveBeenCalledWith("/bestand/standorte/etage/4");
  });

  it("öffnet ohne Auswahl den zuletzt besuchten Standort, sonst die erste Etage", async () => {
    stubFetch({
      "GET /api/inventory/locations": tree,
      "GET /api/inventory/floors/5": { ...floor, id: 5, name: "1. Obergeschoss" },
    });
    const { unmount } = render(
      <LocationsPage floorId={5} roomId={null} roles={["Bestand.Reader"]} />,
    );
    await screen.findByRole("link", { name: /1\. Obergeschoss/ });
    expect(window.localStorage.getItem("werkbank-standort-zuletzt")).toBe(
      "/bestand/standorte/etage/5",
    );
    unmount();
    vi.mocked(navigate).mockClear();
    render(<LocationsPage floorId={null} roomId={null} roles={["Bestand.Reader"]} />);
    await vi.waitFor(() =>
      expect(vi.mocked(navigate)).toHaveBeenCalledWith("/bestand/standorte/etage/5"),
    );
    cleanup();
    // Gelöschter Standort: zurück zur ersten Etage
    window.localStorage.setItem("werkbank-standort-zuletzt", "/bestand/standorte/etage/99");
    vi.mocked(navigate).mockClear();
    render(<LocationsPage floorId={null} roomId={null} roles={["Bestand.Reader"]} />);
    await vi.waitFor(() =>
      expect(vi.mocked(navigate)).toHaveBeenCalledWith("/bestand/standorte/etage/4"),
    );
    window.localStorage.removeItem("werkbank-standort-zuletzt");
  });

  it("klappt Ebenen im Baum auf und zu und blendet den Baum aus", async () => {
    stubFetch({
      "GET /api/inventory/locations": tree,
      "GET /api/inventory/floors/4": floor,
    });
    const { container } = render(
      <LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />,
    );
    // Erst die Etage abwarten: Ihr Laden zeichnet den Baum neu, ein Klick davor ginge verloren
    await screen.findByRole("heading", { name: "Erdgeschoss" });
    const toggle = screen.getByRole("button", { name: "Bauteil A zuklappen" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: /Erdgeschoss/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Bauteil A aufklappen" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("link", { name: /1\. Obergeschoss/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Standortbaum ausblenden" }));
    expect(container.querySelector(".loc-layout-wide")).not.toBeNull();
    expect(window.localStorage.getItem("werkbank-standortbaum")).toBe("aus");
    fireEvent.click(screen.getByRole("button", { name: "Standortbaum einblenden" }));
    expect(container.querySelector(".loc-layout-wide")).toBeNull();
  });

  it("wechselt zwischen kompakter und ausführlicher Ansicht und merkt sie sich", async () => {
    window.localStorage.setItem("werkbank-standortbaum-abstand", "weit");
    stubFetch({ "GET /api/inventory/locations": tree, "GET /api/inventory/floors/4": floor });
    render(<LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />);
    const nav = await screen.findByRole("navigation", { name: "Standorte" });
    // Vorgabe: ausführlich mit Kennzahlen unter dem Namen
    expect(nav).toHaveAttribute("data-view", "ausfuehrlich");
    expect(screen.getByRole("button", { name: "Ausführlich" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const city = within(nav).getByRole("link", { name: /Musterstadt/ });
    expect(city).toHaveTextContent("1 Standort · 2 Etagen · 2 Räume · 3 freie Plätze");
    const upper = within(nav).getByRole("link", { name: /1\. Obergeschoss/ });
    expect(upper).toHaveTextContent("0 Räume · ohne Grundriss");

    fireEvent.click(screen.getByRole("button", { name: "Kompakt" }));
    expect(nav).toHaveAttribute("data-view", "kompakt");
    expect(window.localStorage.getItem("werkbank-standortbaum-ansicht")).toBe("kompakt");
    expect(window.localStorage.getItem("werkbank-standortbaum-abstand")).toBeNull();
    // Kompakt: ganzer Name und Kennzahlen im Tooltip und für Screenreader
    const compact = within(nav).getByRole("link", { name: /Musterstadt/ });
    expect(compact).toHaveAttribute(
      "title",
      "Musterstadt · 1 Standort · 2 Etagen · 2 Räume · 3 freie Plätze",
    );
    expect(compact).toHaveAccessibleName(/Musterstadt, 1 Standort/);
  });

  it("klappt mit „Alles einklappen“ den ganzen Baum zu", async () => {
    stubFetch({ "GET /api/inventory/locations": tree, "GET /api/inventory/floors/4": floor });
    render(<LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />);
    const nav = await screen.findByRole("navigation", { name: "Standorte" });
    expect(within(nav).getByRole("link", { name: /Erdgeschoss/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Alles einklappen" }));
    expect(within(nav).queryByRole("link", { name: /Erdgeschoss/ })).toBeNull();
    expect(within(nav).getByRole("button", { name: "Musterstadt aufklappen" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("zeigt einen Abschnitt mit seinen Etagen und legt dort eine neue an", async () => {
    const calls = stubFetch({
      "GET /api/inventory/locations": tree,
      "POST /api/inventory/floors": { ...floor, id: 6, name: "Keller", rooms: [], workplaces: [] },
    });
    render(
      <LocationsPage
        floorId={null}
        roomId={null}
        node={{ level: "abschnitt", id: 3 }}
        roles={["Bestand.Reader", "Standorte.Admin"]}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Bauteil A" })).toBeTruthy();
    expect(screen.getByText("Gebäudeabschnitt")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "1. Obergeschoss" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "Standorte pflegen" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Neue Etage"), { target: { value: "Keller" } });
    fireEvent.click(
      within(screen.getByRole("region", { name: "Bauteil A" })).getByRole("button", {
        name: "Anlegen",
      }),
    );
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({
        name: "Keller",
        section_id: 3,
        position: 0,
      }),
    );
  });

  it("zeigt im Baum das Gebäude in der Farbe des Standorts, sonst nichts farbig", async () => {
    stubFetch({
      "GET /api/inventory/locations": {
        cities: tree.cities.map((city) => ({
          ...city,
          sites: city.sites.map((site) => ({ ...site, color: "violett" })),
        })),
      },
      "GET /api/inventory/floors/4": floor,
    });
    render(<LocationsPage floorId={4} roomId={null} roles={["Bestand.Reader"]} />);
    const nav = await screen.findByRole("navigation", { name: "Standorte" });
    const site = await within(nav).findByRole("link", { name: /^Haus Nord/ });
    expect(site.querySelector(".lt-color")).toHaveClass("bereich-violett");
    expect(nav.querySelectorAll(".lt-color")).toHaveLength(1);
  });

  it("ändert Name und Farbe eines Standorts, an der Stadt nur den Namen", async () => {
    const colored: Locations = {
      cities: tree.cities.map((city) => ({
        ...city,
        sites: city.sites.map((site) => ({ ...site, color: "blau" })),
      })),
    };
    const calls = stubFetch({
      "GET /api/inventory/locations": colored,
      "PUT /api/inventory/sites/2": colored,
    });
    const page = (level: "standort" | "stadt", id: number) => (
      <LocationsPage
        floorId={null}
        roomId={null}
        node={{ level, id }}
        roles={["Standorte.Reader", "Standorte.Admin"]}
      />
    );
    const view = render(page("standort", 2));
    fireEvent.click(await screen.findByRole("button", { name: "Name und Farbe ändern" }));
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Blau" }).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Violett" }));
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")).toMatchObject({
        url: "/api/inventory/sites/2",
        body: { name: "Haus Nord", color: "violett" },
      }),
    );
    view.unmount();
    render(page("stadt", 1));
    expect(await screen.findByRole("button", { name: "Umbenennen" })).toBeTruthy();
  });
});

describe("Gerät: Standort", () => {
  it("zeigt den Raum auf dem Grundriss", async () => {
    const device: Hardware = {
      id: 7,
      name: "Notebook 14 Zoll",
      label: "Notebook 14 Zoll",
      kind_id: 1,
      kind: "Notebook",
      maker: null,
      model: null,
      serial: "",
      inventory_no: null,
      hostname: "",
      source: "manuell",
      status: "aktiv",
      place: "Büro 0.12 · Haus Nord, Erdgeschoss",
      holder: null,
      use: "frei",
      people: [],
      where: "Büro 0.12 · Haus Nord, Erdgeschoss",
      lent: null,
      todo: [],
      holder_positions: [],
      holder_ref: null,
      position_id: null,
      workplace_id: null,
      ninja: null,
      connected_to: null,
      monitors: [],
      psref: null,
      loan: null,
      purchased_on: null,
      location: {
        room_id: 9,
        room: "Büro 0.12",
        floor_id: 4,
        floor: "Erdgeschoss",
        section: "Bauteil A",
        site: "Haus Nord",
        city: "Musterstadt",
      },
      model_id: null,
      maker_id: null,
      note: "",
      has_storage: true,
      created_at: "2026-11-20T08:00:00Z",
      retire: null,
      events: [],
    };
    stubFetch({
      "GET /api/inventory/hardware/7": device,
      "GET /api/inventory/floors/4": floor,
      "GET /api/inventory/whereabouts/geraet/7": {
        via: null,
        floors: [{ floor_id: 4, rooms: [device.location], workplace_ids: [2] }],
      },
    });
    render(<HardwareDetailPage hardwareId={7} tab="uebersicht" roles={["Bestand.Reader"]} />);
    expect(await screen.findByText("Raum Büro 0.12")).toBeTruthy();
    expect(await screen.findByText("AP-002", { selector: ".plan-spot-label" })).toBeTruthy();
    const spot = screen.getByRole("button", { name: /^AP-002 · Raum Büro 0\.12 · einzeln/ });
    expect(spot.getAttribute("aria-label")).toContain("ST-004 Einkauf – Alex Beispiel");
    expect(spot.getAttribute("aria-label")).toContain(
      "Hardware: Notebook A (Notebook) und 2 weitere",
    );
    fireEvent.pointerEnter(spot, { pointerType: "mouse" });
    expect(screen.getByRole("tooltip", { hidden: true }).textContent).toContain("Alex Beispiel");
    fireEvent.pointerLeave(spot, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
    fireEvent.click(spot);
    expect(vi.mocked(navigate)).toHaveBeenCalledWith("/bestand/arbeitsplaetze/2");
    expect(screen.getByRole("link", { name: "Büro 0.12 · Haus Nord, Erdgeschoss" })).toBeTruthy();
    const selected = await screen.findByRole("button", { name: "Büro 0.12", pressed: true });
    expect(selected).toBeTruthy();
  });
});
