import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VlanCheckPage } from "./VlanCheckPage";
import type { Deviation, SwitchVlans, VlanCheck, VlanSide } from "./vlanCheckApi";

const BASE = "/api/racks/vlan-abgleich";
const side = (untagged: string, tagged: string[] = [], more: Partial<VlanSide> = {}): VlanSide => ({
  untagged,
  via: "",
  tagged,
  more: 0,
  everything: false,
  ...more,
});

const deviation = (id: number, more: Partial<Deviation> = {}): Deviation => ({
  id,
  device_id: 7,
  device: "switch-01",
  port: String(id),
  entered: side("20 Clients"),
  found: side("40 Gäste", ["30 Telefone"], { more: 4 }),
  read_port: `1/1/${id}`,
  lag: "",
  value: `stand-${id}`,
  since: "2026-12-28T08:00:00Z",
  problem: "",
  missing: [],
  changed: [],
  kept: null,
  held: false,
  can_edit: true,
  ...more,
});

const entry = (id: number, name: string, more: Partial<SwitchVlans> = {}): SwitchVlans => ({
  id,
  name,
  place: "Technik, Rack A1",
  site: { id: 3, name: "Gebäude A" },
  stack: null,
  source: null,
  declined: false,
  suggestion: null,
  loose: [],
  by_hand: {},
  offer: 0,
  offer_blocked: 0,
  missing: [],
  unknown: [],
  open: 0,
  auto: false,
  held: 0,
  can_edit: true,
  can_link: true,
  ...more,
});

const linked = entry(7, "switch-01", {
  source: {
    id: 1,
    kind: "fortigate",
    name: "sw-1",
    auto: true,
    stack: false,
    state: "aktuell",
    read_at: "2026-12-28T08:00:00Z",
    note: "",
  },
});

const check: VlanCheck = {
  deviations: [
    deviation(12),
    deviation(16, { missing: [60], problem: "VLAN 60 ist noch nicht angelegt" }),
    deviation(3, {
      kept: { reason: "Umbau", by: "Ina Beispiel", by_oid: null, at: "2026-12-27T08:00:00Z" },
    }),
  ],
  switches: [
    linked,
    entry(8, "switch-02", { offer: 9, offer_blocked: 1, missing: [60], source: linked.source }),
    entry(9, "switch-03", {
      suggestion: { reading_id: 5, kind: "zabbix", name: "sw-3", reason: "gleicher Name" },
    }),
  ],
  has_readings: true,
  can_edit: true,
  can_link: true,
  can_create: true,
};

function serve(answers: Record<string, unknown>) {
  const sent: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        sent.push({ path: `${method} ${input}`, body: JSON.parse(String(init?.body)) });
      }
      return Promise.resolve(
        new Response(JSON.stringify(answers[`${method} ${input}`] ?? []), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return sent;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/bestand/netz/vlans/abgleich");
  window.localStorage.clear();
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
});

const openRow = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog", { name: `Abweichung: ${name}` });
};

describe("VLAN-Abgleich", () => {
  it("zeigt offene Abweichungen, die bewusst gelassenen erst auf Wunsch", async () => {
    serve({ [`GET ${BASE}`]: check });
    render(<VlanCheckPage />);
    const table = await screen.findByRole("table", { name: "Abweichungen" });
    expect(within(table).getAllByText("Tagged: 30 Telefone, + 4 weitere")).toHaveLength(2);
    expect(within(table).queryByText("switch-01, Anschluss 3")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Bewusst so gelassen/ }));
    expect(await screen.findByText("switch-01, Anschluss 3")).toBeTruthy();
    expect(screen.queryByText("switch-01, Anschluss 12")).toBeNull();
  });

  it("übernimmt das Gelesene mit dem Stand, der zu sehen war, und springt weiter", async () => {
    const sent = serve({ [`GET ${BASE}`]: check, [`POST ${BASE}/anschluesse/12`]: { id: 12 } });
    render(<VlanCheckPage />);
    const dialog = await openRow("switch-01, Anschluss 12");
    expect(within(dialog).queryByRole("button", { name: "Übernehmen" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Das Gelesene/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await screen.findByText("switch-01, Anschluss 12: Das Gelesene ist übernommen.");
    expect(sent[0]).toEqual({
      path: `POST ${BASE}/anschluesse/12`,
      body: { action: "uebernehmen", value: "stand-12", reason: "" },
    });
    expect(window.location.search).toContain("auswahl=16");
  });

  it("lässt nur mit Grund bewusst so", async () => {
    const sent = serve({ [`GET ${BASE}`]: check, [`POST ${BASE}/anschluesse/12`]: { id: 12 } });
    render(<VlanCheckPage />);
    const dialog = await openRow("switch-01, Anschluss 12");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Bewusst so lassen/ }));
    const save = within(dialog).getByRole<HTMLButtonElement>("button", { name: "So lassen" });
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Grund/ }), {
      target: { value: "Umbau" },
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(sent[0]?.body).toEqual({ action: "lassen", value: "stand-12", reason: "Umbau" }),
    );
  });

  it("legt ein fehlendes VLAN zuerst an und kehrt zur Abweichung zurück", async () => {
    const sent = serve({
      [`GET ${BASE}`]: check,
      "GET /api/netz/vlans": {
        vlans: [],
        own_areas: [],
        departments: [],
        without_area: true,
        sites: [{ id: 3, name: "Gebäude A" }],
      },
      "GET /api/netz/vlans/switches": [
        { number: 60, name: "drucker", sources: ["switch-01"], everywhere: false, sites: [] },
      ],
      "POST /api/netz/vlans/switches/apply": { count: 1 },
    });
    render(<VlanCheckPage />);
    const dialog = await openRow("switch-01, Anschluss 16");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Das Gelesene/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "VLAN anlegen" }));
    const form = await screen.findByRole("dialog", { name: "VLANs der Switches anlegen" });
    fireEvent.change(await within(form).findByRole("textbox", { name: /Name/ }), {
      target: { value: "Drucker" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "1 VLAN anlegen" }));
    await screen.findByText("1 VLAN ist angelegt.");
    expect(sent[0]?.body).toMatchObject({ items: [{ number: 60, name: "Drucker" }], site_id: 3 });
    expect(
      screen.getByRole("dialog", { name: "Abweichung: switch-01, Anschluss 16" }),
    ).toBeTruthy();
  });

  const offer = {
    kind: "zabbix",
    name: "stack-a",
    reading_id: 5,
    linked: true,
    read_at: "2026-12-28T08:00:00Z",
    state: "aktuell",
    stack: "Stack A",
    site: { id: 3, name: "Gebäude A" },
    devices: [
      { id: 8, name: "switch-02", place: "A1", can_edit: true, ports: 9, value: "acht" },
      { id: 9, name: "switch-03", place: "A1", can_edit: true, ports: 2, value: "neun" },
      { id: 10, name: "switch-04", place: "B1", can_edit: false, ports: 4, value: "zehn" },
    ],
    groups: [
      {
        found: { untagged: "20 Clients", via: "", tagged: [], more: 0, everything: false },
        ports: [
          { device_id: 8, count: 8, names: ["1", "2", "3", "4", "5", "6", "7", "8"] },
          { device_id: 9, count: 2, names: ["1", "2"] },
          { device_id: 10, count: 4, names: ["1", "2", "3", "4"] },
        ],
        missing: [],
        problem: "",
      },
      {
        found: { untagged: "60", via: "", tagged: [], more: 0, everything: false },
        ports: [{ device_id: 8, count: 1, names: ["SFP 1"] }],
        missing: [60],
        problem: "",
      },
    ],
    missing: [{ number: 60, name: "drucker" }],
    can_create: true,
    replaces: [],
  };
  const places = {
    vlans: [],
    own_areas: [],
    departments: [],
    without_area: true,
    sites: [{ id: 3, name: "Gebäude A" }],
  };

  it("übernimmt für mehrere Switches in einem Fenster und legt Fehlendes mit an", async () => {
    const sent = serve({
      [`GET ${BASE}`]: check,
      [`GET ${BASE}/geraete/8/angebot`]: offer,
      "GET /api/netz/vlans": places,
      [`POST ${BASE}/geraete/8/angebot`]: { count: 9, vlans: 1, left: 0 },
    });
    render(<VlanCheckPage />);
    const button = { name: "Ansehen und übernehmen: switch-02" };
    fireEvent.click(await screen.findByRole("button", button));
    const dialog = within(await screen.findByRole("dialog", { name: "Gelesene VLANs übernehmen" }));
    // Fremde Switches zählen nicht mit
    expect(dialog.getByRole("checkbox", { name: /switch-04/ })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "11 Anschlüsse übernehmen" })).toBeVisible();
    expect(dialog.getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual([
      "switch-02: 1-8switch-03: 1-2",
      "switch-02: SFP 1",
    ]);
    fireEvent.click(dialog.getByRole("checkbox", { name: /switch-03/ }));
    // Ohne das neue VLAN bleiben seine Anschlüsse offen
    fireEvent.click(dialog.getByRole("checkbox", { name: "VLAN 60" }));
    expect(dialog.getByRole("button", { name: "8 Anschlüsse übernehmen" })).toBeVisible();
    fireEvent.click(dialog.getByRole("checkbox", { name: "VLAN 60" }));
    const name = dialog.getByRole("textbox", { name: /Name von VLAN 60/ });
    fireEvent.change(name, { target: { value: " " } });
    fireEvent.click(dialog.getByRole("button", { name: "9 Anschlüsse übernehmen" }));
    expect(dialog.getAllByText(/Der Name fehlt/)).not.toHaveLength(0);
    expect(sent).toHaveLength(0);
    fireEvent.change(name, { target: { value: "Drucker" } });
    fireEvent.click(dialog.getByRole("button", { name: "9 Anschlüsse übernehmen" }));
    await screen.findByText("9 Anschlüsse haben jetzt ihre VLANs, 1 VLAN ist angelegt.");
    expect(sent[0]?.body).toEqual({
      reading_id: 5,
      devices: [{ id: 8, value: "acht" }],
      vlans: {
        items: [{ number: 60, name: "Drucker" }],
        area_id: null,
        site_id: 3,
        department_id: null,
      },
    });
  });

  it("schickt für mehrere je Anschluss den Stand mit", async () => {
    const sent = serve({
      [`GET ${BASE}`]: check,
      [`POST ${BASE}/bulk/preview`]: { total: 2, affected: 1, groups: [], samples: [] },
      [`POST ${BASE}/bulk/apply`]: { count: 1, skipped: 1 },
    });
    render(<VlanCheckPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    fireEvent.click(within(bar).getByRole("button", { name: "Übernehmen" }));
    await screen.findByRole("alertdialog");
    expect(sent[0]?.body).toEqual({
      ids: [12, 16],
      values: ["stand-12", "stand-16"],
      action: "uebernehmen",
      reason: "",
    });
  });

  it("bestätigt einen Vorschlag und lässt sonst wählen", async () => {
    const sent = serve({
      [`GET ${BASE}`]: check,
      [`PUT ${BASE}/geraete/9/quelle`]: { id: 9 },
      [`GET ${BASE}/geraete/9/quellen`]: [
        { id: 5, kind: "zabbix", name: "sw-3", serial: "", ports: 24, reason: "gleicher Name" },
        { id: 6, kind: "zabbix", name: "sw-4", serial: "SN-4", ports: 24, reason: "" },
      ],
    });
    render(<VlanCheckPage />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Passt: switch-03 mit sw-3 verknüpfen" }),
    );
    await screen.findByText("switch-03 ist verknüpft.");
    expect(sent[0]?.body).toEqual({ choice: "quelle", reading_id: 5 });
    fireEvent.click(screen.getByRole("button", { name: "Quelle wählen: switch-03" }));
    const dialog = await screen.findByRole("dialog", { name: "VLANs lesen aus: switch-03" });
    fireEvent.click(await within(dialog).findByRole("radio", { name: /^sw-4 \(Zabbix\)/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent[1]?.body).toEqual({ choice: "quelle", reading_id: 6 }));
  });

  it("bietet beim Lesen nichts zum Ändern an", async () => {
    serve({
      [`GET ${BASE}`]: {
        ...check,
        deviations: [deviation(12, { can_edit: false })],
        switches: [entry(8, "switch-02", { offer: 9, can_edit: false, can_link: false })],
        can_edit: false,
        can_link: false,
        can_create: false,
      },
    });
    render(<VlanCheckPage />);
    const dialog = await openRow("switch-01, Anschluss 12");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Ansehen und übernehmen|Quelle wählen/ }),
    ).toBeNull();
  });

  it("übernimmt Suche und Filter aus der Adresse und erklärt die leere Seite", async () => {
    window.history.replaceState(null, "", "/bestand/netz/vlans/abgleich?suche=Anschluss%2016");
    serve({ [`GET ${BASE}`]: check });
    render(<VlanCheckPage />);
    expect(await screen.findByText("1 von 2 Abweichungen")).toBeTruthy();
    cleanup();
    serve({ [`GET ${BASE}`]: { ...check, deviations: [], switches: [], has_readings: false } });
    render(<VlanCheckPage />);
    expect(await screen.findByText(/Noch hat kein Switch VLANs gemeldet/)).toBeTruthy();
  });
});
