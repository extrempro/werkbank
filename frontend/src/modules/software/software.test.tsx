import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { areasFor } from "../../navigation";
import {
  parseKeywords,
  parseSoftwarePath,
  softwarePath,
  usagePercent,
  usageText,
  type Software,
  type SoftwareSummary,
} from "./api";
import { SoftwareDetailPage } from "./SoftwareDetailPage";
import { matchesView, SoftwarePage } from "./SoftwarePage";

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

const summary: SoftwareSummary = {
  id: 4,
  name: "Zeiterfassung Plus",
  description: "",
  kind: "cloud",
  status: "betrieb",
  is_package: false,
  partner_name: "Firma A Software GmbH",
  components: 0,
  quotas: 1,
  assigned: 118,
  quantity: 120,
  model: "person",
  acquisition: "abo",
  budget_link: "vertrag",
  budget_title: "Wartung Zeiterfassung",
  contract_ends_on: "2027-12-31",
  notice_deadline: null,
  groups: 2,
  group_purposes: ["lizenz", "sso"],
  mismatches: 3,
  responsible: [],
  retired_on: null,
  created_at: "2026-12-01T10:00:00Z",
};

const software: Software = {
  id: 4,
  name: "Kreativ-Suite",
  description: "",
  kind: "cloud",
  version: "",
  status: "betrieb",
  is_package: true,
  partner: { id: 1, name: "Firma C Media AG" },
  keywords: ["Kreativ"],
  vault_url: "",
  customer_number: "",
  note: "",
  entra_app_id: "",
  budget: { link: null, contract: null, item: null },
  components: [
    { id: 7, name: "Layout", keywords: ["Satz"], quota_ids: [2], active: true, tickets: 2 },
    { id: 8, name: "Web-Baukasten", keywords: [], quota_ids: [], active: false, tickets: 0 },
  ],
  quotas: [
    {
      id: 2,
      name: "Alle Apps",
      model: "person",
      acquisition: "abo",
      quantity: 10,
      price_cents: 114_000,
      effective_price_cents: 114_000,
      price_from_contract: false,
      valid_until: null,
      note: "",
      assigned: 9,
    },
  ],
  contacts: [],
  counts: { tickets: 5, open_tickets: 1, doku: 0, projects: 0, evidence: 0, groups: 1 },
  retired_on: null,
  retired_by_oid: "",
  retired_by_name: "",
  replaced_by: null,
  users_cleared_at: null,
  users_cleared_count: null,
  can_manage: true,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

describe("Hilfen", () => {
  it("liest Pfade und Stichwörter", () => {
    expect(softwarePath(4)).toBe("/bestand/software/4");
    expect(parseSoftwarePath("/bestand/software/4")).toEqual({ id: 4, tab: "uebersicht" });
    expect(parseSoftwarePath("/bestand/software/4/uebersicht")).toBeNull();
    expect(parseSoftwarePath("/bestand/software/x")).toBeNull();
    expect(parseKeywords("Satz, satz, , Druckvorlage ")).toEqual(["Satz", "Druckvorlage"]);
    expect(usageText(118, 120)).toBe("118 von 120");
    expect(usageText(3, null)).toBe("3 eingetragen");
    expect(usagePercent(118, 120)).toBe(98);
    expect(usagePercent(1, null)).toBeNull();
  });

  it("filtert die Ansichten", () => {
    expect(matchesView(summary, "abgleich")).toBe(true);
    expect(matchesView(summary, "fast_voll")).toBe(true);
    expect(matchesView(summary, "ohne_budget")).toBe(false);
    expect(matchesView({ ...summary, status: "ausser_betrieb" }, "aktiv")).toBe(false);
  });

  it("zeigt im IT-Bestand nur die Software, wenn nur Software-Rechte da sind", () => {
    const area = areasFor(["Software.Reader"]).find((entry) => entry.id === "bestand");
    expect(area?.home).toBe("/bestand/software");
    expect(area?.groups.flatMap((group) => group.items.map((item) => item.path))).toEqual([
      "/bestand/software",
    ]);
    const both = areasFor(["Software.Reader", "Bestand.Reader"]).find((e) => e.id === "bestand");
    expect(both?.home).toBe("/bestand/hardware");
    const hardwareOnly = areasFor(["Bestand.Reader"]).find((e) => e.id === "bestand");
    expect(
      hardwareOnly?.groups.flatMap((g) => g.items.map((i) => i.path)).includes("/bestand/software"),
    ).toBe(false);
  });
});

describe("Liste", () => {
  it("zeigt Lizenzen, Budget und Abgleich, die Zeile führt zur Software", async () => {
    stubFetch({ "GET /api/software": [summary] });
    render(<SoftwarePage roles={["Software.Reader"]} />);
    const row = (await screen.findByRole("link", { name: "Zeiterfassung Plus" })).closest("tr")!;
    expect(within(row).getByText("118 von 120")).toBeTruthy();
    expect(within(row).getByText("Wartung Zeiterfassung")).toBeTruthy();
    expect(within(row).getByText("3 Abweichungen")).toBeTruthy();
    expect(row.getAttribute("data-href") ?? row.className).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Software hinzufügen" })).toBeNull();
  });

  it("legt Software an (nur mit Verwalten)", async () => {
    const calls = stubFetch({
      "GET /api/software": [],
      "GET /api/software/choices/partners": [],
      "POST /api/software": { ...software, id: 9 },
    });
    render(<SoftwarePage roles={["Software.Reader", "Software.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Software hinzufügen" }));
    fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));
    expect(
      await screen.findByText("Trag einen Namen ein.", { selector: ".field-error" }),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Kreativ-Suite" } });
    fireEvent.click(screen.getByLabelText(/Paket/));
    fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ name: "Kreativ-Suite", is_package: true });
  });
});

describe("Detail", () => {
  it("zeigt Kontingente und Bestandteile eines Pakets", async () => {
    stubFetch({ "GET /api/software/4": software });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Manager"]} />);
    expect(await screen.findByRole("heading", { name: "Kreativ-Suite", level: 1 })).toBeTruthy();
    const quotas = screen.getByRole("region", { name: "Liste der Kontingente" });
    expect(within(quotas).getByText("9 von 10")).toBeTruthy();
    const parts = screen.getByRole("region", { name: "Liste der Bestandteile" });
    expect(within(parts).getByText("nicht mehr genutzt")).toBeTruthy();
    expect(screen.getByText("nicht verknüpft")).toBeTruthy();
  });

  it("verknüpft mit einem Vertrag", async () => {
    const contract = {
      id: 11,
      title: "Kreativ-Suite Team",
      number: "V-1",
      partner_id: 1,
      partner_name: "Firma C Media AG",
      interval: "jaehrlich",
      yearly_net_cents: 2_148_000,
      yearly_gross_cents: 2_556_120,
      starts_on: "2026-06-01",
      ends_on: "2027-05-31",
      term_end: "2027-05-31",
      notice_deadline: "2027-05-01",
      notice_months: 1,
      renewal_months: 12,
      cancelled_to: null,
    };
    const calls = stubFetch({
      "GET /api/software/4": software,
      "GET /api/software/choices/budget": { contracts: [contract], items: [] },
      "PUT /api/software/4/budget": {
        ...software,
        budget: { link: "vertrag", contract, item: null },
      },
    });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Verknüpfen" }));
    const dialog = screen.getByRole("dialog", { name: "Mit dem IT-Budget verknüpfen" });
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Kreativ-Suite Team/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("01.05.2027")).toBeTruthy();
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.body).toEqual({ link: "vertrag", contract_id: 11, budget_item_id: null });
  });

  it("zeigt Lesern keine Knöpfe zum Ändern", async () => {
    stubFetch({ "GET /api/software/4": { ...software, can_manage: false } });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Reader"]} />);
    await screen.findByRole("heading", { name: "Kreativ-Suite", level: 1 });
    expect(screen.queryByRole("button", { name: "Kontingent hinzufügen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
  });
});
