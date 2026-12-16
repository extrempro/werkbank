import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDialog } from "../../test/confirm";
import { AnnualPlanPage } from "./AnnualPlanPage";
import type { AnnualPlan, PlanLine } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/budget/jahresplanung");
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes).find((route) => `${method} ${url}` === route);
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

function plain(text: string | null): string {
  return (text ?? "").replace(/\s/g, " ");
}

const base: PlanLine = {
  item_id: 1,
  number: "BP-2026-001",
  name: "Büro-Lizenzen",
  account_id: 1,
  account_number: "6815",
  account_name: "Software",
  partner_name: "Beispiel AG",
  kind: "fix",
  runtime: "laufend",
  source: "vertrag",
  payments: 1,
  payment_cents: 80_000,
  share_bp: 7_500,
  contract_id: 3,
  contract_title: "Lizenzvertrag",
  ends_in_year: false,
  problem: null,
  previous_cents: 55_000,
  calc_cents: 60_000,
  hand_cents: null,
  reason: "",
  plan_cents: 60_000,
};

const plan: AnnualPlan = {
  year: 2027,
  year_name: "2027/28",
  year_label: "Geschäftsjahr",
  current_year: 2026,
  years: [
    { year: 2026, name: "2026/27" },
    { year: 2027, name: "2027/28" },
  ],
  frame_cents: 100_000,
  frame_note: "",
  frozen: false,
  approved_at: null,
  approved_by_name: null,
  approved_by_oid: null,
  lines: [
    base,
    {
      ...base,
      item_id: 2,
      name: "Schulung",
      kind: "geplant",
      runtime: "einmalig",
      source: "posten",
      payments: null,
      payment_cents: null,
      share_bp: null,
      contract_id: null,
      contract_title: null,
      previous_cents: null,
      calc_cents: 4_000,
      hand_cents: 6_000,
      reason: "Zweite Schulung",
      plan_cents: 6_000,
    },
    {
      ...base,
      item_id: 3,
      name: "Neues Werkzeug",
      kind: "geplant",
      source: "posten",
      contract_id: null,
      contract_title: null,
      share_bp: null,
      calc_cents: 0,
      plan_cents: 0,
      problem: "Posten ohne Betrag",
    },
  ],
  fix_cents: 60_000,
  fix_calc_cents: 60_000,
  fix_previous_cents: 55_000,
  extra_cents: 6_000,
  hand_count: 1,
  problem_count: 1,
  buffer_cents: 34_000,
};

describe("Jahresplanung", () => {
  it("zeigt Rahmen, Puffer, Berechnung und nicht berechenbare Posten", async () => {
    stubFetch({ "GET /api/budget/annual-plan": plan, "GET /api/budget/settings": {} });
    render(<AnnualPlanPage roles={["Budget.Reader"]} />);
    expect(
      await screen.findByRole("heading", { name: "Jahresplanung Geschäftsjahr 2027/28" }),
    ).toBeInTheDocument();
    const sums = within(screen.getByRole("region", { name: "Rahmen und Puffer" }));
    expect(
      plain(sums.getByText(/^Puffer für Ungeplantes/).closest("div")?.textContent ?? ""),
    ).toContain("340,00 €");
    expect(
      screen.getByRole("heading", { name: "1 Budgetposten kann nicht berechnet werden" }),
    ).toBeInTheDocument();
    const table = within(screen.getByRole("region", { name: "Plan je Budgetposten" }));
    const row = table.getByRole("row", { name: /Büro-Lizenzen/ });
    expect(plain(row.textContent)).toContain("1 × 800,00 €, Anteil 75 %");
    expect(table.getByRole("row", { name: /Schulung/ })).toHaveTextContent("abweichend geplant");
    // Gruppiert nach Planart (Vorgabe)
    expect(table.getByRole("button", { name: /^Fixkosten/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("link", { name: "Excel-Export" })).toHaveAttribute(
      "href",
      "/api/budget/annual-plan/2027/export",
    );
    // Lesende sehen weder Festschreiben noch die Maske
    expect(screen.queryByRole("button", { name: /festschreiben/ })).toBeNull();
    fireEvent.click(table.getByRole("button", { name: "Büro-Lizenzen" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Plan für Büro-Lizenzen" }));
    expect(sheet.queryByRole("button", { name: "Übernehmen" })).toBeNull();
    expect(sheet.getByRole("link", { name: "Lizenzvertrag" })).toBeInTheDocument();
  });

  it("plant abweichend mit Grund und schreibt nach Rückfrage fest", async () => {
    const calls = stubFetch({
      "GET /api/budget/annual-plan": plan,
      "GET /api/budget/settings": {},
      "PUT /api/budget/annual-plan/2027/items/1": {
        ...plan,
        lines: [{ ...base, hand_cents: 65_000, reason: "Mehr Lizenzen", plan_cents: 65_000 }],
      },
      "POST /api/budget/annual-plan/2027/freeze": {
        ...plan,
        frozen: true,
        approved_at: "2026-11-21T10:00:00Z",
        approved_by_name: "Ina Beispiel",
        approved_by_oid: "00000000-0000-0000-0000-000000000001",
      },
    });
    render(<AnnualPlanPage roles={["Budget.Manager"]} />);
    const table = within(await screen.findByRole("region", { name: "Plan je Budgetposten" }));
    fireEvent.click(table.getByRole("button", { name: "Büro-Lizenzen" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Plan für Büro-Lizenzen" }));
    fireEvent.change(sheet.getByLabelText(/^Plan 2027\/28/), { target: { value: "650" } });
    fireEvent.click(sheet.getByRole("button", { name: "Übernehmen" }));
    // Ohne Grund geht es nicht
    expect(await sheet.findByText(/Nenn kurz den Grund/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    fireEvent.change(sheet.getByLabelText(/^Grund/), { target: { value: "Mehr Lizenzen" } });
    fireEvent.click(sheet.getByRole("button", { name: "Übernehmen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        plan_cents: 65_000,
        reason: "Mehr Lizenzen",
      }),
    );
    expect(await screen.findByText(/ist mit 650,00 € geplant/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Detail schließen" }));
    fireEvent.click(screen.getByRole("button", { name: "Rahmen bewilligt: Plan festschreiben" }));
    await confirmDialog("Festschreiben");
    expect(await screen.findByText(/Plan festgeschrieben\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Festschreiben aufheben" })).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith("/freeze") && call.method === "POST")).toBe(true);
  });
});
