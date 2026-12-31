import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceDetail, Port } from "./api";
import { DevicePage } from "./DevicePage";
import { DevicesPage } from "./DevicesPage";
import { VlanConvertPage } from "./VlanConvertPage";
import type { ConvertSwitch, DefaultVlan, SwitchVlansDetail, VlanSide } from "./vlanCheckApi";
import { sideText } from "./vlanSide";
import { overUplink, UplinkHint } from "./VlanUplink";

const CHECK = "/api/racks/vlan-abgleich";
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
const device = {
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
};
const detail = {
  device,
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
      ports: [port(1), port(2), port(3, { vlan: 2 })],
    },
  ],
  vlans: [
    { id: 1, number: 20, name: "Clients", color: "blau", elsewhere: false },
    { id: 2, number: 40, name: "Drucker", color: "gruen", elsewhere: false },
  ],
  photos: { vorn: null, hinten: null },
  addresses: [],
  stack: null,
  has_vlans: true,
  outdated: null,
} as unknown as DeviceDetail;
const clear: DefaultVlan = {
  state: "vlan1",
  reason: "",
  number: 20,
  vlan: "20 Clients",
  ways: [{ port: "Anschluss 2", to: "switch-02, SFP 2", vlan: "20 Clients" }],
  ports: [101, 102, 103],
};
const lost: DefaultVlan = {
  ...clear,
  state: "unklar",
  reason: "kabel",
  number: null,
  vlan: "",
  ways: [],
};
const reading = (uplink: DefaultVlan | null, more: Partial<SwitchVlansDetail> = {}) =>
  ({
    id: 7,
    name: "switch-01",
    site: null,
    source: null,
    deviations: [],
    offers: [],
    offer: 0,
    open: 0,
    hint: null,
    matching: [],
    unknown: [],
    unclear: [],
    auto: false,
    held: 0,
    origins: [],
    fed: [],
    asks_radius: [],
    can_create: true,
    can_edit: true,
    can_convert: false,
    stack_members: [],
    uplink,
    ...more,
  }) as unknown as SwitchVlansDetail;

function serve(answers: Record<string, unknown>, refused: readonly string[] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string) =>
      Promise.resolve(
        new Response(JSON.stringify(answers[input] ?? []), {
          status: refused.includes(input) ? 403 : 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
}
const page = (uplink: DefaultVlan | null) => {
  serve({
    "/api/racks/geraete/7": detail,
    [`${CHECK}/geraete/7`]: reading(uplink),
    [`${CHECK}/geraete/7/befehle`]: { problem: "Das Modell fehlt.", commands: null },
    "/api/racks/anschluesse/101": { port_id: 101, stops: [], cable: null },
    "/api/racks/anschluesse/103": { port_id: 103, stops: [], cable: null },
  });
  render(<DevicePage id={7} />);
};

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

describe("VLAN 1 über den Uplink am Switch", () => {
  it("sagt einmal oben, wo das VLAN noch nicht eingestellt ist", async () => {
    page(clear);
    expect(await screen.findByText("VLAN am Switch noch nicht eingestellt.")).toBeTruthy();
    expect(screen.getByText(/am anderen Ende \(switch-02, SFP 2\) untagged VLAN 20/)).toBeTruthy();
    expect(screen.getByText(/^Betrifft 3 Anschlüsse: 1.3\./)).toBeTruthy();
    expect(await screen.findByText("Das Modell fehlt.")).toBeTruthy();
    expect(screen.getByText(/gezeigt wird das VLAN hinter dem Uplink/)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Kupfer \(RJ45\) 1 20.*VLAN 1, über Uplink/ }),
    ).toBeTruthy();
    // Anschluss 3 steht von Hand in einem anderen VLAN: Das kommt nicht vom Uplink
    expect(screen.queryByRole("button", { name: /^Kupfer \(RJ45\) 3 .*über Uplink/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Anschluss 1" }));
    const bubble = within(await screen.findByRole("dialog"));
    expect(bubble.getByText("VLAN 1, über Uplink")).toBeTruthy();
    expect(
      bubble.getByText(/^Uplink Anschluss 2 steckt an switch-02, SFP 2, dort untagged/),
    ).toBeTruthy();
  });

  it("führt bei fehlendem Kabel zum Anschluss", async () => {
    page(lost);
    const box = within(
      await screen.findByRole("region", { name: "Uplink unklar: Es fehlt ein Kabel" }),
    );
    expect(screen.getAllByText("VLAN 1, Uplink unklar").length).toBeGreaterThan(0);
    expect(screen.queryByText(/hinter dem Uplink/)).toBeNull();
    fireEvent.click(box.getByRole("button", { name: /^Kabel eintragen/ }));
    expect(await screen.findByRole("dialog", { name: "switch-01, Anschluss 3" })).toBeTruthy();
  });

  it("nennt mehrere Wege, ohne zu raten; ohne Schreibrecht nur als Text", () => {
    const ports = [port(1), port(2)];
    const ways = [...clear.ways, { port: "Anschluss 1", to: "switch-03, 4", vlan: "30 Telefone" }];
    const hint = (uplink: DefaultVlan | null, more = {}) => (
      <UplinkHint read={reading(uplink, more)} ports={ports} onPort={() => undefined} />
    );
    const { container, rerender } = render(hint({ ...lost, reason: "wege", ways }));
    expect(screen.getByText(/Zwei Wege führen in verschiedene VLANs/)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    rerender(hint(lost, { can_edit: false }));
    expect(screen.getByText("Uplink unklar: Es fehlt ein Kabel.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Kabel eintragen/ })).toBeNull();
    rerender(hint({ ...lost, reason: "bereich" }));
    expect(screen.getByText(/gehört zu einem anderen Bereich/)).toBeTruthy();
    rerender(hint({ ...lost, reason: "stand" }));
    expect(screen.getByText(/am anderen Ende ist nicht bekannt/)).toBeTruthy();
    rerender(hint({ ...lost, reason: "firewall" }));
    expect(screen.getByText(/geht jetzt an eine Firewall/)).toBeTruthy();
    rerender(hint(null));
    expect(container.textContent).toBe("");
  });

  it("bietet die Befehle nur an, wer den Switch pflegt", () => {
    serve({});
    render(
      <UplinkHint
        read={reading(clear, { can_edit: false })}
        ports={[port(1)]}
        onPort={() => undefined}
      />,
    );
    expect(screen.getByText("VLAN am Switch noch nicht eingestellt.")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("erkennt den Anschluss auch mit einer Nummer ohne VLAN", () => {
    const open = port(1, { vlan: null, open_vlan: 20 });
    expect(overUplink(reading(clear), open, [])).toBe("vlan1");
    expect(overUplink(reading(clear), port(1, { vlan: null }), [])).toBeNull();
    expect(overUplink(reading(clear), port(9), detail.vlans)).toBeNull();
    expect(overUplink(null, open, [])).toBeNull();
    const side: VlanSide = {
      untagged: "1",
      via: "20 Clients",
      tagged: [],
      more: 0,
      everything: false,
    };
    expect(sideText(side)).toContain("1, über Uplink 20 Clients");
  });
});

describe("Rack-Geräte", () => {
  const rights = { areas: [], own_areas: [], departments: [], without_area: true };
  const entry = { ...device, area: null, department: null, linked: false, addresses: [] };
  const list = {
    ...rights,
    can_create: false,
    can_manage: false,
    roles: [],
    found_devices: 0,
    devices: [entry, { ...entry, id: 8, name: "switch-02" }],
  };
  const marks = [{ device_id: 7, state: "vlan1", ports: 3 }];

  it("kennzeichnet und filtert Switches mit VLAN 1 am Uplink", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete");
    serve({ "/api/racks/geraete": list, [`${CHECK}/uplinks`]: marks });
    render(<DevicesPage />);
    expect(await screen.findByText("VLAN 1 am Uplink: 3 Anschlüsse")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /VLAN noch nicht eingestellt/ }));
    expect(screen.queryByText("switch-02")).toBeNull();
    expect(screen.getByText("switch-01")).toBeTruthy();
  });

  it("zeigt die Liste auch ohne Recht auf das Netz", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete");
    serve({ "/api/racks/geraete": list }, [`${CHECK}/uplinks`]);
    render(<DevicesPage />);
    expect(await screen.findByText("switch-02")).toBeTruthy();
    expect(screen.queryByText(/am Uplink/)).toBeNull();
    expect(screen.queryByText(/noch nicht eingestellt/)).toBeNull();
  });
});

describe("Umstellen", () => {
  it("geht nicht, solange der Uplink unklar ist", async () => {
    window.history.replaceState(null, "", "/bestand/netz/vlans/umstellen?geraet=7");
    const entry: ConvertSwitch = {
      id: 7,
      name: "switch-01",
      place: "",
      kind: "zabbix",
      state: "aktuell",
      read_at: "2026-12-30T17:00:00Z",
      ready: false,
      unclear: 2,
      value: "stand",
      same: 0,
      blank: 0,
      different: [],
      uplinks: [],
      ports: [],
      held: [],
      radius: [],
    };
    serve({ [`${CHECK}/umstellen`]: [entry] });
    render(<VlanConvertPage />);
    expect(await screen.findByText(/^Uplink unklar: .* 2 Einträge bleiben/)).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "switch-01" })).toHaveProperty("disabled", true);
  });
});
