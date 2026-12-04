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
import type { Deviation, DeviationList, ImportPreview, LicenseCase, Quota } from "./api";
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
      "/m365/lizenzverwaltung/vorgaenge",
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
      title: "Sachbearbeitung",
      org_name: "Organisation A",
      cost_center: "KST 100",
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

  it("öffnet ein Blatt mit Plan und Entra, blättert und passt den Plan an", async () => {
    const calls = stubFetch({
      "GET /api/licensing/deviations": list,
      "POST /api/licensing/deviations/fix": { ...ina, fixes: [] },
    });
    render(<DeviationsPage />);
    const table = await screen.findByRole("table", { name: "Abweichungen" });
    // Die ganze Zeile öffnet das Blatt, die Seite bleibt
    fireEvent.click(within(table).getByText("Geplant „E3 full“, in E3 limited"));
    const sheet = await screen.findByRole("dialog", {
      name: "Abweichung: In einer anderen Paketgruppe als geplant",
    });
    expect(within(sheet).getByRole("region", { name: "Geplant" })).toHaveTextContent("E3 full");
    expect(within(sheet).getByRole("region", { name: "In Entra" })).toHaveTextContent("E3 limited");
    expect(within(sheet).getByRole("link", { name: "Sachbearbeitung" }).getAttribute("href")).toBe(
      "/m365/lizenzverwaltung/stellen?auswahl=1",
    );
    // Entra-Seite: Gruppen zum Kopieren und Link ins Admin Center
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
    fireEvent.click(screen.getByRole("button", { name: "↑ Vorige" }));
    const back = await screen.findByRole("dialog", {
      name: "Abweichung: In einer anderen Paketgruppe als geplant",
    });
    fireEvent.click(within(back).getByRole("button", { name: "Plan an Entra anpassen" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("„E3 limited“");
    fireEvent.click(within(confirm).getByRole("button", { name: "Anpassen" }));
    await screen.findByText("Plan angepasst.");
    expect(calls.find((call) => call.url.endsWith("/deviations/fix"))?.body).toEqual({
      key: "anderes_paket:1",
      action: "paket_tauschen",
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
    const keep = within(sheet).getByRole("button", { name: "So lassen" });
    expect(keep).toBeDisabled();
    fireEvent.change(within(sheet).getByLabelText(/Grund/), {
      target: { value: "Externer Dienstleister" },
    });
    fireEvent.click(keep);
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "So lassen" }),
    );
    await screen.findByText("Bewusst so gelassen.");
    expect(calls.find((call) => call.url.endsWith("/deviations/accept"))?.body).toEqual({
      key: "ohne_stelle:x",
      reason: "Externer Dienstleister",
    });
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

describe("Abgleich mit der Personalliste", () => {
  const sheet = {
    name: "Personalliste",
    org_id: null,
    columns: [
      { header: "Bezeichnung d.KST", role: "cost_center" },
      { header: "Vorname", role: "given_name" },
      { header: "Vorsatzwort", role: "name_prefix" },
      { header: "Nachname", role: "surname" },
      { header: "Beschäftigungs-Gruppe", role: "staff_group" },
    ],
    rows: [
      ["Verwaltung", "Ina", "", "Beispiel", "Sachbearbeitung"],
      ["Technik", "Kim", "", "Neu", ""],
    ],
  };
  const preview: ImportPreview = {
    counts: { anlegen: 2, vorgang_person: 1, vorgang_bezeichnung: 1, vorgang_nicht_in_liste: 1 },
    people_error: "",
    untouched_free: 3,
    missing: [
      {
        position_id: 9,
        org_name: "Organisation A",
        title: "Hilfe",
        cost_center: "Technik",
        person_name: "Olga Alt",
        person_oid: "o-olga",
      },
    ],
    rows: [
      {
        id: "Personalliste:1",
        sheet: "Personalliste",
        line: 1,
        cost_center: "Verwaltung",
        name: "Ina Beispiel",
        staff_group: "Sachbearbeitung",
        title: "Sachbearbeitung",
        title_open: false,
        match: "eindeutig",
        person: { oid: "o-ina", name: "Ina Beispiel", upn: "ina@example.com", enabled: true },
        candidates: [],
        action: "anlegen",
        changes: [],
        cases: [],
        note: "",
        existing_id: null,
      },
      {
        id: "Personalliste:2",
        sheet: "Personalliste",
        line: 2,
        cost_center: "Technik",
        name: "Kim Neu",
        staff_group: "",
        title: "Technik",
        title_open: true,
        match: "mehrdeutig",
        person: null,
        candidates: [],
        action: "anlegen",
        changes: [],
        cases: ["bezeichnung", "person"],
        note: "",
        existing_id: null,
      },
    ],
  };

  it("liest, ordnet Spalten zu, zeigt die Vorschau und übernimmt", async () => {
    const calls = stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "POST /api/licensing/import/read": { sheets: [sheet] },
      "POST /api/licensing/import/preview": preview,
      "POST /api/licensing/import/apply": {
        created: 2,
        updated: 0,
        unchanged: 0,
        skipped: 0,
        cases_new: 3,
        cases_closed: 0,
      },
    });
    render(<ImportPage />);
    fireEvent.change(screen.getByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    expect(await screen.findByText(/Blatt „Personalliste“ übernehmen/)).toBeTruthy();
    expect(
      (screen.getByLabelText("Spalte Vorsatzwort übernehmen als") as HTMLSelectElement).value,
    ).toBe("name_prefix");
    const fallback = screen.getByLabelText(/Paket für neue Stellen/, {
      selector: "select",
    }) as HTMLSelectElement;
    await waitFor(() => expect(fallback.options.length).toBeGreaterThan(1));
    fireEvent.change(fallback, { target: { value: "2" } });
    const next = screen.getByRole("button", { name: "Weiter zur Vorschau" });
    expect(next).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Organisation für Personalliste"), {
      target: { value: "1" },
    });
    fireEvent.click(next);
    const table = await screen.findByRole("table", { name: "Zeilen der Personalliste" });
    expect(calls.find((call) => call.url.endsWith("/import/preview"))?.body).toMatchObject({
      sheets: [{ default_package_id: 2, org_id: 1, roles: sheet.columns.map((c) => c.role) }],
    });
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "LI" &&
          (element.textContent ?? "").startsWith("3 Vorgänge zum Durcharbeiten"),
      ),
    ).toBeTruthy();
    expect(within(table).getByText("vorläufig")).toBeTruthy();
    expect(within(table).getByText("Bezeichnung fehlt")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Nicht in der Personalliste \(1\)/ })).toBeTruthy();
    // Filter „Mit Vorgang“
    fireEvent.change(screen.getByLabelText("Ergebnis"), { target: { value: "vorgang" } });
    expect(within(table).queryByText("Sachbearbeitung")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Abgleich übernehmen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await screen.findByRole("heading", { name: "Abgleich übernommen" });
    expect(calls.find((call) => call.url.endsWith("/import/apply"))?.body).toMatchObject({
      sheets: [{ org_id: 1, default_package_id: 2 }],
    });
    expect(screen.getByRole("link", { name: "Zu den Vorgängen" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Weitere Liste abgleichen" }));
    expect(screen.getByRole("button", { name: "Datei auswählen" })).toBeTruthy();
  });

  it("zeigt den Grund eines Vorschlags und vergisst gemerkte Zuordnungen", async () => {
    const similar = {
      ...preview.rows[1]!,
      id: "Personalliste:3",
      line: 3,
      name: "Alex Ost",
      match: "aehnlich" as const,
      cases: ["person" as const],
      candidates: [
        {
          oid: "o-alex",
          name: "Alexander Ost",
          upn: "alex@example.com",
          enabled: true,
          reason: "Kurzform des Vornamens",
        },
      ],
    };
    const remembered = {
      ...preview.rows[0]!,
      person: { ...preview.rows[0]!.person!, reason: "gemerkte Zuordnung" },
    };
    const calls = stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "GET /api/licensing/name-links": [
        {
          id: 4,
          list_name: "Anna Maria Probe",
          person_oid: "o-anna",
          person_name: "Anna Probe",
          person_upn: "anna@example.com",
          created_at: "2026-12-03T08:00:00Z",
          created_by: "Lea Leitung",
        },
      ],
      "DELETE /api/licensing/name-links/4": { deleted: true },
      "POST /api/licensing/import/read": { sheets: [{ ...sheet, org_id: 1 }] },
      "POST /api/licensing/import/preview": { ...preview, rows: [remembered, similar] },
    });
    render(<ImportPage />);
    const links = await screen.findByRole("region", { name: /Gemerkte Zuordnungen \(1\)/ });
    expect(within(links).getByText("Anna Maria Probe")).toBeTruthy();
    fireEvent.click(within(links).getByRole("button", { name: "Vergessen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Vergessen" }));
    await screen.findByText("Noch keine Zuordnungen gemerkt.");
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);

    fireEvent.change(screen.getByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Weiter zur Vorschau" }));
    const table = await screen.findByRole("table", { name: "Zeilen der Personalliste" });
    expect(within(table).getByText(/gemerkte Zuordnung/)).toBeTruthy();
    expect(
      within(table).getByText("Vorschlag: Alexander Ost (Kurzform des Vornamens)"),
    ).toBeTruthy();
  });

  it("übernimmt nicht ohne Verbindung zu Entra", async () => {
    stubFetch({
      "GET /api/licensing/orgs": ORGS,
      "GET /api/licensing/packages": PACKAGES,
      "POST /api/licensing/import/read": { sheets: [{ ...sheet, org_id: 1 }] },
      "POST /api/licensing/import/preview": { ...preview, people_error: "Kein Zugang." },
    });
    render(<ImportPage />);
    fireEvent.change(screen.getByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Weiter zur Vorschau" }));
    expect(await screen.findByText(/Ohne Entra lässt sich nicht abgleichen/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abgleich übernehmen" })).toBeDisabled();
  });
});

describe("Vorgänge", () => {
  const base: LicenseCase = {
    id: 1,
    kind: "person",
    kind_label: "Person in Entra nicht eindeutig",
    status: "offen",
    position_id: 7,
    org_name: "Organisation A",
    title: "Technik",
    cost_center: "Technik",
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
    const link = within(sheetDialog).getByRole("button", { name: "Verknüpfen" });
    expect(link).toBeDisabled();
    fireEvent.click(within(sheetDialog).getByLabelText(/kim2@example.com · über die Mailadresse/));
    expect(within(sheetDialog).getByText(/merkt sich die Zuordnung/)).toBeTruthy();
    fireEvent.click(link);
    await screen.findByText("Person verknüpft.");
    expect(calls.find((call) => call.url.endsWith("/cases/1/person"))?.body).toMatchObject({
      oid: "o-kim2",
    });
    // Das Blatt springt zum nächsten offenen Vorgang, die Auswahl steht in der Adresse
    await waitFor(() => expect(window.location.search).toBe("?auswahl=2"));
    expect(await screen.findByText("2 von 3")).toBeTruthy();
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
