import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NinjaSettings } from "../../pages/NinjaSettings";
import { casePath, ninjaFactRows, parseCasePath, parseHardwarePath, type Case } from "./api";
import { CasesPage } from "./CasesPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** Seite mit geöffnetem Fenster (Auswahl in der Adresse). */
function openAt(id: number, roles: string[]) {
  window.history.replaceState(null, "", `/bestand/vorgaenge?auswahl=${id}`);
  return render(<CasesPage caseId={null} roles={roles} />);
}

/** Entscheidung im Bestätigungsdialog ausführen. */
async function confirmDecision(action: string) {
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: action }));
}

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

const newCase: Case = {
  id: 3,
  number: "V-003",
  kind: "neu",
  kind_label: "Neu in NinjaOne",
  status: "neu",
  title: "Neues Gerät in NinjaOne: Notebook NB-0163",
  created_at: "2026-11-20T10:00:00Z",
  assignee: null,
  facts: {
    ninja_id: 42,
    hostname: "NB-0163",
    serial: "5CG4012QWE",
    kind: "Notebook",
    maker: "Hersteller A",
    model: "Notebook 14 G10",
    os: "Windows 11 Pro",
    ip: ["192.0.2.41"],
    ram_gb: 16,
  },
  decision: "",
  decision_label: "",
  closed_at: null,
  hardware: null,
  hint: {
    id: 7,
    name: "Altes Notebook",
    label: "NB-0163",
    hostname: "NB-0163",
    serial: "ALT",
    status: "aktiv",
  },
  events: [
    {
      occurred_at: "2026-11-20T10:00:00Z",
      who: "Werkbank (Abgleich)",
      text: "Beim Abgleich gefunden",
    },
  ],
};

const routes = {
  "GET /api/inventory/cases": { cases: [newCase], open: 1, total: 1 },
  "GET /api/inventory/cases/3": newCase,
  "GET /api/inventory/ninjaone/status": {
    enabled: true,
    interval_minutes: 30,
    last_run: {
      started_at: "2026-11-20T10:00:00Z",
      finished_at: "2026-11-20T10:00:05Z",
      status: "ok",
      devices: 12,
      updated: 1,
      new_cases: 1,
      missing_cases: 0,
      error: "",
    },
    next_run_at: null,
  },
  "GET /api/inventory/assignees": {
    positions: [{ id: 4, number: "ST-004", name: "Einkauf", person_name: "Alex Beispiel" }],
    workplaces: [],
  },
  "GET /api/inventory/locations": { cities: [] },
  "GET /api/inventory/hardware": { items: [], total: 0, kinds: [] },
  "GET /api/inventory/lookup": {
    items: [{ id: 4, label: "ST-004 Einkauf", detail: "Alex Beispiel" }],
    total: 1,
  },
};

describe("Vorgänge: Hilfsfunktionen", () => {
  it("baut und liest Pfade", () => {
    expect(casePath(3)).toBe("/bestand/vorgaenge?auswahl=3");
    expect(parseCasePath("/bestand/vorgaenge")).toEqual({ id: null });
    expect(parseCasePath("/bestand/vorgaenge/3")).toEqual({ id: 3 });
    expect(parseCasePath("/bestand/vorgaenge/x")).toBeNull();
    expect(parseHardwarePath("/bestand/hardware/7/technik")).toEqual({ id: 7, tab: "technik" });
  });

  it("zeigt nur gefüllte Kenndaten", () => {
    const rows = ninjaFactRows({ hostname: "NB-1", ip: [], ram_gb: null, maker: "A", model: "" });
    expect(rows).toEqual([
      { label: "Hostname", value: "NB-1", mono: true },
      { label: "Hersteller und Modell", value: "A", mono: false },
    ]);
  });

  it("lässt am Gerät weg, was schon im Kopf steht oder doppelt wäre", () => {
    const facts = {
      hostname: "NB-1",
      serial: "SN-1",
      maker: "A",
      model: "M",
      name: "Gerät 1",
      kind: "Windows-Laptop",
      role: "Windows-Laptop",
      os: "Windows 11",
      last_seen: "2026-12-01T08:00:00Z",
    };
    expect(ninjaFactRows(facts, { onDevice: true }).map((row) => row.label)).toEqual([
      "Hostname",
      "Betriebssystem",
      "Geräterolle",
    ]);
    // Weicht der Typ von der Rolle ab, bleibt er stehen
    const other = ninjaFactRows({ ...facts, kind: "Server" }, { onDevice: true });
    expect(other.map((row) => row.label)).toContain("Typ laut NinjaOne");
    // In Vorgängen bleibt alles
    expect(ninjaFactRows(facts).map((row) => row.label)).toContain("Seriennummer");
  });
});

describe("Vorgänge: Seite", () => {
  it("zeigt Liste, Hinweis und Kenndaten für Lesende ohne Entscheidung", async () => {
    stubFetch(routes);
    openAt(3, ["Bestand.Reader"]);
    const sheet = await screen.findByRole("dialog", { name: `Vorgang V-003: ${newCase.title}` });
    expect(within(sheet).getByRole("heading", { name: newCase.title })).toBeTruthy();
    expect(within(sheet).getByText("1 von 1")).toBeTruthy();
    expect(screen.getByText("Möglicherweise dasselbe Gerät.")).toBeTruthy();
    expect(within(sheet).getByRole("region", { name: "Verlauf" })).toHaveTextContent(
      "Beim Abgleich gefunden",
    );
    expect(screen.getByText("192.0.2.41")).toBeTruthy();
    expect(await screen.findByText(/12 Geräte, 1 neu, 0 fehlen/)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("ordnet ein neues Gerät einer Stelle zu", async () => {
    const calls = stubFetch({
      ...routes,
      "POST /api/inventory/cases/3/decide": {
        ...newCase,
        status: "fertig",
        decision: "stelle",
        decision_label: "Einer Stelle zugeordnet",
      },
    });
    openAt(3, ["Bestand.Editor"]);
    // Jede Möglichkeit erklärt sich auf ihrer Karte; vorgewählt ist nichts
    fireEvent.click(await screen.findByRole("radio", { name: /^Einer Stelle zuordnen/ }));
    expect(screen.getByText(/Das Gerät gehört dann zur Stelle/)).toBeTruthy();
    expect(screen.getByText(/Nicht zugeordnet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zuordnen" }));
    expect(await screen.findByText("Bitte wähle eine Stelle.")).toBeTruthy();
    // Die Stelle wird gesucht: Der Server liefert die Treffer.
    fireEvent.change(await screen.findByRole("combobox", { name: /^Stelle/ }), {
      target: { value: "einkauf" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /ST-004 Einkauf/ }));
    expect(screen.getByRole("button", { name: "Stelle ändern: ST-004 Einkauf" })).toBeTruthy();
    expect(calls.some((call) => call.url.includes("/lookup?kind=position"))).toBe(true);
    // Eine Zuordnung lässt sich ändern: keine Rückfrage
    fireEvent.click(screen.getByRole("button", { name: "Zuordnen" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await vi.waitFor(() => expect(calls.some((call) => call.url.endsWith("/decide"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toEqual({
      decision: "stelle",
      position_id: 4,
    });
    expect(await screen.findByText("V-003 abgeschlossen: Einer Stelle zugeordnet.")).toBeTruthy();
    // Kein weiterer Vorgang in der Liste: das Fenster schließt
    await vi.waitFor(() => expect(window.location.search).toBe(""));
  });
});

describe("Vorgänge: Liste", () => {
  it("grenzt nach Art ein", async () => {
    const calls = stubFetch(routes);
    render(<CasesPage caseId={null} roles={["Bestand.Reader"]} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Art" }), {
      target: { value: "rueckgabe" },
    });
    await vi.waitFor(() =>
      expect(calls.some((call) => call.url.includes("kind=rueckgabe"))).toBe(true),
    );
  });

  it("leitet alte Adressen auf das Fenster um", async () => {
    stubFetch(routes);
    window.history.replaceState(null, "", "/bestand/vorgaenge/3");
    render(<CasesPage caseId={3} roles={["Bestand.Reader"]} />);
    await vi.waitFor(() =>
      expect(window.location.pathname + window.location.search).toBe(
        "/bestand/vorgaenge?auswahl=3",
      ),
    );
    expect(await screen.findByRole("dialog", { name: /^Vorgang V-003/ })).toBeTruthy();
  });

  it("zeigt die Vorgänge als Tabelle und öffnet einen Vorgang per Klick auf die Zeile", async () => {
    stubFetch(routes);
    window.history.replaceState(null, "", "/bestand/vorgaenge");
    render(<CasesPage caseId={null} roles={["Bestand.Reader"]} />);
    const table = await screen.findByRole("table", { name: "Vorgänge" });
    expect(screen.getByRole("columnheader", { name: "Bearbeitet von" })).toBeTruthy();
    const link = screen.getByRole("link", { name: newCase.title });
    expect(link).toHaveAttribute("href", "/bestand/vorgaenge?auswahl=3");
    fireEvent.click(table.querySelector("tbody td") as HTMLElement);
    expect(window.location.search).toBe("?auswahl=3");
    expect(await screen.findByRole("dialog", { name: /^Vorgang V-003/ })).toBeTruthy();
    expect(link).toHaveAttribute("aria-current", "true");
  });

  it("schließt das Fenster über das Kreuz", async () => {
    stubFetch(routes);
    openAt(3, ["Bestand.Reader"]);
    fireEvent.click(await screen.findByRole("button", { name: "Fenster schließen" }));
    expect(window.location.search).toBe("");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Vorgänge: Gerät fehlt", () => {
  const gone: Case = {
    ...newCase,
    id: 6,
    number: "V-006",
    kind: "weg",
    kind_label: "Gerät fehlt",
    title: "Nicht mehr in NinjaOne: NB-0163",
    hint: null,
    hardware: {
      id: 7,
      name: "Altes Notebook",
      label: "NB-0163",
      hostname: "NB-0163",
      serial: "ALT",
      status: "aktiv",
      has_storage: true,
    },
  };

  it("mustert das Gerät im Fenster aus, erst mit gelöschtem Datenträger", async () => {
    const calls = stubFetch({
      ...routes,
      "GET /api/inventory/cases/6": gone,
      "GET /api/inventory/master-data": { reasons: [{ id: 5, name: "Defekt" }] },
      "POST /api/inventory/cases/6/decide": { ...gone, status: "fertig" },
    });
    openAt(6, ["Bestand.Editor"]);
    fireEvent.click(await screen.findByRole("radio", { name: /^Gerät ausmustern/ }));
    fireEvent.click(await screen.findByRole("radio", { name: "Defekt" }));
    fireEvent.click(screen.getByRole("button", { name: "entsorgt" }));
    fireEvent.click(screen.getByRole("button", { name: "Ausmustern" }));
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent(/Datenträger/);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByLabelText(/Der Datenträger ist gelöscht/));
    fireEvent.click(screen.getByRole("button", { name: "Ausmustern" }));
    expect(await screen.findByRole("alertdialog", { name: "„NB-0163“ ausmustern?" })).toBeTruthy();
    expect(calls.some((call) => call.url.endsWith("/decide"))).toBe(false);
    await confirmDecision("Ausmustern");
    await vi.waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toMatchObject({
        decision: "ausgemustert",
        retire: { reason_id: 5, whereabouts: "entsorgt", wiped: true },
      }),
    );
  });

  it("schließt nur den Vorgang, wenn das Gerät schon ausgemustert ist", async () => {
    const calls = stubFetch({
      ...routes,
      "GET /api/inventory/cases/6": {
        ...gone,
        hardware: { ...gone.hardware, status: "ausgemustert" },
      },
      "POST /api/inventory/cases/6/decide": { ...gone, status: "fertig" },
    });
    openAt(6, ["Bestand.Editor"]);
    fireEvent.click(await screen.findByRole("radio", { name: /^Gerät ist ausgemustert/ }));
    fireEvent.click(screen.getByRole("button", { name: "Vorgang abschließen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toEqual({
        decision: "ausgemustert",
      }),
    );
  });
});

describe("Vorgänge: neuer Monitor", () => {
  it("schlägt den Arbeitsplatz vor", async () => {
    const monitorCase: Case = {
      ...newCase,
      id: 5,
      number: "V-005",
      kind: "monitor",
      kind_label: "Neuer Monitor",
      title: "Neuer Monitor an NB-0142",
      hint: null,
      facts: {
        maker: "Lenovo",
        model: "T24D-4t",
        serial: "V5A00000",
        connector: "DisplayPort",
        built: "2024-KW12",
        host: "NB-0142",
        host_id: 7,
        suggest_workplace_id: 2,
      },
    };
    const calls = stubFetch({
      ...routes,
      "GET /api/inventory/cases/5": monitorCase,
      "GET /api/inventory/assignees": {
        positions: [],
        workplaces: [{ id: 2, number: "AP-002", name: "Fenster", shared: false, place: null }],
      },
      "POST /api/inventory/cases/5/decide": { ...monitorCase, status: "fertig" },
    });
    openAt(5, ["Bestand.Editor"]);
    expect(await screen.findByText(/ein Monitor, der noch nicht im Bestand steht/)).toBeTruthy();
    expect(screen.getByText("DisplayPort")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /^Am Arbeitsplatz anlegen/ }));
    // Der Vorschlag ist schon gewählt; „Ändern“ öffnet die Suche.
    expect(await screen.findByText("Arbeitsplatz von NB-0142")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toEqual({
        decision: "arbeitsplatz",
        workplace_id: 2,
      }),
    );
  });
});

describe("Verwaltung: NinjaOne", () => {
  it("speichert Region, Client-ID und Secret", async () => {
    const stored = {
      enabled: false,
      region: "eu",
      client_id: "",
      secret_set: false,
      secret_storage_available: true,
      regions: [
        { id: "eu", name: "Europa", host: "eu.ninjarmm.com" },
        { id: "app", name: "USA", host: "app.ninjarmm.com" },
      ],
      organization_ids: [],
      role_ids: [],
      monitor_field: "",
      psref_enabled: false,
    };
    const calls = stubFetch({
      "GET /api/admin/settings/ninjaone": stored,
      "PUT /api/admin/settings/ninjaone": {
        ...stored,
        enabled: true,
        client_id: "app-id",
        secret_set: true,
      },
    });
    render(<NinjaSettings />);
    fireEvent.change(await screen.findByLabelText("Client-ID"), { target: { value: "app-id" } });
    fireEvent.change(screen.getByLabelText("Client-Secret"), { target: { value: "geheim" } });
    fireEvent.click(screen.getByLabelText("Abgleich mit NinjaOne einschalten"));
    fireEvent.click(screen.getByRole("button", { name: "NinjaOne speichern" }));
    expect(await screen.findByText("Die Anbindung an NinjaOne ist gespeichert.")).toBeTruthy();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      enabled: true,
      region: "eu",
      client_id: "app-id",
      organization_ids: [],
      role_ids: [],
      monitor_field: "",
      psref_enabled: false,
      client_secret: "geheim",
    });
  });
});

describe("Vorgänge: Person nicht mehr aktiv", () => {
  const personCase: Case = {
    ...newCase,
    id: 9,
    number: "V-009",
    kind: "person_inaktiv",
    kind_label: "Person nicht mehr aktiv",
    title: "Person nicht mehr aktiv: Pia Beispiel (Stelle ST-004)",
    hint: null,
    facts: {
      person_oid: "aaaaaaaa-2222-3333-4444-555555555555",
      person: "Pia Beispiel",
      upn: "pia@example.com",
      reason: "deaktiviert",
      position_id: 4,
      position_number: "ST-004",
      position_name: "Sachbearbeitung",
    },
  };

  it("verweist auf die Austritte und bietet keine Entscheidung an", async () => {
    stubFetch({ ...routes, "GET /api/inventory/cases/9": personCase });
    openAt(9, ["Bestand.Editor"]);
    expect(await screen.findByText("deaktiviert")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Austritte/ }).getAttribute("href")).toBe(
      "/bestand/austritte",
    );
    expect(screen.queryByRole("button", { name: /^(Geklärt|Stelle frei|Neue Person)/ })).toBeNull();
  });
});
