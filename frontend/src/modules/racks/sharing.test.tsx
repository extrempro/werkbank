import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Catalog, Device, DeviceDetail, DevicesData, Kind, Port, RacksData } from "./api";
import { DevicePage } from "./DevicePage";
import { DevicesPage } from "./DevicesPage";
import { deviceOwnerInput, deviceOwnerProblems, ownerOf } from "./parts";
import { canShare, isShared } from "./sharing";

/* Gemeinsam genutzte Geräte: Mara pflegt „Haustechnik“, verwaltet aber nicht */

const area = { id: 1, name: "Haustechnik" };
const department = { id: 3, name: "Abteilung A" };
const rights = {
  areas: [area],
  own_areas: [{ ...area, member: true, department_id: 3 }],
  departments: [department],
  without_area: false,
  can_create: true,
  can_manage: false,
};
const kinds: Kind[] = [
  { key: "switch", name: "Switch", rule: "aktiv" },
  { key: "blende", name: "Blende", rule: "passiv" },
  { key: "patchfeld", name: "Patchfeld", rule: "passiv" },
];
const room = {
  id: 5,
  name: "0.01",
  description: "",
  kind: "serverraum" as const,
  floor_id: 3,
  floor: "UG",
  section: "Gebäude A",
  site_id: 7,
  site: "Standort A",
};
const panel = (id: number, name: string, more: Partial<Device> = {}): Device => ({
  id,
  name,
  kind: "patchfeld",
  kind_text: "Patchfeld",
  active: false,
  model: "",
  role: null,
  units: 1,
  half_depth: true,
  place: { rack_id: 11, rack: "A1", unit: 4, side: "vorn", edge: "", room },
  standing: null,
  uplink: "",
  maintenance_until: null,
  linked: false,
  serial: "",
  shared: true,
  locked: false,
  hints: [],
  poe_gives: 0,
  poe_needs: 0,
  free_ports: null,
  uncabled: false,
  stack: null,
  area: null,
  responsible: null,
  can_edit: true,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "",
  updated_by_oid: null,
  ...more,
});
const port = (number: number, connected = ""): Port => ({
  id: 100 + number,
  number,
  name: String(number),
  label: "",
  poe: "",
  poe_standard: "",
  connected,
  run: null,
  access_point: "",
  line: "",
  lined: false,
  vlan: null,
  tagged: [],
  vlan_all: false,
  open_vlan: null,
  open_tagged: [],
});
const detailOf = (device: Device, connected = ""): DeviceDetail => ({
  site_ref: null,
  photos: { vorn: null, hinten: null },
  device,
  active: false,
  serial: "",
  hardware: null,
  note: "",
  firmware: "",
  firmware_on: null,
  addresses: [],
  has_addresses: false,
  can_see_addresses: false,
  fields: [],
  ports: [
    {
      id: 31,
      kind: "kupfer",
      kind_text: "Kupfer",
      prefix: "",
      side: "vorn",
      rows: 1,
      flow: "",
      plug: "",
      ports: [port(1, connected), port(2)],
    },
  ],
  syncs_room: false,
  outdated: null,
  stack: null,
  stackable: false,
  vlans: [],
  has_vlans: false,
});
const catalog = {
  models: [
    { id: 61, name: "Blende 1 HE", kind: "blende", kind_text: "Blende", passive: true },
    { id: 62, name: "Switch 24", kind: "switch", kind_text: "Switch", passive: false },
  ].map((model) => ({
    ...model,
    units: 1,
    half_depth: true,
    ports: [],
    ports_text: "",
    inventory_model: null,
    photos: { vorn: null, hinten: null },
    build: model.name,
    devices: 0,
    former: [],
    old_names: [],
  })),
  fields: [],
  kinds,
  inventory_models: [],
  roles: [],
  can_create_roles: false,
  role_areas: [],
  can_create: true,
  can_manage: false,
} as Catalog;
const racks: RacksData = { ...rights, racks: [], sites: [], rooms: [room] };
const list = (devices: Device[]): DevicesData => ({
  ...rights,
  sites: [],
  found_devices: 0,
  roles: [],
  kinds,
  devices,
});

function serve(answers: Record<string, unknown>) {
  const sent: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (typeof init?.body === "string") {
        sent.push({ path, body: JSON.parse(init.body) as unknown });
      }
      return Promise.resolve(
        new Response(JSON.stringify(answers[path] ?? []), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return sent;
}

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
  window.history.replaceState(null, "", "/");
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("Regel für gemeinsam genutzte Geräte", () => {
  it("lässt nur passive zu, nie Steckdosenleisten, und schlägt Blenden von selbst vor", () => {
    expect(["blende", "patchfeld", "kassettenrahmen"].every((kind) => canShare(kind, true))).toBe(
      true,
    );
    expect(canShare("leiste", true) || canShare("switch", false)).toBe(false);
    expect([canShare("sonstiges", true), canShare("sonstiges", false)]).toEqual([true, false]);
    expect([isShared({}, "blende", true), isShared({}, "patchfeld", true)]).toEqual([true, false]);
    expect(isShared({ shared: false }, "blende", true)).toBe(false);
    expect(isShared({ shared: true }, "switch", false)).toBe(false);
  });

  it("schickt dann weder Bereich noch Abteilung und verlangt auch keine", () => {
    const owner = ownerOf(null, rights);
    expect(deviceOwnerInput(owner, "blende", true)).toEqual({
      shared: true,
      area_id: null,
      department_id: null,
    });
    expect(deviceOwnerInput(owner, "switch", false)).toEqual({
      shared: false,
      area_id: 1,
      department_id: 3,
    });
    const empty = { ...owner, area: "", department: "" };
    expect(deviceOwnerProblems(empty, rights, "blende", true)).toEqual([]);
    expect(deviceOwnerProblems(empty, rights, "switch", false)).toHaveLength(2);
    // Ein vorhandenes im Bereich wird nicht von selbst gemeinsam
    const own = ownerOf({ area, responsible: null, shared: false }, rights);
    expect(isShared(own, "blende", true)).toBe(false);
  });
});

describe("Gemeinsam genutzte Geräte", () => {
  it("legt eine Blende gemeinsam an, auf Wunsch doch für einen Bereich", async () => {
    window.history.replaceState(null, "", "/?auswahl=neu");
    const sent = serve({
      "/api/racks/geraete": list([]),
      "/api/racks": racks,
      "/api/racks/modelle": catalog,
    });
    render(<DevicesPage />);
    await screen.findByRole("dialog");
    const dialog = screen;
    fireEvent.click(await dialog.findByRole("radio", { name: /Switch 24/ }));
    expect(dialog.queryByRole("group", { name: /Wer pflegt das Gerät/ })).toBeNull();
    fireEvent.click(dialog.getByRole("radio", { name: /Blende 1 HE/ }));
    expect(dialog.getByRole("button", { name: "gemeinsam genutzt", pressed: true })).toBeVisible();
    expect(dialog.queryByText("Zuständige Abteilung")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "ein Bereich" }));
    expect(dialog.getByText("Zuständige Abteilung")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "gemeinsam genutzt" }));
    fireEvent.change(dialog.getByLabelText(/^Name/), { target: { value: "blende-01" } });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: /^(Gerät )?anlegen$/i }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toMatchObject({ shared: true, area_id: null, department_id: null });
  });

  it("zeigt sie in der Liste mit Marke, Filter und Gruppe, aber nicht als „ohne Abteilung“", async () => {
    serve({
      "/api/racks/geraete": list([
        panel(1, "PF-G"),
        panel(2, "PF-A", { shared: false, area, can_edit: false }),
      ]),
    });
    render(<DevicesPage />);
    const row = (await screen.findByRole("link", { name: "PF-G" })).closest("tr")!;
    expect(within(row).getByText("Gemeinsam")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Gemeinsam/ }));
    expect(screen.queryByRole("link", { name: "PF-A" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Ohne Abteilung/ }));
    expect(screen.getByRole("link", { name: "PF-A" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "PF-G" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    fireEvent.change(screen.getByLabelText(/Gruppieren/), { target: { value: "bereich" } });
    expect(screen.getByRole("button", { name: /^Gemeinsam/, expanded: true })).toBeVisible();
  });

  it("stellt mehrere auf gemeinsam und sagt, wer sie zurückholt", async () => {
    const sent = serve({
      "/api/racks/geraete": list([panel(2, "PF-A", { shared: false, area })]),
      "/api/racks/geraete/bulk/preview": { total: 1, affected: 1, groups: [], samples: [] },
    });
    render(<DevicesPage />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "PF-A auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/^Was ändern/), { target: { value: "gemeinsam" } });
    expect(dialog.getByText(/Einem Bereich zuordnen kann es nur/)).toBeVisible();
    await waitFor(() => expect(sent[0]?.body).toEqual({ ids: [2], action: "gemeinsam" }));
  });

  const open = async (device: Device, connected = "") => {
    const sent = serve({
      [`/api/racks/geraete/${device.id}`]: detailOf(device, connected),
      "/api/racks": racks,
      "/api/racks/modelle": catalog,
    });
    render(<DevicePage id={device.id} />);
    await screen.findByRole("heading", { level: 1, name: device.name });
    return sent;
  };

  it("sperrt, solange etwas steckt: Löschen, Ausbauen und die Anschlüsse", async () => {
    await open(panel(1, "PF-G", { locked: true }), "SW-1, Port 3");
    expect(screen.queryByRole("button", { name: "Anschlüsse ändern" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const form = within(await screen.findByRole("dialog"));
    expect(form.getByRole("button", { name: "Gerät löschen" })).toBeDisabled();
    expect(form.getByText(/Hier steckt noch 1 Kabel/)).toBeVisible();
    // Zurück in einen Bereich holt es nur, wer verwaltet
    expect(form.queryByRole("button", { name: "ein Bereich" })).toBeNull();
    fireEvent.click(form.getByRole("button", { name: "Abbrechen" }));
    fireEvent.click(screen.getByRole("button", { name: "Platz ändern" }));
    const move = within(await screen.findByRole("dialog"));
    expect(await move.findByRole("button", { name: "Speichern" })).toBeEnabled();
    fireEvent.click(move.getByRole("button", { name: /Nicht eingebaut|Noch offen|Ausgebaut/ }));
    expect(move.getByText(/Ausbauen darf dieses gemeinsame Gerät/)).toBeVisible();
    expect(move.queryByRole("button", { name: "Ausbauen" })).toBeNull();
  });

  it("lässt ohne Kabel alles zu", async () => {
    await open(panel(1, "PF-G"));
    expect(screen.getByRole("button", { name: "Anschlüsse ändern" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const form = within(await screen.findByRole("dialog"));
    expect(form.getByRole("button", { name: "Gerät löschen" })).toBeEnabled();
  });
});
