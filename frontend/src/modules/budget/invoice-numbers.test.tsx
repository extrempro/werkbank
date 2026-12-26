import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Invoice, InvoiceNumberCheck, NumberFormat } from "./api";
import { InvoiceNumberSettings } from "./InvoiceNumberSettings";
import { InvoicesPage } from "./InvoicesPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

const settings = {
  start_month: 1,
  year_label: "Geschäftsjahr",
  cost_center: "",
  current_year: 2027,
  current_year_name: "2027",
  invoice_number: {
    prefix: "RE",
    separator: "-",
    year_digits: 2,
    digits: 5,
    example: "RE-27-00131",
  },
};

function invoice(id: number, internal: string, external: string): Invoice {
  return {
    id,
    invoicer_id: 1,
    invoicer_name: "Beispiel Software GmbH",
    number: external,
    internal_number: internal,
    invoice_date: `2027-02-0${id}`,
    net_cents: 10_000,
    gross_cents: 11_900,
    lines: [],
    status: "zu_pruefen",
    created_by_name: "Ida IT",
    created_at: "2027-02-10T08:15:00Z",
    booked_by_name: null,
    booked_at: null,
    doc_name: null,
    doc_size: null,
  };
}

/** Antwort der Prüfung wie vom Server: Schema RE-27-00000, eine Nummer ist vergeben. */
function check(body: { internal_number: string; number: string }): InvoiceNumberCheck {
  const typo = body.internal_number === "RE/27/7";
  return {
    internal_problem: typo ? "Passt nicht zum Schema. So sieht sie aus: RE-27-00131" : null,
    internal_suggestion: typo ? "RE-27-00007" : null,
    external_problem:
      body.number === "X-1" ? "Die Rechnung X-1 von Beispiel Software GmbH gibt es schon." : null,
    similar: null,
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
      const answers: Record<string, () => unknown> = {
        "GET /api/budget/invoices": () => ({
          year: 2027,
          year_name: "2027",
          years: [{ year: 2027, name: "2027" }],
          entries: [
            invoice(1, "RE-27-00001", "A-1"),
            invoice(2, "RE-27-00002", ""),
            invoice(3, "", "ALT-3"),
          ],
          items: [],
        }),
        "GET /api/budget/partners": () => [],
        "GET /api/budget/items": () => [],
        "GET /api/budget/settings": () => settings,
        "POST /api/budget/invoices/check": () => check(body),
        "POST /api/budget/settings/invoice-number/preview": () => ({
          example: (body as NumberFormat).separator === "/" ? "RE/27/00131" : "RE-27-00131",
          total: 3,
          matching: 2,
        }),
        "PUT /api/budget/settings/invoice-number": () => settings,
      };
      const answer = answers[`${method} ${url}`.split("?")[0] ?? ""];
      return answer
        ? new Response(JSON.stringify(answer()), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

describe("Interne Rechnungsnummer", () => {
  it("steht vor der externen, ist Pflicht und wird beim Tippen geprüft", async () => {
    stub();
    render(<InvoicesPage roles={["Budget.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Rechnung erfassen" }));
    const form = within(screen.getByRole("dialog", { name: "Rechnung erfassen" }));
    const internal = form.getByRole("textbox", { name: /^Interne Rechnungsnummer/ });
    const external = form.getByRole("textbox", { name: "Externe Rechnungsnummer" });
    expect(internal.compareDocumentPosition(external)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(internal).toHaveAttribute("aria-required", "true");
    expect(external).not.toHaveAttribute("aria-required");
    expect(form.getByText("Von der Buchhaltung, z. B. RE-27-00131.")).toBeVisible();

    fireEvent.click(form.getByRole("button", { name: "Rechnung erfassen" }));
    const summary = form.getAllByRole("alert")[0];
    expect(summary).toHaveTextContent(
      "Interne Rechnungsnummer: Trag die interne Rechnungsnummer ein.",
    );
    expect(summary).not.toHaveTextContent("Externe");

    fireEvent.change(internal, { target: { value: "RE/27/7" } });
    fireEvent.click(await form.findByRole("button", { name: "RE-27-00007 übernehmen" }));
    expect(internal).toHaveValue("RE-27-00007");
    expect(internal).toHaveFocus();
    expect(await form.findByText("Passt zum Schema und ist noch frei.")).toBeVisible();
    expect(form.queryByRole("button", { name: /übernehmen$/ })).toBeNull();

    fireEvent.change(external, { target: { value: "X-1" } });
    await waitFor(() => expect(external).toHaveAttribute("aria-invalid", "true"));
  });

  it("nennt die Rechnungen in der Liste und filtert die ohne interne Nummer", async () => {
    stub();
    render(<InvoicesPage roles={["Budget.Manager"]} />);
    expect(await screen.findByRole("button", { name: "RE-27-00001" })).toBeVisible();
    expect(screen.getByText("extern A-1")).toBeVisible();
    expect(screen.getByText("ohne externe Nummer")).toBeVisible();
    expect(screen.getByText("interne Nummer fehlt")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: /^Ohne interne Nummer/ }));
    expect(screen.queryByRole("button", { name: "RE-27-00001" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ALT-3" }));
    // Ohne interne Nummer lässt sie sich nicht buchen, nur bearbeiten.
    const sheet = within(await screen.findByRole("dialog", { name: "Rechnung ALT-3" }));
    expect(sheet.queryByRole("button", { name: /^Buchen/ })).toBeNull();
    expect(sheet.getByText(/Zum Buchen fehlt die interne Rechnungsnummer/)).toBeVisible();
    expect(sheet.getByRole("button", { name: "Bearbeiten" })).toBeVisible();
  });

  it("speichert das Schema mit Beispiel und Zahl der passenden Nummern", async () => {
    const calls = stub();
    render(<InvoiceNumberSettings initial={null} />);
    expect(screen.queryByLabelText("Vorsatz")).toBeNull();
    fireEvent.click(screen.getByLabelText("Aufbau der Nummer prüfen"));
    fireEvent.change(screen.getByLabelText("Trennzeichen"), { target: { value: "/" } });
    expect(await screen.findByText("RE/27/00131")).toBeVisible();
    expect(screen.getByText(/2 von 3 vorhandenen internen Nummern passen/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Schema speichern" }));
    expect(await screen.findByText(/Das Schema ist gespeichert/)).toBeVisible();
    const saved = () => calls.filter((call) => call.method === "PUT").at(-1)?.body;
    expect(saved()).toEqual({
      format: { prefix: "RE", separator: "/", year_digits: 2, digits: 5 },
    });

    fireEvent.click(screen.getByLabelText("Aufbau der Nummer prüfen"));
    fireEvent.click(screen.getByRole("button", { name: "Schema speichern" }));
    expect(await screen.findByText(/nur noch auf Doppelte geprüft/)).toBeVisible();
    expect(saved()).toEqual({ format: null });
  });
});
