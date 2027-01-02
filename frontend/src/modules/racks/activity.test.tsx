import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activityText, hasNetwork, isActive, ruleOf } from "./activity";
import type { Catalog, Device, DeviceDetail, DevicesData, Kind, Mounted, Rack } from "./api";
import { DeviceForm } from "./DeviceForms";
import { DevicesPage } from "./DevicesPage";
import { KindField, type KindChoice } from "./KindField";
import { RackDrawing } from "./RackDrawing";

const kinds: Kind[] = [
  { key: "server", name: "Server", rule: "aktiv" },
  { key: "leiste", name: "Steckdosenleiste", rule: "anschluss" },
  { key: "blende", name: "Blende", rule: "passiv" },
  { key: "sonstiges", name: "Sonstiges", rule: "wahl" },
];
const rights = {
  areas: [],
  own_areas: [],
  departments: [],
  without_area: true,
  can_create: true,
  can_manage: true,
};
const device = (id: number, name: string, more: Partial<Device> = {}): Device => ({
  id,
  name,
  kind: "server",
  kind_text: "Server",
  active: true,
  model: "",
  role: null,
  units: 1,
  half_depth: false,
  place: null,
  standing: null,
  uplink: "",
  maintenance_until: null,
  linked: false,
  serial: "",
  shared: false,
  locked: false,
  hints: [],
  poe_gives: 0,
  free_ports: null,
  uncabled: false,
  poe_needs: 0,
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
const blank = device(2, "blende-01", { kind: "blende", kind_text: "Blende", active: false });
const catalog = {
  models: [],
  fields: [],
  kinds,
  inventory_models: [],
  roles: [],
  can_create_roles: false,
  role_areas: [],
  can_create: true,
  can_manage: true,
} as Catalog;

/** Antwortet nach Pfad und merkt sich, was gesendet wurde */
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

describe("Regel für aktiv und passiv", () => {
  it("folgt Art, Anschluss und Wahl", () => {
    const off = { passive: false, network: false };
    expect(isActive(kinds, "server", { passive: true, network: false })).toBe(true);
    expect(isActive(kinds, "blende", { passive: false, network: true })).toBe(false);
    expect(isActive(kinds, "leiste", off)).toBe(false);
    expect(isActive(kinds, "leiste", { ...off, network: true })).toBe(true);
    expect(isActive(kinds, "sonstiges", off)).toBe(true);
    expect(isActive(kinds, "sonstiges", { ...off, passive: true })).toBe(false);
    expect(ruleOf(kinds, "unbekannt")).toBe("aktiv");
    expect(hasNetwork([{ kind: "strom" }, { kind: "C13" }])).toBe(false);
    expect(hasNetwork([{ kind: "strom" }, { kind: "lwl" }])).toBe(true);
    expect([activityText(blank), activityText(device(1, "a"))]).toEqual(["passiv", "aktiv"]);
  });
});

describe("Feld „Art“", () => {
  function Form({ network }: { network: boolean | null }) {
    const [value, setValue] = useState<KindChoice>({ kind: "server", passive: false });
    return <KindField value={value} kinds={kinds} network={network} onChange={setValue} />;
  }
  const choose = (value: string) =>
    fireEvent.change(screen.getByRole("combobox", { name: /^Art/ }), { target: { value } });

  it("ordnet nach aktiv und passiv, nennt die Folge und fragt nur bei „Sonstiges“", () => {
    render(<Form network={false} />);
    const field = screen.getByRole("combobox", { name: /^Art/ });
    expect(
      within(field)
        .getAllByRole("group")
        .map((group) => group.getAttribute("label")),
    ).toEqual(["Aktiv", "Passiv", "Je nach Gerät"]);
    expect(field).toHaveAccessibleDescription(/^Aktiv: mit Firmware/);
    expect(screen.queryByRole("group", { name: /Aktiv oder passiv/ })).toBeNull();
    choose("blende");
    expect(field).toHaveAccessibleDescription(/^Passiv: ohne Firmware/);
    choose("leiste");
    expect(field).toHaveAccessibleDescription(/^Passiv, solange/);
    choose("sonstiges");
    fireEvent.click(screen.getByRole("button", { name: "Passiv" }));
    expect(field).toHaveAccessibleDescription(/^Passiv: ohne/);
  });

  it("richtet sich bei der Leiste nach dem Netzwerkanschluss", () => {
    const { unmount } = render(<Form network />);
    choose("leiste");
    expect(screen.getByText(/^Aktiv, weil/)).toBeInTheDocument();
    unmount();
    render(<Form network={null} />);
    choose("leiste");
    expect(screen.getByText(/^Aktiv, wenn das Gerät/)).toBeInTheDocument();
  });
});

describe("Liste der Rack-Geräte", () => {
  const data = {
    ...rights,
    found_devices: 0,
    sites: [],
    roles: [],
    kinds,
    devices: [device(1, "server-01"), blank],
  } as DevicesData;

  it("filtert, sucht und gruppiert nach aktiv und passiv", async () => {
    serve({ "/api/racks/geraete": data });
    render(<DevicesPage />);
    expect(await screen.findByText("Blende · passiv")).toBeInTheDocument();
    expect(screen.getByText("entfällt")).toBeInTheDocument();
    const split = screen.getByRole("group", { name: "Aktiv oder passiv" });
    fireEvent.click(within(split).getByRole("button", { name: "Passiv · 1" }));
    expect(screen.queryByRole("link", { name: "server-01" })).toBeNull();
    expect(screen.getByText("1 von 2 Geräte")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(screen.getByRole("link", { name: "server-01" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Gruppieren/), { target: { value: "aktiv" } });
    expect(screen.getByRole("button", { name: /Passiv/, expanded: true })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "passiv" } });
    await waitFor(() => expect(screen.queryByRole("link", { name: "server-01" })).toBeNull());
  });

  it("setzt die Art für mehrere Geräte", async () => {
    const sent = serve({
      "/api/racks/geraete": data,
      "/api/racks/geraete/bulk/preview": { total: 1, affected: 1, groups: [], samples: [] },
      "/api/racks/geraete/bulk/apply": { affected: 1, unchanged: 0, skipped: 0 },
    });
    render(<DevicesPage />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "server-01 auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Was ändern/), { target: { value: "art" } });
    expect(sent).toHaveLength(0);
    fireEvent.change(within(dialog).getByRole("combobox", { name: /^Neue Art/ }), {
      target: { value: "sonstiges" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Passiv" }));
    await waitFor(() =>
      expect(sent.at(-1)?.body).toEqual({
        ids: [1],
        action: "art",
        kind: "sonstiges",
        passive: true,
      }),
    );
  });
});

describe("Gerät bearbeiten", () => {
  const detail = {
    device: device(1, "server-01", { maintenance_until: "2027-01-01" }),
    active: true,
    serial: "",
    hardware: null,
    note: "",
    firmware: "1.2",
    addresses: [{ id: 5, address: "10.0.0.5" }],
    ports: [],
  } as unknown as DeviceDetail;

  it("sagt vorher, was mit einer passiven Art verschwindet", async () => {
    const sent = serve({});
    render(
      <DeviceForm
        detail={detail}
        catalog={catalog}
        racks={{ ...rights, racks: [], rooms: [], sites: [] }}
        onSaved={() => undefined}
        onCancel={() => undefined}
        onDelete={() => undefined}
      />,
    );
    expect(screen.queryByText(/hängen noch IP-Adressen/)).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: /^Art/ }), {
      target: { value: "blende" },
    });
    expect(screen.getByText(/hängen noch IP-Adressen/)).toBeInTheDocument();
    expect(screen.getByText(/bleiben gespeichert/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() =>
      expect(sent[0]?.body).toMatchObject({ kind: "blende", passive: false, name: "server-01" }),
    );
  });
});

describe("Rack-Ansicht", () => {
  it("lässt passive Geräte und Leisten zurücktreten, wie es der Server sagt", () => {
    const base = {
      units: 1,
      side: "vorn",
      half_depth: false,
      can_edit: false,
      photos: { vorn: null, hinten: null },
      stack: null,
      model: "",
    } as const;
    const devices: Mounted[] = [
      {
        ...base,
        media: [],
        id: 1,
        name: "a",
        kind: "sonstiges",
        kind_text: "Sonstiges",
        unit: 2,
        active: true,
      },
      {
        ...base,
        media: [],
        id: 2,
        name: "b",
        kind: "sonstiges",
        kind_text: "Sonstiges",
        unit: 1,
        active: false,
      },
    ];
    const strip = {
      kind: "leiste",
      kind_text: "Steckdosenleiste",
      model: "",
      side: "vorn",
    } as const;
    const upright = [
      { ...strip, id: 3, name: "c", edge: "links", active: true, can_edit: false } as const,
      { ...strip, id: 4, name: "d", edge: "rechts", active: false, can_edit: false } as const,
    ];
    const { container } = render(
      <RackDrawing
        view={{ rack: { id: 1, name: "A1", units: 3 } as Rack, devices, upright }}
        side="vorn"
        highlighted={null}
      />,
    );
    const passive = [...container.querySelectorAll("[data-passiv]")];
    expect(passive.map((entry) => entry.getAttribute("data-geraet")).sort()).toEqual(["2", "4"]);
  });
});
