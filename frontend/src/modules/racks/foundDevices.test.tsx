import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seatsFor, type FoundData, type FoundDevice } from "./foundDevices";
import { DevicesPage } from "./DevicesPage";
import { FoundDevicesPage } from "./FoundDevicesPage";
import { NET } from "./topologyFixture";
import { TopologyPage } from "./TopologyPage";

const found = (values: Partial<FoundDevice>): FoundDevice => ({
  serial: "S148FP0000000011",
  name: "switch-11",
  kind: "switch",
  kind_text: "Switch",
  type: "S148FP",
  gate: "fw-core",
  read_at: "2026-12-29T08:00:00Z",
  old: false,
  known: null,
  ...values,
});
const DATA: FoundData = {
  devices: [
    found({}),
    found({ serial: "S148FP0000000012", name: "switch-12", old: true }),
    found({
      serial: "FGT70GTK00000005",
      name: "fw-standort-b",
      kind: "firewall",
      kind_text: "Firewall",
      type: "FortiGate 70G",
      gate: "",
    }),
    found({
      serial: "S124FP0000000007",
      name: "switch-07",
      type: "S124FP",
      known: { id: 21, name: "sw-7" },
    }),
  ],
  types: [
    {
      kind: "firewall",
      key: "FortiGate 70G",
      model_id: null,
      name: "FortiGate 70G",
      ports: 0,
      light: 0,
      ports_text: "",
    },
    {
      kind: "switch",
      key: "S148FP",
      model_id: 7,
      name: "FortiSwitch S148FP",
      ports: 52,
      light: 4,
      ports_text: "48 × Kupfer, 4 × LWL",
    },
  ],
};
const area = { id: 1, name: "Haustechnik" };
const room = {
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
const rack = { id: 11, name: "A1", room, units: 10, area, can_edit: true, devices: 1, used: 1 };
const RACKS = {
  areas: [area],
  own_areas: [area, { id: 2, name: "Netzwerk" }],
  departments: [],
  without_area: false,
  can_create: true,
  can_manage: false,
  racks: [rack],
  rooms: [room],
};
const SWITCH_MODEL = {
  id: 7,
  name: "Switch 48",
  kind: "switch",
  kind_text: "Switch",
  units: 1,
  half_depth: false,
  ports: [],
  ports_text: "52 Anschlüsse",
};
const seated = { id: 90, name: "server", unit: 1, units: 2, side: "vorn", half_depth: false };

let sent: { url: string; body: unknown }[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: { ids: [1, 2] } };

function serve(data: unknown = DATA, racks: unknown = RACKS, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const json = (body: unknown, code = 200) =>
        new Response(JSON.stringify(body), { status: code });
      if (init?.method === "POST") {
        sent.push({ url, body: JSON.parse(String(init.body)) });
        return json(answer.body, answer.status);
      }
      if (url.endsWith("/gefunden")) {
        return json(data, status);
      }
      if (url.endsWith("/modelle")) {
        return json({ models: [SWITCH_MODEL], roles: [], kinds: [], fields: [] });
      }
      return json(
        url.includes("/raum") ? { racks: [{ rack, devices: [seated], upright: [] }] } : racks,
      );
    }),
  );
}
const open = async (data: unknown = DATA, racks: unknown = RACKS) => {
  serve(data, racks);
  render(<FoundDevicesPage />);
  await screen.findByRole("heading", { name: /^Gefundene Geräte/ });
};
const choose = async (...names: string[]) => {
  for (const name of names) {
    fireEvent.click(await screen.findByRole("checkbox", { name: `${name} auswählen` }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));
  await screen.findByText("Namen");
  return within(screen.getByRole("dialog", { name: "Gefundene Geräte anlegen" }));
};
const submit = (dialog: ReturnType<typeof within>, name: RegExp) =>
  fireEvent.click(dialog.getByRole("button", { name }));

beforeEach(() => {
  sent = [];
  answer = { status: 200, body: { ids: [1, 2] } };
  window.localStorage.clear();
  window.history.replaceState(null, "", "/bestand/racks/geraete/gefunden");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Plätze für mehrere Geräte", () => {
  const size = { units: 1, half_depth: false };
  const inside = [seated] as unknown as Parameters<typeof seatsFor>[1];

  it("verteilt der Reihe nach und lässt eingetragene stehen", () => {
    const seats = seatsFor(10, inside, "vorn", [
      { size, wanted: null },
      { size, wanted: 3 },
      { size, wanted: null },
      { size: null, wanted: null },
    ]);
    expect(seats).toEqual([
      { unit: 4, free: true },
      { unit: 3, free: true },
      { unit: 5, free: true },
      { unit: null, free: false },
    ]);
  });

  it("meldet belegte und fehlende Plätze", () => {
    const seats = seatsFor(3, inside, "vorn", [
      { size, wanted: 1 },
      { size, wanted: null },
      { size, wanted: null },
    ]);
    expect(seats.map(({ unit, free }) => [unit, free])).toEqual([
      [1, false],
      [3, true],
      [null, false],
    ]);
  });
});

describe("Gefundene Geräte", () => {
  it("zeigt, was fehlt, und lässt vorhandene nicht noch einmal anlegen", async () => {
    await open();
    const row = (await screen.findByText("switch-12")).closest("tr")!;
    expect(row).toHaveTextContent("S148FP0000000012");
    expect(row).toHaveTextContent("nicht mehr aktuell");
    expect(screen.queryByRole("checkbox", { name: "switch-07 auswählen" })).toBeNull();
    expect(screen.getByRole("link", { name: "switch-07" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/21",
    );
    expect(screen.getByText("Vermutlich schon „sw-7“")).toBeVisible();
    expect(screen.getByText(/^1 Gerät gibt es vermutlich schon/)).toBeVisible();
    expect(screen.getByRole("link", { name: /Infrastruktur/ })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete",
    );
  });

  it("legt Switches mit dem bekannten Modell in ein Rack", async () => {
    await open();
    const dialog = await choose("switch-11", "switch-12");
    // Das Modell steht schon fest, die Firewall ist nicht gewählt
    expect(dialog.getByRole("radio", { name: /^Switch 48/ })).toBeChecked();
    expect(dialog.queryByText(/FortiGate 70G/)).toBeNull();
    fireEvent.click(dialog.getByRole("radio", { name: /^Rack A1/ }));
    await waitFor(() =>
      expect(dialog.getByLabelText("Unterste Höheneinheit von switch-11")).toHaveValue("3"),
    );
    // Der Bereich folgt dem Rack
    expect(dialog.getByRole("radio", { name: /^Haustechnik/ })).toBeChecked();
    const second = dialog.getByLabelText("Unterste Höheneinheit von switch-12");
    expect(second).toHaveValue("4");
    fireEvent.change(second, { target: { value: "3" } });
    // Eingetragenes geht vor, das andere rückt weiter
    expect(dialog.getByLabelText("Unterste Höheneinheit von switch-11")).toHaveValue("4");
    fireEvent.change(second, { target: { value: "2" } });
    submit(dialog, /^2 Geräte anlegen/);
    expect(dialog.getAllByText("Dort ist kein Platz.").length).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    fireEvent.change(second, { target: { value: "7,5" } });
    submit(dialog, /^2 Geräte anlegen/);
    expect(await screen.findByText("2 Geräte sind angelegt.")).toBeVisible();
    expect(sent).toEqual([
      {
        url: "/api/racks/gefunden",
        body: {
          area_id: 1,
          department_id: null,
          rack_id: 11,
          room_id: null,
          side: "vorn",
          types: [{ kind: "switch", key: "S148FP", model_id: 7, new_model: null }],
          devices: [
            { serial: "S148FP0000000011", name: "switch-11", unit: 3 },
            { serial: "S148FP0000000012", name: "switch-12", unit: 7.5 },
          ],
        },
      },
    ]);
    expect(screen.queryByRole("region", { name: "Auswahl" })).toBeNull();
  });

  it("geht ohne Raum und Rack, mit neuem Modell", async () => {
    await open(DATA, { ...RACKS, racks: [], rooms: [] });
    const dialog = await choose("switch-11", "fw-standort-b");
    expect(dialog.queryByText(/^Rack A1/)).toBeNull();
    expect(dialog.getByText(/leg die Geräte trotzdem an/)).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "neues Modell" }));
    // Ohne vorhandenes Modell für Firewalls steht gleich das neue da
    expect(dialog.getAllByLabelText(/^Name des Modells/)).toHaveLength(2);
    expect(dialog.getByText(/hat die FortiGate nicht gemeldet/)).toBeVisible();
    const light = dialog.getByLabelText(/^Davon LWL-Anschlüsse/);
    expect(light).toHaveValue("4");
    fireEvent.change(light, { target: { value: "53" } });
    fireEvent.change(dialog.getByLabelText("Name von switch-11"), { target: { value: " " } });
    submit(dialog, /^2 Geräte anlegen/);
    for (const text of [
      "Trag eine Zahl von 0 bis 52 ein.",
      "Gib dem Gerät einen Namen.",
      "Wähl einen deiner Bereiche.",
    ]) {
      expect(dialog.getAllByText(text, { exact: false }).length).toBeGreaterThan(0);
    }
    fireEvent.change(light, { target: { value: "2" } });
    fireEvent.change(dialog.getByLabelText("Name von switch-11"), {
      target: { value: "FW-Standort-B" },
    });
    submit(dialog, /^2 Geräte anlegen/);
    expect(dialog.getAllByText(/hat schon ein anderes Gerät/).length).toBeGreaterThan(0);
    fireEvent.change(dialog.getByLabelText("Name von switch-11"), { target: { value: "sw-b" } });
    fireEvent.click(dialog.getByRole("radio", { name: /^Netzwerk/ }));
    answer = { status: 409, body: { detail: "Ein Modell mit diesem Namen gibt es schon." } };
    submit(dialog, /^2 Geräte anlegen/);
    expect(await dialog.findByText("Ein Modell mit diesem Namen gibt es schon.")).toBeVisible();
    expect(sent.at(-1)!.body).toMatchObject({
      area_id: 2,
      rack_id: null,
      types: [
        { key: "FortiGate 70G", new_model: { name: "FortiGate 70G", units: 1, light: 0 } },
        { key: "S148FP", new_model: { name: "FortiSwitch S148FP", units: 1, light: 2 } },
      ],
      devices: [
        { name: "fw-standort-b", unit: null },
        { name: "sw-b", unit: null },
      ],
    });
  });

  it("exportiert alle und die Auswahl", async () => {
    answer = { status: 500, body: {} };
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /Excel-Export/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "switch-12 auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Auswahl exportieren" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map(({ body }) => body)).toEqual([
      { serials: null },
      { serials: ["S148FP0000000012"] },
    ]);
    expect(await screen.findByRole("alert")).toBeVisible();
  });

  it("sagt, wenn nichts fehlt oder das Recht fehlt", async () => {
    await open({ devices: [], types: [] });
    expect(await screen.findByText(/^Hier fehlt nichts/)).toBeVisible();
    cleanup();
    serve({ detail: "Keine Berechtigung." }, RACKS, 403);
    render(<FoundDevicesPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Keine Berechtigung.");
  });
});

describe("Hinweise auf gefundene Geräte", () => {
  const target = "/bestand/racks/geraete/gefunden";
  const answers = (data: unknown) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (url: string) =>
          new Response(JSON.stringify(url.endsWith("/vlan-abgleich/uplinks") ? [] : data)),
      ),
    );

  it("stehen bei den Rack-Geräten, nur wenn es welche gibt", async () => {
    const list = { ...RACKS, can_create: false, roles: [], devices: [] };
    answers({ ...list, found_devices: 3 });
    render(<DevicesPage />);
    const note = await screen.findByText(/3 gefundene Geräte sind noch nicht eingetragen/);
    expect(within(note).getByRole("link", { name: "Ansehen" })).toHaveAttribute("href", target);
    cleanup();
    answers({ ...list, found_devices: 0 });
    render(<DevicesPage />);
    await screen.findByText(/noch kein Gerät eingetragen/);
    expect(screen.queryByText(/gefundene/)).toBeNull();
  });

  it("stehen im Netzplan, auch wenn er noch leer ist", async () => {
    window.history.replaceState(null, "", "/bestand/racks/topologie?darstellung=liste");
    answers({ ...NET, unplaced: 2, missing: 1 });
    render(<TopologyPage />);
    expect(await screen.findByText(/^1 Gerät aus dem IT-Monitoring fehlt/)).toBeVisible();
    // Sagt dasselbe noch einmal
    expect(screen.queryByText(/melden Nachbarn, gehören aber/)).toBeNull();
    cleanup();
    answers({ ...NET, units: [], links: [], issues: [], missing: 4 });
    render(<TopologyPage />);
    expect(await screen.findByText(/^4 Geräte aus dem IT-Monitoring fehlen/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Gefundene Geräte ansehen" })).toHaveAttribute(
      "href",
      target,
    );
  });
});
