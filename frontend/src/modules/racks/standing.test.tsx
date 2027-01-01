import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Locations } from "../inventory/api";
import type { Device, DeviceDetail, Port, RoomData, RoomTargets, TechRoom, Way } from "./api";
import { exitsOf, wiresOf } from "./cableLayout";
import { DevicePage } from "./DevicePage";
import { DevicesPage } from "./DevicesPage";
import { roomName } from "./parts";
import { RoomPage } from "./RoomPage";
import {
  effects,
  modelPorts,
  portsOf,
  proposedPort,
  roomChoices,
  targetChoices,
  type SeatView,
} from "./seat";
import { drawingOf } from "./topologyLayout";
import { netSpaceOf } from "./topologySpace";
import { Net } from "./topology";
import { link, NET, room as netRoom, unit } from "./topologyFixture";

/* Geräte ohne Rack: Büro-Switch „bs-1“ in Raum 2.14, Patchfeld „PF-1“ im Verteiler */

const office = {
  id: 9,
  name: "2.14",
  description: "",
  kind: "",
  site_id: 7,
  site: "Standort A",
  section: "Haus A",
  floor_id: 3,
  floor: "2. OG",
  city: "Beispielstadt",
} as unknown as TechRoom;
const port = (number: number, more: Partial<Port> = {}): Port => ({
  id: 100 + number,
  number,
  name: String(number),
  label: "",
  poe: "",
  poe_standard: "",
  connected: "",
  run: null,
  access_point: "",
  line: "",
  lined: false,
  vlan: null,
  tagged: [],
  vlan_all: false,
  open_vlan: null,
  open_tagged: [],
  ...more,
});
const device = {
  id: 7,
  name: "bs-1",
  kind: "switch",
  kind_text: "Switch",
  active: true,
  model: "Switch 8",
  role: null,
  units: 1,
  half_depth: true,
  place: null,
  standing: { room: office, spot: "Regal links" },
  uplink: "fehlt",
  maintenance_until: null,
  linked: false,
  serial: "",
  hints: [],
  poe_gives: 0,
  free_ports: null,
  uncabled: true,
  poe_needs: 0,
  stack: null,
  area: null,
  responsible: null,
  can_edit: true,
} as unknown as Device;
const detailOf = (own: Partial<Device> = {}, ports: Port[] = [port(1), port(2), port(8)]) =>
  ({
    device: { ...device, ...own },
    active: true,
    serial: "",
    hardware: null,
    note: "",
    firmware: "",
    firmware_on: null,
    addresses: [],
    can_see_addresses: false,
    has_addresses: false,
    fields: [],
    ports: [
      {
        id: 1,
        kind: "kupfer",
        kind_text: "Kupfer",
        prefix: "",
        side: "vorn",
        rows: 1,
        flow: "",
        plug: "",
        ports,
      },
    ],
    vlans: [],
    has_vlans: false,
    photos: { vorn: null, hinten: null },
    stack: null,
    stackable: true,
    syncs_room: false,
  }) as unknown as DeviceDetail;
const tree = {
  cities: [
    {
      id: 1,
      name: "Beispielstadt",
      sites: [
        {
          id: 7,
          name: "Standort A",
          sections: [
            {
              id: 2,
              name: "Haus A",
              floors: [
                {
                  id: 3,
                  name: "2. OG",
                  rooms: [
                    { id: 9, name: "2.14", kind: "" },
                    { id: 5, name: "Verteiler 2", kind: "verteiler" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as unknown as Locations;
const targets = {
  room: "2.14",
  panels: [
    {
      id: 22,
      name: "PF-1",
      place: "Rack A1, HE 10",
      room: "Verteiler 2",
      takes_cable: false,
      ports: [
        { id: 401, name: "14", label: "2.14 links", onward: "sw-1, 14" },
        { id: 402, name: "15", label: "", onward: "" },
      ],
    },
  ],
  devices: [
    {
      id: 30,
      name: "sw-1",
      kind_text: "Switch",
      place: "Rack A1, HE 3",
      room: "Verteiler 2",
      rack_id: 11,
      unit: 3,
      ports: [{ id: 501, name: "20", label: "", leads_to: "", poe: "" }],
    },
  ],
} as RoomTargets;
const racksData = {
  racks: [],
  rooms: [],
  areas: [],
  own_areas: [],
  departments: [],
  without_area: true,
  can_create: true,
  can_manage: false,
};

let sent: { method: string; path: string; body: unknown }[] = [];
function serve(answers: Record<string, unknown>) {
  const all: Record<string, unknown> = {
    "/api/racks": racksData,
    "/api/racks/standorte": tree,
    "/api/racks/raum/9/ziele?kind=kupfer&port_id=108": targets,
    "/api/racks/kabelnummern": { ranges: [], can_edit: false },
    "/api/racks/modelle": { models: [], fields: [], kinds: [], inventory_models: [], roles: [] },
    ...answers,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
        sent.push({ method, path, body });
      }
      return Promise.resolve(
        new Response(JSON.stringify(method === "GET" ? (all[path] ?? []) : { id: 7 }), {
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
}

beforeEach(() => {
  sent = [];
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("Platz ohne Rack: Auswahl", () => {
  it("nennt Büros mit „Raum“, Technikräume mit ihrem Namen", () => {
    expect(roomName(office)).toBe("Raum 2.14");
    expect(roomChoices(tree).map(({ label, detail }) => [label, detail])).toEqual([
      ["Raum 2.14", "2. OG, Haus A, Standort A"],
      ["Verteiler 2", "Etagenverteiler, 2. OG, Haus A, Standort A"],
    ]);
  });

  it("schlägt am Switch den letzten freien Anschluss vor, sonst den ersten", () => {
    const ports = portsOf(detailOf());
    expect(proposedPort(ports, "switch")?.id).toBe(108);
    expect(proposedPort(ports, "drucker")?.id).toBe(101);
    // Was schon verbunden ist, ist der Uplink
    const used = portsOf(detailOf({}, [port(1, { connected: "sw-1, 3" }), port(2)]));
    expect(proposedPort(used, "switch")?.id).toBe(101);
    const fresh = modelPorts([
      { kind: "strom", prefix: "Netzteil", count: 1 },
      { kind: "kupfer", prefix: "", count: 8 },
      { kind: "lwl", prefix: "SFP", count: 2 },
    ] as unknown as Parameters<typeof modelPorts>[0]);
    expect(fresh).toHaveLength(10);
    expect(proposedPort(fresh, "switch")?.input).toEqual({ prefix: "", number: 8 });
  });

  it("sagt am Ziel, wohin es weitergeht", () => {
    expect(targetChoices(targets, "patchfeld").map(({ detail }) => detail)).toEqual([
      "geht zu sw-1, 14, 2.14 links, Verteiler 2",
      "vorn noch frei, Verteiler 2",
    ]);
    expect(targetChoices(targets, "direkt")[0]?.detail).toBe("Switch, Verteiler 2, Rack A1, HE 3");
  });

  it("nennt vor dem Speichern, was danach gilt", () => {
    const [first, second] = targetChoices(targets, "patchfeld");
    const view = (more: object) =>
      ({
        way: "raum",
        room: roomChoices(tree)[0],
        uplink: true,
        link: "patchfeld",
        own: portsOf(detailOf())[0],
        target: first,
        ...more,
      }) as unknown as SeatView;
    expect(effects(view({}), "switch", false)).toEqual([
      "Standort ist Standort A, damit gelten dessen VLANs.",
      "Der Netzplan zeigt das Gerät in Raum 2.14.",
      "Der Weg führt über PF-1, Anschluss 14 zu sw-1, 14.",
    ]);
    const own = { ...portsOf(detailOf())[0], connected: "sw-1, 3" };
    expect(effects(view({ target: second, own }), "drucker", true)).toEqual([
      "Standort ist Standort A.",
      "Am Patchfeld steckt vorn noch kein Kabel. Das Gerät bekommt dafür einen Hinweis.",
      "Die bisherige Verbindung zu sw-1, 3 wird getrennt.",
    ]);
    // Dasselbe Patchfeld-Kabel wird umgesteckt statt getrennt
    const takes = { ...second, takes: true };
    expect(effects(view({ target: takes, own }), "drucker", true).at(-1)).toBe(
      "Das Kabel an sw-1, 3 steckt danach in PF-1, Anschluss 15.",
    );
    expect(effects(view({ target: null, link: "" }), "switch", false).at(-1)).toBe(
      "Am Switch steht dann „Uplink fehlt“.",
    );
    // An einem anderen Standort bleibt nichts verbunden
    const stays = view({ target: null, link: "" });
    expect(effects(stays, "switch", true, "Standort A")).toHaveLength(2);
    expect(effects(stays, "switch", true, "Standort B").slice(2)).toEqual([
      "Was nach Standort B führt, wird getrennt.",
      "Am Switch steht dann „Uplink fehlt“.",
    ]);
    expect(effects(view({ room: null }), "switch", false)).toEqual([]);
  });
});

describe("Platz ohne Rack: Gerät", () => {
  const show = async (detail: DeviceDetail, more: Record<string, unknown> = {}) => {
    serve({ "/api/racks/geraete/7": detail, ...more });
    render(<DevicePage id={7} />);
    await screen.findByRole("heading", { level: 1, name: "bs-1" });
  };

  it("stellt ein Gerät in einen Raum und legt die Leitung zum Patchfeld", async () => {
    await show(detailOf({ standing: null, uplink: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Einbauen" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(await dialog.findByRole("radio", { name: /^Raum 2\.14/ }));
    fireEvent.change(dialog.getByLabelText(/^Wo im Raum/), { target: { value: " Regal " } });
    // Der Uplink ist freiwillig; erst mit der Wahl kommt der Anschluss dazu
    expect(dialog.getByRole("button", { name: "Später eintragen", pressed: true })).toBeVisible();
    expect(dialog.queryByText("Anschluss am Gerät")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Über ein Patchfeld" }));
    expect(await dialog.findByRole("radio", { name: /^Anschluss 8/ })).toBeChecked();
    await dialog.findByRole("radio", { name: /^PF-1, Anschluss 14/ });
    // Ohne Ziel geht nichts hinaus
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(
      dialog.getAllByText("Wähl den Anschluss oder verbinde das Gerät später.").length,
    ).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    fireEvent.click(dialog.getByRole("radio", { name: /^PF-1, Anschluss 14/ }));
    expect(dialog.getByText(/Der Weg führt über PF-1, Anschluss 14/)).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      method: "PUT",
      path: "/api/racks/geraete/7/platz",
      body: {
        place: { room_id: 9, spot: "Regal" },
        link: { way: "patchfeld", port_id: 108, target_id: 401, fiber: "" },
      },
    });
  });

  it("nennt im Kopf Raum, Gebäudeteil und Etage und die Notiz nur einmal", async () => {
    await show({ ...detailOf(), note: "Steht hinter dem Drucker" });
    const facts = document.querySelector<HTMLElement>(".head-facts")!;
    expect(facts).toHaveTextContent(/Haus A › 2\. OG, ohne Rack/);
    expect(within(facts).getByText("Steht hinter dem Drucker")).toBeVisible();
    expect(screen.getAllByText("Steht hinter dem Drucker")).toHaveLength(1);
  });

  it("speichert ohne Uplink, auch wenn sich nur die Stelle ändert", async () => {
    await show(detailOf());
    fireEvent.click(screen.getByRole("button", { name: "Platz ändern" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(await dialog.findByLabelText(/^Wo im Raum/), { target: { value: "Tisch" } });
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ place: { room_id: 9, spot: "Tisch" }, link: null });
  });

  it("bietet Blenden und Rahmen nur das Rack an", async () => {
    await show(detailOf({ kind: "blende", standing: null, uplink: "" }, []), {
      "/api/racks": { ...racksData, racks: [] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Einbauen" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("button", { name: "Im Raum, ohne Rack" })).toBeNull();
  });

  it("sagt, dass der Uplink fehlt, und führt zum Platz", async () => {
    await show(detailOf());
    expect(screen.getByText(/steht im Netzplan ohne Verbindung/)).toBeVisible();
    expect(screen.getAllByText(/Raum 2\.14/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Uplink eintragen" }));
    const dialog = await screen.findByRole("dialog", { name: "bs-1: Platz ändern" });
    // Hier geht es um den Uplink, also gleich mit Patchfeld
    expect(
      await within(dialog).findByRole("button", { name: "Über ein Patchfeld", pressed: true }),
    ).toBeVisible();
  });

  it("lässt beim Eintragen des Uplinks ein vorhandenes Kabel in Ruhe", async () => {
    await show(detailOf({}, [port(1, { connected: "srv-1, NIC 1" }), port(2), port(8)]));
    fireEvent.click(screen.getByRole("button", { name: "Uplink eintragen" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      await dialog.findByRole("button", { name: "Über ein Patchfeld", pressed: true }),
    ).toBeVisible();
    fireEvent.click(await dialog.findByRole("radio", { name: /^PF-1, Anschluss 14/ }));
    expect(dialog.queryByText(/Die bisherige Verbindung/)).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toMatchObject({ link: { way: "patchfeld", port_id: 108 } });
  });

  it("öffnet am Patchfeld das Kabel, das vorn noch fehlt", async () => {
    const end = { port_id: 402, port: "15", device_id: 22, device: "PF-1", kind: "kupfer" };
    const way = { port_id: 108, stops: [{ ...end }], open_ends: [402] } as unknown as Way;
    await show(
      detailOf({ uplink: "patchfeld" }, [port(8, { connected: "PF-1, 15", lined: true })]),
      {
        "/api/racks/anschluesse/108": way,
        "/api/racks/anschluesse/402/freie": {
          ...targets,
          kind_text: "Kupfer",
          devices: [],
          frames: [],
        },
      },
    );
    expect(screen.getByText(/Die Leitung liegt an PF-1, 15/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Patchkabel eintragen" }));
    const dialog = await screen.findByRole("dialog", { name: /PF-1/ });
    // Erst mit den freien Anschlüssen ist das Fenster fertig geladen
    expect(await within(dialog).findByText(/gibt es keinen freien Anschluss/)).toBeVisible();
  });

  it("bietet ohne Recht zum Ändern keinen Knopf", async () => {
    await show(detailOf({ can_edit: false }));
    expect(screen.getByText(/steht im Netzplan ohne Verbindung/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Uplink eintragen" })).toBeNull();
  });

  it("löst die Leitung nach Rückfrage", async () => {
    const way = {
      port_id: 108,
      port: "8",
      device: "bs-1",
      device_id: 7,
      stops: [{ port_id: 108, room: { id: 9, name: "2.14" } }],
      cable: null,
      line: { port_id: 108, other: "PF-1, Anschluss 15", can_edit: true },
      open_ends: [],
      can_connect: true,
      can_label: true,
      poe_hint: "",
    };
    await show(detailOf({ uplink: "" }, [port(8, { connected: "PF-1, 15", lined: true })]), {
      "/api/racks/anschluesse/108": way,
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Kupfer 8\b.*Weg zeigen$/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Leitung lösen" }));
    // Verbinden geht erst, wenn die Leitung weg ist
    expect(screen.queryByRole("button", { name: "Verbinden" })).toBeNull();
    expect(sent).toEqual([]);
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Leitung lösen" }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: "DELETE", path: "/api/racks/leitung/108" });
  });
});

describe("Geräte ohne Rack in Listen und Zeichnungen", () => {
  it("steht in der Liste mit Raum und Uplink", async () => {
    serve({
      "/api/racks/geraete": {
        ...racksData,
        sites: [],
        roles: [],
        kinds: [],
        found_devices: 0,
        devices: [device, { ...device, id: 8, name: "alt-1", standing: null, uplink: "" }],
      },
    });
    render(<DevicesPage />);
    const row = (await screen.findByRole("link", { name: "bs-1" })).closest("tr")!;
    expect(row).toHaveTextContent("Raum 2.14");
    expect(row).toHaveTextContent("Regal links");
    expect(row).toHaveTextContent("Uplink fehlt");
    expect(screen.getByRole("link", { name: "alt-1" }).closest("tr")).toHaveTextContent(
      "nicht eingebaut",
    );
  });

  it("steht im Raum auch ohne ein einziges Rack", async () => {
    serve({
      "/api/racks/raum/5": {
        room: { ...office, id: 5, name: "Verteiler 2", kind: "verteiler" },
        racks: [],
        loose: [{ id: 7, name: "bs-1", kind_text: "Switch", model: "Switch 8", spot: "Wand" }],
        has_plan: false,
        can_create: false,
        can_order: false,
        runs: [],
      } as unknown as RoomData,
    });
    render(<RoomPage id={5} />);
    const list = within(await screen.findByRole("region", { name: /Ohne Rack in diesem Raum/ }));
    expect(list.getByRole("link", { name: "bs-1" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/7",
    );
    expect(list.getByText("Switch, Switch 8, Wand")).toBeVisible();
  });

  it("führt Kabel in Büros aus der Kabelansicht hinaus", () => {
    const wires = wiresOf({
      ports: [
        { id: 11, kind: "lwl", fiber: "os2" },
        { id: 12, kind: "lwl", fiber: "os2" },
      ] as never,
      cables: [],
      frames: [],
      lines: [],
      outside: [
        { cable_id: 3, label: "K3", a: 11, b: 61, device: "bs-1", port: "8", room: "Raum 2.14" },
        { cable_id: null, label: "", a: 12, b: 62, device: "bs-2", port: "8", room: "Raum 2.15" },
      ],
    });
    expect(wires.map(({ key, to }) => [key, to])).toEqual([
      ["k3", "bs-1, Anschluss 8 (Raum 2.14)"],
      ["l62", "bs-2, Anschluss 8 (Raum 2.15)"],
    ]);
    // Am Anschluss steht der Typ des Kabels vorn; die Leitung dahinter hat keinen
    expect(wires.map(({ fiber }) => fiber)).toEqual(["os2", ""]);
    expect(exitsOf(wires.slice(0, 1))).toEqual([{ id: null, name: "Raum 2.14" }]);
    expect(exitsOf(wires)).toEqual([{ id: null, name: "Räume ohne Rack" }]);
  });

  it("zeichnet das Büro im Netzplan als eigenen, gestrichelten Raum", () => {
    const base = NET.units.find((entry) => entry.name === "sw-1")!;
    const loose = { ...netRoom(90, "Raum 2.14"), kind: "" } as NonNullable<typeof base.room>;
    const data = {
      ...NET,
      units: [...NET.units, unit(77, "bs-1", { room: loose })],
      links: [...NET.links, link(777, base.id, 77)],
    };
    const drawing = drawingOf(data);
    const marked = [...drawing.frames, ...drawing.labels].filter((entry) => entry.loose);
    expect(marked).toHaveLength(1);
    const rooms = netSpaceOf(new Net(data)).rooms.filter((entry) => entry.loose);
    expect(rooms.map(({ name }) => name)).toEqual(["Raum 2.14"]);
  });
});
