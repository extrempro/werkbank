/* Hardware: bei wem ein Gerät ist, „Zu klären“, Zuordnen vom Gerät aus */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Hardware, HardwareSummary, MasterData } from "./api";
import { kindSign } from "./devices";
import { HardwareDetailPage } from "./HardwareDetailPage";
import { HardwarePage } from "./HardwarePage";
import { listPath } from "./paged";

const EDITOR = ["Bestand.Editor"];
const READER = ["Bestand.Reader"];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/bestand/hardware");
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      const key = Object.keys(routes)
        .filter((route) => `${method} ${url}`.split("?")[0] === route)
        .at(0);
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

const master: MasterData = {
  kinds: [],
  makers: [],
  reasons: [],
  departments: [],
  purposes: [],
  rack_roles: [],
  kits: [],
};

const free: HardwareSummary = {
  id: 1,
  name: "Notebook A",
  label: "Notebook A",
  kind_id: 1,
  kind: "Notebook",
  maker: "Hersteller A",
  model: "Modell 14",
  serial: "SN-1",
  inventory_no: "INV-1",
  hostname: "",
  source: "manuell",
  status: "aktiv",
  place: null,
  holder: null,
  use: "frei",
  people: [],
  where: null,
  lent: null,
  todo: [],
};
const person = (name: string) => ({ name, oid: `oid-${name}` });
const shared: HardwareSummary = {
  ...free,
  id: 2,
  name: "Monitor B",
  label: "Monitor B",
  kind: "Monitor",
  use: "zugeordnet",
  holder: "AP-002 · Raum 1.12",
  where: "1.12 · Gebäude A, 1. OG",
  room: "1.12",
  floor: "1. OG",
  site_id: 7,
  people: ["Ina", "Alex", "Kim", "Uli", "Toni"].map(person),
};
const late: HardwareSummary = {
  ...free,
  id: 3,
  name: "Notebook C",
  label: "Notebook C",
  use: "verliehen",
  lent: {
    id: 5,
    person: person("Paul Exempel"),
    due_on: "2026-11-01",
    overdue: true,
    starts_on: null,
  },
  todo: [{ reason: "ueberfaellig", since: "2026-11-01", loan_id: 5, case_id: null }],
};
const vacant: HardwareSummary = {
  ...free,
  id: 4,
  name: "Telefon D",
  label: "Telefon D",
  use: "zugeordnet",
  holder: "ST-007 Empfang",
};

const list = {
  items: [free, shared, late, vacant],
  total: 4,
  kinds: [],
  ids: [1, 2, 3, 4],
  sites: [{ id: 7, name: "Gebäude A, Musterstadt", short: "Gebäude A", color: "petrol" }],
  counts: { aktiv: 34, zugeordnet: 2, frei: 1, verliehen: 1, ausgemustert: 7, alle: 41 },
  todo: {
    total: 30,
    groups: [
      { reason: "weg", count: 29, since: "2026-05-04", hardware_id: null },
      { reason: "ueberfaellig", count: 1, since: "2026-11-01", hardware_id: 3 },
    ],
  },
};
const routes = {
  "GET /api/inventory/hardware": list,
  "GET /api/inventory/master-data": master,
};

const cellOf = (row: string, label: string) =>
  screen
    .getByRole("rowheader", { name: new RegExp(row) })
    .closest("tr")!
    .querySelector<HTMLElement>(`td[data-label="${label}"]`)!;

describe("Hardware-Liste: bei wem", () => {
  it("zeigt Person, Verleih und Stand, lange Aufzählungen gekürzt", async () => {
    stubFetch(routes);
    render(<HardwarePage roles={READER} />);
    await screen.findByRole("link", { name: "Notebook A" });
    expect(cellOf("Notebook A", "Bei wem")).toHaveTextContent("frei");
    expect(cellOf("Notebook A", "Standort")).toHaveTextContent("unbekannt");
    const many = cellOf("Monitor B", "Bei wem");
    expect(many).toHaveTextContent("Kim");
    expect(many).not.toHaveTextContent("Uli");
    expect(many).toHaveTextContent("+ 2 weitere");
    expect(many).toHaveTextContent("AP-002");
    // In klickbaren Zeilen ist der Name kein eigener Link
    expect(within(many).queryByRole("link")).toBeNull();
    expect(cellOf("Monitor B", "Standort")).toHaveTextContent("1.121. OGGebäude A");
    // Standort als Marke in seiner Farbe
    expect(cellOf("Monitor B", "Standort").querySelector(".site-tag")).toHaveClass(
      "bereich-petrol",
    );
    expect(cellOf("Notebook C", "Bei wem")).toHaveTextContent("Paul Exempel");
    expect(cellOf("Notebook C", "Bei wem")).toHaveTextContent("verliehen bis 01.11.2026");
    expect(cellOf("Telefon D", "Bei wem")).toHaveTextContent("unbesetzt");
    // Betroffene Zeile ist markiert und nennt den Grund
    const row = screen.getByRole("rowheader", { name: /Notebook C/ });
    expect(row).toHaveTextContent("Rückgabe überfällig");
    expect(row.closest("tr")).toHaveAttribute("data-klaeren");
    expect(cellOf("Notebook A", "Bei wem").closest("tr")).not.toHaveAttribute("data-klaeren");
  });

  it("filtert nach einem Grund in der Adresse und setzt andere Filter zurück", async () => {
    const calls = stubFetch(routes);
    render(<HardwarePage roles={READER} />);
    const panel = await screen.findByRole("region", { name: "30 Geräte zu klären" });
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "monitor" } });
    fireEvent.click(
      within(panel).getByRole("button", { name: "29 zeigen, Nicht mehr in NinjaOne" }),
    );
    expect(window.location.search).toBe("?grund=weg");
    expect(screen.getByLabelText("Suchen")).toHaveValue("");
    await waitFor(() => expect(calls.at(-1)?.url).toContain("reason=weg"));
    expect(calls.at(-1)?.url).toContain("state=aktiv");
    expect(screen.getByText("Gefiltert:", { exact: false })).toBeVisible();
    // „Alle Geräte“ auf der Geräteseite führt zur gefilterten Liste zurück
    expect(listPath("/bestand/hardware")).toBe("/bestand/hardware?grund=weg");
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(window.location.search).toBe("");
    await waitFor(() => expect(calls.at(-1)?.url).not.toContain("reason="));
  });

  it("nennt geplante Verleihe reserviert und ausgemusterte Geräte nicht unbesetzt", async () => {
    const planned: HardwareSummary = {
      ...late,
      use: "reserviert",
      lent: { ...late.lent!, starts_on: "2027-01-10" },
      todo: [],
    };
    const retired: HardwareSummary = { ...vacant, status: "ausgemustert", use: "ausgemustert" };
    stubFetch({ ...routes, "GET /api/inventory/hardware": { ...list, items: [planned, retired] } });
    render(<HardwarePage roles={READER} />);
    await screen.findByRole("link", { name: "Notebook C" });
    expect(cellOf("Notebook C", "Bei wem")).toHaveTextContent("reserviert ab 10.01.2027");
    expect(cellOf("Telefon D", "Bei wem")).toHaveTextContent(/^ausgemustert$/);
  });

  it("zeigt die Abteilung in eigener Spalte und filtert danach", async () => {
    const buying = { id: 3, name: "Einkauf", color: "blau", short: "EK" };
    const sales = { id: 4, name: "Vertrieb", color: "pink", short: "VT" };
    const calls = stubFetch({
      ...routes,
      "GET /api/inventory/hardware": {
        ...list,
        items: [free, { ...shared, departments: [buying, sales] }, late, vacant],
        departments: [buying, sales],
      },
    });
    render(<HardwarePage roles={READER} />);
    await screen.findByRole("link", { name: "Monitor B" });
    // Direkt hinter dem Gerät, am geteilten Platz alle
    const cell = cellOf("Monitor B", "Abteilung");
    expect(cell.previousElementSibling).toBe(screen.getByRole("rowheader", { name: /Monitor B/ }));
    expect([...cell.querySelectorAll(".dept-tag")].map((tag) => tag.textContent)).toEqual([
      "EKEinkauf",
      "VTVertrieb",
    ]);
    // Frei: nur ein Strich. Vergeben, aber ohne Abteilung: gestrichelte Marke
    expect(cellOf("Notebook A", "Abteilung").querySelector(".dept-tag")).toBeNull();
    expect(cellOf("Notebook A", "Abteilung")).toHaveTextContent("–keine");
    expect(cellOf("Telefon D", "Abteilung").querySelector(".is-none")).toHaveTextContent(
      "ohne Abteilung",
    );

    const filter = screen.getByRole("combobox", { name: "Abteilung" });
    fireEvent.change(filter, { target: { value: "3" } });
    expect(window.location.search).toBe("?abteilung=3");
    await waitFor(() => expect(calls.at(-1)?.url).toContain("department=3"));
    expect(listPath("/bestand/hardware")).toBe("/bestand/hardware?abteilung=3");
    fireEvent.change(filter, { target: { value: "ohne" } });
    await waitFor(() => expect(calls.at(-1)?.url).toContain("department=0"));
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    await waitFor(() => expect(calls.at(-1)?.url).not.toContain("department="));
  });

  it("zeigt die Abteilung nach ihr gruppiert nur im Kopf der Gruppe", async () => {
    const buying = { id: 3, name: "Einkauf", color: "blau", short: "EK" };
    const calls = stubFetch({
      ...routes,
      "GET /api/inventory/hardware": {
        ...list,
        items: [{ ...shared, departments: [buying] }, free],
        groups: [
          { key: "Einkauf", count: 1 },
          { key: "", count: 1 },
        ],
      },
    });
    render(<HardwarePage roles={READER} />);
    await screen.findByRole("link", { name: "Monitor B" });
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "abteilung" } });
    await waitFor(() => expect(calls.at(-1)?.url).toContain("group=abteilung"));
    await waitFor(() => expect(document.querySelectorAll(".group-head")).toHaveLength(2));
    const [first, second] = document.querySelectorAll(".group-head");
    expect(first!.querySelector(".dept-tag")).toHaveTextContent("EKEinkauf");
    expect(second).toHaveTextContent("ohne Abteilung");
    expect(document.querySelector('td[data-label="Abteilung"]')).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /Abteilung/ })).toBeNull();
  });

  it("übergeht einen unbekannten Grund in der Adresse", async () => {
    window.history.replaceState(null, "", "/bestand/hardware?grund=quatsch");
    const calls = stubFetch(routes);
    render(<HardwarePage roles={READER} />);
    await screen.findByRole("link", { name: "Notebook A" });
    expect(calls.some((call) => call.url.includes("reason="))).toBe(false);
    expect(screen.queryByText("Hier ist alles geklärt.")).toBeNull();
  });

  it("öffnet einen einzelnen Fall gleich und zählt an den Filtern", async () => {
    stubFetch(routes);
    render(<HardwarePage roles={READER} />);
    expect(await screen.findByRole("button", { name: /^Frei/ })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: /^Ausgemustert/ })).toHaveTextContent("7");
    fireEvent.click(screen.getByRole("button", { name: "Ansehen, Rückgabe überfällig" }));
    expect(window.location.pathname).toBe("/bestand/hardware/3");
  });
});

const detail: Hardware = {
  ...shared,
  location: null,
  ninja: null,
  connected_to: null,
  monitors: [],
  psref: null,
  loan: null,
  purchased_on: null,
  holder_ref: { kind: "arbeitsplatz", id: 2, label: "AP-002 · Raum 1.12" },
  holder_positions: [
    { id: 11, number: "ST-011", name: "Einkauf", person: person("Ina") },
    { id: 12, number: "ST-012", name: "Verkauf", person: null },
  ],
  people: [person("Ina")],
  position_id: null,
  workplace_id: 2,
  model_id: null,
  maker_id: null,
  note: "",
  has_storage: false,
  created_at: "2026-11-20T08:00:00Z",
  retire: null,
  events: [],
};

function open(device: Hardware, roles = EDITOR, more: Record<string, unknown> = {}) {
  const calls = stubFetch({
    [`GET /api/inventory/hardware/${device.id}`]: device,
    "GET /api/inventory/master-data": master,
    ...more,
  });
  render(<HardwareDetailPage hardwareId={device.id} tab="uebersicht" roles={roles} />);
  return calls;
}

describe("Gerät: bei wem", () => {
  it("zeigt Arbeitsplatz, Stellen und Person als Kette", async () => {
    open(detail, READER);
    const panel = await screen.findByRole("region", { name: "Bei wem" });
    expect(within(panel).getByRole("link", { name: "AP-002 · Raum 1.12" })).toHaveAttribute(
      "href",
      "/bestand/arbeitsplaetze/2",
    );
    expect(within(panel).getByRole("link", { name: "ST-012 Verkauf" })).toBeVisible();
    expect(within(panel).getByRole("link", { name: /Ina/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Zuordnung ändern" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Weitere Aktionen" })).toBeNull();
  });

  it("ändert nur die Zuordnung und schickt den bisherigen Stand mit", async () => {
    const calls = open(detail, EDITOR, {
      "GET /api/inventory/lookup": {
        items: [{ id: 21, label: "ST-021 Lager", detail: "" }],
        total: 1,
      },
      "PUT /api/inventory/hardware/2/holder": {
        ...detail,
        holder_ref: { kind: "stelle", id: 21, label: "ST-021 Lager" },
        workplace_id: null,
        position_id: 21,
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Zuordnung ändern" }));
    const dialog = screen.getByRole("dialog", { name: "Zuordnung ändern" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Stelle" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Zuordnung speichern" }));
    expect(within(dialog).getByText("Wähle die Stelle.")).toBeVisible();
    const field = within(dialog).getByRole("combobox", { name: /Neue Stelle/ });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Lager" } });
    fireEvent.click(await screen.findByRole("option", { name: /ST-021 Lager/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Zuordnung speichern" }));
    expect(await screen.findByText("Die Zuordnung ist geändert.")).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      position_id: 21,
      workplace_id: null,
      room_id: null,
      before_position_id: null,
      before_workplace_id: 2,
      before_room_id: null,
    });
  });

  it("behält bei „Niemandem“ den eigenen Raum und zeigt alle Personen", async () => {
    const location = {
      room_id: 9,
      room: "1.20 Lager",
      floor_id: 4,
      floor: "1. OG",
      section: "Bauteil 1",
      site: "Gebäude A",
      city: "Musterstadt",
    };
    const people = ["Ina", "Alex", "Kim", "Uli", "Toni", "Paula", "Lou"].map(person);
    const calls = open({ ...detail, people, location }, EDITOR, {
      "PUT /api/inventory/hardware/2/holder": detail,
    });
    const panel = await screen.findByRole("region", { name: "Bei wem" });
    expect(within(panel).queryByRole("link", { name: /Lou/ })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Alle 7 zeigen" }));
    expect(within(panel).getByRole("link", { name: /Lou/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Zuordnung ändern" }));
    const dialog = screen.getByRole("dialog", { name: "Zuordnung ändern" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Niemandem" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Zuordnung speichern" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
        workplace_id: null,
        room_id: 9,
        before_room_id: 9,
      }),
    );
  });

  it("führt offene Punkte in den Verleih und bietet dann kein Zuordnen an", async () => {
    open({
      ...detail,
      ...late,
      holder_ref: null,
      holder_positions: [],
      workplace_id: null,
      loan: { id: 5, number: "VL-5", person_name: "Paul Exempel", due_on: "2026-11-01" },
    });
    const panel = await screen.findByRole("region", { name: "1 Punkt zu klären" });
    expect(panel).toHaveTextContent("Rückgabe war am 01.11.2026 vereinbart");
    expect(screen.queryByRole("button", { name: "Zuordnen" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
    expect(screen.queryByRole("menuitem", { name: "Verleihen" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: /Verleih öffnen/ }));
    expect(window.location.pathname).toBe("/bestand/verleih/5");
  });

  it("verleiht ein freies Gerät gleich von hier aus", async () => {
    open({ ...detail, ...free, holder_ref: null, holder_positions: [], workplace_id: null });
    expect(await screen.findByRole("button", { name: "Zuordnen" })).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Verleihen" }));
    expect(window.location.pathname + window.location.search).toBe("/bestand/verleih/neu?geraet=1");
  });
});

describe("Symbol der Geräteart", () => {
  it.each([
    ["Notebook", "notebook"],
    ["Dockingstation", "dockingstation"],
    ["Monitor 27 Zoll", "monitor"],
    ["Mini-PC", "pc"],
    ["Smartphone", "telefon"],
    ["Multifunktionsdrucker", "drucker"],
    ["Kaffeemaschine", "geraet"],
  ])("%s", (kind, sign) => {
    expect(kindSign(kind)).toBe(sign);
  });
});
