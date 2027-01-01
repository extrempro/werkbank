import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupRuns } from "../../components/SortGroup";
import type { CaseSummary, PositionSummary, WorkplaceSummary } from "./api";
import { CasesPage } from "./CasesPage";
import { IssuesPage } from "./IssuesPage";
import { PositionsPage } from "./PositionsPage";
import { WorkplacesPage } from "./WorkplacesPage";

vi.mock("../../router", async (original) => ({
  ...(await original<typeof import("../../router")>()),
  navigate: vi.fn(),
  setLeaveGuard: vi.fn(),
  useSearchParam: () => "",
}));

beforeEach(() => window.localStorage.clear());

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
      if (url.endsWith("/export")) {
        return new Response(new Blob(["xlsx"]), { status: 200 });
      }
      const path = url.split("?")[0];
      const key = Object.keys(routes)
        .filter((route) => `${method} ${url}` === route || `${method} ${path}` === route)
        .sort((left, right) => right.length - left.length)[0];
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

function position(id: number, name: string, department: string): PositionSummary {
  return {
    id,
    number: `ST-00${id}`,
    name,
    department_id: department ? id : null,
    department,
    department_ref: department ? { id, name: department, color: "rot", short: "EK" } : null,
    person: null,
    workplaces: 0,
    hardware: 0,
    sites: "",
  };
}

const STOCK = {
  counts: { alle: 2, besetzt: 0, unbesetzt: 2, wechsel: 0 },
  todo: { total: 0, groups: [] },
};

const PREVIEW = {
  total: 2,
  affected: 2,
  groups: [{ kind: "aendern", count: 2, reason: "" }],
  samples: [
    { id: 1, title: "ST-001 Anna", before: "keine", after: "Einkauf" },
    { id: 2, title: "ST-002 Berta", before: "keine", after: "Einkauf" },
  ],
};

describe("groupRuns", () => {
  it("teilt eine gruppiert sortierte Liste in zusammenhängende Abschnitte", () => {
    const rows = [
      { id: 1, group: "A" },
      { id: 2, group: "A" },
      { id: 3, group: "" },
    ];
    expect(groupRuns(rows, (row) => row.group).map((run) => [run.key, run.rows.length])).toEqual([
      ["A", 2],
      ["", 1],
    ]);
    expect(groupRuns(rows, null)).toEqual([{ key: "", rows }]);
  });
});

describe("Stellen: Liste", () => {
  it("sortiert über den Spaltenkopf und gruppiert auf dem Server", async () => {
    const list = {
      items: [position(1, "Anna", "Einkauf"), position(2, "Berta", "")],
      total: 2,
      ids: [1, 2],
      groups: [
        { key: "Einkauf", count: 1 },
        { key: "", count: 1 },
      ],
      ...STOCK,
    };
    const calls = stubFetch({ "GET /api/inventory/positions": list });
    render(<PositionsPage roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("link", { name: "Anna" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Liste der Stellen" }).className).toContain(
      "table-sticky",
    );
    expect(screen.getByText("2 Stellen")).toBeTruthy();
    // Die Abteilung hat eine eigene Spalte gleich hinter der Stelle
    const cells = () =>
      within(screen.getByRole("link", { name: "Anna" }).closest("tr")!).getAllByRole("cell");
    expect(cells()[0]?.querySelector(".dept-tag")).toHaveClass("bereich-rot");
    expect(cells()[0]).toHaveTextContent("EKEinkauf");

    fireEvent.click(screen.getByRole("button", { name: /^Besetzt durch/ }));
    await waitFor(() =>
      expect(calls.some((call) => call.url.includes("sort=person-auf"))).toBe(true),
    );
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "abteilung" } });
    expect(await screen.findByRole("button", { name: /ohne Abteilung/ })).toBeTruthy();
    expect(calls.some((call) => call.url.includes("group=abteilung"))).toBe(true);
    const head = screen.getByRole("button", { name: /Einkauf/ });
    expect(head.textContent).toContain("1 Stelle");
    // Nach Abteilung gruppiert steht sie nur im Kopf der Gruppe
    expect(head.querySelector(".dept-tag")).toHaveClass("bereich-rot");
    expect(cells()).toHaveLength(3);
    expect(screen.queryByRole("columnheader", { name: "Abteilung" })).toBeNull();
    fireEvent.click(head);
    expect(screen.queryByRole("link", { name: "Anna" })).toBeNull();
  });

  it("setzt die Abteilung für die Auswahl im Fenster mit Vorschau", async () => {
    const calls = stubFetch({
      "GET /api/inventory/positions": {
        items: [position(1, "Anna", ""), position(2, "Berta", "")],
        total: 2,
        ids: [1, 2],
        ...STOCK,
      },
      "GET /api/inventory/master-data": {
        departments: [{ id: 7, name: "Einkauf", used: 0 }],
        kits: [],
        kinds: [],
        makers: [],
        reasons: [],
        purposes: [],
        rack_roles: [],
        kit_rows: [],
      },
      "POST /api/inventory/positions/bulk/preview": PREVIEW,
      "POST /api/inventory/positions/bulk/apply": { affected: 2, unchanged: 0, skipped: 0 },
    });
    render(<PositionsPage roles={["Bestand.Editor"]} />);
    await screen.findByRole("link", { name: "Anna" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(within(bar).getByText("2 Stellen ausgewählt")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "Bearbeiten" }));
    const panel = screen.getByRole("dialog", { name: "2 Stellen bearbeiten" });
    await waitFor(() => expect(within(panel).getAllByRole("option")).toHaveLength(3));
    fireEvent.change(within(panel).getByLabelText("Neue Abteilung"), { target: { value: "7" } });
    expect(await within(panel).findByText("ST-001 Anna")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "2 Stellen ändern" }));
    expect(await screen.findByText("2 Stellen geändert.")).toBeTruthy();
    const apply = calls.find((call) => call.url.endsWith("/positions/bulk/apply"));
    expect(apply?.body).toEqual({ ids: [1, 2], action: "setzen", value: "7" });

    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen zur Liste" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel-Export" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/positions/export"))?.body).toEqual({
        filter: "alle",
        liste: "",
        reason: "",
        hidden: false,
        department: null,
        q: "",
        sort: "",
        group: "",
      }),
    );
  });
});

describe("Arbeitsplätze: Liste", () => {
  it("löscht die Auswahl nach Bestätigung", async () => {
    const workplace = (id: number): WorkplaceSummary => ({
      id,
      number: `AP-00${id}`,
      name: "",
      shared: false,
      pool: false,
      purpose_id: null,
      purpose: null,
      department_id: null,
      department: null,
      department_ref: null,
      room_id: null,
      place: null,
      positions: [],
      kit_id: null,
      kit: null,
      complete: null,
      missing: 0,
      lacking: [],
      todo: false,
      kinds: [],
    });
    const calls = stubFetch({
      "GET /api/inventory/workplaces": {
        items: [workplace(1), workplace(2)],
        total: 2,
        ids: [1, 2],
        counts: {},
        todo: { total: 0, groups: [] },
      },
      "POST /api/inventory/workplaces/bulk/preview": {
        total: 2,
        affected: 1,
        groups: [
          { kind: "loeschen", count: 1, reason: "" },
          { kind: "nicht_moeglich", count: 1, reason: "hat noch Hardware" },
        ],
        samples: [],
      },
      "POST /api/inventory/workplaces/bulk/apply": { affected: 1, unchanged: 0, skipped: 1 },
    });
    render(<WorkplacesPage roles={["Bestand.Editor"]} />);
    await screen.findByRole("link", { name: "AP-001" });
    fireEvent.click(screen.getByRole("checkbox", { name: "AP-001 auswählen" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "AP-002 auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/hat noch Hardware/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "1 Arbeitsplatz löschen" }));
    expect(await screen.findByText("1 Arbeitsplatz gelöscht, 1 übersprungen.")).toBeTruthy();
    expect(calls.find((call) => call.url.endsWith("/workplaces/bulk/apply"))?.body).toEqual({
      ids: [1, 2],
      action: "loeschen",
    });
  });
});

describe("Vorgänge: Liste", () => {
  it("übernimmt gewählte Vorgänge und meldet große Mengen im Hintergrund", async () => {
    const entry = (id: number): CaseSummary => ({
      id,
      number: `V-00${id}`,
      kind: "neu",
      kind_label: "Neu in NinjaOne",
      status: "neu",
      title: `Gerät ${id}`,
      created_at: "2026-11-20T08:00:00Z",
      assignee: null,
    });
    stubFetch({
      "GET /api/inventory/cases": { cases: [entry(1), entry(2)], open: 2, total: 2, ids: [1, 2] },
      "GET /api/inventory/sync/status": { configured: false },
      "POST /api/inventory/cases/bulk/preview": { ...PREVIEW, samples: [] },
      "POST /api/inventory/cases/bulk/apply": {
        affected: 2,
        unchanged: 0,
        skipped: 0,
        queued: true,
      },
    });
    render(<CasesPage caseId={null} roles={["Bestand.Editor"]} />);
    await screen.findAllByText("Gerät 1");
    fireEvent.click(screen.getByRole("checkbox", { name: "Alle angezeigten Vorgänge auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "2 Vorgänge übernehmen" }));
    expect(await screen.findByText(/2 Vorgänge werden im Hintergrund bearbeitet/)).toBeTruthy();
  });
});

describe("Ausgaben: Liste", () => {
  it("zeigt die Trefferzahl, sortiert und exportiert", async () => {
    const calls = stubFetch({
      "GET /api/inventory/issues": {
        issues: [
          {
            id: 1,
            number: "A-001",
            person_name: "Ina Beispiel",
            position: "ST-001",
            reason: "neu",
            state: "vorbereitung",
            items: 1,
            tasks: 0,
            tasks_done: 0,
            created_at: "2026-11-20T08:00:00Z",
            handed_at: null,
          },
        ],
        preparing: 1,
        ready: 0,
        total: 1,
      },
    });
    render(<IssuesPage issueId={null} roles={["Bestand.Reader"]} />);
    expect(await screen.findByText("1 Ausgabe")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Sortieren"), { target: { value: "person-auf" } });
    await waitFor(() =>
      expect(calls.some((call) => call.url.includes("sort=person-auf"))).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: "Excel-Export" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/issues/export"))?.body).toEqual({
        state: "laufend",
        q: "",
        sort: "person-auf",
      }),
    );
  });
});
