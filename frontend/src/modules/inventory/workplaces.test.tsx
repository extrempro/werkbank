import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TICKETS_MEMBER } from "../../navigation";
import type { TicketRefs } from "../tickets/api";
import type { HardwareSummary, Workplace, WorkplaceSummary } from "./api";
import { WorkplaceDetailPage } from "./WorkplaceDetailPage";
import { WorkplacesPage } from "./WorkplacesPage";

const READER = ["Bestand.Reader"];
const EDITOR = ["Bestand.Editor"];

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

function device(id: number, name: string, kind: string): HardwareSummary {
  return {
    id,
    name,
    label: name,
    kind_id: id,
    kind,
    maker: null,
    model: null,
    serial: "",
    inventory_no: null,
    hostname: "",
    source: "hand",
    status: "aktiv",
    place: null,
    holder: null,
    use: "zugeordnet",
    people: [],
    where: null,
    lent: null,
    todo: [],
  };
}

const sitting = (id: number, person: string) => ({
  id,
  number: `ST-00${id}`,
  name: `Stelle ${id}`,
  person_name: person,
  person_oid: person ? `oid-${id}` : null,
});

const gap: WorkplaceSummary = {
  id: 1,
  number: "AP-001",
  name: "",
  shared: true,
  pool: false,
  purpose_id: null,
  purpose: null,
  department_id: null,
  department: null,
  department_ref: null,
  room_id: null,
  place: "1.12 · Gebäude A, 1. OG",
  room: "1.12",
  floor: "1. OG",
  site: "Gebäude A",
  site_id: 7,
  positions: [sitting(4, "Ina Beispiel"), sitting(5, "")],
  kit_id: 1,
  kit: "Büro",
  complete: false,
  missing: 3,
  lacking: [
    { label: "Monitor", count: 2 },
    { label: "Dock", count: 1 },
  ],
  todo: true,
  kinds: [
    { kind: "Notebook", count: 1 },
    { kind: "Telefon", count: 2 },
  ],
};
const vacant: WorkplaceSummary = {
  ...gap,
  id: 2,
  number: "AP-002",
  shared: false,
  positions: [],
  todo: false,
};
const pool: WorkplaceSummary = {
  ...gap,
  id: 3,
  number: "AP-003",
  shared: false,
  pool: true,
  purpose: "Desk-Sharing",
  department: "Einkauf",
  department_ref: { id: 2, name: "Einkauf", color: "blau", short: "EK" },
  positions: [],
  kit: null,
  kit_id: null,
  complete: null,
  missing: 0,
  lacking: [],
  todo: false,
  kinds: [],
};
const list = {
  items: [gap, vacant, pool],
  total: 3,
  ids: [1, 2, 3],
  groups: [],
  sites: [{ id: 7, name: "Gebäude A, Musterstadt", short: "Gebäude A", color: "orange" }],
  counts: { alle: 3, einzeln: 1, geteilt: 1, pool: 1, frei: 1, unvollstaendig: 2 },
  todo: {
    total: 5,
    groups: [
      { reason: "Monitor", count: 5, several: 2, workplace_id: null },
      { reason: "Dock", count: 1, several: 0, workplace_id: 1 },
    ],
  },
};
const detail: Workplace = {
  ...gap,
  note: "",
  location: null,
  spot_x: null,
  spot_y: null,
  created_at: "2026-12-01T08:00:00Z",
  hardware_list: [device(11, "Telefon A", "Telefon")],
  equipment: {
    kit: "Büro",
    complete: false,
    missing: 2,
    rows: [
      {
        label: "Rechner",
        need: 1,
        have: 1,
        kinds: ["Notebook"],
        devices: [{ ...device(10, "Notebook A", "Notebook"), holder: "ST-004 Stelle 4" }],
      },
      { label: "Monitor", need: 2, have: 0, kinds: ["Monitor"], devices: [] },
    ],
    others: [device(11, "Telefon A", "Telefon")],
  },
  events: [],
};
const ticket = (number: number, status: "new" | "closed", person = "Ina Beispiel") => ({
  number,
  subject: `Anliegen ${number}`,
  status,
  person,
  person_oid: "oid-4",
});

beforeEach(() => window.history.replaceState(null, "", "/bestand/arbeitsplaetze"));

describe("Arbeitsplätze: Standort", () => {
  it("zeigt ihn als Marke unter dem Raum und am Kopf der Gruppe", async () => {
    window.history.replaceState(null, "", "/bestand/arbeitsplaetze?gruppe=standort");
    const homeless = { ...vacant, place: null, room: null, floor: null, site: null, site_id: null };
    stubFetch({
      "GET /api/inventory/workplaces": { ...list, items: [gap, homeless] },
      "GET /api/inventory/master-data": {},
    });
    render(<WorkplacesPage roles={["Bestand.Reader"]} />);
    const row = (await screen.findByRole("link", { name: /AP-001/ })).closest("tr")!;
    const cell = row.querySelector('td[data-label="Raum"]')!;
    expect(cell).toHaveTextContent("1.121. OGGebäude A");
    expect(cell.querySelector(".site-tag")).toHaveClass("bereich-orange");
    const head = screen.getByRole("button", { name: /^Gebäude A/ });
    expect(head.querySelector(".site-tag")).toHaveClass("bereich-orange");
    expect(screen.getByRole("button", { name: /^ohne Standort/ })).toBeVisible();
    const other = screen.getByRole("link", { name: /AP-002/ }).closest("tr")!;
    expect(other.querySelector('td[data-label="Raum"]')).toHaveTextContent("keiner");
  });

  it("trennt gleichnamige Standorte aus zwei Städten", async () => {
    window.history.replaceState(null, "", "/bestand/arbeitsplaetze?gruppe=standort");
    const twin = { ...vacant, site: gap.site, site_id: 99 };
    stubFetch({
      "GET /api/inventory/workplaces": {
        ...list,
        items: [gap, twin],
        sites: [
          ...list.sites,
          { id: 99, name: "Gebäude A, Zweitstadt", short: "Gebäude A, Zweitstadt", color: "pink" },
        ],
      },
      "GET /api/inventory/master-data": {},
    });
    render(<WorkplacesPage roles={["Bestand.Reader"]} />);
    const head = await screen.findByRole("button", { name: /^Gebäude A, Zweitstadt/ });
    expect(head.querySelector(".site-tag")).toHaveClass("bereich-pink");
    expect(screen.getAllByRole("button", { name: /^Gebäude A/ })).toHaveLength(2);
  });
});

describe("Arbeitsplätze: Liste", () => {
  const rowOf = (name: string) => screen.getByRole("link", { name }).closest("tr") as HTMLElement;

  it("nennt Raum, Personen, Geräte und was fehlt", async () => {
    stubFetch({ "GET /api/inventory/workplaces": list });
    render(<WorkplacesPage roles={READER} />);
    await screen.findByRole("link", { name: "AP-001" });
    const first = rowOf("AP-001");
    expect(first).toHaveTextContent("Ina Beispiel");
    expect(first).toHaveTextContent("Stelle 5, unbesetzt");
    expect(first).toHaveTextContent("Notebook, 2 x Telefon");
    expect(first).toHaveTextContent("fehlt: 2 x Monitor, Dock");
    expect(first).toHaveAttribute("data-klaeren");
    // Am freien Platz fehlt auch etwas, aber niemandem
    expect(rowOf("AP-002")).toHaveTextContent("frei");
    expect(rowOf("AP-002")).not.toHaveAttribute("data-klaeren");
    expect(rowOf("AP-003")).toHaveTextContent("Pool EKEinkaufDesk-Sharing");
    expect(rowOf("AP-003")).toHaveTextContent("ohne Vorlage");
    expect(screen.getByRole("button", { name: /^Frei/ })).toHaveTextContent("1");
  });

  it("filtert nach dem fehlenden Teil und merkt es in der Adresse", async () => {
    const calls = stubFetch({ "GET /api/inventory/workplaces": list });
    render(<WorkplacesPage roles={READER} />);
    const todo = await screen.findByRole("region", { name: "5 Arbeitsplätze zu klären" });
    expect(todo).toHaveTextContent("bei 2 davon fehlen mehrere");
    expect(within(todo).getByRole("button", { name: "Ansehen, Dock fehlt" })).toBeTruthy();
    fireEvent.click(within(todo).getByRole("button", { name: "5 zeigen, Monitor fehlt" }));
    await waitFor(() => expect(calls.at(-1)?.url).toContain("reason=Monitor"));
    expect(window.location.search).toBe("?grund=Monitor");
    fireEvent.click(
      await screen.findByRole("button", { name: "Wieder alle zeigen, Monitor fehlt" }),
    );
    await waitFor(() => expect(window.location.search).toBe(""));
  });
});

describe("Arbeitsplätze: Seite", () => {
  const tickets: TicketRefs = {
    items: [ticket(7, "new"), ticket(8, "closed")],
    hidden: 1,
    open: 1,
    total: 2,
  };
  const open = (roles: string[], entry: Workplace = detail, more: Record<string, unknown> = {}) => {
    const calls = stubFetch({
      "GET /api/inventory/workplaces/1": entry,
      "GET /api/tickets/by-workplace/1": tickets,
      ...more,
    });
    render(<WorkplaceDetailPage workplaceId={1} tab="uebersicht" roles={roles} />);
    return calls;
  };

  it("zeigt, was die Vorlage verlangt, was fehlt und was außerdem da ist", async () => {
    open(READER);
    const kit = await screen.findByRole("list", { name: "Ausstattung von AP-001" });
    expect(kit).toHaveTextContent("2 x Monitor fehlen");
    expect(kit).toHaveTextContent("gehört zur Stelle ST-004 Stelle 4");
    const others = screen.getByRole("list", { name: "Außerdem an AP-001" });
    expect(within(others).getByRole("link", { name: "Telefon A" })).toBeTruthy();
    // Lesen heißt: nichts zuordnen, nichts bearbeiten
    expect(screen.queryByRole("button", { name: /zuordnen|Bearbeiten/i })).toBeNull();
  });

  it("ordnet ein freies Gerät von der fehlenden Zeile aus zu", async () => {
    const calls = open(EDITOR, detail, {
      "GET /api/inventory/lookup": {
        items: [{ id: 30, label: "Monitor 27 Zoll", detail: "Lager" }],
        total: 1,
      },
      "PUT /api/inventory/hardware/30/holder": {},
    });
    fireEvent.click(await screen.findByRole("button", { name: "Monitor zuordnen" }));
    const dialog = screen.getByRole("dialog", { name: "Monitor zuordnen" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Zuordnen" }));
    expect(dialog).toHaveTextContent("Wähle ein Gerät.");
    fireEvent.focus(within(dialog).getByRole("combobox", { name: /Freies Gerät/ }));
    fireEvent.change(within(dialog).getByRole("combobox", { name: /Freies Gerät/ }), {
      target: { value: "Mon" },
    });
    fireEvent.click(await within(dialog).findByRole("option", { name: /Monitor 27 Zoll/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Zuordnen" }));
    expect(
      await screen.findByText("Monitor 27 Zoll ist zugeordnet: Arbeitsplatz AP-001."),
    ).toBeTruthy();
    // Nur freie Geräte, und der Raum bleibt beim Vergleich außen vor
    expect(calls.find((call) => call.url.includes("/lookup"))?.url).toContain("free=true");
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      position_id: null,
      workplace_id: 1,
      room_id: null,
      before_position_id: null,
      before_workplace_id: null,
    });
  });

  it("zeigt offene Tickets zuerst, erledigte erst auf Knopfdruck, fremde als Zahl", async () => {
    open([...READER, TICKETS_MEMBER]);
    const panel = await screen.findByRole("region", { name: "Tickets der Personen hier" });
    await within(panel).findByRole("link", { name: "Anliegen 7" });
    expect(panel).toHaveTextContent("Ina Beispiel");
    expect(within(panel).queryByRole("link", { name: "Anliegen 8" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "1 erledigtes zeigen" }));
    expect(within(panel).getByRole("link", { name: "Anliegen 8" })).toBeTruthy();
    expect(panel).toHaveTextContent(
      "Ein weiteres Ticket liegt in einem Bereich, den du nicht siehst.",
    );
    Element.prototype.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole("button", { name: "1 offen" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Tickets der Personen hier" })).toHaveFocus(),
    );
  });

  it("fragt ohne Rechte im Ticketsystem und beim Pool keine Tickets ab", async () => {
    const calls = open(READER);
    await screen.findByRole("list", { name: "Ausstattung von AP-001" });
    expect(screen.queryByText(/Tickets/)).toBeNull();
    expect(calls.some((call) => call.url.includes("/tickets/"))).toBe(false);
  });

  it("löscht nur ohne Hardware und sagt sonst, warum nicht", async () => {
    open(EDITOR);
    fireEvent.click(await screen.findByRole("button", { name: /Weitere Aktionen|mehr/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Arbeitsplatz löschen" }));
    expect(await screen.findByText(/hängt noch Hardware/)).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
