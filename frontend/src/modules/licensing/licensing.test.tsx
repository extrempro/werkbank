import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { areasFor } from "../../navigation";
import type { Org, Overview, Package, Position } from "./api";
import { LicensingOverviewPage } from "./LicensingOverviewPage";
import { PackagesPage } from "./PackagesPage";
import { PositionsPage } from "./PositionsPage";
import { DeviationsPage } from "./DeviationsPage";
import { ImportPage } from "./ImportPage";
import { QuotasPage } from "./QuotasPage";
import { InventoryLicenseBlock } from "./InventoryLicenseBlock";
import type { DeviationList, ImportCheck, Quota } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

const PACKAGES: Package[] = [
  {
    id: 1,
    name: "E3 full",
    note: "",
    group_oid: "11111111-1111-1111-1111-111111111111",
    group_name: "LIC-E3-Full",
    sku_id: "sku-e3",
    sku_name: "Microsoft 365 E3",
    kind: "basis",
    services: [
      { name: "Exchange", on: true, group: "Kommunikation und Zusammenarbeit" },
      { name: "Intune", on: true, group: "Sicherheit und Verwaltung" },
    ],
    members: 4,
    planned: 2,
    sort: 0,
    fetched_at: "2026-12-01T08:00:00Z",
    fetch_error: "",
  },
  {
    id: 2,
    name: "E3 limited",
    note: "",
    group_oid: "22222222-2222-2222-2222-222222222222",
    group_name: "LIC-E3-Limited",
    sku_id: "sku-e3",
    sku_name: "Microsoft 365 E3",
    kind: "basis",
    services: [
      { name: "Exchange", on: true, group: "Kommunikation und Zusammenarbeit" },
      { name: "Intune", on: false, group: "Sicherheit und Verwaltung" },
    ],
    members: null,
    planned: 0,
    sort: 1,
    fetched_at: null,
    fetch_error: "Die Gruppe weist keine Lizenz zu.",
  },
];

const ORGS: Org[] = [
  { id: 1, name: "Organisation A", mode: "stellen", sort: 0, positions: 3 },
  { id: 2, name: "Organisation B", mode: "kontingente", sort: 1, positions: 0 },
];

function position(overrides: Partial<Position>): Position {
  return {
    id: 1,
    org_id: 1,
    org_name: "Organisation A",
    title: "Sachbearbeitung",
    staff_group: "",
    cost_center: "KST 100",
    department: "Fachgruppe A",
    group_label: "Gruppe 1",
    person_oid: null,
    person_name: "",
    person_upn: "",
    person_text: "",
    package_ids: [1],
    packages: [{ id: 1, name: "E3 full", kind: "basis", sku_name: "Microsoft 365 E3" }],
    note: "",
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-01T08:00:00Z",
    deviations: [],
    inventory_position_id: null,
    inventory_label: null,
    inventory_via: null,
    ...overrides,
  };
}

const POSITIONS: Position[] = [
  position({
    id: 1,
    person_oid: "44444444-4444-4444-4444-444444444444",
    person_name: "Ina Beispiel",
  }),
  position({ id: 2, title: "Assistenz", cost_center: "KST 200", person_text: "Max Muster" }),
  position({
    id: 3,
    title: "Leitung",
    package_ids: [],
    packages: [],
    deviations: ["ohne_plan"],
  }),
];

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      let body: unknown = null;
      if (typeof init?.body === "string") {
        body = JSON.parse(init.body);
      }
      calls.push({ url, method, body });
      const key = `${method} ${url.split("?")[0]}`;
      if (key in routes) {
        return new Response(JSON.stringify(routes[key]), { status: 200 });
      }
      return new Response(JSON.stringify({ detail: "nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

describe("Navigation", () => {
  it("zeigt dem Lizenz-Verwalter die Lizenzverwaltung und den Tenant ohne Zertifikate", () => {
    const m365 = areasFor(["Lizenzen.Verwaltung"]).find((area) => area.id === "m365");
    const paths = m365?.groups.flatMap((group) => group.items.map((item) => item.path)) ?? [];
    expect(m365?.home).toBe("/m365/lizenzverwaltung");
    expect(paths).toEqual([
      "/m365/lizenzverwaltung",
      "/m365/lizenzverwaltung/stellen",
      "/m365/lizenzverwaltung/kontingente",
      "/m365/lizenzverwaltung/abgleich",
      "/m365/lizenzverwaltung/pakete",
      "/m365/lizenzen",
      "/m365/lizenzverwaltung/import",
      "/m365/benutzer",
      "/m365/dienststatus",
      "/m365/nutzung",
    ]);
    const reader = areasFor(["Tenant.Reader"]).find((area) => area.id === "m365");
    const readerPaths = reader?.groups.flatMap((group) => group.items.map((item) => item.path));
    expect(readerPaths).toContain("/m365/zugangsdaten");
    expect(readerPaths).not.toContain("/m365/lizenzverwaltung");
    // Gekaufte Lizenzen gehören zur Lizenzverwaltung, nicht mehr zum Tenant
    expect(readerPaths).not.toContain("/m365/lizenzen");
    expect(reader?.home).toBe("/m365/benutzer");
  });

  it("zeigt dem Lizenz-Leser die Lizenzverwaltung ohne Import und ohne Tenant", () => {
    const m365 = areasFor(["Lizenzen.Leser"]).find((area) => area.id === "m365");
    expect(m365?.home).toBe("/m365/lizenzverwaltung");
    expect(m365?.groups.map((group) => group.title)).toEqual(["Lizenzverwaltung"]);
    const paths = m365?.groups.flatMap((group) => group.items.map((item) => item.path)) ?? [];
    expect(paths).toEqual([
      "/m365/lizenzverwaltung",
      "/m365/lizenzverwaltung/stellen",
      "/m365/lizenzverwaltung/kontingente",
      "/m365/lizenzverwaltung/abgleich",
      "/m365/lizenzverwaltung/pakete",
      "/m365/lizenzen",
    ]);
  });
});

describe("Übersicht", () => {
  it("zeigt geplant gegen gekauft und markiert Überplanung", async () => {
    const overview: Overview = {
      licenses: [
        {
          sku_id: "sku-e3",
          name: "Microsoft 365 E3",
          planned: 12,
          bought: 10,
          assigned: 9,
          free_after_plan: -2,
          next_lifecycle: "2027-03-01T00:00:00Z",
          packages: ["E3 full", "E3 limited"],
        },
      ],
      groups: ["Gruppe 1", "-"],
      license_names: ["Microsoft 365 E3"],
      cost_centers: [
        { cost_center: "KST 100", counts: { "Gruppe 1": { "Microsoft 365 E3": 3 } }, total: 4 },
      ],
      packages: [
        { id: 1, name: "E3 full", sku_name: "Microsoft 365 E3", planned: 3, members: 4 },
        { id: 2, name: "E3 limited", sku_name: "Microsoft 365 E3", planned: 2, members: 2 },
      ],
      warnings: 5,
      hints: 1,
      positions: 4,
      filled: 3,
      without_license: 1,
    };
    stubFetch({ "GET /api/licensing/overview": overview });
    render(<LicensingOverviewPage />);
    const table = await screen.findByRole("table", { name: "Geplante und gekaufte Lizenzen" });
    expect(within(table).getByText("-2 überplant")).toBeTruthy();
    expect(within(table).getByText("E3 full, E3 limited")).toBeTruthy();
    expect(screen.getByText("3 × Microsoft 365 E3")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "ohne Gruppe" })).toBeTruthy();
    const packs = screen.getByRole("table", { name: "Geplant und in der Gruppe je Paket" });
    expect(within(packs).getByText("+1")).toBeTruthy();
    expect(within(packs).getByText("passt")).toBeTruthy();
    expect(screen.getByRole("link", { name: "5" }).getAttribute("href")).toBe(
      "/m365/lizenzverwaltung/abgleich",
    );
  });
});

describe("Pakete", () => {
  it("zeigt Dienste an und aus, Hinweise und fragt vor dem Löschen", async () => {
    const calls = stubFetch({
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/orgs": ORGS,
      "DELETE /api/licensing/packages/1": null,
    });
    render(<PackagesPage />);
    await screen.findByRole("table", { name: "Lizenzpakete" });
    expect(screen.getByText("Die Gruppe weist keine Lizenz zu.")).toBeTruthy();
    const limited = screen.getByRole("rowheader", { name: /E3 limited/ }).closest("tr");
    // Oben die Zahl und was aus ist, die ganze Liste nach Gruppen zum Aufklappen
    const cell = within(limited as HTMLElement);
    expect(cell.getByText("1 an · 1 aus")).toBeTruthy();
    expect(cell.getByText("Intune", { selector: ".lz-service-off" })).toBeTruthy();
    expect(cell.getByText("Alle 2 Dienste")).toBeTruthy();
    const security = cell.getByRole("region", { name: "Sicherheit und Verwaltung" });
    expect(
      within(security)
        .getByText(/Intune/)
        .closest("li")?.className,
    ).toBe("lz-off");
    // Organisation mit Stellen hat keinen Löschknopf
    expect(screen.queryByRole("button", { name: "Organisation A löschen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Organisation B löschen" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "E3 full löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/2 Stellen planen dieses Paket/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("rowheader", { name: /E3 full/ })).toBeNull());
  });

  it("verlangt Gruppe und Namen für ein neues Paket", async () => {
    stubFetch({ "GET /api/licensing/packages": [], "GET /api/licensing/orgs": [] });
    render(<PackagesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Paket anlegen" }));
    fireEvent.click(screen.getByRole("button", { name: "Paket speichern" }));
    expect(await screen.findByText("2 Angaben fehlen noch.")).toBeTruthy();
  });
});

describe("Stellen", () => {
  const routes = {
    "GET /api/licensing/positions": POSITIONS,
    "GET /api/licensing/orgs": ORGS,
    "GET /api/licensing/packages": PACKAGES,
  };

  it("filtert, zählt, gruppiert und sortiert", async () => {
    stubFetch(routes);
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    expect(screen.getByText("3 Stellen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Ohne Lizenz/ }));
    expect(screen.getByText("1 von 3 Stellen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Alle/ }));

    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "kostenstelle" } });
    expect(screen.getByRole("button", { name: /KST 100/ }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(window.location.search).toContain("gruppe=kostenstelle");

    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "keine" } });
    fireEvent.click(screen.getByRole("button", { name: "Stelle" }));
    const titles = screen
      .getAllByRole("rowheader")
      .map((cell) => within(cell).getByRole("button").textContent);
    expect(titles).toEqual(["Sachbearbeitung", "Leitung", "Assistenz"]);
    expect(screen.getByText("ohne Konto in Entra")).toBeTruthy();
  });

  it("ändert mehrere Stellen mit Vorschau und löscht ab 50 nur mit eingetippter Zahl", async () => {
    const preview = {
      total: 1,
      affected: 1,
      groups: [{ kind: "aendern", count: 1, reason: "" }],
      samples: [{ id: 3, title: "Leitung", before: "keine Lizenz", after: "E3 limited" }],
    };
    const calls = stubFetch({
      ...routes,
      "POST /api/licensing/positions/bulk/preview": preview,
      "POST /api/licensing/positions/bulk/apply": { affected: 1, unchanged: 0 },
    });
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    expect(screen.queryByRole("region", { name: "Auswahl" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Leitung auswählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(bar).toHaveTextContent("1 Stelle ausgewählt");
    fireEvent.click(within(bar).getByRole("button", { name: "Bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Feld"), { target: { value: "package_add" } });
    fireEvent.change(screen.getByLabelText("Welches Paket"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Vorschau und bestätigen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("1 werden geändert");
    expect(within(dialog).getByRole("row", { name: /Leitung/ })).toHaveTextContent("E3 limited");
    fireEvent.click(within(dialog).getByRole("button", { name: "1 Stelle ändern" }));
    await screen.findByText("1 Stelle geändert, 0 unverändert.");
    expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toEqual({
      ids: [3],
      action: "setzen",
      field: "package_add",
      value: "2",
    });
  });

  it("verlangt beim Löschen vieler Stellen die eingetippte Zahl", async () => {
    stubFetch({
      ...routes,
      "POST /api/licensing/positions/bulk/preview": {
        total: 60,
        affected: 60,
        groups: [{ kind: "loeschen", count: 60, reason: "" }],
        samples: [{ id: 3, title: "Leitung", before: "Leitung", after: "gelöscht" }],
      },
    });
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Leitung auswählen" }));
    fireEvent.click(
      within(screen.getByRole("region", { name: "Auswahl" })).getByRole("button", {
        name: "Löschen",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("+ 59 weitere");
    const run = within(dialog).getByRole("button", { name: "60 Stellen löschen" });
    expect(run).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Zur Bestätigung eintippen/), {
      target: { value: "60" },
    });
    expect(run).toBeEnabled();
  });

  it("öffnet das Detail mit Verlauf über die ganze Zeile", async () => {
    stubFetch({
      ...routes,
      "GET /api/licensing/positions/2": {
        ...POSITIONS[1],
        events: [
          { at: "2026-12-01T09:00:00Z", user_name: "Rita Reviewer", text: "Gruppe geändert" },
        ],
      },
    });
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    const row = screen.getByRole("rowheader", { name: /Assistenz/ }).closest("tr");
    fireEvent.click(within(row as HTMLElement).getByText("KST 200"));
    expect(window.location.search).toContain("auswahl=2");
  });
});

describe("Stelle mit mehreren Paketen", () => {
  it("plant ein Basispaket und Zusatzpakete", async () => {
    const extra = { ...PACKAGES[0], id: 9, name: "Zusatz A", kind: "zusatz" as const };
    const calls = stubFetch({
      "GET /api/licensing/positions": POSITIONS,
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": [...PACKAGES, extra],
      "POST /api/licensing/positions": { ...POSITIONS[0], id: 7, events: [] },
    });
    window.history.replaceState(null, "", "/m365/lizenzverwaltung/stellen?auswahl=neu");
    render(<PositionsPage />);
    await screen.findByRole("heading", { name: "Stelle anlegen" });
    fireEvent.change(document.getElementById("lz-stelle") as HTMLInputElement, {
      target: { value: "Verwaltung" },
    });
    fireEvent.change(document.getElementById("lz-org") as HTMLSelectElement, {
      target: { value: "1" },
    });
    const basis = screen.getByLabelText("Basispaket") as HTMLSelectElement;
    // Nur Basispakete in der Auswahl, Zusatzpakete als Kästchen
    expect([...basis.options].map((option) => option.value)).toEqual(["", "1", "2"]);
    fireEvent.change(basis, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Zusatz A" }));
    fireEvent.change(basis, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /speichern/ }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
        package_ids: [9, 1],
      }),
    );
  });
});

describe("Abgleich", () => {
  const list: DeviationList = {
    kinds: {
      nicht_in_gruppe: "Geplant, aber nicht in der Gruppe",
      ohne_stelle: "In einer Paketgruppe ohne Stelle",
      frei_mit_lizenz: "Stelle frei, aber Lizenz geplant",
    },
    fetched_at: "2026-12-01T08:00:00Z",
    entries: [
      {
        key: "nicht_in_gruppe:1",
        kind: "nicht_in_gruppe",
        level: "warnung",
        title: "Geplant, aber nicht in der Gruppe",
        subject: "Ina Beispiel",
        detail: "Stelle Sachbearbeitung plant „E3 full“",
        position_id: 1,
        package_id: 1,
        quota_id: null,
        first_seen: "2026-12-01T08:00:00Z",
        new: true,
      },
      {
        key: "ohne_stelle:x",
        kind: "ohne_stelle",
        level: "warnung",
        title: "In einer Paketgruppe ohne Stelle",
        subject: "Otto Muster",
        detail: "In E3 full",
        position_id: null,
        package_id: 1,
        quota_id: null,
        first_seen: "2026-11-30T08:00:00Z",
        new: false,
      },
      {
        key: "frei_mit_lizenz:2",
        kind: "frei_mit_lizenz",
        level: "hinweis",
        title: "Stelle frei, aber Lizenz geplant",
        subject: "Assistenz",
        detail: "Plant „E3 full“",
        position_id: 2,
        package_id: 1,
        quota_id: null,
        first_seen: null,
        new: false,
      },
    ],
  };

  it("gruppiert nach Art, filtert und führt zur Stelle", async () => {
    stubFetch({ "GET /api/licensing/deviations": list });
    render(<DeviationsPage />);
    await screen.findByRole("table", { name: "Abweichungen" });
    expect(screen.getByRole("button", { name: /Geplant, aber nicht in der Gruppe/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ina Beispiel" }).getAttribute("href")).toBe(
      "/m365/lizenzverwaltung/stellen?auswahl=1",
    );
    expect(screen.getByRole("link", { name: "Otto Muster" }).getAttribute("href")).toBe(
      "/m365/lizenzverwaltung/pakete",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Neu/ }));
    expect(screen.getByText("1 von 3 Abweichungen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Hinweise/ }));
    const table = screen.getByRole("table", { name: "Abweichungen" });
    expect([...table.querySelectorAll("th[scope=row]")].map((cell) => cell.textContent)).toEqual([
      "Assistenz",
    ]);
  });

  it("gleicht auf Knopfdruck neu ab", async () => {
    const calls = stubFetch({
      "GET /api/licensing/deviations": { ...list, entries: [] },
      "POST /api/licensing/packages/refresh": [],
    });
    render(<DeviationsPage />);
    expect(await screen.findByText("Planung und Entra passen zusammen.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Jetzt abgleichen" }));
    await screen.findByText("Der Abgleich mit Entra ist aktuell.");
    expect(calls.some((call) => call.url.endsWith("/packages/refresh"))).toBe(true);
  });
});

describe("Stellen mit Abweichung", () => {
  it("zeigt die Zahl in der Liste und filtert danach", async () => {
    stubFetch({
      "GET /api/licensing/positions": POSITIONS,
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
    });
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    expect(screen.getByText("1 Abweichung")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Mit Abweichung/ }));
    expect(screen.getByText("1 von 3 Stellen")).toBeTruthy();
  });
});

describe("Import", () => {
  const sheet = {
    name: "Organisation A",
    org_id: null,
    columns: [
      { header: "Position", role: "title" },
      { header: "Name", role: "name" },
      { header: "Lizenz", role: "license" },
    ],
    rows: [
      ["Sachbearbeitung", "Ina Beispiel", "E3"],
      ["Leitung", "Kim Neu", "E3"],
    ],
  };
  const checked: ImportCheck = {
    packages: { "Organisation A": { E3: null } },
    counts: { eindeutig: 1, mehrdeutig: 1 },
    people_error: "",
    rows: [
      {
        id: "Organisation A:1",
        sheet: "Organisation A",
        line: 1,
        title: "Sachbearbeitung",
        staff_group: "",
        cost_center: "",
        department: "",
        group_label: "",
        name: "Ina Beispiel",
        license: "E3",
        package_ids: [],
        match: "eindeutig",
        person: { oid: "o-ina", name: "Ina Beispiel", upn: "ina@example.com", enabled: true },
        candidates: [],
        flags: [],
        existing_id: null,
        changes: [],
        action: "anlegen",
      },
      {
        id: "Organisation A:2",
        sheet: "Organisation A",
        line: 2,
        title: "Leitung",
        staff_group: "",
        cost_center: "",
        department: "",
        group_label: "",
        name: "Kim Neu",
        license: "E3",
        package_ids: [],
        match: "mehrdeutig",
        person: null,
        candidates: [
          { oid: "o-kim1", name: "Kim Neu", upn: "kim1@example.com", enabled: true },
          { oid: "o-kim2", name: "Kim Neu", upn: "kim2@example.com", enabled: true },
        ],
        flags: ["doppelt"],
        existing_id: null,
        changes: [],
        action: "anlegen",
      },
    ],
  };

  it("liest, prüft, ordnet Lizenzen zu und übernimmt die Entscheidungen", async () => {
    const calls = stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "POST /api/licensing/import/read": { sheets: [sheet] },
      "POST /api/licensing/import/check": checked,
      "POST /api/licensing/import/apply": { created: 2, updated: 0, skipped: 0 },
    });
    render(<ImportPage />);
    const input = screen.getByLabelText(/Excel-Datei/);
    fireEvent.change(input, { target: { files: [new File(["x"], "liste.xlsx")] } });
    expect(await screen.findByText(/Blatt „Organisation A“ übernehmen/)).toBeTruthy();
    expect((screen.getByLabelText("Spalte Name übernehmen als") as HTMLSelectElement).value).toBe(
      "name",
    );
    // Paket für Zeilen ohne Lizenz je Organisation
    const fallback = screen.getByLabelText(/Paket für Zeilen ohne Lizenz/, {
      selector: "select",
    }) as HTMLSelectElement;
    await waitFor(() => expect(fallback.options.length).toBeGreaterThan(1));
    fireEvent.change(fallback, { target: { value: "2" } });
    // Ohne Organisation geht es nicht weiter; neu angelegt wird im Import keine
    const next = screen.getByRole("button", { name: "Weiter zu Prüfen" });
    expect(next).toBeDisabled();
    expect(screen.getByText(/Wähle eine Organisation/)).toBeTruthy();
    const org = screen.getByLabelText("Organisation für Organisation A") as HTMLSelectElement;
    expect([...org.options].map((option) => option.text)).toEqual([
      "bitte wählen",
      "Organisation A",
      "Organisation B",
    ]);
    fireEvent.change(org, { target: { value: "1" } });
    fireEvent.click(next);
    await screen.findByRole("table", { name: "Zeilen des Imports" });
    expect(calls.find((call) => call.url.endsWith("/import/check"))?.body).toMatchObject({
      sheets: [{ default_package_id: 2, org_id: 1 }],
    });
    expect(screen.getByText("Person mehrmals in der Datei")).toBeTruthy();
    // Mehrdeutig: vorbelegt ist der Name als Text, eine Person lässt sich wählen
    const kim = screen.getByLabelText("Person für Leitung (Zeile 2)") as HTMLSelectElement;
    expect(kim.value).toBe("text");
    fireEvent.change(kim, { target: { value: "o-kim2" } });
    // Die Wahl geht an die Prüfung, damit Zuordnung und Vorschlag stimmen
    await waitFor(() =>
      expect(calls.filter((call) => call.url.endsWith("/import/check"))).toHaveLength(2),
    );
    expect(
      Object.values((calls.at(-1)?.body as { persons: Record<string, string> }).persons),
    ).toEqual(["o-kim2"]);
    await screen.findByRole("table", { name: "Zeilen des Imports" });
    expect((screen.getByLabelText("Person für Leitung (Zeile 2)") as HTMLSelectElement).value).toBe(
      "o-kim2",
    );
    // Lizenzwerte je Organisation zuordnen
    expect(screen.getByRole("group", { name: "Organisation A" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Paket für „E3“ in Organisation A"), {
      target: { value: "2" },
    });
    await waitFor(() =>
      expect(calls.filter((call) => call.url.endsWith("/import/check"))).toHaveLength(3),
    );
    expect(calls.at(-1)?.body).toMatchObject({
      packages: { "Organisation A": { E3: 2 } },
    });
    expect(
      Object.values((calls.at(-1)?.body as { persons: Record<string, string> }).persons),
    ).toEqual(["o-kim2"]);
    await screen.findByRole("table", { name: "Zeilen des Imports" });
    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await screen.findByText(/Übernommen: 2 angelegt/);
    const apply = calls.find((call) => call.url.endsWith("/import/apply"));
    const body = apply?.body as { rows: { person: { oid: string } | null; person_text: string }[] };
    expect(body.rows.map((row) => row.person?.oid ?? row.person_text)).toEqual(["o-ina", "o-kim2"]);
    // Schritt 4: Ergebnis mit Weg zu den Stellen und zu einem neuen Import
    expect(screen.getByRole("heading", { name: "Import übernommen" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Zu den Stellen" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Neuen Import starten" }));
    expect(screen.getByRole("button", { name: "Datei auswählen" })).toBeTruthy();
  });

  it("führt in Schritten und klappt Blätter auf und zu", async () => {
    stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "POST /api/licensing/import/read": { sheets: [sheet] },
    });
    render(<ImportPage />);
    expect(screen.getByRole("list", { name: "Schritte des Imports" })).toHaveTextContent("1 Datei");
    fireEvent.change(screen.getByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    const toggle = await screen.findByRole("button", {
      name: "Zuordnung von Organisation A zuklappen",
    });
    expect(screen.getByText(/Organisation fehlt · Paket ohne Lizenz: keine/)).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByLabelText("Spalte Name übernehmen als")).toBeNull();
    // Zurück zu Schritt 1: die gewählte Datei steht als Karte da
    fireEvent.click(screen.getByRole("button", { name: "Zurück" }));
    expect(screen.getByText("liste.xlsx")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Andere Datei" })).toBeTruthy();
  });
});

describe("Kontingente", () => {
  const quota: Quota = {
    id: 5,
    org_id: 2,
    name: "Bereich A",
    package_id: 1,
    package_name: "E3 full",
    amount: 1,
    note: "",
    sort: 0,
    members: [
      {
        id: 51,
        oid: "o-ina",
        name: "Ina Beispiel",
        upn: "ina@example.com",
        added_at: "2026-12-01T08:00:00Z",
        added_by: "Lena Lizenz",
        in_group: true,
        enabled: true,
        hints: [],
      },
      {
        id: 52,
        oid: "o-max",
        name: "Max Muster",
        upn: "max@example.com",
        added_at: "2026-12-01T08:00:00Z",
        added_by: "Lena Lizenz",
        in_group: false,
        enabled: null,
        hints: ["Person auf mehreren Stellen oder Kontingenten: Assistenz, Kontingent Bereich A"],
      },
    ],
  };

  it("zeigt Plätze, Abgleich je Person und entfernt nach Rückfrage", async () => {
    const calls = stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/orgs/2/quotas": [quota],
      "DELETE /api/licensing/quotas/5/members/o-max": { ...quota, members: [quota.members[0]] },
    });
    render(<QuotasPage />);
    expect(await screen.findByText("2 von 1 – überbucht")).toBeTruthy();
    expect(screen.getByText("in der Gruppe")).toBeTruthy();
    expect(screen.getByText("nicht in der Gruppe")).toBeTruthy();
    expect(screen.getByText(/Person auf mehreren Stellen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Max Muster aus Bereich A entfernen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Entfernen" }));
    await screen.findByText("1 von 1");
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);
  });

  it("verschiebt mehrere Personen nach Vorschau in ein anderes Kontingent", async () => {
    const other: Quota = { ...quota, id: 6, name: "Bereich B", members: [] };
    const preview = {
      total: 2,
      affected: 2,
      groups: [{ kind: "aendern", count: 2, reason: "" }],
      samples: [{ id: 51, title: "Ina Beispiel", before: "Bereich A", after: "Bereich B" }],
    };
    const calls = stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/orgs/2/quotas": [quota, other],
      "POST /api/licensing/quotas/5/members/bulk/preview": preview,
      "POST /api/licensing/quotas/5/members/bulk/apply": { affected: 2, unchanged: 0, skipped: 0 },
    });
    render(<QuotasPage />);
    fireEvent.click(await screen.findByLabelText("Alle Personen in Bereich A auswählen"));
    expect(screen.getByText("2 Personen ausgewählt")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Verschieben nach"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Vorschau und verschieben" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/In Entra ändert sich nichts/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "2 Personen verschieben" }));
    expect(await screen.findByText("2 Personen nach Bereich B verschoben.")).toBeTruthy();
    const apply = calls.find((call) => call.url.endsWith("/bulk/apply"));
    expect(apply?.body).toEqual({ ids: [51, 52], action: "verschieben", target_quota_id: 6 });
  });

  it("exportiert die Kontingente als Excel", async () => {
    const calls = stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/orgs/2/quotas": [quota],
    });
    render(<QuotasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Excel-Export" }));
    await waitFor(() =>
      expect(calls.some((call) => call.url.endsWith("/orgs/2/quotas/export"))).toBe(true),
    );
  });

  it("verlangt Bereich und eine ganze Zahl als Menge", async () => {
    stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/orgs/2/quotas": [],
    });
    render(<QuotasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Kontingent anlegen" }));
    fireEvent.change(screen.getByLabelText(/Menge/), { target: { value: "zwei" } });
    fireEvent.click(screen.getByRole("button", { name: "Kontingent speichern" }));
    expect(await screen.findByText("2 Angaben fehlen noch.")).toBeTruthy();
  });
});

describe("Lizenz im IT-Bestand", () => {
  it("zeigt Plan, Stand in Entra, Dienste und Abweichungen", async () => {
    stubFetch({
      "GET /api/inventory/positions/7/license": {
        via: "person",
        planned_package: "E3 limited",
        planned_license: "Microsoft 365 E3",
        services: [
          { name: "Exchange", on: true, group: "Kommunikation und Zusammenarbeit" },
          { name: "Intune", on: false, group: "Sicherheit und Verwaltung" },
        ],
        groups: ["E3 full"],
        enabled: true,
        fetched_at: "2026-12-01T08:00:00Z",
        hints: ["In einer anderen Paketgruppe als geplant: Geplant „E3 limited“, in E3 full"],
        manage_path: null,
      },
    });
    render(<InventoryLicenseBlock positionId={7} />);
    expect(await screen.findByText("E3 limited")).toBeTruthy();
    expect(screen.getByText("über die Person")).toBeTruthy();
    expect(screen.getByText("E3 full")).toBeTruthy();
    expect(screen.getByText("Planung und Entra passen nicht")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "In der Lizenzverwaltung öffnen" })).toBeNull();
  });

  it("verweist den Lizenz-Verwalter in die Lizenzverwaltung", async () => {
    stubFetch({
      "GET /api/inventory/positions/8/license": {
        via: "manuell",
        planned_package: "E3 full",
        planned_license: "Microsoft 365 E3",
        services: [],
        groups: ["E3 full"],
        enabled: true,
        fetched_at: "2026-12-01T08:00:00Z",
        hints: [],
        manage_path: "/m365/lizenzverwaltung/stellen?auswahl=3",
      },
    });
    render(<InventoryLicenseBlock positionId={8} />);
    expect(
      (await screen.findByRole("link", { name: "In der Lizenzverwaltung öffnen" })).getAttribute(
        "href",
      ),
    ).toBe("/m365/lizenzverwaltung/stellen?auswahl=3");
    expect(screen.getByText("passt")).toBeTruthy();
  });
});
