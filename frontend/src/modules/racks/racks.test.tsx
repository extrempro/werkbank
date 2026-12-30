import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseDevicePath,
  parseRoomPath,
  roomPath,
  type Catalog,
  type RackRole,
  type Device,
  type DeviceAddress,
  type DeviceDetail,
  type DevicesData,
  type Mounted,
  type Rack,
  type RacksData,
  type RoomData,
  type TechRoom,
  type Way,
  type Poe,
  type PoeStandard,
  type Port,
} from "./api";
import { DevicePage } from "./DevicePage";
import { DevicesPage } from "./DevicesPage";
import {
  closest,
  freeUnits,
  nearest,
  rangesText,
  slotsOf,
  startAt,
  startIn,
  suggested,
  unitText,
} from "./layout";
import { ModelsPage } from "./ModelsPage";
import { heOf } from "./parts";
import { groupPoe, numbersText, numbersValid, poeSummary } from "./poe";
import { portInput, portProblems, portRows } from "./PortRows";
import { DepartmentField } from "../network/Responsible";
import { RacksPage } from "./RacksPage";
import { RoomPage } from "./RoomPage";

const area = { id: 1, name: "Haustechnik" };
const room: TechRoom = {
  id: 5,
  name: "0.01",
  description: "Technik",
  kind: "serverraum",
  floor_id: 3,
  floor: "UG",
  section: "Gebäude A",
  site_id: 7,
  site: "Standort A, Beispielstadt",
};
const closet: TechRoom = { ...room, id: 6, name: "1.02", kind: "verteiler", floor: "1. OG" };
const entry = {
  area,
  responsible: {
    department: { id: 3, name: "Abteilung A" },
    position: "",
    name: "",
    oid: null,
    link: null,
  },
  can_edit: true,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};
const rack: Rack = {
  ...entry,
  id: 11,
  name: "A1",
  room,
  units: 10,
  position: null,
  used: 3,
  devices: 2,
  note: "",
};
const noPhotos = { vorn: null, hinten: null };
const server: Mounted = {
  model: "",
  stack: null,
  photos: noPhotos,
  id: 21,
  name: "server-01",
  kind: "server",
  kind_text: "Server",
  active: true,
  unit: 2,
  units: 2,
  side: "vorn",
  half_depth: false,
  can_edit: true,
};
const panel: Mounted = {
  model: "",
  stack: null,
  photos: noPhotos,
  id: 22,
  name: "PF-1",
  kind: "patchfeld",
  kind_text: "Patchfeld",
  active: false,
  unit: 10,
  units: 1,
  side: "hinten",
  half_depth: true,
  can_edit: false,
};
const rights = {
  areas: [area],
  own_areas: [{ ...area, member: true, department_id: null }],
  departments: [
    { id: 3, name: "Abteilung A" },
    { id: 4, name: "Abteilung B" },
  ],
  without_area: false,
  can_create: true,
  can_manage: false,
};
const racksData: RacksData = {
  ...rights,
  racks: [rack, { ...rack, id: 12, name: "B2", can_edit: false, area: null, responsible: null }],
  rooms: [room, closet],
};
const roomData: RoomData = {
  room,
  racks: [{ rack, devices: [panel, server], upright: [] }],
  has_plan: false,
  can_create: true,
  can_order: false,
  runs: [],
};
const device: Device = {
  ...entry,
  id: 21,
  name: "server-01",
  kind: "server",
  kind_text: "Server",
  active: true,
  model: "Server 2 HE",
  role: { id: 71, name: "Backup-Server", color: "gruen" },
  units: 2,
  half_depth: false,
  place: { rack_id: 11, rack: "A1", unit: 2, side: "vorn", edge: "", room },
  maintenance_until: "2027-02-01",
  linked: true,
  hints: ["Im IT-Bestand inzwischen vergeben."],
  poe_gives: 1,
  poe_needs: 0,
  stack: null,
};
const devicesData: DevicesData = {
  ...rights,
  found_devices: 0,
  roles: [
    { id: 71, name: "Backup-Server", color: "gruen" },
    { id: 72, name: "Core-Switch", color: "violett" },
  ],
  kinds: [{ key: "server", name: "Server", rule: "aktiv" }],
  devices: [device, { ...device, id: 23, name: "alt-01", place: null, hints: [], can_edit: false }],
};
const detail: DeviceDetail = {
  photos: noPhotos,
  device,
  active: true,
  serial: "",
  hardware: {
    id: 40,
    label: "server-01",
    maker_model: "Hersteller X200",
    serial: "SN-1",
    warranty_until: "2028-01-31",
    os: "",
    link: null,
    inventory_no: "",
    purchased_on: null,
    note: "",
  },
  note: "",
  firmware: "1.2",
  firmware_on: "2026-12-01",
  addresses: [],
  has_addresses: true,
  can_see_addresses: false,
  fields: [{ id: 8, name: "Support-Nummer", type: "text", value: "S-1" }],
  ports: [
    {
      id: 31,
      kind: "kupfer",
      kind_text: "Kupfer",
      prefix: "",
      side: "hinten",
      rows: 2,
      flow: "",
      plug: "",
      ports: [
        {
          id: 51,
          number: 1,
          name: "1",
          label: "Uplink",
          poe: "liefert",
          poe_standard: "at",
          connected: "SW-1, SFP 1",
          run: null,
          access_point: "",
          vlan: null,
          tagged: [],
          vlan_all: false,
        },
        {
          id: 52,
          number: 2,
          name: "2",
          label: "",
          poe: "",
          poe_standard: "",
          connected: "",
          run: null,
          access_point: "",
          vlan: null,
          tagged: [],
          vlan_all: false,
        },
      ],
    },
  ],
  syncs_room: true,
  stack: null,
  stackable: false,
  vlans: [],
  has_vlans: false,
};
const way: Way = {
  port_id: 52,
  port: "2",
  label: "",
  kind: "kupfer",
  kind_text: "Kupfer",
  device_id: 21,
  device: "server-01",
  can_label: true,
  cable: null,
  stops: [
    {
      port_id: 52,
      port: "2",
      label: "",
      device_id: 21,
      device: "server-01",
      kind_text: "Server",
      patch: false,
      poe: "",
      poe_standard: "",
      place: "Rack A1, HE 2",
      room,
      via: null,
      access_point: null,
    },
  ],
  open_ends: [],
  can_connect: true,
  cut: false,
  poe_hint: "",
  supply: null,
};
const catalog: Catalog = {
  models: [
    {
      id: 61,
      name: "Switch 24",
      kind: "switch",
      kind_text: "Switch",
      passive: false,
      units: 1,
      half_depth: false,
      ports: [
        {
          id: null,
          kind: "kupfer",
          prefix: "",
          count: 24,
          side: "vorn",
          rows: 2,
          poe: null,
          flow: null,
          plug: null,
        },
      ],
      ports_text: "24-mal Kupfer",
      inventory_model: null,
      photos: noPhotos,
    },
  ],
  fields: [{ id: 8, name: "Support-Nummer", type: "text", kinds: ["server"], used: 2 }],
  kinds: [
    { key: "server", name: "Server", rule: "aktiv" },
    { key: "switch", name: "Switch", rule: "aktiv" },
  ],
  inventory_models: [],
  roles: [],
  can_create_roles: false,
  role_areas: [],
  can_create: true,
  can_manage: true,
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** Antworten nach „METHODE Pfad“; alles andere liefert eine leere Liste. */
function serve(given: Record<string, unknown>): Call[] {
  const answers: Record<string, unknown> = {
    "GET /api/racks/strecken": { runs: [] },
    "GET /api/racks/kabelnummern": { ranges: [], can_edit: false },
    ...given,
  };
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({
        method,
        path: input,
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
      });
      return Promise.resolve(
        new Response(JSON.stringify(answers[`${method} ${input}`] ?? []), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}
const sent = (calls: Call[], method: string) => calls.find((call) => call.method === method);

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("Plätze im Rack", () => {
  const text = (side: "vorn" | "hinten") =>
    slotsOf(10, [panel, server], side).map(
      (slot) =>
        `${slot.from}-${slot.from + slot.units - 1} ${slot.device?.name ?? slot.behind ?? "frei"}`,
    );

  it("fasst freie Höheneinheiten zusammen und zeigt ganze Tiefe von beiden Seiten", () => {
    expect(text("vorn")).toEqual(["10-10 PF-1", "4-9 frei", "2-3 server-01", "1-1 frei"]);
    expect(text("hinten")).toEqual(["10-10 PF-1", "4-9 frei", "2-3 server-01", "1-1 frei"]);
    expect(slotsOf(10, [panel, server], "vorn")[0]?.device).toBeNull();
    expect(slotsOf(10, [panel, server], "hinten")[0]?.device).toBe(panel);
  });

  it("findet freie Plätze nach Größe, Tiefe und Seite", () => {
    const devices = [panel, server];
    const free = (units: number, half: boolean, side: "vorn" | "hinten", own?: number) =>
      rangesText(suggested(freeUnits(10, devices, { units, half_depth: half }, side, own)));
    expect(free(1, false, "vorn")).toBe("1, 4 bis 9");
    // Halbe Tiefe passt vor das Patchfeld, aber nicht auf seine Seite
    expect(free(1, true, "vorn")).toBe("1, 4 bis 10");
    expect(free(1, true, "hinten")).toBe("1, 4 bis 9");
    expect(free(3, false, "vorn")).toBe("4 bis 7");
    // Beim Umsetzen stört sich das Gerät nicht selbst
    expect(free(3, false, "vorn", 21)).toBe("1 bis 7");
    expect(free(11, false, "vorn")).toBe("");
  });

  it("rechnet mit halben Höheneinheiten", () => {
    const strip: Mounted = { ...server, id: 24, name: "PDU-1", unit: 4.5, units: 1.5 };
    const slots = slotsOf(6, [strip], "vorn");
    expect(slots.map((slot) => unitText(slot.from, slot.units))).toEqual([
      "HE 6",
      "HE 4,5 bis 5 (1,5 HE)",
      "HE 1 bis 4 (3,5 HE)",
    ]);
    const free = freeUnits(6, [strip], { units: 1, half_depth: false }, "vorn");
    expect(free).toEqual([1, 1.5, 2, 2.5, 3, 3.5, 6]);
    // Vorgeschlagen werden ganze; halbe nur, wo sonst nichts passt
    expect(rangesText(suggested(free))).toBe("1 bis 3, 6");
    expect(rangesText(suggested([3.5]))).toBe("3,5");
    expect(unitText(12.5, 0.5)).toBe("HE 12,5 (0,5 HE)");
    expect(startIn({ from: 4.5, units: 6.5 })).toBe(5);
    expect(startIn({ from: 4.5, units: 1 })).toBe(4.5);
    expect(startIn({ from: 4.5, units: 0.5 })).toBe(4.5);
    expect(
      ["12", "12,5", "12.5", "0,5", "12,3", "", "x", "61"].map((text) => heOf(text, 1)),
    ).toEqual([12, 12.5, 12.5, undefined, undefined, undefined, undefined, undefined]);
    expect(heOf("0,5", 0.5)).toBe(0.5);
  });

  it("rechnet Nummern für PoE um und erkennt gemischte Gruppen", () => {
    const port = (number: number, poe: Poe = "", poe_standard: PoeStandard = ""): Port => ({
      id: number,
      number,
      name: String(number),
      label: "",
      poe,
      poe_standard,
      connected: "",
      run: null,
      access_point: "",
      vlan: null,
      tagged: [],
      vlan_all: false,
    });
    expect(numbersText([1, 2, 3, 5, 7, 8])).toBe("1-3, 5, 7-8");
    expect(
      ["", "1-24, 40", "1 bis 3", "0", "49", "5-2", "x", "1,,2"].map((text) =>
        numbersValid(text, 48),
      ),
    ).toEqual([true, true, true, false, false, false, false, false]);
    const some = [port(1, "liefert", "at"), port(2, "liefert", "at"), port(3)];
    expect(groupPoe(some)).toEqual({ role: "liefert", standard: "at", ports: "1-2" });
    expect(poeSummary(some)).toBe("liefert PoE+ (at) an 1-2");
    expect(groupPoe([port(1), port(2)])).toEqual({ role: "", standard: "", ports: "" });
    const mixed = [port(1, "liefert", "at"), port(2, "braucht")];
    expect(groupPoe(mixed).role).toBe("gemischt");
    const group = {
      id: 1,
      kind: "kupfer",
      prefix: "",
      count: 2,
      side: "vorn" as const,
      rows: 1,
      flow: null,
      plug: null,
    };
    const inputOf = (poe: ReturnType<typeof groupPoe>, deviceKind: string, kind = "kupfer") =>
      portInput(portRows([{ ...group, kind, poe }]), deviceKind)[0]?.poe;
    const none = { role: "", standard: "", ports: "" };
    // Gemischt bleibt am Server, wie es ist; ein Patchfeld liefert nichts, LWL hat kein PoE
    expect(inputOf(groupPoe(mixed), "switch")).toBeNull();
    expect(inputOf(groupPoe(some), "switch")).toEqual(groupPoe(some));
    expect(inputOf(groupPoe(some), "patchfeld")).toEqual(none);
    expect(inputOf(groupPoe(some), "switch", "lwl")).toEqual(none);
    const wrong = portRows([{ ...group, poe: { role: "liefert", standard: "", ports: "1-3" } }]);
    expect(portProblems(wrong, "switch")[0]?.text).toContain("Nummern von 1 bis 2");
    expect(portProblems(wrong, "patchfeld")).toEqual([]);
  });

  it("rastet beim Ziehen auf dem nächsten freien Platz ein, aber nicht weit daneben", () => {
    expect(nearest([1, 2, 6], 2.5)).toBe(2);
    expect(nearest([1, 2, 6], 5)).toBe(6);
    expect(nearest([1, 2, 6], 4)).toBeNull();
    expect(nearest([], 4)).toBeNull();
  });

  it("liest Raum und Gerät aus der Adresse der Seite", () => {
    expect(parseRoomPath("/bestand/racks/raum/5")).toBe(5);
    expect(parseRoomPath("/bestand/racks/raum/5/x")).toBeNull();
    expect(parseDevicePath("/bestand/racks/geraete/21")).toBe(21);
    expect(parseDevicePath("/bestand/racks/geraete")).toBeNull();
    expect(roomPath(5, { device: 21 })).toBe("/bestand/racks/raum/5?geraet=21");
  });
});

describe("Anschlüsse in der Maske", () => {
  it("prüft Anzahl, eigene Art und doppelte Bezeichnungen", () => {
    const rows = portRows([
      {
        id: 1,
        kind: "Konsole",
        prefix: "",
        count: 1,
        side: "vorn",
        rows: 1,
        poe: null,
        flow: null,
        plug: null,
      },
      {
        id: 2,
        kind: "kupfer",
        prefix: "",
        count: 4,
        side: "vorn",
        rows: 1,
        poe: null,
        flow: null,
        plug: null,
      },
    ]);
    expect(rows[0]).toMatchObject({ kind: "eigene", custom: "Konsole" });
    expect(portInput(rows, "server")[0]?.kind).toBe("Konsole");
    expect(portProblems(rows, "server").map((problem) => problem.id)).toEqual(["port-name-1"]);
    const wrong = [{ ...rows[0]!, custom: " ", count: "97" }];
    expect(portProblems(wrong, "server")).toHaveLength(2);
  });
});

describe("Racks", () => {
  it("ordnet alle Racks nach Raum und zeigt die Belegung", async () => {
    window.history.replaceState(null, "", "/bestand/racks?liste=racks");
    serve({ "GET /api/racks": racksData });
    render(<RacksPage />);
    expect(await screen.findByRole("link", { name: "A1" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/5?rack=11",
    );
    expect(screen.getAllByText("3 von 10 HE")).toHaveLength(2);
    expect(screen.getByText("Du pflegst: Haustechnik.")).toBeInTheDocument();
    // Wählen lässt sich nur, was ich pflege
    expect(screen.getByLabelText("A1 auswählen")).toBeInTheDocument();
    expect(screen.queryByLabelText("B2 auswählen")).toBeNull();
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "b2" } });
    expect(screen.queryByRole("link", { name: "A1" })).toBeNull();
    expect(screen.getByText("1 von 2 Racks")).toBeInTheDocument();
  });

  it("erklärt, was ohne Technikraum fehlt", async () => {
    serve({ "GET /api/racks": { ...racksData, racks: [], rooms: [] } });
    render(<RacksPage />);
    expect(await screen.findByText(/kein Raum so gekennzeichnet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rack anlegen" })).toBeNull();
  });

  it("legt ein Rack im eigenen Bereich an", async () => {
    window.history.replaceState(null, "", "/bestand/racks?auswahl=neu");
    const calls = serve({ "GET /api/racks": racksData, "POST /api/racks/rack": { id: 13 } });
    render(<RacksPage />);
    const dialog = await screen.findByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "Rack anlegen" });
    fireEvent.click(save);
    expect(within(dialog).getAllByText(/Gib dem Rack einen Namen/)[0]).toBeInTheDocument();
    expect(sent(calls, "POST")).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("radio", { name: /0\.01/ }));
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: " C3 " } });
    fireEvent.click(save);
    await waitFor(() => expect(sent(calls, "POST")).toBeDefined());
    expect(sent(calls, "POST")?.body).toEqual({
      room_id: 5,
      name: "C3",
      units: 42,
      note: "",
      area_id: 1,
      department_id: null,
    });
  });

  it("schlägt den nächsten Namen je Raum vor, überschreibt aber keine Eingabe", async () => {
    window.history.replaceState(null, "", "/bestand/racks?auswahl=neu");
    const calls = serve({
      "GET /api/racks": racksData,
      "GET /api/racks/raum/5/rackname": { name: "rack-007" },
      "GET /api/racks/raum/6/rackname": { name: "rv-002" },
      "POST /api/racks/rack": { id: 13 },
    });
    render(<RacksPage />);
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText(/^Name/);
    fireEvent.click(within(dialog).getByRole("radio", { name: /0\.01/ }));
    await waitFor(() => expect(name).toHaveValue("rack-007"));
    fireEvent.click(within(dialog).getByRole("radio", { name: /1\.02/ }));
    await waitFor(() => expect(name).toHaveValue("rv-002"));
    fireEvent.change(name, { target: { value: "Eigener" } });
    fireEvent.click(within(dialog).getByRole("radio", { name: /0\.01/ }));
    await waitFor(() => expect(calls.filter((call) => /rackname/.test(call.path))).toHaveLength(3));
    expect(name).toHaveValue("Eigener");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Abteilung B" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Rack anlegen" }));
    await waitFor(() => expect(sent(calls, "POST")).toBeDefined());
    expect(sent(calls, "POST")?.body).toMatchObject({ name: "Eigener", department_id: 4 });
  });

  it("zeigt ältere Einträge mit ihrer Stelle, bis eine Abteilung gewählt ist", async () => {
    window.history.replaceState(null, "", "/bestand/racks?liste=racks");
    const old = {
      department: null,
      position: "4711 Technik",
      name: "Tom Muster",
      oid: "test:tom",
      link: null,
    };
    serve({
      "GET /api/racks": { ...racksData, racks: [{ ...rack, responsible: old }] },
      "GET /api/racks/raum/5": {
        ...roomData,
        racks: [{ rack: { ...rack, responsible: old }, devices: [], upright: [] }],
      },
    });
    const { unmount } = render(<RacksPage />);
    expect(await screen.findByText("Tom Muster")).toBeInTheDocument();
    expect(screen.getByText(/Stelle 4711 Technik/)).toBeInTheDocument();
    unmount();
    render(
      <DepartmentField
        value=""
        departments={rights.departments}
        former={old}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByText(/Eine Abteilung löst sie ab/)).toBeInTheDocument();
  });
});

describe("Raum mit Racks", () => {
  it("zeigt Vorder- und Rückseite", async () => {
    serve({ "GET /api/racks/raum/5": roomData });
    render(<RoomPage id={5} />);
    expect(await screen.findByRole("link", { name: /server-01/ })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/21",
    );
    expect(screen.queryByRole("link", { name: /PF-1/ })).toBeNull();
    expect(screen.getByRole("button", { name: /HE 10 frei, hinten PF-1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hinten" }));
    expect(screen.getByRole("link", { name: /PF-1/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /server-01/ })).toHaveTextContent("Rückseite");
  });

  it("merkt sich die Größe der Racks im Browser", async () => {
    serve({ "GET /api/racks/raum/5": roomData });
    const view = render(<RoomPage id={5} />);
    const choice = await screen.findByRole("combobox", { name: "Größe der Racks" });
    expect(choice).toHaveValue("auto");
    expect(screen.getByRole("region", { name: "Racks nebeneinander" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    fireEvent.change(choice, { target: { value: "kompakt" } });
    expect(screen.queryByRole("region", { name: "Racks nebeneinander" })).toBeNull();
    view.unmount();
    render(<RoomPage id={5} />);
    expect(await screen.findByRole("combobox", { name: "Größe der Racks" })).toHaveValue("kompakt");
    window.localStorage.clear();
  });

  it("zeigt die Racks im Vollbild; Esc und der Wechsel zu den Kabeln beenden es", async () => {
    serve({ "GET /api/racks/raum/5": roomData });
    render(<RoomPage id={5} />);
    const button = await screen.findByRole("button", { name: "Vollbild" });
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Racks in Serverraum 0.01" })).toContainElement(
      screen.getByRole("link", { name: /server-01/ }),
    );
    expect(button).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Kabel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("hebt das Gerät hervor und wählt die Seite, auf der es sitzt", async () => {
    window.history.replaceState(null, "", "/bestand/racks/raum/5?geraet=22");
    serve({ "GET /api/racks/raum/5": roomData });
    render(<RoomPage id={5} />);
    const link = await screen.findByRole("link", { name: /PF-1/ });
    expect(link).toHaveAttribute("aria-current", "true");
    await waitFor(() => expect(link).toHaveFocus());
  });

  it("bietet ohne Rechte keine freien Plätze zum Anklicken an", async () => {
    serve({
      "GET /api/racks/raum/5": {
        ...roomData,
        can_create: false,
        racks: [{ rack: { ...rack, can_edit: false }, devices: [server], upright: [] }],
      },
    });
    render(<RoomPage id={5} />);
    await screen.findByRole("link", { name: /server-01/ });
    expect(screen.queryByRole("button", { name: /frei/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /bearbeiten|anlegen/i })).toBeNull();
  });

  it("bietet „Racks ordnen“ nur, wenn der Server es erlaubt", async () => {
    serve({ "GET /api/racks/raum/5": roomData });
    render(<RoomPage id={5} />);
    await screen.findByRole("link", { name: /server-01/ });
    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    expect(screen.getByRole("menuitem", { name: "Rack anlegen" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Racks ordnen" })).toBeNull();
    cleanup();

    const second = { rack: { ...rack, id: 12, name: "B2" }, devices: [], upright: [] };
    serve({
      "GET /api/racks/raum/5": {
        ...roomData,
        can_order: true,
        racks: [...roomData.racks, second],
      },
      "PUT /api/racks/raum/5/reihenfolge": { id: 5 },
    });
    render(<RoomPage id={5} />);
    fireEvent.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Racks ordnen" }));
    fireEvent.click(screen.getByRole("button", { name: "Rack B2 nach links" }));
    fireEvent.click(screen.getByRole("button", { name: "Reihenfolge speichern" }));
    expect(
      await screen.findByText("Die Reihenfolge der Racks ist gespeichert."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  describe("Ziehen", () => {
    const other: Rack = { ...rack, id: 12, name: "B2", used: 0, devices: 0 };
    const both: RoomData = {
      ...roomData,
      racks: [...roomData.racks, { rack: other, devices: [], upright: [] }],
    };
    const line = 24;
    /** A1 steht links (0 bis 100), B2 rechts (200 bis 300); HE 10 beginnt oben bei 0 */
    const layOut = () => {
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element,
      ) {
        const left = this.closest('[data-rack-rahmen="12"]') ? 200 : 0;
        const he = Number((this as HTMLElement).dataset.he ?? 0);
        const own = this.closest<HTMLElement>("[data-geraet]") ? 9 : he;
        return own
          ? new DOMRect(left, (10 - (he || 3)) * line, 100, he ? line : 2 * line)
          : new DOMRect(left, 0, 100, 10 * line);
      });
    };
    const point = (type: string, x: number, y: number, target: Element | Window = window) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
      });
      Object.assign(event, { pointerId: 1, isPrimary: true, pointerType: "mouse" });
      fireEvent(target, event);
    };
    afterEach(() => vi.restoreAllMocks());

    it("setzt in ein anderes Rack um und macht es rückgängig", async () => {
      layOut();
      const calls = serve({
        "GET /api/racks/raum/5": both,
        "PUT /api/racks/geraete/21/platz": { id: 21 },
      });
      render(<RoomPage id={5} />);
      const link = await screen.findByRole("link", { name: /server-01/ });
      point("pointerdown", 50, 7 * line + 5, link);
      point("pointermove", 52, 7 * line + 6);
      expect(document.querySelector(".rack-ghost")).toBeNull();
      // Oberkante auf HE 6: das Gerät mit 2 HE sitzt dann ab HE 5
      point("pointermove", 250, 4 * line + 5);
      expect(document.querySelector(".rack-ghost")).toHaveTextContent("Rack B2, HE 5 bis 6");
      expect(document.querySelectorAll(".rack-fit")).toHaveLength(2);
      point("pointerup", 250, 4 * line + 5);
      const button = await screen.findByRole("button", { name: "Rückgängig" });
      const puts = () => calls.filter((call) => call.method === "PUT").map((call) => call.body);
      const here = { rack_id: 11, unit: 2, side: "vorn" };
      const there = { rack_id: 12, unit: 5, side: "vorn" };
      expect(puts()).toEqual([{ place: there, before: here }]);
      expect(screen.getByText("server-01 sitzt jetzt in Rack B2, HE 5 bis 6.")).toBeVisible();
      fireEvent.click(button);
      await screen.findByText("server-01 sitzt wieder in Rack A1, HE 2 bis 3.");
      expect(puts()[1]).toEqual({ place: here, before: there });
      expect(screen.queryByRole("button", { name: "Rückgängig" })).toBeNull();
      await waitFor(() => expect(screen.getByRole("link", { name: /server-01/ })).toHaveFocus());
    });

    it("rollt am Rand der Fläche zur Seite mit", async () => {
      layOut();
      serve({ "GET /api/racks/raum/5": both });
      render(<RoomPage id={5} />);
      const link = await screen.findByRole("link", { name: /server-01/ });
      const row = screen.getByRole("region", { name: "Racks nebeneinander" });
      row.scrollBy = vi.fn(() => {
        row.scrollLeft += 10;
      });
      point("pointerdown", 50, 100, link);
      point("pointermove", 98, 100);
      await waitFor(() => expect(row.scrollLeft).toBeGreaterThan(10));
      fireEvent.keyDown(window, { key: "Escape" });
    });

    it("bricht mit Esc ab, speichert nichts am alten Platz und neben den Racks", async () => {
      layOut();
      const calls = serve({ "GET /api/racks/raum/5": both });
      render(<RoomPage id={5} />);
      const link = await screen.findByRole("link", { name: /server-01/ });
      const from = 7 * line + 5;
      point("pointerdown", 50, from, link);
      point("pointermove", 250, 4 * line);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(document.querySelector(".rack-ghost")).toBeNull();
      point("pointerup", 250, 4 * line);
      point("pointerdown", 50, from, link);
      point("pointermove", 60, from);
      point("pointerup", 60, from);
      point("pointerdown", 50, from, link);
      point("pointermove", 150, from);
      expect(document.querySelector(".rack-ghost")).toHaveTextContent("Hier ist kein Platz");
      point("pointerup", 150, from);
      expect(sent(calls, "PUT")).toBeUndefined();
    });

    it("lässt fremde Geräte, wo sie sind", async () => {
      serve({
        "GET /api/racks/raum/5": {
          ...both,
          racks: [{ rack, devices: [{ ...server, can_edit: false }], upright: [] }],
        },
      });
      render(<RoomPage id={5} />);
      const link = await screen.findByRole("link", { name: /server-01/ });
      expect(document.querySelector(".rack-grip")).toBeNull();
      point("pointerdown", 50, 50, link);
      point("pointermove", 50, 150);
      expect(document.querySelector(".rack-ghost")).toBeNull();
    });
  });

  it("legt auf einem freien Platz gleich ein Gerät an, wenn keins ohne Rack da ist", async () => {
    const calls = serve({
      "GET /api/racks/raum/5": roomData,
      "GET /api/racks": racksData,
      "GET /api/racks/geraete": devicesData,
      "GET /api/racks/modelle": catalog,
      "POST /api/racks/geraete": { id: 24 },
    });
    render(<RoomPage id={5} />);
    fireEvent.click(await screen.findByRole("button", { name: /HE 4 bis 9 frei/ }));
    fireEvent.click(await screen.findByRole("radio", { name: /Switch 24/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText("Was baust du ein?")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "switch-01" } });
    expect(await within(dialog).findByText("Frei für diese Größe: 1, 4 bis 9.")).toBeVisible();
    expect(within(dialog).getByLabelText(/Unterste Höheneinheit/)).toHaveValue("4");
    fireEvent.click(within(dialog).getByRole("button", { name: "Gerät anlegen" }));
    await waitFor(() => expect(sent(calls, "POST")).toBeDefined());
    expect(sent(calls, "POST")?.body).toMatchObject({
      name: "switch-01",
      model_id: 61,
      new_model: null,
      hardware_id: null,
      inventory: null,
      place: { rack_id: 11, unit: 4, side: "vorn" },
      area_id: 1,
    });
  });

  describe("freier Platz mit Geräten ohne Rack", () => {
    const loose: Device = {
      ...device,
      id: 30,
      name: "switch-05",
      units: 1,
      place: null,
      hints: [],
    };
    const start = async (devices: Device[], unit = /HE 4 bis 9 frei/) => {
      const calls = serve({
        "GET /api/racks/raum/5": roomData,
        "GET /api/racks": racksData,
        "GET /api/racks/geraete": { ...devicesData, devices },
        "GET /api/racks/modelle": catalog,
        "PUT /api/racks/geraete/30/platz": { id: 30 },
        "POST /api/racks/geraete": { id: 24 },
      });
      render(<RoomPage id={5} />);
      fireEvent.click(await screen.findByRole("button", { name: unit }));
      await screen.findByText("Was baust du ein?");
      const dialog = screen.getByRole("dialog", { name: "Gerät einbauen" });
      return { calls, dialog };
    };

    it("baut ein vorhandenes ein und bietet nur eigene ohne Rack an", async () => {
      const { calls, dialog } = await start([
        device,
        { ...loose, id: 31, name: "fremd-01", can_edit: false },
        loose,
      ]);
      expect(within(dialog).queryByRole("radio", { name: /server-01|fremd-01/ })).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "Einbauen" }));
      expect((await within(dialog).findAllByText("Wähl ein Gerät.")).length).toBeGreaterThan(0);
      expect(sent(calls, "PUT")).toBeUndefined();
      fireEvent.click(within(dialog).getByRole("radio", { name: /switch-05/ }));
      await waitFor(() =>
        expect(within(dialog).getByLabelText(/Unterste Höheneinheit/)).toHaveValue("4"),
      );
      fireEvent.click(within(dialog).getByRole("button", { name: "Einbauen" }));
      expect(await screen.findByText("switch-05 ist in Rack A1 eingebaut.")).toBeVisible();
      expect(sent(calls, "PUT")?.path).toBe("/api/racks/geraete/30/platz");
      expect(sent(calls, "PUT")?.body).toMatchObject({
        place: { rack_id: 11, unit: 4, side: "vorn", edge: "" },
        // Hat es inzwischen jemand eingebaut, lehnt der Server ab
        before: null,
      });
    });

    it("schlägt nach dem Wechsel der Seite neu vor und fragt nicht grundlos nach", async () => {
      const { dialog } = await start([{ ...loose, half_depth: true }], /HE 10 frei, hinten PF-1/);
      const unit = () => within(dialog).getByLabelText(/Unterste Höheneinheit/);
      fireEvent.click(within(dialog).getByRole("radio", { name: /switch-05/ }));
      await waitFor(() => expect(unit()).toHaveValue("10"));
      fireEvent.click(within(dialog).getByRole("button", { name: "vorhandenes Gerät" }));
      expect(screen.queryByRole("button", { name: "Verlassen" })).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "hinten" }));
      await waitFor(() => expect(unit()).toHaveValue("9"));
    });

    it("nimmt den nächsten Platz, wenn es am angetippten zu eng ist", async () => {
      const { dialog } = await start([{ ...loose, units: 3 }], /HE 1 frei/);
      fireEvent.click(within(dialog).getByRole("radio", { name: /switch-05/ }));
      await waitFor(() =>
        expect(within(dialog).getByLabelText(/Unterste Höheneinheit/)).toHaveValue("4"),
      );
    });

    it("zeigt das Rack daneben und nimmt den angeklickten Platz", async () => {
      const { calls, dialog } = await start([{ ...loose, units: 2 }]);
      const pick = await within(dialog).findByRole("region", { name: "Rack A1" });
      expect(within(pick).getByRole("list")).toHaveTextContent("server-01");
      expect(pick.querySelector("[data-platz]")).toBeNull();
      fireEvent.click(within(dialog).getByRole("radio", { name: /switch-05/ }));
      // HE 2 und 3 sind belegt, HE 1 allein ist zu niedrig
      await waitFor(() => expect(pick.querySelectorAll("[data-platz]")).toHaveLength(6));
      expect(pick.querySelector('[data-platz="1"]')).toBeNull();
      const top = pick.querySelector('[data-platz="9"]')!;
      fireEvent.mouseEnter(top);
      expect(pick.querySelector(".rack-pick-hover")).toHaveTextContent("HE 8 bis 9");
      fireEvent.click(top);
      expect(within(dialog).getByLabelText(/Unterste Höheneinheit/)).toHaveValue("8");
      expect(pick.querySelector(".rack-target")).toHaveTextContent("switch-05HE 8 bis 9");
      fireEvent.click(within(dialog).getByRole("button", { name: "Einbauen" }));
      await waitFor(() =>
        expect(sent(calls, "PUT")?.body).toMatchObject({ place: { rack_id: 11, unit: 8 } }),
      );
    });

    it("behält den Platz, der vor der Wahl des Geräts eingetragen ist", async () => {
      const { dialog } = await start([loose]);
      const unit = within(dialog).getByLabelText(/Unterste Höheneinheit/);
      expect(unit).toHaveValue("4");
      fireEvent.change(unit, { target: { value: "7" } });
      fireEvent.click(within(dialog).getByRole("radio", { name: /switch-05/ }));
      expect(within(dialog).getByLabelText(/Unterste Höheneinheit/)).toHaveValue("7");
    });

    it("macht Platz für halbe Höheneinheiten", async () => {
      const { dialog } = await start([{ ...loose, units: 0.5 }]);
      fireEvent.click(within(dialog).getByRole("radio", { name: /switch-05/ }));
      const pick = await within(dialog).findByRole("region", { name: "Rack A1" });
      await waitFor(() => expect(pick.querySelector(".rack-target")).not.toBeNull());
      const rows = [...pick.querySelectorAll<HTMLElement>(".rack-units, .rack-slots")].map(
        (part) => part.style.gridTemplateRows,
      );
      expect(rows).toHaveLength(3);
      expect(new Set(rows).size).toBe(1);
      expect(rows[0]).toContain("repeat(2, var(--rack-zeile))");
    });

    it("sagt, wenn sich das Rack nicht laden lässt", async () => {
      serve({
        "GET /api/racks": racksData,
        "GET /api/racks/geraete/21": { ...detail, device: { ...loose, id: 21 } },
        "GET /api/racks/modelle": catalog,
        "GET /api/racks/raum/5": { ...roomData, racks: [] },
      });
      render(<DevicePage id={21} />);
      fireEvent.click(await screen.findByRole("button", { name: "Einbauen" }));
      fireEvent.click(await screen.findByRole("radio", { name: /Rack A1/ }));
      expect(await screen.findByText(/Das Rack konnte nicht geladen werden/)).toBeVisible();
      expect(screen.getByLabelText(/Unterste Höheneinheit/)).toBeVisible();
    });

    it("kennzeichnet, was nicht mehr ins Rack passt", async () => {
      const { dialog } = await start([loose, { ...loose, id: 32, name: "gross-01", units: 8 }]);
      const fits = within(dialog).getByRole("radio", { name: /switch-05/ });
      const big = within(dialog).getByRole("radio", { name: /gross-01/ });
      expect(big.closest("label")).toHaveTextContent("passt nicht in Rack A1");
      expect(fits.closest("label")).not.toHaveTextContent("passt nicht");
    });

    it("wechselt zum Anlegen und zurück", async () => {
      const { dialog } = await start([loose]);
      fireEvent.click(within(dialog).getByRole("button", { name: "neues Gerät" }));
      const back = await screen.findByRole("button", { name: "vorhandenes Gerät" });
      expect(screen.getByRole("dialog", { name: "Gerät anlegen" })).toBeInTheDocument();
      // Eingetragenes geht nicht ohne Nachfrage verloren
      fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "switch-09" } });
      fireEvent.click(back);
      fireEvent.click(await screen.findByRole("button", { name: "Verlassen" }));
      expect(await screen.findByRole("dialog", { name: "Gerät einbauen" })).toBeInTheDocument();
    });
  });
});

describe("startAt", () => {
  it("setzt ein Gerät so, dass es die angeklickte Höheneinheit belegt", () => {
    expect(startAt([4, 5, 6, 7, 8], 5, 2)).toBe(5);
    expect(startAt([4, 5, 6, 7, 8], 9, 2)).toBe(8);
    expect(startAt([4, 5], 9, 2)).toBeNull();
    // Nur halbe Plätze frei
    expect(startAt([12.5], 12, 0.5)).toBe(12.5);
    expect(startAt([12.5], 13, 1)).toBe(12.5);
  });
});

describe("closest", () => {
  it("nimmt den nächsten freien Platz, ganze Höheneinheiten zuerst", () => {
    expect(closest([1, 4, 4.5, 5, 9], 7)).toBe(5);
    expect(closest([2.5, 6.5], 6)).toBe(6.5);
    expect(closest([12.5, 14], 12.5)).toBe(12.5);
    expect(closest([], 3)).toBeNull();
  });
});

describe("Pflicht zum Bereich", () => {
  const other = { id: 2, name: "IT" };
  const more: RacksData = {
    ...racksData,
    own_areas: [
      { ...area, member: true, department_id: 3 },
      { ...other, member: true, department_id: 4 },
    ],
    racks: [rack, { ...rack, id: 12, name: "B2", area: other }],
  };

  it("schlägt für ein neues Gerät den Bereich seines Racks vor, bis man selbst wählt", async () => {
    window.history.replaceState(null, "", "/?auswahl=neu");
    serve({
      "GET /api/racks/geraete": { ...devicesData, own_areas: more.own_areas },
      "GET /api/racks": more,
      "GET /api/racks/modelle": catalog,
      "GET /api/racks/raum/5": roomData,
    });
    render(<DevicesPage />);
    const pick = (name: RegExp | string) => screen.getByRole<HTMLInputElement>("radio", { name });
    await screen.findByRole("radio", { name: /Rack A1/ });
    expect(pick("Haustechnik").checked || pick("IT").checked).toBe(false);
    // Die Abteilung geht mit, solange sie niemand selbst wählt
    const [first, second] = racksData.departments.map((entry) => entry.name) as [string, string];
    fireEvent.click(pick(/Rack B2/));
    expect(pick("IT").checked && pick(second).checked).toBe(true);
    fireEvent.click(pick(/Rack A1/));
    expect(pick("Haustechnik").checked && pick(first).checked).toBe(true);
    fireEvent.click(pick(second));
    fireEvent.click(pick("IT"));
    fireEvent.click(pick(/noch nicht einbauen/));
    fireEvent.click(pick(/Rack A1/));
    expect(pick("IT").checked && pick(second).checked).toBe(true);
  });

  it("öffnet die Liste mit dem Filter „Ohne Bereich“ aus der Adresse", async () => {
    window.history.replaceState(null, "", "/?ansicht=ohne-bereich");
    serve({ "GET /api/racks": racksData });
    render(<RacksPage />);
    expect(await screen.findByText("1 von 2 Racks")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "B2" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "A1" })).toBeNull();
  });
});

describe("Rack-Geräte", () => {
  it("öffnet das Gerät selbst und bietet „Im Rack zeigen“ daneben an", async () => {
    serve({ "GET /api/racks/geraete": devicesData });
    render(<DevicesPage />);
    expect(await screen.findByRole("link", { name: "server-01" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/21",
    );
    expect(screen.getByRole("link", { name: "Im Rack zeigen" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/5?geraet=21",
    );
    expect(screen.getByText("Im IT-Bestand inzwischen vergeben.")).toBeInTheDocument();
    expect(screen.getByText("nicht eingebaut")).toBeInTheDocument();
    expect(screen.getAllByText("liefert PoE an 1 Anschluss").length).toBeGreaterThan(0);
  });

  it("zeigt Anschlüsse und Infos und beschriftet einen Anschluss", async () => {
    const calls = serve({
      "GET /api/racks/geraete/21": detail,
      "GET /api/racks/anschluesse/52": way,
      "PUT /api/racks/anschluesse/52": { id: 52 },
    });
    render(<DevicePage id={21} />);
    expect(await screen.findByRole("heading", { name: "Rückseite" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Geräteinfos" }));
    expect(window.location.search).toBe("?reiter=infos");
    expect(screen.getByText("SN-1")).toBeInTheDocument();
    expect(screen.getByText("31.01.2028")).toBeInTheDocument();
    expect(screen.queryByText("Verwaltungsadresse")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Anschlüsse" }));
    fireEvent.click(screen.getByRole("button", { name: "Kupfer 2, frei, Weg zeigen" }));
    const bubble = await screen.findByRole("dialog", { name: "server-01, Anschluss 2" });
    expect(within(bubble).getByText("Frei, hier steckt kein Kabel.")).toBeInTheDocument();
    fireEvent.click(await within(bubble).findByRole("button", { name: "Beschriften" }));
    const dialog = await screen.findByRole("dialog", { name: "Kupfer 2" });
    fireEvent.change(within(dialog).getByLabelText(/Beschriftung/), { target: { value: "NAS" } });
    expect(within(dialog).queryByLabelText(/Standard/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("PoE"), { target: { value: "liefert" } });
    fireEvent.change(within(dialog).getByLabelText(/Standard/), { target: { value: "bt" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(sent(calls, "PUT")?.body).toEqual({
        label: "NAS",
        poe: "liefert",
        poe_standard: "bt",
      }),
    );
    expect(await screen.findByText("Der Anschluss ist gespeichert.")).toBeInTheDocument();
  });

  const mgmt: DeviceAddress = {
    kind: "intern",
    id: 5,
    address: "10.0.0.5",
    name: "server-01-mgmt",
    net_id: 11,
    purpose: "Verwaltung",
    port_id: 51,
    port: "1",
    names: ["server-01.example.com"],
    reverse: ["alt.example.com"],
    management: true,
    linked: true,
  };
  const withAddresses: DeviceDetail = { ...detail, can_see_addresses: true, addresses: [mgmt] };

  it("zeigt die IP-Adressen mit Zweck, Anschluss und Namen und löst eine", async () => {
    const calls = serve({
      "GET /api/racks/geraete/21": withAddresses,
      "DELETE /api/racks/geraete/21/adressen/intern/5": null,
    });
    render(<DevicePage id={21} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Geräteinfos" }));
    const table = await screen.findByRole("table", { name: "IP-Adressen von server-01" });
    const row = within(table).getAllByRole("row")[1]!;
    for (const text of ["Verwaltungsadresse", "Verwaltung", "server-01.example.com"]) {
      expect(within(row).getByText(text)).toBeInTheDocument();
    }
    expect(within(row).getByText("alt.example.com (Reverse)")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "10.0.0.5 lösen" }));
    const dialog = await screen.findByRole("alertdialog", { name: "10.0.0.5 lösen?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lösen" }));
    expect(await screen.findByText("10.0.0.5 ist gelöst.")).toBeInTheDocument();
    expect(sent(calls, "DELETE")).toBeDefined();
  });

  it("ordnet eine Adresse zu, aber keine, die einem anderen Gerät gehört", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/21?auswahl=adresse-neu");
    const choice = { kind: "intern", detail: "Server", purpose: "Backup" };
    const calls = serve({
      "GET /api/racks/geraete/21": withAddresses,
      "GET /api/racks/auswahl/adressen?q=10.0": [
        { ...choice, id: 6, label: "10.0.0.6", taken: "nas-01" },
        { ...choice, id: 7, label: "10.0.0.7", taken: "" },
      ],
      "PUT /api/racks/geraete/21/adressen/intern/7": { id: 21 },
    });
    render(<DevicePage id={21} />);
    const dialog = await screen.findByRole("dialog", { name: "Adresse zu server-01" });
    const pick = async (address: RegExp) => {
      const field = within(dialog).getByRole("combobox", { name: /^Adresse/ });
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: "10.0" } });
      fireEvent.click(await within(dialog).findByRole("option", { name: address }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Zuordnen" }));
    };
    await pick(/10\.0\.0\.6/);
    expect((await within(dialog).findAllByText(/gehört schon zu nas-01/)).length).toBeGreaterThan(
      0,
    );
    expect(sent(calls, "PUT")).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Adresse ändern: 10.0.0.6" }));
    await pick(/10\.0\.0\.7/);
    expect(await screen.findByText("10.0.0.7 ist zugeordnet.")).toBeInTheDocument();
    expect(sent(calls, "PUT")?.body).toEqual({
      port_id: null,
      purpose: "Backup",
      management: false,
    });
  });

  it("ändert Anschluss und Verwaltungsadresse, zeigt Lesenden aber keine Knöpfe", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/21?auswahl=adresse-intern-5");
    const calls = serve({
      "GET /api/racks/geraete/21": withAddresses,
      "PUT /api/racks/geraete/21/adressen/intern/5": { id: 21 },
    });
    const view = render(<DevicePage id={21} />);
    const dialog = await screen.findByRole("dialog", { name: "Adresse 10.0.0.5" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: /^Anschluss/ }), {
      target: { value: "52" },
    });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Verwaltungsadresse/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("10.0.0.5 ist gespeichert.")).toBeInTheDocument();
    expect(sent(calls, "PUT")?.body).toEqual({
      port_id: 52,
      purpose: "Verwaltung",
      management: false,
    });
    view.unmount();
    serve({
      "GET /api/racks/geraete/21": { ...withAddresses, device: { ...device, can_edit: false } },
    });
    render(<DevicePage id={21} />);
    await screen.findByRole("table", { name: "IP-Adressen von server-01" });
    expect(screen.queryByRole("button", { name: /Adresse zuordnen|10\.0\.0\.5/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("warnt, wenn beschriftete Anschlüsse wegfallen", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/21?auswahl=anschluesse");
    serve({ "GET /api/racks/geraete/21": detail });
    render(<DevicePage id={21} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/fällt damit weg/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Anschlüsse 1 entfernen" }));
    expect(within(dialog).getByText(/Ein beschrifteter Anschluss fällt/)).toBeInTheDocument();
    expect(within(dialog).getByText("1 Kabel wird damit getrennt.")).toBeInTheDocument();
  });

  it("teilt die Seite in Reiter und nennt oben das Wichtigste", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/21?auswahl=infos");
    serve({ "GET /api/racks/geraete/21": withAddresses });
    render(<DevicePage id={21} />);
    // Der Link führte in ein Fenster der Geräteinfos; dort bleibt man auch danach
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.search).toBe("?reiter=infos");
    expect(screen.getByRole("tab", { name: "Geräteinfos" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Verlauf" }));
    expect(await screen.findByText("Noch kein Eintrag.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Anschlüsse" }));
    expect(window.location.search).toBe("");
    // Der Streifen steht auf jedem Reiter
    expect(screen.getByText("10.0.0.5")).toBeInTheDocument();
    expect(screen.getByText("1 belegt, 1 frei")).toBeInTheDocument();
  });

  it("lässt den Fokus beim Wechsel der Reiter dort, auch mit offener Blase", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/21?anschluss=52");
    serve({ "GET /api/racks/geraete/21": detail, "GET /api/racks/anschluesse/52": way });
    render(<DevicePage id={21} />);
    await screen.findByText("Frei, hier steckt kein Kabel.");
    fireEvent.click(screen.getByRole("tab", { name: "Verlauf" }));
    expect(window.location.search).toBe("?reiter=verlauf");
    const back = screen.getByRole("tab", { name: "Verlauf" });
    back.focus();
    fireEvent.keyDown(back, { key: "Home" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("tab", { name: "Anschlüsse" })).toHaveFocus());
  });

  it("lässt ohne Rechte nur lesen", async () => {
    serve({
      "GET /api/racks/geraete/21": { ...detail, device: { ...device, can_edit: false } },
    });
    render(<DevicePage id={21} />);
    await screen.findByRole("heading", { name: "server-01" });
    for (const name of [/bearbeiten/i, /umsetzen/i, /ändern/i, /beschriften/i]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.getByRole("link", { name: "Im Rack zeigen" })).toBeInTheDocument();
  });
});

describe("Rolle der Rack-Geräte", () => {
  const role = (id: number, name: string, more: Partial<RackRole> = {}): RackRole => ({
    id,
    name,
    color: "blau",
    used: 0,
    area: null,
    can_rename: false,
    can_edit: false,
    ...more,
  });
  const withRoles: Catalog = {
    ...catalog,
    roles: devicesData.roles.map((entry) => role(entry.id, entry.name)),
    can_create_roles: true,
    role_areas: [{ id: 5, name: "Bereich A" }],
  };

  it("ändert die Rolle am Gerät und lässt sie sonst, wie sie ist", async () => {
    const calls = serve({
      "GET /api/racks/geraete/21": detail,
      "GET /api/racks": racksData,
      "GET /api/racks/modelle": withRoles,
      "PUT /api/racks/geraete/21": detail,
    });
    render(<DevicePage id={21} />);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("radio", { name: "Backup-Server" })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Core-Switch" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() =>
      expect(sent(calls, "PUT")?.body).toMatchObject({ role_id: 72, new_role: null }),
    );
  });

  it("legt am Gerät eine neue Rolle an und weist auf ähnliche hin", async () => {
    const calls = serve({
      "GET /api/racks/geraete/21": detail,
      "GET /api/racks": racksData,
      "GET /api/racks/modelle": withRoles,
      "PUT /api/racks/geraete/21": detail,
    });
    render(<DevicePage id={21} />);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "neue Rolle" }));
    const save = () =>
      fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    save();
    expect(
      within(dialog).getAllByText(/Gib der Rolle einen Namen oder wähl/).length,
    ).toBeGreaterThan(0);
    const name = within(dialog).getByLabelText(/^Neue Rolle/);
    fireEvent.change(name, { target: { value: "core-switch" } });
    save();
    expect(within(dialog).getAllByText(/Diese Rolle gibt es schon/).length).toBeGreaterThan(0);
    fireEvent.change(name, { target: { value: "Core Switch" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "„Core-Switch“ nehmen" }));
    expect(within(dialog).getByRole("radio", { name: "Core-Switch" })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "neue Rolle" }));
    fireEvent.change(within(dialog).getByLabelText(/^Neue Rolle/), {
      target: { value: " Firewall " },
    });
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    save();
    await waitFor(() =>
      expect(sent(calls, "PUT")?.body).toMatchObject({ role_id: null, new_role: "Firewall" }),
    );
  });

  it("legt für den eigenen Bereich an und löscht nur eigene, unbenutzte", async () => {
    const own = { area: { id: 5, name: "Bereich A" }, can_edit: true };
    const calls = serve({
      "GET /api/racks/modelle": {
        ...withRoles,
        can_manage: false,
        roles: [
          role(71, "Backup-Server"),
          role(72, "Core-Switch", { ...own, used: 2 }),
          role(73, "Firewall", own),
        ],
      },
      "POST /api/racks/rollen": { id: 74 },
      "DELETE /api/racks/rollen/73": { deleted: true },
    });
    render(<ModelsPage />);
    expect(await screen.findByText(/bei 2 Geräten · angelegt von Bereich A/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /umbenennen/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rolle Backup-Server löschen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rolle Core-Switch löschen" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Rolle anlegen" }));
    const dialog = await screen.findByRole("dialog");
    // Nur ein Bereich: keine Auswahl
    expect(within(dialog).queryByText(/^Bereich$/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Router" } });
    // Vorgeschlagen ist die am wenigsten genutzte Farbe
    expect(within(dialog).getByRole("radio", { name: "Petrol" })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Rot" }));
    expect(within(dialog).getByText("Router")).toHaveClass("bereich-rot");
    fireEvent.click(within(dialog).getByRole("button", { name: "Rolle anlegen" }));
    await waitFor(() =>
      expect(sent(calls, "POST")?.body).toEqual({
        name: "Router",
        color: "rot",
        area_id: 5,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Rolle Firewall löschen" }));
    const ask = await screen.findByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: /öschen/ }));
    await waitFor(() => expect(sent(calls, "DELETE")?.path).toBe("/api/racks/rollen/73"));
  });

  it("verlangt bei mehreren Bereichen einen", async () => {
    const calls = serve({
      "GET /api/racks/modelle": {
        ...withRoles,
        role_areas: [
          { id: 5, name: "Bereich A" },
          { id: 6, name: "Bereich B" },
        ],
      },
      "POST /api/racks/rollen": { id: 74 },
    });
    render(<ModelsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Rolle anlegen" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Router" } });
    const save = within(dialog).getByRole("button", { name: "Rolle anlegen" });
    fireEvent.click(save);
    expect(within(dialog).getAllByText("Wähl einen Bereich.").length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole("radio", { name: "Bereich B" }));
    fireEvent.click(save);
    await waitFor(() =>
      expect(sent(calls, "POST")?.body).toEqual({
        name: "Router",
        color: "petrol",
        area_id: 6,
      }),
    );
  });

  it("nennt beim Umbenennen die Folgen", async () => {
    const calls = serve({
      "GET /api/racks/modelle": {
        ...withRoles,
        roles: [role(72, "Core-Switch", { used: 3, can_rename: true, can_edit: true })],
      },
      "PUT /api/racks/rollen/72": { id: 72 },
    });
    render(<ModelsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Rolle Core-Switch bearbeiten" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/NetBox kennt nur/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), {
      target: { value: "core-switch" },
    });
    expect(within(dialog).getByText(/die 3 Geräte .* NetBox kennt nur/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() =>
      expect(sent(calls, "PUT")?.body).toEqual({ name: "core-switch", color: "blau" }),
    );
  });

  it("ändert ohne das Recht zum Umbenennen nur die Farbe", async () => {
    const calls = serve({
      "GET /api/racks/modelle": {
        ...withRoles,
        roles: [role(72, "Core-Switch", { used: 3, can_edit: true })],
      },
      "PUT /api/racks/rollen/72": { id: 72 },
    });
    render(<ModelsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Rolle Core-Switch bearbeiten" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/^Name/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Pink" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() => expect(sent(calls, "PUT")?.body).toEqual({ color: "pink" }));
  });

  it("zeigt die Rolle als farbige Spalte, sortiert und filtert danach", async () => {
    const other = {
      ...device,
      id: 22,
      name: "a-switch",
      role: { id: 72, name: "Core-Switch", color: "violett" },
    };
    serve({ "GET /api/racks/geraete": { ...devicesData, devices: [device, other] } });
    render(<DevicesPage />);
    const row = (await screen.findByRole("link", { name: "a-switch" })).closest("tr")!;
    expect(within(row).getByText("Core-Switch")).toHaveClass("role-tag", "bereich-violett");
    const names = () =>
      screen
        .getAllByRole("link", { name: /^(a-switch|server-01)$/ })
        .map((link) => link.textContent);
    expect(names()).toEqual(["a-switch", "server-01"]);
    fireEvent.click(
      within(screen.getByRole("columnheader", { name: "Rolle" })).getByRole("button"),
    );
    expect(names()).toEqual(["server-01", "a-switch"]);
    fireEvent.change(screen.getByLabelText("Rolle"), { target: { value: "72" } });
    expect(names()).toEqual(["a-switch"]);
    expect(screen.getByText("1 von 2 Geräte")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(names()).toEqual(["a-switch", "server-01"]);
  });

  it("zeigt ohne Rollen und ohne Recht dazu kein Feld", async () => {
    serve({
      "GET /api/racks/geraete/21": detail,
      "GET /api/racks": racksData,
      "GET /api/racks/modelle": catalog,
    });
    render(<DevicePage id={21} />);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByLabelText(/^Name/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/^Rolle/)).toBeNull();
  });

  it("findet, filtert und gruppiert nach der Rolle", async () => {
    window.history.replaceState(null, "", "/?ansicht=ohne-rolle");
    const other = { ...device, id: 22, name: "server-02", role: null };
    serve({ "GET /api/racks/geraete": { ...devicesData, devices: [device, other] } });
    const { unmount } = render(<DevicesPage />);
    expect(await screen.findByText("1 von 2 Geräte")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "server-02" })).toBeInTheDocument();
    unmount();

    window.history.replaceState(null, "", "/");
    render(<DevicesPage />);
    await screen.findByRole("link", { name: "server-02" });
    fireEvent.change(screen.getByLabelText(/Gruppieren/), { target: { value: "rolle" } });
    expect(screen.getAllByRole("button", { name: /Ohne Rolle/ })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /Backup-Server/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "backup-server" } });
    await waitFor(() => expect(screen.queryByRole("link", { name: "server-02" })).toBeNull());
    expect(screen.getByRole("link", { name: "server-01" })).toBeInTheDocument();
  });

  it("setzt und entfernt die Rolle für mehrere Geräte", async () => {
    const calls = serve({
      "GET /api/racks/geraete": devicesData,
      "POST /api/racks/geraete/bulk/preview": { total: 1, affected: 1, groups: [], samples: [] },
      "POST /api/racks/geraete/bulk/apply": { done: 1, skipped: 0, background: false },
    });
    render(<DevicesPage />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "server-01 auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const dialog = await screen.findByRole("dialog");
    const what = within(dialog).getByLabelText(/^Was ändern/);
    fireEvent.change(what, { target: { value: "rolle" } });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Core-Switch" }));
    await waitFor(() =>
      expect(calls.at(-1)?.body).toEqual({ ids: [21], action: "rolle", value: 72 }),
    );
    fireEvent.change(what, { target: { value: "rolle-leer" } });
    fireEvent.click(await within(dialog).findByRole("button", { name: "1 Gerät ändern" }));
    await waitFor(() =>
      expect(calls.at(-1)).toMatchObject({
        path: "/api/racks/geraete/bulk/apply",
        body: { ids: [21], action: "rolle", value: null },
      }),
    );
  });
});

describe("Raum im Grundriss", () => {
  const plan = {
    id: room.floor_id,
    name: "Erdgeschoss",
    position: 0,
    section_id: 1,
    section: "Haupthaus",
    site_id: 1,
    site: "Gebäude A",
    city_id: 1,
    city: "Musterstadt",
    plan: { url: "/api/racks/etage/1/plan", width: 200, height: 100, rotation: 0 },
    rooms: [
      { ...room, x: 1, y: 1, w: 9, h: 9, corners: null },
      { id: 99, name: "0.99", description: "", kind: "", x: 50, y: 1, w: 9, h: 9, corners: null },
    ],
  };

  it("zeigt nur Technikräume und führt nach „Standorte“ zurück, wenn man von dort kommt", async () => {
    window.history.replaceState(null, "", `/bestand/racks/raum/${room.id}?von=standorte`);
    serve({
      [`GET /api/racks/raum/${room.id}`]: { ...roomData, has_plan: true },
      [`GET /api/racks/etage/${room.floor_id}`]: plan,
      "GET /api/racks": racksData,
    });
    render(<RoomPage id={room.id} />);
    const map = await screen.findByRole("group", { name: "Technikräume auf Erdgeschoss" });
    expect(within(map).getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Standorte$/ })).toHaveAttribute(
      "href",
      `/bestand/standorte/etage/${room.floor_id}/raum/${room.id}`,
    );
    window.history.replaceState(null, "", "/");
  });
});

describe("Modelle", () => {
  it("ändert Modelle nur mit „Verwalten“", async () => {
    serve({ "GET /api/racks/modelle": { ...catalog, can_manage: false } });
    render(<ModelsPage />);
    expect(await screen.findByText("Switch 24")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Switch 24" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Feld anlegen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Modell anlegen" })).toBeInTheDocument();
  });

  it("legt ein eigenes Feld für gewählte Arten an", async () => {
    const calls = serve({
      "GET /api/racks/modelle": catalog,
      "POST /api/racks/felder": { id: 9 },
    });
    render(<ModelsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Feld anlegen" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Vertrag" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Switch" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Feld anlegen" }));
    await waitFor(() =>
      expect(sent(calls, "POST")?.body).toEqual({
        name: "Vertrag",
        type: "text",
        kinds: ["server"],
      }),
    );
  });
});
