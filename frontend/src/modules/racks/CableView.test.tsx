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
  active: !name.startsWith("PF"),
  unit,
  units: 1,
  side: "vorn",
  half_depth: false,
  can_edit: true,
  photos: { vorn: null, hinten: null },
  model: "",
  stack: null,
  media: [],
});
const dataOf = (at: TechRoom, rack: number, devices: Mounted[]): RoomData => ({
  room: at,
  loose: [],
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
      upright: [],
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
  fiber: "",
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
  access_point: null,
});
const line = { run_id: 9, run: "S1", no: 1, a: 21, b: 41, room_id: 6, room: "1.02", fiber: "" };
const wiring: Wiring = {
  outside: [],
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
  frames: [],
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
  line: null,
  supply: null,
  reach: null,
});
const answers: Record<string, unknown> = {
  "/api/racks": {
    racks: [
      { id: 1, room },
      { id: 3, room: closet },
    ],
    rooms: [room, closet, { ...closet, id: 8, name: "ohne Rack" }],
  },
  "/api/racks/strecken": {
    runs: [{ id: 9, kind_text: "LWL", a: { room }, b: { room: closet } }],
  },
  "/api/racks/raum/5": dataOf(room, 1, [mounted(1, "SW-1", 9), mounted(2, "PF-1", 10)]),
  "/api/racks/raum/6": dataOf(closet, 3, [mounted(4, "PF-2", 8)]),
  "/api/racks/raum/5/kabel": wiring,
  "/api/racks/raum/6/kabel": {
    ports: [port(41, 4)],
    cables: [],
    frames: [],
    outside: [],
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

describe("Schalter „Namen“", () => {
  it("nimmt die Namen aus der Zeichnung, nur das gewählte Gerät behält seinen", async () => {
    layOut();
    await open();
    const names = () =>
      [...document.querySelectorAll(".cable-device-name")].map((name) => name.textContent);
    expect(names().length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: "Namen", pressed: true }));
    expect(names()).toEqual([]);
    fireEvent.change(screen.getByRole("combobox", { name: "Gerät" }), { target: { value: "1" } });
    await waitFor(() => expect(names()).toEqual(["SW-1"]));
    fireEvent.click(screen.getByRole("button", { name: "Namen", pressed: false }));
    expect(names().length).toBeGreaterThan(1);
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
    fireEvent.click(
      screen.getByRole("button", { name: /^Feste Leitung S1, Nr\. 1 \(Kupfer.*\): PF-1/ }),
    );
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

  it("trennt LWL nach dem Fasertyp, in Farbe, Legende und Text", async () => {
    const glass = { ...wiring, lines: [] };
    glass.ports = wiring.ports.map((entry) =>
      [11, 21].includes(entry.id)
        ? { ...entry, kind: "lwl", fiber: "os2" }
        : [12, 22].includes(entry.id)
          ? { ...entry, kind: "lwl" }
          : entry,
    );
    const before = answers["/api/racks/raum/5/kabel"];
    answers["/api/racks/raum/5/kabel"] = glass;
    try {
      await open();
      const single = screen.getByRole("button", { name: "Singlemode" });
      expect(single).toHaveAttribute("data-faser", "single");
      expect(screen.getByRole("button", { name: "LWL ohne Angabe" })).not.toHaveAttribute(
        "data-faser",
      );
      const lines = () => document.querySelectorAll('.cable-pale path[data-faser="single"]');
      expect(lines()).toHaveLength(1);
      fireEvent.click(single);
      expect(lines()).toHaveLength(0);
    } finally {
      answers["/api/racks/raum/5/kabel"] = before;
    }
  });

  it("nennt den Fehler, wenn die Kabel nicht laden", async () => {
    missing = ["/api/racks/raum/5/kabel"];
    window.history.replaceState(null, "", "/bestand/racks/raum/5?ansicht=kabel");
    render(<RoomPage id={5} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("Zeichnung bewegen", () => {
  type Pointer = MouseEventInit & { pointerType?: string; pointerId?: number };
  const pointer = (type: string, { pointerType = "mouse", pointerId = 1, ...init }: Pointer) =>
    Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }), {
      pointerType,
      pointerId,
    });
  /** Fläche 900 × 600, die Zeichnung passt ganz hinein; ohne Fahrt, damit alles sofort gilt */
  const start = async (query?: string, wide = 900) => {
    layOut();
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(wide);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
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
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduced-motion"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const drawing = await open(query);
    const place = () => {
      const [x = 0, y = 0] = (drawing.style.transform.match(/-?[\d.]+(?=px)/g) ?? []).map(Number);
      return { x, y, width: parseFloat(drawing.style.width) };
    };
    return { drawing, place, frame: drawing.parentElement! };
  };
  const button = (name: string) => screen.getByRole("button", { name });

  it("zieht mit linker und rechter Taste, ohne danach zu wählen oder das Menü zu öffnen", async () => {
    const { drawing, place } = await start();
    const at = middle(".cable-port");
    for (const [key, buttons] of [
      [0, 1],
      [2, 2],
    ]) {
      const before = place();
      fireEvent(drawing, pointer("pointerdown", { ...at, button: key, buttons }));
      const to = { clientX: at.clientX - 30, clientY: at.clientY + 20 };
      fireEvent(window, pointer("pointermove", { ...to, buttons }));
      expect(place().x).toBeCloseTo(before.x - 30, 0);
      expect(place().y).toBeCloseTo(before.y + 20, 0);
      fireEvent(window, pointer("pointerup", { button: key }));
      if (key === 0) {
        fireEvent.click(drawing, at);
      } else {
        const menu = pointer("contextmenu", at);
        fireEvent(drawing, menu);
        expect(menu.defaultPrevented).toBe(true);
      }
      expect(window.location.search).toBe("?ansicht=kabel");
    }
    expect(button("Alles zeigen")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button("Alles zeigen"));
    expect(button("Alles zeigen")).toHaveAttribute("aria-pressed", "true");
  });

  it("bleibt ohne Bewegung ein Klick", async () => {
    const { drawing, place } = await start();
    const at = middle(".cable-port");
    const before = place();
    fireEvent(drawing, pointer("pointerdown", { ...at, buttons: 1 }));
    fireEvent(window, pointer("pointermove", { ...at, clientX: at.clientX + 2, buttons: 1 }));
    fireEvent(window, pointer("pointerup", {}));
    expect(place()).toEqual(before);
    fireEvent.click(drawing, at);
    expect(window.location.search).toContain("anschluss=11");
  });

  it("zoomt mit dem Mausrad erst nach einem Klick, mit Strg immer", async () => {
    const { drawing, place } = await start();
    const before = place().width;
    const locked = new WheelEvent("wheel", { deltaY: -50, bubbles: true, cancelable: true });
    fireEvent(drawing, locked);
    expect(locked.defaultPrevented).toBe(false);
    expect(screen.getByText(/Erst in die Zeichnung klicken/)).toBeInTheDocument();
    fireEvent.wheel(drawing, { deltaY: -50, ctrlKey: true });
    const zoomed = place().width;
    expect(zoomed).toBeGreaterThan(before);
    expect(screen.queryByText(/Erst in die Zeichnung klicken/)).toBeNull();
    fireEvent(drawing, pointer("pointerdown", { buttons: 1 }));
    fireEvent(window, pointer("pointerup", {}));
    fireEvent.wheel(drawing, { deltaY: 50 });
    expect(place().width).toBeLessThan(zoomed);
  });

  it("zoomt mit zwei Fingern und verschiebt dabei", async () => {
    const { drawing, place } = await start();
    const touch = (type: string, pointerId: number, clientX: number) =>
      fireEvent(
        type === "pointerdown" ? drawing : window,
        pointer(type, { pointerId, clientX, clientY: 100, pointerType: "touch" }),
      );
    const before = place().width;
    touch("pointerdown", 1, 100);
    touch("pointerdown", 2, 200);
    touch("pointermove", 2, 250);
    expect(place().width).toBeCloseTo(before * 1.5, 0);
    touch("pointerup", 1, 100);
    touch("pointerup", 2, 250);
  });

  it("geht mit Knöpfen und Tastatur", async () => {
    const { place, frame } = await start();
    const before = place();
    fireEvent.click(button("Vergrößern"));
    expect(place().width).toBeCloseTo(before.width * 1.4, 0);
    fireEvent.keyDown(frame, { key: "-" });
    expect(place().width).toBeLessThan(before.width * 1.4);
    fireEvent.keyDown(frame, { key: "0" });
    expect(place()).toEqual(before);
    fireEvent.keyDown(frame, { key: "ArrowRight" });
    expect(place().x).toBeCloseTo(before.x - 80, 0);
    for (let step = 0; step < 12; step += 1) {
      fireEvent.click(button("Verkleinern"));
    }
    expect(button("Verkleinern")).toBeDisabled();
  });

  it("setzt klein gezeichnet größere Namen über die Geräte", async () => {
    const { drawing, place } = await start("?ansicht=kabel", 300);
    expect(drawing).toHaveAttribute("data-klein");
    expect(place().width).toBeLessThanOrEqual(300);
    expect(document.querySelectorAll(".cable-names-device").length).toBeGreaterThan(0);
  });

  it("fährt zum gewählten Weg, wenn er nicht zu sehen ist", async () => {
    const { place, frame } = await start();
    for (let step = 0; step < 20; step += 1) {
      fireEvent.keyDown(frame, { key: "ArrowRight" });
    }
    const away = place();
    fireEvent.change(screen.getByRole("combobox", { name: "Gerät" }), { target: { value: "1" } });
    await waitFor(() => expect(place().x).toBeGreaterThan(away.x));
  });

  it("füllt im Vollbild das Fenster; Esc hebt erst die Auswahl auf, dann beendet es", async () => {
    await start("?ansicht=kabel&geraet=1");
    fireEvent.click(button("Vollbild"));
    expect(screen.getByRole("dialog", { name: "Kabel im Raum" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(window.location.search).toBe("?ansicht=kabel");
    expect(screen.getByRole("dialog", { name: "Kabel im Raum" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Kabel im Raum" })).toBeInTheDocument();
  });
});

describe("Seitenleiste", () => {
  it("zeigt den Raum, dann Gerät und Weg, und geht zurück zu allen Wegen", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 2, name: "Serverraum 0.01" })).toBeInTheDocument();
    expect(screen.getByText("1 Rack, 4 Kabel und feste Leitungen")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Belegung von R1" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Gerät" }), { target: { value: "1" } });
    expect(screen.getByRole("link", { name: "Gerät öffnen" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Anschluss 2/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Alle Wege von SW-1" }));
    expect(screen.getByText("3 von 4 Anschlüssen belegt")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Auswahl aufheben" }));
    expect(screen.getByRole("heading", { level: 2, name: "Serverraum 0.01" })).toBeInTheDocument();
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

describe("Mehrere Räume", () => {
  it("zeigt gewählte Räume ganz daneben, die Wahl steht in der Adresse", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Räume auswählen" }));
    const list = screen.getByRole("group", { name: "Räume auswählen" });
    // Verbundene Räume stehen ganz oben
    const linked = await within(list).findByRole("region", { name: "Verbundene Räume" });
    fireEvent.click(within(linked).getByRole("checkbox", { name: /Etagenverteiler 1\.02/ }));
    expect(await screen.findByText("Rack R3")).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("raeume")).toBe("6");
    expect(screen.getByRole("button", { name: "Räume auswählen (2)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "2 Räume" })).toBeInTheDocument();
    // Beide Enden sind zu sehen: kein Schild in den anderen Raum
    expect(document.querySelectorAll(".cable-sign[data-raum]")).toHaveLength(0);
    // Ein Gerät im zweiten Raum ist genauso wählbar
    fireEvent.change(screen.getByRole("combobox", { name: "Gerät" }), { target: { value: "4" } });
    expect(screen.getByRole("heading", { level: 2, name: "PF-2" })).toBeInTheDocument();
    expect(screen.getByText(/Etagenverteiler 1\.02, R3/)).toBeInTheDocument();
    expect(bright()).toEqual(["k1", "s9-1"]);
    fireEvent.click(within(linked).getByRole("checkbox", { name: /Etagenverteiler 1\.02/ }));
    await waitFor(() => expect(screen.queryByText("Rack R3")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Fertig" }));
    expect(screen.queryByRole("group", { name: "Räume auswählen" })).toBeNull();
  });

  it("sagt, wenn ein gewählter Raum nicht lädt", async () => {
    missing = ["/api/racks/raum/6"];
    await open("?ansicht=kabel&raeume=6");
    expect(await screen.findByText(/Ein gewählter Raum konnte/)).toBeInTheDocument();
  });
});

describe("Kabel in 3D", () => {
  it("führt ohne 3D-Grafik zur flachen Ansicht, die Auswahl bleibt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    window.history.replaceState(null, "", "/bestand/racks/raum/5?ansicht=3d&anschluss=11");
    render(<RoomPage id={5} />);
    // Neben der Zeichnung steht der Weg wie sonst auch
    expect(await screen.findByText(/^Weg von SW-1, Anschluss 1 bis PF-2/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "von hinten" })).toBeNull();
    expect(await screen.findByRole("link", { name: /^PF-2/ })).toHaveAttribute(
      "href",
      expect.stringContaining("ansicht=3d"),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Kabel flach ansehen" }));
    expect(await screen.findByRole("img", { name: /Racks nebeneinander/ })).toBeInTheDocument();
    expect(window.location.search).toContain("anschluss=11");
    expect(window.location.search).toContain("ansicht=kabel");
  });
});

describe("Räume am Weg", () => {
  it("nennt jeden anderen Raum einmal, den nächsten zuerst", () => {
    const far = { ...closet, id: 7 };
    const list = [stop(71, 7, "SW-3", far), ...stops.slice().reverse()];
    expect(otherRooms(list, 11, [5])).toEqual([6, 7]);
    expect(otherRooms(stops.slice(0, 2), 11, [5])).toEqual([]);
  });
});
