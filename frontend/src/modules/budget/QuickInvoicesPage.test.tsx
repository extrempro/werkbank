import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDialog } from "../../test/confirm";
import type { InvoiceSuggestion, QuickInvoiceOutcome } from "./api";
import { QuickInvoicesPage } from "./QuickInvoicesPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const settings = {
  start_month: 8,
  year_label: "Geschäftsjahr",
  cost_center: "",
  current_year: 2026,
  current_year_name: "2026/27",
};

function line(id: number, number: string, partner: string | null, gross: number) {
  return {
    item_id: id,
    item_number: number,
    item_name: `Posten ${id}`,
    account_number: "6815",
    account_name: "Wartung",
    net_cents: gross,
    tax_rate_bp: 1900,
    gross_cents: gross,
    expected_net_cents: gross,
    invoiced_net_cents: 0,
    description: `Posten ${id}`,
    closes_item: true,
    contract_title: null,
    partner_id: partner ? id : null,
    partner_name: partner,
  };
}

const suggestion: InvoiceSuggestion = {
  year: 2026,
  year_name: "2026/27",
  invoicer_id: null,
  invoicer_name: null,
  lines: [
    line(11, "BP-2026-001", "Beispiel Druck GmbH", 119_000),
    line(12, "BP-2026-002", "Beispiel Hosting GmbH", 0),
  ],
  notes: ["Die Posten haben verschiedene Partner. Wähl den Rechnungssteller selbst."],
};

function outcome(created: boolean): QuickInvoiceOutcome {
  return {
    ready: 1,
    status: "zu_pruefen",
    rows: [
      {
        index: 0,
        item_id: 11,
        item_number: "BP-2026-001",
        problem: null,
        notes: [],
        invoice_id: created ? 501 : null,
      },
      {
        index: 1,
        item_id: 12,
        item_number: "BP-2026-002",
        problem: "Die Rechnung H-1 von Beispiel Hosting GmbH gibt es schon.",
        notes: [],
        invoice_id: null,
      },
    ],
  };
}

function stub() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const routes: Record<string, unknown> = {
        "GET /api/budget/invoices/suggestion": suggestion,
        "GET /api/budget/settings": settings,
        "POST /api/budget/invoices/batch/preview": outcome(false),
        "POST /api/budget/invoices/batch": outcome(true),
      };
      const key = Object.keys(routes).find((route) => `${method} ${url}`.split("?")[0] === route);
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

describe("Schnellerfassung", () => {
  it("legt je Posten eine Rechnung an und lässt fehlerhafte Zeilen stehen", async () => {
    window.history.replaceState(null, "", "/budget/rechnungen/erfassen?posten=11,12&jahr=2026");
    const calls = stub();
    render(<QuickInvoicesPage roles={["Budget.Editor"]} />);
    const first = within(await screen.findByRole("group", { name: "BP-2026-001 · Posten 11" }));
    const second = within(screen.getByRole("group", { name: "BP-2026-002 · Posten 12" }));
    // Vorbelegt: offener Rest; ohne Rest bleibt der Betrag leer.
    expect(first.getByLabelText(/^Betrag brutto/)).toHaveValue("1190,00");
    expect(second.getByLabelText(/^Betrag brutto/)).toHaveValue("");
    expect(first.getByText(/Beispiel Druck GmbH/)).toBeVisible();
    // Der Hinweis zu verschiedenen Partnern passt hier nicht.
    expect(screen.queryByText(/verschiedene Partner/)).toBeNull();

    // Ohne Angaben: Fehlerübersicht, nichts geht an den Server.
    fireEvent.click(screen.getByRole("button", { name: "2 Rechnungen erfassen" }));
    expect(await screen.findByText(/Angaben fehlen noch/)).toBeVisible();
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    // Datum für alle, Nummern und Betrag
    fireEvent.change(screen.getByLabelText("Rechnungsdatum für alle"), {
      target: { value: "2026-09-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Für alle übernehmen" }));
    expect(second.getByLabelText(/^Rechnungsdatum/)).toHaveValue("2026-09-01");
    fireEvent.change(first.getByLabelText(/^Interne Rechnungsnummer/), {
      target: { value: "D-1" },
    });
    fireEvent.change(second.getByLabelText(/^Interne Rechnungsnummer/), {
      target: { value: "H-1" },
    });
    fireEvent.change(second.getByLabelText(/^Externe Rechnungsnummer/), {
      target: { value: " X-9 " },
    });
    fireEvent.change(second.getByLabelText(/^Betrag brutto/), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "2 Rechnungen erfassen" }));

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/werden erfasst|wird erfasst/)).toBeVisible();
    expect(dialog.getByText(/gibt es schon/)).toBeVisible();
    await confirmDialog("Rechnung erfassen");

    expect(await screen.findByRole("link", { name: "Rechnung D-1" })).toHaveAttribute(
      "href",
      "/budget/rechnungen/501?jahr=2026",
    );
    expect(screen.queryByRole("group", { name: "BP-2026-001 · Posten 11" })).toBeNull();
    const left = within(screen.getByRole("group", { name: "BP-2026-002 · Posten 12" }));
    expect(left.getByText(/gibt es schon/)).toBeVisible();
    const sent = calls.find((call) => call.url === "/api/budget/invoices/batch");
    expect(sent?.body).toEqual({
      rows: [
        {
          item_id: 11,
          internal_number: "D-1",
          number: "",
          invoice_date: "2026-09-01",
          gross_cents: 119_000,
        },
        {
          item_id: 12,
          internal_number: "H-1",
          number: "X-9",
          invoice_date: "2026-09-01",
          gross_cents: 5_000,
        },
      ],
    });
  });

  it("zeigt Lesenden nur den Hinweis und ohne Auswahl den Weg zu den Posten", async () => {
    window.history.replaceState(null, "", "/budget/rechnungen/erfassen?posten=11");
    stub();
    const { unmount } = render(<QuickInvoicesPage roles={["Budget.Reader"]} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    unmount();
    window.history.replaceState(null, "", "/budget/rechnungen/erfassen");
    render(<QuickInvoicesPage roles={["Budget.Editor"]} />);
    expect(screen.getByText(/Wähl in den/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Budgetposten" })).toBeTruthy();
  });
});
