import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountsPage } from "./AccountsPage";
import type { Account, AccountKind, AccountList } from "./accountsApi";
import { LicensingSettingsPage } from "./SettingsPage";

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

const KINDS: AccountKind[] = [
  { id: 1, name: "Person ohne Stelle", patterns: [], sort: 10, used: 0 },
  { id: 2, name: "Testkonto", patterns: ["test*"], sort: 20, used: 1 },
  { id: 3, name: "Dienstkonto", patterns: ["svc*"], sort: 30, used: 0 },
];

function account(id: number, overrides: Partial<Account> = {}): Account {
  return {
    id,
    oid: `o-${id}`,
    name: `Konto ${id}`,
    upn: `konto${id}@example.com`,
    mail: "",
    enabled: true,
    first_seen: "2026-12-01T08:00:00Z",
    status: "offen",
    packages: [],
    kind_id: null,
    kind_name: "",
    reason: "",
    responsible: null,
    responsible_oid: null,
    responsible_name: "",
    recheck_on: null,
    license_wanted: false,
    license_package_id: null,
    license_package_name: "",
    license_issue: "",
    classified_at: null,
    classified_by: "",
    classified_by_oid: null,
    suggestion: null,
    ...overrides,
  };
}

const LIST: AccountList = {
  fetched_at: "2026-12-09T08:00:00Z",
  can_edit: true,
  counts: { offen: 1, faellig: 0, lizenz: 1, eingeordnet: 1 },
  kinds: KINDS,
  packages: [
    { id: 7, name: "E3 full" },
    { id: 8, name: "E3 limited" },
  ],
  items: [
    account(1, {
      name: "Scanner",
      upn: "svc-scan@example.com",
      packages: ["E3 full"],
      suggestion: { kind_id: 3, kind_name: "Dienstkonto" },
    }),
    account(2, {
      name: "Test Konto",
      status: "eingeordnet",
      kind_id: 2,
      kind_name: "Testkonto",
      reason: "Für Updates",
      responsible_oid: "o-ina",
      responsible_name: "Ina Beispiel",
    }),
    account(3, {
      name: "Schulung",
      status: "lizenz",
      kind_id: 2,
      kind_name: "Testkonto",
      reason: "Für Kurse",
      license_wanted: true,
      license_issue: "paket_offen",
    }),
  ],
};

const PLACE = { id: 12, number: "ST-012", name: "Betrieb", person: "Zoe Muster", oid: null };
const REF = { id: 12, label: "ST-012 Betrieb", person: "", oid: null, link: "/bestand/stellen/12" };

describe("Konten ohne Stelle", () => {
  it("zeigt die zuständige Stelle mit Link und nennt sie unbesetzt", async () => {
    const item = {
      ...LIST.items[1],
      responsible_oid: null,
      responsible_name: "",
      responsible: REF,
    };
    stubFetch({
      "GET /api/licensing/accounts": { ...LIST, items: [item] },
      "GET /api/licensing/accounts/2/events": [],
    });
    window.history.replaceState(null, "", "/?auswahl=2");
    render(<AccountsPage />);
    const sheet = within(await screen.findByRole("dialog", { name: /Test Konto/ }));
    expect(sheet.getByText("unbesetzt")).toBeTruthy();
    expect(sheet.getByRole("link", { name: "ST-012 Betrieb" }).getAttribute("href")).toBe(
      "/bestand/stellen/12",
    );
    const table = within(screen.getByRole("table", { name: "Konten ohne Stelle", hidden: true }));
    expect(table.queryByRole("link", { name: "ST-012 Betrieb", hidden: true })).toBeNull();
  });

  it("behält die bisherige Person, bis eine Stelle gewählt oder sie entfernt wird", async () => {
    const calls = stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/2/events": [],
      "GET /api/licensing/accounts/choices/positions": [PLACE],
      "PUT /api/licensing/accounts/2": LIST.items[1],
    });
    window.history.replaceState(null, "", "/?auswahl=2");
    render(<AccountsPage />);
    const sheet = within(await screen.findByRole("dialog", { name: /Test Konto/ }));
    const puts = () => calls.filter((call) => call.method === "PUT").map((call) => call.body);
    const edit = async () =>
      fireEvent.click(await sheet.findByRole("button", { name: "Einordnung ändern" }));
    await edit();
    expect(sheet.getByText(/Bisher eingetragen: Ina Beispiel/)).toBeTruthy();
    fireEvent.click(sheet.getByRole("button", { name: "Bisherigen Eintrag entfernen" }));
    expect(sheet.queryByText(/Bisher eingetragen/)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Verwerfen" }));
    await edit();
    expect(sheet.getByText(/Bisher eingetragen: Ina Beispiel/)).toBeTruthy();
    fireEvent.change(sheet.getByRole("combobox", { name: /^Zuständige Stelle/ }), {
      target: { value: "betrieb" },
    });
    fireEvent.click(await sheet.findByRole("option", { name: /ST-012 Betrieb/ }));
    expect(sheet.queryByText(/Bisher eingetragen/)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Einordnung speichern" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ responsible_position_id: 12, responsible_oid: null });
  });

  it("zeigt Liste, Vorschlag und öffnet das Fenster über die ganze Zeile", async () => {
    stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/1/events": [],
    });
    render(<AccountsPage />);
    const table = await screen.findByRole("table", { name: "Konten ohne Stelle" });
    expect(within(table).getByText("Vorschlag: Dienstkonto")).toBeTruthy();
    expect(within(table).getByText("Ina Beispiel")).toBeTruthy();
    expect(screen.getByText("3 Konten")).toBeTruthy();
    const row = within(table).getByText("svc-scan@example.com").closest("tr");
    expect(row?.className).toContain("row-link");
    fireEvent.click(row as HTMLElement);
    const sheet = await screen.findByRole("dialog", { name: "Konto ohne Stelle: Scanner" });
    // Vorschlag ist vorbelegt
    expect((within(sheet).getByLabelText(/^Art/) as HTMLSelectElement).value).toBe("3");
    expect(within(sheet).getByRole("button", { name: "Einordnen" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(window.location.search).toContain("auswahl=1");
  });

  it("ordnet ein Konto mit Grund ein", async () => {
    const calls = stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/1/events": [],
      "GET /api/licensing/accounts/3/events": [],
      "PUT /api/licensing/accounts/1": LIST.items[0],
    });
    window.history.replaceState(null, "", "/?auswahl=1");
    render(<AccountsPage />);
    const sheet = await screen.findByRole("dialog", { name: "Konto ohne Stelle: Scanner" });
    fireEvent.change(within(sheet).getByLabelText(/^Grund/), {
      target: { value: "Scanner im Flur" },
    });
    fireEvent.change(within(sheet).getByLabelText(/^Gewollte Lizenz/), {
      target: { value: "7" },
    });
    expect(within(sheet).getByText(/zählt als geplant für E3 full/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Einordnen" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.body).toEqual({
      kind_id: 3,
      reason: "Scanner im Flur",
      responsible_position_id: null,
      responsible_oid: null,
      recheck_on: null,
      license_package_id: 7,
      seen: null,
    });
    // Weiter zum nächsten Konto, ohne nach den gespeicherten Eingaben zu fragen
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Scanner/ })).toBeNull());
    expect(screen.getByRole("dialog", { name: /^Konto ohne Stelle/ })).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("fragt vor dem Schließen und Blättern, wenn etwas eingetragen ist", async () => {
    stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/1/events": [],
      "GET /api/licensing/accounts/3/events": [],
    });
    window.history.replaceState(null, "", "/?auswahl=1");
    render(<AccountsPage />);
    const name = { name: "Konto ohne Stelle: Scanner" };
    const sheet = within(await screen.findByRole("dialog", name));
    fireEvent.change(sheet.getByLabelText(/^Grund/), { target: { value: "Scanner im Flur" } });
    fireEvent.click(sheet.getByRole("button", { name: "Nächste" }));
    let ask = within(await screen.findByRole("alertdialog", { name: "Eingaben verwerfen?" }));
    fireEvent.click(ask.getByRole("button", { name: "Abbrechen" }));
    expect((sheet.getByLabelText(/^Grund/) as HTMLInputElement).value).toBe("Scanner im Flur");
    fireEvent.keyDown(document, { key: "Escape" });
    ask = within(await screen.findByRole("alertdialog", { name: "Eingaben verwerfen?" }));
    fireEvent.click(ask.getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(screen.queryByRole("dialog", name)).toBeNull());
  });

  it("schließt ohne Rückfrage, solange nichts geändert ist", async () => {
    stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/1/events": [],
    });
    window.history.replaceState(null, "", "/?auswahl=1");
    render(<AccountsPage />);
    await screen.findByRole("dialog", { name: "Konto ohne Stelle: Scanner" });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("zeigt den neuen Stand, wenn jemand anders schneller war", async () => {
    const calls = stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/2/events": [],
    });
    const plain = fetch;
    const detail = "Die Einordnung wurde inzwischen geändert.";
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? Promise.resolve(new Response(JSON.stringify({ detail }), { status: 409 }))
        : plain(url, init),
    );
    window.history.replaceState(null, "", "/?auswahl=2");
    render(<AccountsPage />);
    const sheet = within(
      await screen.findByRole("dialog", { name: "Konto ohne Stelle: Test Konto" }),
    );
    fireEvent.click(sheet.getByRole("button", { name: "Einordnung ändern" }));
    fireEvent.change(sheet.getByLabelText(/^Grund/), { target: { value: "anders" } });
    fireEvent.click(sheet.getByRole("button", { name: "Einordnung speichern" }));
    expect(await screen.findByText(detail)).toBeTruthy();
    const loads = () => calls.filter((call) => call.url === "/api/licensing/accounts").length;
    await waitFor(() => expect(loads()).toBe(2));
  });

  it("schickt bei mehreren Konten den gesehenen Stand mit", async () => {
    const preview = {
      total: 1,
      affected: 0,
      groups: [{ kind: "nicht_moeglich", count: 1, reason: "inzwischen geändert" }],
      samples: [],
    };
    const calls = stubFetch({
      "GET /api/licensing/accounts": {
        ...LIST,
        items: [{ ...LIST.items[1], classified_at: "2026-12-01T08:00:00.123456Z" }],
      },
      "POST /api/licensing/accounts/bulk/preview": preview,
    });
    render(<AccountsPage />);
    const table = await screen.findByRole("table", { name: "Konten ohne Stelle" });
    fireEvent.click(within(table).getAllByRole("checkbox")[1] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Einordnen" }));
    const form = within(screen.getByRole("dialog", { name: "1 Konto einordnen" }));
    fireEvent.change(form.getByLabelText(/^Grund/), { target: { value: "Sammlung" } });
    expect(await form.findByText(/inzwischen geändert/)).toBeTruthy();
    expect(form.getByText("Dabei ändert sich nichts.")).toBeTruthy();
    expect(form.getByRole("button", { name: "einordnen" })).toBeDisabled();
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toMatchObject({ ids: [2], seen: { "2": "2026-12-01T08:00:00.123456Z" } });
    // Die veraltete Liste lädt im Hintergrund neu
    const loads = () => calls.filter((call) => call.url === "/api/licensing/accounts").length;
    await waitFor(() => expect(loads()).toBe(2));
  });

  it("verlangt ein Paket, wenn bisher nur „Lizenz gewollt“ vermerkt ist", async () => {
    stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/3/events": [],
    });
    window.history.replaceState(null, "", "/?auswahl=3");
    render(<AccountsPage accountsOnly />);
    const sheet = await screen.findByRole("dialog", { name: "Konto ohne Stelle: Schulung" });
    expect(within(sheet).getByText(/noch kein Paket gewählt/)).toBeTruthy();
    const save = within(sheet).getByRole("button", { name: "Einordnung speichern" });
    expect(save).toHaveProperty("disabled", true);
    fireEvent.change(within(sheet).getByLabelText(/^Gewollte Lizenz/), { target: { value: "" } });
    expect(save).toHaveProperty("disabled", false);
    expect(screen.getByText(/siehst du hier nur die Konten ohne Stelle/)).toBeTruthy();
  });

  it("zeigt bei eingeordneten zuerst das Ergebnis, die Maske erst auf Wunsch", async () => {
    stubFetch({
      "GET /api/licensing/accounts": LIST,
      "GET /api/licensing/accounts/2/events": [],
    });
    window.history.replaceState(null, "", "/?auswahl=2");
    render(<AccountsPage />);
    const sheet = within(
      await screen.findByRole("dialog", { name: "Konto ohne Stelle: Test Konto" }),
    );
    const result = within(sheet.getByRole("region", { name: "Einordnung" }));
    expect(result.getByText("Für Updates")).toBeTruthy();
    expect(sheet.getByRole("button", { name: "Einordnung aufheben" })).toBeTruthy();
    expect(sheet.queryByLabelText(/^Art/)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Einordnung ändern" }));
    expect((sheet.getByLabelText(/^Grund/) as HTMLInputElement).value).toBe("Für Updates");
    expect(document.activeElement).toBe(sheet.getByLabelText(/^Art/));
    // Verworfenes kommt beim nächsten Ändern nicht wieder
    fireEvent.change(sheet.getByLabelText(/^Grund/), { target: { value: "VERWORFEN" } });
    fireEvent.change(sheet.getByLabelText(/^Art/), { target: { value: "3" } });
    fireEvent.click(sheet.getByRole("button", { name: "Verwerfen" }));
    expect(sheet.queryByLabelText(/^Art/)).toBeNull();
    const change = sheet.getByRole("button", { name: "Einordnung ändern" });
    expect(document.activeElement).toBe(change);
    fireEvent.click(change);
    expect((sheet.getByLabelText(/^Grund/) as HTMLInputElement).value).toBe("Für Updates");
    expect((sheet.getByLabelText(/^Art/) as HTMLSelectElement).value).toBe("2");
  });

  it("ordnet mehrere Konten im Fenster ein, nach der Vorschau", async () => {
    const calls = stubFetch({
      "GET /api/licensing/accounts": LIST,
      "POST /api/licensing/accounts/bulk/preview": {
        total: 3,
        affected: 2,
        groups: [
          { kind: "aendern", count: 2, reason: "" },
          { kind: "nicht_moeglich", count: 1, reason: "kein Vorschlag" },
        ],
        samples: [],
      },
      "GET /api/licensing/accounts/choices/positions": [PLACE],
      "POST /api/licensing/accounts/bulk/apply": { affected: 2, unchanged: 0, skipped: 1 },
    });
    render(<AccountsPage />);
    await screen.findByRole("table", { name: "Konten ohne Stelle" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Einordnen" }));
    const form = within(screen.getByRole("dialog", { name: "3 Konten einordnen" }));
    expect(await form.findByRole("button", { name: "2 Konten einordnen" })).toBeDisabled();
    fireEvent.change(form.getByLabelText(/^Grund/), { target: { value: "Nach Muster" } });
    fireEvent.change(form.getByLabelText(/^Erneut prüfen am/), { target: { value: "2027-06-01" } });
    fireEvent.change(form.getByRole("combobox", { name: /^Zuständige Stelle/ }), {
      target: { value: "betrieb" },
    });
    fireEvent.click(await form.findByRole("option", { name: /ST-012 Betrieb/ }));
    expect(form.getByText(/kein Vorschlag/)).toBeTruthy();
    // Nach einer Änderung erst wieder, wenn die neue Vorschau da ist
    expect(form.getByRole("button", { name: "einordnen" })).toBeDisabled();
    fireEvent.click(await form.findByRole("button", { name: "2 Konten einordnen" }));
    await screen.findByText("2 Konten eingeordnet, 1 übersprungen.");
    expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toMatchObject({
      ids: [1, 3, 2],
      kind_id: null,
      reason: "Nach Muster",
      license_package_id: null,
      responsible_position_id: 12,
      recheck_on: "2027-06-01",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("filtert nach Stand und zeigt Lesern keine Auswahl", async () => {
    stubFetch({ "GET /api/licensing/accounts": { ...LIST, can_edit: false } });
    render(<AccountsPage />);
    const table = await screen.findByRole("table", { name: "Konten ohne Stelle" });
    expect(within(table).queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Aus Entra neu lesen" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Stand"), { target: { value: "eingeordnet" } });
    expect(screen.getByText("1 von 3 Konten")).toBeTruthy();
  });
});

describe("Einstellungen der Lizenzverwaltung", () => {
  it("listet Arten, sperrt Löschen vergebener und legt eine neue an", async () => {
    const calls = stubFetch({
      "GET /api/licensing/accounts/kinds": KINDS,
      "POST /api/licensing/accounts/kinds": [
        ...KINDS,
        { id: 4, name: "Schulung", patterns: ["schulung*"], sort: 40, used: 0 },
      ],
    });
    render(<LicensingSettingsPage />);
    const table = await screen.findByRole("table", { name: "Arten für Konten ohne Stelle" });
    expect(within(table).getByText("test*")).toBeTruthy();
    expect(within(table).getByRole("button", { name: "Art Testkonto löschen" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByRole("link", { name: /Konten ohne Stelle/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Art anlegen" }));
    const form = within(await screen.findByRole("dialog", { name: "Art anlegen" }));
    fireEvent.click(form.getByRole("button", { name: "Art anlegen" }));
    expect(form.getAllByText(/Trag einen Namen ein/).length).toBeGreaterThan(0);
    fireEvent.change(form.getByLabelText(/^Name(?!nsmuster)/), { target: { value: "Schulung" } });
    fireEvent.change(form.getByLabelText(/^Namensmuster/), {
      target: { value: "schulung*, kurs-*" },
    });
    fireEvent.click(form.getByRole("button", { name: "Art anlegen" }));
    await screen.findByText("Die Art „Schulung“ ist angelegt.");
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toEqual({ name: "Schulung", patterns: ["schulung*", "kurs-*"], sort: 40 });
  });
});
