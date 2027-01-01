import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageTabs } from "../../components/PageTabs";
import { activeNavPath, allNavItems, areasFor } from "../../navigation";
import type { Department, Overview, Package, Position } from "./api";
import { LicensingOverviewPage } from "./LicensingOverviewPage";
import { PackagesPage } from "./PackagesPage";
import { PositionsPage } from "./PositionsPage";
import { DeviationsPage } from "./DeviationsPage";
import { PlacesHint } from "./PlacesHint";
import { QuotasPage } from "./QuotasPage";
import { InventoryLicenseBlock } from "./InventoryLicenseBlock";
import type { Deviation, DeviationList, LicenseCase, Quota } from "./api";
import { CasesPage } from "./CasesPage";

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
    planned: 6,
    use: {
      positions: 2,
      free_positions: 1,
      quotas: 3,
      accounts: 1,
      other_packages: 1,
      quota_names: ["Aushilfen (Fachgruppe A)"],
    },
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
    use: {
      positions: 0,
      free_positions: 0,
      quotas: 0,
      accounts: 0,
      other_packages: 0,
      quota_names: [],
    },
    sort: 1,
    fetched_at: null,
    fetch_error: "Die Gruppe weist keine Lizenz zu.",
  },
];

const DEPARTMENTS: Department[] = [
  { id: 1, color: "blau", short: "A1", name: "Fachgruppe A", positions: 2, quotas: 1 },
  { id: 2, color: "rot", short: "A2", name: "Fachgruppe B", positions: 1, quotas: 0 },
];

function position(overrides: Partial<Position>): Position {
  return {
    id: 1,
    stelle_id: 101,
    number: "ST-001",
    title: "Sachbearbeitung",
    department_id: 1,
    department_name: "Fachgruppe A",
    department_ref: { id: 1, name: "Fachgruppe A", color: "blau", short: "A1" },
    staff_group: "",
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
    ...overrides,
  };
}

const POSITIONS: Position[] = [
  position({
    id: 1,
    person_oid: "44444444-4444-4444-4444-444444444444",
    person_name: "Ina Beispiel",
  }),
  position({
    id: 2,
    number: "ST-002",
    title: "Assistenz",
    department_id: 2,
    department_name: "Fachgruppe B",
    department_ref: { id: 2, name: "Fachgruppe B", color: "rot", short: "A2" },
    person_text: "Max Muster",
  }),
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
      // „Zu klären“; Konten, Vorgänge und Zusammenführung sind Reiter darin
      "/m365/lizenzverwaltung/abgleich",
      "/m365/lizenzverwaltung/stellen",
      "/m365/lizenzverwaltung/kontingente",
      "/bestand/eintritte",
      "/bestand/austritte",
      // Seltenes in der eingeklappten Gruppe „Lizenzen einrichten“
      "/m365/lizenzverwaltung/pakete",
      "/m365/lizenzverwaltung/import",
      "/m365/lizenzverwaltung/einstellungen",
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
    expect(m365?.groups.map((group) => group.title)).toEqual([
      "Lizenzverwaltung",
      "Lizenzen einrichten",
    ]);
    const paths = m365?.groups.flatMap((group) => group.items.map((item) => item.path)) ?? [];
    expect(paths).toEqual([
      "/m365/lizenzverwaltung",
      "/m365/lizenzverwaltung/abgleich",
      "/m365/lizenzverwaltung/stellen",
      "/m365/lizenzverwaltung/kontingente",
      "/bestand/eintritte",
      "/bestand/austritte",
      "/m365/lizenzverwaltung/pakete",
    ]);
  });

  it("zeigt IT-Admins nur Konten ohne Stelle und die Einstellungen", () => {
    const m365 = areasFor(["Werkbank.Admin"]).find((area) => area.id === "m365");
    expect(m365?.home).toBe("/m365/lizenzverwaltung/konten");
    const paths = m365?.groups.flatMap((group) => group.items.map((item) => item.path)) ?? [];
    expect(paths).toEqual([
      "/m365/lizenzverwaltung/konten",
      "/m365/lizenzverwaltung/einstellungen",
    ]);
  });

  it("fasst unter „Zu klären“ die Reiter zusammen und hebt den Menüpunkt hervor", () => {
    const groups = areasFor(["Lizenzen.Verwaltung"]).find((area) => area.id === "m365")!.groups;
    const items = allNavItems(groups);
    const konten = "/m365/lizenzverwaltung/konten";
    expect(items.map((item) => item.path)).toContain("/m365/lizenzen");
    expect(activeNavPath(items, konten)).toBe("/m365/lizenzverwaltung/abgleich");
    expect(activeNavPath(items, "/m365/lizenzen/3")).toBe("/m365/lizenzverwaltung");
    const open: Record<string, number> = { [konten]: 4 };
    const labels = (path: string) =>
      pageTabs(items, path, (target) => open[target] ?? 0).map((tab) => [tab.label, tab.count]);
    // Vorgänge und Zusammenführung nur, solange dort etwas offen ist
    expect(labels(konten)).toEqual([
      ["Abgleich mit Entra", 0],
      ["Konten ohne Stelle", 4],
    ]);
    expect(labels("/m365/lizenzverwaltung/vorgaenge").map(([label]) => label)).toContain(
      "Vorgänge",
    );
    expect(labels("/m365/lizenzverwaltung/stellen")).toEqual([]);
    const admin = areasFor(["Werkbank.Admin"]).find((area) => area.id === "m365")!;
    expect(pageTabs(allNavItems(admin.groups), konten, () => 1)).toEqual([]);
  });
});

describe("Übersicht", () => {
  const overview: Overview = {
    fetched_at: "2026-12-09T08:00:00Z",
    todo: 5,
    licenses: [
      {
        sku_id: "sku-e3",
        license_id: 11,
        name: "Microsoft 365 E3",
        planned: 12,
        planned_split: { positions: 7, free_positions: 2, quotas: 4, accounts: 1 },
        bought: 10,
        assigned: 9,
        free_after_plan: -2,
        next_lifecycle: "2027-03-01T00:00:00Z",
        packages: [
          { id: 1, name: "E3 full", group_name: "LIC-E3-full", planned: 8, members: 7 },
          { id: 2, name: "E3 limited", group_name: "LIC-E3-lim", planned: 4, members: null },
        ],
      },
      {
        sku_id: "sku-bi",
        license_id: null,
        name: "Power BI Pro",
        planned: 0,
        planned_split: { positions: 0, free_positions: 0, quotas: 0, accounts: 0 },
        bought: 5,
        assigned: 2,
        free_after_plan: 5,
        next_lifecycle: "2027-06-01T00:00:00Z",
        packages: [],
      },
    ],
    departments: [
      {
        department: "Fachgruppe A",
        department_ref: { id: 1, name: "Fachgruppe A", color: "rot", short: "FA" },
        counts: { 1: 3 },
      },
      { department: "", department_ref: null, counts: { 2: 1 } },
    ],
    positions: 4,
    filled: 3,
    without_license: 1,
  };

  it("zeigt je Lizenz geplant gegen gekauft, klappt Pakete auf und nennt fehlende Pakete", async () => {
    stubFetch({ "GET /api/licensing/overview": overview });
    render(<LicensingOverviewPage />);
    const table = await screen.findByRole("table", { name: "Geplante und gekaufte Lizenzen" });
    expect(within(table).getByText("2 zu wenig")).toBeTruthy();
    expect(within(table).queryByText("E3 full")).toBeNull();
    fireEvent.click(within(table).getByRole("button", { name: "Pakete von Microsoft 365 E3" }));
    expect(within(table).getByText("E3 full")).toBeTruthy();
    expect(within(table).getByText("gekauft, aber noch kein Paket")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Paket anlegen" })).toBeTruthy();
    expect(screen.getByText("3 von 4")).toBeTruthy();
    expect(screen.getByRole("link", { name: "5" }).getAttribute("href")).toBe(
      "/m365/lizenzverwaltung/abgleich",
    );
    const depts = screen.getByRole("table", { name: "Geplante Lizenzen je Abteilung" });
    expect(within(depts).getByText("Konten ohne Stelle")).toBeTruthy();
  });

  it("schlüsselt im Blatt auf, woraus „Geplant“ besteht, und zeigt den Verlauf je Monat", async () => {
    stubFetch({
      "GET /api/licensing/overview": overview,
      "GET /api/tenant/licenses/11": {
        license: {},
        fetched_at: "2026-12-09T08:00:00Z",
        samples: [
          { day: "2026-11-02", total: 8, consumed: 6 },
          { day: "2026-11-30", total: 10, consumed: 8 },
          { day: "2026-12-09", total: 10, consumed: 9 },
        ],
      },
    });
    render(<LicensingOverviewPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Microsoft 365 E3" }));
    const sheet = await screen.findByRole("dialog", { name: "Lizenz Microsoft 365 E3" });
    const value = (label: string) =>
      within(sheet).getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(value("Stellen")).toBe("7");
    expect(value("davon frei, vorgehalten")).toBe("2");
    expect(value("Kontingente")).toBe("4");
    expect(value("Konten ohne Stelle")).toBe("1");
    // Je Monat gilt der letzte Stand
    expect(await within(sheet).findByText("8 von 10")).toBeTruthy();
    expect(within(sheet).queryByText("6 von 8")).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Nächste" }));
    expect(await screen.findByRole("dialog", { name: "Lizenz Power BI Pro" })).toBeTruthy();
  });
});

describe("Pakete", () => {
  it("zeigt Dienste an und aus, Hinweise und fragt vor dem Löschen", async () => {
    const calls = stubFetch({
      "GET /api/licensing/packages": PACKAGES,
      "DELETE /api/licensing/packages/1": null,
    });
    render(<PackagesPage />);
    await screen.findByRole("table", { name: "Lizenzpakete" });
    expect(screen.getByText("Die Gruppe weist keine Lizenz zu.")).toBeTruthy();
    const limited = screen.getByRole("rowheader", { name: /E3 limited/ }).closest("tr");
    // Oben die Zahl und was aus ist, die ganze Liste nach Gruppen zum Aufklappen
    expect(within(limited as HTMLElement).getByText("1 an · 1 aus")).toBeTruthy();
    fireEvent.click(limited as HTMLElement);
    const cell = within(await screen.findByRole("dialog", { name: "Paket E3 limited" }));
    expect(cell.getByText("1 an · 1 aus")).toBeTruthy();
    expect(cell.getByText("Intune", { selector: ".lz-service-off" })).toBeTruthy();
    expect(cell.getByText("Alle 2 Dienste")).toBeTruthy();
    const security = cell.getByRole("region", { name: "Sicherheit und Verwaltung" });
    expect(
      within(security)
        .getByText(/Intune/)
        .closest("li")?.className,
    ).toBe("lz-off");
    // Organisationen gibt es nicht mehr (gemeinsamer Stellenplan mit Abteilungen)
    expect(screen.queryByRole("heading", { name: "Organisationen" })).toBeNull();

    // Blättern zum anderen Paket: woraus „Geplant“ besteht
    fireEvent.click(cell.getByRole("button", { name: "Vorige" }));
    const sheet = await screen.findByRole("dialog", { name: "Paket E3 full" });
    const split = within(sheet).getByRole("region", { name: "Geplant setzt sich zusammen aus" });
    expect(split).toHaveTextContent(
      "Stellen2davon frei, vorgehalten1Kontingente3Konten ohne Stelle1",
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Paket löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    // Stellen, Kontingente und Konten getrennt, statt alles „Stellen“ zu nennen
    expect(dialog).toHaveTextContent(
      "2 Stellen verlieren dieses Paket aus der Planung. 1 davon behält andere Pakete, 1 plant danach keine Lizenz mehr. Ohne Paket steht danach das Kontingent Aushilfen (Fachgruppe A). 1 Konto ohne Stelle braucht eine neue Wahl. Die Gruppe in Entra bleibt unverändert.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("rowheader", { name: /E3 full/ })).toBeNull());
  });

  it("verlangt Gruppe und Namen für ein neues Paket", async () => {
    stubFetch({ "GET /api/licensing/packages": [] });
    render(<PackagesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Paket anlegen" }));
    const dialog = screen.getByRole("dialog", { name: "Paket anlegen" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Paket anlegen" }));
    expect(await screen.findByText("2 Angaben fehlen noch.")).toBeTruthy();
  });
});

describe("Stellen", () => {
  const routes = {
    "GET /api/licensing/positions": POSITIONS,
    "GET /api/licensing/departments": DEPARTMENTS,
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

    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "abteilung" } });
    expect(screen.getByRole("button", { name: /Fachgruppe A/ }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(window.location.search).toContain("gruppe=abteilung");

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
    const dialog = screen.getByRole("dialog", { name: "1 Stelle bearbeiten" });
    expect(dialog).toHaveTextContent("Sobald alles ausgefüllt ist, steht hier, was sich ändert.");
    fireEvent.change(screen.getByLabelText("Feld"), { target: { value: "package_add" } });
    fireEvent.change(screen.getByLabelText("Welches Paket"), { target: { value: "2" } });
    const run = await within(dialog).findByRole("button", { name: "1 Stelle ändern" });
    expect(dialog).toHaveTextContent("1 werden geändert");
    expect(within(dialog).getByRole("row", { name: /Leitung/ })).toHaveTextContent("E3 limited");
    fireEvent.click(run);
    await screen.findByText("1 Stelle geändert.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toEqual({
      ids: [3],
      action: "setzen",
      field: "package_add",
      value: "2",
    });
  });

  it("zeigt Fehler der Mehrfachbearbeitung im Dialog, nicht dahinter", async () => {
    stubFetch(routes);
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Leitung auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const form = within(screen.getByRole("dialog", { name: "1 Stelle bearbeiten" }));
    fireEvent.change(form.getByLabelText("Feld"), { target: { value: "package_clear" } });
    expect(await form.findByRole("alert")).toBeTruthy();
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
          {
            at: "2026-12-01T09:00:00Z",
            user_name: "Rita Reviewer",
            text: "Gruppe geändert",
            source: "lizenz",
          },
          { at: "2026-12-01T08:00:00Z", user_name: "", text: "Stelle angelegt", source: "bestand" },
        ],
        inventory: { hardware: 2, workplaces: 1 },
        deviation_details: ["Paket fehlt: E3 full ist geplant."],
        deviation_keys: ["fehlt:2:1"],
      },
    });
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    const row = screen.getByRole("rowheader", { name: /Assistenz/ }).closest("tr");
    fireEvent.click(within(row as HTMLElement).getByText("Fachgruppe B"));
    expect(window.location.search).toContain("auswahl=2");
    // Die gemeinsame Stelle: was der IT-Bestand hat, mit Link dorthin; Verlauf aus beiden Bereichen
    expect(await screen.findByText(/1 Arbeitsplatz, 2 Geräte/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Stelle ST-002 im IT-Bestand" }).getAttribute("href"),
    ).toBe("/bestand/stellen/101");
    expect(screen.getByText(/· Stelle/)).toBeTruthy();
    // Von der Abweichung direkt zur passenden Zeile im Abgleich
    expect(screen.getByRole("link", { name: "Klären" }).getAttribute("href")).toBe(
      "/m365/lizenzverwaltung/abgleich?auswahl=fehlt%3A2%3A1",
    );
    // Bearbeiten öffnet die Maske über dem Blatt, Abbrechen führt dorthin zurück
    fireEvent.click(screen.getByRole("button", { name: "Stelle bearbeiten" }));
    const form = await screen.findByRole("dialog", { name: "ST-002 Assistenz bearbeiten" });
    expect(within(form).getByText(/Lizenzplanung und IT-Bestand/)).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByRole("dialog", { name: /bearbeiten/ })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Detail der Stelle" })).toBeTruthy();
  });
});

describe("Stelle mit mehreren Paketen", () => {
  it("plant ein Basispaket und Zusatzpakete", async () => {
    const extra = { ...PACKAGES[0], id: 9, name: "Zusatz A", kind: "zusatz" as const };
    const calls = stubFetch({
      "GET /api/licensing/positions": POSITIONS,
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": [...PACKAGES, extra],
      "POST /api/licensing/positions": { ...POSITIONS[0], id: 7, events: [] },
    });
    window.history.replaceState(null, "", "/m365/lizenzverwaltung/stellen?auswahl=neu");
    render(<PositionsPage />);
    await screen.findByRole("heading", { name: "Stelle anlegen" });
    fireEvent.change(document.getElementById("lz-stelle") as HTMLInputElement, {
      target: { value: "Verwaltung" },
    });
    fireEvent.change(document.getElementById("lz-abteilung") as HTMLSelectElement, {
      target: { value: "1" },
    });
    const basis = screen.getByLabelText("Basispaket") as HTMLSelectElement;
    // Nur Basispakete in der Auswahl, Zusatzpakete als Kästchen
    expect([...basis.options].map((option) => option.value)).toEqual(["", "1", "2"]);
    fireEvent.change(basis, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Zusatz A" }));
    fireEvent.change(basis, { target: { value: "1" } });
    const form = screen.getByRole("dialog", { name: "Stelle anlegen" });
    expect(within(form).getByText("E3 full, Zusatz A")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Stelle anlegen" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
        package_ids: [9, 1],
        department_id: 1,
      }),
    );
  });
});

describe("Abgleich", () => {
  const extra = {
    person_oid: null,
    person_upn: "",
    planned: [],
    in_entra: [],
    position: null,
    quota_name: "",
    fixes: [],
    accepted: false,
    accepted_at: null,
    accepted_by: "",
    accepted_reason: "",
  };
  const full = {
    package_id: 1,
    package_name: "E3 full",
    group_oid: "g-full",
    group_name: "LIC-E3-Full",
  };
  const limited = {
    package_id: 2,
    package_name: "E3 limited",
    group_oid: "g-limited",
    group_name: "LIC-E3-Limited",
  };
  const ina: Deviation = {
    ...extra,
    key: "anderes_paket:1",
    kind: "anderes_paket",
    level: "warnung",
    title: "In einer anderen Paketgruppe als geplant",
    subject: "Ina Beispiel",
    detail: "Geplant „E3 full“, in E3 limited",
    position_id: 1,
    package_id: 1,
    quota_id: null,
    first_seen: "2026-12-01T08:00:00Z",
    new: true,
    person_oid: "o-ina",
    person_upn: "ina@example.com",
    planned: [full],
    in_entra: [limited],
    position: {
      id: 1,
      number: "ST-001",
      title: "Sachbearbeitung",
      department: "Fachgruppe A",
      department_ref: { id: 1, name: "Fachgruppe A", color: "rot", short: "FA" },
    },
    fixes: [{ action: "paket_tauschen", label: "Plan an Entra anpassen", after: "E3 limited" }],
  };
  const list: DeviationList = {
    kinds: {
      anderes_paket: "In einer anderen Paketgruppe als geplant",
      ohne_stelle: "In einer Paketgruppe ohne Stelle",
      frei_mit_lizenz: "Stelle frei, aber Lizenz geplant",
    },
    fetched_at: "2026-12-01T08:00:00Z",
    entries: [
      ina,
      {
        ...extra,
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
        person_oid: "o-otto",
        in_entra: [full],
      },
      {
        ...extra,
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
        accepted: true,
        accepted_by: "Lena Lizenz",
        accepted_reason: "Stelle wird bald besetzt",
      },
    ],
  };

  it("gruppiert nach Art, filtert und blendet bewusst gelassene aus", async () => {
    stubFetch({ "GET /api/licensing/deviations": list });
    render(<DeviationsPage />);
    await screen.findByRole("table", { name: "Abweichungen" });
    expect(screen.getByText("2 Abweichungen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Neu/ }));
    expect(screen.getByText("1 von 2 Abweichungen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Bewusst so gelassen/ }));
    const table = screen.getByRole("table", { name: "Abweichungen" });
    expect([...table.querySelectorAll("th[scope=row]")].map((cell) => cell.textContent)).toEqual([
      "Assistenz",
    ]);
  });

  it("öffnet ein Fenster mit Plan und Entra, blättert und passt den Plan an", async () => {
    const calls = stubFetch({
      "GET /api/licensing/deviations": list,
      "POST /api/licensing/deviations/fix": { ...ina, fixes: [] },
    });
    render(<DeviationsPage />);
    const table = await screen.findByRole("table", { name: "Abweichungen" });
    // Die ganze Zeile öffnet das Fenster, die Seite bleibt
    fireEvent.click(within(table).getByText("Geplant „E3 full“, in E3 limited"));
    const sheet = await screen.findByRole("dialog", {
      name: "Abweichung: In einer anderen Paketgruppe als geplant",
    });
    expect(within(sheet).getByRole("region", { name: "Geplant" })).toHaveTextContent("E3 full");
    expect(within(sheet).getByRole("region", { name: "In Entra" })).toHaveTextContent("E3 limited");
    expect(
      within(sheet).getByRole("link", { name: "ST-001 Sachbearbeitung" }).getAttribute("href"),
    ).toBe("/m365/lizenzverwaltung/stellen?auswahl=1");
    // Nichts ist vorgewählt; einen Lesemodus gibt es hier nicht
    expect(within(sheet).getByText("Wähl zuerst, was gelten soll.")).toBeTruthy();
    expect(within(sheet).queryByRole("button", { name: /Lesemodus/ })).toBeNull();
    // Entra ändert man selbst: eine Anleitung zum Aufklappen, keine Wahl
    expect(within(sheet).queryByRole("radio", { name: /Der Plan stimmt/ })).toBeNull();
    fireEvent.click(within(sheet).getByText("Der Plan stimmt? So änderst du Entra"));
    expect(within(sheet).getByText(/Aufnehmen in/)).toHaveTextContent("LIC-E3-Full");
    expect(
      within(sheet).getAllByRole("link", { name: "In Entra öffnen" })[0]?.getAttribute("href"),
    ).toContain("g-full");
    // Blättern mit Knopf und Pfeiltaste
    expect(within(sheet).getByText("1 von 2")).toBeTruthy();
    fireEvent.keyDown(within(sheet).getByRole("heading", { level: 2 }), { key: "ArrowDown" });
    expect(
      await screen.findByRole("dialog", { name: "Abweichung: In einer Paketgruppe ohne Stelle" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Vorige" }));
    const back = await screen.findByRole("dialog", {
      name: "Abweichung: In einer anderen Paketgruppe als geplant",
    });
    fireEvent.click(within(back).getByRole("radio", { name: /Plan an Entra anpassen/ }));
    expect(back).toHaveTextContent("Danach plant die Stelle „E3 limited“");
    fireEvent.click(within(back).getByRole("button", { name: "Plan anpassen" }));
    await screen.findByText("Plan angepasst.");
    expect(calls.find((call) => call.url.endsWith("/deviations/fix"))?.body).toEqual({
      key: "anderes_paket:1",
      action: "paket_tauschen",
      after: "E3 limited",
      quota_id: null,
    });
  });

  it("lässt bewusst so, nur mit Grund", async () => {
    const calls = stubFetch({
      "GET /api/licensing/deviations": list,
      "POST /api/licensing/deviations/accept": { ...ina, accepted: true },
    });
    render(<DeviationsPage />);
    const table = await screen.findByRole("table", { name: "Abweichungen" });
    fireEvent.click(within(table).getByRole("button", { name: "Otto Muster" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("radio", { name: /Bewusst so lassen/ }));
    const keep = within(sheet).getByRole("button", { name: "So lassen" });
    expect(keep).toBeDisabled();
    fireEvent.change(within(sheet).getByLabelText(/^Grund/), {
      target: { value: "Externer Dienstleister" },
    });
    fireEvent.click(keep);
    await screen.findByText("Bewusst so gelassen.");
    expect(calls.find((call) => call.url.endsWith("/deviations/accept"))?.body).toEqual({
      key: "ohne_stelle:x",
      detail: "In E3 full",
      reason: "Externer Dienstleister",
    });
  });

  const line = {
    position: { id: 1, number: "ST-001", title: "Sachbearbeitung", department: "Technik" },
    person_oid: "o-ina",
    person_name: "Ina Beispiel",
    before: "E3 full",
    after: "E3 limited",
    before_ids: [1],
    after_ids: [2],
  };
  const second = {
    ...line,
    position: { id: 5, number: "ST-005", title: "Lager", department: "" },
    person_oid: "o-uwe",
    person_name: "Uwe Beispiel",
  };

  it("übernimmt Gruppen aus Entra für mehrere, einzeln abwählbar", async () => {
    const calls = stubFetch({
      "GET /api/licensing/deviations": list,
      "POST /api/licensing/deviations/adopt/preview": {
        lines: [line, second],
        blocked: [{ subject: "Otto Muster", reason: "Steht auf keiner Stelle" }],
        licenses: [{ name: "Microsoft 365 E3", before: 9, after: 12, total: 10 }],
        gone: 1,
      },
      "POST /api/licensing/deviations/adopt": { affected: 1, unchanged: 0, skipped: 0 },
    });
    render(<DeviationsPage />);
    await screen.findByRole("table", { name: "Abweichungen" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Gruppen aus Entra übernehmen" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "Gruppen aus Entra übernehmen" }),
    );
    expect(await dialog.findByRole("button", { name: "2 Stellen anpassen" })).toBeEnabled();
    expect(dialog.getByText("2 zu wenig")).toBeTruthy();
    expect(dialog.getByRole("heading", { name: "Geht nicht zusammen (1)" })).toBeTruthy();
    expect(dialog.getByText(/hat sich inzwischen erledigt/)).toBeTruthy();
    // Alle abwählen sperrt den Knopf, einzeln wieder dazu
    fireEvent.click(dialog.getByRole("checkbox", { name: "Alle Stellen übernehmen" }));
    expect(dialog.getByRole("button", { name: "0 Stellen anpassen" })).toBeDisabled();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Ina Beispiel übernehmen" }));
    fireEvent.click(dialog.getByRole("button", { name: "1 Stelle anpassen" }));
    await screen.findByText("1 Stelle angepasst.");
    const previews = calls.filter((call) => call.url.endsWith("/adopt/preview"));
    expect(previews[0]?.body).toEqual({ keys: ["anderes_paket:1", "ohne_stelle:x"], skip: [] });
    expect(previews[previews.length - 1]?.body).toMatchObject({ skip: [5] });
    expect(calls.find((call) => call.url.endsWith("/deviations/adopt"))?.body).toEqual({
      items: [{ position_id: 1, person_oid: "o-ina", before_ids: [1], after_ids: [2] }],
    });
    // Danach ist die Auswahl leer
    expect(screen.queryByRole("region", { name: "Auswahl" })).toBeNull();
  });

  it("bleibt offen, wenn das Übernehmen fehlschlägt, und wählt gelassene nicht", async () => {
    stubFetch({
      "GET /api/licensing/deviations": list,
      "POST /api/licensing/deviations/adopt/preview": {
        lines: [line],
        blocked: [],
        licenses: [],
        gone: 0,
      },
    });
    render(<DeviationsPage />);
    await screen.findByRole("table", { name: "Abweichungen" });
    fireEvent.click(screen.getByRole("checkbox", { name: /^Otto Muster/ }));
    fireEvent.click(screen.getByRole("button", { name: "Gruppen aus Entra übernehmen" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(await dialog.findByRole("button", { name: "1 Stelle anpassen" }));
    expect(await dialog.findByRole("alert")).toBeTruthy();
    expect(dialog.getByRole("button", { name: "1 Stelle anpassen" })).toBeEnabled();
    fireEvent.click(dialog.getByRole("button", { name: "Abbrechen" }));
    fireEvent.click(screen.getByRole("button", { name: /^Bewusst so gelassen/ }));
    expect(screen.queryByRole("checkbox")).toBeNull();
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
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
    });
    render(<PositionsPage />);
    await screen.findByRole("table", { name: "Stellen" });
    expect(screen.getByText("1 Abweichung")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Mit Abweichung/ }));
    expect(screen.getByText("1 von 3 Stellen")).toBeTruthy();
  });
});

describe("Vorgänge", () => {
  const base: LicenseCase = {
    id: 1,
    kind: "person",
    kind_label: "Person in Entra nicht eindeutig",
    status: "offen",
    position_id: 7,
    number: "ST-007",
    department: "Technik",
    department_ref: { id: 2, name: "Technik", color: "violett", short: "TK" },
    title: "Technik",
    staff_group: "",
    person_oid: null,
    person_name: "",
    person_text: "Kim Neu",
    list_name: "Kim Neu",
    match: "mehrdeutig",
    candidates: [
      { oid: "o-kim1", name: "Kim Neu", upn: "kim1@example.com", enabled: true },
      {
        oid: "o-kim2",
        name: "Kim Neu",
        upn: "kim2@example.com",
        enabled: true,
        reason: "über die Mailadresse",
      },
    ],
    provisional_title: "",
    created_at: "2026-12-03T08:00:00Z",
    closed_at: null,
    closed_by: "",
    resolution: "",
  };
  const list = [
    base,
    {
      ...base,
      id: 2,
      kind: "bezeichnung" as const,
      kind_label: "Bezeichnung fehlt",
      candidates: [],
      provisional_title: "Technik",
    },
    {
      ...base,
      id: 3,
      kind: "nicht_in_liste" as const,
      kind_label: "Nicht in der Personalliste",
      title: "Hilfe",
      person_oid: "o-olga",
      person_name: "Olga Alt",
      person_text: "",
      list_name: "",
      candidates: [],
    },
  ];

  it("gruppiert nach Art, öffnet das Detail und verknüpft eine Person", async () => {
    const calls = stubFetch({
      "GET /api/licensing/cases": {
        cases: list,
        open_counts: { person: 1, bezeichnung: 1, nicht_in_liste: 1 },
      },
      "POST /api/licensing/cases/1/person": {
        ...base,
        status: "erledigt",
        resolution: "Person aus Entra verknüpft",
      },
    });
    render(<CasesPage />);
    const region = await screen.findByRole("region", { name: "Liste der Vorgänge" });
    expect(screen.getByText("3 Vorgänge")).toBeTruthy();
    const heads = within(region).getAllByRole("button", { expanded: true });
    expect(heads.map((head) => head.textContent)).toEqual([
      expect.stringContaining("Person nicht eindeutig"),
      expect.stringContaining("Bezeichnung fehlt"),
      expect.stringContaining("Nicht in der Personalliste"),
    ]);
    // Die ganze Zeile öffnet das Blatt
    fireEvent.click(within(region).getAllByRole("row")[2] as HTMLElement);
    const sheetDialog = await screen.findByRole("dialog", { name: "Vorgang: Technik" });
    expect(within(sheetDialog).getByText(/mehrere Konten mit diesem Namen/)).toBeTruthy();
    expect(within(sheetDialog).queryByRole("button", { name: "Verknüpfen" })).toBeNull();
    fireEvent.click(within(sheetDialog).getByLabelText(/kim2@example.com · über die Mailadresse/));
    expect(within(sheetDialog).getByText(/merkt sich die Zuordnung/)).toBeTruthy();
    fireEvent.click(within(sheetDialog).getByRole("button", { name: "Verknüpfen" }));
    await screen.findByText("Person verknüpft.");
    expect(calls.find((call) => call.url.endsWith("/cases/1/person"))?.body).toMatchObject({
      oid: "o-kim2",
    });
    // Das Blatt springt zum nächsten offenen Vorgang, die Auswahl steht in der Adresse
    await waitFor(() => expect(window.location.search).toBe("?auswahl=2"));
    expect(await screen.findByText("2 von 3")).toBeTruthy();
  });

  it("gruppiert nach Abteilung, auch ohne Abteilung mit eigenem Kopf", async () => {
    const none = { ...base, id: 4, title: "Empfang", department: "", department_ref: null };
    stubFetch({
      "GET /api/licensing/cases": { cases: [base, none], open_counts: { person: 2 } },
    });
    render(<CasesPage />);
    const region = await screen.findByRole("region", { name: "Liste der Vorgänge" });
    expect(within(region).getByRole("columnheader", { name: /Abteilung/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "abteilung" } });
    const heads = within(region).getAllByRole("button", { expanded: true });
    expect(heads.map((head) => head.textContent)).toEqual([
      expect.stringContaining("ohne Abteilung"),
      expect.stringContaining("Technik"),
    ]);
    // Die Abteilung steht dann nur im Kopf
    expect(within(region).queryByRole("columnheader", { name: /Abteilung/ })).toBeNull();
  });

  it("erledigt mehrere Vorgänge nach Vorschau", async () => {
    const calls = stubFetch({
      "GET /api/licensing/cases": {
        cases: list,
        open_counts: { person: 1, bezeichnung: 1, nicht_in_liste: 1 },
      },
      "POST /api/licensing/cases/bulk/preview": {
        total: 3,
        affected: 1,
        groups: [
          { kind: "aendern", count: 1, reason: "" },
          { kind: "nicht_moeglich", count: 2, reason: "passt nicht" },
        ],
        samples: [
          { id: 3, title: "Hilfe", before: "Nicht in der Personalliste", after: "So gelassen" },
        ],
      },
      "POST /api/licensing/cases/bulk/apply": { affected: 1, unchanged: 0, skipped: 2 },
    });
    render(<CasesPage />);
    await screen.findByRole("region", { name: "Liste der Vorgänge" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    expect(screen.getByText("3 Vorgänge ausgewählt")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "So lassen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/passt nicht/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "1 Vorgang erledigen" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/cases/bulk/apply"))?.body).toEqual({
        ids: [1, 2, 3],
        action: "lassen",
      }),
    );
  });
});

describe("Kontingente", () => {
  const quota: Quota = {
    id: 5,
    department_id: 1,
    department_name: "Fachgruppe A",
    department_ref: { id: 1, name: "Fachgruppe A", color: "blau", short: "A1" },
    name: "Bereich A",
    package_id: 1,
    package_name: "E3 full",
    amount: 1,
    note: "",
    sort: 0,
    issues: 1,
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
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/quotas": [quota],
      "DELETE /api/licensing/quotas/5/members/o-max": { ...quota, members: [quota.members[0]] },
    });
    render(<QuotasPage />);
    const table = await screen.findByRole("table", { name: "Kontingente" });
    expect(within(table).getByText("1 überbucht")).toBeTruthy();
    expect(within(table).getByText("1 zu klären")).toBeTruthy();
    fireEvent.click(within(table).getByRole("button", { name: "Bereich A" }));
    const sheet = await screen.findByRole("dialog", { name: "Kontingent Bereich A" });
    expect(within(sheet).getByText("2 von 1 vergeben")).toBeTruthy();
    expect(screen.getByText("in der Gruppe")).toBeTruthy();
    expect(screen.getByText("nicht in der Gruppe")).toBeTruthy();
    expect(screen.getByText(/Person auf mehreren Stellen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Max Muster aus Bereich A entfernen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Entfernen" }));
    await within(sheet).findByText("1 von 1 vergeben");
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);
  });

  it("nennt bei gelöschten Konten, wann der Eintrag entfällt", async () => {
    const gone = { ...quota.members[1], removed_on: "2027-01-22", hints: [] };
    stubFetch({
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/quotas": [{ ...quota, members: [quota.members[0], gone] }],
    });
    window.history.replaceState(null, "", "/?auswahl=5");
    render(<QuotasPage />);
    expect(await screen.findByText("Konto gelöscht, entfällt am 22.01.2027")).toBeTruthy();
    expect(screen.queryByText("nicht in der Gruppe")).toBeNull();
  });

  it("nennt Konten, die jetzt Gast sind, ohne Datum zum Entfallen", async () => {
    const guest = { ...quota.members[1], guest: true, removed_on: null, hints: [] };
    stubFetch({
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/quotas": [{ ...quota, members: [quota.members[0], guest] }],
    });
    window.history.replaceState(null, "", "/?auswahl=5");
    render(<QuotasPage />);
    expect(await screen.findByText("jetzt Gast")).toBeTruthy();
    expect(screen.queryByText("nicht in der Gruppe")).toBeNull();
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
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/quotas": [quota, other],
      "POST /api/licensing/quotas/5/members/bulk/preview": preview,
      "POST /api/licensing/quotas/5/members/bulk/apply": { affected: 2, unchanged: 0, skipped: 0 },
    });
    window.history.replaceState(null, "", "/?auswahl=5");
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

  it("warnt beim Zuordnen, wenn die Person schon woanders steht", async () => {
    stubFetch({
      "GET /api/licensing/people/o-max/places": {
        positions: [{ id: 3, name: "ST-3 Assistenz" }],
        quotas: [
          { id: 5, name: "Bereich A" },
          { id: 6, name: "Bereich B" },
        ],
      },
    });
    render(<PlacesHint person={{ oid: "o-max", name: "Max Muster" }} quotaId={5} />);
    const hint = await screen.findByRole("status");
    expect(hint.textContent).toContain("auf der Stelle ST-3 Assistenz und im Kontingent Bereich B");
    expect(hint.textContent).not.toContain("Bereich A");
  });

  it("filtert nach Stand und sucht auch nach Personen", async () => {
    const other: Quota = { ...quota, id: 6, name: "Bereich B", issues: 0, members: [] };
    stubFetch({
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/quotas": [quota, other],
    });
    render(<QuotasPage />);
    const table = await screen.findByRole("table", { name: "Kontingente" });
    fireEvent.click(screen.getByRole("button", { name: /^Mit freien Plätzen/ }));
    expect(within(table).queryByText("Bereich A")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "max@" } });
    expect(within(table).getByText("Bereich A")).toBeTruthy();
    expect(within(table).queryByText("Bereich B")).toBeNull();
  });

  it("exportiert die Kontingente als Excel", async () => {
    const calls = stubFetch({
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/quotas": [quota],
    });
    render(<QuotasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Excel-Export" }));
    await waitFor(() =>
      expect(calls.some((call) => call.url.endsWith("/quotas/export"))).toBe(true),
    );
  });

  it("verlangt Bereich und eine ganze Zahl als Menge", async () => {
    stubFetch({
      "GET /api/licensing/departments": DEPARTMENTS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/quotas": [],
    });
    render(<QuotasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Kontingent anlegen" }));
    fireEvent.change(screen.getByLabelText(/Menge/), { target: { value: "zwei" } });
    const form = await screen.findByRole("dialog", { name: "Kontingent anlegen" });
    fireEvent.click(within(form).getByRole("button", { name: "Kontingent anlegen" }));
    // Abteilung, Bereich und Menge
    expect(await screen.findByText("3 Angaben fehlen noch.")).toBeTruthy();
  });
});

describe("Lizenz im IT-Bestand", () => {
  it("zeigt Plan, Stand in Entra, Dienste und Abweichungen", async () => {
    stubFetch({
      "GET /api/inventory/positions/7/license": {
        via: "stelle",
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
    expect(screen.getByText("an dieser Stelle geplant")).toBeTruthy();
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
