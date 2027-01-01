import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DnsRecord, Zone, ZoneDetail } from "./api";
import { parseZonePath, reverseNet } from "./api";
import { behind, rackServer } from "./behindFixtures";
import { navigate, setLeaveGuard } from "../../router";
import { ZonePage } from "./ZonePage";
import { ZonesPage } from "./ZonesPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const zone: Zone = {
  id: 1,
  name: "example.com",
  kind: "oeffentlich",
  check: "oeffentlich",
  provider: "Anbieter A",
  department: null,
  contract: null,
  default_ttl: 3600,
  note: "",
  records: 3,
  problems: 1,
  accepted: 0,
  unchecked: 0,
  ok: 1,
  differing: 1,
  kept: 0,
  inactive: 0,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};

function record(id: number, name: string, type: string, extra: Partial<DnsRecord> = {}): DnsRecord {
  return {
    id,
    name,
    fqdn: name === "@" ? "example.com" : `${name}.example.com`,
    type,
    value: "192.0.2.10",
    ttl: null,
    active: true,
    checked: true,
    note: "",
    status: "ok",
    accepted: false,
    key: `${name}|${type}`,
    updated_at: "2026-12-01T08:00:00Z",
    updated_by: "Ina Beispiel",
    updated_by_oid: null,
    behind: null,
    ...extra,
  };
}

const detail: ZoneDetail = {
  zone,
  records: [
    record(1, "@", "A"),
    record(2, "www", "A", { status: "abweichend" }),
    record(3, "alt", "A", { active: false, status: "inaktiv" }),
  ],
  can_edit: true,
  types: ["A", "AAAA", "CNAME", "TXT"],
  checked_types: ["A", "AAAA", "CNAME", "TXT"],
  can_pick_contract: false,
  departments: [],
};

function stub(responses: Record<string, unknown>) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
      const body = responses[`${method} ${url}`];
      return new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200 });
    }),
  );
  return calls;
}

describe("parseZonePath", () => {
  it("liest nur Zahlen", () => {
    expect(parseZonePath("/bestand/netz/dns/12")).toBe(12);
    expect(parseZonePath("/bestand/netz/dns/abc")).toBeNull();
    expect(parseZonePath("/bestand/netz/dns")).toBeNull();
  });
});

describe("reverseNet", () => {
  it("nennt das Netz zu einer Reverse-Zone", () => {
    expect(reverseNet("113.0.203.in-addr.arpa")).toBe("203.0.113.0/24");
    expect(reverseNet("10.in-addr.arpa")).toBe("10.0.0.0/8");
    expect(reverseNet("0/26.113.0.203.in-addr.arpa")).toBeNull();
    expect(reverseNet("example.com")).toBeNull();
  });
});

describe("ZonesPage", () => {
  it("zeigt Abweichungen mit Soll und Antwort, Gruppen und den Stand", async () => {
    const row = {
      key: "www.example.com|A",
      fqdn: "www.example.com",
      type: "A",
      zone: "example.com",
      status: "abweichend",
      new: false,
      expected: ["192.0.2.10"],
      inactive: [],
      public: ["192.0.2.99"],
      missing: [],
      extra: [],
      notes: [],
      link: null,
    };
    stub({
      "GET /api/netz/zones": {
        zones: [zone, { ...zone, id: 3, name: "2.0.192.in-addr.arpa", problems: 0, differing: 0 }],
        can_edit: true,
        departments: [],
      },
      "GET /api/netz/abgleich": {
        rows: [
          row,
          { ...row, key: "alt|A", accepted: true },
          { ...row, key: "ok|A", status: "ok" },
          // Zone inzwischen gelöscht, das Ergebnis stammt noch von vorher
          { ...row, key: "weg|A", zone: "example.org" },
        ],
        result_run: { started_at: "2026-12-01T08:00:00Z" },
      },
    });
    render(<ZonesPage />);
    const todo = await screen.findByRole("region", { name: "1 Punkt zu klären" });
    expect(within(todo).getByText("192.0.2.99")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Reverse-Zonen/ })).toBeVisible();
    expect(screen.getByText("192.0.2.0/24")).toBeVisible();
    expect(screen.getByText("1 weicht ab")).toBeVisible();
    expect(screen.getByText("2 nicht geprüft")).toBeVisible();
    fireEvent.click(within(todo).getByRole("button", { name: "Klären, www.example.com A" }));
    expect(window.location.pathname + window.location.search).toBe(
      "/bestand/netz/dns/1?reiter=abgleich&auswahl=www.example.com%7CA",
    );
  });

  it("findet auch einzelne Einträge", async () => {
    stub({
      "GET /api/netz/zones": { zones: [zone], can_edit: false, departments: [] },
      "GET /api/netz/records/suche?q=192.0.2.10": {
        hits: [
          {
            id: 5,
            zone_id: 1,
            fqdn: "www.example.com",
            type: "A",
            value: "192.0.2.10",
            active: false,
          },
        ],
        more: true,
      },
    });
    render(<ZonesPage />);
    await screen.findByRole("link", { name: "example.com" });
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "192.0.2.10" } });
    const hits = await screen.findByRole("region", { name: "Einträge zur Suche" });
    expect(within(hits).getByRole("link", { name: "www.example.com" })).toHaveAttribute(
      "href",
      "/bestand/netz/dns/1?auswahl=5",
    );
    expect(within(hits).getByText("A (nicht aktiv)")).toBeVisible();
    expect(within(hits).getByText(/weitere Treffer/)).toBeVisible();
    expect(screen.getByText(/Keine Zone heißt so/)).toBeVisible();
  });

  it("sagt es, wenn die Suche nach Einträgen scheitert", async () => {
    stub({ "GET /api/netz/zones": { zones: [zone], can_edit: false, departments: [] } });
    render(<ZonesPage />);
    await screen.findByRole("link", { name: "example.com" });
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "gibt es nicht" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("hat nicht geklappt");
  });

  it("listet Zonen mit Abweichungen und filtert", async () => {
    stub({
      "GET /api/netz/zones": {
        zones: [
          zone,
          { ...zone, id: 2, name: "intern.example", kind: "intern", check: "keine", problems: 0 },
        ],
        can_edit: true,
        departments: [],
      },
    });
    render(<ZonesPage />);
    expect(await screen.findByRole("link", { name: "example.com" })).toHaveAttribute(
      "href",
      "/bestand/netz/dns/1",
    );
    expect(screen.getByText("2 Zonen")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Zu klären · 1" }));
    expect(screen.getByText("1 von 2 Zonen")).toBeVisible();
    expect(screen.queryByText("intern.example")).toBeNull();
  });

  it("öffnet „Zone anlegen“ im Fenster und prüft den Namen", async () => {
    const calls = stub({ "GET /api/netz/zones": { zones: [], can_edit: true, departments: [] } });
    render(<ZonesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Zone anlegen" }));
    const sheet = screen.getByRole("dialog", { name: "Zone anlegen" });
    fireEvent.change(within(sheet).getByLabelText(/Name der Zone/), { target: { value: "x y" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Zone anlegen" }));
    expect(within(sheet).getAllByText(/Trag den Namen der Zone ein/).length).toBeGreaterThan(0);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("bietet bei internen Zonen die internen DNS-Server als Prüfung an", async () => {
    const calls = stub({
      "GET /api/netz/zones": { zones: [], can_edit: true, departments: [] },
      "POST /api/netz/zones": { ...zone, id: 5, name: "intern.example", kind: "intern" },
    });
    render(<ZonesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Zone anlegen" }));
    const sheet = screen.getByRole("dialog", { name: "Zone anlegen" });
    fireEvent.change(within(sheet).getByLabelText(/Name der Zone/), {
      target: { value: "intern.example" },
    });
    fireEvent.click(within(sheet).getByRole("radio", { name: /^intern/ }));
    expect(within(sheet).getByRole("radio", { name: /interne DNS-Server/ })).toBeChecked();
    expect(within(sheet).queryByRole("radio", { name: /öffentlicher Resolver/ })).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Zone anlegen" }));
    await screen.findByRole("dialog", { name: "Zone anlegen" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toMatchObject({ kind: "intern", check: "intern" });
  });

  const departments = [
    { id: 3, name: "Abteilung A", short: "AA", color: "petrol" },
    { id: 4, name: "Abteilung B", short: "AB", color: "orange" },
  ];
  const owned = {
    zones: [
      { ...zone, id: 2, name: "example.net" },
      { ...zone, id: 3, name: "example.org", department: departments[1] },
      { ...zone, department: departments[0] },
    ],
    can_edit: true,
    departments,
  };

  it("zeigt die Abteilung in eigener Spalte, gruppiert nur im Kopf", async () => {
    stub({ "GET /api/netz/zones": owned });
    render(<ZonesPage />);
    expect(await screen.findByRole("columnheader", { name: "Zuständig" })).toBeVisible();
    const row = screen.getByRole("link", { name: "example.com" }).closest("tr")!;
    expect(within(row).getByText("Abteilung A")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "zustaendig" } });
    expect(screen.queryByRole("columnheader", { name: "Zuständig" })).toBeNull();
    const heads = screen.getAllByRole("button", { name: /1 Zone$/ });
    expect(heads.map((head) => head.textContent)).toEqual([
      expect.stringContaining("Abteilung A"),
      expect.stringContaining("Abteilung B"),
      expect.stringContaining("Ohne Abteilung"),
    ]);
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "abteilung b" } });
    expect(screen.getByRole("link", { name: "example.org" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "example.com" })).toBeNull();
  });

  it("zeigt über die Adresse nur die Zonen einer Abteilung", async () => {
    window.history.replaceState(null, "", "/bestand/netz/dns?abteilung=3");
    stub({ "GET /api/netz/zones": owned });
    render(<ZonesPage />);
    expect(await screen.findByRole("link", { name: "example.com" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "example.org" })).toBeNull();
    expect(screen.getByText("1 von 3 Zonen")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(screen.getByRole("link", { name: "example.org" })).toBeVisible();
    expect(window.location.search).not.toContain("abteilung");
  });

  it("findet Zonen ohne Abteilung und ordnet mehrere nach der Vorschau zu", async () => {
    const calls = stub({
      "GET /api/netz/zones": owned,
      "POST /api/netz/zones/bulk/preview": {
        total: 1,
        affected: 1,
        groups: [{ kind: "aendern", count: 1, reason: "" }],
        samples: [{ id: 2, title: "example.net", before: "ohne", after: "Abteilung B" }],
      },
      "POST /api/netz/zones/bulk/apply": { changed: 1, skipped: 0, queued: false },
    });
    render(<ZonesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Ohne Abteilung · 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(within(bar).getByText("1 Zone ausgewählt")).toBeVisible();
    fireEvent.click(within(bar).getByRole("button", { name: "Bearbeiten" }));
    const dialog = within(await screen.findByRole("dialog", { name: "1 Zone bearbeiten" }));
    fireEvent.click(dialog.getByRole("radio", { name: "Abteilung B" }));
    const save = await dialog.findByRole("button", { name: "1 Zone ändern" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/apply"))?.body).toMatchObject({
        ids: [2],
        action: "abteilung",
        value: 4,
      }),
    );
  });

  it("verlangt beim Anlegen die zuständige Abteilung", async () => {
    const calls = stub({ "GET /api/netz/zones": owned });
    window.history.replaceState(null, "", "/bestand/netz/dns?auswahl=neu");
    render(<ZonesPage />);
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/^Name/), { target: { value: "neu.example.com" } });
    fireEvent.click(dialog.getByRole("button", { name: "Zone anlegen" }));
    expect(dialog.getAllByText(/Wähl eine Abteilung\./)[0]).toBeVisible();
    fireEvent.click(dialog.getByRole("radio", { name: "Abteilung A" }));
    fireEvent.click(dialog.getByRole("button", { name: "Zone anlegen" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
        name: "neu.example.com",
        department_id: 3,
      }),
    );
  });

  it("zeigt Lesenden keinen Knopf zum Anlegen", async () => {
    stub({ "GET /api/netz/zones": { zones: [zone], can_edit: false, departments: [] } });
    render(<ZonesPage />);
    await screen.findByRole("link", { name: "example.com" });
    expect(screen.queryByRole("button", { name: "Zone anlegen" })).toBeNull();
  });
});

/** Abgleich mit einer offenen Abweichung in der Zone und zwei in einer anderen */
const zoneCheck = () => {
  const row = (fqdn: string, zoneName: string) => ({
    key: `${fqdn}|A`,
    fqdn,
    type: "A",
    zone: zoneName,
    status: "abweichend",
    new: false,
    expected: ["192.0.2.10"],
    inactive: [],
    public: ["192.0.2.99"],
    missing: ["192.0.2.10"],
    extra: ["192.0.2.99"],
    notes: [],
    link: null,
    can_adopt: true,
    stamp: "stand",
  });
  const run = {
    id: 1,
    started_at: "2026-12-01T08:00:00Z",
    status: "ok",
    counts: {},
    delegations: [],
    skipped_types: {},
  };
  const decided = (key: string) => ({
    key,
    fqdn: key.split("|")[0],
    type: "A",
    kind: "uebernommen",
    state: "stimmt",
    result: null,
    reason: "",
    by: "Ina Beispiel",
    by_oid: null,
    at: "2026-12-01T08:00:00Z",
  });
  return {
    enabled: true,
    interval_hours: 4,
    last_run: run,
    result_run: run,
    next_run_at: null,
    rows: [
      row("www.example.com", "example.com"),
      row("a.example.org", "example.org"),
      row("b.example.org", "example.org"),
    ],
    decided: [decided("www.example.com|A"), decided("a.example.org|A")],
    history: [
      { started_at: "2026-11-30T08:00:00Z", status: "ok", counts: {} },
      { started_at: "2026-12-01T08:00:00Z", status: "ok", counts: {} },
    ],
  };
};

describe("ZonePage, Reiter „Abgleich“", () => {
  it("zeigt nur die Abweichungen dieser Zone und führt zurück zu den Einträgen", async () => {
    const calls = stub({ "GET /api/netz/zones/1": detail, "GET /api/netz/abgleich": zoneCheck() });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?reiter=abgleich");
    render(<ZonePage id={1} />);
    expect(await screen.findByRole("button", { name: "www.example.com" })).toBeVisible();
    expect(screen.queryByText("a.example.org")).toBeNull();
    const tabs = screen.getByRole("navigation", { name: "Zone example.com" });
    expect(within(tabs).getByRole("link", { name: "Abgleich 1 offen" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Verlauf und Gruppen nach Zone gelten nur über alle Zonen
    expect(screen.queryByText("Verlauf der letzten 90 Tage")).toBeNull();
    expect(screen.queryByRole("option", { name: "nach Zone" })).toBeNull();
    expect(screen.getByText(/^1 Eintrag in den letzten 24 Stunden/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Alle Zonen jetzt prüfen" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Abgleich aller Zonen" })).toHaveAttribute(
      "href",
      "/bestand/netz/abgleich",
    );
    expect(screen.queryByRole("button", { name: "Eintrag anlegen" })).toBeNull();

    const zoneCalls = () => calls.filter((call) => call.url === "/api/netz/zones/1").length;
    const before = zoneCalls();
    fireEvent.click(within(tabs).getByRole("link", { name: "Einträge" }));
    expect(await screen.findByRole("button", { name: "Eintrag anlegen" })).toBeVisible();
    // Übernommenes ändert die Einträge, darum neu geladen
    expect(zoneCalls()).toBe(before + 1);
  });

  it("sucht je Reiter für sich und behält die Seite, wenn das Neuladen scheitert", async () => {
    const answers: Record<string, unknown> = {
      "GET /api/netz/zones/1": detail,
      "GET /api/netz/abgleich": zoneCheck(),
    };
    stub(answers);
    navigate("/bestand/netz/dns/1");
    render(<ZonePage id={1} />);
    fireEvent.change(await screen.findByLabelText("Suchen"), { target: { value: "alt" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === "/api/netz/abgleich"
          ? new Response(JSON.stringify(zoneCheck()), { status: 200 })
          : new Response("{}", { status: 503 }),
      ),
    );
    fireEvent.click(screen.getByRole("link", { name: "Abgleich 1 offen" }));
    expect(await screen.findByRole("button", { name: "www.example.com" })).toBeVisible();
    expect(screen.getByLabelText("Suchen")).toHaveValue("");
    expect(await screen.findByText("Die Zone konnte nicht neu geladen werden.")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "example.com" })).toBeVisible();
  });

  it("zeigt auch, was der Abgleich in einer genaueren Zone geprüft hat", async () => {
    const check = zoneCheck();
    stub({
      "GET /api/netz/zones/1": {
        ...detail,
        records: [record(2, "a", "A", { status: "abweichend", key: "a.example.org|A" })],
      },
      "GET /api/netz/abgleich": { ...check, rows: check.rows.slice(1) },
    });
    const key = encodeURIComponent("a.example.org|A");
    window.history.replaceState(null, "", `/bestand/netz/dns/1?reiter=abgleich&auswahl=${key}`);
    render(<ZonePage id={1} />);
    expect(
      await screen.findByRole("dialog", { name: "DNS-Eintrag: a.example.org (A)" }),
    ).toBeVisible();
    expect(screen.queryByText("b.example.org")).toBeNull();
  });

  it("öffnet nach „Zurück“ nicht wieder das Bearbeiten", async () => {
    stub({ "GET /api/netz/zones/1": detail, "GET /api/netz/abgleich": zoneCheck() });
    navigate("/bestand/netz/dns/1?auswahl=2");
    render(<ZonePage id={1} />);
    const sheet = await screen.findByRole("dialog", { name: "Eintrag www.example.com" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Bearbeiten" }));
    expect(screen.getByRole("dialog", { name: /bearbeiten$/ })).toBeVisible();
    act(() => {
      setLeaveGuard(null);
      navigate("/bestand/netz/dns/1?reiter=abgleich");
    });
    act(() => navigate("/bestand/netz/dns/1?auswahl=2"));
    expect(await screen.findByRole("dialog", { name: "Eintrag www.example.com" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: /bearbeiten$/ })).toBeNull();
  });

  it("gibt es nicht bei Zonen ohne Prüfung, auch nicht über einen Link", async () => {
    stub({
      "GET /api/netz/zones/1": { ...detail, zone: { ...zone, check: "keine", problems: 0 } },
    });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?reiter=abgleich");
    render(<ZonePage id={1} />);
    expect(await screen.findByRole("heading", { level: 2, name: "Einträge" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Zone example.com" })).toBeNull();
  });
});

describe("ZonePage", () => {
  it("zeigt Einträge, filtert nach Abweichung und öffnet einen Eintrag", async () => {
    stub({ "GET /api/netz/zones/1": detail });
    render(<ZonePage id={1} />);
    expect(await screen.findByRole("heading", { level: 1, name: "example.com" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Zurück: DNS-Zonen" })).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Anzeigen" }), {
      target: { value: "abweichung" },
    });
    expect(screen.getByText("1 von 3 Einträge")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "www" }));
    expect(window.location.search).toBe("?auswahl=2");
    const sheet = screen.getByRole("dialog", { name: "Eintrag www.example.com" });
    expect(within(sheet).getByText("abweichend")).toBeVisible();
    expect(
      within(sheet).getByRole("link", { name: "Vergleichen und entscheiden" }),
    ).toHaveAttribute("href", "/bestand/netz/dns/1?reiter=abgleich&auswahl=www%7CA");
    // Im Blatt steht der Eintrag nur zum Lesen
    expect(within(sheet).queryByLabelText(/^Wert/)).toBeNull();
  });

  it("zeigt Gerät und Typ, filtert nach Art und klappt die Filter ein", async () => {
    const found = behind({
      state: "geraet",
      device: rackServer,
      way: [
        { label: "Name", text: "srv.example.com", link: null },
        { label: "Server, 10.0.0.0/24", text: "10.0.0.1", link: "/bestand/netz/netze/1" },
      ],
    });
    stub({
      "GET /api/netz/zones/1": {
        ...detail,
        records: [
          record(1, "www", "CNAME", { value: "srv", behind: found }),
          record(2, "frei", "A", { behind: behind({ state: "fremd" }) }),
          record(3, "@", "TXT", { value: "v=spf1 -all" }),
          record(4, "@", "MX", { value: "10 mail.example.com." }),
        ],
      },
    });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?auswahl=1");
    render(<ZonePage id={1} />);
    const sheet = await screen.findByRole("dialog", { name: "Eintrag www.example.com" });
    const way = within(sheet).getByRole("list", { name: "Weg zum Gerät" });
    expect(within(way).getAllByRole("listitem")).toHaveLength(3);
    const table = screen.getByRole("region", { name: "Einträge von example.com" });
    expect(within(table).getByRole("link", { name: "srv-web-01" })).toBeVisible();
    expect(within(table).getByText("nicht bei uns")).toBeVisible();
    expect(within(table).getByText("SPF")).toBeVisible();
    // Art: Filter und Legende
    fireEvent.click(screen.getByRole("button", { name: "Mail 2" }));
    expect(screen.getByText("2 von 4 Einträge")).toBeVisible();
    expect(within(table).queryByText("srv-web-01")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter einklappen" }));
    expect(screen.queryByRole("group", { name: "Art" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(screen.getByText("4 Einträge")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Filter ausklappen" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Suchen" }), {
      target: { value: "serverraum" },
    });
    expect(screen.getByText("1 von 4 Einträge")).toBeVisible();
  });

  it("bearbeitet einen Eintrag im Fenster, das Blatt bleibt dahinter offen", async () => {
    const calls = stub({ "GET /api/netz/zones/1": detail, "PUT /api/netz/records/2": {} });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?auswahl=2");
    render(<ZonePage id={1} />);
    const sheet = await screen.findByRole("dialog", { name: "Eintrag www.example.com" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Bearbeiten" }));
    const dialog = screen.getByRole("dialog", { name: /^Eintrag www .* bearbeiten$/ });
    expect(within(dialog).getByText(/den Abgleich dieser Zone/)).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText(/^Wert/), { target: { value: "192.0.2.77" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("Der Eintrag ist gespeichert.")).toBeVisible();
    expect(screen.queryByRole("dialog", { name: /bearbeiten$/ })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Eintrag www.example.com" })).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
      value: "192.0.2.77",
    });
  });

  it("legt mehrere Einträge nacheinander an", async () => {
    const calls = stub({
      "GET /api/netz/zones/1": detail,
      "POST /api/netz/zones/1/records": {
        ...detail.records[0],
        fqdn: "neu.example.com",
        type: "A",
      },
    });
    render(<ZonePage id={1} />);
    fireEvent.click(await screen.findByRole("button", { name: "Eintrag anlegen" }));
    const dialog = screen.getByRole("dialog", { name: "Eintrag anlegen" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Anlegen und nächsten eintragen" }));
    expect(within(dialog).getAllByText(/Trag den Wert ein/).length).toBeGreaterThan(0);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "neu" } });
    fireEvent.change(within(dialog).getByLabelText(/^Wert/), { target: { value: "192.0.2.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Anlegen und nächsten eintragen" }));
    expect(await screen.findByText("Der Eintrag neu.example.com (A) ist angelegt.")).toBeVisible();
    const again = screen.getByRole("dialog", { name: "Eintrag anlegen" });
    expect(within(again).getByLabelText(/^Name/)).toHaveValue("");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("löscht mehrere Einträge erst nach der Vorschau", async () => {
    const calls = stub({
      "GET /api/netz/zones/1": detail,
      "POST /api/netz/records/bulk/preview": {
        total: 3,
        affected: 3,
        groups: [{ kind: "loeschen", count: 3, reason: "" }],
        samples: [],
      },
      "POST /api/netz/records/bulk/apply": { affected: 3, unchanged: 0, skipped: 0 },
    });
    render(<ZonePage id={1} />);
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    await screen.findByRole("alertdialog");
    expect(calls.some((call) => call.url.endsWith("/bulk/apply"))).toBe(false);
    expect(calls.find((call) => call.url.endsWith("/bulk/preview"))?.body).toEqual({
      ids: [1, 3, 2],
      action: "loeschen",
    });
  });

  it("zerlegt einen SPF-Eintrag und nennt, was die Dienste kosten", async () => {
    const spf = {
      ...detail.records[0],
      id: 7,
      type: "TXT",
      fqdn: "example.com",
      value: '"v=spf1 mx include:mail.example.net ~all"',
      active: true,
    };
    const calls = stub({
      "GET /api/netz/zones/1": { ...detail, records: [...detail.records, spf] },
      "GET /api/netz/records/7/spf": {
        available: true,
        texts: { "mail.example.net": ["v=spf1 a ip4:192.0.2.0/27 -all"] },
      },
    });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?auswahl=7");
    render(<ZonePage id={1} canCheckMail />);
    const sheet = await screen.findByRole("dialog", { name: "Eintrag example.com" });
    expect(
      await within(sheet).findByText(/1 eigene Angabe und 1 eingebundener Dienst/),
    ).toBeVisible();
    expect(within(sheet).getByText("2 Abfragen")).toBeVisible();
    fireEvent.click(within(sheet).getByText("2 Bestandteile darin ansehen"));
    expect(await within(sheet).findByText(/192\.0\.2\.0 bis 192\.0\.2\.31/)).toBeVisible();
    expect(
      within(sheet).getByRole("link", { name: "example.com im Mail-Check prüfen" }),
    ).toHaveAttribute("href", expect.stringMatching(/mail-check\?domain=example\.com$/));
    expect(calls.filter((call) => call.url.endsWith("/spf"))).toHaveLength(1);
  });

  it("nennt eine Mindestzahl, wenn die Dienste nicht abrufbar sind", async () => {
    const spf = {
      ...detail.records[0],
      id: 7,
      type: "TXT",
      fqdn: "example.com",
      value: "v=spf1 include:mail.example.net include:constructor -all mx",
      active: true,
    };
    stub({
      "GET /api/netz/zones/1": { ...detail, records: [spf] },
      "GET /api/netz/records/7/spf": { available: false, texts: {} },
    });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?auswahl=7");
    render(<ZonePage id={1} />);
    expect(await screen.findByText("Nicht alle Dienste abgerufen")).toBeVisible();
    expect(screen.getByText(/mindestens/)).toBeVisible();
    expect(screen.getByText(/Steht hinter „all“/)).toBeVisible();
    expect(screen.queryByRole("link", { name: /im Mail-Check prüfen/ })).toBeNull();
  });

  it("zeigt sehr lange Einträge nur zum Teil", async () => {
    const terms = Array.from({ length: 130 }, (_, index) => `falsch${index}: ip4:192.0.2.1`);
    const spf = {
      ...detail.records[0],
      id: 7,
      type: "TXT",
      fqdn: "example.com",
      value: `v=spf1 ${terms.join(" ")} -all`,
      active: true,
    };
    stub({ "GET /api/netz/zones/1": { ...detail, records: [spf] } });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?auswahl=7");
    render(<ZonePage id={1} />);
    expect(await screen.findByText("+ 31 weitere Bestandteile")).toBeVisible();
    expect(screen.getByText("+ 110 weitere Hinweise")).toBeVisible();
  });

  it("blättert im Blatt durch die gezeigten Einträge", async () => {
    stub({ "GET /api/netz/zones/1": detail });
    render(<ZonePage id={1} />);
    fireEvent.click(await screen.findByRole("button", { name: "www" }));
    const before = window.location.search;
    fireEvent.click(screen.getByRole("button", { name: /Vorige/ }));
    expect(window.location.search).not.toBe(before);
    fireEvent.click(screen.getByRole("button", { name: /Nächste/ }));
    expect(window.location.search).toBe(before);
  });

  it("meldet eine Zone, die es nicht mehr gibt", async () => {
    stub({});
    render(<ZonePage id={9} />);
    expect(await screen.findByText("Diese Zone gibt es nicht mehr.")).toBeVisible();
  });

  it("zeigt Lesenden keine Auswahl und kein Formular", async () => {
    stub({ "GET /api/netz/zones/1": { ...detail, can_edit: false } });
    window.history.replaceState(null, "", "/bestand/netz/dns/1?auswahl=1");
    render(<ZonePage id={1} />);
    const sheet = await screen.findByRole("dialog", { name: "Eintrag example.com" });
    expect(within(sheet).queryByRole("button", { name: "Speichern" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Angezeigte wählen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Eintrag anlegen" })).toBeNull();
  });
});
