import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Device, DeviceDetail, Port, PortVlan } from "./api";
import { DevicePage } from "./DevicePage";
import { portSpan, sameVlans, tileText, tileWords, vlanUses, vlanWords } from "./portVlans";

const vlan = (id: number, number: number, name: string): PortVlan => ({
  id,
  number,
  name,
  elsewhere: false,
});
const vlans = [vlan(1, 20, "Clients"), vlan(2, 30, "Telefone"), vlan(3, 40, "Gäste")];

function port(number: number, more: Partial<Port> = {}): Port {
  const prefix = more.name?.replace(/ ?\d+$/, "") ?? "";
  return {
    id: 100 + number + (prefix ? 100 : 0),
    number,
    name: String(number),
    label: "",
    poe: "",
    poe_standard: "",
    connected: "",
    run: null,
    access_point: "",
    vlan: null,
    tagged: [],
    vlan_all: false,
    ...more,
  };
}

const device: Device = {
  id: 7,
  name: "switch-01",
  kind: "switch",
  kind_text: "Switch",
  model: "Switch 4",
  units: 1,
  half_depth: false,
  place: null,
  area: null,
  role: null,
  responsible: null,
  hardware_id: null,
  linked: false,
  poe_gives: 0,
  poe_needs: 0,
  stack: null,
  hints: [],
  maintenance_until: null,
  can_edit: true,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "",
  updated_by_oid: null,
} as unknown as Device;

const group = (id: number, kind: string, prefix: string, ports: Port[]) => ({
  id,
  kind,
  kind_text: kind === "strom" ? "Strom" : "Kupfer",
  prefix,
  side: "vorn" as const,
  rows: 1,
  flow: "" as const,
  ports,
});

const detail: DeviceDetail = {
  device,
  active: true,
  serial: "",
  hardware: null,
  note: "",
  firmware: "",
  firmware_on: null,
  addresses: [],
  can_see_addresses: false,
  has_addresses: true,
  fields: [],
  ports: [
    group(1, "kupfer", "", [
      port(1, { vlan: 1, tagged: [2] }),
      port(2, { vlan: 1, tagged: [2] }),
      port(3),
      port(4, { vlan_all: true }),
    ]),
    group(2, "strom", "Netzteil", [port(1, { name: "Netzteil 1" })]),
  ],
  vlans,
  has_vlans: true,
  photos: { vorn: null, hinten: null },
  stack: null,
  stackable: true,
  syncs_room: false,
};

function serve(shown: DeviceDetail, choices: PortVlan[] = vlans, source: unknown = null) {
  const sent: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        sent.push({ path: input, body: JSON.parse(String(init.body)) });
      }
      const answer =
        input === "/api/racks/geraete/7"
          ? shown
          : input === "/api/racks/geraete/7/vlans" && !init?.method
            ? choices
            : input === "/api/racks/vlan-abgleich/geraete/7"
              ? source
              : [];
      return Promise.resolve(
        new Response(JSON.stringify(answer), {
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
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("VLANs an Anschlüssen", () => {
  it("fasst gleiche Anschlüsse zusammen und benennt sie kurz", () => {
    const ports = detail.ports[0]?.ports ?? [];
    expect(vlanUses(ports).map((use) => portSpan(use.ports))).toEqual(["1-2", "4"]);
    expect(portSpan([port(1), port(2), port(1, { name: "SFP 1" })])).toBe("1-2, SFP 1");
    expect(ports.map((entry) => tileText(entry, vlans))).toEqual(["20", "20", "", "alle"]);
    expect(vlanWords(ports[0] as Port, vlans)).toBe("VLAN 20 untagged, tagged 30");
    expect(vlanWords(ports[3] as Port, vlans)).toBe("alle VLANs");
    // Der Vorlesetext beginnt mit dem, was auf der Kachel steht
    expect(tileWords(ports[0] as Port, vlans)).toBe("20 als VLAN untagged, tagged 30");
    expect(tileWords(port(5, { vlan: 1, vlan_all: true }), vlans)).toBe(
      "alle VLANs, VLAN 20 untagged",
    );
    expect(tileWords(port(6, { tagged: [2] }), vlans)).toBe("tagged 30");
    expect(sameVlans(ports)).toBe(false);
    expect(sameVlans(ports.slice(0, 2))).toBe(true);
  });

  it("trägt dieselben VLANs an mehreren Anschlüssen ein", async () => {
    const sent = serve(detail);
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mehrere wählen" }));
    fireEvent.click(screen.getByRole("button", { name: /^Kupfer 1\b.*wählen$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Kupfer 3\b.*wählen$/ }));
    // An einem Stromanschluss gibt es keine
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /^Strom Netzteil 1/ }).disabled,
    ).toBe(true);
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(bar.textContent).toContain("2 Anschlüsse ausgewählt");
    fireEvent.click(within(bar).getByRole("button", { name: "VLANs eintragen" }));
    const dialog = await screen.findByRole("dialog", { name: "VLANs an 2 Anschlüssen" });
    await within(dialog).findByText(/heute unterschiedlich eingetragen/);
    // Untagged fällt bei tagged weg
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Untagged" }), {
      target: { value: "2" },
    });
    expect(within(dialog).queryByRole("checkbox", { name: "30 Telefone" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(within(dialog).getAllByText(/Wähl mindestens ein VLAN/).length).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "40 Gäste" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      path: "/api/racks/geraete/7/vlans",
      body: { port_ids: [101, 103], untagged: 2, tagged: [3], everything: false },
    });
    expect(await screen.findByText("Die VLANs an 2 Anschlüssen sind gespeichert.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Auswahl" })).toBeNull();
  });

  it("hebt ein VLAN hervor, auch wo alle durchlaufen", async () => {
    serve(detail);
    window.history.replaceState(null, "", "/bestand/racks/geraete/7?vlan=2");
    render(<DevicePage id={7} />);
    expect(await screen.findByText("An Anschluss 1-2, 4")).toBeTruthy();
    const marked = screen
      .getAllByRole("button", { name: /Weg zeigen$/ })
      .filter((tile) => tile.dataset.vlan);
    expect(marked).toHaveLength(3);
    const table = screen.getByRole("table", { name: "VLANs je Anschluss" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getAllByRole("link", { name: "20 Clients" })).toHaveLength(1);
  });

  it("zeigt ohne VLANs nichts dazu und ohne Recht auch keinen Knopf", async () => {
    const empty = {
      ...detail,
      vlans: [],
      ports: [group(1, "kupfer", "", [port(1), port(2)])],
    };
    serve(empty, []);
    const view = render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mehrere wählen" }));
    expect(screen.queryByText("VLANs an diesem Switch")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "VLAN hervorheben" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Kupfer 1\b.*wählen$/ }));
    fireEvent.click(screen.getByRole("button", { name: "VLANs eintragen" }));
    const dialog = await screen.findByRole("dialog", { name: "VLANs an Anschluss 1" });
    await within(dialog).findByText(/noch kein VLAN zur Auswahl/);
    expect(within(dialog).queryByRole("button", { name: "Speichern" })).toBeNull();
    view.unmount();

    serve({ ...empty, device: { ...device, can_edit: false } });
    render(<DevicePage id={7} />);
    await screen.findByText(/Klick einen Anschluss an/);
    expect(screen.queryByRole("button", { name: "Mehrere wählen" })).toBeNull();
  });

  it("warnt, bevor VLANs mit Anschlüssen oder der Art wegfallen", async () => {
    serve(detail);
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Anschlüsse ändern" }));
    const dialog = await screen.findByRole("dialog", { name: "Anschlüsse von switch-01" });
    expect(within(dialog).queryByText(/fallen damit/)).toBeNull();
    fireEvent.change(within(dialog).getAllByLabelText(/^Anzahl/)[0] as HTMLElement, {
      target: { value: "1" },
    });
    expect(within(dialog).getByText(/VLANs an 2 Anschlüssen fallen damit/)).toBeTruthy();
  });
});

describe("VLANs lesen aus", () => {
  const source = {
    id: 7,
    name: "switch-01",
    place: "",
    site: null,
    stack: null,
    source: {
      id: 1,
      kind: "fortigate",
      name: "sw-1",
      auto: true,
      stack: false,
      state: "unvollstaendig",
      read_at: null,
      note: "",
    },
    declined: false,
    suggestion: null,
    loose: [
      { name: "1/1/49", text: "tagged 20", usable: true },
      { name: "mgmt", text: "wird nicht unterstützt", usable: false },
    ],
    by_hand: { "1/1/50": 104 },
    offer: 0,
    offer_blocked: 0,
    missing: [],
    open: 0,
    can_edit: true,
    can_link: true,
  };

  it("nennt Quelle und Stand und ordnet gelesene Anschlüsse von Hand zu", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    const sent = serve(detail, vlans, source);
    render(<DevicePage id={7} />);
    expect(await screen.findByText(/sw-1 \(FortiGate\)/)).toBeTruthy();
    expect(screen.getByText(/nur ein Teil gelesen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Anschlüsse zuordnen" }));
    const dialog = await screen.findByRole("dialog", { name: "Gelesene Anschlüsse zuordnen" });
    expect(within(dialog).queryByRole("combobox", { name: "mgmt" })).toBeNull();
    // Der Anschluss wechselt seinen Partner: erst lösen, dann neu zuordnen
    fireEvent.change(within(dialog).getByRole("combobox", { name: "1/1/49" }), {
      target: { value: "104" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(await within(dialog).findAllByText(/zweimal gewählt/)).not.toHaveLength(0);
    fireEvent.change(within(dialog).getByRole("combobox", { name: "1/1/50" }), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((entry) => entry.body)).toEqual([
      { read_port: "1/1/50", port_id: null },
      { read_port: "1/1/49", port_id: 104 },
    ]);
  });

  it("bleibt unsichtbar, wo es nichts zu lesen gibt", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    serve(detail, vlans, { ...source, source: null, loose: [], by_hand: {}, can_link: false });
    render(<DevicePage id={7} />);
    await screen.findByText("VLANs an diesem Switch");
    expect(screen.queryByText("VLANs lesen aus")).toBeNull();
  });
});
