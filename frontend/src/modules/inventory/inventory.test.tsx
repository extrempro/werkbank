import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatDay,
  hardwarePath,
  deviceSub,
  modelLabel,
  parseHardwarePath,
  today,
  type Hardware,
  type HardwareSummary,
  type MasterData,
} from "./api";
import { HardwareDetailPage } from "./HardwareDetailPage";
import { HardwarePage } from "./HardwarePage";
import { MasterDataPage } from "./MasterDataPage";
import { confirmDialog } from "../../test/confirm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Sortieren wird gemerkt: jeder Test beginnt mit der Vorgabe
  window.localStorage.removeItem("werkbank-bestand-hardware-ansicht");
  window.history.replaceState(null, "", window.location.pathname);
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

const master: MasterData = {
  kinds: [
    { id: 1, name: "Notebook", has_storage: true, used: 1 },
    { id: 2, name: "Monitor", has_storage: false, used: 1 },
  ],
  makers: [{ id: 5, name: "Hersteller A", models: [{ id: 9, name: "Notebook 14 G10", used: 1 }] }],
  reasons: [{ id: 3, name: "defekt", used: 0 }],
  departments: [],
  purposes: [],
  rack_roles: [],
  kits: [],
};

const notebook: HardwareSummary = {
  id: 7,
  name: "Notebook 14 Zoll",
  label: "NB-0142",
  kind_id: 1,
  kind: "Notebook",
  maker: "Hersteller A",
  model: "Notebook 14 G10",
  serial: "5CG3291XYZ",
  inventory_no: "INV-24-0412",
  hostname: "NB-0142",
  source: "manuell",
  status: "aktiv",
  place: null,
  holder: null,
  use: "frei",
  people: [],
  where: null,
  lent: null,
  todo: [],
};

/** Zahlen und offene Punkte, die der Server mit jeder Liste liefert */
const stock = {
  counts: { aktiv: 2, zugeordnet: 0, frei: 2, verliehen: 0, ausgemustert: 0, alle: 2 },
  todo: { total: 0, groups: [] },
};

const monitor: HardwareSummary = {
  ...notebook,
  id: 8,
  name: "Monitor 27 Zoll",
  label: "Monitor 27 Zoll",
  kind_id: 2,
  kind: "Monitor",
  maker: null,
  model: null,
  serial: "CN0F3KDJ7781",
  inventory_no: null,
  hostname: "",
};

const detail: Hardware = {
  ...notebook,
  location: null,
  ninja: null,
  connected_to: null,
  monitors: [],
  psref: null,
  loan: null,
  purchased_on: null,
  holder_ref: null,
  holder_positions: [],
  position_id: null,
  workplace_id: null,
  model_id: 9,
  maker_id: 5,
  note: "",
  has_storage: true,
  created_at: "2026-11-20T08:00:00Z",
  retire: null,
  events: [{ occurred_at: "2026-11-20T08:00:00Z", who: "Alex Beispiel", text: "Von Hand erfasst" }],
};

/** Selteneres am Gerät steht hinter „Weitere Aktionen“ */
async function openAction(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

describe("Hilfsfunktionen", () => {
  it("baut und liest die Pfade eines Geräts", () => {
    expect(hardwarePath(7)).toBe("/bestand/hardware/7");
    expect(hardwarePath(7, "verlauf")).toBe("/bestand/hardware/7/verlauf");
    expect(parseHardwarePath("/bestand/hardware/7")).toEqual({ id: 7, tab: "uebersicht" });
    expect(parseHardwarePath("/bestand/hardware/7/verlauf")).toEqual({ id: 7, tab: "verlauf" });
    // Früher ein eigener Reiter; alte Links führen in den Überblick
    expect(parseHardwarePath("/bestand/hardware/7/standort")).toEqual({ id: 7, tab: "uebersicht" });
    expect(parseHardwarePath("/bestand/hardware/x")).toBeNull();
    expect(parseHardwarePath("/bestand/hardware/7/unbekannt")).toBeNull();
  });

  it("formatiert Modell und Datum", () => {
    expect(modelLabel(notebook)).toBe("Hersteller A Notebook 14 G10");
    expect(modelLabel(monitor)).toBe("–");
    // Unter dem Hostnamen steht das Modell, ohne Modell die Bezeichnung
    expect(deviceSub(notebook)).toBe("Hersteller A Notebook 14 G10");
    expect(deviceSub({ ...notebook, model: null })).toBe("Notebook 14 Zoll");
    expect(deviceSub(monitor)).toBe("");
    expect(formatDay("2026-11-20")).toBe("20.11.2026");
    expect(formatDay(null)).toBe("–");
    expect(today(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("Hardware-Liste", () => {
  it("zeigt Geräte, sucht im Backend und blendet Anlegen für Leser aus", async () => {
    const kinds = [
      { id: 1, name: "Notebook" },
      { id: 2, name: "Monitor" },
    ];
    const calls = stubFetch({
      "GET /api/inventory/hardware": { ...stock, items: [notebook, monitor], total: 2, kinds },
      "GET /api/inventory/hardware?state=aktiv&q=cn0f3": {
        ...stock,
        items: [monitor],
        total: 1,
        kinds,
      },
      "GET /api/inventory/master-data": master,
    });
    render(<HardwarePage roles={["Bestand.Reader"]} />);
    const title = await screen.findByRole("link", { name: "NB-0142" });
    expect(title.nextElementSibling?.textContent).toBe("Hersteller A Notebook 14 G10");
    expect(screen.getByText("2 von 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Gerät erfassen" })).toBeNull();
    // Jede Zelle trägt ihren Spaltennamen für die Kartenansicht.
    const table = screen.getByRole("table");
    const cell = within(table).getByText("INV-24-0412").closest("td");
    expect(cell).toHaveAttribute("data-label", "Nummern");
    expect(cell).toHaveTextContent("SN 5CG3291XYZ");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((head) => head.textContent),
    ).toEqual(["Gerät", "Abteilung", "Bei wem", "Standort", "Nummern", "Garantie bis"]);

    fireEvent.change(screen.getByLabelText("Suchen"), {
      target: { value: "cn0f3" },
    });
    expect(await screen.findByText("1 von 1")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "NB-0142" })).toBeNull();
    expect(calls.some((call) => call.url.includes("q=cn0f3"))).toBe(true);
  });

  it("zeigt Garantie bis, filtert und sortiert danach", async () => {
    const kinds = [{ id: 1, name: "Notebook" }];
    const soon = new Date();
    soon.setDate(soon.getDate() + 20);
    const soonText = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
    const ending = { ...notebook, warranty_end: soonText, warranty_status: "ok" as const };
    const none = { ...monitor, warranty_end: null, warranty_status: "nicht_gefunden" as const };
    const calls = stubFetch({
      "GET /api/inventory/hardware": { ...stock, items: [ending, none], total: 2, kinds },
      "GET /api/inventory/master-data": master,
    });
    render(<HardwarePage roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("link", { name: "NB-0142" })).toBeTruthy();
    const warrantyCell = screen.getByText(formatDay(soonText)).closest("td");
    expect(warrantyCell).toHaveAttribute("data-label", "Garantie bis");
    expect(within(warrantyCell!).getByText("endet in 20 Tagen")).toBeTruthy();
    const lenovo = within(screen.getByRole("table")).getAllByText("keine Daten bei Lenovo");
    expect(lenovo.some((pill) => pill.closest("td")?.dataset.label === "Garantie bis")).toBe(true);
    fireEvent.change(screen.getByLabelText("Garantie"), { target: { value: "bald" } });
    await vi.waitFor(() =>
      expect(calls.some((call) => call.url.includes("warranty=bald"))).toBe(true),
    );
    fireEvent.change(screen.getByLabelText("Sortieren"), { target: { value: "garantie-auf" } });
    await vi.waitFor(() =>
      expect(calls.some((call) => call.url.includes("sort=garantie-auf"))).toBe(true),
    );
  });

  it("legt ein Gerät mit Inventurnummer ohne weitere Rückfrage an", async () => {
    const calls = stubFetch({
      "GET /api/inventory/hardware": { ...stock, items: [], total: 0, kinds: [] },
      "GET /api/inventory/master-data": master,
      "POST /api/inventory/hardware": { ...detail, id: 11 },
    });
    render(<HardwarePage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Gerät erfassen" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerät anlegen" }));
    expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent(
      "Bezeichnung: Trag eine Bezeichnung ein.",
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Bezeichnung" }), {
      target: { value: "Notebook 14 Zoll" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Notebook" }));
    fireEvent.change(screen.getByLabelText("Inventurnummer"), {
      target: { value: " INV-24-0500 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Gerät anlegen" }));
    await vi.waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toMatchObject({
      kind_id: 1,
      name: "Notebook 14 Zoll",
      inventory_no: "INV-24-0500",
      model_id: null,
    });
  });

  it("bleibt für das nächste Gerät offen und lädt die Liste neu", async () => {
    const calls = stubFetch({
      "GET /api/inventory/hardware": { ...stock, items: [], total: 0, kinds: [] },
      "GET /api/inventory/master-data": master,
      "POST /api/inventory/hardware": {
        ...detail,
        id: 11,
        name: "Monitor 27 Zoll",
        label: "Monitor 27 Zoll",
      },
    });
    render(<HardwarePage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Gerät erfassen" }));
    const dialog = () => within(screen.getByRole("dialog", { name: "Gerät erfassen" }));
    fireEvent.change(dialog().getByRole("textbox", { name: "Bezeichnung" }), {
      target: { value: "Monitor 27 Zoll" },
    });
    fireEvent.click(dialog().getByRole("radio", { name: "Notebook" }));
    const lists = () => calls.filter((call) => /\/hardware\?/.test(call.url)).length;
    const before = lists();
    fireEvent.click(dialog().getByRole("button", { name: "Anlegen und nächstes erfassen" }));
    expect(await screen.findByText("Monitor 27 Zoll ist angelegt.")).toBeTruthy();
    expect(dialog().getByRole("textbox", { name: "Bezeichnung" })).toHaveValue("");
    await vi.waitFor(() => expect(lists()).toBeGreaterThan(before));
  });
});

describe("Hardware mehrfach bearbeiten", () => {
  it("wählt alle Treffer, zeigt die Vorschau und mustert im selben Fenster aus", async () => {
    const kinds = [{ id: 1, name: "Notebook" }];
    const calls = stubFetch({
      // Bulk-Routen vor der Liste: stubFetch vergleicht mit startsWith
      "POST /api/inventory/hardware/bulk/preview": {
        total: 3,
        affected: 2,
        groups: [
          { kind: "aendern", count: 2, reason: "" },
          { kind: "nicht_moeglich", count: 1, reason: "Datenträger nicht als gelöscht bestätigt" },
        ],
        samples: [{ id: 8, title: "Monitor 27 Zoll", before: "im Bestand", after: "ausgemustert" }],
      },
      "POST /api/inventory/hardware/bulk/apply": { affected: 2, unchanged: 0, skipped: 1 },
      "GET /api/inventory/hardware": {
        ...stock,
        items: [notebook, monitor],
        total: 3,
        kinds,
        ids: [7, 8, 12],
      },
      "GET /api/inventory/master-data": master,
    });
    render(<HardwarePage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    expect(screen.getByText("2 Geräte ausgewählt")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Alle 3 Treffer wählen" }));
    expect(screen.getByText("3 Geräte ausgewählt")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ausmustern" }));
    const panel = screen.getByRole("dialog", { name: "3 Geräte ausmustern" });
    expect(within(panel).getByRole("button", { name: "ausmustern" })).toBeDisabled();
    fireEvent.change(within(panel).getByLabelText("Grund"), { target: { value: "3" } });
    fireEvent.change(within(panel).getByLabelText("Verbleib"), { target: { value: "entsorgt" } });
    const run = await within(panel).findByRole("button", { name: "2 Geräte ausmustern" });
    expect(screen.getByText(/Datenträger nicht als gelöscht bestätigt/)).toBeTruthy();
    const preview = calls.find((call) => call.url.endsWith("/bulk/preview"));
    expect(preview?.body).toMatchObject({
      ids: [7, 8, 12],
      action: "ausmustern",
      retire: { reason_id: 3, whereabouts: "entsorgt", wiped: false },
    });

    fireEvent.click(run);
    expect(await screen.findByText("2 Geräte ausgemustert, 1 übersprungen.")).toBeTruthy();
    expect(calls.some((call) => call.url.endsWith("/bulk/apply"))).toBe(true);
  });

  it("exportiert alle Treffer mit dem Filter und Leser sehen keine Auswahl", async () => {
    const calls = stubFetch({
      "POST /api/inventory/hardware/export": {},
      "GET /api/inventory/hardware": { ...stock, items: [notebook], total: 1, kinds: [], ids: [7] },
      "GET /api/inventory/master-data": master,
    });
    vi.stubGlobal("URL", { ...URL, createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    render(<HardwarePage roles={["Bestand.Reader"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Weitere Aktionen zur Liste" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel-Export" }));
    expect(screen.queryByRole("button", { name: "Angezeigte wählen" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await vi.waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/hardware/export"))?.body).toEqual({
        state: "aktiv",
        q: "",
        kind: null,
        sort: "",
        group: "",
        warranty: "",
        reason: "",
        site: null,
        renewal: false,
        department: null,
      }),
    );
  });
});

describe("Gerät", () => {
  it("zeigt im Reiter Technik die Daten aus Lenovo PSREF und holt sie neu", async () => {
    const psref = {
      url: "https://psref.lenovo.com/Detail/ThinkCentre/ThinkCentre_M720_Tiny?M=10T700BTGE",
      name: "ThinkCentre M720 Tiny",
      status: "ok" as const,
      error: "",
      checked_at: "2026-11-20T08:00:00Z",
      specs: [
        { name: "Model", value: "10T700BTGE" },
        { name: "Processor", value: "Intel Core i5-9400T" },
        { name: "Graphics", value: "Integrated Intel UHD Graphics 630" },
        { name: "End of Support", value: "2025-01-26" },
      ],
    };
    const lenovo = { ...detail, maker: "Lenovo", model: "10T700BTGE", psref: null };
    const calls = stubFetch({
      "GET /api/inventory/hardware/7": lenovo,
      "GET /api/inventory/master-data": master,
      "POST /api/inventory/hardware/7/psref": { ...lenovo, psref },
    });
    render(<HardwareDetailPage hardwareId={7} tab="technik" roles={["Bestand.Editor"]} />);
    expect(await screen.findByText(/noch keine Daten aus PSREF/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bei PSREF abrufen" }));
    expect(await screen.findByText("Die Daten aus PSREF sind aktuell.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/psref"))).toBe(true);
    // Offen unter den Werten aus NinjaOne, mit Modellname; Prozessor kommt aus NinjaOne
    const part = screen.getByRole("group", { name: /Lenovo PSREF · ThinkCentre M720 Tiny/ });
    expect(part.closest("details")).toBeNull();
    expect(screen.getByText("Grafik")).toBeTruthy();
    expect(screen.queryByText("Prozessor")).toBeNull();
    expect(screen.getByText("Support-Ende bei Lenovo")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Bei PSREF öffnen/ })).toHaveAttribute(
      "href",
      psref.url,
    );
    expect(screen.getByText("Alle Merkmale (4)")).toBeTruthy();
  });

  it("zeigt die Garantie aus Lenovo und fragt sie neu ab", async () => {
    const lenovo = { ...detail, maker: "Lenovo", model: "21ML0034GE", warranty: null };
    const warranty = {
      status: "ok" as const,
      in_warranty: true,
      ends_on: "2099-03-14",
      shipped_on: "2025-03-12",
      purchased_on: "2025-03-15",
      country: "Germany",
      mtm: "21ML0034GE",
      entries: [
        { name: "3Y Onsite NBD", type: "Erweiterung", start: "2025-03-15", end: "2099-03-14" },
        { name: "1Y Depot", type: "Basis", start: "2025-03-15", end: "2026-03-14" },
      ],
      error: "",
      checked_at: "2026-12-13T03:12:00Z",
    };
    const calls = stubFetch({
      "GET /api/inventory/hardware/7": lenovo,
      "GET /api/inventory/master-data": master,
      "POST /api/inventory/hardware/7/lenovo": { ...lenovo, warranty, warranty_end: "2099-03-14" },
    });
    render(<HardwareDetailPage hardwareId={7} tab="technik" roles={["Bestand.Editor"]} />);
    const panel = await screen.findByRole("region", { name: /^Garantie/ });
    expect(within(panel).getByText(/noch nicht abgefragt/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Jetzt bei Lenovo abfragen" }));
    expect(await screen.findByText("Die Garantie ist aktuell.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/lenovo"))).toBe(true);
    const garantie = screen.getByRole("region", { name: /^Garantie/ });
    expect(within(garantie).getByText("läuft")).toBeTruthy();
    expect(within(garantie).getByText("14.03.2099", { selector: "strong" })).toBeTruthy();
    expect(within(garantie).getByText("3Y Onsite NBD")).toBeTruthy();
    expect(
      within(garantie).getByText("Erweiterung · 15.03.2025 – 14.03.2099", { selector: "dd" }),
    ).toBeTruthy();
    // Abgelaufene Garantien leise und benannt
    const depot = within(garantie).getByText(/^Basis · 15\.03\.2025 – 14\.03\.2026/);
    expect(depot).toHaveClass("is-past");
    expect(depot.textContent).toContain("(abgelaufen)");
    expect(within(garantie).getByText("12.03.2025 · Germany", { selector: "dd" })).toBeTruthy();
    expect(within(garantie).getByText("15.03.2025", { selector: "dd" })).toBeTruthy();
    // Die Produktkennung steht hinter „Details zur Abfrage“
    expect(
      within(garantie).getByText("Details zur Abfrage").closest("details"),
    ).not.toHaveAttribute("open");
  });

  it("zeigt beim Monitor Produkt und Grund, wenn das Maschinentyp-Modell fehlt", async () => {
    stubFetch({
      "GET /api/inventory/hardware/7": {
        ...detail,
        maker: "Lenovo",
        warranty: {
          status: "ok",
          in_warranty: false,
          ends_on: "2025-07-01",
          shipped_on: "2021-12-29",
          purchased_on: null,
          country: "DE",
          mtm: "",
          product: "MONITORS/THINKVISION/T24I-2L/62B0",
          mtm_error: "Lenovo nennt zu dieser Seriennummer kein Maschinentyp-Modell.",
          entries: [],
          error: "",
          checked_at: "2026-12-14T10:00:00Z",
        },
      },
    });
    render(<HardwareDetailPage hardwareId={7} tab="technik" roles={["Bestand.Reader"]} />);
    const panel = await screen.findByRole("region", { name: /^Garantie/ });
    expect(within(panel).getByText("MONITORS/THINKVISION/T24I-2L/62B0")).toBeTruthy();
    expect(
      within(panel).getByText(/Ohne Maschinentyp-Modell gibt es keine Daten aus PSREF/),
    ).toBeTruthy();
    expect(within(panel).queryByText("Maschinentyp-Modell")).toBeNull();
  });

  it("zeigt Lesern die Garantie ohne Abfrage und anderen Herstellern keinen Abschnitt", async () => {
    stubFetch({
      "GET /api/inventory/hardware/7": {
        ...detail,
        maker: "Lenovo",
        warranty: {
          status: "nicht_gefunden",
          in_warranty: null,
          ends_on: null,
          shipped_on: null,
          purchased_on: null,
          country: "",
          mtm: "",
          entries: [],
          error: "",
          checked_at: "2026-12-13T03:12:00Z",
        },
      },
    });
    const { unmount } = render(
      <HardwareDetailPage hardwareId={7} tab="technik" roles={["Bestand.Reader"]} />,
    );
    const panel = await screen.findByRole("region", { name: /^Garantie/ });
    expect(within(panel).getByText("keine Daten bei Lenovo")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: /bei Lenovo abfragen/ })).toBeNull();
    unmount();
    stubFetch({
      "GET /api/inventory/hardware/7": detail,
      "GET /api/inventory/master-data": master,
    });
    render(<HardwareDetailPage hardwareId={7} tab="technik" roles={["Bestand.Editor"]} />);
    expect(await screen.findByRole("region", { name: "Technik" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: /^Garantie/ })).toBeNull();
  });

  it("zeigt die Übersicht und den Verlauf", async () => {
    stubFetch({
      "GET /api/inventory/hardware/7": detail,
      "GET /api/inventory/master-data": master,
    });
    const { unmount } = render(
      <HardwareDetailPage hardwareId={7} tab="uebersicht" roles={["Bestand.Reader"]} />,
    );
    expect(await screen.findByRole("heading", { name: "NB-0142" })).toBeTruthy();
    expect(screen.getByText("INV-24-0412")).toBeTruthy();
    // Die eigene Bezeichnung bleibt sichtbar, auch wenn das Gerät nach dem Hostnamen heißt
    expect(screen.getByText("Bezeichnung").nextElementSibling?.textContent).toBe(
      "Notebook 14 Zoll",
    );
    expect(screen.queryByRole("button", { name: "Ausmustern" })).toBeNull();
    unmount();

    render(<HardwareDetailPage hardwareId={7} tab="verlauf" roles={["Bestand.Reader"]} />);
    expect(await screen.findByText("Von Hand erfasst")).toBeTruthy();
    expect(screen.getByText("Alex Beispiel")).toBeTruthy();
  });

  it("ändert die Inventurnummer erst nach der Rückfrage", async () => {
    const calls = stubFetch({
      "GET /api/inventory/hardware/7": detail,
      "GET /api/inventory/master-data": master,
      "PUT /api/inventory/hardware/7/inventory-no": { ...detail, inventory_no: "INV-24-0999" },
    });
    render(<HardwareDetailPage hardwareId={7} tab="uebersicht" roles={["Bestand.Editor"]} />);
    await openAction("Inventurnummer ändern");
    fireEvent.change(screen.getByRole("textbox", { name: "Inventurnummer" }), {
      target: { value: "INV-24-0999" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Inventurnummer übernehmen" }));
    expect(await screen.findByText(/von INV-24-0412 auf INV-24-0999 ändern/)).toBeTruthy();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    await confirmDialog("Übernehmen");
    expect(await screen.findByText("INV-24-0999")).toBeTruthy();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      inventory_no: "INV-24-0999",
    });
  });

  it("verlangt beim Ausmustern die Bestätigung für den Datenträger", async () => {
    const calls = stubFetch({
      "GET /api/inventory/hardware/7": detail,
      "GET /api/inventory/master-data": master,
      "POST /api/inventory/hardware/7/retire": {
        ...detail,
        status: "ausgemustert",
        retire: {
          retired_on: "2026-11-20",
          reason: "defekt",
          whereabouts: "entsorgt",
          wiped: true,
          note: "",
        },
      },
    });
    render(<HardwareDetailPage hardwareId={7} tab="uebersicht" roles={["Bestand.Editor"]} />);
    await openAction("Ausmustern");
    fireEvent.click(screen.getByRole("radio", { name: "defekt" }));
    fireEvent.click(screen.getByRole("button", { name: "entsorgt" }));
    fireEvent.click(screen.getByRole("button", { name: "Gerät ausmustern" }));
    const dialog = screen.getByRole("dialog", { name: "NB-0142 ausmustern" });
    expect(within(dialog).getAllByRole("alert")[0]).toHaveTextContent("Datenträger");

    fireEvent.click(screen.getByLabelText("Der Datenträger ist gelöscht oder vernichtet."));
    fireEvent.click(screen.getByRole("button", { name: "Gerät ausmustern" }));
    await confirmDialog("Ausmustern");
    const section = await screen.findByRole("region", { name: "Ausgemustert" });
    expect(within(section).getByText("entsorgt")).toBeTruthy();
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
      reason_id: 3,
      whereabouts: "entsorgt",
      wiped: true,
    });
  });
});

describe("Stammdaten", () => {
  it("legt Einträge an und sperrt das Löschen verwendeter", async () => {
    const calls = stubFetch({
      "GET /api/inventory/master-data": master,
      "POST /api/inventory/reasons": {
        ...master,
        reasons: [...master.reasons, { id: 4, name: "veraltet", used: 0 }],
      },
    });
    render(<MasterDataPage roles={["Bestand.Editor"]} />);
    expect((await screen.findAllByText("Notebook")).length).toBeGreaterThan(0);
    const deletes = screen.getAllByRole("button", { name: "Löschen" });
    expect(deletes.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Gründe fürs Ausmustern" }));
    fireEvent.change(screen.getByLabelText("Neuer Grund"), { target: { value: "veraltet" } });
    fireEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));
    expect(await screen.findByText("veraltet")).toBeTruthy();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ name: "veraltet" });
  });

  it("pflegt die Rollen für Infrastruktur", async () => {
    const filled = {
      ...master,
      rack_roles: [{ id: 71, name: "Core-Switch", color: "rot", used: 2 }],
    };
    const calls = stubFetch({
      "GET /api/inventory/master-data": master,
      "POST /api/inventory/rack-roles": filled,
      "PUT /api/inventory/rack-roles/71": filled,
    });
    render(<MasterDataPage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Rollen für Infrastruktur" }));
    expect(screen.getByText("Noch keine Rolle.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Neue Rolle"), { target: { value: "Core-Switch" } });
    fireEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));
    expect(await screen.findByText("Core-Switch")).toBeTruthy();
    expect(screen.getByText(/2 Infrastruktur-Geräte/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Löschen" }).disabled).toBe(true);
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ name: "Core-Switch" });
    // Farbe ändern; der Hinweis zum Namen kommt erst mit einem neuen Namen
    expect(screen.getByText("Core-Switch")).toHaveClass("bereich-rot");
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    expect(screen.getByRole("radio", { name: "Rot" })).toBeChecked();
    expect(screen.queryByText(/NetBox kennt nur/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Blau" }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        name: "Core-Switch",
        color: "blau",
      }),
    );
  });

  it("pflegt Farbe und Kürzel einer Abteilung", async () => {
    const filled = {
      ...master,
      departments: [{ id: 5, name: "Technik", color: "rot", short: "TE", used: 2 }],
    };
    const calls = stubFetch({
      "GET /api/inventory/master-data": filled,
      "PUT /api/inventory/departments/5": filled,
    });
    render(<MasterDataPage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Abteilungen" }));
    expect(screen.getByText("Technik").closest(".dept-tag")).toHaveClass("bereich-rot");
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const short = screen.getByLabelText("Kürzel");
    fireEvent.change(short, { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(screen.getByText("Bitte trag ein Kürzel ein.")).toBeVisible();
    fireEvent.change(short, { target: { value: "tk" } });
    fireEvent.click(screen.getByRole("radio", { name: "Blau" }));
    const preview = screen.getByText(/So sieht sie aus/).querySelector(".dept-tag");
    expect(preview).toHaveClass("bereich-blau");
    expect(preview).toHaveTextContent("TKTechnik");
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        name: "Technik",
        color: "blau",
        short: "TK",
      }),
    );
  });

  it("speichert die Nutzungsdauer einer Art", async () => {
    const calls = stubFetch({
      "GET /api/inventory/master-data": master,
      "PUT /api/inventory/kinds/1/lifetime": {
        ...master,
        kinds: master.kinds.map((entry) =>
          entry.id === 1 ? { ...entry, lifetime_years: 5 } : entry,
        ),
      },
    });
    render(<MasterDataPage roles={["Bestand.Editor"]} />);
    const field = await screen.findByLabelText("Notebook", { selector: "input" });
    fireEvent.change(field, { target: { value: "25" } });
    const form = field.closest("form")!;
    fireEvent.submit(form);
    expect(await screen.findByText(/ganze Zahl von 1 bis 20/)).toBeTruthy();
    fireEvent.change(field, { target: { value: "5" } });
    fireEvent.submit(form);
    expect(await screen.findByText(/Nutzungsdauer 5 Jahre/)).toBeTruthy();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ years: 5 });
  });

  it("zeigt Lesern keine Bearbeitung", async () => {
    stubFetch({ "GET /api/inventory/master-data": master });
    render(<MasterDataPage roles={["Bestand.Reader"]} />);
    expect((await screen.findAllByText("Notebook")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Löschen" })).toBeNull();
    expect(screen.queryByLabelText("Neue Art")).toBeNull();
  });
});
