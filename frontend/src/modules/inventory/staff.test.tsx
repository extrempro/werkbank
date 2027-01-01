import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  equipmentLabel,
  kitProblem,
  parsePositionPath,
  parseWorkplacePath,
  positionPath,
  spotInRoom,
  workplaceName,
  workplacePath,
  type HardwareSummary,
  type Position,
  type PositionSummary,
  type Workplace,
  type WorkplaceSummary,
} from "./api";
import { PositionDetailPage } from "./PositionDetailPage";
import { PositionsPage } from "./PositionsPage";
import { WorkplaceDetailPage } from "./WorkplaceDetailPage";
import { WorkplacesPage } from "./WorkplacesPage";
import { navigate } from "../../router";

vi.mock("../../router", async (original) => ({
  ...(await original<typeof import("../../router")>()),
  navigate: vi.fn(),
  setLeaveGuard: vi.fn(),
  useSearchParam: () => "",
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes)
        .filter(
          (route) => `${method} ${url}` === route || `${method} ${url}`.startsWith(`${route}?`),
        )
        .sort((left, right) => right.length - left.length)[0];
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

const summary: PositionSummary = {
  id: 4,
  number: "ST-004",
  name: "Sachbearbeitung Einkauf",
  department_id: 2,
  department: "Einkauf",
  department_ref: { id: 2, name: "Einkauf", color: "blau", short: "EK" },
  person: {
    oid: "11111111-2222-3333-4444-555555555555",
    name: "Alex Beispiel",
    upn: "alex@example.com",
  },
  workplaces: 1,
  hardware: 1,
  sites: "Haus Nord",
  seats: [{ id: 2, number: "AP-002", room: "0.12", place: "0.12 · Haus Nord, EG", shared: false }],
  kinds: [{ kind: "Notebook", count: 1 }],
};

const bestand = {
  counts: { alle: 2, besetzt: 1, unbesetzt: 1, wechsel: 0 },
  todo: { total: 0, groups: [] },
};

const position: Position = {
  ...summary,
  note: "",
  created_at: "2026-11-20T08:00:00Z",
  workplace_list: [
    { id: 2, number: "AP-002", name: "Fenster", shared: false, place: "0.12 · Haus Nord, EG" },
  ],
  hardware_list: [device(1, "Notebook 1", "Notebook")],
  workplace_hardware: [
    {
      workplace: { id: 3, number: "AP-003", name: "", shared: true, place: "0.14 · Haus Nord, EG" },
      positions: 3,
      devices: [device(2, "Monitor links", "Monitor")],
    },
  ],
  events: [{ occurred_at: "2026-11-20T08:00:00Z", who: "Bernd Bestand", text: "Stelle angelegt" }],
};

function device(id: number, name: string, kind: string): HardwareSummary {
  return {
    id,
    name,
    label: name,
    kind_id: id,
    kind,
    maker: null,
    model: null,
    serial: `SN-${id}`,
    inventory_no: null,
    hostname: "",
    source: "hand",
    status: "aktiv",
    place: null,
    holder: null,
    use: "frei",
    people: [],
    where: null,
    lent: null,
    todo: [],
  };
}

const workplaceSummary: WorkplaceSummary = {
  id: 2,
  number: "AP-002",
  name: "Fenster",
  shared: false,
  pool: false,
  purpose_id: null,
  purpose: null,
  department_id: null,
  department: null,
  department_ref: null,
  room_id: 9,
  place: "0.12 · Haus Nord, EG",
  positions: [
    { id: 4, number: "ST-004", name: "Sachbearbeitung Einkauf", person_name: "Alex Beispiel" },
  ],
  kit_id: 1,
  kit: "Büro Standard",
  complete: false,
  missing: 1,
  lacking: [{ label: "Monitor", count: 1 }],
  todo: true,
  kinds: [{ kind: "Notebook", count: 1 }],
};

const workplace: Workplace = {
  ...workplaceSummary,
  note: "",
  location: null,
  spot_x: null,
  spot_y: null,
  created_at: "2026-11-20T08:00:00Z",
  hardware_list: [],
  equipment: {
    kit: "Büro Standard",
    complete: false,
    missing: 1,
    rows: [
      {
        label: "Rechner",
        need: 1,
        have: 1,
        kinds: ["Notebook"],
        devices: [device(1, "Notebook A", "Notebook")],
      },
      {
        label: "Monitor",
        need: 2,
        have: 1,
        kinds: ["Monitor"],
        devices: [device(2, "Monitor 1", "Monitor")],
      },
    ],
    others: [device(3, "Telefon 1", "Telefon")],
  },
  events: [],
};

describe("Stellen und Arbeitsplätze: Hilfsfunktionen", () => {
  it("baut und liest die Pfade", () => {
    expect(positionPath(4)).toBe("/bestand/stellen/4");
    expect(positionPath(4, "verlauf")).toBe("/bestand/stellen/4/verlauf");
    expect(parsePositionPath("/bestand/stellen/4/hardware")).toEqual({
      id: 4,
      tab: "uebersicht",
    });
    expect(parsePositionPath("/bestand/stellen/4/uebersicht")).toBeNull();
    expect(parsePositionPath("/bestand/stellen/4/unbekannt")).toBeNull();
    expect(parsePositionPath("/bestand/stellen")).toBeNull();
    expect(workplacePath(2, "verlauf")).toBe("/bestand/arbeitsplaetze/2/verlauf");
    // Frühere Reiter stehen im Überblick, alte Links gelten weiter
    expect(parseWorkplacePath("/bestand/arbeitsplaetze/2/ausstattung")).toEqual({
      id: 2,
      tab: "uebersicht",
    });
    expect(parseWorkplacePath("/bestand/arbeitsplaetze/2")).toEqual({ id: 2, tab: "uebersicht" });
  });

  it("beschriftet", () => {
    expect(equipmentLabel({ complete: null, missing: 0 })).toBe("keine Vorlage");
    expect(equipmentLabel({ complete: true, missing: 0 })).toBe("vollständig");
    expect(equipmentLabel({ complete: false, missing: 2 })).toBe("2 fehlen");
    expect(workplaceName({ number: "AP-003" })).toBe("AP-003");
  });

  it("prüft Vorlagen", () => {
    expect(kitProblem(" ", [])).toMatch(/Namen/);
    expect(kitProblem("Büro", [])).toMatch(/mindestens eine Zeile/);
    expect(kitProblem("Büro", [{ label: "Monitor", count: "2", kindIds: [] }])).toMatch(/Art/);
    expect(kitProblem("Büro", [{ label: "Monitor", count: "12", kindIds: [1] }])).toMatch(
      /1 und 9/,
    );
    expect(kitProblem("Büro", [{ label: " Monitor ", count: "2", kindIds: [1] }])).toEqual([
      { label: "Monitor", count: 2, kind_ids: [1] },
    ]);
  });
});

describe("Stellen: Seiten", () => {
  it("zeigt die Liste ohne Anlegen für Lesende", async () => {
    stubFetch({ "GET /api/inventory/positions": { items: [summary], total: 1, ...bestand } });
    render(<PositionsPage roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("link", { name: "Sachbearbeitung Einkauf" })).toBeTruthy();
    expect(screen.getByText("Alex Beispiel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stelle anlegen" })).toBeNull();
  });

  it("lädt weitere Stellen nach", async () => {
    const second = { ...summary, id: 5, number: "ST-005", name: "Lager" };
    const calls = stubFetch({
      "GET /api/inventory/positions": { items: [summary], total: 2, ...bestand },
      "GET /api/inventory/positions?offset=1": { items: [second], total: 2, ...bestand },
    });
    render(<PositionsPage roles={["Bestand.Reader"]} />);
    expect(await screen.findByText("1 von 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Weitere \d+ anzeigen$/ }));
    expect(await screen.findByRole("link", { name: "Lager" })).toBeTruthy();
    expect(screen.getByText("2 von 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Weitere \d+ anzeigen$/ })).toBeNull();
    expect(calls.map((call) => call.url)).toContain("/api/inventory/positions?offset=1");
  });

  it("sucht eine Person in Entra und legt die Stelle an", async () => {
    const calls = stubFetch({
      "GET /api/inventory/positions": { items: [], total: 0, ...bestand },
      "GET /api/inventory/master-data": {
        kinds: [],
        makers: [],
        reasons: [],
        departments: [{ id: 2, name: "Einkauf", used: 0 }],
        kits: [],
      },
      "GET /api/inventory/people": [
        {
          oid: "11111111-2222-3333-4444-555555555555",
          name: "Alex Beispiel",
          upn: "alex@example.com",
        },
      ],
      "POST /api/inventory/positions": position,
    });
    render(<PositionsPage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Stelle anlegen" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Bezeichnung" }), {
      target: { value: "Sachbearbeitung Einkauf" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Einkauf" }));
    fireEvent.change(screen.getByRole("combobox", { name: /Wer besetzt die Stelle/ }), {
      target: { value: "alex" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /Alex Beispiel/ }));
    expect(screen.getByRole("button", { name: /ändern: Alex Beispiel/ })).toBeTruthy();
    expect(calls.some((call) => call.url === "/api/inventory/people?q=alex")).toBe(true);

    const form = screen.getByRole("dialog", { name: "Stelle anlegen" });
    fireEvent.click(within(form).getByRole("button", { name: "Stelle anlegen" }));
    await vi.waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      name: "Sachbearbeitung Einkauf",
      department_id: 2,
      staff_group: "",
      person: {
        oid: "11111111-2222-3333-4444-555555555555",
        name: "Alex Beispiel",
        upn: "alex@example.com",
      },
      person_text: "",
      note: "",
      outside_list: false,
    });
  });

  it("zeigt in der Liste Person, Raum und Geräte", async () => {
    const next = {
      ...summary,
      successor: {
        entry_id: 9,
        name: "Kim Probe",
        first_day: "2027-02-01",
        leave_on: null,
        confirmed: false,
        person_oid: null,
      },
    };
    const calls = stubFetch({
      "GET /api/inventory/positions": { items: [next], total: 1, ...bestand },
      "GET /api/inventory/positions?filter=wechsel": { items: [next], total: 1, ...bestand },
    });
    render(<PositionsPage roles={["Bestand.Reader"]} />);
    const row = (await screen.findByRole("link", { name: "Sachbearbeitung Einkauf" })).closest(
      "tr",
    )!;
    expect(row.textContent).toContain("Raum 0.12");
    expect(row.textContent).toContain("AP-002 · Haus Nord, EG");
    expect(row.textContent).toContain("ab 01.02.2027");
    expect(within(row).getByTitle("Notebook")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Wechsel steht an · 0" }));
    await vi.waitFor(() =>
      expect(calls.some((call) => call.url.includes("filter=wechsel"))).toBe(true),
    );
  });

  it("fasst offene Punkte zusammen und führt zum einzigen Fall", async () => {
    stubFetch({
      "GET /api/inventory/positions": {
        items: [
          {
            ...summary,
            todo: [{ reason: "personalliste", exit_id: null, entry_id: null, first_day: null }],
          },
        ],
        total: 1,
        counts: bestand.counts,
        todo: { total: 1, groups: [{ reason: "personalliste", count: 1, position_id: 4 }] },
      },
    });
    render(<PositionsPage roles={["Bestand.Reader"]} />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Ansehen, Nicht in der letzten Personalliste/ }),
    );
    expect(navigate).toHaveBeenCalledWith("/bestand/stellen/4");
  });

  it("zeigt im Überblick Geräte getrennt nach Stelle und Arbeitsplatz", async () => {
    stubFetch({ "GET /api/inventory/positions/4": position });
    render(<PositionDetailPage positionId={4} tab="uebersicht" roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("heading", { name: "Geräte (2)" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "AP-002" })).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Gehört zur Stelle" })).getByRole("link", {
        name: "Notebook 1",
      }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Am Arbeitsplatz AP-003" })).getByRole("link", {
        name: "Monitor links",
      }),
    ).toBeTruthy();
    expect(screen.getByText(/geteilt mit 2 weiteren Stellen/)).toBeTruthy();
    // Lesende ordnen nichts zu und sehen ohne Rechte im Ticketsystem keine Tickets
    expect(screen.queryByRole("button", { name: "Gerät zuordnen" })).toBeNull();
    expect(screen.queryByRole("heading", { name: /Tickets/ })).toBeNull();
  });

  it("zeigt Zuständigkeiten, Software und Verleih an der Stelle", async () => {
    stubFetch({
      "GET /api/inventory/positions/4": position,
      "GET /api/inventory/positions/4/links": {
        duties: [
          {
            key: "z3",
            kind: "laufwerk",
            name: "Ablage",
            link: "/bestand/zustaendigkeiten?auswahl=3",
            roles: ["Leitung"],
          },
        ],
        software: [{ id: 5, name: "Planung", quota_id: 6, quota_name: "Standard", follows: false }],
        software_hidden: false,
        loans: [
          {
            id: 9,
            number: "VL-9",
            start_on: "2026-11-01",
            planned: false,
            due_on: "2026-12-01",
            overdue: true,
            devices: ["Beamer"],
          },
          {
            id: 10,
            number: "VL-10",
            start_on: "2027-02-01",
            planned: true,
            due_on: "2027-02-08",
            overdue: false,
            devices: ["Kamera"],
          },
        ],
      },
    });
    render(<PositionDetailPage positionId={4} tab="uebersicht" roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("heading", { name: /Zuständig für \(1\)/ })).toBeTruthy();
    const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
    expect(href("Ablage")).toBe("/bestand/zustaendigkeiten?auswahl=3");
    expect(href("Planung")).toBe("/bestand/software/5/nutzer");
    expect(href("Beamer")).toBe("/bestand/verleih/9");
    expect(screen.getByText(/überfällig seit/)).toBeTruthy();
    expect(screen.getByText(/geplant ab 01.02.2027/)).toBeTruthy();
  });

  it("nennt ohne Recht auf Software nur, dass es Zugänge gibt", async () => {
    stubFetch({
      "GET /api/inventory/positions/4": position,
      "GET /api/inventory/positions/4/links": {
        duties: [],
        software: [],
        software_hidden: true,
        loans: [],
      },
    });
    render(<PositionDetailPage positionId={4} tab="uebersicht" roles={["Bestand.Reader"]} />);
    expect(await screen.findByText(/nur mit Leserecht für Software/)).toBeTruthy();
    expect(screen.getByText("Die Stelle ist für nichts eingetragen.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^Verleih/ })).toBeNull();
  });

  it("führt vom offenen Punkt dorthin, wo er geklärt wird", async () => {
    stubFetch({
      "GET /api/inventory/positions/4": {
        ...position,
        todo: [{ reason: "konto", exit_id: 7, entry_id: null, first_day: null }],
        workplace_list: [
          { ...position.workplace_list[0], lacking: [{ label: "Monitor", count: 2 }] },
        ],
      },
    });
    render(<PositionDetailPage positionId={4} tab="uebersicht" roles={["Bestand.Reader"]} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Austritt öffnen/ }));
    expect(navigate).toHaveBeenCalledWith("/bestand/austritte?auswahl=7");
    expect(screen.getByText(/2 x Monitor/)).toBeTruthy();
  });

  it("ordnet ein Gerät der Stelle oder ihrem Arbeitsplatz zu", async () => {
    const calls = stubFetch({
      "GET /api/inventory/positions/4": position,
      "GET /api/inventory/lookup": {
        items: [{ id: 8, label: "Monitor B", detail: "Monitor" }],
        total: 1,
      },
      "PUT /api/inventory/hardware/8/holder": {},
    });
    render(<PositionDetailPage positionId={4} tab="uebersicht" roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Gerät zuordnen" }));
    const dialog = screen.getByRole("dialog", { name: "Gerät zuordnen" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: /Freies Gerät/ }), {
      target: { value: "Moni" },
    });
    fireEvent.click(await within(dialog).findByRole("option", { name: /Monitor B/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Arbeitsplatz AP-002" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Zuordnen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
        position_id: null,
        workplace_id: 2,
      }),
    );
    expect(await screen.findByText(/Monitor B ist zugeordnet: Arbeitsplatz AP-002/)).toBeTruthy();
  });

  it("zeigt den Verlauf und löscht nicht, solange etwas an der Stelle hängt", async () => {
    stubFetch({ "GET /api/inventory/positions/4": position });
    render(<PositionDetailPage positionId={4} tab="verlauf" roles={["Bestand.Editor"]} />);
    expect(await screen.findByText("Stelle angelegt")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Stelle löschen" }));
    expect((await screen.findByRole("alert")).textContent).toContain("hängt noch Hardware");
  });
});

describe("Arbeitsplätze: Platz im Raum", () => {
  const location = {
    room_id: 9,
    room: "0.12",
    floor_id: 4,
    floor: "Erdgeschoss",
    section: "Bauteil A",
    site: "Haus Nord",
    city: "Musterstadt",
  };
  const floor = {
    id: 4,
    name: "Erdgeschoss",
    position: 0,
    section_id: 3,
    section: "Bauteil A",
    site_id: 2,
    site: "Haus Nord",
    city_id: 1,
    city: "Musterstadt",
    plan: null,
    rooms: [{ id: 9, name: "0.12", x: 10, y: 20, w: 40, h: 20, hardware: 0 }],
    workplaces: [],
  };

  it("rechnet einen Punkt der Etage in den Raum um", () => {
    expect(spotInRoom({ x: 20, y: 30 }, { x: 10, y: 20, w: 40, h: 20 })).toEqual({ x: 25, y: 50 });
    expect(spotInRoom({ x: 60, y: 30 }, { x: 10, y: 20, w: 40, h: 20 })).toBeNull();
  });

  it("setzt den Platz mit Zahlen und zeigt die Ortszeile", async () => {
    const placed = { ...workplace, location, spot_x: 25, spot_y: 50 };
    const calls = stubFetch({
      "GET /api/inventory/workplaces/2": { ...workplace, location },
      "GET /api/inventory/whereabouts/arbeitsplatz/2": {
        via: null,
        floors: [{ floor_id: 4, rooms: [location], workplace_ids: [2] }],
      },
      "GET /api/inventory/floors/4": floor,
      "PUT /api/inventory/workplaces/2/spot": placed,
    });
    render(<WorkplaceDetailPage workplaceId={2} tab="uebersicht" roles={["Bestand.Editor"]} />);
    expect(await screen.findByRole("link", { name: "0.12, Erdgeschoss" })).toBeTruthy();
    expect(screen.getByText("Haus Nord", { selector: ".asset-facts .site-tag *" })).toBeVisible();
    expect(await screen.findByText("Der Platz im Raum ist noch nicht gesetzt.")).toBeTruthy();
    expect(screen.queryByLabelText("Bezeichnung")).toBeNull();
    fireEvent.click(screen.getByText("Platz mit Zahlen eingeben"));
    fireEvent.change(screen.getByLabelText("Von links im Raum (%)"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Von oben im Raum (%)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Platz speichern" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ x: 25, y: 50 }),
    );
  });
});

describe("Arbeitsplätze: anlegen", () => {
  const floor = {
    id: 4,
    name: "Erdgeschoss",
    position: 0,
    section_id: 3,
    section: "Bauteil A",
    site_id: 2,
    site: "Haus Nord",
    city_id: 1,
    city: "Musterstadt",
    plan: { url: "/api/inventory/floors/4/plan?v=1", width: 1600, height: 1000, rotation: 0 },
    rooms: [{ id: 9, name: "0.12", x: 10, y: 20, w: 40, h: 20, hardware: 0 }],
    workplaces: [],
  };

  it("verlangt einen Raum, zeigt den Grundriss und sucht Stellen", async () => {
    const calls = stubFetch({
      "GET /api/inventory/workplaces": {
        items: [],
        total: 0,
        counts: {},
        todo: { total: 0, groups: [] },
      },
      "GET /api/inventory/assignees": { positions: [], workplaces: [] },
      "GET /api/inventory/locations": { cities: [] },
      "GET /api/inventory/master-data": {
        kinds: [],
        makers: [],
        reasons: [],
        departments: [{ id: 5, name: "Abt. Beispiel", used: 0 }],
        purposes: [{ id: 3, name: "Desk-Sharing", used: 0 }],
        rack_roles: [],
        kits: [],
      },
      // Eine Antwort für beide Suchen: Raum und Stelle
      "GET /api/inventory/lookup": {
        items: [
          { id: 9, label: "Raum 0.12", detail: "Musterstadt / Haus Nord", floor_id: 4 },
          { id: 4, label: "ST-004 Einkauf", detail: "Alex Beispiel" },
        ],
        total: 2,
      },
      "GET /api/inventory/floors/4": floor,
      "POST /api/inventory/workplaces": { id: 12 },
    });
    render(<WorkplacesPage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Arbeitsplatz anlegen" }));
    const form = await screen.findByRole("dialog", { name: "Arbeitsplatz anlegen" });
    fireEvent.click(within(form).getByRole("button", { name: "Arbeitsplatz anlegen" }));
    expect((await within(form).findAllByRole("alert"))[0]).toHaveTextContent(
      "Raum: Wähle einen Raum.",
    );
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    const room = within(form).getByRole("combobox", { name: "Raum" });
    fireEvent.focus(room);
    fireEvent.change(room, { target: { value: "0.12" } });
    fireEvent.click(await within(form).findByRole("option", { name: /Raum 0\.12/ }));
    // Gleich darunter der Grundriss der Etage, der Platz ist freiwillig
    expect(await within(form).findByText(/Freiwillig: Klick im Grundriss/)).toBeTruthy();

    const position = within(form).getByRole("combobox", { name: "Stelle hinzufügen" });
    fireEvent.focus(position);
    fireEvent.change(position, { target: { value: "einkauf" } });
    fireEvent.click(await within(form).findByRole("option", { name: /ST-004 Einkauf/ }));
    expect(within(form).getByText("ST-004 Einkauf")).toBeTruthy();

    fireEvent.click(within(form).getByRole("button", { name: "Arbeitsplatz anlegen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({
        room_id: 9,
        shared: false,
        pool: false,
        purpose_id: null,
        department_id: null,
        kit_id: null,
        position_ids: [4],
        note: "",
      }),
    );
  });

  it("legt einen Pool-Arbeitsplatz mit Zweck und Abteilung an, ohne Stellen", async () => {
    const calls = stubFetch({
      "GET /api/inventory/workplaces": {
        items: [],
        total: 0,
        counts: {},
        todo: { total: 0, groups: [] },
      },
      "GET /api/inventory/assignees": { positions: [], workplaces: [] },
      "GET /api/inventory/locations": { cities: [] },
      "GET /api/inventory/master-data": {
        kinds: [],
        makers: [],
        reasons: [],
        departments: [{ id: 5, name: "Abt. Beispiel", used: 0 }],
        purposes: [{ id: 3, name: "Desk-Sharing", used: 0 }],
        rack_roles: [],
        kits: [],
      },
      "GET /api/inventory/lookup": {
        items: [{ id: 9, label: "Raum 0.12", detail: "Musterstadt / Haus Nord", floor_id: 4 }],
        total: 1,
      },
      "GET /api/inventory/floors/4": floor,
      "POST /api/inventory/workplaces": { id: 13 },
    });
    render(<WorkplacesPage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Arbeitsplatz anlegen" }));
    const form = await screen.findByRole("dialog", { name: "Arbeitsplatz anlegen" });
    const room = within(form).getByRole("combobox", { name: "Raum" });
    fireEvent.focus(room);
    fireEvent.change(room, { target: { value: "0.12" } });
    fireEvent.click(await within(form).findByRole("option", { name: /Raum 0\.12/ }));

    fireEvent.click(within(form).getByRole("button", { name: "Pool-Arbeitsplatz" }));
    // Beim Pool gibt es keine Stellen
    expect(within(form).queryByRole("combobox", { name: "Stelle hinzufügen" })).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Arbeitsplatz anlegen" }));
    expect((await within(form).findAllByRole("alert"))[0]).toHaveTextContent(
      "Zweck: Wähle den Zweck.",
    );
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    fireEvent.click(within(form).getByRole("radio", { name: "Desk-Sharing" }));
    fireEvent.click(within(form).getByRole("radio", { name: "Abt. Beispiel" }));
    fireEvent.click(within(form).getByRole("button", { name: "Arbeitsplatz anlegen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({
        room_id: 9,
        shared: false,
        pool: true,
        purpose_id: 3,
        department_id: 5,
        kit_id: null,
        position_ids: [],
        note: "",
      }),
    );
  });
});
