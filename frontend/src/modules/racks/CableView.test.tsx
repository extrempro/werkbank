import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mounted, RoomData, TechRoom, Way, WayStop, WiredPort, Wiring } from "./api";
import { otherRooms } from "./cableTargets";
import { RoomPage } from "./RoomPage";

const room: TechRoom = {
  id: 5,
  name: "0.01",
  description: "",
  kind: "serverraum",
  floor_id: 3,
  floor: "UG",
  section: "Gebäude A",
  site_id: 7,
  site: "Standort A, Beispielstadt",
};
const closet: TechRoom = { ...room, id: 6, name: "1.02", kind: "verteiler" };
const mounted = (id: number, name: string, unit: number): Mounted => ({
  id,
  name,
  kind: name.startsWith("PF") ? "patchfeld" : "switch",
  kind_text: name.startsWith("PF") ? "Patchfeld" : "Switch",
  unit,
  units: 1,
  side: "vorn",
  half_depth: false,
  can_edit: true,
  photos: { vorn: null, hinten: null },
  stack: null,
});
const dataOf = (at: TechRoom, rack: number, devices: Mounted[]): RoomData => ({
  room: at,
  racks: [
    {
      rack: {
        id: rack,
        name: `R${rack}`,
        room: at,
        units: 10,
        used: 2,
        devices: 2,
        note: "",
        area: null,
        responsible: null,
        can_edit: false,
        created_at: "2026-12-01T08:00:00Z",
        updated_at: "2026-12-01T08:00:00Z",
        updated_by: "Ina Beispiel",
        updated_by_oid: null,
      },
      devices,
    },
  ],
  has_plan: false,
  can_create: false,
  runs: [],
});
const port = (id: number, device: number, more: Partial<WiredPort> = {}): WiredPort => ({
  id,
  device_id: device,
  group_id: device,
  number: id % 10,
  name: String(id % 10),
  label: "",
  kind: "kupfer",
  side: "vorn",
  rows: 1,
  cable_id: null,
  ...more,
});
const stop = (id: number, device: number, name: string, at: TechRoom): WayStop => ({
  port_id: id,
  port: String(id % 10),
  label: "",
  device_id: device,
  device: name,
  kind_text: "Switch",
  patch: name.startsWith("PF"),
  poe: "",
  poe_standard: "",
  place: "Rack R1, HE 9",
  room: at,
  via: null,
});
const line = { run_id: 9, run: "S1", no: 1, a: 21, b: 41, room_id: 6, room: "1.02" };
const wiring: Wiring = {
  ports: [
    port(11, 1),
    port(12, 1),
    port(13, 1, { kind: "strom" }),
    port(14, 1, { kind: "strom" }),
    port(21, 2),
    port(22, 2),
    port(23, 2, { kind: "strom" }),
  ],
  cables: [
    { id: 1, label: "K1", a: 11, b: 21 },
    { id: 2, label: "K2", a: 12, b: 22 },
    { id: 3, label: "K3", a: 13, b: 23 },
  ],
  lines: [line],
};
const stops = [stop(11, 1, "SW-1", room), stop(21, 2, "PF-1", room), stop(41, 4, "PF-2", closet)];
const way = (id: number, list: WayStop[]): Way => ({
  port_id: id,
  port: String(id % 10),
  label: "",
  kind: "kupfer",
  kind_text: "Kupfer",
  device_id: 1,
  device: "SW-1",
  can_label: true,
  cable: null,
  stops: list,
  open_ends: [],
  can_connect: false,
  cut: false,
  poe_hint: "",
});
const answers: Record<string, unknown> = {
  "/api/racks/raum/5": dataOf(room, 1, [mounted(1, "SW-1", 9), mounted(2, "PF-1", 10)]),
  "/api/racks/raum/6": dataOf(closet, 3, [mounted(4, "PF-2", 8)]),
  "/api/racks/raum/5/kabel": wiring,
  "/api/racks/raum/6/kabel": {
    ports: [port(41, 4)],
    cables: [],
    lines: [{ ...line, a: 41, b: 21, room_id: 5, room: "0.01" }],
  },
  "/api/racks/anschluesse/11": way(11, stops),
  "/api/racks/anschluesse/21": way(21, stops),
  "/api/racks/anschluesse/12": way(12, stops.slice(0, 2)),
  "/api/racks/anschluesse/14": way(14, [stop(14, 1, "SW-1", room)]),
};

let phone = false;
let missing: string[] = [];
const open = async (query = "?ansicht=kabel") => {
  window.history.replaceState(null, "", `/bestand/racks/raum/5${query}`);
  render(<RoomPage id={5} />);
  return screen.findByRole("img", { name: /Racks nebeneinander/ });
};
/** Zeichnung im Maßstab 1:1 ab 0/0, damit Zeichnung und Bildschirm dieselben Punkte haben */
const layOut = () =>
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const box = this.getAttribute("viewBox")?.split(" ").map(Number);
    return box ? new DOMRect(0, 0, box[2], box[3]) : new DOMRect(0, 0, 900, 600);
  });
const middle = (selector: string, index = 0) => {
  const box = document.querySelectorAll(selector)[index];
  const number = (name: string) => Number(box?.getAttribute(name));
  return {
    clientX: number("x") + number("width") / 2,
    clientY: number("y") + number("height") / 2,
  };
};
const bright = () =>
  [...document.querySelectorAll("[data-weg]")].map((item) => item.getAttribute("data-weg")).sort();

beforeEach(() => {
  phone = false;
  missing = [];
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("max-width"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      Promise.resolve(
        new Response(JSON.stringify(answers[path] ?? {}), {
          status: missing.includes(path) || !(path in answers) ? 404 : 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("Raum mit Kabeln", () => {
  it("schaltet zwischen Racks und Kabeln um, die Wahl steht in der Adresse", async () => {
    window.history.replaceState(null, "", "/bestand/racks/raum/5");
    render(<RoomPage id={5} />);
    expect(await screen.findByRole("link", { name: /SW-1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Kabel" }));
    expect(await screen.findByRole("img", { name: /Racks nebeneinander/ })).toBeInTheDocument();
    expect(window.location.search).toBe("?ansicht=kabel");
    expect(screen.queryByText(/Zum Umsetzen ein Gerät ziehen/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Racks" }));
    expect(screen.getByRole("link", { name: /SW-1/ })).toBeInTheDocument();
  });
});

describe("Kabel wählen", () => {
  it("hebt den Weg hervor und zeigt das Ziel-Rack hinter dem Trenner", async () => {
    layOut();
    const drawing = await open();
    fireEvent.click(drawing, middle(".cable-port"));
    await screen.findByText("Weg von SW-1, Anschluss 1 bis PF-2, Anschluss 1");
    expect(window.location.search).toContain("anschluss=11");
    expect(bright()).toEqual(["k1", "s9-1"]);
    expect(await screen.findByText("Rack R3")).toBeInTheDocument();
    expect(document.querySelectorAll(".cable-divider")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Etagenverteiler 1.02 öffnen" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/bestand\/racks\/raum\/6\?ansicht=kabel&anschluss=41/),
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("Rack R3")).toBeNull());
    expect(window.location.search).toBe("?ansicht=kabel");
    expect(bright()).toEqual([]);
  });

  it("zeigt beim Darüberfahren den Weg, ohne ihn zu wählen", async () => {
    layOut();
    const drawing = await open();
    const at = middle(".cable-port", 1);
    const move = new MouseEvent("pointermove", { bubbles: true, ...at });
    Object.assign(move, { pointerType: "mouse" });
    fireEvent(drawing, move);
    expect(document.querySelector(".cable-tip")).toHaveTextContent("SW-1, Anschluss 2");
    expect(bright()).toEqual(["k2"]);
    expect(window.location.search).toBe("?ansicht=kabel");
  });

  it("fragt nach, wenn mehrere Kabel übereinander liegen", async () => {
    layOut();
    const drawing = await open();
    // Unterkante des Patchfelds: Dort laufen seine Kabel aufeinander zur Gasse
    const panel = document.querySelectorAll(".cable-device")[1];
    const number = (name: string) => Number(panel?.getAttribute(name));
    fireEvent.click(drawing, {
      clientX: number("x") + 280,
      clientY: number("y") + number("height"),
    });
    const list = screen.getByRole("group", { name: "Welches Kabel?" });
    expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(1);
    fireEvent.keyDown(document.activeElement ?? list, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Welches Kabel?" })).toBeNull();
    fireEvent.click(drawing, {
      clientX: number("x") + 280,
      clientY: number("y") + number("height"),
    });
    fireEvent.click(screen.getByRole("button", { name: /^Strecke S1, Nr\. 1: PF-1/ }));
    await screen.findByText(/^Weg von SW-1/);
    expect(window.location.search).toContain("anschluss=21");
  });

  it("geht ohne Zeichnung: Gerät wählen, dann den Anschluss aus der Liste", async () => {
    await open();
    fireEvent.change(screen.getByRole("combobox", { name: "Gerät" }), { target: { value: "1" } });
    expect(screen.getByText("3 von 4 Anschlüssen belegt.")).toBeInTheDocument();
    expect(bright()).toEqual(["k1", "k2", "k3", "s9-1"]);
    fireEvent.click(screen.getByRole("button", { name: /^Anschluss 2.*PF-1, Anschluss 2/ }));
    await screen.findByText(/^Weg von SW-1/);
    expect(bright()).toEqual(["k2"]);
  });

  it("wählt mit dem Finger das Gerät, nicht den winzigen Anschluss", async () => {
    layOut();
    const drawing = await open();
    const down = new MouseEvent("pointerdown", { bubbles: true });
    Object.assign(down, { pointerType: "touch" });
    fireEvent(drawing, down);
    fireEvent.click(drawing, middle(".cable-port"));
    expect(screen.getByRole("heading", { name: "Anschlüsse von SW-1" })).toBeInTheDocument();
  });

  it("zeigt am Handy nur den Ausschnitt am Weg", async () => {
    phone = true;
    await open("?ansicht=kabel&anschluss=11");
    expect(await screen.findByText(/Rack R3/)).toHaveTextContent("Rack R3 (Ausschnitt)");
    expect(screen.getByText(/^Rack R1/)).toHaveTextContent("Rack R1 (Ausschnitt)");
    expect(screen.getByRole("combobox", { name: "Gerät" })).toHaveValue("1");
  });

  it("sagt, wenn das Ziel nicht lädt oder nichts steckt", async () => {
    missing = ["/api/racks/raum/6"];
    await open("?ansicht=kabel&anschluss=11");
    expect(await screen.findByText(/konnte nicht geladen werden/)).toBeInTheDocument();
    cleanup();
    await open("?ansicht=kabel&anschluss=14");
    expect(await screen.findByText("SW-1, Anschluss 4: Hier steckt kein Kabel.")).toBeVisible();
  });

  it("blendet eine Art aus, der gewählte Weg bleibt ganz", async () => {
    await open("?ansicht=kabel&anschluss=11");
    await screen.findByText("Rack R3");
    const pale = () => document.querySelectorAll(".cable-pale path").length;
    const before = pale();
    fireEvent.click(screen.getByRole("button", { name: "Strom" }));
    expect(pale()).toBe(before - 1);
    fireEvent.click(screen.getByRole("button", { name: "Kupfer" }));
    expect(bright()).toEqual(["k1", "s9-1"]);
    expect(pale()).toBe(2);
  });

  it("nennt den Fehler, wenn die Kabel nicht laden", async () => {
    missing = ["/api/racks/raum/5/kabel"];
    window.history.replaceState(null, "", "/bestand/racks/raum/5?ansicht=kabel");
    render(<RoomPage id={5} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("Räume am Weg", () => {
  it("nennt jeden anderen Raum einmal, den nächsten zuerst", () => {
    const far = { ...closet, id: 7 };
    const list = [stop(71, 7, "SW-3", far), ...stops.slice().reverse()];
    expect(otherRooms(list, 11, 5)).toEqual([6, 7]);
    expect(otherRooms(stops.slice(0, 2), 11, 5)).toEqual([]);
  });
});
