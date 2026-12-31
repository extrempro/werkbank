import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedPoint, PlanDevice } from "./accessPoints";
import { AccessPointsPage } from "./AccessPointsPage";

const device = (id: number, more: Partial<PlanDevice> = {}): PlanDevice => ({
  id,
  name: `ap-${id}`,
  model: "Modell A",
  serial: `BSP-${id}`,
  firmware: "7.4",
  by_hand: false,
  state: "online",
  seen_at: null,
  firewall: "fw-a",
  ...more,
});
const point = (id: number, more: Partial<ListedPoint> = {}): ListedPoint => ({
  id,
  name: `AP-${id}`,
  floor_id: 4,
  floor: "Erdgeschoss",
  site: "Standort A",
  sites: [{ id: 2, name: "Standort A", color: "blau" }],
  section: "",
  room: { id: 8, name: "0.01" },
  area: null,
  own_area: false,
  needs_poe: true,
  device: device(id),
  port: { id: 50 + id, title: `PP-1, Anschluss ${id}` },
  uplink: { id: 90 + id, title: `SW-1, Anschluss ${id}` },
  vlans: null,
  can_place: false,
  ...more,
});
const POINTS = [
  point(1),
  point(2, { device: device(2, { state: "offline", firewall: "fw-b" }), uplink: null }),
  point(3, { device: null, port: null, uplink: null, room: null }),
  point(-1, {
    name: "neu-1",
    floor_id: null,
    floor: "",
    site: "",
    sites: [],
    room: null,
    device: device(1, { state: "fehlt" }),
    port: null,
    uplink: null,
  }),
];
let bodies: unknown[] = [];

function serve(points: ListedPoint[] | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/export")) {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 500 });
      }
      if (url.includes("/wlan/")) return new Response("null", { status: 200 });
      return points
        ? new Response(JSON.stringify(points), { status: 200 })
        : new Response("{}", { status: 500 });
    }),
  );
}
const names = () =>
  screen
    .getAllByRole("rowheader")
    .filter((cell) => cell.getAttribute("scope") === "row")
    .map((cell) => within(cell).getByRole("button").textContent);
const groups = () =>
  screen.getAllByRole("button", { expanded: true }).map((button) => button.textContent);

beforeEach(() => {
  bodies = [];
  window.localStorage.clear();
  window.history.replaceState(null, "", "/bestand/racks/access-points");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Liste der Access Points", () => {
  it("ist nach Firewall gruppiert und führt mit dem Symbol zum Grundriss", async () => {
    serve(POINTS);
    render(<AccessPointsPage />);
    expect(await screen.findByRole("status")).toHaveTextContent("Wird geladen");
    await screen.findByRole("table", { name: "Access Points" });
    expect(groups()).toEqual([
      "fw-a2 Access Points1 online1 fehlt in der FortiGate",
      "fw-b1 Access Point1 offline",
      "Ohne Firewall1 Access Point1 kein Gerät",
    ]);
    expect(names()).toEqual(["AP-1", "neu-1", "AP-2", "AP-3"]);
    const row = (name: RegExp) => screen.getByRole("row", { name });
    // Die Firewall steht schon im Kopf der Gruppe
    const head = (name: string) => screen.queryByRole("columnheader", { name });
    expect(head("Firewall")).toBeNull();
    expect(screen.queryByText(/^Firewall /)).toBeNull();
    expect(row(/^AP-1/)).toHaveTextContent(/^AP-1online/);
    expect(row(/^AP-1/)).toHaveTextContent("Firmware 7.4");
    expect(row(/^AP-1/)).not.toHaveAttribute("data-klaeren");
    expect(row(/^AP-2/)).toHaveAttribute("data-klaeren");
    expect(row(/^AP-1/)).toHaveTextContent("SW-1, Anschluss 1über PP-1, Anschluss 1");
    expect(row(/^AP-2/)).toHaveTextContent("kein Switchaufgelegt an PP-1, Anschluss 2");
    expect(row(/^AP-3/)).toHaveTextContent("kein Anschluss gewählt");
    expect(row(/^AP-3/)).toHaveTextContent("außerhalb der Räume");
    expect(row(/^neu-1/)).toHaveTextContent("noch nicht eingezeichnet");
    expect(screen.queryByRole("button", { name: "neu-1 im Grundriss zeigen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "AP-1 im Grundriss zeigen" }));
    expect(window.location.pathname + window.location.search).toBe(
      "/bestand/standorte/etage/4?ap=1&von=access-points",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "standort" } });
    expect(head("Firewall")).toBeInTheDocument();
    expect(screen.getAllByText(/^Firewall /)).not.toHaveLength(0);
  });

  it("gruppiert ohne Recht „FortiGate“ nach Standort und nennt keine Firewall", async () => {
    const blind = POINTS.filter((entry) => entry.id > 0).map((entry) => ({
      ...entry,
      device: entry.device && { ...entry.device, firewall: "" },
    }));
    serve(blind);
    render(<AccessPointsPage />);
    await screen.findByRole("table", { name: "Access Points" });
    expect(groups()).toEqual(["Standort A3 Access Points1 online1 offline1 kein Gerät"]);
    expect(screen.queryByText(/Firewall/)).toBeNull();
    // Neue Geräte sieht diese Person nicht, dann fehlt auch ihr Filter
    expect(screen.queryByRole("button", { name: /Nicht eingezeichnet/ })).toBeNull();
  });

  it("filtert, sortiert nach Problemen und exportiert die Treffer", async () => {
    serve(POINTS);
    render(<AccessPointsPage />);
    await screen.findByRole("table", { name: "Access Points" });
    fireEvent.click(screen.getByRole("button", { name: "Excel-Export" }));
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "keine" } });
    fireEvent.change(screen.getByLabelText("Sortieren"), { target: { value: "status-auf" } });
    expect(names()).toEqual(["neu-1", "AP-2", "AP-3", "AP-1"]);
    for (const [filter, expected] of [
      ["Ohne Anschluss · 1", ["AP-3"]],
      ["Nicht eingezeichnet · 1", ["neu-1"]],
      ["Platz ohne Gerät · 1", ["AP-3"]],
      ["Offline oder fehlt · 2", ["neu-1", "AP-2"]],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: filter }));
      expect(names()).toEqual(expected);
    }
    fireEvent.click(screen.getByRole("button", { name: "Excel-Export" }));
    await waitFor(() => expect(bodies).toEqual([{ ids: null }, { ids: [2, -1] }]));
    expect((await screen.findAllByRole("alert"))[0]).toBeInTheDocument();
  });

  it("führt mit „Platz wählen“ über die Etage zum Einzeichnen, passende Standorte zuerst", async () => {
    const site = (id: number, name: string, floors: number[]) => ({
      id,
      name,
      sections: [
        {
          id,
          name: "Haus",
          floors: floors.map((floor) => ({
            id: floor,
            name: `Etage ${floor}`,
            position: 0,
            rooms: [],
          })),
        },
      ],
    });
    const fresh = point(-9, {
      name: "neu-9",
      floor_id: null,
      site: "",
      device: device(9),
      can_place: true,
    });
    serve([point(1), fresh]);
    const points = window.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) =>
        url.endsWith("/locations")
          ? new Response(
              JSON.stringify({
                cities: [
                  {
                    id: 1,
                    name: "Stadt",
                    sites: [site(1, "Haus A", [7]), site(2, "Haus B", [4, 5])],
                  },
                ],
              }),
              { status: 200 },
            )
          : points(url, init),
      ),
    );
    render(<AccessPointsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Platz wählen für neu-9" }));
    const box = within(await screen.findByRole("dialog", { name: "Wo hängt neu-9?" }));
    expect(await box.findByText("fw-a gehört hierher")).toBeInTheDocument();
    expect(box.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(
      [4, 5, 7].map((id) => `/bestand/standorte/etage/${id}?einzeichnen=9&von=access-points`),
    );
    fireEvent.click(box.getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // Auch das Blatt führt dorthin
    fireEvent.click(screen.getByRole("button", { name: "neu-9" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Access Point neu-9" }));
    fireEvent.click(sheet.getByRole("button", { name: "Platz wählen" }));
    expect(await screen.findByRole("dialog", { name: "Wo hängt neu-9?" })).toBeInTheDocument();
  });

  it("zählt je Standort, was noch einzuzeichnen ist, und filtert danach", async () => {
    const [a, b] = [
      { id: 2, name: "Standort A", color: "blau" },
      { id: 3, name: "Standort B", color: "gruen" },
    ];
    const open = (id: number, sites: ListedPoint["sites"]) =>
      point(id, { name: `neu${id}`, floor_id: null, site: "", sites, can_place: true });
    serve([point(1), open(-1, [a]), open(-2, [a, b]), open(-3, [])]);
    render(<AccessPointsPage />);
    const box = within(await screen.findByRole("region", { name: "3 Access Points zu klären" }));
    const item = box.getByRole("listitem");
    for (const text of ["Noch einzuzeichnen", "Standort A 2", "Standort B 1", "ohne Standort 1"]) {
      expect(item).toHaveTextContent(text);
    }
    // Die Marke trägt die Farbe des Standorts
    expect(box.getByText("Standort B").closest(".site-tag")).toHaveClass("bereich-gruen");
    expect(box.getByText(/zählen ihre Access Points bei jedem mit/)).toBeInTheDocument();
    const site = screen.getByLabelText("Standort");
    expect(
      within(site)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["alle", "Standort A (2 ohne Platz)", "Standort B (1 ohne Platz)", "Ohne Standort"]);
    fireEvent.change(site, { target: { value: "2" } });
    expect(names()).toEqual(["AP-1", "neu-1", "neu-2"]);
    fireEvent.change(site, { target: { value: "ohne" } });
    expect(names()).toEqual(["neu-3"]);
  });

  it("nennt, was zu klären ist, und zeigt mit dem Knopf genau diese", async () => {
    const vlans: ListedPoint["vlans"] = { state: "fehlt", missing: ["30 Geräte"], reason: "" };
    serve([...POINTS, point(5, { vlans, device: device(5, { state: "offline" }) })]);
    window.history.replaceState(null, "", "/bestand/racks/access-points?standort=2");
    render(<AccessPointsPage />);
    // Platz ohne Gerät mit fehlendem Anschluss, AP-2, AP-5 und neu-1; AP-5 zählt in zwei Zeilen
    const box = within(await screen.findByRole("region", { name: "4 Access Points zu klären" }));
    expect(box.getAllByRole("listitem")[0]).toHaveTextContent(
      "Offline oder fehlt in der FortiGateAP-2, neu-1, AP-5",
    );
    expect(box.getByText(/zählt er in jeder Zeile mit/)).toBeInTheDocument();
    fireEvent.click(box.getByRole("button", { name: /^3 zeigen, Offline oder fehlt/ }));
    // Der Standort aus der Adresse gilt dann nicht mehr, sonst fehlte neu-1
    expect(window.location.search).not.toContain("standort=");
    expect(names()).toEqual(["AP-5", "neu-1", "AP-2"]);
    fireEvent.click(box.getByRole("button", { name: /^Wieder alle zeigen/ }));
    expect(names()).toHaveLength(5);
  });

  it("ordnet einer Firewall Standorte zu und speichert nur Geändertes", async () => {
    serve([point(-9, { name: "neu-9", floor_id: null, site: "", sites: [], can_place: true })]);
    const points = window.fetch;
    const saved: unknown[] = [];
    const gate = { chosen: [], detected: [], open: 0, at: null, by: "", by_oid: null };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!url.endsWith("/standorte")) return points(url, init);
        if (init?.method === "PUT") {
          saved.push(JSON.parse(String(init.body)));
          return new Response(JSON.stringify({ changed: 1 }), { status: 200 });
        }
        const gates = [
          { ...gate, id: 1, name: "fw-a", detected: [2] },
          { ...gate, id: 2, name: "fw-b", open: 4 },
        ];
        const sites = [
          { id: 2, name: "Standort A", color: "blau" },
          { id: 3, name: "Standort B", color: "gruen" },
        ];
        return new Response(JSON.stringify({ gates, sites }), { status: 200 });
      }),
    );
    render(<AccessPointsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Standorte der Firewalls" }));
    const box = within(await screen.findByRole("dialog", { name: "Standorte der Firewalls" }));
    // Die ohne Standort steht oben und ist offen
    const open = await box.findByRole("button", { name: /^fw-b noch kein Standort/ });
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(box.getByRole("button", { name: /^fw-a von selbst erkannt: Standort A/ })).toBeTruthy();
    expect(box.getByRole("button", { name: "Speichern" })).toBeDisabled();
    fireEvent.click(box.getByRole("checkbox", { name: "Standort A" }));
    fireEvent.click(box.getByRole("checkbox", { name: "Standort B" }));
    fireEvent.click(box.getByRole("checkbox", { name: "Standort A" }));
    expect(box.getByRole("button", { name: /^fw-b Standort B/ })).toBeTruthy();
    fireEvent.click(box.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(saved).toEqual([{ gates: [{ id: 2, site_ids: [3] }] }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Die Standorte der Firewalls sind gespeichert.")).toBeInTheDocument();
  });

  it("zeigt und filtert fehlende VLANs, wenn der Server sie prüft", async () => {
    serve(POINTS);
    render(<AccessPointsPage />);
    await screen.findByText("4 Access Points");
    expect(screen.queryByText("VLAN fehlt")).toBeNull();
    cleanup();
    const missing = (...texts: string[]) =>
      ({ state: "fehlt", missing: texts, reason: "" }) as const;
    serve([
      point(1, { vlans: { state: "liegt_an", missing: [], reason: "" } }),
      point(2, { vlans: missing("30 Geräte") }),
      point(3, { vlans: missing("untagged", "20", "30 Geräte", "40", "50") }),
    ]);
    window.history.replaceState(null, "", "/bestand/racks/access-points?ansicht=vlan-fehlt");
    render(<AccessPointsPage />);
    await screen.findByText("2 von 3 Access Points");
    expect(names()).toEqual(["AP-2", "AP-3"]);
    expect(screen.getByText("VLAN 30 fehlt")).toBeInTheDocument();
    expect(screen.getByText("VLAN untagged, 20, 30 und 2 weitere fehlen")).toBeInTheDocument();
  });

  it("öffnet mit Suche und Filter aus der Adresse", async () => {
    window.history.replaceState(null, "", "/bestand/racks/access-points?q=fw-b");
    serve(POINTS);
    render(<AccessPointsPage />);
    await screen.findByText("1 von 4 Access Points");
    expect(names()).toEqual(["AP-2"]);
    cleanup();
    window.history.replaceState(null, "", "/bestand/racks/access-points?ansicht=offline");
    render(<AccessPointsPage />);
    await screen.findByText("2 von 4 Access Points");
  });

  it("sagt, wenn es keine gibt oder das Laden scheitert", async () => {
    serve([]);
    render(<AccessPointsPage />);
    expect(await screen.findByText(/noch kein Access Point eingetragen/)).toBeInTheDocument();
    cleanup();
    serve(null);
    render(<AccessPointsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("nicht geladen");
  });
});
