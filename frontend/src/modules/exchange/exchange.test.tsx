import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hiddenStatus,
  type Exchange,
  type ImportFile,
  type ImportResult,
  type ImportRow,
  type NetboxFetched,
} from "./api";
import { ExchangePage } from "./ExchangePage";
import { chosenRows, countText, errorCsv, missingNeed } from "./rows";

const row = (key: string, extra: Partial<ImportRow> = {}): ImportRow => ({
  key,
  table: "racks",
  file: 0,
  line: 2,
  status: "neu",
  ident: "",
  title: `Rack ${key}`,
  changes: [{ field: "Name", before: "", after: `Rack ${key}` }],
  reason: "",
  hints: [],
  needs: [],
  held: false,
  digest: `d-${key}`,
  cells: [],
  ...extra,
});
const file: ImportFile = {
  name: "racks.csv",
  table: "racks",
  header: ["Kennung", "Name"],
  ignored: ["Farbe"],
  rows: 5,
  unchanged: 1,
  error: "",
  origin: "",
  notes: [],
};
const data: Exchange = {
  tables: [
    {
      key: "racks",
      title: "Racks",
      file: "racks.csv",
      columns: [{ name: "Name", help: "So heißt es", required: true, info: false }],
      scoped: true,
      can_import: true,
    },
    {
      key: "zonen",
      title: "DNS-Zonen",
      file: "dns-zonen.csv",
      columns: [{ name: "Zone", help: "", required: true, info: false }],
      scoped: false,
      can_import: true,
    },
  ],
  areas: [{ id: 1, name: "Haustechnik" }],
  sites: [{ id: 7, name: "Standort A" }],
  own_areas: [{ id: 1, name: "Haustechnik", member: true, department_id: null }],
  departments: [],
  netbox: false,
  netbox_racks: true,
  netbox_nets: true,
  netbox_dns: true,
  netbox_missing: "",
};
const preview: ImportResult = {
  files: [file],
  rows: [
    row("a"),
    row("b", { needs: ["a"], title: "Gerät b" }),
    row("c", {
      status: "geaendert",
      ident: "R-3",
      changes: [{ field: "Name", before: "Alt", after: "Neu" }],
    }),
    row("d", { hints: ["Sieht aus wie ein Datum."] }),
    row("e", { status: "fehler", reason: "Den Raum gibt es nicht.", cells: ["", "=1+1"] }),
  ],
  places: [],
  rooms: [],
  links: 0,
  area_missing: 0,
  department_missing: 0,
};

describe("chosenRows", () => {
  it("lässt weg, was abgewählt ist, und alles, was darauf aufbaut", () => {
    const rows = [row("a"), row("b", { needs: ["a"] }), row("c", { needs: ["b"] }), row("d")];
    expect([...chosenRows(rows, new Set())]).toEqual(["a", "b", "c", "d"]);
    const chosen = chosenRows(rows, new Set(["a"]));
    expect([...chosen]).toEqual(["d"]);
    expect(missingNeed(rows[2]!, rows, chosen)?.key).toBe("b");
  });

  it("kommt mit Zeilen zurecht, die sich gegenseitig brauchen", () => {
    const rows = [row("a", { needs: ["b"] }), row("b", { needs: ["a"] })];
    expect(chosenRows(rows, new Set()).size).toBe(2);
  });

  it("nimmt nie Zeilen mit Fehlern", () => {
    const rows = [row("a", { status: "fehler" }), row("b", { needs: ["a"] })];
    expect(chosenRows(rows, new Set()).size).toBe(0);
  });
});

describe("errorCsv", () => {
  it("schreibt die Zeilen mit Grund und ohne Formeln", () => {
    const text = errorCsv(file, [
      row("a", { cells: ["R-1", '=A1;"x"'], reason: "Geht nicht." }),
      row("b", { cells: [], reason: "-1" }),
    ]);
    expect(text).toBe('Kennung;Name;Grund\r\nR-1;"\'=A1;""x""";Geht nicht.\r\n;;\'-1');
  });
});

it("zählt neu und geändert", () => {
  expect(countText(preview.rows)).toBe("3 neu, 1 geändert");
});

/** Ohne Filter nach Tenant */
const everyone = { tenants: [], no_tenant: false };
const all = ["netze", "vlans", "ip_adressen", "dns_zonen"];

describe("ExchangePage", () => {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  let answer: Exchange = data;
  let found: ImportResult = preview;
  let fetched: NetboxFetched = { files: [], notes: [] };

  beforeEach(() => {
    requests.length = 0;
    answer = data;
    found = preview;
    window.history.replaceState({}, "", "/bestand/import-export");
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (init?.body) {
          requests.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        }
        const reply = url.includes("/netbox/suche")
          ? {
              items: [
                {
                  id: 4,
                  label: "sw-1",
                  detail: "Standort A · R1",
                  taken: true,
                  stack: { id: 7, name: "Stack A", count: 3 },
                },
              ],
              total: 1,
              hidden: url.includes("nur_neue") ? 3 : 0,
              complete: true,
            }
          : url.endsWith("/holen")
            ? fetched
            : url.endsWith("/preview")
              ? found
              : url.endsWith("/apply")
                ? { ...preview, rows: preview.rows.slice(2, 3) }
                : answer;
        return Promise.resolve(new Response(JSON.stringify(reply), { status: 200 }));
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("exportiert die gewählten Listen und sagt, was die Eingrenzung nicht betrifft", async () => {
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("radio", { name: "Haustechnik" }));
    expect(screen.getByText(/kommen ganz mit: DNS-Zonen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "DNS-Zonen" }));
    expect(screen.queryByText(/kommen ganz mit/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exportieren" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({
      url: "/api/austausch/export",
      body: { tables: ["racks"], area_id: 1, site_id: null, template: false },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Racks" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Exportieren" }).disabled).toBe(
      true,
    );
  });

  it("zeigt die Vorschau und übernimmt nur gewählte Zeilen", async () => {
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    const { container } = render(<ExchangePage />);
    await screen.findByRole("tab", { name: "Importieren" });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["Name\nA"], "racks.csv")] } });
    await screen.findByRole("heading", { name: "Vorschau" });
    expect(requests[0]?.body).toEqual({
      files: [{ name: "racks.csv", data: btoa("Name\nA") }],
      area_id: 1,
      department_id: null,
      rooms: {},
    });
    expect(screen.getByText(/liest die Werkbank nicht: Farbe/)).toBeTruthy();
    const line = (name: string) => screen.getByRole("row", { name: new RegExp(name) });
    // Fehler ohne Kästchen, Hinweis nicht vorausgewählt
    expect(within(line("Rack e")).queryByRole("checkbox")).toBeNull();
    expect(within(line("Rack d")).getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
    expect(screen.getByRole("button", { name: "3 Zeilen übernehmen" })).toBeTruthy();
    fireEvent.click(within(line("Rack a")).getByRole("checkbox"));
    expect(
      within(line("Gerät b")).getByText(/Kommt nur mit, wenn du „Rack a“ wählst/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "1 Zeile übernehmen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    await screen.findByRole("heading", { name: "Ergebnis" });
    expect(requests.at(-1)?.body).toMatchObject({ rows: { c: "d-c" }, area_id: 1 });
    expect(screen.getByText("Übernommen: 1 geändert.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /übernehmen$/ })).toBeNull();
  });

  it("verlangt den Bereich, wenn er Einträgen fehlt, und rechnet damit neu", async () => {
    const area = { id: 2, name: "IT", member: true, department_id: null };
    answer = { ...data, own_areas: [...data.own_areas, area] };
    found = {
      ...preview,
      area_missing: 30,
      files: [file, { ...file, name: "b.csv", error: "Die Datei ist nicht lesbar." }],
    };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    const { container } = render(<ExchangePage />);
    await screen.findByRole("tab", { name: "Importieren" });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["Name\nA"], "racks.csv")] } });
    expect(await screen.findByText(/Bei 30 Einträgen fehlt der Bereich/)).toBeTruthy();
    // Was an einer Datei nicht stimmt, steht schon jetzt da
    expect(screen.getByText("Die Datei ist nicht lesbar.")).toBeTruthy();
    // Ein Hinweis statt eines Fehlers je Zeile
    expect(screen.queryByRole("heading", { name: "Vorschau" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: /übernehmen$/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Keiner" })).toBeNull();
    found = preview;
    fireEvent.click(screen.getByRole("radio", { name: "IT" }));
    await waitFor(() => expect(requests.at(-1)?.body).toMatchObject({ area_id: 2 }));
    expect(await screen.findByRole("heading", { name: "Vorschau" })).toBeTruthy();
    expect(screen.queryByText(/fehlt der Bereich/)).toBeNull();
  });

  it("ordnet Orte aus NetBox den Räumen zu und rechnet damit neu", async () => {
    found = {
      files: [{ ...file, origin: "Racks", notes: ["1 Rack ausgelassen."], ignored: [] }],
      rows: preview.rows.slice(0, 1),
      places: [
        { key: "Standort A / Keller", racks: 2, room_id: null },
        { key: "Standort A / Server", racks: 1, room_id: 5 },
      ],
      links: 0,
      area_missing: 0,
      department_missing: 0,
      rooms: [
        { id: 4, name: "Gebäude A > Keller" },
        { id: 5, name: "Gebäude A > Server" },
      ],
    };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    const { container } = render(<ExchangePage />);
    await screen.findByRole("tab", { name: "Importieren" });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["Name\nA"], "netbox_racks.csv")] } });
    await screen.findByRole("heading", { name: "Orte aus NetBox" });
    expect(screen.getByText(/Aus NetBox \(Racks\): Racks, 5 Zeilen/)).toBeTruthy();
    expect(screen.getByText("1 Rack ausgelassen.")).toBeTruthy();
    expect(screen.getByText(/1 Ort hat noch keinen Raum/)).toBeTruthy();
    const place = (name: string) => within(screen.getByRole("group", { name: new RegExp(name) }));
    const room = (name: string, option: string) =>
      place(name).getByRole<HTMLInputElement>("radio", { name: option });
    expect(room("Server", "Gebäude A > Server").checked).toBe(true);
    fireEvent.click(room("Keller", "Gebäude A > Keller"));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]?.body).toMatchObject({ rooms: { "Standort A / Keller": 4 } });
    // Die Vorschau bleibt stehen, die Wahl steht sofort da
    expect(room("Keller", "Gebäude A > Keller").checked).toBe(true);
    fireEvent.click(room("Server", "Keiner"));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]?.body).toMatchObject({
      rooms: { "Standort A / Keller": 4, "Standort A / Server": 0 },
    });
    const apply = screen.getByRole<HTMLButtonElement>("button", { name: "1 Zeile übernehmen" });
    await waitFor(() => expect(apply.disabled).toBe(false));
    fireEvent.click(apply);
    fireEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    await waitFor(() => expect(requests).toHaveLength(4));
    expect(requests[3]?.body).toMatchObject({
      rows: { a: "d-a" },
      rooms: { "Standort A / Server": 0 },
    });
  });

  it("sagt, warum es „Aus NetBox holen“ nicht gibt", async () => {
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    for (const [reason, text] of [
      ["recht", /Dafür brauchst du das Recht „Racks & Kabel“/],
      ["verbindung", /Verbindung zu NetBox ist nicht eingerichtet/],
    ] as const) {
      answer = { ...data, netbox_missing: reason };
      const view = render(<ExchangePage />);
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Aus NetBox holen" })).toBeNull();
      view.unmount();
    }
  });

  it("sagt in der Zählzeile, was fehlt und ob alles durchsucht ist", () => {
    const item = {
      id: 1,
      label: "sw-1",
      detail: "",
      stack: null,
      taken: false,
      by_name: false,
      unplaced: false,
    };
    const status = (count: number, total: number, hidden: number, complete = true) =>
      hiddenStatus({ items: Array(count).fill(item), total, hidden, complete });
    expect(status(2, 2, 0)).toBeUndefined();
    expect(status(20, 450, 0, false)).toBeUndefined();
    expect(status(1, 1, 1)).toBe("1 Treffer, 1 schon übernommenes ausgeblendet");
    expect(status(3, 3, 900, false)).toMatch(/^Bisher 3 Treffer, bisher 900 /);
    expect(status(0, 0, 5)).toBe("Nichts Neues, 5 schon übernommene ausgeblendet.");
    expect(status(20, 31, 5)).toBe(
      "20 von 31 Treffern, 5 schon übernommene ausgeblendet · tippe zum Eingrenzen",
    );
    expect(status(20, 40, 160, false)).toBe(
      "Die ersten 20 Treffer, bisher 160 schon übernommene ausgeblendet · tippe zum Eingrenzen",
    );
    expect(status(0, 0, 2000, false)).toMatch(/^Noch nichts Neues gefunden, bisher 2000 /);
  });

  it("holt gewählte Geräte aus NetBox und zeigt dieselbe Vorschau", async () => {
    answer = { ...data, netbox: true };
    fetched = { files: [], notes: ["1 Kabel fehlt."] };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Aus NetBox holen" }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    expect(dialog.getByText("Wähl mindestens einen Eintrag aus NetBox.")).toBeTruthy();
    expect(requests).toHaveLength(0);
    // Schon Übernommenes ist ausgeblendet, die Zahl steht dabei
    const input = dialog.getByRole("combobox", { name: /Gerät hinzufügen/ });
    fireEvent.change(input, { target: { value: "sw" } });
    expect(await dialog.findByText("1 Treffer, 3 schon übernommene ausgeblendet")).toBeTruthy();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Schon übernommene Geräte anzeigen" }));
    // Die Eingabe bleibt, alte Treffer nicht
    expect(input).toHaveValue("sw");
    expect(dialog.queryByText(/ausgeblendet/)).toBeNull();
    expect(await dialog.findByText("1 Treffer")).toBeTruthy();
    const searches = vi.mocked(fetch).mock.calls.map(([url]) => url as string);
    expect(searches).toContain("/api/austausch/netbox/suche?art=geraete&q=sw&nur_neue=true");
    expect(searches.at(-1)).toBe("/api/austausch/netbox/suche?art=geraete&q=sw");
    fireEvent.click(await screen.findByRole("option", { name: /sw-1.*schon übernommen/ }));
    // Er gehört zu einem Stack, die übrigen Geräte kommen auf Wunsch mit
    expect(dialog.getByText("Vom Stack „Stack A“ ist nur ein Teil gewählt.")).toBeTruthy();
    const whole = dialog.getByRole("checkbox", { name: "Ganzen Stack holen, 2 weitere Geräte" });
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    // Nichts gefunden: Das Fenster bleibt offen und sagt, warum
    expect(await dialog.findByText(/keine Racks und Geräte\. 1 Kabel fehlt\./)).toBeTruthy();
    fetched = {
      files: [
        { name: "netbox_geraete.csv", data: "QQ==", size: 1, rows: 3 },
        { name: "netbox_kabel.csv", data: "Qg==", size: 1, rows: 2 },
      ],
      notes: ["1 Kabel fehlt."],
    };
    fireEvent.click(whole);
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    await screen.findByRole("heading", { name: "Vorschau" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(requests.map((request) => request.body)).toEqual([
      { art: "geraete", ids: [4], only_new: false, whole_stacks: true, ...everyone },
      { art: "geraete", ids: [4], only_new: false, whole_stacks: false, ...everyone },
      {
        files: [
          { name: "netbox_geraete.csv", data: "QQ==" },
          { name: "netbox_kabel.csv", data: "Qg==" },
        ],
        area_id: 1,
        department_id: null,
        rooms: {},
      },
    ]);
    expect(screen.getByText("5 Einträge in 2 Listen")).toBeTruthy();
    expect(screen.getByText("1 Kabel fehlt.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Geholtes aus NetBox entfernen" }));
    expect(screen.queryByText("Aus NetBox geholt")).toBeNull();
    // „Alle Racks und Geräte“ braucht keine Auswahl
    fireEvent.click(screen.getByRole("button", { name: "Aus NetBox holen" }));
    expect(screen.queryByRole("checkbox", { name: /noch nicht übernommen/ })).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: /^Alle Racks/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /noch nicht übernommen/ }));
    fireEvent.click(screen.getByRole("button", { name: "Holen" }));
    await screen.findByRole("heading", { name: "Vorschau" });
    expect(requests.at(-2)?.body).toEqual({
      art: "alles",
      ids: [],
      only_new: true,
      whole_stacks: false,
      ...everyone,
    });
  });

  it("holt Netze aus NetBox, auf Wunsch nur bestimmte Tenants", async () => {
    answer = { ...data, netbox: true, netbox_racks: false };
    fetched = { files: [], notes: [] };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    expect(
      screen.getByText("Netze, VLANs, IP-Adressen und DNS-Zonen ohne Datei übernehmen."),
    ).toBeTruthy();
    const dialog = within(await screen.findByRole("dialog", { name: "Aus NetBox holen" }));
    // Wer keine Racks pflegt, bekommt sie nicht angeboten
    expect(dialog.queryByRole("radio", { name: /^Racks/ })).toBeNull();
    fireEvent.click(dialog.getByRole("radio", { name: /^Alle Netze/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    expect(
      await dialog.findByText(
        "Hier gibt es in NetBox keine Netze, VLANs, IP-Adressen und DNS-Zonen.",
      ),
    ).toBeTruthy();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Nur, was keinen Tenant hat" }));
    fireEvent.focus(dialog.getByRole("combobox", { name: /Nur bestimmte Tenants/ }));
    fireEvent.click(await screen.findByRole("option", { name: /sw-1/ }));
    expect(dialog.getByRole("checkbox", { name: "Dazu alles ohne Tenant" })).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    expect(await dialog.findByText(/Zu diesen Tenants gibt es in NetBox keine Netze/)).toBeTruthy();
    // Der Filter gilt auch für die Suche nach einzelnen Netzen
    fireEvent.click(dialog.getByRole("radio", { name: /^Einzelne Netze/ }));
    fireEvent.focus(dialog.getByRole("combobox", { name: /Netz hinzufügen/ }));
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toContain(
        "/api/austausch/netbox/suche?art=netze&q=&tenant=4&ohne_tenant=true",
      ),
    );
    fireEvent.click(dialog.getByRole("button", { name: "sw-1 entfernen" }));
    expect(dialog.getByRole("checkbox", { name: "Nur, was keinen Tenant hat" })).toBeTruthy();
    const base = { art: "alle_netze", ids: [], only_new: false, whole_stacks: false, parts: all };
    expect(requests.map((request) => request.body)).toEqual([
      { ...base, ...everyone },
      { ...base, tenants: [4], no_tenant: true },
    ]);
  });

  it("holt Netze, VLANs und IP-Adressen auch einzeln", async () => {
    answer = { ...data, netbox: true };
    fetched = { files: [], notes: [] };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Aus NetBox holen" }));
    fireEvent.click(dialog.getByRole("radio", { name: /^Alle Netze/ }));
    const box = (name: string) => dialog.getByRole<HTMLInputElement>("checkbox", { name });
    fireEvent.click(box("Netze (Präfixe)"));
    expect(dialog.getByText(/nur, wenn ihr Netz schon in der Werkbank steht/)).toBeTruthy();
    fireEvent.click(box("IP-Adressen"));
    fireEvent.click(box("DNS-Zonen"));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    expect(await dialog.findByText("Hier gibt es in NetBox keine VLANs.")).toBeTruthy();
    expect(requests.at(-1)?.body).toMatchObject({ art: "alle_netze", parts: ["vlans"] });
    fireEvent.click(box("VLANs"));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    expect(dialog.getByText(/Wähl noch Netze, VLANs, IP-Adressen oder DNS-Zonen/)).toBeTruthy();
    expect(requests).toHaveLength(1);
    // Ein einzelnes Netz kommt mit seinem VLAN, die Adressen darin auf Wunsch
    fireEvent.click(dialog.getByRole("radio", { name: /^Einzelne Netze/ }));
    fireEvent.click(box("IP-Adressen darin mitholen"));
    fireEvent.focus(dialog.getByRole("combobox", { name: /Netz hinzufügen/ }));
    fireEvent.click(await screen.findByRole("option", { name: /sw-1/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests.at(-1)?.body).toMatchObject({ art: "netze", parts: ["netze", "vlans"] });
  });

  it("fragt den Bereich vor dem Holen und nimmt ihn für die Vorschau", async () => {
    answer = {
      ...data,
      netbox: true,
      own_areas: [...data.own_areas, { id: 2, name: "IT", member: true, department_id: null }],
    };
    fetched = {
      files: [{ name: "netbox_vlans.csv", data: "QQ==", size: 1, rows: 3 }],
      notes: [],
    };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Aus NetBox holen" }));
    fireEvent.click(dialog.getByRole("radio", { name: /^Alle Netze/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    expect(dialog.getByText(/Wähl den Bereich, zu dem/)).toBeTruthy();
    // Dazu unten im Fenster, am Handy ist das Feld sonst außer Sicht
    expect(dialog.getByRole("alert").textContent).toBe("Wähl noch den Bereich für neue Einträge.");
    expect(requests).toHaveLength(0);
    // IP-Adressen allein brauchen keinen, sie gehören zu ihrem Netz
    fireEvent.click(dialog.getByRole("checkbox", { name: "Netze (Präfixe)" }));
    fireEvent.click(dialog.getByRole("checkbox", { name: "VLANs" }));
    expect(dialog.queryByRole("radio", { name: "IT" })).toBeNull();
    fireEvent.click(dialog.getByRole("checkbox", { name: "VLANs" }));
    fireEvent.click(dialog.getByRole("radio", { name: "Haustechnik" }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    // Während des Holens umentschieden: Es zählt die letzte Wahl
    fireEvent.click(dialog.getByRole("radio", { name: "IT" }));
    expect(dialog.getByRole("group", { name: "Was davon?" })).toHaveProperty("disabled", true);
    await screen.findByRole("heading", { name: "Vorschau" });
    expect(requests.at(-1)?.body).toMatchObject({ area_id: 2 });
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "IT" }).checked).toBe(true);
  });

  it("holt DNS-Zonen einzeln oder alle, mit Abteilung, ohne Bereich", async () => {
    answer = {
      ...data,
      netbox: true,
      netbox_racks: false,
      netbox_nets: false,
      own_areas: [...data.own_areas, { id: 2, name: "IT", member: true, department_id: null }],
      departments: [{ id: 5, name: "Technik" }],
    };
    fetched = { files: [], notes: [] };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    expect(screen.getByText("DNS-Zonen ohne Datei übernehmen.")).toBeTruthy();
    const dialog = within(await screen.findByRole("dialog", { name: "Aus NetBox holen" }));
    expect(dialog.queryByRole("radio", { name: /Netze/ })).toBeNull();
    expect(dialog.queryByText("Bereich für neue Einträge")).toBeNull();
    expect(dialog.getByRole("radio", { name: "Technik" })).toBeTruthy();
    fireEvent.focus(dialog.getByRole("combobox", { name: /DNS-Zone hinzufügen/ }));
    fireEvent.click(await screen.findByRole("option", { name: /sw-1/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]?.body).toMatchObject({ art: "dns_zonen", ids: [4] });
    expect(await dialog.findByText("Hier gibt es in NetBox keine DNS-Zonen.")).toBeTruthy();
    fireEvent.click(dialog.getByRole("radio", { name: /^Alle DNS-Zonen/ }));
    expect(dialog.queryByRole("group", { name: "Was davon?" })).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]?.body).toMatchObject({ art: "alle_netze", parts: ["dns_zonen"] });
  });

  it("fragt die zuständige Abteilung vor dem Holen und nimmt sie für die Vorschau", async () => {
    const departments = [
      { id: 5, name: "Technik" },
      { id: 6, name: "Verwaltung" },
    ];
    answer = { ...data, netbox: true, departments };
    fetched = {
      files: [{ name: "netbox_vlans.csv", data: "QQ==", size: 1, rows: 3 }],
      notes: [],
    };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Aus NetBox holen" }));
    fireEvent.click(dialog.getByRole("radio", { name: /^Alle Racks/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    expect(dialog.getByText(/Wähl die Abteilung, die für neue/)).toBeTruthy();
    expect(dialog.getByRole("alert").textContent).toBe("Wähl noch die zuständige Abteilung.");
    expect(requests).toHaveLength(0);
    fireEvent.click(dialog.getByRole("radio", { name: "Verwaltung" }));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    await screen.findByRole("heading", { name: "Vorschau" });
    expect(requests.at(-1)?.body).toMatchObject({ area_id: 1, department_id: 6 });
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Verwaltung" }).checked).toBe(true);
  });

  it("wählt den eigenen Bereich und seine Abteilung vor, bis man selbst wählt", async () => {
    const departments = [
      { id: 5, name: "Technik" },
      { id: 6, name: "Verwaltung" },
    ];
    answer = {
      ...data,
      netbox: true,
      // Mit „Verwalten“ stehen alle zur Wahl
      own_areas: [
        { id: 1, name: "Haustechnik", member: false, department_id: 5 },
        { id: 2, name: "IT", member: true, department_id: 6 },
        { id: 3, name: "Lager", member: false, department_id: null },
      ],
      departments,
    };
    fetched = { files: [{ name: "netbox_vlans.csv", data: "QQ==", size: 1, rows: 3 }], notes: [] };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Aus NetBox holen" }));
    const pick = (name: RegExp | string) => dialog.getByRole<HTMLInputElement>("radio", { name });
    const own = pick(/^IT/);
    expect(own.checked && pick("Verwaltung").checked).toBe(true);
    expect(own.closest("label")?.textContent).toContain("Du bist Mitglied");
    expect(dialog.getByText(/am Bereich „IT“ hinterlegt/)).toBeTruthy();
    // Die Abteilung folgt dem Bereich; hat er keine, ist sie wieder offen
    fireEvent.click(pick("Haustechnik"));
    expect(pick("Technik").checked).toBe(true);
    fireEvent.click(pick("Lager"));
    expect(pick("Technik").checked || pick("Verwaltung").checked).toBe(false);
    // Selbst gewählt bleibt sie, auch in der Vorschau
    fireEvent.click(pick("Technik"));
    fireEvent.click(pick(/^IT/));
    expect(pick("Technik").checked).toBe(true);
    expect(dialog.queryByText(/hinterlegt/)).toBeNull();
    fireEvent.click(pick(/^Alle Racks/));
    fireEvent.click(dialog.getByRole("button", { name: "Holen" }));
    await screen.findByRole("heading", { name: "Vorschau" });
    expect(requests.at(-1)?.body).toMatchObject({ area_id: 2, department_id: 5 });
    fireEvent.click(screen.getByRole("radio", { name: "Haustechnik" }));
    fireEvent.click(screen.getByRole("radio", { name: /^IT/ }));
    await waitFor(() =>
      expect(requests.at(-1)?.body).toMatchObject({ area_id: 2, department_id: 5 }),
    );
  });

  it("verlangt die Abteilung auch bei Dateien", async () => {
    const departments = [
      { id: 5, name: "Technik" },
      { id: 6, name: "Verwaltung" },
    ];
    answer = {
      ...data,
      own_areas: [...data.own_areas, { id: 2, name: "IT", member: true, department_id: null }],
      departments,
    };
    found = { ...preview, area_missing: 2, department_missing: 1 };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    const { container } = render(<ExchangePage />);
    await screen.findByRole("tab", { name: "Importieren" });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["Name\nA"], "racks.csv")] } });
    expect(await screen.findByText(/Bei 1 Eintrag fehlt die zuständige Abteilung/)).toBeTruthy();
    expect(
      screen.getByText(/Der Bereich und die zuständige Abteilung .* fehlen noch/),
    ).toBeTruthy();
    found = { ...preview, department_missing: 1 };
    fireEvent.click(screen.getByRole("radio", { name: "IT" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(await screen.findByText(/Bei 1 Eintrag fehlt die zuständige Abteilung/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Vorschau" })).toBeNull();
    found = preview;
    fireEvent.click(screen.getByRole("radio", { name: "Technik" }));
    expect(await screen.findByRole("heading", { name: "Vorschau" })).toBeTruthy();
    expect(requests.at(-1)?.body).toMatchObject({ area_id: 2, department_id: 5 });
  });

  it("wählt Änderungen an Vorhandenem nicht vor und merkt sich die Nummern", async () => {
    answer = { ...data, netbox: true };
    fetched = {
      files: [{ name: "netbox_geraete.csv", data: "QQ==", size: 1, rows: 1 }],
      notes: [],
    };
    found = {
      ...preview,
      links: 2,
      rows: [row("a", { status: "geaendert", held: true, title: "sw-1" })],
    };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Alle Racks/ }));
    fireEvent.click(screen.getByRole("button", { name: "Holen" }));
    expect(await screen.findByText(/1 Änderung ist nicht vorausgewählt/)).toBeTruthy();
    expect(screen.getByText(/2 vorhandene Einträge merken sich die Nummer/)).toBeTruthy();
    const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "sw-1 übernehmen" });
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(screen.queryByText(/nicht vorausgewählt/)).toBeNull();
    fireEvent.click(box);
    // Ohne gewählte Zeile bleiben die Nummern
    fireEvent.click(screen.getByRole("button", { name: "Nummern merken" }));
    fireEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    await screen.findByRole("heading", { name: "Ergebnis" });
    expect(requests.at(-1)?.body).toMatchObject({ rows: {} });
  });

  it("verweist auf die Hinweise, wenn sich nichts ändert", async () => {
    answer = { ...data, netbox: true };
    fetched = {
      files: [{ name: "netbox_geraete.csv", data: "QQ==", size: 1, rows: 1 }],
      notes: [],
    };
    const note = "In NetBox im Rack, aber ohne Höheneinheit („Position“): sw-1.";
    found = { ...preview, files: [{ ...file, notes: [note] }], rows: [] };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Alle Racks/ }));
    fireEvent.click(screen.getByRole("button", { name: "Holen" }));
    expect(await screen.findByText(/steht der Grund in den Hinweisen/)).toBeTruthy();
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.queryByText(/Alles steht schon so/)).toBeNull();
  });

  it("wählt nach der Raumwahl nicht vor, was erst jetzt etwas überschriebe", async () => {
    answer = { ...data, netbox: true };
    fetched = {
      files: [{ name: "netbox_geraete.csv", data: "QQ==", size: 1, rows: 1 }],
      notes: [],
    };
    const change = row("b", { status: "geaendert", title: "sw-1" });
    found = {
      ...preview,
      rows: [change, row("x", { title: "sw-2" })],
      places: [{ key: "Standort A / Server", racks: 1, room_id: 5 }],
      rooms: [
        { id: 4, name: "Verteiler" },
        { id: 5, name: "Server" },
      ],
    };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Aus NetBox holen" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Alle Racks/ }));
    fireEvent.click(screen.getByRole("button", { name: "Holen" }));
    await screen.findByRole("heading", { name: "Vorschau" });
    const box = () => screen.getByRole<HTMLInputElement>("checkbox", { name: "sw-1 übernehmen" });
    expect(box().checked).toBe(true);
    found = { ...found, rows: [{ ...change, held: true }, row("x", { title: "sw-2" })] };
    fireEvent.click(await screen.findByRole("radio", { name: "Verteiler" }));
    await waitFor(() => expect(box().checked).toBe(false));
    // Einmal bewusst gewählt, bleibt es bei der nächsten Raumwahl dabei
    fireEvent.click(box());
    const before = requests.length;
    fireEvent.click(await screen.findByRole("radio", { name: "Server" }));
    await waitFor(() => expect(requests.length).toBe(before + 1));
    await waitFor(() => expect(screen.queryByText("Wird gerechnet …")).toBeNull());
    expect(box().checked).toBe(true);
  });

  it("bietet NetBox nur mit eingerichteter Verbindung an", async () => {
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    await screen.findByRole("tab", { name: "Importieren" });
    expect(screen.queryByRole("button", { name: "Aus NetBox holen" })).toBeNull();
  });

  it("erklärt, warum das Importieren mit Leserecht nicht geht", async () => {
    answer = { ...data, tables: data.tables.map((table) => ({ ...table, can_import: false })) };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    expect(await screen.findByText(/Importieren kann, wer hier etwas pflegt/)).toBeTruthy();
  });
});
