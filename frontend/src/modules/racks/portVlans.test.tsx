import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Device, DeviceDetail, Port, PortVlan } from "./api";
import { DevicePage } from "./DevicePage";
import { PortNet } from "./PortNet";
import { portSpan, sameVlans, tileParts, vlanUses, vlanWords } from "./portVlans";
import type { SwitchVlansDetail } from "./vlanCheckApi";

const vlan = (id: number, number: number, name: string): PortVlan => ({
  id,
  number,
  name,
  color: "petrol",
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
    line: "",
    lined: false,
    vlan: null,
    tagged: [],
    vlan_all: false,
    open_vlan: null,
    open_tagged: [],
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
  standing: null,
  uplink: "",
  area: null,
  role: null,
  responsible: null,
  hardware_id: null,
  linked: false,
  poe_gives: 0,
  free_ports: null,
  uncabled: false,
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
  plug: "" as const,
  ports,
});

const detail: DeviceDetail = {
  site_ref: null,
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
  outdated: null,
};

const way = {
  port_id: 101,
  stops: [],
  cable: null,
  can_connect: false,
  can_label: false,
  poe_hint: "",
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
              : /^\/api\/racks\/anschluesse\/\d+$/.test(input)
                ? way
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
    expect(vlanUses(ports).map((use) => portSpan(use.ports))).toEqual(["1-2", "3", "4"]);
    expect(portSpan([port(1), port(2), port(1, { name: "SFP 1" })])).toBe("1-2, SFP 1");
    expect(vlanWords(ports[0] as Port, vlans)).toBe("20 Clients untagged, tagged 30 Telefone");
    expect(vlanWords(ports[3] as Port, vlans)).toBe("alle VLANs tagged");
    expect(vlanWords(port(5), vlans)).toBe("");
    expect(tileParts(port(5, { vlan: 1, vlan_all: true }), vlans, null)).toEqual(["20", "alle"]);
    expect(tileParts(ports[0] as Port, vlans, 1)).toEqual(["U", ""]);
    expect(tileParts(ports[0] as Port, vlans, 3)).toEqual(["", ""]);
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
    expect(await screen.findByText(/^tagged \(T\) an 1-2, 4$/)).toBeTruthy();
    const tiles = () => screen.getAllByRole("button", { name: /Weg zeigen$/ });
    expect(tiles().filter((tile) => tile.dataset.vlan)).toHaveLength(3);
    expect(tiles().map((tile) => tile.textContent)).toEqual(["1 T", "2 T", "3 ", "4 T", "1 "]);
    // Die Liste zeigt nur seine Anschlüsse, bis man es wieder abwählt
    const table = screen.getByRole("table", { name: /^Liste der VLANs/ });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(screen.getByText("3 von 4 Anschlüssen mit 30 Telefone")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "30 Telefone", pressed: true }));
    expect(tiles().map((tile) => tile.textContent)).toEqual([
      "1 20 +1",
      "2 20 +1",
      "3 ",
      "4 alle",
      "1 ",
    ]);
    expect(within(table).getAllByRole("row")).toHaveLength(5);
  });

  it("zeigt die VLANs je Anschluss, je VLAN oder gleiche zusammen, mit Suche", async () => {
    const [first, ...others] = detail.ports[0]?.ports ?? [];
    const plugged = { ...(first as Port), connected: "switch-02, 24", label: "Verbindung" };
    serve({ ...detail, ports: [group(1, "kupfer", "", [plugged, ...others])] });
    render(<DevicePage id={7} />);
    const rows = () =>
      within(screen.getByRole("table", { name: /^Liste der VLANs/ })).getAllByRole("row");
    await screen.findByRole("table", { name: /^Liste der VLANs/ });
    expect(rows()).toHaveLength(5);
    expect(rows()[1]?.textContent).toContain("switch-02, 24");
    const search = screen.getByRole("searchbox", { name: "Suchen" });
    fireEvent.change(search, { target: { value: "verbindung" } });
    expect(rows()).toHaveLength(2);
    fireEvent.change(search, { target: { value: "telefone" } });
    expect(screen.getByText("2 von 4 Anschlüssen")).toBeTruthy();
    fireEvent.change(search, { target: { value: "gibt es nicht" } });
    expect(screen.getByText("Nichts gefunden.")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: "Je VLAN" }));
    expect(rows().map((row) => row.textContent)).toEqual([
      "VLANUntagged anTagged an",
      "20 Clients1-24",
      "30 Telefone–1-2, 4",
      "40 Gäste–4",
    ]);
    expect(window.location.search).toContain("ansicht=vlan");
    fireEvent.click(screen.getByRole("button", { name: "Gleiche zusammen" }));
    // Auch der Anschluss ohne VLAN: Zahl und Zeilen passen zusammen
    expect(rows()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Ändern, Anschluss 1-2" }));
    expect(await screen.findByRole("dialog", { name: "VLANs an 2 Anschlüssen" })).toBeTruthy();
  });

  it("zeigt die Liste auch, wenn nur „alle“ eingetragen ist", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    serve({
      ...detail,
      vlans: [],
      ports: [group(1, "kupfer", "", [port(1, { vlan_all: true }), port(2)])],
    });
    render(<DevicePage id={7} />);
    await screen.findByText("VLANs an diesem Switch");
    expect(screen.getByRole("button", { name: "Ändern, Anschluss 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Kupfer 1 alle, alle VLANs/ })).toBeTruthy();
  });

  it("wählt bei „Mehrere wählen“ auch über die Zeile der Liste", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    serve(detail);
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mehrere wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Anschluss 3" }));
    expect(window.location.search).not.toContain("anschluss");
    expect(screen.getByRole("region", { name: "Auswahl" }).textContent).toContain(
      "1 Anschluss ausgewählt",
    );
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
    expect(screen.queryByRole("list", { name: "VLAN hervorheben" })).toBeNull();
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
    unknown: [],
    open: 0,
    can_edit: true,
    can_link: true,
    deviations: [],
    offers: [],
    hint: null,
    stack_members: [] as number[],
    matching: [],
    can_create: true,
  };

  it("nennt Quelle und Stand und ordnet gelesene Anschlüsse von Hand zu", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    const sent = serve(detail, vlans, source);
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Geräteinfos" }));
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

  const side = (untagged: string) => ({
    untagged,
    via: "",
    tagged: [],
    more: 0,
    everything: false,
  });
  const deviation = (id: number, more = {}) => ({
    id: 100 + id,
    device_id: 7,
    device: "switch-01",
    port: String(id),
    entered: side("20 Clients"),
    found: side("40 Gäste"),
    read_port: `1/1/${id}`,
    lag: "",
    value: `stand-${id}`,
    since: null,
    problem: "",
    missing: [],
    kept: null,
    can_edit: true,
    ...more,
  });
  const fresh = {
    ...source,
    source: { ...source.source, state: "aktuell", read_at: "2026-12-28T08:00:00Z" },
    deviations: [
      deviation(1),
      deviation(2, {
        kept: { reason: "Umbau", by: "Ina Beispiel", by_oid: null, at: "2026-12-27T08:00:00Z" },
      }),
    ],
    matching: [103],
  };

  it("stellt offene Abweichungen ganz nach oben und klärt sie gleich dort", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    serve(detail, vlans, fresh);
    render(<DevicePage id={7} />);
    const panel = await screen.findByRole("region", {
      name: "An 1 Anschluss ist der Switch anders eingestellt als eingetragen",
    });
    expect(panel.textContent).toContain("Untagged: 40 Gäste");
    // Kachel und Zeile sind markiert, bewusst Gelassenes nicht
    const tiles = screen.getAllByRole("button", { name: /Weg zeigen$/ });
    expect(tiles.filter((tile) => tile.dataset.abweichung)).toHaveLength(1);
    expect(tiles[0]?.getAttribute("aria-label")).toContain("am Switch anders gelesen");
    const table = screen.getByRole("table", { name: /^Liste der VLANs/ });
    expect(within(table).getAllByText("1 zu klären")).toHaveLength(1);
    fireEvent.click(within(panel).getByRole("button", { name: "Klären, Anschluss 1" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Abweichung: switch-01, Anschluss 1",
    });
    expect(within(dialog).getByRole("radio", { name: /Das Gelesene/ })).toBeTruthy();
    expect(within(dialog).getByText("1 von 1")).toBeTruthy();
  });

  const offered = {
    ...fresh,
    deviations: [],
    matching: [],
    offers: [
      deviation(1, { entered: side("") }),
      deviation(3, {
        entered: side(""),
        found: { untagged: "60", via: "", tagged: ["20 Clients"], more: 2, everything: false },
        problem: "VLAN 60 ist noch nicht angelegt",
        missing: [60],
      }),
    ],
    offer: 2,
    hint: { ports: 2, devices: 1 },
  };

  it("zeigt Gelesenes gestrichelt, wo noch nichts steht, und übernimmt es am Anschluss", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    const plain = {
      ...detail,
      vlans: [],
      ports: detail.ports.map((group) => ({
        ...group,
        ports: group.ports.map((port) => ({ ...port, vlan: null, tagged: [], vlan_all: false })),
      })),
    };
    serve(plain, vlans, offered);
    render(<DevicePage id={7} />);
    expect(await screen.findByText(/An 2 Anschlüssen sind VLANs gelesen/)).toBeVisible();
    const tiles = screen.getAllByRole("button", { name: /noch nicht eingetragen.*Weg zeigen$/ });
    expect(tiles.map((tile) => tile.querySelector(".port-tile-read")?.textContent)).toEqual([
      "40",
      "60 +3",
    ]);
    expect(tiles.some((tile) => tile.dataset.abweichung)).toBe(false);
    expect(screen.getAllByText("nur gelesen")).toHaveLength(2);
    fireEvent.click(tiles[0] as HTMLElement);
    const bubble = await screen.findByText("Am Switch gelesen:");
    const box = bubble.closest(".hint-box") as HTMLElement;
    fireEvent.click(within(box).getByRole("button", { name: "Übernehmen" }));
    expect(await screen.findByText("Anschluss 1 hat jetzt seine VLANs.")).toBeVisible();
  });

  it("weist auf einen Stack hin, der hier als ein Gerät steht, und öffnet die Zuordnung", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7?reiter=verlauf");
    serve(detail, vlans, { ...fresh, stack_members: [1, 2] });
    render(<DevicePage id={7} />);
    const text = await screen.findByText(/Sieht nach einem Stack aus/);
    expect(text).toHaveTextContent("gemeldet sind die Mitglieder 1 und 2.");
    const hint = text.closest(".hint-box") as HTMLElement;
    fireEvent.click(within(hint).getByRole("button", { name: "Stack zuordnen" }));
    expect(await screen.findByRole("dialog", { name: "Stack für switch-01" })).toBeVisible();
  });

  it("sagt „stimmt überein“ oben nur, wenn etwas verglichen ist und nichts abweicht", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    const same = { ...fresh, deviations: [], open: 0, offer: 0, matching: [103] };
    const old = { ...same, source: { ...fresh.source, state: "veraltet" } };
    for (const [answer, texts] of [
      [same, ["stimmt überein"]],
      [{ ...same, matching: [], offer: 1 }, []],
      [{ ...same, deviations: [fresh.deviations[1]] }, []],
      [old, ["keine aktuellen Daten"]],
    ] as const) {
      serve(detail, vlans, answer);
      const view = render(<DevicePage id={7} />);
      const head = (await screen.findByText("VLANs am Switch gelesen")).parentElement;
      expect([...(head?.querySelectorAll(".pill") ?? [])].map((pill) => pill.textContent)).toEqual(
        texts,
      );
      view.unmount();
    }
  });

  it("vergisst die Abweichungen, wenn das Gerät kein Switch mehr ist", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7");
    const shown = { ...detail };
    serve(shown, vlans, fresh);
    render(<DevicePage id={7} />);
    const title = /ist der Switch anders eingestellt/;
    await screen.findByRole("region", { name: title });
    Object.assign(shown, { device: { ...device, kind: "server" }, has_vlans: false });
    fireEvent.click(screen.getByRole("button", { name: "Ändern, Anschluss 3" }));
    const dialog = await screen.findByRole("dialog", { name: "VLANs an Anschluss 3" });
    await within(dialog).findByRole("combobox", { name: "Untagged" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: title })).toBeNull());
  });

  it("sagt am Anschluss, ob der Switch dazu passt", () => {
    const show = (id: number) => {
      const [decide, take] = [vi.fn(), vi.fn()];
      const entry = detail.ports[0]?.ports.find((found) => found.id === id) as Port;
      const view = render(
        <PortNet
          port={entry}
          vlans={vlans}
          read={fresh as unknown as SwitchVlansDetail}
          busy={false}
          onDecide={decide}
          onTake={take}
        />,
      );
      return { text: view.container.textContent, decide, view };
    };
    const open = show(101);
    expect(open.text).toContain("Am Switch ist es anders: Untagged: 40 Gäste");
    fireEvent.click(screen.getByRole("button", { name: "Klären" }));
    expect(open.decide).toHaveBeenCalledWith(fresh.deviations[0]);
    open.view.unmount();
    const kept = show(102);
    expect(kept.text).toContain("Bewusst so gelassen: Umbau");
    expect(screen.getByRole("button", { name: "Ansehen" })).toBeTruthy();
    kept.view.unmount();
    const same = show(103);
    expect(same.text).toContain("stimmt überein");
    same.view.unmount();
    // Nichts zugeordnet gelesen: dann steht auch nicht da, dass es stimmt
    const unread = show(104);
    expect(unread.text).toBe("UntaggedkeinsTaggedalle VLANs");
  });
});
