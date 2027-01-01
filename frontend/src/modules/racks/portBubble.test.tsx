import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceDetail, Port, Way, WayStop } from "./api";
import { DevicePage } from "./DevicePage";

const room = { id: 5, name: "0.01", kind: "serverraum" } as unknown as WayStop["room"];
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
  vlan: null,
  tagged: [],
  vlan_all: false,
  open_vlan: null,
  open_tagged: [],
  ...more,
});
const stop = (id: number, device: string, name: string): WayStop => ({
  port_id: id,
  port: name,
  label: "",
  device_id: id,
  device,
  kind_text: "Switch",
  patch: false,
  poe: "",
  poe_standard: "",
  place: "Rack A1, HE 5",
  room,
  via: null,
  access_point: null,
});
const vlan = { id: 1, number: 20, name: "Clients", color: "blau" } as DeviceDetail["vlans"][number];
const detail = {
  device: {
    id: 7,
    name: "sw-1",
    kind: "switch",
    kind_text: "Switch",
    active: true,
    model: "",
    role: null,
    units: 1,
    half_depth: false,
    place: { rack_id: 11, rack: "A1", unit: 2, side: "vorn", edge: "", room },
    maintenance_until: null,
    linked: false,
    hints: [],
    poe_gives: 0,
    free_ports: null,
    uncabled: false,
    poe_needs: 0,
    stack: null,
    can_edit: true,
  },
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
    {
      id: 1,
      kind: "kupfer",
      kind_text: "Kupfer",
      prefix: "",
      side: "vorn",
      rows: 2,
      flow: "",
      ports: [port(1, { connected: "srv-1, NIC 1", label: "Uplink", vlan: 1 }), port(2), port(3)],
    },
  ],
  vlans: [vlan],
  has_vlans: true,
  photos: { vorn: null, hinten: null },
  stack: null,
  stackable: false,
  syncs_room: false,
} as unknown as DeviceDetail;
const used: Way = {
  port_id: 101,
  port: "1",
  label: "Uplink",
  kind: "kupfer",
  kind_text: "Kupfer",
  device_id: 7,
  device: "sw-1",
  can_label: true,
  cable: {
    id: 9,
    label: "CU-0001",
    fiber: "",
    other: "srv-1, NIC 1",
    can_edit: true,
    can_rename: true,
    cassette: null,
  },
  stops: [stop(101, "sw-1", "1"), stop(300, "srv-1", "NIC 1")],
  open_ends: [],
  can_connect: true,
  cut: false,
  poe_hint: "",
  line: null,
  supply: null,
  reach: null,
};
const free: Way = {
  ...used,
  port_id: 102,
  port: "2",
  label: "",
  cable: null,
  stops: [stop(102, "sw-1", "2")],
};

function serve(more: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const answers: Record<string, unknown> = {
    "GET /api/racks/geraete/7": detail,
    "GET /api/racks/vlan-abgleich/geraete/7": null,
    "GET /api/racks/anschluesse/101": used,
    "GET /api/racks/anschluesse/102": free,
    "DELETE /api/racks/kabel/9": { deleted: true },
    ...more,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${input}`;
      calls.push(key);
      const known = key in answers;
      return Promise.resolve(
        new Response(JSON.stringify(known ? answers[key] : []), {
          status: known || !input.includes("/anschluesse/") ? 200 : 404,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}

const tile = (number: number) =>
  screen.findByRole("button", { name: new RegExp(`^Kupfer ${number}\\b.*Weg zeigen$`) });
const bubble = (number: number) =>
  screen.findByRole("dialog", { name: `sw-1, Anschluss ${number}` });
let phone = false;
const scrolled = vi.fn();

beforeEach(() => {
  phone = false;
  scrolled.mockClear();
  Element.prototype.scrollIntoView = scrolled;
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: phone,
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

describe("Blase am Anschluss", () => {
  it("zeigt Ziel, Kabel und VLANs, ohne die Seite zu bewegen, und wandert mit", async () => {
    serve();
    render(<DevicePage id={7} />);
    fireEvent.click(await tile(1));
    const first = await bubble(1);
    expect(within(first).getByRole("heading")).toHaveTextContent("Anschluss 1 · Uplink");
    expect(await within(first).findByText("Kabel CU-0001")).toBeInTheDocument();
    expect(within(first).getByText("srv-1, NIC 1")).toBeInTheDocument();
    expect(within(first).getByText(/Clients/)).toBeInTheDocument();
    expect(within(first).queryByRole("button", { name: "Verbinden" })).toBeNull();
    await waitFor(() => expect(within(first).getByRole("heading")).toHaveFocus());

    const next = await tile(2);
    fireEvent.pointerDown(next);
    fireEvent.click(next);
    const second = await bubble(2);
    expect(screen.queryByRole("dialog", { name: "sw-1, Anschluss 1" })).toBeNull();
    expect(await within(second).findByRole("button", { name: "Verbinden" })).toBeInTheDocument();
    expect(within(second).queryByRole("button", { name: "Kabel trennen" })).toBeNull();
    expect(within(second).queryByRole("button", { name: "Ganzer Weg" })).toBeNull();
    // Derselbe Anschluss noch einmal: wieder zu
    fireEvent.click(await tile(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.search).toBe("");
    expect(scrolled).not.toHaveBeenCalled();
  });

  const offer = {
    key: "k1",
    token: "t",
    a: "sw-1, Anschluss 2",
    b: "sw-lager, Anschluss 11",
    a_link: { device_id: 7, port_id: 102 },
    b_link: { device_id: 8, port_id: 811 },
    state: "geht",
    problem: "",
  };
  const FOUND = "GET /api/racks/topologie/kabel?device_id=7";

  it("trägt am freien Anschluss das Kabel ein, das der Switch sieht", async () => {
    const calls = serve({ [FOUND]: [offer], "POST /api/racks/topologie/kabel": { count: 1 } });
    render(<DevicePage id={7} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Kupfer 2, noch kein Kabel, der Switch sieht sw-lager, Anschluss 11, Weg zeigen",
      }),
    );
    const open = await bubble(2);
    expect(await within(open).findByText("Noch kein Kabel eingetragen.")).toBeInTheDocument();
    expect(within(open).getByText(/^Der Switch sieht hier/)).toHaveTextContent(
      "Der Switch sieht hier sw-lager, Anschluss 11, im selben Raum.",
    );
    expect(within(open).getByRole("button", { name: "Anders verbinden" })).toBeInTheDocument();
    fireEvent.click(within(open).getByRole("button", { name: "Kabel eintragen" }));
    expect(
      await screen.findByText("Das Kabel zu sw-lager, Anschluss 11 ist eingetragen."),
    ).toBeInTheDocument();
    expect(calls).toContain("POST /api/racks/topologie/kabel");
  });

  it("nennt nur den Grund, wenn sich das Gesehene nicht eintragen lässt", async () => {
    serve({
      [FOUND]: [{ ...offer, state: "raum", problem: "Das Gerät steht in einem anderen Raum." }],
    });
    render(<DevicePage id={7} />);
    fireEvent.click(await tile(2));
    const open = await bubble(2);
    expect(await within(open).findByText(/anderen Raum/)).toBeInTheDocument();
    expect(within(open).getByRole("button", { name: "Verbinden" })).toBeInTheDocument();
    expect(within(open).queryByRole("button", { name: "Kabel eintragen" })).toBeNull();
  });

  it("schließt mit Esc und beim Klick daneben, der Fokus geht zur Kachel zurück", async () => {
    serve();
    render(<DevicePage id={7} />);
    fireEvent.click(await tile(1));
    await bubble(1);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await tile(1)).toHaveFocus();
    fireEvent.click(await tile(1));
    fireEvent.pointerDown(within(await bubble(1)).getByRole("heading"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("heading", { level: 1 }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("öffnet auch aus der Liste der VLANs", async () => {
    serve();
    render(<DevicePage id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Anschluss 1" }));
    await bubble(1);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Anschluss 1" })).toHaveFocus();
  });

  it("zeigt den ganzen Weg als Blatt", async () => {
    serve();
    render(<DevicePage id={7} />);
    fireEvent.click(await tile(1));
    fireEvent.click(await within(await bubble(1)).findByRole("button", { name: "Ganzer Weg" }));
    const sheet = await screen.findByRole("dialog", { name: "Ganzer Weg" });
    expect(await within(sheet).findByText(/^Von sw-1, Anschluss 1 bis/)).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Weg ausblenden" })).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    // Nur das Blatt geht zu, die Blase bleibt
    expect(screen.queryByRole("dialog", { name: "Ganzer Weg" })).toBeNull();
    expect(await bubble(1)).toBeInTheDocument();
  });

  it("trennt nach Rückfrage und lässt die Blase offen", async () => {
    const calls = serve();
    render(<DevicePage id={7} />);
    fireEvent.click(await tile(1));
    fireEvent.click(await within(await bubble(1)).findByRole("button", { name: "Kabel trennen" }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask).toHaveTextContent("CU-0001 zwischen sw-1, Anschluss 1 und srv-1, NIC 1");
    expect(calls).not.toContain("DELETE /api/racks/kabel/9");
    fireEvent.click(within(ask).getByRole("button", { name: "Kabel trennen" }));
    expect(await screen.findByText("Das Kabel ist getrennt.")).toBeInTheDocument();
    expect(await bubble(1)).toBeInTheDocument();
  });

  it("bietet nur an, was der Server erlaubt", async () => {
    serve({
      "GET /api/racks/geraete/7": { ...detail, device: { ...detail.device, can_edit: false } },
      "GET /api/racks/anschluesse/101": {
        ...used,
        can_label: false,
        can_connect: false,
        cable: { ...used.cable, can_edit: false },
      },
      "GET /api/racks/anschluesse/102": { ...free, stops: [{ ...free.stops[0], room: null }] },
    });
    render(<DevicePage id={7} />);
    fireEvent.click(await tile(1));
    const first = await bubble(1);
    await within(first).findByRole("button", { name: "Ganzer Weg" });
    const names = within(first)
      .getAllByRole("button")
      .map((button) => button.textContent || button.getAttribute("aria-label"));
    expect(names).toEqual(["Schließen", "Ganzer Weg"]);
    fireEvent.click(await tile(2));
    expect(await within(await bubble(2)).findByText(/hat noch keinen Platz/)).toBeInTheDocument();
    expect(within(await bubble(2)).queryByRole("button", { name: "Verbinden" })).toBeNull();
    fireEvent.click(await tile(3));
    expect(await within(await bubble(3)).findByRole("alert")).toHaveTextContent(
      "Diesen Anschluss gibt es nicht mehr.",
    );
  });

  it("holt die Kachel ins Bild, wenn man über einen Link kommt", async () => {
    window.history.replaceState(null, "", "/bestand/racks/geraete/7?anschluss=101");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 5000, 36, 32),
    );
    serve();
    render(<DevicePage id={7} />);
    await bubble(1);
    expect(scrolled).toHaveBeenCalledWith({ block: "center" });
    vi.restoreAllMocks();
  });

  it("ist am Handy ein Blatt von unten", async () => {
    phone = true;
    serve();
    render(<DevicePage id={7} />);
    fireEvent.click(await tile(1));
    const sheet = await bubble(1);
    expect(sheet).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Anschlüsse auf dem Foto", () => {
  const layout = [
    {
      prefix: "",
      holes: [
        [0.1, 0.2, 0.05, 0.3],
        [0.1, 0.6, 0.05, 0.3],
        [0.2, 0.2, 0.05, 0.3],
      ],
    },
    // Diese Gruppe hat das Gerät nicht
    { prefix: "SFP", holes: [[0.8, 0.2, 0.05, 0.3]] },
  ];
  const withPhoto = {
    ...detail,
    photos: { vorn: { url: "/foto", width: 1600, height: 160, layout }, hinten: null },
  };
  const spot = (id: number) => document.querySelector(`[data-port-bild="${id}"]`)!;

  it("öffnet die Blase am Foto, ein zweiter Klick schließt sie", async () => {
    serve({ "GET /api/racks/geraete/7": withPhoto });
    render(<DevicePage id={7} />);
    await tile(1);
    expect(document.querySelectorAll(".photo-spot")).toHaveLength(3);
    expect(spot(101)).toHaveAttribute("title", "Kupfer 1, verbunden mit srv-1, NIC 1");
    fireEvent.click(spot(102));
    expect(await bubble(2)).toBeInTheDocument();
    expect(spot(102)).toHaveAttribute("data-gewaehlt");
    // Esc führt zur Kachel: Auf dem Foto gibt es nichts zu fokussieren
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await tile(2)).toHaveFocus();
    fireEvent.click(spot(102));
    await bubble(2);
    fireEvent.click(spot(102));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("steht an der Kachel, wenn der Anschluss auf dem Foto fehlt", async () => {
    const photo = {
      ...withPhoto.photos.vorn,
      layout: [{ prefix: "", holes: [[0.1, 0.2, 0.05, 0.3]] }],
    };
    serve({ "GET /api/racks/geraete/7": { ...withPhoto, photos: { vorn: photo, hinten: null } } });
    render(<DevicePage id={7} />);
    await tile(1);
    fireEvent.click(spot(101));
    await bubble(1);
    fireEvent.keyDown(document, { key: "Escape" });
    act(() => {
      window.history.pushState(null, "", "/bestand/racks/geraete/7?anschluss=102");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await bubble(2)).toBeVisible();
    window.history.replaceState(null, "", "/");
  });

  it("hebt denselben Anschluss oben und unten hervor, mit der Maus und mit der Tastatur", async () => {
    serve({ "GET /api/racks/geraete/7": withPhoto });
    render(<DevicePage id={7} />);
    const second = await tile(2);
    fireEvent.mouseEnter(second);
    expect(spot(102)).toHaveAttribute("data-gezeigt");
    fireEvent.mouseLeave(second);
    expect(spot(102)).not.toHaveAttribute("data-gezeigt");
    fireEvent.mouseEnter(spot(103));
    expect(await tile(3)).toHaveAttribute("data-gezeigt");
    fireEvent.mouseLeave(spot(103));
    act(() => second.focus());
    expect(spot(102)).toHaveAttribute("data-gezeigt");
    act(() => second.blur());
    expect(document.querySelector("[data-gezeigt]")).toBeNull();
  });

  it("sagt, welche Anschlüsse auf dem Foto fehlen und warum", async () => {
    const show = async (photo: object) => {
      const vorn = { ...withPhoto.photos.vorn, ...photo };
      serve({ "GET /api/racks/geraete/7": { ...withPhoto, photos: { vorn, hinten: null } } });
      const view = render(<DevicePage id={7} />);
      await tile(1);
      const text = screen.queryByText(/^Nicht auf dem Foto markiert/)?.textContent;
      view.unmount();
      return text;
    };
    expect(await show({ layout: layout.slice(1), unused: true })).toMatch(
      /Kupfer.* Am Modell heißen sie anders/,
    );
    expect(await show({ layout: layout.slice(1), unused: false })).toMatch(/nicht eingezeichnet/);
    // Vollständig, oder das Foto ist nur ein Bild
    expect(await show({ layout: layout.slice(0, 1), unused: false })).toBeUndefined();
    expect(await show({ layout: [], unused: false })).toBeUndefined();
  });

  it("wählt bei „Mehrere wählen“ auch auf dem Foto, am Handy nur über die Kacheln", async () => {
    serve({ "GET /api/racks/geraete/7": withPhoto });
    const view = render(<DevicePage id={7} />);
    await tile(1);
    fireEvent.click(screen.getByRole("button", { name: "Mehrere wählen" }));
    fireEvent.click(spot(103));
    expect(spot(103)).toHaveAttribute("data-gewaehlt");
    expect(screen.queryByRole("dialog")).toBeNull();
    view.unmount();
    phone = true;
    render(<DevicePage id={7} />);
    await tile(1);
    expect(document.querySelector(".photo-spot")).toBeNull();
  });
});
