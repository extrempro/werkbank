import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MergeReviewPage } from "./MergeReviewPage";
import type { PositionReview, ReviewPosition } from "./reviewsApi";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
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

function ref(id: number, number: string, overrides: Partial<ReviewPosition> = {}): ReviewPosition {
  return {
    id,
    number,
    name: "Sachbearbeitung",
    department: "Verwaltung",
    person_oid: "o-ina",
    person_name: "Ina Beispiel",
    person_text: "",
    staff_group: "",
    hardware: 0,
    workplaces: 0,
    license_id: id + 100,
    packages: [],
    ...overrides,
  };
}

const PERSON: PositionReview = {
  id: 1,
  kind: "gleiche_person",
  kind_label: "Gleiche Person auf mehreren Stellen",
  status: "offen",
  summary: "Ina Beispiel steht auf 2 Stellen. Meist ist es eine Stelle.",
  positions: [ref(11, "ST-011", { hardware: 2 }), ref(12, "ST-012", { packages: ["E3 full"] })],
  department_id: null,
  department: "",
  detail: { person: "Ina Beispiel" },
  actions: [
    { action: "zusammenfuehren", label: "Zusammenführen" },
    { action: "lassen", label: "Bewusst so lassen" },
  ],
  created_at: "2026-12-09T08:00:00Z",
  closed_at: null,
  closed_by: "",
  resolution: "",
};

const COST: PositionReview = {
  ...PERSON,
  id: 2,
  kind: "kostenstelle",
  kind_label: "Kostenstelle ohne Abteilung",
  summary: "Die Kostenstelle „Kasse Nord“ passt zu keiner Abteilung.",
  positions: [ref(13, "ST-013", { department: "" })],
  detail: { kostenstelle: "Kasse Nord" },
  actions: [
    { action: "abteilung", label: "Abteilung wählen" },
    { action: "lassen", label: "Bewusst so lassen" },
  ],
};

const ROUTES = {
  "GET /api/stellenplan/reviews": {
    items: [PERSON, COST],
    open_counts: { gleiche_person: 1, kostenstelle: 1 },
  },
  "GET /api/stellenplan/reviews/departments": [
    { id: 4, name: "Kasse" },
    { id: 5, name: "Verwaltung" },
  ],
};

describe("Zusammenführung prüfen", () => {
  it("zeigt die Vorgänge nach Art und führt zwei Stellen zusammen", async () => {
    const calls = stubFetch({
      ...ROUTES,
      "POST /api/stellenplan/reviews/1/zusammenfuehren": { ...PERSON, status: "erledigt" },
    });
    render(<MergeReviewPage area="Lizenzverwaltung" />);
    expect(screen.getByRole("heading", { level: 1, name: "Zu klären" })).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Vorgänge" });
    expect(within(table).getByText("ST-011 Sachbearbeitung, ST-012 Sachbearbeitung")).toBeTruthy();
    fireEvent.click(
      within(table).getByRole("button", { name: "Gleiche Person auf mehreren Stellen" }),
    );
    expect(window.location.search).toContain("auswahl=1");
    const sheet = await screen.findByRole("dialog");
    // Gegenüberstellung der beiden Stellen; in der Lizenzverwaltung führen die Links dorthin
    expect(
      within(sheet).getByRole("link", { name: "ST-012 Sachbearbeitung" }).getAttribute("href"),
    ).toBe("/m365/lizenzverwaltung/stellen?auswahl=112");
    // Bei zwei Stellen ist mit einer Karte alles gesagt
    const keep = within(sheet).getByRole("radio", { name: /^ST-011 behalten/ });
    expect(keep.closest("label")).toHaveTextContent("ST-012 geht darin auf und wird gelöscht.");
    fireEvent.click(keep);
    expect(within(sheet).queryByLabelText("Welche Stelle geht darin auf?")).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Zusammenführen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("ST-012 in ST-011 zusammenführen?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Zusammenführen" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/zusammenfuehren"))?.body).toEqual({
        keep_id: 11,
        merge_id: 12,
      }),
    );
    expect(await screen.findByText("ST-012 ist in ST-011 zusammengeführt.")).toBeTruthy();
  });

  it("setzt die Abteilung und merkt die Kostenstelle", async () => {
    const calls = stubFetch({
      ...ROUTES,
      "POST /api/stellenplan/reviews/2/abteilung": { ...COST, status: "erledigt" },
    });
    window.history.replaceState(null, "", "/bestand/stellen/zusammenfuehrung?auswahl=2");
    render(<MergeReviewPage area="IT-Bestand" />);
    const sheet = await screen.findByRole("dialog");
    expect(
      within(sheet).getByRole("link", { name: "ST-013 Sachbearbeitung" }).getAttribute("href"),
    ).toBe("/bestand/stellen/13");
    fireEvent.click(within(sheet).getByRole("radio", { name: /^Abteilung setzen/ }));
    fireEvent.change(within(sheet).getByLabelText("Abteilung"), { target: { value: "4" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Abteilung setzen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("„Kasse Nord“ als „Kasse“");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abteilung setzen" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/abteilung"))?.body).toEqual({
        department_id: 4,
        remember: true,
      }),
    );
  });

  it("lässt mehrere Vorgänge mit Grund bewusst so", async () => {
    const calls = stubFetch({
      ...ROUTES,
      "POST /api/stellenplan/reviews/bulk/preview": {
        total: 2,
        affected: 2,
        groups: [{ kind: "aendern", count: 2, reason: "" }],
        samples: [],
      },
      "POST /api/stellenplan/reviews/bulk/apply": { affected: 2, unchanged: 0, skipped: 0 },
    });
    render(<MergeReviewPage area="IT-Bestand" />);
    await screen.findByRole("table", { name: "Vorgänge" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    fireEvent.click(within(bar).getByRole("button", { name: "Bewusst so lassen" }));
    const form = within(screen.getByRole("dialog", { name: "Bewusst so lassen: 2 Vorgänge" }));
    // Die Vorschau steht sofort da, der Knopf braucht noch den Grund
    const keep = await form.findByRole("button", { name: "2 Vorgänge so lassen" });
    expect(keep).toBeDisabled();
    fireEvent.change(form.getByLabelText(/Grund/), { target: { value: "Später klären" } });
    expect(keep).toBeEnabled();
    fireEvent.click(keep);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toEqual({
        ids: [1, 2],
        action: "lassen",
        reason: "Später klären",
      }),
    );
  });

  it("ordnet ausgewählte Kostenstellen einer Abteilung zu", async () => {
    const calls = stubFetch({
      ...ROUTES,
      "POST /api/stellenplan/reviews/bulk/preview": {
        total: 2,
        affected: 1,
        groups: [
          { kind: "aendern", count: 1, reason: "" },
          { kind: "nicht_moeglich", count: 1, reason: "betrifft keine Kostenstelle" },
        ],
        samples: [],
      },
      "POST /api/stellenplan/reviews/bulk/apply": { affected: 1, unchanged: 0, skipped: 1 },
    });
    render(<MergeReviewPage area="IT-Bestand" />);
    await screen.findByRole("table", { name: "Vorgänge" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    fireEvent.click(within(bar).getByRole("button", { name: "Abteilung zuordnen" }));
    const form = within(screen.getByRole("dialog", { name: "Abteilung zuordnen: 2 Vorgänge" }));
    expect(form.getByRole("button", { name: "zuordnen" })).toBeDisabled();
    fireEvent.change(form.getByLabelText(/Abteilung/), {
      target: { value: "4" },
    });
    expect(await form.findByText(/betrifft keine Kostenstelle/)).toBeTruthy();
    fireEvent.click(form.getByRole("button", { name: "1 Vorgang zuordnen" }));
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toEqual({
        ids: [1, 2],
        action: "abteilung",
        department_id: 4,
        remember: true,
      }),
    );
  });

  it("sucht doppelte Stellen und meldet neue Vorgänge", async () => {
    const calls = stubFetch({
      "GET /api/stellenplan/reviews": { items: [], open_counts: {} },
      "GET /api/stellenplan/reviews/departments": [],
      "POST /api/stellenplan/reviews/doppelte": { created: 2 },
    });
    render(<MergeReviewPage area="Lizenzverwaltung" />);
    fireEvent.click(await screen.findByRole("button", { name: "Doppelte Stellen suchen" }));
    expect(await screen.findByText(/2 neue Vorgänge „Doppelte Stelle“/)).toBeTruthy();
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/doppelte"))).toBe(
      true,
    );
    await waitFor(() =>
      expect(calls.filter((call) => call.url.includes("/reviews?")).length).toBeGreaterThan(1),
    );
  });
});
