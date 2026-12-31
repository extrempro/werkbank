import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  devicePath,
  movedRunPath,
  parseRunPath,
  type Cable,
  type CableEnd,
  type DeviceDetail,
  type FreePorts,
  type Panel,
  type PortGroup,
  type Run,
  type RunDetail,
  type TechRoom,
  type Way,
  type WayStop,
} from "./api";
import { firstFree, freeRuns, lineOf } from "./layout";
import { portTitle } from "./parts";
import { POE_WAY_OUT } from "./poe";
import { RunPage } from "./RunPage";
import { CablesPage } from "./CablesPage";
import { nextName } from "./RunsTab";
import { WayPanel } from "./WayPanel";
import { byRoom } from "./WayStations";

const room: TechRoom = {
  id: 5,
  name: "0.01",
  description: "",
  kind: "serverraum",
  floor_id: 3,
  floor: "UG",
  section: "Gebäude A",
  site_id: 7,
  site: "Standort A, Beispielstadt",
};
const closet: TechRoom = { ...room, id: 6, name: "1.02", kind: "verteiler", floor: "1. OG" };
const stop = (id: number, device: string, more: Partial<WayStop> = {}): WayStop => ({
  port_id: id,
  port: String(id),
  label: "",
  device_id: id * 10,
  device,
  kind_text: "Switch",
  patch: device.startsWith("PF"),
  poe: "",
  poe_standard: "",
  place: "Rack A1, HE 5",
  room,
  via: null,
  access_point: null,
  ...more,
});
const cable = (name: string) => ({
  type: "kabel" as const,
  id: 1,
  name,
  no: null,
  kind: "lwl",
  cassette: null,
});
const stops = [
  stop(1, "SW-1"),
  stop(2, "PF-1", { via: cable("L-001") }),
  stop(3, "PF-2", {
    room: closet,
    label: "Reserve",
    via: { type: "strecke", id: 9, name: "S1", no: 4, kind: "lwl", cassette: null },
  }),
];
const way: Way = {
  port_id: 1,
  port: "1",
  label: "",
  kind: "lwl",
  kind_text: "LWL",
  device_id: 10,
  device: "SW-1",
  can_label: true,
  cable: {
    id: 1,
    label: "L-001",
    other: "PF-1, Anschluss 2",
    can_edit: true,
    can_rename: true,
    cassette: null,
  },
  stops,
  open_ends: [3],
  can_connect: true,
  cut: false,
  poe_hint: "",
  line: null,
  supply: null,
};
const free: FreePorts = {
  kind: "lwl",
  rack_id: 11,
  unit: 5,
  frames: [],
  kind_text: "LWL",
  room: "1.02",
  number: "LWL-0007",
  devices: [
    {
      id: 40,
      name: "SW-2",
      kind_text: "Switch",
      place: "Rack B1, HE 3",
      room: "",
      rack_id: 12,
      unit: 3,
      ports: [
        { id: 71, name: "SFP 1", label: "", leads_to: "", poe: "" },
        { id: 72, name: "SFP 2", label: "Uplink", leads_to: "", poe: "" },
      ],
    },
    {
      id: 41,
      name: "PF-3",
      kind_text: "Patchfeld",
      place: "Rack B1, HE 9",
      room: "",
      rack_id: 12,
      unit: 9,
      ports: [{ id: 73, name: "1", label: "", leads_to: "0.01 (S2)", poe: "" }],
    },
  ],
};
const run: Run = {
  id: 9,
  name: "S1",
  kind: "lwl",
  kind_text: "LWL",
  count: 12,
  used: 1,
  a: { device_id: 20, device: "PF-1", place: "Rack A1, HE 5", room },
  b: { device_id: 30, device: "PF-2", place: "Rack B1, HE 5", room: closet },
  areas: [1, 2],
  can_edit: true,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};
const group = (ids: number[], used: number[] = [], kind = "LWL"): PortGroup => ({
  id: ids[0] ?? 0,
  kind: kind.toLowerCase(),
  kind_text: kind,
  prefix: "",
  side: "vorn",
  rows: 1,
  flow: "",
  plug: "",
  ports: ids.map((id, index) => ({
    id,
    number: index + 1,
    name: String(index + 1),
    label: "",
    poe: "",
    poe_standard: "",
    connected: "",
    run: used.includes(id) ? { id: 1, name: "S9", no: 1 } : null,
    access_point: "",
    line: "",
    lined: false,
    vlan: null,
    tagged: [],
    vlan_all: false,
    open_vlan: null,
    open_tagged: [],
  })),
});

/** SW-2 mit allen Anschlüssen: SFP 3 ist belegt, Kupfer passt nicht */
const target = {
  device: { id: 40, name: "SW-2" },
  ports: [
    { ...group([80, 81], [], "Kupfer"), kind: "kupfer" },
    {
      ...group([71, 72, 74]),
      ports: group([71, 72, 74]).ports.map((port, index) => ({
        ...port,
        name: `SFP ${port.number}`,
        connected: index === 2 ? "PF-9, Anschluss 1" : "",
      })),
    },
    { ...group([90], [], "Strom"), kind: "strom" },
  ],
} as unknown as DeviceDetail;

/** PF-2, von dort wird verbunden: Nach dem Anschluss 3 kommt kein freier mehr */
const own = { device: { id: 30, name: "PF-2" }, ports: [group([3])] };

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function serve(more: Record<string, unknown>): Call[] {
  const calls: Call[] = [];
  const answers: Record<string, unknown> = { "GET /api/racks/geraete/30": own, ...more };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({
        method,
        path: input,
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
      });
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
const sent = (calls: Call[], method: string) => calls.find((call) => call.method === method);
const show = (onChanged = vi.fn()) => {
  render(
    <WayPanel
      portId={1}
      round={0}
      onClose={() => undefined}
      onLabel={() => undefined}
      onChanged={onChanged}
    />,
  );
  return onChanged;
};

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

describe("Wege und feste Leitungen berechnen", () => {
  it("fasst Stationen im selben Raum zusammen", () => {
    expect(byRoom(stops).map((entry) => entry.map((item) => item.device))).toEqual([
      ["SW-1", "PF-1"],
      ["PF-2"],
    ]);
  });

  it("zählt freie Anschlüsse nacheinander, nur gleiche Art", () => {
    const line = lineOf([group([1, 2, 3, 4], [1, 4]), group([5, 6], [], "Kupfer")]);
    expect(firstFree(line)?.id).toBe(2);
    expect(freeRuns(line, 2).map((port) => port.id)).toEqual([2, 3]);
    expect(freeRuns(line, 5)).toHaveLength(2);
    expect(freeRuns(line, 4)).toEqual([]);
    expect(freeRuns(line, 99)).toEqual([]);
    const mixed = lineOf([group([1, 2]), group([5, 6], [], "Kupfer")]);
    expect(freeRuns(mixed, 1)).toHaveLength(2);
  });

  it("nennt Anschlüsse, Adressen und den nächsten Namen", () => {
    expect(portTitle("SW-1", "5")).toBe("SW-1, Anschluss 5");
    expect(portTitle("", "SFP 1")).toBe("SFP 1");
    expect(devicePath(21, 5)).toBe("/bestand/racks/geraete/21?anschluss=5");
    expect(parseRunPath("/bestand/racks/kabel/fest/9")).toBe(9);
    expect(nextName([run, { ...run, name: "s2" }])).toBe("S3");
  });

  it("führt alte Links auf Strecken weiter", () => {
    const old = "/bestand/racks/strecken";
    expect(movedRunPath(old, "")).toBe("/bestand/racks/kabel?reiter=fest");
    expect(movedRunPath(old, "?auswahl=neu")).toBe("/bestand/racks/kabel?auswahl=neu&reiter=fest");
    expect(movedRunPath(`${old}/9`, "")).toBe("/bestand/racks/kabel/fest/9");
    expect(movedRunPath(`${old}/9x`, "")).toBeNull();
    expect(movedRunPath("/bestand/racks/kabel", "")).toBeNull();
  });
});

describe("Weg eines Anschlusses", () => {
  it("zeigt alle Stationen mit Kabel und fester Leitung und verbindet am offenen Ende weiter", async () => {
    const calls = serve({
      "GET /api/racks/anschluesse/1": way,
      "GET /api/racks/anschluesse/3/freie": free,
      "GET /api/racks/geraete/40": target,
      "POST /api/racks/kabel": { id: 2, label: "LWL-0008" },
    });
    const changed = show();
    expect(await screen.findByText("Von SW-1, Anschluss 1 bis PF-2, Anschluss 3.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Serverraum 0.01" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Etagenverteiler 1.02" })).toBeVisible();
    expect(screen.getByText("Kabel L-001")).toBeVisible();
    expect(screen.getByRole("link", { name: "S1" })).toHaveAttribute(
      "href",
      "/bestand/racks/kabel/fest/9",
    );
    expect(screen.getByRole("link", { name: /^PF-2/ })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/30?anschluss=3",
    );
    // Hier steckt schon ein Kabel, also gibt es nur am Ende etwas zu verbinden
    expect(screen.queryByRole("button", { name: "Verbinden" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hier weiter verbinden" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading")).toHaveTextContent("PF-2, Anschluss 3 verbinden");
    fireEvent.click(await within(dialog).findByRole("radio", { name: /SW-2/ }));
    // Das ganze Gerät steht da, der erste freie Anschluss ist vorgeschlagen
    const tile = (name: string) => within(dialog).getByRole("button", { name });
    const first = await within(dialog).findByRole("button", { name: "LWL SFP 1, frei" });
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(tile("LWL SFP 3, belegt, verbunden mit PF-9, Anschluss 1")).toBeDisabled();
    expect(tile("Kupfer 1, passt nicht zu diesem Anschluss")).toBeDisabled();
    expect(within(dialog).getByText(/2 von 3 frei/)).toBeVisible();
    expect(within(dialog).queryByText(/Strom/)).toBeNull();
    fireEvent.click(tile("LWL SFP 2, frei"));
    expect(within(dialog).getByText(/^Gewählt:/)).toHaveTextContent("Gewählt: SFP 2, Uplink");
    // Die Nummer vergibt der Server, vielleicht schon die übernächste
    expect(within(dialog).getByText("LWL-0007")).toBeVisible();
    expect(within(dialog).queryByLabelText(/Bezeichnung/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Verbinden" }));
    await waitFor(() =>
      expect(sent(calls, "POST")?.body).toEqual({ port_id: 3, other_id: 72, label: null }),
    );
    await waitFor(() =>
      expect(changed).toHaveBeenCalledWith("Das Kabel LWL-0008 ist eingetragen."),
    );
  });

  it("verbindet mehrere hintereinander und wählt auf beiden Seiten den nächsten freien", async () => {
    const ports = group([3, 4, 5, 6]);
    // Am zweiten Anschluss steckt schon etwas, der nächste freie ist also der dritte
    ports.ports[1]!.connected = "SW-9, Anschluss 1";
    const calls = serve({
      "GET /api/racks/anschluesse/1": way,
      "GET /api/racks/geraete/30": { ...own, ports: [ports] },
      "GET /api/racks/anschluesse/3/freie": free,
      "GET /api/racks/anschluesse/5/freie": {
        ...free,
        number: "LWL-0009",
        devices: [{ ...free.devices[0]!, ports: free.devices[0]!.ports.slice(1) }],
      },
      "GET /api/racks/geraete/40": target,
      "POST /api/racks/kabel": { id: 2, label: "LWL-0008" },
    });
    const changed = show();
    fireEvent.click(await screen.findByRole("button", { name: "Hier weiter verbinden" }));
    fireEvent.click(await screen.findByRole("radio", { name: /SW-2/ }));
    expect(screen.getByRole("button", { name: "Verbinden und schließen" })).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Verbinden und nächstes" }));
    expect(
      await screen.findByText(
        /^Kabel LWL-0008 ist eingetragen: PF-2, Anschluss 3 an SFP 1 .*|^Kabel LWL-0008 ist eingetragen: PF-2, Anschluss 3 an SW-2, SFP 1\./,
      ),
    ).toHaveRole("status");
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "PF-2, Anschluss 3 verbinden" })).toBeVisible();
    // Das Gerät bleibt, sein nächster Anschluss ist gewählt
    expect(await screen.findByRole("button", { name: "LWL SFP 2, frei" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Verbinden und schließen" }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith("2 Kabel sind eingetragen."));
    expect(calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
      { port_id: 3, other_id: 71, label: null },
      { port_id: 5, other_id: 72, label: null },
    ]);
  });

  it.each([
    ["ändert die Nummer", "L-002", "L-002"],
    ["lässt sie weg", "", ""],
    ["behält sie nach „Ändern“", "LWL-0007", null],
  ])("%s, auch ohne die Kacheln des Geräts", async (_, typed, label) => {
    const calls = serve({
      "GET /api/racks/anschluesse/1": way,
      "GET /api/racks/anschluesse/3/freie": free,
      "POST /api/racks/kabel": { id: 2, label: typed },
    });
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      input === "/api/racks/geraete/40"
        ? Promise.resolve(new Response("{}", { status: 500 }))
        : answer(input, init),
    );
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Hier weiter verbinden" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("radio", { name: /SW-2/ }));
    expect(await within(dialog).findByRole("radio", { name: /SFP 1/ })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Nummer ändern" }));
    const field = within(dialog).getByLabelText(/Bezeichnung/);
    expect(field).toHaveValue("LWL-0007");
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: typed } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verbinden" }));
    await waitFor(() =>
      expect(sent(calls, "POST")?.body).toEqual({ port_id: 3, other_id: 71, label }),
    );
  });

  it("fragt ohne Vorgabe für diese Art nach der Bezeichnung", async () => {
    const calls = serve({
      "GET /api/racks/anschluesse/1": way,
      "GET /api/racks/anschluesse/3/freie": { ...free, number: "" },
      "GET /api/racks/geraete/40": target,
      "POST /api/racks/kabel": { id: 2, label: "" },
    });
    const changed = show();
    fireEvent.click(await screen.findByRole("button", { name: "Hier weiter verbinden" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("radio", { name: /SW-2/ }));
    expect(within(dialog).getByLabelText(/Bezeichnung/)).toHaveValue("");
    fireEvent.click(within(dialog).getByRole("button", { name: "Verbinden" }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith("Das Kabel ist eingetragen."));
    expect(sent(calls, "POST")?.body).toEqual({ port_id: 3, other_id: 71, label: "" });
  });

  it("sagt am Weg und beim Verbinden, wenn PoE nicht passt, sperrt aber nichts", async () => {
    const hint = "„AP-1“ braucht PoE+ (at), „SW-1“ liefert nur PoE (af).";
    serve({
      "GET /api/racks/anschluesse/1": {
        ...way,
        poe_hint: hint,
        line: null,
        supply: null,
        stops: [stop(1, "SW-1", { poe: "liefert", poe_standard: "af" }), ...stops.slice(1)],
      },
      "GET /api/racks/anschluesse/3/freie": free,
      "GET /api/racks/geraete/40": target,
      "GET /api/racks/anschluesse/3/poe?other=71": { hint: "Hinweis für SFP 1" },
      "GET /api/racks/anschluesse/3/poe?other=72": { hint: "" },
    });
    show();
    expect(await screen.findByText(`${hint} ${POE_WAY_OUT}`)).toBeInTheDocument();
    expect(screen.getByText(/liefert PoE \(af\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hier weiter verbinden" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("radio", { name: /SW-2/ }));
    expect(await within(dialog).findByText(/Hinweis für SFP 1/)).toHaveRole("status");
    expect(within(dialog).getByRole("button", { name: "Verbinden" })).toBeEnabled();
    fireEvent.click(await within(dialog).findByRole("button", { name: "LWL SFP 2, frei" }));
    await waitFor(() => expect(within(dialog).queryByText(/Hinweis für/)).toBeNull());
  });

  it("trennt erst nach Rückfrage", async () => {
    const calls = serve({
      "GET /api/racks/anschluesse/1": way,
      "DELETE /api/racks/kabel/1": { deleted: true },
    });
    const changed = show();
    fireEvent.click(await screen.findByRole("button", { name: "Kabel trennen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/L-001 zwischen SW-1, Anschluss 1 und PF-1/)).toBeVisible();
    expect(sent(calls, "DELETE")).toBeUndefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Kabel trennen" }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith("Das Kabel ist getrennt."));
  });

  it("zeigt ohne Rechte nur den Weg", async () => {
    serve({
      "GET /api/racks/anschluesse/1": {
        ...way,
        can_label: false,
        can_connect: false,
        cable: { ...way.cable, can_edit: false, can_rename: false },
      },
    });
    show();
    expect(await screen.findByRole("link", { name: /^PF-2/ })).toBeVisible();
    for (const name of [/verbinden/i, /trennen/i, /bezeichnen/i, /beschriften/i]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("sagt, wenn nichts Freies da ist", async () => {
    serve({
      "GET /api/racks/anschluesse/1": {
        ...way,
        cable: null,
        stops: [stop(1, "SW-1")],
        open_ends: [],
      },
      "GET /api/racks/anschluesse/1/freie": { ...free, devices: [] },
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Verbinden" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/gibt es keinen freien Anschluss/)).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "Verbinden" })).toBeNull();
  });
});

describe("Alle Kabel", () => {
  const end = (id: number, device: string, port: string, more: Partial<CableEnd> = {}) => ({
    port_id: id,
    port,
    label: "",
    device_id: id * 10,
    device,
    patch: device.startsWith("PF"),
    place: "Rack A1, HE 5",
    ...more,
  });
  const entry = (id: number, label: string, more: Partial<Cable> = {}): Cable => ({
    id,
    label,
    cassette: null,
    kind: "lwl",
    kind_text: "LWL",
    room_id: 5,
    areas: [1],
    a: end(1, "SW-1", "SFP 1"),
    b: end(2, "PF-1", "4"),
    next: null,
    back: null,
    can_edit: true,
    can_rename: true,
    created_at: "2026-12-01T08:00:00Z",
    created_by: "Ina Beispiel",
    created_by_oid: null,
    ...more,
  });
  const beyond = { room_id: 6, runs: ["S1"], access_point: "", plugged: true };
  const cables = [
    entry(1, "L-001", { next: { ...beyond, end: end(3, "SW-9", "SFP 2") } }),
    entry(2, "", {
      kind: "kupfer",
      kind_text: "Kupfer (RJ45)",
      a: end(5, "SRV-1", "1"),
      b: end(6, "PF-K", "7", { label: "Dose 1.07" }),
      can_edit: false,
      can_rename: false,
    }),
    entry(3, "L-003", { next: { ...beyond, end: end(8, "PF-2", "9"), plugged: false } }),
  ];
  const answers = {
    "GET /api/racks/kabel": { cables, rooms: [room, closet], areas: [], own_areas: [] },
    "GET /api/racks/strecken": { runs: [run], can_create: true },
    "GET /api/racks/anschluesse/1": way,
  };
  const open = async (address = "/bestand/racks/kabel") => {
    window.history.replaceState(null, "", address);
    render(<CablesPage />);
    return screen.findByRole("tab", { name: /^Patchkabel/ });
  };
  const texts = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.textContent);

  it("filtert über die Adresse nach Standort und Bereich, in beiden Reitern", async () => {
    const areas = [
      { id: 1, name: "Technik" },
      { id: 2, name: "Netzwerk" },
    ];
    const own = [{ id: 1, name: "Technik", member: true, department_id: null }];
    serve({
      ...answers,
      "GET /api/racks/kabel": {
        cables: [...cables, entry(4, "L-004", { areas: [2] })],
        rooms: [room, closet],
        areas,
        own_areas: own,
      },
    });
    await open("/bestand/racks/kabel?bereich=meine");
    expect(texts()).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("Bereich"), { target: { value: "2" } });
    expect(window.location.search).toBe("?bereich=2");
    expect(texts()).toHaveLength(1);
    // Die feste Leitung zählt in beiden Bereichen
    fireEvent.click(screen.getByRole("tab", { name: /^Feste Leitungen/ }));
    expect(texts()).toHaveLength(1);
    // Ein Link auf etwas, das es hier nicht gibt, zeigt nichts statt alles
    cleanup();
    await open("/bestand/racks/kabel?standort=ohne");
    expect(screen.getByText("Nichts passt zu Suche und Filter.")).toBeTruthy();
  });

  it("nennt beide Enden und wohin es weitergeht", async () => {
    serve(answers);
    expect(await open()).toHaveAttribute("aria-selected", "true");
    const [server, first, third] = texts();
    expect(server).toContain("Dose 1.07");
    expect(first).toContain("SW-9, SFP 2");
    expect(first).toContain("über S1, Etagenverteiler 1.02");
    expect(third).toContain("dort steckt noch nichts");
    fireEvent.click(screen.getByRole("button", { name: /^Kupfer/ }));
    expect(texts()).toHaveLength(1);
  });

  it("zeigt zwischen zwei Patchfeldern beide Seiten", async () => {
    const both = entry(4, "", {
      a: end(9, "PF-D", "1"),
      next: { ...beyond, end: end(8, "PF-9", "9") },
      back: { ...beyond, end: null, runs: [], access_point: "AP-7" },
    });
    serve({
      ...answers,
      "GET /api/racks/kabel": { cables: [both], rooms: [room, closet], areas: [], own_areas: [] },
    });
    const tab = await open();
    const [line] = texts();
    expect(line).toContain("Hinter PF-D, Anschluss 1: Access Point AP-7");
    // Dort steckt ein Kabel, der Weg endet nur hier
    expect(line).not.toContain("steckt noch nichts");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ap-7" } });
    expect(tab).toHaveTextContent("Patchkabel (1)");
  });

  it("sucht in beiden Reitern und zeigt die Treffer am Reiter", async () => {
    serve(answers);
    const tab = await open();
    expect(tab).toHaveTextContent("Patchkabel (3)");
    const fixed = screen.getByRole("tab", { name: "Feste Leitungen (1)" });
    const type = (value: string) =>
      fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
    // Auch über das Gerät hinter der festen Leitung
    type("sw-9");
    expect(tab).toHaveTextContent("Patchkabel (1)");
    expect(fixed).toHaveTextContent("Feste Leitungen (0)");
    type("pf-2");
    expect(tab).toHaveTextContent("Patchkabel (1)");
    fireEvent.click(fixed);
    expect(screen.getByRole("searchbox")).toHaveValue("pf-2");
    expect(await screen.findByRole("link", { name: "S1" })).toBeVisible();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("q")).toBe("pf-2"));
    expect(new URLSearchParams(window.location.search).get("reiter")).toBe("fest");
  });

  it("zeigt den ganzen Weg im Blatt und ändert die Bezeichnung", async () => {
    const calls = serve({ ...answers, "PUT /api/racks/kabel/1": { id: 1 } });
    await open("/bestand/racks/kabel?auswahl=1");
    const sheet = await screen.findByRole("dialog", { name: "Patchkabel L-001" });
    expect(await within(sheet).findByRole("link", { name: /^PF-2/ })).toBeVisible();
    expect(within(sheet).getByRole("link", { name: "Am Gerät öffnen" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/10?anschluss=1",
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Bezeichnung ändern" }));
    const form = await screen.findByRole("dialog", { name: "Kabel bezeichnen" });
    fireEvent.change(within(form).getByLabelText(/Bezeichnung/), { target: { value: "L-009" } });
    fireEvent.click(within(form).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent(calls, "PUT")?.body).toEqual({ label: "L-009" }));
    expect(await screen.findByText("Die Bezeichnung ist gespeichert.")).toBeVisible();
  });

  it("bietet ohne Rechte nichts zum Ändern an und nennt ein fehlendes Kabel", async () => {
    serve({ ...answers, "GET /api/racks/anschluesse/5": { ...way, port_id: 5 } });
    await open("/bestand/racks/kabel?auswahl=2");
    const sheet = await screen.findByRole("dialog", { name: /^Patchkabel SRV-1/ });
    expect(within(sheet).queryByRole("button", { name: "Bezeichnung ändern" })).toBeNull();
    cleanup();
    await open("/bestand/racks/kabel?auswahl=77");
    expect(screen.getByText("Dieses Kabel gibt es nicht mehr.")).toBeVisible();
  });

  it("sagt ohne Kabel, wo man sie steckt", async () => {
    serve({
      ...answers,
      "GET /api/racks/kabel": { cables: [], rooms: [], areas: [], own_areas: [] },
    });
    await open();
    expect(screen.getByText(/noch kein Patchkabel eingetragen/)).toBeVisible();
  });
});

describe("Feste Leitungen", () => {
  const panel = (id: number, name: string, where: TechRoom): Panel => ({
    id,
    name,
    place: "Rack A1, HE 5",
    room: where.name,
    site: where.site,
    free: 4,
    can_edit: true,
  });

  it("legt eine feste Leitung zwischen zwei Patchfeldern an", async () => {
    const calls = serve({
      "GET /api/racks/kabel": { cables: [], rooms: [], areas: [], own_areas: [] },
      "GET /api/racks/strecken": { runs: [run], can_create: true },
      "GET /api/racks/strecken/patchfelder": [panel(20, "PF-1", room), panel(30, "PF-2", closet)],
      "GET /api/racks/geraete/20": { ports: [group([1, 2, 3, 4], [1])] },
      "GET /api/racks/geraete/30": { ports: [group([11, 12, 13, 14, 15])] },
      "POST /api/racks/strecken": { id: 10 },
    });
    window.history.replaceState(null, "", "/bestand/racks/kabel?reiter=fest");
    render(<CablesPage />);
    expect(await screen.findByRole("link", { name: "S1" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Feste Leitung anlegen" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByLabelText(/^Name/)).toHaveValue("S2");
    fireEvent.click(within(dialog).getAllByRole("radio", { name: /PF-1/ })[0] as HTMLElement);
    await within(dialog).findByText("Von Patchfeld: ab Anschluss", { exact: false });
    fireEvent.click(within(dialog).getAllByRole("radio", { name: /PF-2/ })[1] as HTMLElement);
    // Drei sind auf beiden Seiten nacheinander frei
    expect(
      await within(dialog).findByText(
        "PF-1, Anschluss 2 bis 4 führt der Reihe nach zu PF-2, Anschluss 1 bis 3.",
      ),
    ).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText(/^Anzahl/), { target: { value: "9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Feste Leitung anlegen" }));
    expect(within(dialog).getAllByText(/Trag eine Zahl von 1 bis 3 ein/).length).toBeGreaterThan(0);
    fireEvent.change(within(dialog).getByLabelText(/^Anzahl/), { target: { value: "2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Feste Leitung anlegen" }));
    await waitFor(() =>
      expect(sent(calls, "POST")?.body).toEqual({
        name: "S2",
        a_port_id: 2,
        b_port_id: 11,
        count: 2,
      }),
    );
    expect(await screen.findByText("Die feste Leitung ist angelegt.")).toBeVisible();
  });

  it("zeigt je Nummer, was auf beiden Seiten steckt", async () => {
    const detail: RunDetail = {
      run,
      lines: [
        {
          no: 1,
          a: { port_id: 1, name: "1", label: "", connected: "SW-1, SFP 1" },
          b: { port_id: 11, name: "1", label: "Dose 1.02", connected: "" },
        },
      ],
    };
    serve({ "GET /api/racks/strecken/9": detail });
    render(<RunPage id={9} />);
    expect(await screen.findByText("SW-1, SFP 1")).toBeVisible();
    expect(screen.getByText("frei · Dose 1.02")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(/bleiben stecken/);
  });

  it("bietet ohne Rechte nichts zum Ändern an", async () => {
    serve({ "GET /api/racks/strecken/9": { run: { ...run, can_edit: false }, lines: [] } });
    render(<RunPage id={9} />);
    await screen.findByRole("heading", { name: "S1" });
    expect(screen.queryByRole("button", { name: "Löschen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Umbenennen" })).toBeNull();
  });
});
