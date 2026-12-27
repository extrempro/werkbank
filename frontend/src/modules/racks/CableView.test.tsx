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
  model: "",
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
        position: null,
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
  can_order: false,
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
    // Die Station im Ziel führt in ihren Raum
    expect(screen.getByRole("link", { name: /^PF-2/ })).toHaveAttribute(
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
    expect(screen.getByText("3 von 4 Anschlüssen belegt")).toBeInTheDocument();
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
    expect(screen.getByRole("heading", { name: "SW-1" })).toBeInTheDocument();
  });

  it("zeigt am Handy nur den Ausschnitt am Weg", async () => {
    phone = true;
    await open("?ansicht=kabel&anschluss=11");
    expect(await screen.findByText("Rack R3")).toBeInTheDocument();
    expect(screen.getAllByText("Ausschnitt")).toHaveLength(2);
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

describe("Zeichnung vergrößern", () => {
  /** Der Rahmen ist 300 × 200 groß, die Zeichnung breiter und höher */
  const narrow = () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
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
        disconnect() {}
      },
    );
  };
  const width = (drawing: HTMLElement) => parseFloat(drawing.style.width);

  it("zeigt alles auf einmal und wieder in normaler Größe", async () => {
    narrow();
    const drawing = await open();
    await waitFor(() => expect(width(drawing)).toBeLessThan(500));
    const normal = width(drawing);
    const all = screen.getByRole("button", { name: "Alles zeigen" });
    const smaller = screen.getByRole("button", { name: "Verkleinern" });
    expect(all).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(all);
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(smaller).toBeDisabled();
    expect(width(drawing)).toBeLessThan(normal);
    // Die Namen stehen dann größer über den Geräten
    expect(drawing).toHaveAttribute("data-klein");
    fireEvent.click(all);
    expect(width(drawing)).toBe(normal);
    expect(smaller).toBeEnabled();
  });

  it("vergrößert über Knopf, Mausrad mit Strg und zwei Finger", async () => {
    narrow();
    layOut();
    const drawing = await open();
    await waitFor(() => expect(width(drawing)).toBeLessThan(500));
    const normal = width(drawing);
    fireEvent.click(screen.getByRole("button", { name: "Vergrößern" }));
    const bigger = width(drawing);
    expect(bigger).toBeGreaterThan(normal);
    fireEvent.wheel(drawing, { deltaY: 40 });
    expect(width(drawing)).toBe(bigger);
    fireEvent.wheel(drawing, { deltaY: 40, ctrlKey: true });
    const back = width(drawing);
    expect(back).toBeLessThan(bigger);
    const touches = (apart: number) => ({
      touches: [
        { clientX: 0, clientY: 0 },
        { clientX: apart, clientY: 0 },
      ],
    });
    fireEvent.touchStart(drawing, touches(50));
    fireEvent.touchMove(drawing, touches(100));
    expect(width(drawing)).toBeCloseTo(back * 2, 0);
    fireEvent.touchEnd(drawing, { touches: [] });
    fireEvent.touchMove(drawing, touches(200));
    expect(width(drawing)).toBeCloseTo(back * 2, 0);
  });
});

describe("Zeichnung verschieben", () => {
  const pointer = (type: string, more: MouseEventInit & { pointerType?: string }) => {
    const { pointerType = "mouse", ...init } = more;
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    return Object.assign(event, { pointerType });
  };
  const start = async (movable = true) => {
    layOut();
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(movable ? 900 : 0);
    const drawing = await open();
    const scrollBy = vi.fn();
    drawing.parentElement!.scrollBy = scrollBy;
    return { drawing, scrollBy };
  };

  it("zieht mit linker und rechter Taste, ohne danach zu wählen oder das Menü zu öffnen", async () => {
    const { drawing, scrollBy } = await start();
    const at = middle(".cable-port");
    for (const [button, buttons] of [
      [0, 1],
      [2, 2],
    ]) {
      scrollBy.mockClear();
      fireEvent(drawing, pointer("pointerdown", { ...at, button, buttons }));
      fireEvent(
        window,
        pointer("pointermove", { clientX: at.clientX - 30, clientY: at.clientY, buttons }),
      );
      expect(scrollBy).toHaveBeenCalledWith({ left: 30, top: 0 });
      fireEvent(window, pointer("pointerup", { button }));
      const menu = pointer("contextmenu", at);
      if (button === 2) {
        fireEvent(drawing, menu);
        expect(menu.defaultPrevented).toBe(true);
      } else {
        fireEvent.click(drawing, at);
      }
      expect(window.location.search).toBe("?ansicht=kabel");
    }
  });

  it("bleibt ohne Bewegung ein Klick, rechts mit normalem Menü", async () => {
    const { drawing, scrollBy } = await start();
    const at = middle(".cable-port");
    fireEvent(drawing, pointer("pointerdown", { ...at, button: 2, buttons: 2 }));
    fireEvent(window, pointer("pointerup", { button: 2 }));
    const menu = pointer("contextmenu", at);
    fireEvent(drawing, menu);
    expect(menu.defaultPrevented).toBe(false);
    fireEvent(drawing, pointer("pointerdown", { ...at, button: 0, buttons: 1 }));
    fireEvent(
      window,
      pointer("pointermove", { clientX: at.clientX + 2, clientY: at.clientY, buttons: 1 }),
    );
    fireEvent(window, pointer("pointerup", { button: 0 }));
    fireEvent.click(drawing, at);
    expect(scrollBy).not.toHaveBeenCalled();
    expect(window.location.search).toContain("anschluss=11");
  });

  it("tut nichts mit dem Finger oder wenn alles zu sehen ist", async () => {
    const { drawing, scrollBy } = await start();
    const drag = (pointerType: string) => {
      fireEvent(drawing, pointer("pointerdown", { button: 0, buttons: 1, pointerType }));
      fireEvent(
        window,
        pointer("pointermove", { clientX: 50, clientY: 50, buttons: 1, pointerType }),
      );
      fireEvent(window, pointer("pointerup", { pointerType }));
    };
    drag("touch");
    expect(scrollBy).not.toHaveBeenCalled();
    cleanup();
    vi.restoreAllMocks();
    const small = await start(false);
    fireEvent(small.drawing, pointer("pointerdown", { button: 2, buttons: 2 }));
    fireEvent(window, pointer("pointermove", { clientX: 50, clientY: 50, buttons: 2 }));
    expect(small.scrollBy).not.toHaveBeenCalled();
  });
});

describe("Seitenleiste", () => {
  it("zeigt den Raum, dann Gerät und Weg, und geht zurück zu allen Wegen", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Serverraum 0.01" })).toBeInTheDocument();
    expect(screen.getByText("1 Rack, 4 Kabel und Strecken")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Belegung von R1" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Gerät" }), { target: { value: "1" } });
    expect(screen.getByRole("link", { name: "Gerät öffnen" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Anschluss 2/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Alle Wege von SW-1" }));
    expect(screen.getByText("3 von 4 Anschlüssen belegt")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Auswahl aufheben" }));
    expect(screen.getByRole("heading", { name: "Serverraum 0.01" })).toBeInTheDocument();
    expect(window.location.search).toBe("?ansicht=kabel");
  });

  it("öffnet den anderen Raum über Schild und Trenner", async () => {
    layOut();
    await open();
    const sign = () => document.querySelector(".cable-sign[data-raum='6'] text")!;
    expect(sign()).toHaveTextContent("1.02");
    fireEvent.click(sign());
    expect(window.location.pathname + window.location.search).toBe(
      "/bestand/racks/raum/6?ansicht=kabel",
    );
    cleanup();
    await open("?ansicht=kabel&anschluss=11");
    await screen.findByText("Rack R3");
    fireEvent.click(sign());
    expect(window.location.search).toContain("anschluss=41");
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
