import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Device, DeviceDetail, Mounted, RackView, Stack, StackMember, TechRoom } from "./api";
import { DevicePage } from "./DevicePage";
import { DevicesPage } from "./DevicesPage";
import { RackDrawing } from "./RackDrawing";

const room: TechRoom = {
  id: 5,
  name: "0.01",
  description: "",
  kind: "serverraum",
  floor_id: 3,
  floor: "UG",
  section: "Gebäude A",
  site_id: 7,
  site: "Standort A",
};
const member = (id: number, number: number, more: Partial<StackMember> = {}): StackMember => ({
  device_id: id,
  name: `sw-${id}`,
  number,
  master: false,
  rack: "A1",
  unit: 40 - number,
  side: "vorn",
  room_id: 5,
  room: "0.01",
  address: "",
  can_edit: true,
  ...more,
});
const stack: Stack = {
  id: 9,
  name: "Stack A",
  members: [
    member(1, 1, { master: true, address: "10.0.0.5" }),
    member(2, 2),
    member(3, 3, { rack: "B1", room_id: 6, room: "1.02" }),
  ],
};
const device = (id: number, own: Device["stack"]): Device => ({
  id,
  name: `sw-${id}`,
  kind: "switch",
  kind_text: "Switch",
  model: "Switch 24",
  role: null,
  units: 1,
  half_depth: false,
  place: { rack_id: 11, rack: "A1", unit: 38, side: "vorn", edge: "", room },
  maintenance_until: null,
  linked: false,
  hints: [],
  poe_gives: 0,
  poe_needs: 0,
  stack: own,
  area: null,
  responsible: null,
  can_edit: true,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "",
  updated_by_oid: null,
});
const refOf = (number: number, master = false) => ({
  id: 9,
  name: "Stack A",
  number,
  master,
  count: 3,
});
const detailOf = (own: Stack | null): DeviceDetail => ({
  device: device(2, own && refOf(2)),
  active: true,
  serial: "",
  hardware: null,
  note: "",
  firmware: "",
  firmware_on: null,
  addresses: [],
  has_addresses: true,
  can_see_addresses: true,
  fields: [],
  ports: [],
  photos: { vorn: null, hinten: null },
  stack: own,
  stackable: true,
  vlans: [],
  has_vlans: false,
  syncs_room: false,
});

interface Call {
  method: string;
  path: string;
  body: unknown;
}
function serve(answers: Record<string, unknown>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
        calls.push({ method, path: input, body });
      }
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

const choice = async (field: string, name: RegExp) => {
  fireEvent.focus(screen.getByRole("combobox", { name: new RegExp(field) }));
  fireEvent.click(await screen.findByRole("option", { name }));
};

describe("Stack am Gerät", () => {
  it("zeigt die Mitglieder, den abweichenden Raum und die Adresse des Masters", async () => {
    serve({ "GET /api/racks/geraete/2": detailOf(stack) });
    render(<DevicePage id={2} />);
    const list = within(await screen.findByRole("list", { name: "Mitglieder von Stack A" }));
    const rows = list.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toContain("Nummer 1sw-1 MasterRack A1, HE 3910.0.0.5");
    expect(rows[1]).toContain("dieses Gerät");
    expect(rows[2]).toContain("Rack B1, HE 37, Raum\u00a01.02");
    expect(rows[0]).not.toContain("Raum");
    expect(list.getByRole("link", { name: "sw-1" }).getAttribute("href")).toBe(
      "/bestand/racks/geraete/1",
    );
    expect(screen.getByText(/Die gemeinsame Adresse des Stacks/).textContent).toContain(
      "sw-1: 10.0.0.5.",
    );
    expect(screen.getByText(/Stack A, Mitglied 2/)).toBeTruthy();
  });

  it("ändert Nummern und Master, prüft doppelte und löst auf", async () => {
    window.history.replaceState(null, "", "/?auswahl=stack");
    const calls = serve({ "GET /api/racks/geraete/2": detailOf(stack) });
    render(<DevicePage id={2} />);
    const dialog = within(await screen.findByRole("dialog", { name: "Stack A bearbeiten" }));
    fireEvent.change(dialog.getByLabelText("Nummer von sw-2"), { target: { value: "1" } });
    fireEvent.click(dialog.getByRole("button", { name: "Änderungen speichern" }));
    expect(dialog.getAllByText(/Die Nummer 1 hat schon sw-1\./)).not.toHaveLength(0);
    expect(calls).toHaveLength(0);
    fireEvent.change(dialog.getByLabelText("Nummer von sw-1"), { target: { value: "2" } });
    fireEvent.click(dialog.getByRole("radio", { name: "Master: sw-2" }));
    fireEvent.click(dialog.getByRole("button", { name: "sw-3 aus dem Stack nehmen" }));
    fireEvent.click(dialog.getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() =>
      expect(calls).toEqual([
        {
          method: "PUT",
          path: "/api/racks/stack/9",
          body: {
            name: "Stack A",
            members: [
              { device_id: 1, number: 2, master: false },
              { device_id: 2, number: 1, master: true },
            ],
            known: {
              name: "Stack A",
              members: [
                { device_id: 1, number: 1, master: true },
                { device_id: 2, number: 2, master: false },
                { device_id: 3, number: 3, master: false },
              ],
            },
          },
        },
      ]),
    );
    expect(await screen.findByText("Stack A ist gespeichert.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stack bearbeiten" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stack auflösen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Auflösen" }));
    await waitFor(() => expect(calls.at(-1)?.method).toBe("DELETE"));
    expect(await screen.findByText("Stack A ist aufgelöst.")).toBeTruthy();
  });

  it("lässt an Switches anderer Bereiche nichts ändern", async () => {
    window.history.replaceState(null, "", "/?auswahl=stack");
    const foreign: Stack = {
      ...stack,
      members: [member(1, 1, { master: true, can_edit: false }), member(2, 2)],
    };
    serve({ "GET /api/racks/geraete/2": detailOf(foreign) });
    render(<DevicePage id={2} />);
    const dialog = within(await screen.findByRole("dialog", { name: "Stack A bearbeiten" }));
    expect(dialog.getByLabelText<HTMLInputElement>("Nummer von sw-1").readOnly).toBe(true);
    expect(dialog.getByLabelText<HTMLInputElement>("Nummer von sw-2").readOnly).toBe(false);
    expect(dialog.getByLabelText<HTMLInputElement>(/Name des Stacks/).readOnly).toBe(true);
    for (const radio of dialog.getAllByRole<HTMLInputElement>("radio")) {
      expect(radio.disabled).toBe(true);
    }
    const take = dialog.getByRole<HTMLButtonElement>("button", { name: /^sw-1 aus/ });
    expect(take.disabled).toBe(true);
    expect(dialog.queryByRole("button", { name: "Stack auflösen" })).toBeNull();
  });

  it("lässt den eigenen Master heraus, auch wenn nur ein fremder Switch bleibt", async () => {
    window.history.replaceState(null, "", "/?auswahl=stack");
    const mixed: Stack = {
      ...stack,
      members: [member(1, 1, { can_edit: false }), member(2, 2, { master: true })],
    };
    const calls = serve({ "GET /api/racks/geraete/2": detailOf(mixed) });
    render(<DevicePage id={2} />);
    const dialog = within(await screen.findByRole("dialog", { name: "Stack A bearbeiten" }));
    fireEvent.click(dialog.getByRole("button", { name: "sw-2 aus dem Stack nehmen" }));
    fireEvent.click(dialog.getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() =>
      expect(calls[0]?.body).toMatchObject({
        members: [{ device_id: 1, number: 1, master: false }],
      }),
    );
  });

  it("legt einen neuen Stack an", async () => {
    const calls = serve({
      "GET /api/racks/geraete/2": detailOf(null),
      "GET /api/racks/auswahl/stack-switches?q=": [{ id: 4, label: "sw-4", detail: "" }],
      "POST /api/racks/stack": { id: 10 },
    });
    render(<DevicePage id={2} />);
    expect(await screen.findByText("Der Switch gehört zu keinem Stack.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stack zuordnen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stack anlegen" }));
    expect(screen.getByText("2 Angaben fehlen noch.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Name des Stacks/), { target: { value: " Kern " } });
    await choice("Switch dazunehmen", /sw-4/);
    fireEvent.click(screen.getByRole("button", { name: "Stack anlegen" }));
    await waitFor(() =>
      expect(calls[0]?.body).toEqual({
        name: "Kern",
        members: [
          { device_id: 2, number: 1, master: true },
          { device_id: 4, number: 2, master: false },
        ],
      }),
    );
    expect(await screen.findByText("Kern ist angelegt.")).toBeTruthy();
  });

  it("nimmt den Switch in einen vorhandenen Stack auf", async () => {
    window.history.replaceState(null, "", "/?auswahl=stack");
    const other: Stack = { ...stack, members: [member(1, 1, { master: true }), member(3, 4)] };
    const calls = serve({
      "GET /api/racks/geraete/2": detailOf(null),
      "GET /api/racks/auswahl/stacks?q=": [{ id: 9, label: "Stack A", detail: "2 Mitglieder" }],
      "GET /api/racks/stack/9": other,
    });
    render(<DevicePage id={2} />);
    fireEvent.click(await screen.findByRole("radio", { name: /Vorhandener Stack/ }));
    fireEvent.click(screen.getByRole("button", { name: "Zuordnen" }));
    expect(screen.getAllByText("Wähl den Stack, zu dem er gehört.")).not.toHaveLength(0);
    await choice("^Stack", /Stack A/);
    const number = await screen.findByLabelText<HTMLInputElement>("Nummer von sw-2");
    expect(number.value).toBe("5");
    fireEvent.click(screen.getByRole("button", { name: "Zuordnen" }));
    await waitFor(() =>
      expect(calls[0]).toMatchObject({
        method: "PUT",
        path: "/api/racks/stack/9",
        body: { known: { members: [{ device_id: 1 }, { device_id: 3 }] } },
      }),
    );
  });
});

describe("Stack in Rack und Liste", () => {
  it("hebt die übrigen Mitglieder hervor", () => {
    const mounted = (id: number, own: Mounted["stack"]): Mounted => ({
      id,
      name: `sw-${id}`,
      kind: "switch",
      kind_text: "Switch",
      model: "",
      unit: id,
      units: 1,
      side: "vorn",
      half_depth: false,
      can_edit: false,
      photos: { vorn: null, hinten: null },
      stack: own,
    });
    const view = {
      rack: { id: 11, name: "A1", units: 4 },
      devices: [mounted(3, null), mounted(2, refOf(2)), mounted(1, refOf(1))],
      upright: [],
    } as unknown as RackView;
    const { container } = render(<RackDrawing view={view} side="vorn" highlighted={2} />);
    const marked = [...container.querySelectorAll("li[data-stack]")].map(
      (row) => row.querySelector(".rack-stack")?.textContent,
    );
    expect(marked).toEqual(["Stack A · 2", "Stack A · 1"]);
    expect(container.querySelectorAll(".rack-stack")).toHaveLength(2);
  });

  it("filtert, gruppiert und sucht nach dem Stack", async () => {
    serve({
      "GET /api/racks/geraete": {
        areas: [],
        own_areas: [],
        roles: [],
        departments: [],
        without_area: true,
        can_create: true,
        can_manage: true,
        devices: [device(1, refOf(1, true)), device(2, refOf(2)), device(4, null)],
      },
    });
    render(<DevicesPage />);
    expect(await screen.findByText(/Stack A, Mitglied 1 von 3 \(Master\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Im Stack/ }));
    expect(screen.queryByRole("link", { name: "sw-4" })).toBeNull();
    fireEvent.change(screen.getByLabelText(/Gruppieren/), { target: { value: "stack" } });
    expect(screen.getByRole("button", { name: /Stack A/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Alle/ }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "stack a" } });
    expect(screen.queryByRole("link", { name: "sw-4" })).toBeNull();
    expect(screen.getByRole("link", { name: "sw-2" })).toBeTruthy();
  });
});
