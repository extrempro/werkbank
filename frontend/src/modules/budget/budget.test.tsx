import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountsPage } from "./AccountsPage";
import {
  euroInput,
  fileSize,
  formatBudgetDay,
  formatEuro,
  formatRate,
  grossCents,
  fiscalYearOf,
  hasTag,
  itemMatches,
  runtimeText,
  niceMax,
  formatShare,
  parseEuro,
  parseRate,
  parseShare,
  splitShares,
  deadlineBadge,
  partnerRoles,
  share,
  termText,
  type Account,
  type BudgetSettings,
  type Contract,
  type Invoice,
  type InvoiceLine,
  type Item,
  type Overview,
  type Partner,
  type PlanStatus,
} from "./api";
import { BudgetOverviewPage } from "./BudgetOverviewPage";
import { BudgetSettingsPage } from "./BudgetSettingsPage";
import { ContractsPage } from "./ContractsPage";
import { InvoicesPage } from "./InvoicesPage";
import { ItemsPage } from "./ItemsPage";

/** Eintrag in einer Auswahl mit Suche wählen (Partner, Vertrag). */
async function pick(scope: ReturnType<typeof within>, label: RegExp, text: string) {
  const box = scope.getByRole("combobox", { name: label });
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(await scope.findByRole("option", { name: new RegExp(text) }));
}
import { ContractContact } from "./PartnerContacts";
import { PartnerDetailPage } from "./PartnerDetailPage";
import { PartnersPage } from "./PartnersPage";
import { PlanningPage } from "./PlanningPage";
import { DeleteButton } from "./shared";
import { StatisticsPage } from "./StatisticsPage";
import { cancelDialog, confirmDialog } from "../../test/confirm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Sortieren und Gruppieren werden gemerkt: jeder Test beginnt mit der Vorgabe
  window.localStorage.removeItem("werkbank-rechnungen-ansicht");
  window.localStorage.removeItem("werkbank-budgetposten-ansicht");
  window.history.replaceState(null, "", window.location.pathname);
});

const settings: BudgetSettings = {
  start_month: 8,
  year_label: "Wirtschaftsjahr",
  cost_center: "4711",
  current_year: 2026,
  current_year_name: "2026/27",
};

const software: Account = {
  id: 1,
  number: "6815",
  name: "Softwarewartung",
  kind: "laufend",
  note: "",
  active: true,
};
const hardware: Account = {
  id: 2,
  number: "0420",
  name: "Hardware",
  kind: "investition",
  note: "Server",
  active: false,
};

const office: Item = {
  id: 11,
  number: "BP-2025-003",
  account_id: 1,
  account_number: "6815",
  account_name: "Softwarewartung",
  kind: "laufend",
  name: "Office-Lizenzen",
  partner_id: 1,
  partner_name: "Beispiel Software GmbH",
  amount_cents: 1_190_000,
  net_cents: 1_000_000,
  tax_rate_bp: 1900,
  start_year: 2025,
  start_year_name: "2025/26",
  end_year: null,
  end_year_name: null,
  note: "",
  tags: ["Lizenzen", "Cloud"],
  active: true,
  contract_id: 1,
  contract_title: "Wartung Zeiterfassung",
  plan_type: "fix",
};
const server: Item = {
  id: 12,
  number: "BP-2026-001",
  account_id: 2,
  account_number: "0420",
  account_name: "Hardware",
  kind: "investition",
  name: "Server",
  amount_cents: 5_000_050,
  net_cents: 4_201_723,
  tax_rate_bp: 1900,
  start_year: 2026,
  start_year_name: "2026/27",
  end_year: 2026,
  end_year_name: "2026/27",
  note: "",
  tags: [],
  active: false,
  plan_type: "ungeplant",
};

function planStatus(overrides: Partial<PlanStatus> = {}): PlanStatus {
  return {
    frame_cents: null,
    types: [
      {
        plan_type: "fix",
        plan_cents: 1_190_000,
        actual_cents: 0,
        expected_cents: 1_190_000,
        items: 1,
      },
      { plan_type: "geplant", plan_cents: 0, actual_cents: 0, expected_cents: 0, items: 0 },
      {
        plan_type: "ungeplant",
        plan_cents: null,
        actual_cents: 0,
        expected_cents: 5_000_050,
        items: 1,
      },
    ],
    planned_cents: 1_190_000,
    actual_cents: 0,
    expected_cents: 6_190_050,
    loose_contracts_cents: 0,
    buffer_cents: null,
    room_cents: null,
    unplanned_recent: [],
    ...overrides,
  };
}

function overview(overrides: Partial<Overview> = {}): Overview {
  return {
    settings,
    year: 2026,
    year_name: "2026/27",
    first_day: "2026-08-01",
    last_day: "2027-07-31",
    years: [
      { year: 2027, name: "2027/28" },
      { year: 2026, name: "2026/27" },
      { year: 2025, name: "2025/26" },
    ],
    rows: [
      {
        account: hardware,
        expected_cents: 5_000_050,
        previous_cents: null,
        actual_cents: 0,
        forecast_cents: 0,
        pending_cents: 0,
        contracts_cents: 0,
        projection_cents: 0,
      },
      {
        account: software,
        expected_cents: 1_190_000,
        previous_cents: 1_000_000,
        actual_cents: 0,
        forecast_cents: 600_000,
        pending_cents: 0,
        contracts_cents: 0,
        projection_cents: 0,
      },
    ],
    items: [
      {
        item: server,
        expected_cents: 5_000_050,
        previous_cents: null,
        actual_cents: 0,
        pending_cents: 0,
        forecast_cents: 5_000_050,
        status: "offen",
        closed_by_hand: false,
        closed_by_invoice: false,
        contracts: 0,
      },
      {
        item: office,
        expected_cents: 1_190_000,
        previous_cents: 1_000_000,
        actual_cents: 0,
        pending_cents: 0,
        forecast_cents: 1_190_000,
        status: "rechnung",
        closed_by_hand: false,
        closed_by_invoice: false,
        contracts: 1,
      },
    ],
    expected: { running_cents: 1_190_000, investment_cents: 5_000_050, total_cents: 6_190_050 },
    previous: { running_cents: 1_000_000, investment_cents: 0, total_cents: 1_000_000 },
    actual: { running_cents: 0, investment_cents: 0, total_cents: 0 },
    forecast: { running_cents: 600_000, investment_cents: 0, total_cents: 600_000 },
    pending: { running_cents: 0, investment_cents: 0, total_cents: 0 },
    contracts: { running_cents: 0, investment_cents: 0, total_cents: 0 },
    projection: { running_cents: 0, investment_cents: 0, total_cents: 0 },
    statuses: { open: 1, invoiced: 1, closed: 0 },
    open_invoices: 0,
    plan: planStatus(),
    ...overrides,
  };
}

/** Antwortet je Methode und Pfad; merkt sich alle Aufrufe. */
function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      // Nur JSON-Inhalte auslesen; ein hochgeladener Beleg ist eine Datei.
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes).find((route) => `${method} ${url}`.startsWith(route));
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

/** Beträge ohne die geschützten Leerzeichen der Zahlenformatierung. */
function plain(text: string | null): string {
  return (text ?? "").replace(/\s/g, " ");
}

describe("Anteile", () => {
  it("teilt genau auf 100 % auf, auch bei sehr großen Beträgen", () => {
    expect(splitShares({ 1: 1, 2: 1, 3: 1 })).toEqual({ 1: 3334, 2: 3333, 3: 3333 });
    expect(splitShares({ 1: 0, 2: 0 })).toEqual({ 1: 5000, 2: 5000 });
    const big = splitShares({ 1: 999_999_999_999, 2: 1 });
    expect(big[1]! + big[2]!).toBe(10_000);
    expect(big).toEqual({ 1: 10_000, 2: 0 });
    expect(parseShare("33,33")).toBe(3333);
    expect(parseShare("101")).toBeNull();
    expect(formatShare(3333)).toBe("33,33 %");
  });
});

describe("Beträge", () => {
  it("liest die deutsche Schreibweise und lehnt alles andere ab", () => {
    expect(parseEuro("11.900,00")).toBe(1_190_000);
    expect(parseEuro("11900")).toBe(1_190_000);
    expect(parseEuro("11900,5")).toBe(1_190_050);
    expect(parseEuro("1 190 €")).toBe(119_000);
    expect(parseEuro("0")).toBe(0);
    for (const bad of ["", "abc", "1.19,00", "12,345", "-5", "11,900.00", "9999999999999"]) {
      expect(parseEuro(bad)).toBeNull();
    }
  });

  it("schreibt Beträge für Anzeige und Eingabefeld", () => {
    expect(plain(formatEuro(1_190_000))).toBe("11.900,00 €");
    expect(euroInput(1_190_000)).toBe("11900,00");
    expect(euroInput(5)).toBe("0,05");
    expect(euroInput(null)).toBe("");
    expect(formatBudgetDay("2026-08-01")).toBe("01.08.2026");
  });
});

const suggestion = {
  year: 2026,
  year_name: "2026/27",
  invoicer_id: 1,
  invoicer_name: "Beispiel Software GmbH",
  lines: [
    {
      item_id: 11,
      item_number: "BP-2025-003",
      item_name: "Office-Lizenzen",
      account_number: "6815",
      account_name: "Softwarewartung",
      net_cents: 200_000,
      tax_rate_bp: 1900,
      gross_cents: 238_000,
      expected_net_cents: 1_000_000,
      invoiced_net_cents: 800_000,
      description: "Office-Lizenzen",
      closes_item: true,
      contract_title: null,
      partner_id: 1,
    },
  ],
  notes: [],
};

describe("Budgetposten", () => {
  it("zeigt Nummer, Status, Partner und Beträge, filtert und lädt ein anderes Jahr", async () => {
    const calls = stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
    });
    render(<ItemsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    const row = table.getByRole("row", { name: /Office-Lizenzen/ });
    expect(row).toHaveTextContent("BP-2025-003");
    expect(row).toHaveTextContent("Rechnung liegt vor");
    expect(row).toHaveTextContent("ab 2025/26, bis auf Weiteres");
    expect(row).toHaveTextContent("Beispiel Software GmbH");
    expect(plain(row.textContent)).toContain("11.900,00 €");
    expect(plain(row.textContent)).toContain("10.000,00 €");
    const serverRow = table.getByRole("row", { name: /Server/ });
    expect(serverRow).toHaveTextContent("stillgelegt");
    expect(serverRow).toHaveTextContent("einmalig 2026/27");
    expect(serverRow).toHaveTextContent("offen");
    // Ältere Posten ohne Partner: Hinweis
    expect(serverRow).toHaveTextContent("Partner fehlt");
    // Prognose und Abweichung gibt es nicht mehr.
    expect(table.queryByRole("columnheader", { name: "Prognose" })).toBeNull();
    expect(plain(screen.getByText(/^2 Budgetposten/).textContent)).toContain("geplant 61.900,50 €");
    // Lesende Rollen legen nichts an.
    expect(screen.queryByRole("button", { name: "Posten hinzufügen" })).toBeNull();
    // Gruppiert nach Konto
    expect(table.getByRole("rowheader", { name: /^0420 Hardware/ })).toBeVisible();

    // Nach Status filtern
    fireEvent.click(screen.getByRole("button", { name: "Offen · 1" }));
    expect(table.queryByRole("row", { name: /Office-Lizenzen/ })).toBeNull();
    expect(screen.getByText(/^1 von 2 Budgetposten/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(table.getByRole("row", { name: /Office-Lizenzen/ })).toBeVisible();

    // Suche nach der Nummer
    fireEvent.change(screen.getByLabelText("Suchen"), {
      target: { value: "bp-2026" },
    });
    expect(table.queryByRole("row", { name: /Office-Lizenzen/ })).toBeNull();
    expect(table.getByRole("row", { name: /Server/ })).toBeVisible();

    fireEvent.change(screen.getByLabelText("Wirtschaftsjahr"), { target: { value: "2025" } });
    await vi.waitFor(() =>
      expect(calls.map((call) => call.url)).toContain("/api/budget/overview?year=2025"),
    );
  });

  it("sortiert nach Spalten und gruppiert nach Partner oder gar nicht", async () => {
    stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
    });
    render(<ItemsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "keine" } });
    const names = () =>
      table
        .getAllByRole("button", { name: /^(Office-Lizenzen|Server)$/ })
        .map((button) => button.textContent);
    // Vorgabe: nach Nummer
    expect(names()).toEqual(["Office-Lizenzen", "Server"]);
    fireEvent.click(table.getByRole("button", { name: /^Geplant/ }));
    expect(table.getByRole("columnheader", { name: /^Geplant/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    expect(names()).toEqual(["Office-Lizenzen", "Server"]);
    fireEvent.click(table.getByRole("button", { name: /^Geplant/ }));
    expect(names()).toEqual(["Server", "Office-Lizenzen"]);
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "partner" } });
    expect(table.getByRole("rowheader", { name: /^Beispiel Software GmbH/ })).toBeVisible();
    expect(table.getByRole("rowheader", { name: /^Ohne Partner/ })).toBeVisible();
  });

  it("öffnet einen Posten rechts, hakt ihn ab und nimmt das Abhaken zurück", async () => {
    const row = {
      previous_cents: null,
      contracts: 0,
      actual_cents: 0,
      pending_cents: 119_000,
      closed_by_invoice: false,
    };
    const calls = stubFetch({
      "GET /api/budget/overview": overview({
        items: [
          {
            ...row,
            item: office,
            expected_cents: 1_190_000,
            forecast_cents: 1_190_000,
            status: "rechnung",
            closed_by_hand: false,
          },
          {
            ...row,
            item: server,
            expected_cents: 5_000_050,
            forecast_cents: 0,
            status: "abgeschlossen",
            closed_by_hand: true,
          },
        ],
      }),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/invoices": {
        year: 2026,
        year_name: "2026/27",
        years: [],
        entries: [
          invoice({ internal_number: "RE-7", lines: [invoiceLine({ gross_cents: 119_000 })] }),
        ],
      },
      "POST /api/budget/items/11/close": {
        item_id: 11,
        year: 2026,
        status: "abgeschlossen",
        closed_by_hand: true,
        closed_by_invoice: false,
      },
      "POST /api/budget/items/12/reopen": {
        item_id: 12,
        year: 2026,
        status: "offen",
        closed_by_hand: false,
        closed_by_invoice: false,
      },
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    const table = within(await screen.findByRole("table"));
    fireEvent.click(table.getByRole("button", { name: "Office-Lizenzen" }));
    const pane = within(screen.getByRole("dialog", { name: "Office-Lizenzen" }));
    expect(pane.getByText("BP-2025-003")).toBeVisible();
    expect(pane.getByRole("heading", { level: 2, name: "Office-Lizenzen" })).toHaveFocus();
    // Geplant 11.900 €, davon 1.190 € „zu prüfen“: auch die zählen gegen „noch frei“
    const money = pane.getByRole("region", { name: /^Beträge für/ });
    expect(plain(money.textContent)).toContain("10.710,00 € noch frei");
    expect(plain(money.textContent)).toContain("Zu prüfen1.190,00 €");
    // Rechnungen auf dem Posten
    expect(await pane.findByText(/RE-7/)).toBeVisible();
    fireEvent.click(pane.getByRole("button", { name: "Abschließen" }));
    await confirmDialog("Abschließen");
    expect(
      await screen.findByText("Office-Lizenzen ist im Wirtschaftsjahr 2026/27 abgeschlossen."),
    ).toBeVisible();
    expect(calls.find((call) => call.url === "/api/budget/items/11/close")?.body).toEqual({
      year: 2026,
    });
    // Von Hand abgeschlossen: wieder öffnen, nicht noch einmal abschließen
    fireEvent.click(table.getByRole("button", { name: "Server" }));
    const serverPane = within(screen.getByRole("dialog", { name: "Server" }));
    expect(serverPane.queryByRole("button", { name: "Abschließen" })).toBeNull();
    fireEvent.click(serverPane.getByRole("button", { name: "Wieder öffnen" }));
    await confirmDialog("Wieder öffnen");
    expect(await screen.findByText("Server ist wieder offen.")).toBeVisible();
    fireEvent.click(serverPane.getByRole("button", { name: "Detail schließen" }));
    expect(screen.queryByRole("dialog", { name: "Server" })).toBeNull();
  });

  it("bearbeitet mehrere Posten mit Vorschau und überspringt, was nicht geht", async () => {
    const calls = stubFetch({
      "POST /api/budget/items/bulk/preview": {
        total: 2,
        affected: 1,
        groups: [
          { kind: "aendern", count: 1, reason: "" },
          { kind: "nicht_moeglich", count: 1, reason: "Rechnung liegt auf dem Posten" },
        ],
        samples: [{ id: 12, title: "Server", before: "Server", after: "gelöscht" }],
      },
      "POST /api/budget/items/bulk/apply": { affected: 1, unchanged: 0, skipped: 1 },
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(bar).toHaveTextContent(/ausgewählt/);
    fireEvent.click(within(bar).getByRole("button", { name: "Löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("1 gehen nicht: Rechnung liegt auf dem Posten");
    fireEvent.click(within(dialog).getByRole("button", { name: "1 Budgetposten löschen" }));
    expect(await screen.findByText("1 Budgetposten gelöscht, 1 übersprungen.")).toBeVisible();
    const apply = calls.find((call) => call.url.endsWith("/bulk/apply"));
    expect(apply?.body).toMatchObject({ action: "loeschen" });
  });

  it("zeigt die Planart, filtert danach und ändert sie für mehrere Posten", async () => {
    const calls = stubFetch({
      "POST /api/budget/items/bulk/preview": {
        total: 2,
        affected: 1,
        groups: [
          { kind: "aendern", count: 1, reason: "" },
          { kind: "gleich", count: 1, reason: "" },
        ],
        samples: [{ id: 12, title: "Server", before: "Ungeplant", after: "Geplant zusätzlich" }],
      },
      "POST /api/budget/items/bulk/apply": { affected: 1, unchanged: 1, skipped: 0 },
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Fixkosten")).toBeVisible();
    expect(within(table).getByText("Ungeplant")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Planart"), { target: { value: "ungeplant" } });
    expect(screen.getByText(/^1 von 2 Budgetposten/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Office-Lizenzen" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Planart"), { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    const bar = within(screen.getByRole("region", { name: "Auswahl" }));
    fireEvent.click(bar.getByRole("button", { name: "Bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Feld"), { target: { value: "plan_type" } });
    fireEvent.change(screen.getByLabelText("Neuer Wert"), { target: { value: "geplant" } });
    const dialog = screen.getByRole("dialog", { name: /Budgetposten bearbeiten$/ });
    expect(await within(dialog).findByRole("cell", { name: "Geplant zusätzlich" })).toBeVisible();
    const preview = calls.find((call) => call.url.endsWith("/bulk/preview"));
    expect(preview?.body).toMatchObject({ field: "plan_type", value: "geplant" });
  });

  it("übernimmt die Planart aus der Adresse", async () => {
    window.history.replaceState(null, "", "/budget/posten?planart=ungeplant");
    stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
    });
    render(<ItemsPage roles={["Budget.Reader"]} />);
    await screen.findByRole("table");
    expect(screen.getByText(/^1 von 2 Budgetposten/)).toBeVisible();
    expect(screen.getByLabelText("Planart")).toHaveValue("ungeplant");
    window.history.replaceState(null, "", "/");
  });

  it("blendet Monatsposten auf Wunsch aus", async () => {
    const base = overview();
    const monthly = {
      ...base.items[1]!,
      item: {
        ...office,
        id: 21,
        number: "BP-2026-021",
        name: "Mobilfunk Januar 2026",
        monthly: true,
      },
    };
    stubFetch({
      "GET /api/budget/overview": { ...base, items: [...base.items, monthly] },
      "GET /api/budget/accounts": [hardware, software],
    });
    render(<ItemsPage roles={["Budget.Reader"]} />);
    await screen.findByRole("table");
    expect(screen.getByText(/^3 Budgetposten/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Monatsposten"), { target: { value: "ohne" } });
    expect(screen.getByText(/^2 von 3 Budgetposten/)).toBeVisible();
    expect(screen.queryByText("Mobilfunk Januar 2026")).toBeNull();
  });

  it("trägt mehrere Posten nacheinander ein und fragt vor dem Verwerfen", async () => {
    const calls = stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/partners": [partner],
      "POST /api/budget/items": { ...office, id: 13, number: "BP-2026-002", name: "Tastaturen" },
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Posten hinzufügen" }));
    const form = () => within(screen.getByRole("dialog", { name: "Posten hinzufügen" }));
    fireEvent.change(form().getByLabelText(/^Bezeichnung/), { target: { value: "Tastaturen" } });
    fireEvent.click(form().getByRole("radio", { name: "6815 Softwarewartung" }));
    await pick(form(), /^Partner/, "Beispiel Software GmbH");
    fireEvent.change(form().getByLabelText(/^Betrag netto/), { target: { value: "100,00" } });
    fireEvent.click(form().getByRole("button", { name: "Anlegen und nächsten eintragen" }));
    // Der Dialog bleibt offen, leer für den nächsten; die Rückmeldung steht darin.
    expect(await screen.findByText("Tastaturen (BP-2026-002) ist gespeichert.")).toBeVisible();
    expect(form().getByLabelText(/^Bezeichnung/)).toHaveValue("");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);

    // Mit Eingaben fragt der Dialog vor dem Schließen, ohne schließt er gleich.
    fireEvent.change(form().getByLabelText(/^Bezeichnung/), { target: { value: "Mäuse" } });
    fireEvent.click(form().getByRole("button", { name: "Abbrechen" }));
    const question = within(screen.getByRole("alertdialog", { name: "Eingaben verwerfen?" }));
    fireEvent.click(question.getByRole("button", { name: "Abbrechen" }));
    expect(form().getByLabelText(/^Bezeichnung/)).toHaveValue("Mäuse");
    fireEvent.change(form().getByLabelText(/^Bezeichnung/), { target: { value: "" } });
    fireEvent.click(form().getByRole("button", { name: "Maske schließen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("erfasst eine Rechnung aus dem Posten und aus der Auswahl", async () => {
    const calls = stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/invoices/suggestion": suggestion,
      "GET /api/budget/invoices": {
        year: 2026,
        year_name: "2026/27",
        years: [],
        entries: [],
        items: [],
      },
      "GET /api/budget/partners": [partner],
      "GET /api/budget/items": [office, server],
    });
    render(<ItemsPage roles={["Budget.Editor"]} selectedId={11} />);
    const pane = within(await screen.findByRole("dialog", { name: "Office-Lizenzen" }));
    // Der Dialog öffnet sich über der Liste, vorbelegt mit dem Posten; die Seite bleibt.
    const before = window.location.pathname;
    fireEvent.click(pane.getByRole("button", { name: "Rechnung erfassen" }));
    const form = within(await screen.findByRole("dialog", { name: "Rechnung erfassen" }));
    expect(
      calls.some((call) => call.url === "/api/budget/invoices/suggestion?items=11&year=2026"),
    ).toBe(true);
    expect(form.getByText("Aus dem Posten BP-2025-003 übernommen")).toBeVisible();
    expect(form.getByLabelText(/^Betrag netto/)).toHaveValue("2000,00");
    expect(window.location.pathname).toBe(before);
    fireEvent.click(form.getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByRole("dialog", { name: "Rechnung erfassen" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Office-Lizenzen" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    const bar = within(screen.getByRole("region", { name: "Auswahl" }));
    // Sammelrechnung nur für einen Partner; die Posten hier haben verschiedene.
    fireEvent.click(bar.getByRole("button", { name: "Sammelrechnung" }));
    expect(
      await screen.findByText(/Eine Sammelrechnung geht nur für Posten desselben Partners/),
    ).toBeVisible();
    expect(window.location.pathname).not.toBe("/budget/rechnungen");
    // Je Posten eine Rechnung: zur Schnellerfassung.
    fireEvent.click(bar.getByRole("button", { name: "Rechnungen erfassen" }));
    expect(window.location.pathname).toBe("/budget/rechnungen/erfassen");
    const query = new URLSearchParams(window.location.search);
    expect(query.get("jahr")).toBe("2026");
    expect(query.get("posten")?.split(",").sort()).toEqual(["11", "12"]);
  });

  it("öffnet die Sammelrechnung, wenn alle Posten denselben Partner haben", async () => {
    const calls = stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("checkbox", { name: /Office-Lizenzen/ }));
    const bar = within(screen.getByRole("region", { name: "Auswahl" }));
    fireEvent.click(bar.getByRole("button", { name: "Sammelrechnung" }));
    await vi.waitFor(() =>
      expect(
        calls.some((call) => call.url === "/api/budget/invoices/suggestion?items=11&year=2026"),
      ).toBe(true),
    );
    // Lässt sich der Vorschlag nicht laden, sagt die Seite das und öffnet keine leere Maske.
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("zeigt Lesenden kein Erfassen am Posten", async () => {
    stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/invoices": {
        year: 2026,
        year_name: "2026/27",
        years: [],
        entries: [],
        items: [],
      },
    });
    render(<ItemsPage roles={["Budget.Reader"]} selectedId={11} />);
    const pane = within(await screen.findByRole("dialog", { name: "Office-Lizenzen" }));
    expect(pane.queryByRole("button", { name: "Rechnung erfassen" })).toBeNull();
    expect(pane.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
  });

  it("legt einen Posten im Dialog an und ändert einen", async () => {
    const calls = stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "POST /api/budget/items": {
        ...office,
        id: 13,
        number: "BP-2026-002",
        name: "Zeiterfassung Lizenz",
      },
      "PUT /api/budget/items/12": { ...server, active: true },
      "GET /api/budget/contracts": {
        year: 2026,
        years: [{ year: 2026, name: "2026/27" }],
        current_year_name: "2026/27",
        notice_warn_days: 60,
        entries: [contract()],
      },
      "GET /api/projects/choices": [
        { id: 3, name: "WLAN-Erneuerung", status: "aktiv" },
        { id: 4, name: "Altes Projekt", status: "abgeschlossen" },
      ],
      "GET /api/budget/partners": [partner, { ...distributor, active: false }],
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Posten hinzufügen" }));
    const form = within(screen.getByRole("dialog", { name: "Posten hinzufügen" }));
    fireEvent.click(form.getByRole("button", { name: "Posten anlegen" }));
    // Beim Absenden stehen alle fehlenden Angaben oben, mit Links zu den Feldern.
    const summary = () => form.getAllByRole("alert")[0] as HTMLElement;
    expect(summary()).toHaveTextContent("4 Angaben fehlen noch.");
    expect(summary()).toHaveTextContent("Bezeichnung: Trag eine Bezeichnung ein.");
    expect(summary()).toHaveTextContent("Erwartete Kosten: Trag die erwarteten Kosten ein.");
    expect(summary()).toHaveTextContent("Konto: Wähle ein Konto.");
    fireEvent.change(form.getByRole("textbox", { name: "Bezeichnung" }), {
      target: { value: "Zeiterfassung Lizenz" },
    });
    // Danach wird live geprüft.
    expect(summary()).toHaveTextContent("3 Angaben fehlen noch.");
    // Stillgelegte Konten stehen bei einem neuen Posten nicht zur Wahl; wenige als Karten.
    const accountCards = form.getByRole("group", { name: "Konto" });
    expect(within(accountCards).getAllByRole("radio")).toHaveLength(1);
    fireEvent.click(within(accountCards).getByRole("radio", { name: "6815 Softwarewartung" }));
    // Der Partner ist Pflicht; stillgelegte stehen nicht zur Wahl.
    expect(summary()).toHaveTextContent("Partner: Wähle einen Partner.");
    fireEvent.focus(form.getByRole("combobox", { name: /^Partner/ }));
    const partnerList = await form.findByRole("listbox", { name: "Partner" });
    expect(
      within(partnerList)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Beispiel Software GmbH"]);
    await pick(form, /^Partner/, "Beispiel Software GmbH");
    // Betrag wahlweise netto oder brutto, Steuersatz frei
    fireEvent.click(form.getByRole("button", { name: "Brutto" }));
    fireEvent.change(form.getByLabelText(/^Betrag brutto/), { target: { value: "viel" } });
    fireEvent.click(form.getByRole("button", { name: "Posten anlegen" }));
    expect(summary()).toHaveTextContent("Der Betrag ist nicht lesbar");
    fireEvent.change(form.getByLabelText(/^Betrag brutto/), {
      target: { value: "5.000,00" },
    });
    expect(form.getByText(/Netto: 4\.201,68\s€ \(5\.000,00\s€ brutto mit 19 %\)/)).toBeVisible();
    // Einmalig: nur das Jahr; Beginn ist das gezeigte Jahr.
    expect(form.getByRole("button", { name: "Einmalig" })).toHaveAttribute("aria-pressed", "true");
    expect(form.getByLabelText("Wirtschaftsjahr")).toHaveValue("2026");
    expect(form.getByText("Plan: 5.000,00 € nur für Wirtschaftsjahr 2026/27.")).toBeVisible();
    // Planart: einmalig im laufenden Jahr schlägt die Werkbank „Ungeplant“ vor.
    const planCards = form.getByRole("group", { name: /^Planart/ });
    expect(within(planCards).getByRole("button", { name: "Ungeplant" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(form.getByText(/Vorschlag der Werkbank: Ungeplant/)).toBeVisible();
    // Mehrere Jahre brauchen ein Ende; dann heißt das Feld „Ab …“.
    fireEvent.click(form.getByRole("button", { name: "Mehrere Jahre" }));
    expect(form.getByLabelText("Ab Wirtschaftsjahr")).toHaveValue("2026");
    fireEvent.click(form.getByRole("button", { name: "Posten anlegen" }));
    expect(summary()).toHaveTextContent("bis zu welchem Wirtschaftsjahr");
    // Als Ende stehen nur Jahre nach dem Beginn zur Wahl.
    expect(
      within(form.getByLabelText(/^Bis Wirtschaftsjahr/))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Bitte wählen", "2027/28"]);
    fireEvent.change(form.getByLabelText(/^Bis Wirtschaftsjahr/), { target: { value: "2027" } });
    // Über mehrere Jahre: Vorschlag Fixkosten
    expect(within(planCards).getByRole("button", { name: "Fixkosten" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(plain(form.getByText(/^Plan: 5.000,00 € je Wirtschaftsjahr/).textContent)).toContain(
      "zusammen 10.000,00 €",
    );
    await pick(form, /^Vertrag/, "Wartung Zeiterfassung");
    // Abgeschlossene Projekte stehen bei einem neuen Posten nicht zur Wahl.
    const projectCards = form.getByRole("group", { name: "IT-Projekt" });
    expect(
      within(projectCards)
        .getAllByRole("radio")
        .map((option) => option.closest("label")?.textContent),
    ).toEqual(["Kein Projekt", "WLAN-Erneuerung"]);
    fireEvent.click(within(projectCards).getByRole("radio", { name: "WLAN-Erneuerung" }));
    fireEvent.click(form.getByRole("button", { name: "Posten anlegen" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await screen.findByText("Zeiterfassung Lizenz (BP-2026-002) ist gespeichert."),
    ).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      account_id: 1,
      partner_id: 1,
      name: "Zeiterfassung Lizenz",
      amount_cents: 500_000,
      net_cents: 420_168,
      tax_rate_bp: 1900,
      start_year: 2026,
      end_year: 2027,
      note: "",
      tags: [],
      active: true,
      contract_id: 1,
      project_id: 3,
      plan_type: "fix",
    });

    // Bearbeiten: Laufzeit und Betrag sind vorbelegt.
    fireEvent.click(await screen.findByRole("button", { name: "Server" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const edit = within(screen.getByRole("dialog", { name: "Server bearbeiten" }));
    expect(edit.getByRole("button", { name: "Einmalig" })).toHaveAttribute("aria-pressed", "true");
    expect(edit.getByLabelText(/^Betrag netto/)).toHaveValue("42017,23");
    expect(edit.getByLabelText("Steuersatz (%)")).toHaveValue("19");
    fireEvent.click(edit.getByLabelText("Budgetposten ist aktiv"));
    fireEvent.click(edit.getByRole("button", { name: "Bis auf Weiteres" }));
    // Älterer Posten ohne Partner: beim Speichern Pflicht
    expect(edit.getByRole("combobox", { name: /^Partner/ })).toHaveValue("");
    await pick(edit, /^Partner/, "Beispiel Software GmbH");
    fireEvent.click(edit.getByRole("button", { name: "Änderungen speichern" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
        account_id: 2,
        partner_id: 1,
        name: "Server",
        start_year: 2026,
        end_year: null,
        active: true,
        contract_id: null,
        // Beim Bearbeiten bleibt die gespeicherte Planart, auch wenn sich die Laufzeit ändert.
        plan_type: "ungeplant",
      }),
    );
  });
});

describe("Links und PDF", () => {
  it("öffnet einen Posten über seine Adresse, zeigt das PDF und kopiert den Link", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.history.replaceState(null, "", "/budget/posten/11?jahr=2026");
    const ref = {
      id: 7,
      number: "RE-7",
      invoice_date: "2026-10-01",
      year: 2026,
      status: "gebucht" as const,
      has_document: true,
    };
    stubFetch({
      "GET /api/budget/overview": overview({
        items: [
          {
            item: {
              ...office,
              invoices: [ref, { ...ref, id: 3, number: "RE-3", year: 2025 }],
            },
            previous_cents: null,
            contracts: 1,
            actual_cents: 119_000,
            pending_cents: 0,
            closed_by_invoice: false,
            expected_cents: 1_190_000,
            forecast_cents: 1_190_000,
            status: "rechnung",
            closed_by_hand: false,
          },
        ],
      }),
      "GET /api/budget/accounts": [software],
      "GET /api/budget/invoices": {
        year: 2026,
        year_name: "2026/27",
        years: [],
        entries: [
          invoice({ id: 7, internal_number: "RE-7", doc_name: "re-7.pdf", lines: [invoiceLine()] }),
        ],
      },
    });
    render(<ItemsPage roles={["Budget.Reader"]} selectedId={11} />);
    const pane = within(await screen.findByRole("dialog", { name: "Office-Lizenzen" }));
    // Status hängt an der Rechnung, das PDF-Symbol öffnet den Beleg direkt.
    const row = screen.getByRole("row", { name: /Office-Lizenzen/ });
    expect(within(row).getByRole("link", { name: "PDF von Rechnung RE-7 öffnen" })).toHaveAttribute(
      "href",
      "/api/budget/invoices/7/document",
    );
    expect(pane.getByRole("link", { name: "Wartung Zeiterfassung" })).toHaveAttribute(
      "href",
      "/budget/vertraege/1",
    );
    const bills = within(pane.getByRole("region", { name: "Rechnungen" }));
    expect(await bills.findByRole("link", { name: "RE-7" })).toHaveAttribute(
      "href",
      "/budget/rechnungen/7?jahr=2026",
    );
    expect(bills.getByRole("link", { name: "PDF von Rechnung RE-7 öffnen" })).toBeVisible();
    // Rechnungen anderer Jahre stehen zugeklappt darunter
    expect(bills.getByText("Andere Geschäftsjahre (1)")).toBeVisible();
    expect(bills.getByRole("link", { name: "RE-3", hidden: true })).toHaveAttribute(
      "href",
      "/budget/rechnungen/3?jahr=2025",
    );

    const copy = pane.getByRole("button", { name: "Link kopieren" });
    fireEvent.click(copy);
    await vi.waitFor(() => expect(copy).toHaveTextContent("Kopiert"));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/budget/posten/11?jahr=2026`);

    // Schließen führt zurück zur Liste; die Adresse folgt.
    fireEvent.click(pane.getByRole("button", { name: "Detail schließen" }));
    expect(window.location.pathname).toBe("/budget/posten");
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });
});

describe("Übersicht", () => {
  it("erklärt den leeren Zustand", async () => {
    stubFetch({
      "GET /api/budget/overview": overview({
        rows: [],
        expected: { running_cents: 0, investment_cents: 0, total_cents: 0 },
        items: [],
        statuses: { open: 0, invoiced: 0, closed: 0 },
        actual: { running_cents: 0, investment_cents: 0, total_cents: 0 },
        forecast: { running_cents: 0, investment_cents: 0, total_cents: 0 },
        open_invoices: 0,
      }),
    });
    render(<BudgetOverviewPage roles={["Budget.Editor"]} />);
    expect(await screen.findByText(/Es sind noch keine Konten angelegt/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Konten anlegen" })).toHaveAttribute(
      "href",
      "/budget/konten",
    );
  });
});

describe("Konten", () => {
  it("zeigt Lesenden nur die Liste", async () => {
    stubFetch({ "GET /api/budget/accounts": [hardware, software] });
    render(<AccountsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("region", { name: "Konten" }));
    expect(table.getAllByRole("row")).toHaveLength(3);
    expect(table.getByRole("row", { name: /0420/ })).toHaveTextContent("stillgelegt");
    expect(screen.queryByRole("button", { name: /bearbeiten/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Konto anlegen" })).toBeNull();
  });

  it("bleibt für das nächste Konto offen und fragt vor dem Verwerfen", async () => {
    stubFetch({
      "GET /api/budget/accounts": [hardware],
      "POST /api/budget/accounts": { ...software, id: 3, number: "6820", name: "Telefonie" },
    });
    render(<AccountsPage roles={["Budget.Editor"]} />);
    await screen.findByRole("region", { name: "Konten" });
    fireEvent.click(screen.getByRole("button", { name: "Konto anlegen" }));
    fireEvent.change(screen.getByLabelText(/^Kontonummer/), { target: { value: "6820" } });
    fireEvent.change(screen.getByLabelText(/^Bezeichnung/), { target: { value: "Telefonie" } });
    fireEvent.click(screen.getByRole("button", { name: "Anlegen und nächstes eintragen" }));
    expect(await screen.findByText("Konto 6820 ist gespeichert.")).toBeVisible();
    const dialog = within(screen.getByRole("dialog", { name: "Konto anlegen" }));
    expect(dialog.getByLabelText(/^Kontonummer/)).toHaveValue("");
    fireEvent.change(dialog.getByLabelText(/^Kontonummer/), { target: { value: "7000" } });
    fireEvent.click(dialog.getByRole("button", { name: "Abbrechen" }));
    await confirmDialog("Verwerfen");
    expect(screen.queryByRole("dialog", { name: "Konto anlegen" })).toBeNull();
  });

  it("legt ein Konto an und ändert eines", async () => {
    const created: Account = { ...software, id: 3, number: "6820", name: "Telefonie" };
    const calls = stubFetch({
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/partners": [partner],
      "POST /api/budget/accounts": created,
      "PUT /api/budget/accounts/2": { ...hardware, active: true },
    });
    render(<AccountsPage roles={["Budget.Editor"]} />);
    await screen.findByRole("region", { name: "Konten" });

    fireEvent.click(screen.getByRole("button", { name: "Konto anlegen" }));
    const accountForm = within(screen.getByRole("dialog", { name: "Konto anlegen" }));
    fireEvent.click(accountForm.getByRole("button", { name: "Konto anlegen" }));
    expect(accountForm.getByRole("link", { name: /^Kontonummer/ })).toBeVisible();
    expect(accountForm.getByRole("link", { name: /^Bezeichnung/ })).toBeVisible();
    fireEvent.change(screen.getByLabelText(/^Kontonummer/), { target: { value: " 6820 " } });
    fireEvent.change(screen.getByLabelText(/^Bezeichnung/), { target: { value: "Telefonie" } });
    fireEvent.click(accountForm.getByRole("button", { name: "Konto anlegen" }));
    expect(await screen.findByText("Konto 6820 ist gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      number: "6820",
      name: "Telefonie",
      kind: "laufend",
      note: "",
      active: true,
    });
    // Nach dem Speichern schließt das Fenster.
    expect(screen.queryByLabelText(/^Kontonummer/)).toBeNull();

    // Ein Klick auf die Zeile öffnet das Konto als Blatt; dort wird bearbeitet.
    fireEvent.click(screen.getByRole("button", { name: "0420 Hardware" }));
    const sheet = within(screen.getByRole("dialog", { name: "Konto 0420 Hardware" }));
    expect(sheet.getByRole("link", { name: "Budgetposten zeigen" })).toHaveAttribute(
      "href",
      "/budget/posten?suche=0420",
    );
    expect(window.location.search).toBe("?auswahl=2");
    fireEvent.click(sheet.getByRole("button", { name: "Bearbeiten" }));
    expect(screen.getByRole("heading", { name: "Konto 0420 bearbeiten" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Investition" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByLabelText("Konto ist aktiv"));
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("Konto 0420 ist gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
      number: "0420",
      active: true,
    });
    const table = within(screen.getByRole("region", { name: "Konten" }));
    expect(table.getByRole("row", { name: /0420/ })).toHaveTextContent("aktiv");
  });

  it("zeigt Plan, Ist und Hochrechnung je Konto, sucht, filtert und sortiert", async () => {
    stubFetch({
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/overview": overview({
        rows: [
          {
            account: hardware,
            expected_cents: 1_000_000,
            previous_cents: null,
            actual_cents: 900_000,
            forecast_cents: 0,
            pending_cents: 0,
            contracts_cents: 300_000,
            projection_cents: 1_200_000,
          },
          {
            account: software,
            expected_cents: 1_000_000,
            previous_cents: null,
            actual_cents: 100_000,
            forecast_cents: 0,
            pending_cents: 0,
            contracts_cents: 0,
            projection_cents: 100_000,
          },
        ],
      }),
    });
    render(<AccountsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("region", { name: "Konten" }));
    const hardwareRow = await table.findByRole("row", { name: /0420/ });
    expect(plain(hardwareRow.textContent)).toContain("12.000,00 €");
    expect(hardwareRow).toHaveTextContent("90 %");
    expect(within(hardwareRow).getByText(/12\.000,00/)).toHaveClass("budget-bad");
    expect(screen.getByText(/^2 Konten/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "6815" } });
    expect(screen.getByText(/^1 von 2 Konten/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Sortieren"), {
      target: { value: "ausschoepfung-ab" },
    });
    const names = table.getAllByRole("rowheader").map((cell) => cell.textContent ?? "");
    expect(names[0]).toContain("0420");
  });
});

describe("Einstellungen", () => {
  it("speichert Beginn, Bezeichnung und Kostenstelle", async () => {
    const calls = stubFetch({
      "GET /api/budget/settings": settings,
      "GET /api/budget/tags": [],
      "GET /api/budget/frames": [],
      "PUT /api/budget/settings": { ...settings, start_month: 1, current_year_name: "2026" },
    });
    render(<BudgetSettingsPage />);
    expect(await screen.findByLabelText("Beginn des Geschäftsjahrs")).toHaveValue("8");
    expect(screen.getByText(/endet am letzten Tag im Juli/)).toBeVisible();
    expect(screen.getByText("Laufend: Wirtschaftsjahr 2026/27")).toBeVisible();

    fireEvent.change(screen.getByLabelText("Bezeichnung"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Bezeichnung");

    fireEvent.change(screen.getByLabelText("Bezeichnung"), {
      target: { value: "Wirtschaftsjahr" },
    });
    fireEvent.change(screen.getByLabelText("Beginn des Geschäftsjahrs"), {
      target: { value: "1" },
    });
    expect(screen.getByText(/endet am letzten Tag im Dezember/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
    expect(await screen.findByText("Die Einstellungen sind gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      start_month: 1,
      year_label: "Wirtschaftsjahr",
      cost_center: "4711",
    });
    expect(screen.getByText("Laufend: Wirtschaftsjahr 2026")).toBeVisible();
  });
});

const partner: Partner = {
  id: 1,
  name: "Beispiel Software GmbH",
  is_contract_partner: true,
  is_invoicer: true,
  customer_number: "K-100",
  note: "",
  active: true,
};
const distributor: Partner = {
  ...partner,
  id: 2,
  name: "Beispiel Distribution AG",
  is_contract_partner: false,
};

function contract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: 1,
    title: "Wartung Zeiterfassung",
    partner_id: 1,
    partner_name: "Beispiel Software GmbH",
    items: [
      {
        id: 11,
        number: "BP-2025-003",
        name: "Office-Lizenzen",
        account_number: "6815",
        account_name: "Softwarewartung",
      },
    ],
    invoicer_id: null,
    invoicer_name: null,
    dpa_status: "vorhanden",
    yearly_cents: 600_000,
    number: "V-1",
    starts_on: "2026-01-01",
    ends_on: "2026-12-31",
    renewal_months: 12,
    notice_months: 1,
    cancelled_to: null,
    net_cents: 42_017,
    tax_rate_bp: 1900,
    amount_cents: 50_000,
    interval: "monatlich",
    note: "",
    running: true,
    term_end: "2026-12-31",
    notice_deadline: "2026-11-30",
    days_to_deadline: 15,
    deadline_soon: true,
    current_year_cents: 600_000,
    year_actual_cents: 0,
    closed_items: 0,
    ...overrides,
  };
}

describe("Hilfen für Verträge", () => {
  it("stuft den Kündigungstermin ein", () => {
    expect(deadlineBadge(contract())).toEqual({ text: "noch 15 Tage", tone: "bad" });
    // „Bald“ heißt überall 60 Tage
    expect(deadlineBadge(contract({ days_to_deadline: 60 }))).toEqual({
      text: "noch 60 Tage",
      tone: "todo",
    });
    expect(deadlineBadge(contract({ days_to_deadline: 90 }))).toEqual({
      text: "in 3 Monaten",
      tone: "ok",
    });
    expect(deadlineBadge(contract({ days_to_deadline: 300 }))).toEqual({
      text: "in 10 Monaten",
      tone: "ok",
    });
    expect(deadlineBadge(contract({ days_to_deadline: -3 }))?.text).toBe("Frist verstrichen");
    expect(deadlineBadge(contract({ days_to_deadline: null }))).toBeNull();
    expect(deadlineBadge(contract({ running: false }))).toBeNull();
  });

  it("beschreibt Laufzeit, Partnerrolle und Anteile", () => {
    expect(termText(contract())).toBe("01.01.2026 bis 31.12.2026, verlängert sich um 12 Monate");
    expect(termText(contract({ ends_on: null, term_end: null, renewal_months: null }))).toBe(
      "seit 01.01.2026, unbefristet",
    );
    expect(termText(contract({ cancelled_to: "2026-09-30" }))).toBe(
      "01.01.2026 bis 30.09.2026 (gekündigt)",
    );
    expect(partnerRoles(partner)).toBe("Vertragspartner und Rechnungssteller");
    expect(partnerRoles(distributor)).toBe("Rechnungssteller");
    expect(share(600_000, 1_190_000)).toBe(50);
    expect(share(5, 0)).toBe(100);
    expect(share(0, 0)).toBe(0);
    expect(share(300, 100)).toBe(100);
    expect(grossCents(100_000, 1900)).toBe(119_000);
    expect(grossCents(999, 700)).toBe(1069);
    expect(grossCents(2, 1900)).toBe(2);
    expect(formatRate(1900)).toBe("19 %");
    expect(formatRate(810)).toBe("8,1 %");
    expect(parseRate("19")).toBe(1900);
    expect(parseRate("8,1 %")).toBe(810);
    expect(parseRate("0")).toBe(0);
    for (const bad of ["", "abc", "19.5", "101", "7,123"]) {
      expect(parseRate(bad)).toBeNull();
    }
  });
});

describe("Übersicht mit Karten und Balken", () => {
  it("zeigt Kennzahlen, Balken, Termine und Handlungsbedarf", async () => {
    stubFetch({
      "GET /api/budget/overview": overview({
        rows: [
          {
            account: hardware,
            expected_cents: null,
            previous_cents: null,
            actual_cents: 0,
            forecast_cents: 119_000,
            pending_cents: 0,
            contracts_cents: 0,
            projection_cents: 0,
          },
          {
            account: software,
            expected_cents: 500_000,
            previous_cents: 1_000_000,
            actual_cents: 0,
            forecast_cents: 600_000,
            pending_cents: 119_000,
            contracts_cents: 500_000,
            projection_cents: 619_000,
          },
        ],
        expected: { running_cents: 500_000, investment_cents: 0, total_cents: 500_000 },
        actual: { running_cents: 0, investment_cents: 0, total_cents: 0 },
        forecast: { running_cents: 600_000, investment_cents: 119_000, total_cents: 719_000 },
        pending: { running_cents: 119_000, investment_cents: 0, total_cents: 119_000 },
        // 1.000 € aus einem Vertrag ohne Budgetposten
        contracts: { running_cents: 600_000, investment_cents: 0, total_cents: 600_000 },
        projection: { running_cents: 719_000, investment_cents: 0, total_cents: 719_000 },
        open_invoices: 0,
        plan: planStatus({
          frame_cents: 1_000_000,
          buffer_cents: 810_000,
          room_cents: -50_000,
          expected_cents: 1_050_000,
          types: [
            {
              plan_type: "fix",
              plan_cents: 190_000,
              actual_cents: 0,
              expected_cents: 200_000,
              items: 2,
            },
            { plan_type: "geplant", plan_cents: 0, actual_cents: 0, expected_cents: 0, items: 0 },
            {
              plan_type: "ungeplant",
              plan_cents: null,
              actual_cents: 0,
              expected_cents: 850_000,
              items: 1,
            },
          ],
          planned_cents: 190_000,
          unplanned_recent: [
            {
              id: 12,
              number: "BP-2026-001",
              name: "Server",
              partner_name: null,
              created_at: "2026-12-01T10:00:00Z",
              expected_cents: 850_000,
            },
          ],
        }),
      }),
      "GET /api/budget/contracts": {
        year: 2026,
        years: [{ year: 2026, name: "2026/27" }],
        current_year_name: "2026/27",
        notice_warn_days: 60,
        entries: [
          contract(),
          contract({ id: 2, title: "Backup", dpa_status: "fehlt", days_to_deadline: 400 }),
        ],
      },
    });
    render(<BudgetOverviewPage roles={["Budget.Reader"]} />);
    // Planung und Ist: Rahmen, Geplant, Erwartet, Spielraum (negativ rot)
    const planning = within(await screen.findByRole("region", { name: "Planung und Ist 2026/27" }));
    const room = planning.getByText(/^Spielraum/, { selector: "dt" });
    expect(plain(room.nextSibling?.textContent ?? null)).toBe("−500,00 €");
    expect(room.nextSibling).toHaveClass("budget-bad");
    expect(planning.getByRole("img", { name: /^Rahmen 10\.000,00/ })).toBeVisible();
    const types = within(planning.getByRole("table", { name: /je Planart/ }));
    expect(types.getByRole("rowheader", { name: /Puffer für Ungeplantes/ })).toBeVisible();
    // 8.500 € ungeplant bei 8.100 € Puffer: 105 %, rot
    expect(types.getByText("105 % des Puffers")).toHaveClass("budget-bad");
    expect(types.getByRole("link", { name: "2 Posten" })).toHaveAttribute(
      "href",
      "/budget/posten?planart=fix&jahr=2026",
    );
    expect(planning.getByRole("link", { name: "Server" })).toBeVisible();
    expect(screen.getByText(/1 offen, 1 mit\s+Rechnung, 0 abgeschlossen/)).toBeVisible();
    // Konten nach Art, mit Hochrechnung und Ausschöpfung; leere Konten erst auf Wunsch
    const konten = within(screen.getByRole("table", { name: /Budget nach Konten/ }));
    expect(konten.getByRole("rowheader", { name: "Laufende Kosten" })).toBeVisible();
    expect(konten.getByRole("img", { name: "Softwarewartung: 0 % ausgeschöpft" })).toBeVisible();
    expect(konten.getByRole("rowheader", { name: /Verträge ohne Budgetposten/ })).toBeVisible();
    expect(konten.queryByRole("rowheader", { name: /Hardware/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 Konto ohne Beträge zeigen" }));
    expect(konten.getByRole("rowheader", { name: /Hardware/ })).toBeVisible();
    expect(screen.queryByText(/Prognose/)).toBeNull();
    // Hochrechnung über dem Plan: Konto über dem Plan
    expect(
      within(screen.getByRole("region", { name: "Zu erledigen" })).getByRole("link", {
        name: /1 Konto über dem Plan/,
      }),
    ).toBeVisible();

    // Zu erledigen mit Sprung in die Liste
    const todo = within(screen.getByRole("region", { name: "Zu erledigen" }));
    expect(todo.getByRole("link", { name: /1 Vertrag ohne AVV/ })).toHaveAttribute(
      "href",
      "/budget/vertraege",
    );
    expect(todo.getByRole("link", { name: /1 Posten ohne Partner/ })).toHaveAttribute(
      "href",
      "/budget/posten",
    );

    const dates = within(await screen.findByRole("region", { name: "Kündigungstermine" }));
    expect(dates.getByRole("link", { name: "Wartung Zeiterfassung" })).toHaveAttribute(
      "href",
      "/budget/vertraege/1",
    );
    expect(screen.getByText(/Nur Lesezugriff/)).toBeVisible();
    expect(dates.getByText("noch 15 Tage")).toBeVisible();
    expect(dates.queryByText("Backup")).toBeNull();
  });
});

describe("Partner", () => {
  it("legt einen Partner an und prüft die Rolle", async () => {
    const calls = stubFetch({
      "GET /api/budget/partners": [partner],
      "POST /api/budget/partners": distributor,
    });
    render(<PartnersPage roles={["Budget.Editor"]} />);
    const table = within(await screen.findByRole("region", { name: "Partner" }));
    expect(table.getByRole("row", { name: /Beispiel Software GmbH/ })).toHaveTextContent(
      "Vertragspartner und Rechnungssteller",
    );
    fireEvent.click(screen.getByRole("button", { name: "Partner anlegen" }));
    const form = within(screen.getByRole("dialog", { name: "Partner anlegen" }));
    fireEvent.change(form.getByLabelText(/^Name der Firma/), {
      target: { value: "Beispiel Distribution AG" },
    });
    fireEvent.click(form.getByLabelText("Vertragspartner"));
    fireEvent.click(form.getByLabelText("Rechnungssteller"));
    fireEvent.click(form.getByRole("button", { name: "Partner anlegen" }));
    expect(form.getAllByText(/oder beides an/).length).toBeGreaterThan(0);
    fireEvent.click(form.getByLabelText("Rechnungssteller"));
    fireEvent.click(form.getByRole("button", { name: "Partner anlegen" }));
    expect(await screen.findByText("Beispiel Distribution AG ist gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
      name: "Beispiel Distribution AG",
      is_contract_partner: false,
      is_invoicer: true,
    });
  });
});

describe("Partner mehrfach", () => {
  it("legt mehrere Partner still und löscht nur, was geht", async () => {
    const calls = stubFetch({
      "POST /api/budget/partners/bulk/preview": {
        total: 2,
        affected: 1,
        groups: [
          { kind: "aendern", count: 1, reason: "" },
          {
            kind: "nicht_moeglich",
            count: 1,
            reason: "hat Verträge, Rechnungen oder Budgetposten (stattdessen stilllegen)",
          },
        ],
        samples: [{ id: 2, title: "Beispiel Distribution AG", before: "aktiv", after: "gelöscht" }],
      },
      "POST /api/budget/partners/bulk/apply": { affected: 1, unchanged: 0, skipped: 1 },
      "GET /api/budget/partners": [partner, distributor],
    });
    render(<PartnersPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(bar).toHaveTextContent("2 Partner ausgewählt");
    fireEvent.click(within(bar).getByRole("button", { name: "Löschen" }));
    const dialog = await screen.findByRole("alertdialog", { name: "2 Partner löschen?" });
    expect(dialog).toHaveTextContent("stattdessen stilllegen");
    fireEvent.click(within(dialog).getByRole("button", { name: "1 Partner löschen" }));
    expect(await screen.findByText("1 Partner gelöscht, 1 übersprungen.")).toBeVisible();
    // Die Liste ist nach Namen sortiert, die Auswahl folgt ihr
    const body = calls.find((call) => call.url.endsWith("/bulk/apply"))?.body as {
      ids: number[];
      action: string;
    };
    expect(body.action).toBe("loeschen");
    expect([...body.ids].sort()).toEqual([1, 2]);
  });

  it("zeigt Lesenden nur den Export", async () => {
    stubFetch({ "GET /api/budget/partners": [partner] });
    render(<PartnersPage roles={["Budget.Reader"]} />);
    expect(await screen.findByRole("button", { name: "Excel-Export" })).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("Verträge", () => {
  const routes = {
    "GET /api/budget/contracts": {
      year: 2026,
      years: [{ year: 2026, name: "2026/27" }],
      current_year_name: "2026/27",
      notice_warn_days: 60,
      entries: [
        contract({ invoicer_id: 2, invoicer_name: "Beispiel Distribution AG" }),
        contract({
          id: 2,
          title: "Altvertrag",
          running: false,
          cancelled_to: "2025-12-31",
          notice_deadline: null,
          days_to_deadline: null,
          current_year_cents: 0,
          dpa_status: "fehlt",
        }),
      ],
    },
    "GET /api/budget/partners": [partner, distributor],
    "GET /api/budget/items": [office, server],
  };

  it("zeigt laufende Verträge mit Kennzahlen, Termin und AVV und filtert", async () => {
    stubFetch(routes);
    render(<ContractsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    // Kopfzeile und ein laufender Vertrag
    expect(table.getAllByRole("row")).toHaveLength(2);
    const row = table.getByRole("row", { name: /Wartung Zeiterfassung/ });
    expect(row).toHaveTextContent("noch 15 Tage");
    expect(plain(row.textContent)).toContain("6.000,00 € im Jahr");
    expect(screen.getByRole("button", { name: "Kündigung bald · 1" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Vertrag anlegen" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Alle · 2" }));
    expect(table.getByRole("row", { name: /Altvertrag/ })).toHaveTextContent("beendet");
    fireEvent.click(screen.getByRole("button", { name: "AVV fehlt · 1" }));
    expect(table.queryByRole("row", { name: /Wartung Zeiterfassung/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "wartung" } });
    expect(table.getByRole("row", { name: /Wartung Zeiterfassung/ })).toBeVisible();
  });

  it("setzt AVV für mehrere Verträge mit Vorschau", async () => {
    const calls = stubFetch({
      "POST /api/budget/contracts/bulk/preview": {
        total: 1,
        affected: 1,
        groups: [{ kind: "aendern", count: 1, reason: "" }],
        samples: [{ id: 1, title: "Wartung Zeiterfassung", before: "fehlt", after: "vorhanden" }],
      },
      "POST /api/budget/contracts/bulk/apply": { affected: 1, unchanged: 0, skipped: 0 },
      ...routes,
    });
    render(<ContractsPage roles={["Budget.Editor"]} />);
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Wartung Zeiterfassung auswählen" }),
    );
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(bar).toHaveTextContent("1 Vertrag ausgewählt");
    fireEvent.click(within(bar).getByRole("button", { name: "Bearbeiten" }));
    const panel = within(screen.getByRole("dialog", { name: "1 Vertrag bearbeiten" }));
    fireEvent.change(panel.getByLabelText("Feld"), { target: { value: "dpa_status" } });
    fireEvent.change(panel.getByLabelText("Neuer Wert"), { target: { value: "vorhanden" } });
    fireEvent.click(await panel.findByRole("button", { name: "1 Vertrag ändern" }));
    expect(await screen.findByText("1 Vertrag geändert.")).toBeVisible();
    expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toEqual({
      ids: [1],
      action: "setzen",
      field: "dpa_status",
      value: "vorhanden",
    });
  });

  it("zeigt Monatsbetrag mit Jahressumme sowie Soll und Ist im Geschäftsjahr", async () => {
    const calls = stubFetch({
      ...routes,
      "GET /api/budget/contracts": {
        ...routes["GET /api/budget/contracts"],
        years: [
          { year: 2027, name: "2027/28" },
          { year: 2026, name: "2026/27" },
        ],
        entries: [contract({ year_actual_cents: 150_000, closed_items: 1 })],
      },
    });
    render(<ContractsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    expect(table.getByRole("columnheader", { name: "Soll 2026/27" })).toBeInTheDocument();
    const row = plain(table.getByRole("row", { name: /Wartung Zeiterfassung/ }).textContent);
    expect(row).toContain("500,00 € monatlich");
    expect(row).toContain("6.000,00 € im Jahr");
    expect(row).toContain("1.500,00 €");
    expect(row).toContain("1 von 1 Posten abgeschlossen");
    // Die Summen stehen bei der Trefferzahl
    expect(plain(screen.getByText(/· Soll 2026\/27/).textContent)).toMatch(
      /Soll 2026\/27 [\d.]+,00 € · Ist 1\.500,00 €/,
    );
    fireEvent.change(screen.getByLabelText("Geschäftsjahr"), { target: { value: "2027" } });
    await vi.waitFor(() =>
      expect(calls.map((call) => call.url)).toContain("/api/budget/contracts?year=2027"),
    );
  });

  it("zeigt einen Vertrag rechts mit Daten, Fristen und Posten und legt Monatsposten an", async () => {
    const calls = stubFetch({
      ...routes,
      "GET /api/budget/accounts": [hardware, software],
      "POST /api/budget/contracts/1/monthly-items": { created: [office, server], skipped: 1 },
    });
    const { unmount } = render(<ContractsPage roles={["Budget.Editor"]} selectedId={1} />);
    const pane = within(
      await screen.findByRole("dialog", { name: "Vertrag Wartung Zeiterfassung" }),
    );
    expect(pane.getByText("Beispiel Distribution AG")).toBeVisible();
    expect(pane.getByText("1 Monate zum Laufzeitende")).toBeVisible();
    expect(pane.getByText("30.11.2026")).toBeVisible();
    expect(plain(pane.getByText(/^Verlängert sich um 12 Monate/).textContent)).toContain(
      "6.000,00 € im Jahr",
    );
    // Verknüpft: Sprung zum Budgetposten, eigener Link des Vertrags
    expect(
      within(pane.getByRole("region", { name: "Verknüpft" })).getByRole("link", {
        name: /Office-Lizenzen/,
      }),
    ).toHaveAttribute("href", "/budget/posten/11?jahr=2026");
    // Der einzige laufende Vertrag: kein weiterer zum Blättern
    expect(pane.getByRole("button", { name: "Nächste" })).toBeDisabled();
    expect(pane.getByText("Kündigung: noch 15 Tage")).toBeVisible();
    // Monatlicher Vertrag: Vorschlag „Monatsposten anlegen“ mit dem Konto der Posten
    expect(pane.getByRole("radio", { name: "6815 Softwarewartung" })).toBeChecked();
    fireEvent.click(pane.getByRole("button", { name: /^Monatsposten für 2026\/27 anlegen/ }));
    expect(await screen.findByText("2 Monatsposten sind angelegt, 1 gab es schon.")).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      year: 2026,
      account_id: 1,
    });
    unmount();

    render(<ContractsPage roles={["Budget.Reader"]} selectedId={99} />);
    expect(await screen.findByText(/Diesen Vertrag gibt es nicht/)).toBeVisible();
  });

  it("bietet in der Maske zuerst die Posten des Vertragspartners an, andere über die Suche", async () => {
    const free = { ...office, contract_id: null, contract_title: null };
    const other = {
      ...server,
      id: 13,
      number: "BP-2026-002",
      name: "Firewall",
      active: true,
      partner_id: 2,
      partner_name: "Beispiel Distribution AG",
    };
    stubFetch({ ...routes, "GET /api/budget/items": [free, other] });
    render(<ContractsPage roles={["Budget.Manager"]} />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Vertrag anlegen" }));
    const form = within(screen.getByRole("dialog", { name: "Vertrag anlegen" }));
    // Ohne Vertragspartner und ohne Suche: nur der Hinweis, keine lange Liste
    expect(form.getByText(/Wähl zuerst den Vertragspartner/)).toBeVisible();
    expect(form.queryByRole("checkbox")).toBeNull();
    await pick(form, /^Vertragspartner/, "Beispiel Software GmbH");
    expect(form.getByLabelText(/Office-Lizenzen/)).toBeVisible();
    expect(form.queryByLabelText(/Firewall/)).toBeNull();
    // Gewählte bleiben, auch wenn die Suche etwas anderes zeigt
    fireEvent.click(form.getByLabelText(/Office-Lizenzen/));
    fireEvent.change(form.getByLabelText("Budgetposten suchen"), { target: { value: "firewall" } });
    expect(form.getByLabelText(/Firewall/)).toBeVisible();
    expect(form.getByLabelText(/Office-Lizenzen/)).toBeChecked();
  });

  it("teilt die Kosten nach den Beträgen oder nach eigenen Anteilen auf", async () => {
    const free = { ...office, contract_id: null, contract_title: null };
    const other = {
      ...server,
      id: 13,
      number: "BP-2026-002",
      name: "Firewall",
      active: true,
      amount_cents: 396_667,
      partner_id: 1,
      partner_name: "Beispiel Software GmbH",
    };
    const calls = stubFetch({
      ...routes,
      "GET /api/budget/items": [free, other],
      "POST /api/budget/contracts": contract({ id: 3 }),
    });
    render(<ContractsPage roles={["Budget.Manager"]} />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Vertrag anlegen" }));
    const form = within(screen.getByRole("dialog", { name: "Vertrag anlegen" }));
    await pick(form, /^Vertragspartner/, "Beispiel Software GmbH");
    // Erst ab zwei Posten gibt es eine Aufteilung
    fireEvent.click(form.getByLabelText(/Office-Lizenzen/));
    expect(form.queryByRole("group", { name: /^Aufteilung der Kosten/ })).toBeNull();
    fireEvent.click(form.getByLabelText(/Firewall/));
    const shares = within(form.getByRole("list", { name: "Anteile der Budgetposten" }));
    // Automatisch nach den Beträgen: 11.900 € zu 3.966,67 €
    expect(shares.getByText("75 %")).toBeVisible();
    expect(shares.getByText("25 %")).toBeVisible();
    fireEvent.click(form.getByRole("button", { name: "Eigene Anteile" }));
    fireEvent.change(form.getByLabelText(/^Anteil BP-2025-003/), { target: { value: "50" } });
    fireEvent.change(form.getByLabelText(/^Anteil BP-2026-002/), { target: { value: "40" } });
    expect(form.getByText(/Zusammen 90 %/)).toBeVisible();
    fireEvent.change(form.getByLabelText(/^Bezeichnung/), { target: { value: "Betreuung" } });
    fireEvent.click(form.getByRole("button", { name: "Brutto" }));
    fireEvent.change(form.getByLabelText(/^Betrag brutto/), { target: { value: "100" } });
    fireEvent.change(form.getByLabelText(/^Beginn/), { target: { value: "2026-01-01" } });
    fireEvent.click(form.getByRole("button", { name: "Vertrag anlegen" }));
    expect(form.getByRole("alert")).toHaveTextContent("ergeben zusammen 90 %");
    fireEvent.change(form.getByLabelText(/^Anteil BP-2026-002/), { target: { value: "50" } });
    fireEvent.click(form.getByRole("button", { name: "Vertrag anlegen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
        item_ids: [11, 13],
        shares: { "11": 5_000, "13": 5_000 },
      }),
    );
  });

  it("prüft die Eingaben und legt einen Vertrag in der Maske rechts an", async () => {
    const calls = stubFetch({ ...routes, "POST /api/budget/contracts": contract({ id: 3 }) });
    render(<ContractsPage roles={["Budget.Manager"]} />);
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Vertrag anlegen" }));
    const form = within(screen.getByRole("dialog", { name: "Vertrag anlegen" }));
    fireEvent.click(form.getByRole("button", { name: "Vertrag anlegen" }));
    const summary = () => form.getAllByRole("alert")[0] as HTMLElement;
    expect(summary()).toHaveTextContent("Bezeichnung: Trag eine Bezeichnung ein.");

    fireEvent.change(form.getByRole("textbox", { name: "Bezeichnung" }), {
      target: { value: "Neuer Vertrag" },
    });
    await pick(form, /^Vertragspartner/, "Beispiel Software GmbH");
    await pick(form, /^Rechnungssteller/, "Beispiel Distribution AG");
    // Turnus zuerst; das Betragsfeld heißt passend.
    expect(form.getByRole("button", { name: "Jährlich" })).toHaveAttribute("aria-pressed", "true");
    expect(form.getByRole("group", { name: /^Jahresbetrag/ })).toBeVisible();
    fireEvent.click(form.getByRole("button", { name: "Monatlich" }));
    expect(form.getByRole("group", { name: /^Monatsbetrag/ })).toBeVisible();
    fireEvent.click(form.getByRole("button", { name: "Jährlich" }));
    const yearly = within(form.getByRole("group", { name: /^Jahresbetrag/ }));
    fireEvent.change(yearly.getByLabelText(/^Betrag netto/), { target: { value: "abc" } });
    // Stillgelegte Posten stehen nicht zur Wahl; die Suche grenzt ein.
    expect(form.queryByLabelText(/Server/)).toBeNull();
    fireEvent.change(form.getByLabelText("Budgetposten suchen"), { target: { value: "xyz" } });
    expect(form.getByText("Kein Budgetposten passt zur Suche.")).toBeVisible();
    fireEvent.change(form.getByLabelText("Budgetposten suchen"), { target: { value: "office" } });
    // Ein Posten mit einem anderen Vertrag steht nicht zur Wahl; ein Hinweis sagt, wie viele.
    expect(form.queryByLabelText(/^BP-2025-003 · 6815 · Office-Lizenzen/)).toBeNull();
    expect(
      form.getByText("1 Budgetposten hat schon einen anderen Vertrag", { exact: false }),
    ).toBeVisible();
    expect(form.getByText("Budgetposten (0 zugeordnet)")).toBeVisible();
    fireEvent.click(form.getByRole("button", { name: "Vertrag anlegen" }));
    expect(summary()).toHaveTextContent("Betrag ist nicht lesbar");

    fireEvent.change(yearly.getByLabelText(/^Betrag netto/), { target: { value: "500,00" } });
    expect(yearly.getByText(/^Brutto: 595,00 €/)).toBeVisible();
    expect(plain(form.getByText(/^Brutto 595,00 € im Jahr/).textContent)).toContain(
      "Soll je Geschäftsjahr",
    );
    fireEvent.change(yearly.getByLabelText("Steuersatz (%)"), { target: { value: "x" } });
    fireEvent.click(form.getByRole("button", { name: "Vertrag anlegen" }));
    expect(summary()).toHaveTextContent("Steuersatz ist nicht lesbar");
    fireEvent.change(yearly.getByLabelText("Steuersatz (%)"), { target: { value: "7" } });
    fireEvent.change(form.getByLabelText(/^Beginn/), { target: { value: "2026-01-01" } });
    // Verlängerung und Kündigungsfrist erst mit einem Laufzeitende
    expect(form.queryByLabelText(/^Verlängert sich um/)).toBeNull();
    expect(form.queryByLabelText(/^Kündigungsfrist/)).toBeNull();
    const end = form.getByLabelText(/^Ende der Laufzeit/);
    fireEvent.change(end, { target: { value: "2026-12-31" } });
    fireEvent.change(form.getByLabelText(/^Verlängert sich um/), { target: { value: "12" } });
    // Fällt das Ende wieder weg, bleibt die Eingabe sichtbar und die Prüfung meldet sie
    fireEvent.change(end, { target: { value: "" } });
    fireEvent.click(form.getByRole("button", { name: "Vertrag anlegen" }));
    expect(summary()).toHaveTextContent("nur bei einem Ende der Laufzeit");

    fireEvent.change(form.getByLabelText(/^Ende der Laufzeit/), {
      target: { value: "2026-12-31" },
    });
    // Die Kündigungsfrist steht als Auswahl bis 12 Monate bereit.
    expect(within(form.getByLabelText(/^Kündigungsfrist/)).getAllByRole("option")).toHaveLength(14);
    fireEvent.change(form.getByLabelText(/^Kündigungsfrist/), { target: { value: "3" } });
    fireEvent.click(form.getByRole("button", { name: "fehlt" }));
    fireEvent.click(form.getByRole("button", { name: "Vertrag anlegen" }));
    expect(await screen.findByText("Wartung Zeiterfassung ist gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      shares: null,
      title: "Neuer Vertrag",
      partner_id: 1,
      item_ids: [],
      invoicer_id: 2,
      dpa_status: "fehlt",
      number: "",
      starts_on: "2026-01-01",
      ends_on: "2026-12-31",
      renewal_months: 12,
      notice_months: 3,
      cancelled_to: null,
      net_cents: 50_000,
      gross_cents: null,
      tax_rate_bp: 700,
      interval: "jaehrlich",
      note: "",
    });
    window.history.replaceState(null, "", "/");
  });
});

function invoiceLine(overrides: Partial<InvoiceLine> = {}): InvoiceLine {
  return {
    id: 1,
    item_id: 11,
    item_number: "BP-2025-003",
    item_name: "Office-Lizenzen",
    account_number: "6815",
    account_name: "Softwarewartung",
    contract_id: 1,
    contract_title: "Wartung Zeiterfassung",
    net_cents: 100_000,
    tax_rate_bp: 1900,
    gross_cents: 119_000,
    description: "Wartung Oktober",
    is_project: false,
    is_yearly: true,
    closes_item: false,
    ...overrides,
  };
}

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 1,
    invoicer_id: 1,
    invoicer_name: "Beispiel Software GmbH",
    number: "EXT-1",
    internal_number: "RE-1",
    invoice_date: "2026-10-12",
    net_cents: 100_000,
    gross_cents: 119_000,
    lines: [invoiceLine()],
    status: "zu_pruefen",
    created_by_name: "Ida IT",
    created_at: "2026-10-13T08:15:00Z",
    booked_by_name: null,
    booked_at: null,
    doc_name: null,
    doc_size: null,
    ...overrides,
  };
}

/** Das Erfassen selbst, nicht die Prüfung der Nummern beim Tippen */
const isCreate = (call: { method: string; url: string }) =>
  call.method === "POST" && call.url === "/api/budget/invoices";

describe("Rechnungen", () => {
  const list = {
    year: 2026,
    year_name: "2026/27",
    years: [{ year: 2026, name: "2026/27" }],
    entries: [
      invoice(),
      invoice({
        id: 2,
        internal_number: "RE-2",
        net_cents: 120_000,
        gross_cents: 140_400,
        lines: [
          invoiceLine({ id: 2, contract_id: null, contract_title: null }),
          invoiceLine({
            id: 3,
            item_id: 12,
            item_name: "Server",
            account_number: "0420",
            account_name: "Hardware",
            contract_id: null,
            contract_title: null,
            net_cents: 20_000,
            tax_rate_bp: 700,
            gross_cents: 21_400,
            description: "Schulung",
            is_yearly: false,
            closes_item: true,
          }),
        ],
        status: "gebucht",
        booked_by_name: "Bodo Budget",
      }),
    ],
    items: [
      { item_id: 11, expected_cents: 1_190_000, actual_cents: 119_000, pending_cents: 119_000 },
      { item_id: 12, expected_cents: null, actual_cents: 21_400, pending_cents: 0 },
    ],
  };
  const routes = {
    "GET /api/budget/invoices": list,
    "GET /api/budget/settings": settings,
    "GET /api/budget/partners": [partner, distributor],
    "GET /api/budget/items": [office, server],
    "GET /api/budget/contracts": {
      year: 2026,
      years: [{ year: 2026, name: "2026/27" }],
      current_year_name: "2026/27",
      notice_warn_days: 60,
      entries: [contract()],
    },
  };

  it("sortiert nach Eingetragen und gruppiert nach Status, gemerkt in der Adresse", async () => {
    stubFetch({
      ...routes,
      "GET /api/budget/invoices": {
        ...list,
        entries: [
          { ...list.entries[0], created_at: "2026-11-02T08:00:00Z" },
          { ...list.entries[1], created_at: "2026-11-20T08:00:00Z" },
        ],
      },
    });
    render(<InvoicesPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    const numbers = () =>
      table.getAllByRole("button", { name: /^RE-\d$/ }).map((button) => button.textContent);
    fireEvent.change(screen.getByLabelText("Sortieren"), { target: { value: "eingetragen-ab" } });
    expect(numbers()).toEqual(["RE-2", "RE-1"]);
    expect(table.getByRole("columnheader", { name: /^Eingetragen/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    expect(window.location.search).toContain("sortierung=eingetragen-ab");
    // Spaltenkopf: gleiche Spalte dreht die Richtung
    fireEvent.click(table.getByRole("button", { name: /^Eingetragen/ }));
    expect(numbers()).toEqual(["RE-1", "RE-2"]);

    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "status" } });
    const open = table.getByRole("button", { name: /^Zu prüfen/ });
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(open).toHaveTextContent("1 Rechnung");
    expect(table.getByRole("button", { name: /^Gebucht/ })).toBeVisible();
    fireEvent.click(open);
    expect(numbers()).toEqual(["RE-2"]);
    expect(window.location.search).toContain("gruppe=status");
    expect(window.localStorage.getItem("werkbank-rechnungen-ansicht")).toContain("status");
  });

  it("zeigt Lesenden Liste und Ansicht ohne Aktionen", async () => {
    stubFetch(routes);
    render(<InvoicesPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    const row = table.getByRole("row", { name: /RE-1/ });
    expect(row).toHaveTextContent("zu prüfen");
    expect(plain(row.textContent)).toContain("1.190,00 €");
    expect(table.getByRole("row", { name: /RE-2/ })).toHaveTextContent("2 Posten");
    expect(screen.getByText(/2 Rechnungen · 1 zu prüfen/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Rechnung erfassen" })).toBeNull();

    // Ansicht rechts: Positionen mit Posten, Steuersatz und Vertrag
    fireEvent.click(table.getByRole("button", { name: "RE-1" }));
    const one = within(screen.getByRole("dialog", { name: "Rechnung RE-1" }));
    expect(one.getByText("Ida IT")).toBeVisible();
    expect(one.getByRole("link", { name: "Wartung Zeiterfassung" })).toBeVisible();
    expect(one.getByText(/jährlich/)).toBeVisible();
    // Eigener Link der Rechnung und Sprünge zu Posten und Vertrag
    expect(window.location.pathname).toBe("/budget/rechnungen/1");
    expect(one.getByRole("link", { name: "Office-Lizenzen" })).toHaveAttribute(
      "href",
      "/budget/posten/11?jahr=2026",
    );
    expect(one.getByRole("link", { name: "Wartung Zeiterfassung" })).toHaveAttribute(
      "href",
      "/budget/vertraege/1",
    );
    // Wirkung auf den Posten: Plan minus gebuchte und zu prüfende Rechnungen
    expect(plain(one.getByText(/noch frei:/).textContent)).toContain("9.520,00 € von 11.900,00 €");
    expect(one.getByText("kein Beleg")).toBeVisible();
    // Blättern mit Knopf und Pfeiltaste
    expect(one.getByText("2 von 2")).toBeVisible();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Rechnung RE-1" }), { key: "ArrowUp" });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Rechnung RE-2" })).getByRole("button", {
        name: "Nächste",
      }),
    );
    expect(screen.getByRole("dialog", { name: "Rechnung RE-1" })).toBeVisible();
    expect(one.queryByRole("button", { name: /^Buchen/ })).toBeNull();
    expect(one.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    fireEvent.click(table.getByRole("button", { name: "RE-2" }));
    const split = within(screen.getByRole("dialog", { name: "Rechnung RE-2" }));
    expect(split.getAllByText(/€$/, { selector: ".betrag" })).toHaveLength(2);
    expect(plain(split.getByText(/7 % Steuer/).textContent)).toContain("Schulung");
    expect(split.getByText("Bodo Budget")).toBeVisible();
  });

  it("bucht mehrere Rechnungen mit Vorschau und exportiert", async () => {
    const calls = stubFetch({
      ...routes,
      "POST /api/budget/invoices/bulk/preview": {
        total: 2,
        affected: 1,
        groups: [
          { kind: "aendern", count: 1, reason: "" },
          { kind: "gleich", count: 1, reason: "" },
        ],
        samples: [{ id: 1, title: "RE-1", before: "zu prüfen", after: "gebucht" }],
      },
      "POST /api/budget/invoices/bulk/apply": { affected: 1, unchanged: 1, skipped: 0 },
    });
    render(<InvoicesPage roles={["Budget.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(bar).toHaveTextContent("2 Rechnungen ausgewählt");
    fireEvent.click(within(bar).getByRole("button", { name: "Buchen" }));
    const dialog = await screen.findByRole("alertdialog", { name: "2 Rechnungen buchen?" });
    expect(dialog).toHaveTextContent("1 werden geändert");
    fireEvent.click(within(dialog).getByRole("button", { name: "1 Rechnung buchen" }));
    expect(await screen.findByText("1 Rechnung gebucht.")).toBeVisible();
    expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toEqual({
      ids: [2, 1],
      action: "buchen",
    });
  });

  it("bucht und springt zur nächsten zu prüfenden Rechnung", async () => {
    const calls = stubFetch({
      ...routes,
      "GET /api/budget/invoices": {
        ...list,
        entries: [
          invoice({ id: 3, internal_number: "RE-3", invoice_date: "2026-10-14" }),
          invoice({
            id: 2,
            internal_number: "RE-2",
            invoice_date: "2026-10-13",
            status: "gebucht",
          }),
          invoice(),
        ],
        items: [
          { item_id: 11, expected_cents: 300_000, actual_cents: 119_000, pending_cents: 238_000 },
        ],
      },
      "POST /api/budget/invoices/3/book": invoice({
        id: 3,
        internal_number: "RE-3",
        status: "gebucht",
      }),
    });
    render(<InvoicesPage roles={["Budget.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "RE-3" }));
    const sheet = within(screen.getByRole("dialog", { name: "Rechnung RE-3" }));
    expect(plain(sheet.getByText(/über dem Plan/).textContent)).toBe(
      "Posten liegt damit 570,00 € über dem Plan",
    );
    fireEvent.click(sheet.getByRole("button", { name: "Buchen und weiter" }));
    const question = await screen.findByRole("alertdialog", { name: "Rechnung buchen?" });
    expect(plain(question.textContent)).toContain(
      "Office-Lizenzen liegt damit 570,00 € über dem Plan.",
    );
    await confirmDialog("Buchen");
    // RE-2 ist schon gebucht und wird übersprungen
    expect(await screen.findByRole("dialog", { name: "Rechnung RE-1" })).toBeVisible();
    expect(screen.getByText(/RE-3 ist geprüft und gebucht.*Weiter mit RE-1/)).toBeVisible();
    expect(calls.some((call) => call.url === "/api/budget/invoices/3/book")).toBe(true);
  });

  it("zeigt der IT kein Buchen in der Auswahl und Lesenden keine Auswahl", async () => {
    stubFetch(routes);
    const { unmount } = render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Rechnung RE-1 auswählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(within(bar).queryByRole("button", { name: "Buchen" })).toBeNull();
    expect(within(bar).getByRole("button", { name: "Löschen" })).toBeVisible();
    unmount();
    render(<InvoicesPage roles={["Budget.Reader"]} />);
    await screen.findByRole("table");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Excel-Export" })).toBeVisible();
  });

  it("lässt die IT nur Offenes ändern und den Budgetverwalter buchen und löschen", async () => {
    const calls = stubFetch({
      ...routes,
      "POST /api/budget/invoices/1/book": invoice({ status: "gebucht" }),
      "DELETE /api/budget/invoices/2": { deleted: true },
    });
    const { unmount } = render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "RE-1" }));
    expect(screen.getByText("Buchen darf nur der Budgetverwalter.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Bearbeiten" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "RE-2" }));
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(screen.getByText("Gebuchte Rechnungen ändert nur der Budgetverwalter.")).toBeVisible();
    unmount();

    render(<InvoicesPage roles={["Budget.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "RE-1" }));
    // Keine weitere „zu prüfen“: nur „Buchen“, nicht „Buchen und weiter“
    fireEvent.click(screen.getByRole("button", { name: "Buchen" }));
    expect(calls.some((call) => call.url === "/api/budget/invoices/1/book")).toBe(false);
    const question = await screen.findByRole("alertdialog", { name: "Rechnung buchen?" });
    expect(question).toHaveTextContent("Es fehlt noch ein Beleg.");
    expect(question).toHaveTextContent("Danach ändern und löschen sie nur noch Budgetverwalter.");
    await confirmDialog("Buchen");
    expect(await screen.findByText(/RE-1 ist geprüft und gebucht/)).toBeVisible();
    expect(calls.some((call) => call.url === "/api/budget/invoices/1/book")).toBe(true);

    fireEvent.click(await screen.findByRole("button", { name: "RE-2" }));
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await confirmDialog("Löschen");
    expect(await screen.findByText("Rechnung RE-2 ist gelöscht.")).toBeVisible();
  });

  it("legt einen fehlenden Rechnungssteller an, ohne die Rechnung zu verlassen", async () => {
    const calls = stubFetch({
      ...routes,
      "POST /api/budget/partners": { ...partner, id: 77, name: "Neue Firma GmbH" },
    });
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Rechnung erfassen" }));
    const form = within(screen.getByRole("dialog", { name: "Rechnung erfassen" }));
    fireEvent.change(form.getByLabelText(/^Interne Rechnungsnummer/), {
      target: { value: "RE-3" },
    });
    // Wer genau so heißt, wird nicht ein zweites Mal angeboten
    const box = form.getByRole("combobox", { name: /^Rechnungssteller/ });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "beispiel software gmbh" } });
    expect(await form.findByRole("option", { name: "Beispiel Software GmbH" })).toBeVisible();
    expect(form.queryByRole("option", { name: /anlegen/ })).toBeNull();

    fireEvent.change(box, { target: { value: "Neue Firma GmbH" } });
    await form.findByRole("option", { name: "„Neue Firma GmbH“ als Rechnungssteller anlegen" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    const name = await form.findByLabelText(/^Name der Firma/);
    expect(name).toHaveValue("Neue Firma GmbH");
    // Enter legt die Firma an und schickt nicht die Rechnung ab
    fireEvent.keyDown(name, { key: "Enter" });
    expect(
      await form.findByText("„Neue Firma GmbH“ ist als Rechnungssteller angelegt."),
    ).toBeVisible();
    expect(
      calls.find((call) => call.method === "POST" && call.url.endsWith("/partners"))?.body,
    ).toMatchObject({ name: "Neue Firma GmbH", is_invoicer: true, is_contract_partner: false });
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/invoices"))).toBe(
      false,
    );
    expect(form.getByRole("button", { name: /^Rechnungssteller ändern/ })).toBeVisible();
    expect(form.getByLabelText(/^Interne Rechnungsnummer/)).toHaveValue("RE-3");
  });

  it("macht einen vorhandenen Vertragspartner zum Rechnungssteller", async () => {
    const known = { ...partner, id: 78, name: "Nur Vertrag GmbH", is_invoicer: false };
    const calls = stubFetch({
      ...routes,
      "GET /api/budget/partners": [partner, known],
      "PUT /api/budget/partners/78": { ...known, is_invoicer: true },
    });
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Rechnung erfassen" }));
    const form = within(screen.getByRole("dialog", { name: "Rechnung erfassen" }));
    await pick(form, /^Rechnungssteller/, "Nur Vertrag GmbH");
    expect(await form.findByText(/gibt es schon als Vertragspartner/)).toBeVisible();
    fireEvent.click(form.getByRole("button", { name: "Diese Firma wählen" }));
    expect(
      await form.findByText("„Nur Vertrag GmbH“ ist jetzt auch Rechnungssteller."),
    ).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
      is_contract_partner: true,
      is_invoicer: true,
    });
  });

  it("prüft die Eingaben und erfasst eine Rechnung", async () => {
    const calls = stubFetch({
      ...routes,
      "POST /api/budget/invoices": invoice({ id: 3, internal_number: "RE-3" }),
    });
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Rechnung erfassen" }));
    const form = within(screen.getByRole("dialog", { name: "Rechnung erfassen" }));
    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    const summary = () => form.getAllByRole("alert")[0] as HTMLElement;
    expect(summary()).toHaveTextContent("Rechnungssteller: Wähle den Rechnungssteller.");

    // Erst der Rechnungssteller: seine Posten stehen oben in der Auswahl.
    await pick(form, /^Rechnungssteller/, "Beispiel Software GmbH");
    fireEvent.focus(form.getByRole("combobox", { name: "Budgetposten" }));
    const firstItems = await form.findByRole("listbox", { name: "Budgetposten" });
    expect(within(firstItems).getAllByRole("option")[0]).toHaveTextContent(
      "Posten von Beispiel Software GmbH",
    );
    fireEvent.blur(form.getByRole("combobox", { name: "Budgetposten" }));
    fireEvent.click(form.getByRole("button", { name: /^Rechnungssteller ändern/ }));
    await pick(form, /^Rechnungssteller/, "Beispiel Distribution AG");
    // Rechnungen hängen nur am Posten; dessen Vertrag wird angezeigt und lässt den Posten offen.
    expect(form.queryByLabelText(/^Vertrag/)).toBeNull();
    await pick(form, /^Budgetposten/, "Office-Lizenzen");
    expect(form.getByText("Vertrag des Postens: Wartung Zeiterfassung")).toBeVisible();
    expect(form.getByLabelText(/Schließt den Budgetposten/)).not.toBeChecked();
    fireEvent.change(form.getByLabelText(/^Interne Rechnungsnummer/), {
      target: { value: " RE-3 " },
    });
    fireEvent.change(form.getByLabelText(/^Rechnungsdatum/), { target: { value: "2026-11-02" } });
    expect(form.getByText("Zählt für Wirtschaftsjahr 2026/27.")).toBeVisible();
    fireEvent.change(form.getByLabelText(/^Betrag netto/), { target: { value: "1.000,00" } });
    expect(plain(form.getByText(/^Brutto der Position/).textContent)).toContain("1.190,00 €");
    // Selteneres ist eingeklappt und zählt mit, was eingetragen ist.
    const more = form.getByRole("button", { name: "Weitere Angaben" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(form.getByLabelText(/^Brutto laut Rechnung/)).not.toBeVisible();
    fireEvent.change(form.getByLabelText(/^Brutto laut Rechnung/), { target: { value: "x" } });
    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    expect(summary()).toHaveTextContent("Brutto laut Rechnung: Nicht lesbar.");
    // Ein Fehler darin klappt sie auf.
    expect(form.getByLabelText(/^Brutto laut Rechnung/)).toBeVisible();

    fireEvent.change(form.getByLabelText(/^Brutto laut Rechnung/), {
      target: { value: "1190,02" },
    });
    fireEvent.click(form.getByLabelText("Gehört zu einem Projekt"));
    expect(form.getByRole("button", { name: "Weitere Angaben (2)" })).toBeVisible();

    // Zweite Position für einen anderen Budgetposten, mit anderem Steuersatz
    fireEvent.click(form.getByRole("button", { name: "Position hinzufügen" }));
    const second = within(form.getByRole("group", { name: "Position 2" }));
    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    expect(summary()).toHaveTextContent("Position 2, Budgetposten: Wähle den Budgetposten.");
    // Stillgelegte Posten stehen nicht zur Wahl; zwei Positionen dürfen denselben Posten haben.
    fireEvent.focus(second.getByRole("combobox", { name: "Budgetposten" }));
    const secondItems = await second.findByRole("listbox", { name: "Budgetposten" });
    expect(within(secondItems).queryByRole("option", { name: /Server/ })).toBeNull();
    await pick(second, /^Budgetposten/, "Office-Lizenzen");
    // Die zweite Position wird brutto eingetragen; das Netto rechnet die Werkbank.
    fireEvent.change(second.getByLabelText("Steuersatz (%)"), { target: { value: "7" } });
    fireEvent.click(second.getByRole("button", { name: "Brutto" }));
    expect(second.queryByLabelText(/^Brutto laut Rechnung/)).toBeNull();
    fireEvent.change(second.getByLabelText(/^Betrag brutto/), { target: { value: "214,00" } });
    expect(plain(second.getByText(/^Brutto der Position/).textContent)).toContain("netto 200,00 €");
    expect(plain(form.getByText(/^Summe der Positionen/).textContent)).toContain(
      "brutto 1.404,02 €",
    );
    // Der Rechnungsbetrag laut Beleg muss ganz verteilt sein.
    fireEvent.change(form.getByLabelText(/^Rechnungsbetrag laut Beleg/), {
      target: { value: "1.500,00" },
    });
    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    expect(plain(summary().textContent)).toContain("noch 95,98 € nicht auf Positionen verteilt");
    fireEvent.change(form.getByLabelText(/^Rechnungsbetrag laut Beleg/), {
      target: { value: "1.404,02" },
    });
    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    expect(
      await screen.findByText(/RE-3 ist gespeichert und wartet auf die Prüfung/),
    ).toBeVisible();
    expect(calls.find(isCreate)?.body).toEqual({
      invoicer_id: 2,
      number: "",
      internal_number: "RE-3",
      invoice_date: "2026-11-02",
      lines: [
        {
          item_id: 11,
          net_cents: 100_000,
          tax_rate_bp: 1900,
          gross_cents: 119_002,
          description: "",
          is_project: true,
          is_yearly: false,
          closes_item: false,
        },
        {
          item_id: 11,
          net_cents: 20_000,
          tax_rate_bp: 700,
          gross_cents: 21_400,
          description: "",
          is_project: false,
          is_yearly: false,
          closes_item: false,
        },
      ],
      total_gross_cents: 140_402,
    });
  });

  it("lädt den Beleg nach dem Speichern hoch und legt bei einem Fehler nichts doppelt an", async () => {
    const calls = stubFetch({
      "GET /api/budget/invoices/suggestion": suggestion,
      ...routes,
      "POST /api/budget/invoices": invoice({ id: 3, internal_number: "RE-3" }),
    });
    const saving = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      input === "/api/budget/invoices/3/document"
        ? (calls.push({ url: input, method: init?.method ?? "GET", body: null }),
          Promise.resolve(
            new Response(JSON.stringify({ detail: "Die Datei ist keine PDF." }), {
              status: 422,
              headers: { "Content-Type": "application/json" },
            }),
          ))
        : saving(input, init),
    );
    window.history.replaceState(null, "", "/budget/rechnungen?neu=1&posten=11&jahr=2026");
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    const form = within(await screen.findByRole("dialog", { name: "Rechnung erfassen" }));
    const choose = (file: File) =>
      fireEvent.change(form.getByLabelText(/^Beleg/), { target: { files: [file] } });
    choose(new File(["x"], "beleg.txt", { type: "text/plain" }));
    expect(form.getByText("Der Beleg muss eine PDF-Datei sein.")).toBeVisible();
    choose(new File(["%PDF-1.4"], "beleg.pdf", { type: "application/pdf" }));
    expect(form.queryByText("Der Beleg muss eine PDF-Datei sein.")).toBeNull();
    expect(form.getByText("beleg.pdf")).toBeVisible();
    fireEvent.change(form.getByLabelText(/^Interne Rechnungsnummer/), {
      target: { value: "RE-3" },
    });
    fireEvent.change(form.getByLabelText(/^Rechnungsdatum/), { target: { value: "2026-11-02" } });
    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    // Die Rechnung ist gespeichert: Der Dialog schließt, die Seite nennt den Fehler am Beleg.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Rechnung RE-3 ist gespeichert, der Beleg aber nicht: Die Datei ist keine PDF\./,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      calls.filter((call) => call.method === "POST" && call.url === "/api/budget/invoices"),
    ).toHaveLength(1);
    expect(calls.some((call) => call.url === "/api/budget/invoices/3/document")).toBe(true);
  });

  it("legt eine Rechnung aus einem Posten an, vorbelegt mit dem offenen Rest", async () => {
    // Der Vorschlag steht vor der Liste, weil die Routen nach dem Anfang verglichen werden.
    const calls = stubFetch({
      "GET /api/budget/invoices/suggestion": suggestion,
      ...routes,
      "POST /api/budget/invoices": invoice({ id: 3, internal_number: "RE-3" }),
    });
    window.history.replaceState(null, "", "/budget/rechnungen?neu=1&posten=11&jahr=2026");
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    const form = within(await screen.findByRole("dialog", { name: "Rechnung erfassen" }));
    expect(
      calls.some((call) => call.url === "/api/budget/invoices/suggestion?items=11&year=2026"),
    ).toBe(true);
    expect(await form.findByText("Aus dem Posten BP-2025-003 übernommen")).toBeVisible();
    expect(form.getByRole("button", { name: /^Rechnungssteller ändern/ })).toBeVisible();
    expect(form.getByLabelText(/^Betrag netto/)).toHaveValue("2000,00");
    expect(form.getByLabelText(/Schließt den Budgetposten/)).toBeChecked();
    // Ein Datum in einem anderen Geschäftsjahr: Hinweis, der Rest gilt für das Jahr des Postens.
    fireEvent.change(form.getByLabelText(/^Rechnungsdatum/), { target: { value: "2027-09-01" } });
    expect(form.getByText(/Der vorgeschlagene Betrag ist der Rest für 2026\/27/)).toBeVisible();
    fireEvent.change(form.getByLabelText(/^Rechnungsdatum/), { target: { value: "2026-11-02" } });
    expect(form.queryByText(/Der vorgeschlagene Betrag ist der Rest/)).toBeNull();
    fireEvent.change(form.getByLabelText(/^Interne Rechnungsnummer/), {
      target: { value: "RE-3" },
    });
    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    expect(
      await screen.findByText(/RE-3 ist gespeichert und wartet auf die Prüfung/),
    ).toBeVisible();
    expect(calls.find(isCreate)?.body).toMatchObject({
      invoicer_id: 1,
      internal_number: "RE-3",
      invoice_date: "2026-11-02",
      lines: [
        {
          item_id: 11,
          net_cents: 200_000,
          tax_rate_bp: 1900,
          description: "Office-Lizenzen",
          closes_item: true,
        },
      ],
    });
  });

  it("nennt Hinweise aus dem Vorschlag und lässt den Rechnungssteller offen", async () => {
    stubFetch({
      "GET /api/budget/invoices/suggestion": {
        ...suggestion,
        invoicer_id: null,
        invoicer_name: null,
        lines: [
          suggestion.lines[0],
          { ...suggestion.lines[0], item_id: 12, item_number: "BP-2026-001", net_cents: 0 },
        ],
        notes: ["Die Posten haben verschiedene Partner. Wähl den Rechnungssteller selbst."],
      },
      ...routes,
    });
    window.history.replaceState(null, "", "/budget/rechnungen?neu=1&posten=11,12");
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    const form = within(await screen.findByRole("dialog", { name: "Rechnung erfassen" }));
    expect(await form.findByText("Aus 2 Posten übernommen")).toBeVisible();
    expect(form.getByText(/verschiedene Partner/)).toBeVisible();
    expect(form.queryByRole("button", { name: /^Rechnungssteller ändern/ })).toBeNull();
    expect(form.getByRole("group", { name: "Position 2" })).toBeVisible();
    // Ohne offenen Rest bleibt der Betrag leer.
    expect(
      within(form.getByRole("group", { name: "Position 2" })).getByLabelText(/^Betrag netto/),
    ).toHaveValue("");
  });

  it("öffnet für Lesende keine vorbelegte Maske", async () => {
    const calls = stubFetch({ "GET /api/budget/invoices/suggestion": suggestion, ...routes });
    window.history.replaceState(null, "", "/budget/rechnungen?neu=1&posten=11");
    render(<InvoicesPage roles={["Budget.Reader"]} />);
    expect(await screen.findByRole("button", { name: "RE-1" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Rechnung erfassen" })).toBeNull();
    expect(calls.some((call) => call.url.includes("suggestion"))).toBe(false);
  });

  it("öffnet eine Rechnung mit ihren Positionen und entfernt eine", async () => {
    const calls = stubFetch({
      ...routes,
      "PUT /api/budget/invoices/2": invoice({ id: 2, internal_number: "RE-2", status: "gebucht" }),
    });
    render(<InvoicesPage roles={["Budget.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "RE-2" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    expect(
      within(screen.getByRole("group", { name: "Position 2" })).getByRole("button", {
        name: /^Budgetposten ändern: .* · Server/,
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Position 2 entfernen" }));
    expect(screen.queryByRole("group", { name: "Position 2" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
        internal_number: "RE-2",
        lines: [{ item_id: 11, net_cents: 100_000, tax_rate_bp: 1900, gross_cents: null }],
        total_gross_cents: null,
      }),
    );
  });
});

describe("Partner im Detail", () => {
  const detail = {
    partner: distributor,
    contracts: [contract({ invoicer_id: 2, invoicer_name: "Beispiel Distribution AG" })],
    invoices: [invoice({ invoicer_id: 2, status: "gebucht" })],
    invoice_total: 1,
  };

  it("zeigt Verträge, Budgetposten und Rechnungen der Firma", async () => {
    stubFetch({
      "GET /api/budget/partners/2": detail,
      "GET /api/budget/partners": [partner, distributor],
    });
    render(<PartnerDetailPage roles={["Budget.Reader"]} partnerId={2} />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Beispiel Distribution AG" }),
    ).toBeVisible();
    const contracts = within(screen.getByRole("region", { name: "Verträge (1)" }));
    expect(contracts.getByRole("link", { name: "Wartung Zeiterfassung" })).toHaveAttribute(
      "href",
      "/budget/vertraege/1",
    );
    expect(contracts.getByText(/^Rechnungssteller · 6815/)).toBeVisible();
    const items = within(screen.getByRole("region", { name: "Budgetposten (1)" }));
    expect(items.getByText("1 Vertrag, 1 Rechnung")).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Rechnungen (1)" })).getByText(
        /12\.10\.2026 · RE-1/,
      ),
    ).toBeVisible();
    // Zusammenlegen darf nur der Budgetverwalter.
    expect(screen.queryByRole("heading", { name: /zusammenlegen/ })).toBeNull();
  });

  it("legt erst nach Bestätigung zusammen", async () => {
    const calls = stubFetch({
      "GET /api/budget/partners/2/contacts": [],
      "GET /api/budget/partners/2": detail,
      "GET /api/budget/partners": [partner, distributor],
      "POST /api/budget/partners/2/merge": {
        partner,
        moved_contracts: 1,
        moved_invoices: 1,
      },
    });
    render(<PartnerDetailPage roles={["Budget.Manager"]} partnerId={2} />);
    const start = await screen.findByRole("button", { name: "Zusammenlegen" });
    expect(start).toBeDisabled();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Zusammenlegen mit" })).getByRole("radio", {
        name: "Beispiel Software GmbH",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Zusammenlegen" }));
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "wandern zu „Beispiel Software GmbH“",
    );
    await confirmDialog("Zusammenlegen");
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({ into_id: 1 }),
    );
    await vi.waitFor(() => expect(window.location.pathname).toBe("/budget/partner/1"));
  });
});

describe("Ansprechpartner", () => {
  const detail = {
    partner: distributor,
    contracts: [contract({ invoicer_id: 2, invoicer_name: "Beispiel Distribution AG" })],
    invoices: [],
    invoice_total: 0,
  };
  const ina = {
    id: 7,
    partner_id: 2,
    name: "Ina Beispiel",
    function: "Account Managerin",
    topics: ["vertrieb"],
    email: "ina.beispiel@example.com",
    phone: "+49 123 456 780",
    mobile: "",
    url: "",
    note: "",
    is_primary: true,
    active: true,
    contract_ids: [1],
  };
  const old = {
    ...ina,
    id: 8,
    name: "Max Muster",
    is_primary: false,
    active: false,
    contract_ids: [],
  };

  it("nennt beim Vertrag den eigenen Kontakt, sonst den Hauptkontakt, mit Hinweis zur Frist", async () => {
    stubFetch({ "GET /api/budget/partners/2/contacts": [ina, { ...old, id: 9, active: true }] });
    const { unmount } = render(
      <ContractContact
        partnerId={2}
        partnerName="Beispiel Distribution AG"
        contactId={9}
        deadlineSoon
      />,
    );
    expect(await screen.findByText("Für diesen Vertrag eingetragen.")).toBeVisible();
    expect(screen.getByText(/wendest du dich an Max Muster/)).toBeVisible();
    unmount();
    render(
      <ContractContact partnerId={2} partnerName="Beispiel Distribution AG" contactId={null} />,
    );
    expect(await screen.findByText("Hauptkontakt des Partners.")).toBeVisible();
    expect(screen.getByText(/Ina Beispiel/)).toBeVisible();
    expect(screen.queryByText(/Kündigungstermin steht an/)).toBeNull();
  });

  it("zeigt Leser keine Ansprechpartner", async () => {
    const calls = stubFetch({
      "GET /api/budget/partners/2": detail,
      "GET /api/budget/partners": [partner, distributor],
    });
    render(<PartnerDetailPage roles={["Budget.Reader"]} partnerId={2} />);
    await screen.findByRole("region", { name: "Verträge (1)" });
    expect(screen.queryByRole("region", { name: /Ansprechpartner/ })).toBeNull();
    expect(calls.some((call) => call.url.includes("/contacts"))).toBe(false);
  });

  it("zeigt, in welchen Projekten der Partner steht, und sperrt dort das Löschen", async () => {
    stubFetch({
      "GET /api/budget/partners/2/contacts": [ina],
      "GET /api/budget/partners/2/projects": {
        projects: [{ id: 3, name: "WLAN-Erneuerung" }],
        hidden: 1,
        contacts: { [String(ina.id)]: 2 },
      },
      "GET /api/budget/partners/2": detail,
      "GET /api/budget/partners": [partner, distributor],
    });
    render(<PartnerDetailPage roles={["Budget.Editor"]} partnerId={2} />);
    const used = within(
      await screen.findByRole("region", { name: /In Projekten verwendet \(2\)/ }),
    );
    expect(used.getByRole("link", { name: "WLAN-Erneuerung" })).toHaveAttribute(
      "href",
      "/projekte/3",
    );
    expect(used.getByText(/1 Projekt, die du nicht/)).toBeVisible();
    const card = within(await screen.findByRole("article", { name: "Ina Beispiel" }));
    expect(card.getByText("In 2 IT-Projekten eingetragen")).toBeVisible();
    expect(card.queryByRole("button", { name: "Löschen" })).toBeNull();
  });

  it("zeigt Karten, legt an mit Prüfung und löscht erst nach Rückfrage", async () => {
    const calls = stubFetch({
      "GET /api/budget/partners/2/contacts": [ina, old],
      "POST /api/budget/partners/2/contacts": { ...ina, id: 9, name: "Support-Team" },
      "DELETE /api/budget/contacts/7": { deleted: true },
      "GET /api/budget/partners/2": detail,
      "GET /api/budget/partners": [partner, distributor],
    });
    render(<PartnerDetailPage roles={["Budget.Editor"]} partnerId={2} />);
    const section = within(await screen.findByRole("region", { name: /^Ansprechpartner \(1\)/ }));
    const card = within(await section.findByRole("article", { name: "Ina Beispiel" }));
    expect(card.getByText("Hauptkontakt")).toBeVisible();
    expect(card.getByRole("link", { name: "ina.beispiel@example.com" })).toHaveAttribute(
      "href",
      "mailto:ina.beispiel@example.com",
    );
    expect(card.getByRole("link", { name: "+49 123 456 780" })).toHaveAttribute(
      "href",
      "tel:+49123456780",
    );
    expect(card.getByText(/Zuständig für: Wartung Zeiterfassung/)).toBeVisible();
    // Frühere eingeklappt
    expect(section.queryByRole("article", { name: "Max Muster" })).toBeNull();
    fireEvent.click(section.getByRole("button", { name: "1 früheren Ansprechpartner anzeigen" }));
    expect(section.getByRole("article", { name: "Max Muster" })).toBeVisible();

    fireEvent.click(section.getByRole("button", { name: "Ansprechpartner hinzufügen" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "Ansprechpartner hinzufügen" }),
    );
    fireEvent.change(dialog.getByLabelText(/E-Mail/), { target: { value: "kein-mail" } });
    fireEvent.click(dialog.getByRole("button", { name: "Ansprechpartner anlegen" }));
    expect(dialog.getByText("2 Angaben fehlen noch", { exact: false })).toBeVisible();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.change(dialog.getByLabelText(/Name oder Bezeichnung/), {
      target: { value: "Support-Team" },
    });
    fireEvent.change(dialog.getByLabelText(/E-Mail/), { target: { value: "support@example.com" } });
    fireEvent.click(dialog.getByRole("checkbox", { name: "Support" }));
    fireEvent.click(dialog.getByRole("button", { name: "Ansprechpartner anlegen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
        name: "Support-Team",
        email: "support@example.com",
        topics: ["support"],
        is_primary: false,
      }),
    );
    expect(await screen.findByText("Support-Team ist angelegt.")).toBeInTheDocument();

    fireEvent.click(card.getByRole("button", { name: "Löschen" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await confirmDialog("Löschen");
    await vi.waitFor(() =>
      expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith("/7"))).toBe(true),
    );
  });
});

describe("Löschen", () => {
  it("fragt nach und zeigt den Grund, wenn der Server ablehnt", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("abgelehnt"))
      .mockResolvedValueOnce({ deleted: true });
    const onDeleted = vi.fn();
    render(<DeleteButton what="Vertrag Wartung" run={run} onDeleted={onDeleted} />);
    fireEvent.click(screen.getByRole("button", { name: "Vertrag Wartung löschen" }));
    expect(run).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog", { name: "Vertrag Wartung löschen?" });
    expect(dialog).toHaveTextContent("Das lässt sich nicht rückgängig machen.");
    await cancelDialog();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(run).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Vertrag Wartung löschen" }));
    await confirmDialog("Löschen");
    expect(await screen.findByRole("alert")).toHaveTextContent("Das Löschen hat nicht geklappt.");
    expect(onDeleted).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Vertrag Wartung löschen" }));
    await confirmDialog("Löschen");
    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
  });

  it("führt aus der Liste zur Firma; dort wird bearbeitet und gelöscht", async () => {
    stubFetch({ "GET /api/budget/partners": [partner, distributor] });
    const { unmount } = render(<PartnersPage roles={["Budget.Editor"]} />);
    const row = await screen.findByRole("row", { name: /Beispiel Distribution AG/ });
    // Keine Knöpfe je Zeile mehr: die ganze Zeile führt zur Firma
    expect(within(row).queryByRole("button")).toBeNull();
    expect(within(row).getByRole("link", { name: "Beispiel Distribution AG" })).toHaveAttribute(
      "href",
      "/budget/partner/2",
    );
    unmount();

    const calls = stubFetch({
      "GET /api/budget/partners/2/contacts": [],
      "GET /api/budget/partners/2/projects": { projects: [], hidden: 0, contacts: {} },
      "GET /api/budget/partners/2": {
        partner: distributor,
        contracts: [],
        invoices: [],
        invoice_total: 0,
      },
      "GET /api/budget/partners": [partner, distributor],
      "PUT /api/budget/partners/2": { ...distributor, note: "Neue Notiz" },
      "DELETE /api/budget/partners/2": { deleted: true },
    });
    render(<PartnerDetailPage roles={["Budget.Editor"]} partnerId={2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("Beispiel Distribution AG ist gespeichert.")).toBeVisible();
    expect(calls.some((call) => call.method === "PUT")).toBe(true);
    expect(screen.getByText("Neue Notiz")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Partner löschen" }));
    await confirmDialog("Löschen");
    await vi.waitFor(() => expect(window.location.pathname).toBe("/budget/partner"));
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);
  });
});

describe("Mehrjahresübersicht", () => {
  const planning = {
    year_label: "Wirtschaftsjahr",
    current_year: 2026,
    years: [2026, 2027, 2028, 2029, 2030].map((year) => ({
      year,
      name: `${year}/${String((year + 1) % 100).padStart(2, "0")}`,
      expected_cents: year <= 2027 ? 500_000 : 0,
      actual_cents: year === 2026 ? 119_000 : 0,
    })),
    rows: [
      {
        item: { ...office, end_year: 2027, end_year_name: "2027/28" },
        years: {
          "2026": { expected_cents: 500_000, actual_cents: 119_000, status: "abgeschlossen" },
          "2027": { expected_cents: 500_000, actual_cents: 0, status: "offen" },
          "2028": { expected_cents: null, actual_cents: 0, status: null },
          "2029": { expected_cents: null, actual_cents: 0, status: null },
          "2030": { expected_cents: null, actual_cents: 0, status: null },
        },
      },
    ],
  };

  it("zeigt Erwartung, Ist und Status je Jahr und bietet den Export an", async () => {
    const calls = stubFetch({ "GET /api/budget/planning": planning });
    render(<PlanningPage />);
    const table = within(await screen.findByRole("region", { name: /^Mehrjahresübersicht/ }));
    const row = table.getByRole("row", { name: /Office-Lizenzen/ });
    expect(row).toHaveTextContent("2025/26 bis 2027/28");
    expect(row).toHaveTextContent("abgeschlossen");
    expect(row).toHaveTextContent("offen");
    expect(plain(row.textContent)).toContain("Ist 1.190,00 €");
    expect(plain(table.getByRole("row", { name: /^Summe erwartet/ }).textContent)).toContain(
      "5.000,00 €",
    );
    expect(screen.getByRole("link", { name: "Als Excel-Datei herunterladen" })).toHaveAttribute(
      "href",
      "/api/budget/export",
    );
    // Planen gibt es hier nicht mehr; geändert wird am Budgetposten.
    expect(screen.queryByRole("button", { name: /bearbeiten/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Rückblick: letzte fünf Jahre" }));
    await vi.waitFor(() =>
      expect(calls.map((call) => call.url)).toContain("/api/budget/planning?start=2022"),
    );
    expect(screen.getByRole("link", { name: "Als Excel-Datei herunterladen" })).toHaveAttribute(
      "href",
      "/api/budget/export?start=2022",
    );
  });

  it("beschreibt die Laufzeit in Worten und rechnet das Geschäftsjahr eines Tages", () => {
    expect(runtimeText(office)).toBe("ab 2025/26, bis auf Weiteres");
    expect(runtimeText(server)).toBe("einmalig 2026/27");
    expect(runtimeText({ ...office, end_year: 2027, end_year_name: "2027/28" })).toBe(
      "2025/26 bis 2027/28",
    );
    expect(fiscalYearOf("2026-07-31", 8)).toBe(2025);
    expect(fiscalYearOf("2026-08-01", 8)).toBe(2026);
    expect(fiscalYearOf("2026-01-15", 1)).toBe(2026);
    expect(fiscalYearOf("", 8)).toBeNull();
  });
});

describe("Belege", () => {
  const routes = (entries: Invoice[]) => ({
    "GET /api/budget/invoices": {
      year: 2026,
      year_name: "2026/27",
      years: [{ year: 2026, name: "2026/27" }],
      entries,
      items: [],
    },
    "GET /api/budget/partners": [partner],
    "GET /api/budget/items": [office],
    "GET /api/budget/settings": settings,
    "GET /api/budget/contracts": {
      year: 2026,
      years: [{ year: 2026, name: "2026/27" }],
      current_year_name: "2026/27",
      notice_warn_days: 60,
      entries: [],
    },
  });

  it("nennt Dateigrößen in Worten", () => {
    expect(fileSize(300)).toBe("1 KB");
    expect(fileSize(348_160)).toBe("340 KB");
    expect(fileSize(1_258_291)).toBe("1,2 MB");
  });

  it("lädt einen Beleg hoch und lehnt zu große Dateien ab", async () => {
    const calls = stubFetch({
      ...routes([invoice()]),
      "PUT /api/budget/invoices/1/document": invoice({ doc_name: "Rechnung März.pdf" }),
    });
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "RE-1" }));
    const input = screen.getByLabelText("Beleg zu Rechnung RE-1 (PDF, bis 15 MB)");
    const big = new File(["x"], "gross.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 16 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    expect(screen.getByRole("alert")).toHaveTextContent("größer als 15 MB");
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    const file = new File(["%PDF-1.4"], "Rechnung März.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText("Der Beleg zu RE-1 ist gespeichert.")).toBeVisible();
    const upload = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PUT");
    expect(upload?.[0]).toBe("/api/budget/invoices/1/document");
    expect(new Headers(upload?.[1]?.headers).get("X-Dateiname")).toBe("Rechnung%20M%C3%A4rz.pdf");
    expect(upload?.[1]?.body).toBe(file);
  });

  it("zeigt den Beleg als Download; Lesende können ihn nicht entfernen", async () => {
    stubFetch(routes([invoice({ doc_name: "Rechnung.pdf", doc_size: 348_160 })]));
    const { unmount } = render(<InvoicesPage roles={["Budget.Reader"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "RE-1" }));
    const link = screen.getByRole("link", { name: "Rechnung.pdf" });
    expect(link).toHaveAttribute("href", "/api/budget/invoices/1/document");
    expect(link).toHaveAttribute("download", "Rechnung.pdf");
    expect(screen.getByText(/PDF, 340 KB/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Beleg von Rechnung RE-1 löschen/ })).toBeNull();
    unmount();

    render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "RE-1" }));
    expect(screen.getByRole("button", { name: "Beleg von Rechnung RE-1 löschen" })).toBeVisible();
  });
});

describe("Tags", () => {
  it("findet Posten über Name, Konto und Tag", () => {
    expect(itemMatches(office, "")).toBe(true);
    expect(itemMatches(office, " cloud ")).toBe(true);
    expect(itemMatches(office, "6815")).toBe(true);
    expect(itemMatches(office, "Hardware")).toBe(false);
    expect(hasTag(office, "LIZENZEN")).toBe(true);
    expect(hasTag(server, "Cloud")).toBe(false);
  });

  it("rundet den Höchstwert der Achse auf", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(1_190_000)).toBe(2_000_000);
    expect(niceMax(4_100)).toBe(5_000);
    expect(niceMax(5_000)).toBe(5_000);
    expect(niceMax(73)).toBe(100);
  });

  it("filtert die Budgetposten nach Tag und Suchtext", async () => {
    stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/partners": [partner],
      "GET /api/budget/tags": [
        { id: 1, tag: "Cloud", items: 1 },
        { id: 2, tag: "Lizenzen", items: 1 },
      ],
    });
    render(<ItemsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    expect(screen.getByText(/^2 Budgetposten/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Tag"), { target: { value: "Cloud" } });
    expect(plain(screen.getByText(/^1 von 2 Budgetposten/).textContent)).toContain(
      "geplant 11.900,00 €",
    );
    expect(table.queryByRole("row", { name: /Server/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Statistik zu „Cloud“" })).toHaveAttribute(
      "href",
      "/budget/statistik?tag=Cloud",
    );

    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(table.getByRole("row", { name: /Server/ })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "hardw" } });
    expect(table.queryByRole("row", { name: /Office-Lizenzen/ })).toBeNull();
    expect(table.getByRole("row", { name: /Server/ })).toBeVisible();
  });

  it("wählt Tags am Budgetposten aus der Liste", async () => {
    const calls = stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/tags": [
        { id: 1, tag: "Cloud", items: 1 },
        { id: 2, tag: "Lizenzen", items: 1 },
        { id: 3, tag: "Projekt", items: 2 },
      ],
      "PUT /api/budget/items/11": office,
      "GET /api/budget/partners": [partner],
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Office-Lizenzen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const tags = within(screen.getByRole("group", { name: "Tags" }));
    expect(tags.getByRole("button", { name: "Cloud" })).toHaveAttribute("aria-pressed", "true");
    expect(tags.getByRole("button", { name: "Projekt" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(tags.getByRole("button", { name: "Projekt" }));
    fireEvent.click(tags.getByRole("button", { name: "Cloud" }));
    fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
        name: "Office-Lizenzen",
        tags: ["Lizenzen", "Projekt"],
      }),
    );
  });

  it("verweist auf die Einstellungen, solange es keine Tags gibt", async () => {
    stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/tags": [],
    });
    render(<ItemsPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Posten hinzufügen" }));
    // Tags stehen sichtbar im Formular, nicht unter „Weitere Angaben“.
    expect(screen.getByText(/legt sie unter Einstellungen an/)).toBeVisible();
    expect(screen.queryByRole("link", { name: /Tags verwalten/ })).not.toBeInTheDocument();
  });

  it("zeigt dem Budgetverwalter den Weg zur Tag-Liste", async () => {
    stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/tags": [],
    });
    render(<ItemsPage roles={["Budget.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Posten hinzufügen" }));
    expect(screen.getByText(/Lege sie zuerst an/)).toBeVisible();
    expect(screen.getByRole("link", { name: /Tags verwalten/ })).toHaveAttribute(
      "href",
      "/budget/einstellungen",
    );
  });

  it("fragt vor dem Wechsel zu den Tags nach, wenn schon etwas eingetragen ist", async () => {
    stubFetch({
      "GET /api/budget/overview": overview(),
      "GET /api/budget/accounts": [hardware, software],
      "GET /api/budget/tags": [],
    });
    render(<ItemsPage roles={["Budget.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Posten hinzufügen" }));
    fireEvent.change(screen.getByLabelText(/^Bezeichnung/), {
      target: { value: "Neuer Posten" },
    });
    fireEvent.click(screen.getByRole("link", { name: /Tags verwalten/ }));
    const question = () => within(screen.getByRole("alertdialog", { name: "Seite verlassen?" }));
    expect(question().getByText(/noch nicht gespeichert/)).toBeVisible();
    expect(window.location.pathname).not.toBe("/budget/einstellungen");
    fireEvent.click(question().getByRole("button", { name: "Abbrechen" }));
    expect(screen.getByLabelText(/^Bezeichnung/)).toHaveValue("Neuer Posten");
    fireEvent.click(screen.getByRole("link", { name: /Tags verwalten/ }));
    fireEvent.click(question().getByRole("button", { name: "Verlassen" }));
    expect(window.location.pathname).toBe("/budget/einstellungen");
    window.history.replaceState(null, "", "/");
  });
});

describe("Rahmen in den Einstellungen", () => {
  it("trägt den Rahmen auch für ein künftiges Jahr ein und ändert ihn", async () => {
    const calls = stubFetch({
      "GET /api/budget/settings": settings,
      "GET /api/budget/tags": [],
      "GET /api/budget/frames": [
        {
          year: 2026,
          name: "2026/27",
          amount_cents: 48_000_000,
          note: "fest",
          updated_at: "2026-12-01T10:00:00Z",
          updated_by_name: "Ina Beispiel",
          updated_by_oid: null,
          previous_cents: 45_000_000,
        },
      ],
      "PUT /api/budget/frames/2027": {
        year: 2027,
        name: "2027/28",
        amount_cents: 50_000_000,
        note: "",
        updated_at: "2026-12-16T10:00:00Z",
      },
    });
    render(<BudgetSettingsPage />);
    const list = within(await screen.findByRole("list", { name: "Rahmen je Wirtschaftsjahr" }));
    // Vorjahr, laufendes und drei künftige Jahre, neuestes oben
    expect(list.getAllByRole("listitem")).toHaveLength(5);
    expect(list.getByText(/480\.000,00\s€ · fest/)).toBeVisible();
    // Geändert: wann, von wem und der Betrag davor
    expect(list.getByText(/geändert am 1\.12\.2026/)).toHaveTextContent(
      /Ina Beispiel, vorher 450\.000,00\s€/,
    );
    // Künftige Jahre ohne eigenen Eintrag übernehmen den Rahmen, das Vorjahr hat keinen
    expect(list.getAllByText(/480\.000,00\s€ · wie Wirtschaftsjahr 2026\/27/)).toHaveLength(3);
    expect(
      list.getByRole("button", { name: "Rahmen Wirtschaftsjahr 2025/26 eintragen" }),
    ).toBeVisible();
    fireEvent.click(list.getByRole("button", { name: "Rahmen Wirtschaftsjahr 2027/28 ändern" }));
    const field = list.getByLabelText("Rahmen Wirtschaftsjahr 2027/28");
    expect(field).toHaveValue("480000,00");
    fireEvent.change(field, { target: { value: "viel" } });
    fireEvent.click(list.getByRole("button", { name: "Speichern" }));
    expect(list.getByText(/Trag den Rahmen als Betrag ein/)).toBeVisible();
    fireEvent.change(field, { target: { value: "500.000" } });
    fireEvent.click(list.getByRole("button", { name: "Speichern" }));
    expect(
      await screen.findByText(/Der Rahmen für Wirtschaftsjahr 2027\/28 ist 500\.000,00/),
    ).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      amount_cents: 50_000_000,
      note: "",
    });
  });
});

describe("Tag-Liste in den Einstellungen", () => {
  it("legt Tags an, benennt sie um und löscht sie", async () => {
    const calls = stubFetch({
      "GET /api/budget/settings": settings,
      "GET /api/budget/frames": [],
      "GET /api/budget/tags": [
        { id: 1, tag: "Clod", items: 2 },
        { id: 2, tag: "Lizenzen", items: 0 },
      ],
      "POST /api/budget/tags": { id: 3, tag: "Projekt", items: 0 },
      "PUT /api/budget/tags/1": { id: 1, tag: "Cloud", items: 2 },
      "DELETE /api/budget/tags/2": { deleted: true },
    });
    render(<BudgetSettingsPage />);
    const list = within(await screen.findByRole("list", { name: "Tags" }));
    expect(list.getByText("2 Budgetposten")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Tag anlegen" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Namen für den Tag");
    fireEvent.change(screen.getByLabelText("Neuer Tag"), { target: { value: " Projekt " } });
    fireEvent.click(screen.getByRole("button", { name: "Tag anlegen" }));
    expect(await screen.findByText("Der Tag „Projekt“ ist angelegt.")).toBeVisible();
    expect(
      calls.find((call) => call.url === "/api/budget/tags" && call.method === "POST")?.body,
    ).toEqual({ name: "Projekt" });

    fireEvent.click(screen.getByRole("button", { name: "Tag Clod umbenennen" }));
    fireEvent.change(screen.getByLabelText("Neuer Name für Clod"), { target: { value: "Cloud" } });
    fireEvent.click(screen.getByRole("button", { name: "Umbenennen" }));
    expect(await screen.findByText("Der Tag heißt jetzt „Cloud“.")).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ name: "Cloud" });

    fireEvent.click(screen.getByRole("button", { name: "Tag Lizenzen löschen" }));
    await confirmDialog("Löschen");
    expect(await screen.findByText("Der Tag „Lizenzen“ ist gelöscht.")).toBeVisible();
  });
});

describe("Statistik", () => {
  const years = [2025, 2026].map((year) => ({ year, name: `${year}/${(year + 1) % 100}` }));
  const statistic = {
    year_label: "Wirtschaftsjahr",
    current_year: 2026,
    tags: ["Cloud"],
    mode: "any",
    years: [
      {
        year: 2025,
        name: "2025/26",
        expected_cents: 1_000_000,
        actual_cents: 1_250_000,
        actual_to_date_cents: 400_000,
      },
      {
        year: 2026,
        name: "2026/27",
        expected_cents: 1_190_000,
        actual_cents: 300_000,
        actual_to_date_cents: 300_000,
      },
    ],
    items: [{ item: office, expected_cents: 2_190_000, actual_cents: 1_550_000 }],
    per_tag: [
      {
        tag: "Cloud",
        years: [
          {
            year: 2025,
            name: "2025/26",
            expected_cents: 1_000_000,
            actual_cents: 1_250_000,
            actual_to_date_cents: 400_000,
          },
          {
            year: 2026,
            name: "2026/27",
            expected_cents: 1_190_000,
            actual_cents: 300_000,
            actual_to_date_cents: 300_000,
          },
        ],
      },
    ],
  };
  const monthNames = [
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
  ];
  const summary = {
    year_label: "Wirtschaftsjahr",
    current_year: 2026,
    year: 2026,
    year_name: "2026/27",
    years: [
      { year: 2027, name: "2027/28" },
      ...years.slice().reverse(),
      { year: 2024, name: "2024/25" },
    ],
    compare: 2025,
    compare_name: "2025/26",
    plan: planStatus(),
    elapsed_months: 4,
    expected_cents: 10_000_000,
    actual_cents: 2_500_000,
    pending_cents: 300_000,
    contracts_cents: 800_000,
    projection_cents: 3_600_000,
    compare_to_date_cents: 2_000_000,
    compare_actual_cents: 9_000_000,
    months: monthNames.map((name, index) => ({
      name,
      actual_cents: index < 4 ? 625_000 : 0,
      compare_cents: 750_000,
    })),
    accounts: [
      {
        account: hardware,
        expected_cents: 2_000_000,
        actual_cents: 400_000,
        projection_cents: 2_100_000,
      },
      {
        account: software,
        expected_cents: 8_000_000,
        actual_cents: 2_000_000,
        projection_cents: 3_000_000,
      },
      {
        account: { ...software, id: 9, name: "Leer" },
        expected_cents: 0,
        actual_cents: 0,
        projection_cents: 0,
      },
    ],
    partners: [{ id: 5, name: "Beispiel Software GmbH", actual_cents: 2_500_000 }],
    contracts: {
      yearly_cents: 1_200_000,
      soon_days: 60,
      soon: 1,
      next: [
        {
          id: 7,
          title: "Wartung Server",
          partner_name: "Beispiel Technik AG",
          yearly_cents: 1_200_000,
          notice_deadline: "2026-12-31",
        },
      ],
    },
  };
  const compare = {
    year_label: "Wirtschaftsjahr",
    current_year: 2026,
    year: 2026,
    years: [2022, 2023, 2024, 2025, 2026].map((year) => ({
      year,
      name: `${year}/${(year + 1) % 100}`,
    })),
    cutoff: "2026-11-21",
    accounts: [software, hardware].map((account, index) => ({
      account,
      values: [2022, 2023, 2024, 2025, 2026].map((year) => ({
        year,
        expected_cents: (index + 1) * 1_000_000,
        actual_cents: (index + 1) * 900_000,
        actual_to_date_cents: (index + 1) * 300_000,
      })),
    })),
  };
  const routes = {
    "GET /api/budget/settings": settings,
    "GET /api/budget/statistics/summary": summary,
    "GET /api/budget/statistics/compare": compare,
    "GET /api/budget/tags": [
      { id: 1, tag: "Cloud", items: 1 },
      { id: 2, tag: "Lizenzen", items: 1 },
    ],
    "GET /api/budget/statistics": [{ id: 3, name: "Alles Cloud", tags: ["cloud"], mode: "any" }],
    "POST /api/budget/statistics/query": statistic,
    "POST /api/budget/statistics": { id: 4, name: "Lizenzen genau", tags: [], mode: "all" },
    "DELETE /api/budget/statistics/3": { deleted: true },
  };

  it("zeigt das laufende Jahr mit Hochrechnung und Vergleich zum Vorjahr", async () => {
    const calls = stubFetch(routes);
    render(<StatisticsPage roles={["Budget.Reader"]} />);
    expect(await screen.findByRole("tab", { name: "Jahr" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await vi.waitFor(() =>
      expect(
        calls.some((call) => call.url === "/api/budget/statistics/summary?year=2026&compare=2025"),
      ).toBe(true),
    );
    expect(calls.some((call) => call.url === "/api/budget/statistics/compare?year=2026")).toBe(
      true,
    );
    // Weg zum Jahresende: Geplant, Gebucht, + zu prüfen, + Verträge = Hochrechnung
    const path = within(screen.getByRole("region", { name: /Weg zum Ende von 2026\/27/ }));
    const values = path.getAllByRole("definition").map((entry) => plain(entry.textContent));
    expect(values).toEqual(
      expect.arrayContaining([
        "100.000,00 €",
        "25.000,00 €",
        "25 % ausgeschöpft",
        "+ 3.000,00 €",
        "+ 8.000,00 €",
        "= 36.000,00 €",
        "noch frei 64.000,00 €",
      ]),
    );
    expect(plain(path.getByText(/^Zu 2025\/26/).textContent)).toContain("+25 %");
    expect(screen.getByLabelText("Wirtschaftsjahr")).toHaveValue("2026");
    expect(screen.getByLabelText("Vergleich mit")).toHaveValue("2025");
    fireEvent.click(screen.getByRole("button", { name: "Oktober anzeigen" }));
    expect(plain(screen.getByText(/^Ist bis dahin/).textContent)).toContain("18.750,00 €");
    expect(plain(screen.getByText(/^Hochrechnung:/).textContent)).toContain("36.000,00 €");
    fireEvent.click(screen.getAllByRole("button", { name: "Als Tabelle" })[0]!);
    expect(screen.getByRole("region", { name: "Ist je Monat 2026/27" })).toBeVisible();
    // Konten: höchste Ausschöpfung zuerst, über dem Plan rot, leere erst auf Wunsch
    const konten = within(screen.getByRole("region", { name: /^Konten 2026\/27/ }));
    const names = konten.getAllByRole("listitem").map((entry) => entry.textContent ?? "");
    expect(names[0]).toContain("Softwarewartung");
    expect(names[1]).toContain("Hardware");
    expect(names[1]).toContain("über dem Plan");
    expect(konten.queryByText(/^Leer/)).toBeNull();
    fireEvent.click(konten.getByRole("button", { name: "1 Konto ohne Beträge zeigen" }));
    expect(konten.getByText(/^Leer/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Beispiel Software GmbH" })).toHaveAttribute(
      "href",
      "/budget/partner/5",
    );
    // Kündigungstermine gehören zu Übersicht und Verträgen
    expect(screen.queryByRole("link", { name: "Wartung Server" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Vergleich mit"), { target: { value: "" } });
    await vi.waitFor(() =>
      expect(calls.at(-2)?.url).toBe("/api/budget/statistics/summary?year=2026"),
    );
  });

  it("vergleicht Konten über mehrere Jahre, bis heute oder im ganzen Jahr", async () => {
    stubFetch(routes);
    render(<StatisticsPage roles={["Budget.Reader"]} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Jahresvergleich" }));
    // Nur noch eine Darstellung
    expect(screen.queryByRole("button", { name: "Überlappend" })).toBeNull();
    const chips = within(screen.getByRole("group", { name: "Jahre im Vergleich" }));
    expect(chips.getByRole("button", { name: /^2026\/27/ })).toBeDisabled();
    expect(chips.getByRole("button", { name: /^2025\/26/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(chips.getByRole("button", { name: /^2024\/25/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // Bis heute: Ist bis zum Stichtag in jedem Jahr
    const first = screen.getByRole("button", { name: /^Softwarewartung: / });
    expect(plain(first.getAttribute("aria-label"))).toBe(
      "Softwarewartung: 2026/27 3.000,00 €, 2025/26 3.000,00 €",
    );
    fireEvent.click(chips.getByRole("button", { name: /^2024\/25/ }));
    expect(
      plain(screen.getByRole("button", { name: /^Softwarewartung: / }).getAttribute("aria-label")),
    ).toContain("2024/25 3.000,00 €");
    // Ganzes Jahr: laufendes Jahr erwartet, frühere mit dem Ist
    fireEvent.click(screen.getByRole("button", { name: "Ganzes Jahr" }));
    expect(
      plain(screen.getByRole("button", { name: /^Softwarewartung: / }).getAttribute("aria-label")),
    ).toBe(
      "Softwarewartung: 2026/27 (erwartet) 10.000,00 €, 2025/26 9.000,00 €, 2024/25 9.000,00 €",
    );
    fireEvent.click(screen.getByRole("button", { name: "Nach Art" }));
    expect(screen.getByRole("button", { name: /^Laufende Kosten: / })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Investition: / })).toBeVisible();
    fireEvent.click(screen.getAllByRole("button", { name: "Als Tabelle" })[0]!);
    const table = within(screen.getByRole("region", { name: "Jahresvergleich nach Art" }));
    expect(plain(table.getByRole("row", { name: /^Investition/ }).textContent)).toContain(
      "18.000,00 €",
    );
  });

  it("erklärt den leeren Zustand der Tags", async () => {
    stubFetch({ ...routes, "GET /api/budget/tags": [], "GET /api/budget/statistics": [] });
    render(<StatisticsPage roles={["Budget.Reader"]} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Nach Tags" }));
    expect(await screen.findByText(/Es sind noch keine Tags vergeben/)).toBeVisible();
  });

  it("wertet gewählte Tags je Jahr aus", async () => {
    const calls = stubFetch(routes);
    render(<StatisticsPage roles={["Budget.Reader"]} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Nach Tags" }));
    expect(await screen.findByText("Bitte wähle mindestens einen Tag.")).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "Cloud (1)" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/query"))?.body).toEqual({
        tags: ["Cloud"],
        mode: "any",
        start: 2022,
      }),
    );
    expect(
      plain((await screen.findByRole("button", { name: /^Cloud: / })).getAttribute("aria-label")),
    ).toBe("Cloud: 2026/27 3.000,00 €, 2025/26 4.000,00 €");
    expect(
      within(screen.getByRole("region", { name: "Budgetposten der Auswahl" })).getByRole("row", {
        name: /Office-Lizenzen/,
      }),
    ).toHaveTextContent("Lizenzen, Cloud");
    // Die Auswahl entspricht einer gespeicherten Statistik; Lesende speichern und löschen nichts.
    expect(screen.getByRole("button", { name: "Alles Cloud" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("button", { name: "Statistik speichern" })).toBeNull();
    expect(screen.queryByRole("button", { name: /löschen/i })).toBeNull();
  });

  it("speichert eine Auswahl unter einem Namen und öffnet gespeicherte", async () => {
    const calls = stubFetch(routes);
    render(<StatisticsPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Nach Tags" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Lizenzen (1)" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Cloud (1)" }));
    fireEvent.click(screen.getByLabelText(/^Alle gewählten Tags müssen/));
    await vi.waitFor(() =>
      expect(calls.filter((call) => call.url.endsWith("/query")).at(-1)?.body).toEqual({
        tags: ["Lizenzen", "Cloud"],
        mode: "all",
        start: 2022,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Statistik speichern" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Bitte trag einen Namen");
    fireEvent.change(screen.getByLabelText("Auswahl speichern unter"), {
      target: { value: " Lizenzen genau " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Statistik speichern" }));
    expect(
      await screen.findByText("Die Statistik „Lizenzen genau“ ist gespeichert."),
    ).toBeVisible();
    expect(
      calls.find((call) => call.url === "/api/budget/statistics" && call.method === "POST")?.body,
    ).toEqual({ name: "Lizenzen genau", tags: ["Lizenzen", "Cloud"], mode: "all" });

    fireEvent.click(screen.getByRole("button", { name: "Alles Cloud" }));
    await vi.waitFor(() =>
      expect(calls.filter((call) => call.url.endsWith("/query")).at(-1)?.body).toEqual({
        tags: ["cloud"],
        mode: "any",
        start: 2022,
      }),
    );

    // Löschen nur nach Rückfrage
    fireEvent.click(screen.getByRole("button", { name: "Statistik Alles Cloud löschen" }));
    await confirmDialog("Löschen");
    await vi.waitFor(() =>
      expect(
        calls.some((call) => call.method === "DELETE" && call.url === "/api/budget/statistics/3"),
      ).toBe(true),
    );
  });
});

describe("Verträge und Partner sortieren und gruppieren", () => {
  it("sortiert Verträge über den Spaltenkopf und gruppiert nach Partner mit Summe", async () => {
    stubFetch({
      "GET /api/budget/contracts": {
        year: 2026,
        years: [{ year: 2026, name: "2026/27" }],
        current_year_name: "2026/27",
        notice_warn_days: 60,
        entries: [
          contract(),
          contract({
            id: 2,
            title: "Antivirus",
            partner_id: 2,
            partner_name: "Beispiel Distribution AG",
            current_year_cents: 100_000,
          }),
        ],
      },
      "GET /api/budget/partners": [partner, distributor],
      "GET /api/budget/items": [office, server],
    });
    window.localStorage.clear();
    render(<ContractsPage roles={["Budget.Reader"]} />);
    const table = within(await screen.findByRole("table"));
    fireEvent.click(table.getByRole("button", { name: /^Vertrag/ }));
    const first = () => table.getAllByRole("row")[1]?.textContent ?? "";
    expect(first()).toContain("Antivirus");
    fireEvent.click(table.getByRole("button", { name: /^Vertrag/ }));
    expect(first()).toContain("Wartung Zeiterfassung");
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "partner" } });
    const head = table.getByRole("button", { name: /Beispiel Distribution AG/ });
    expect(plain(head.textContent)).toContain("1 Vertrag · Soll 1.000,00 €");
    fireEvent.click(head);
    expect(table.queryByRole("row", { name: /Antivirus/ })).toBeNull();
    window.localStorage.clear();
  });

  it("sucht Partner, filtert nach Stand und sortiert", async () => {
    stubFetch({
      "GET /api/budget/partners": [partner, { ...distributor, active: false }],
    });
    window.localStorage.clear();
    render(<PartnersPage roles={["Budget.Reader"]} />);
    const region = within(await screen.findByRole("region", { name: "Partner" }));
    // Nach Namen sortiert: Distribution vor Software
    expect(region.getAllByRole("row")[1]).toHaveTextContent("Beispiel Distribution AG");
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "Software" } });
    expect(await screen.findByText("1 von 2 Partner")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Stillgelegt · 1" }));
    expect(region.queryByRole("row", { name: /Beispiel Software GmbH/ })).toBeNull();
    window.localStorage.clear();
  });
});
