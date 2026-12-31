import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NetHistory } from "../network/subnetsApi";
import type { DeviceDetail, Port } from "./api";
import { DevicePage } from "./DevicePage";
import { entriesOf } from "./deviceHistory";
import type { ConvertSwitch, Deviation, SwitchVlansDetail, VlanSide } from "./vlanCheckApi";
import { portsIn, VlanConvertPage } from "./VlanConvertPage";

const CHECK = "/api/racks/vlan-abgleich";
const side = (untagged: string, tagged: string[] = []): VlanSide => ({
  untagged,
  via: "",
  tagged,
  more: 0,
  everything: false,
});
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
  vlan: 1,
  tagged: [],
  vlan_all: false,
  open_vlan: null,
  open_tagged: [],
  ...more,
});
const detail = {
  device: {
    id: 7,
    name: "switch-01",
    kind: "switch",
    kind_text: "Switch",
    active: true,
    model: "",
    units: 1,
    place: null,
    role: null,
    responsible: null,
    hints: [],
    can_edit: true,
  },
  site_ref: null,
  ports: [
    {
      id: 1,
      kind: "kupfer",
      kind_text: "Kupfer (RJ45)",
      prefix: "",
      side: "vorn",
      rows: 1,
      flow: "",
      plug: "",
      ports: [
        port(1),
        port(2),
        port(3),
        port(4, { vlan: null, open_vlan: 99, open_tagged: [98] }),
        port(5),
      ],
    },
  ],
  vlans: [{ id: 1, number: 20, name: "Clients", color: "blau", elsewhere: false }],
  photos: { vorn: null, hinten: null },
  addresses: [],
  stack: null,
  has_vlans: true,
  outdated: null,
} as unknown as DeviceDetail;

const off: Deviation = {
  id: 102,
  device_id: 7,
  device: "switch-01",
  port: "2",
  entered: side("20 Clients"),
  found: side("40"),
  read_port: "1/1/2",
  lag: "",
  value: "stand-2",
  since: null,
  problem: "",
  missing: [],
  changed: [],
  kept: null,
  held: true,
  can_edit: true,
};
const read = {
  id: 7,
  name: "switch-01",
  site: null,
  source: {
    id: 1,
    kind: "zabbix",
    name: "sw-1",
    state: "aktuell",
    read_at: "2026-12-30T17:00:00Z",
  },
  deviations: [off],
  offers: [],
  offer: 0,
  open: 1,
  hint: null,
  matching: [101, 103],
  unknown: [98, 99],
  unclear: [],
  auto: true,
  held: 1,
  origins: [
    { id: 102, mode: "fest", reason: "Umbau", by: "Ina Beispiel", by_oid: null, at: null },
    { id: 103, mode: "radius", reason: "", by: "Ina Beispiel", by_oid: null, at: null },
  ],
  fed: [101, 103, 104],
  asks_radius: [101],
  can_create: true,
  can_edit: true,
  can_convert: false,
  stack_members: [],
} as unknown as SwitchVlansDetail;

const history: NetHistory[] = [
  {
    at: "2026-12-30T17:00:00Z",
    read_from: "2026-12-30T11:00:00Z",
    action: "gelesen",
    changes: [
      { feld: "VLANs an Kupfer (RJ45)", vorher: "untagged 40 an 1", nachher: "untagged 20 an 1" },
    ],
    by: "",
    by_oid: null,
  },
  {
    at: "2026-12-29T10:00:00Z",
    action: "geaendert",
    changes: [
      { feld: "VLANs an Kupfer (RJ45)", vorher: "", nachher: "untagged 20 an 2" },
      { feld: "Herkunft der VLANs", vorher: "von Hand", nachher: "vom Switch; festgehalten: 2" },
    ],
    by: "Ina Beispiel",
    by_oid: null,
  },
];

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
const device = () =>
  serve({
    "GET /api/racks/geraete/7": detail,
    [`GET ${CHECK}/geraete/7`]: read,
    "GET /api/racks/geraete/7/verlauf": history,
    "GET /api/racks/anschluesse/101": { port_id: 101, stops: [], cable: null },
    "GET /api/racks/anschluesse/102": { port_id: 102, stops: [], cable: null },
  });

beforeEach(() => {
  window.history.replaceState(null, "", "/bestand/racks/geraete/7");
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

describe("Umgestellter Switch", () => {
  it("zeigt je Anschluss, woher seine VLANs kommen", async () => {
    device();
    render(<DevicePage id={7} />);
    expect(
      await screen.findByRole("button", {
        name: /^Kupfer \(RJ45\) 2 20, .*festgehalten, am Switch/,
      }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /VLAN vergibt RADIUS, frei/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /99 \(nicht angelegt\) untagged/ })).toBeTruthy();
    expect(
      screen.getByText("1 festgehaltener Anschluss ist am Switch anders eingestellt"),
    ).toBeTruthy();
    const cells = (name: string) =>
      within(screen.getByRole("button", { name }).closest("tr") as HTMLElement);
    expect(cells("Anschluss 1").getByText("vom Switch")).toBeTruthy();
    expect(cells("Anschluss 2").getByText("festgehalten")).toBeTruthy();
    expect(cells("Anschluss 3").getByText("vergibt RADIUS")).toBeTruthy();
    expect(cells("Anschluss 5").getByText("von Hand")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Ändern, Anschluss/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Anlegen, VLAN 99" })).toBeTruthy();
  });

  it("hält einen Anschluss fest und nennt die letzte Änderung", async () => {
    const sent = device();
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Anschluss 1" }));
    const bubble = within(await screen.findByRole("dialog"));
    expect(
      await bubble.findByText(/^Zuletzt geändert .*: untagged 40 → untagged 20$/),
    ).toBeTruthy();
    expect(bubble.queryByRole("button", { name: "VLANs eintragen" })).toBeNull();
    fireEvent.click(bubble.getByRole("button", { name: "Festhalten" }));
    const form = within(await screen.findByRole("dialog", { name: "Anschluss 1 festhalten" }));
    fireEvent.change(form.getByLabelText("Grund (freiwillig)"), { target: { value: "Uplink" } });
    fireEvent.click(form.getByRole("button", { name: "Festhalten" }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: `PUT ${CHECK}/geraete/7/herkunft`,
          body: { port_ids: [101], mode: "fest", reason: "Uplink" },
        },
      ]),
    );
  });

  it("fragt, bevor ein festgehaltener Anschluss wieder dem Switch folgt", async () => {
    const sent = device();
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Anschluss 2" }));
    const bubble = within(await screen.findByRole("dialog"));
    expect(bubble.getByRole("button", { name: "VLANs ändern" })).toBeTruthy();
    fireEvent.click(bubble.getByRole("button", { name: "Nicht mehr festhalten" }));
    const ask = within(await screen.findByRole("alertdialog"));
    expect(sent).toEqual([]);
    fireEvent.click(ask.getByRole("button", { name: "Nicht mehr festhalten" }));
    await waitFor(() => expect(sent[0]?.body).toMatchObject({ port_ids: [102], mode: "switch" }));
  });

  it("fragt nach RADIUS, wenn ein Anschluss oft wechselt", async () => {
    const sent = device();
    render(<DevicePage id={7} />);
    expect(await screen.findByText(/^Anschluss 1 hat in 7 Tagen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Nein" }));
    await waitFor(() =>
      expect(sent[0]?.body).toMatchObject({ port_ids: [101], mode: "kein_radius" }),
    );
  });

  it("klärt eine Abweichung mit drei Möglichkeiten", async () => {
    const sent = device();
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Klären, Anschluss 2" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^Abweichung/ }));
    expect(dialog.getByRole("heading", { name: "Was stimmt?" })).toBeTruthy();
    fireEvent.click(dialog.getByRole("radio", { name: /Muss nicht festgehalten werden/ }));
    fireEvent.click(await dialog.findByRole("button", { name: "Nicht mehr festhalten" }));
    await waitFor(() =>
      expect(sent[0]).toEqual({
        path: `POST ${CHECK}/anschluesse/102`,
        body: { action: "loslassen", value: "stand-2", reason: "" },
      }),
    );
  });

  it("zeigt im Verlauf Zeitspanne statt Person und nur den gewählten Anschluss", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7?reiter=verlauf&anschluss=101");
    device();
    render(<DevicePage id={7} />);
    expect(await screen.findByText("Nur Anschluss 1")).toBeTruthy();
    expect(screen.getByText("vom Switch gelesen")).toBeTruthy();
    expect(screen.queryByText("Ina Beispiel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Alle Anschlüsse zeigen" }));
    expect(await screen.findByText("Herkunft der VLANs")).toBeTruthy();
  });
});

describe("Verlauf", () => {
  it("fasst Gelesenes nie zusammen", () => {
    const [first] = history;
    const rows = first
      ? [first, { ...first, at: "2026-12-30T17:05:00Z", read_from: first.at }].reverse()
      : [];
    expect(entriesOf(rows, null).map((entry) => entry.since)).toEqual([
      "2026-12-30T17:00:00Z",
      "2026-12-30T11:00:00Z",
    ]);
  });
});

describe("Umstellen", () => {
  const names = ["1", "2", "3", "SFP 1", "SFP 2"].map((name, index) => ({ id: index + 1, name }));
  const entry: ConvertSwitch = {
    id: 7,
    name: "switch-01",
    place: "Technik, Rack A1",
    kind: "zabbix",
    state: "aktuell",
    read_at: "2026-12-30T17:00:00Z",
    ready: true,
    unclear: 0,
    value: "stand",
    same: 2,
    blank: 1,
    different: [
      { id: 1, name: "1", entered: side("20 Clients"), found: side("40"), kept: null },
      { id: 2, name: "2", entered: side("20 Clients"), found: side("40"), kept: "Umbau" },
    ],
    uplinks: [{ id: 4, name: "SFP 1", to: "switch-02, SFP 1" }],
    ports: names,
    held: [],
    radius: [],
  };

  it("liest Anschlüsse als Text", () => {
    expect([...portsIn("1-2, sfp 1–2", names).ids]).toEqual([1, 2, 4, 5]);
    expect(portsIn("2-9, x, 3-1", names).unknown).toEqual(["2-9", "x", "3-1"]);
    expect(portsIn("", names)).toEqual({ ids: new Set(), unknown: [] });
  });

  it("wählt vor, was bleiben soll, und stellt nach der Rückfrage um", async () => {
    window.history.replaceState(null, "", "/bestand/netz/vlans/umstellen?geraet=7");
    const other = { ...entry, id: 8, name: "switch-02", ready: false, kind: "" as const };
    const sent = serve({ [`GET ${CHECK}/umstellen`]: [entry, other] });
    render(<VlanConvertPage />);
    expect(
      (await screen.findByRole("checkbox", { name: "switch-01" })) as HTMLInputElement,
    ).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "switch-02" })).toHaveProperty("disabled", true);
    const choice = (name: string) =>
      within(screen.getByRole("group", { name: `switch-01, Anschluss ${name}` }))
        .getByRole("button", { name: "Festhalten" })
        .getAttribute("aria-pressed");
    expect([choice("1"), choice("2")]).toEqual(["false", "true"]);

    const field = screen.getByLabelText("Anschlüsse");
    fireEvent.change(field, { target: { value: "3, 9" } });
    expect(screen.getByText(/^Das gibt es am Switch nicht: 9\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "switch-01 umstellen" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.change(field, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "switch-01 umstellen" }));
    const ask = within(await screen.findByRole("alertdialog"));
    expect(ask.getByText(/An 1 Anschluss wird der Eintrag ersetzt/)).toBeTruthy();
    fireEvent.click(ask.getByRole("button", { name: "Umstellen" }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: `POST ${CHECK}/umstellen`,
          body: { switches: [{ id: 7, value: "stand", held: [2, 4], radius: [3] }] },
        },
      ]),
    );
  });
});
