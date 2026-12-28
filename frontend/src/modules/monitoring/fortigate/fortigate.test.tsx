import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  FgAdminSettings,
  FgChanges,
  FgExits,
  FgPath,
  FgFindings,
  FgObjects,
  FgOverview,
  FgPolicies,
  FgPolicy,
  FgRules,
} from "./api";
import { FortigateAdminPage } from "./FortigateAdminPage";
import { FortigateChangesPage } from "./FortigateChangesPage";
import { FortigateFindingsPage } from "./FortigateFindingsPage";
import { bundleLinks, FortigateInternetPage, placeLabel } from "./FortigateInternetPage";
import { FortigatePathPage } from "./FortigatePathPage";
import { FortigateUnusedPage } from "./FortigateUnusedPage";
import { FortigateObjectsPage, FortigateOverviewPage } from "./FortigatePages";
import { FortigatePoliciesPage } from "./FortigatePoliciesPage";
import { bySection, protection } from "./policies";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const overview: FgOverview = {
  configured: true,
  can_refresh: false,
  devices: [
    {
      id: 1,
      name: "fw-edge",
      hostname: "fw-edge",
      model: "FortiGate 200G",
      version: "v7.6.1",
      ha: "Aktiv-Passiv · 2 Mitglieder",
      fabric: "Root",
      policies: 4,
      last_run_at: "2026-11-28T10:00:00Z",
      last_ok: true,
      error: null,
      data_at: "2026-11-28T10:00:00Z",
      notes: [],
    },
    {
      id: 2,
      name: "fw-standort-b",
      hostname: "fw-standort-b",
      model: "",
      version: "",
      ha: "kein HA",
      fabric: "Mitglied",
      policies: 0,
      last_run_at: "2026-11-28T10:00:00Z",
      last_ok: false,
      error: "Das Gerät ist nicht erreichbar.",
      data_at: null,
      notes: [],
    },
  ],
  sync: [
    {
      device: "fw-edge",
      role: "Quelle",
      synchronisiert: 5,
      lokal: 2,
      abweichend: 1,
      kandidaten: 0,
    },
  ],
  reachable: 1,
  policies: 4,
  disabled: 0,
  changes_24h: 2,
  findings: { hoch: 1, mittel: 2, hinweis: 3, excepted: 1 },
};

const policy: FgPolicy = {
  findings: [
    { code: "wan_any_internal", rule: "Aus dem Internet von überall nach innen", severity: "hoch" },
  ],
  device: "fw-edge",
  id: 7,
  position: 3,
  group: "",
  name: "Fernwartung Altsystem",
  status: true,
  srcintf: ["wan1"],
  dstintf: ["lan"],
  srcaddr: ["all"],
  dstaddr: ["VIP-Fernwartung"],
  srcaddr_negate: false,
  dstaddr_negate: false,
  internet_service: [],
  service: ["ALL"],
  service_negate: false,
  action: "accept",
  nat: "VIP",
  poolname: [],
  schedule: "always",
  log: "disable",
  profiles: {},
  users: [],
  comments: "<b>nicht fett</b>",
  hits: 41,
  last_used: "2026-11-25T10:00:00Z",
  first_used: null,
  bytes: null,
  open: { srcintf: false, dstintf: false, srcaddr: true, dstaddr: false, service: true },
  pair: "wan1 → lan",
  match: "",
};

const policies: FgPolicies = {
  rows: [
    policy,
    {
      ...policy,
      id: 12,
      position: 1,
      name: "LAN ins Internet",
      group: "10_INTERNET",
      srcaddr: ["Netz-Buero"],
      open: { ...policy.open, srcaddr: false, service: false },
      service: ["HTTPS"],
      findings: [],
    },
  ],
  total: 9,
  devices: ["fw-edge", "fw-standort-b"],
  pairs: ["wan1 → lan"],
  query: "",
  sections: {
    "fw-edge": [
      { name: "10_INTERNET", first: 1, last: 2 },
      { name: "20_VON-AUSSEN", first: 3, last: 3 },
    ],
  },
  contents: {
    "fw-edge": {
      addresses: { "Netz-Buero": "10.20.30.0/24", "VIP-Fernwartung": "192.0.2.10 → 10.20.30.50" },
      services: { ALL: "alle Dienste", HTTPS: "TCP 443" },
    },
  },
};

const objects: FgObjects = {
  kind: "address_groups",
  sync_bar: overview.sync,
  unused: 4,
  rows: [
    {
      name: "Grp-Server",
      sync: { state: "abweichend", label: "Sync abweichend", candidate: false },
      value: "unterschiedlich je Gerät",
      same_value: false,
      devices: [
        {
          device: "fw-edge",
          value: "3 Mitglieder",
          fabric: true,
          members: ["srv-a", "srv-b"],
          groups: [],
          comment: "",
        },
        {
          device: "fw-standort-b",
          value: "2 Mitglieder",
          fabric: true,
          members: ["srv-a"],
          groups: [],
          comment: "",
        },
      ],
      uses: 2,
      used_in: [
        { device: "fw-edge", id: 31, name: "Büro zu Servern", field: "Ziel", via_group: false },
      ],
      match: "",
      member_table: [
        { member: "srv-a", devices: { "fw-edge": true, "fw-standort-b": true } },
        { member: "srv-b", devices: { "fw-edge": true, "fw-standort-b": false } },
      ],
    },
  ],
  counts: { addresses: 10, address_groups: 1, services: 5, service_groups: 1, vips: 1 },
  devices: ["fw-edge", "fw-standort-b"],
  query: "",
};

const rules: FgRules = {
  rules: [
    {
      code: "any_any_all",
      severity: "hoch",
      title: "Alles erlaubt (any/any/ALL)",
      description: "Erlaubt Quelle „all“, Ziel „all“ und alle Dienste.",
      active: true,
    },
    {
      code: "no_hits",
      severity: "hinweis",
      title: "Keine Treffer im Zeitraum",
      description: "Die Policy hatte im eingestellten Zeitraum keinen Treffer.",
      active: true,
    },
  ],
  sensitive: ["dmz-server"],
  unused_days: 90,
  unused_days_options: [30, 60, 90, 180, 365],
};

const findings: FgFindings = {
  rows: [
    {
      key: "fw-edge|wan_any_internal|policy:7",
      code: "wan_any_internal",
      rule: "Aus dem Internet von überall nach innen",
      severity: "hoch",
      device: "fw-edge",
      label: "Policy 7 „Fernwartung Altsystem“",
      detail: "Von wan1 mit Quelle „all“ nach lan.",
      policy_id: 7,
      since: "2026-11-28T10:00:00Z",
      link: "/monitoring/fortigate/policies?geraet=fw-edge&q=%237&auswahl=fw-edge%3A7",
      exception: null,
    },
    {
      key: "|name_differs|addresses:srv-app",
      code: "name_differs",
      rule: "Gleicher Name, anderer Inhalt",
      severity: "mittel",
      device: "",
      label: "srv-app",
      detail: "fw-core: 10.20.31.10/32; fw-edge: 10.20.31.11/32",
      policy_id: null,
      since: null,
      link: "/monitoring/fortigate/objekte?art=addresses&q=srv-app&auswahl=srv-app",
      exception: null,
    },
  ],
  counts: { hoch: 1, mittel: 1, hinweis: 0 },
  excepted: 0,
  devices: ["fw-edge", "fw-core"],
  rules: rules.rules,
  can_except: true,
};

function stub(routes: Record<string, unknown>, calls: string[] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      const key = Object.keys(routes).find((prefix) => `${method} ${url}`.startsWith(prefix));
      if (!key) {
        return new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
      }
      return new Response(JSON.stringify(routes[key]), { status: 200 });
    }),
  );
  return calls;
}

describe("FortiGate", () => {
  it("zeigt Übersicht mit Geräten und den Fehler eines Geräts", async () => {
    stub({ "GET /api/monitoring/fortigate/overview": overview });
    render(<FortigateOverviewPage roles={["FortiGate.Reader"]} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Übersicht" })).toBeInTheDocument();
    expect(screen.getByText("1 nicht erreichbar")).toBeInTheDocument();
    expect(screen.getByText(/fw-standort-b: Das Gerät ist nicht erreichbar/)).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /fw-edge/ })).toHaveTextContent("Aktiv-Passiv");
    expect(screen.queryByRole("button", { name: "Jetzt abrufen" })).not.toBeInTheDocument();
  });

  it("führt mit „Racks & Kabel“ zu den Access Points je Gerät", async () => {
    const [first] = overview.devices;
    const point = (id: number, state: string, firewall: string) => ({
      id,
      device: { state, firewall },
    });
    const calls = stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/racks/access-points/liste": [
        point(1, "online", first!.name),
        point(2, "offline", first!.name),
        point(3, "", ""),
      ],
    });
    render(<FortigateOverviewPage roles={["FortiGate.Reader", "Racks.Reader"]} />);
    const list = "/bestand/racks/access-points";
    expect(
      await screen.findByRole("link", { name: `2 Access Points an ${first!.name} ansehen` }),
    ).toHaveAttribute("href", `${list}?q=${first!.name}`);
    expect(screen.getByRole("link", { name: "Liste öffnen" })).toHaveAttribute("href", list);
    expect(screen.getByRole("link", { name: "1 offline oder fehlt" })).toHaveAttribute(
      "href",
      `${list}?ansicht=offline`,
    );
    cleanup();
    calls.length = 0;
    render(<FortigateOverviewPage roles={["FortiGate.Reader"]} />);
    await screen.findByRole("table");
    expect(screen.queryByText("Access Points")).toBeNull();
    expect(calls.some((call) => call.includes("/racks/"))).toBe(false);
  });

  it("markiert offene Felder und zeigt die Detailansicht", async () => {
    const calls = stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/policies": policies,
    });
    render(<FortigatePoliciesPage roles={["FortiGate.Reader", "FortiGate.Editor"]} />);
    const table = await screen.findByRole("table", { name: "Policies" });
    const row = within(table).getByRole("row", { name: /Fernwartung Altsystem/ });
    expect(within(row).getAllByText("(offen)")).toHaveLength(2);
    expect(screen.getByText("2 von 2 Policies auf fw-edge")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "fw-edge (2)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "fw-standort-b (0)" })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Fernwartung Altsystem" }));
    const detail = await screen.findByRole("dialog", { name: "Detail der Policy" });
    expect(
      within(detail).getByRole("heading", { name: "Fernwartung Altsystem" }),
    ).toBeInTheDocument();
    expect(within(detail).getByText("<b>nicht fett</b>")).toBeInTheDocument();
    expect(window.location.search).toContain("auswahl=fw-edge%3A7");
    expect(screen.getByRole("button", { name: "Jetzt abrufen" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Excel-Export" })).toHaveAttribute(
      "href",
      "/api/monitoring/fortigate/policies.xlsx?device=fw-edge",
    );
    fireEvent.change(screen.getByRole("searchbox", { name: "Suchen" }), {
      target: { value: "10.20.30.15" },
    });
    await waitFor(() =>
      expect(calls.some((call) => call.includes("policies?q=10.20.30.15"))).toBe(true),
    );
  });

  it("öffnet das Detail als Blatt, blättert und schließt per Knopf und Esc", async () => {
    stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/policies": policies,
    });
    render(<FortigatePoliciesPage roles={["FortiGate.Reader"]} />);
    const table = await screen.findByRole("table", { name: "Policies" });
    expect(screen.queryByRole("dialog", { name: "Detail der Policy" })).toBeNull();
    // Vorgabe: nach Gruppe, in der Reihenfolge des Geräts
    const heads = within(table).getAllByRole("rowheader", { name: /Pos\./ });
    expect(heads.map((head) => head.textContent)).toEqual([
      "10_INTERNET1 von 2 Policies · Pos. 1 bis 241 Treffer",
      "20_VON-AUSSEN1 Policy · Pos. 31 mit Befund · 41 Treffer",
    ]);
    const row = within(table).getByRole("row", { name: /LAN ins Internet/ });
    // Ganze Zeile: Klick auf die Treffer öffnet das Detail
    fireEvent.click(within(row).getByText("41"));
    const detail = await screen.findByRole("dialog", { name: "Detail der Policy" });
    expect(within(detail).getByRole("heading", { name: "LAN ins Internet" })).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: "Vorherige" })).toBeDisabled();
    // Blättern in der Reihenfolge der Liste, über die Gruppen hinweg
    fireEvent.click(within(detail).getByRole("button", { name: "Nächste" }));
    expect(
      await within(screen.getByRole("dialog", { name: "Detail der Policy" })).findByRole(
        "heading",
        { name: "Fernwartung Altsystem" },
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Detail schließen" }));
    expect(screen.queryByRole("dialog", { name: "Detail der Policy" })).toBeNull();
    expect(window.location.search).not.toContain("auswahl=");

    fireEvent.click(within(table).getByRole("button", { name: "LAN ins Internet" }));
    await screen.findByRole("dialog", { name: "Detail der Policy" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Detail der Policy" })).toBeNull();

    // Schnellfilter und Ansichten
    fireEvent.click(screen.getAllByRole("button", { name: /^Mit Befunden/ })[0]!);
    expect(within(table).queryByRole("row", { name: /LAN ins Internet/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Nach Interface-Paar" }));
    expect(window.location.search).toContain("gruppe=paare");
    expect(within(table).getByRole("button", { name: /wan1 → lan/ })).toHaveTextContent("1 Policy");
    fireEvent.click(screen.getByRole("button", { name: "Ohne Gruppen" }));
    expect(within(table).queryByRole("button", { name: /wan1 → lan/ })).toBeNull();
    // „Filter aufheben“ stellt auch die Ansicht wieder her
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(within(table).getByRole("button", { name: /10_INTERNET/ })).toBeInTheDocument();
  });

  it("klappt Gruppen zu, zeigt Schutz und auf Wunsch IPs und Ports", async () => {
    stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/policies": policies,
    });
    render(<FortigatePoliciesPage roles={["FortiGate.Reader"]} />);
    const table = await screen.findByRole("table", { name: "Policies" });
    const row = within(table).getByRole("row", { name: /LAN ins Internet/ });
    expect(row).toHaveTextContent("Erlaubt");
    expect(row).toHaveTextContent("keine Profile");
    expect(row).toHaveTextContent("Log: aus");
    // Am Ende steht, was ohne passende Policy geschieht
    expect(within(table).getByRole("row", { name: /Alles Übrige/ })).toHaveTextContent("Gesperrt");

    expect(within(table).queryByText("10.20.30.0/24")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "IPs und Ports zeigen" }));
    expect(within(row).getByText("10.20.30.0/24")).toBeInTheDocument();
    expect(within(row).getByText("TCP 443")).toBeInTheDocument();

    const toggle = within(table).getByRole("button", { name: /10_INTERNET/ });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(table).queryByRole("row", { name: /LAN ins Internet/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Alle zuklappen" }));
    expect(within(table).queryByRole("row", { name: /Fernwartung/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Alle aufklappen" }));
    expect(within(table).getByRole("row", { name: /LAN ins Internet/ })).toBeInTheDocument();
  });

  it("weist darauf hin, wenn ein Gerät keine Gruppen hat", async () => {
    stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/policies": {
        ...policies,
        sections: { "fw-edge": [{ name: "", first: 1, last: 3 }] },
      },
    });
    render(<FortigatePoliciesPage roles={["FortiGate.Reader"]} />);
    expect(await screen.findByText(/liegen keine Gruppen vor/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ohne Gruppe ?\d/ })).toBeInTheDocument();
  });

  it("hält gleichnamige Gruppen getrennt, auch wenn die Suche die Gruppe dazwischen ausblendet", () => {
    const sections = [
      { name: "A", first: 1, last: 2 },
      { name: "B", first: 3, last: 3 },
      { name: "A", first: 4, last: 4 },
    ];
    const rows = [1, 4].map((position) => ({ ...policy, id: position, position }));
    expect(bySection(rows, sections).map((block) => [block.title, block.info])).toEqual([
      ["A", "1 von 2 Policies · Pos. 1 bis 2 · Abschnitt 1 von 2"],
      ["A", "1 Policy · Pos. 4 · Abschnitt 2 von 2"],
    ]);
    // „no-inspection“ ist kein Schutz
    expect(protection({ profiles: { ssl: "no-inspection" } })).toEqual([]);
    expect(protection({ profiles: { ssl: "certificate-inspection" } })).toEqual(["ssl"]);
  });

  it("zeigt lange Listen gekürzt in der Tabelle und vollständig im Detail", async () => {
    const many = Array.from({ length: 15 }, (_, i) => `Netz-${String(i + 1).padStart(2, "0")}`);
    const first = policies.rows[0]!;
    stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/policies": {
        ...policies,
        rows: [{ ...first, srcaddr: many, srcaddr_negate: false }],
        total: 1,
      },
    });
    render(<FortigatePoliciesPage roles={["FortiGate.Reader"]} />);
    const table = await screen.findByRole("table", { name: "Policies" });
    const quelle = within(table).getByRole("list", { name: "Quelle" });
    expect(within(quelle).getAllByRole("listitem")).toHaveLength(3);
    expect(within(table).getByText("+ 12 weitere")).toBeInTheDocument();

    // Treffer der Suche rücken nach vorn
    fireEvent.change(screen.getByRole("searchbox", { name: "Suchen" }), {
      target: { value: "Netz-14" },
    });
    await waitFor(() =>
      expect(
        within(within(table).getByRole("list", { name: "Quelle" })).getAllByRole("listitem")[0],
      ).toHaveTextContent("Netz-14"),
    );

    fireEvent.click(within(table).getByRole("button", { name: first.name }));
    const detail = await screen.findByRole("dialog", { name: "Detail der Policy" });
    const all = within(detail).getByRole("list", { name: "Quelle" });
    expect(within(detail).getByText("15 Einträge")).toBeInTheDocument();
    expect(within(all).getAllByRole("listitem")).toHaveLength(12);
    fireEvent.click(within(detail).getByRole("button", { name: "Alle 15 zeigen" }));
    expect(within(all).getAllByRole("listitem")).toHaveLength(15);
    expect(within(detail).getByRole("button", { name: "Weniger zeigen" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("zeigt Mitglieder je Gerät und Verweise auf Policies", async () => {
    window.history.replaceState(null, "", "/monitoring/fortigate/objekte?art=address_groups");
    stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/objects": objects,
    });
    render(<FortigateObjectsPage />);
    const table = await screen.findByRole("table", { name: "Adressgruppen" });
    fireEvent.click(within(table).getByRole("button", { name: "Grp-Server" }));
    const detail = await screen.findByRole("complementary", { name: "Detail des Objekts" });
    const members = within(detail).getByRole("row", { name: /srv-b/ });
    expect(members).toHaveTextContent("fehlt");
    expect(within(detail).getByRole("link", { name: /Policy #31/ })).toHaveAttribute(
      "href",
      "/monitoring/fortigate/policies?geraet=fw-edge&q=%2331&auswahl=fw-edge%3A31",
    );
    expect(within(table).getByText("Sync abweichend")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nur unbenutzte anzeigen (4)" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Objekt-Synchronisierung" })).toHaveTextContent(
      "1 abweichend",
    ); // Esc schließt das Detail, der Fokus geht zurück auf die Zeile
    fireEvent.keyDown(within(detail).getByRole("link", { name: /Policy #31/ }), { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Detail des Objekts" })).toBeNull(),
    );
    expect(within(table).getByRole("button", { name: "Grp-Server" })).toHaveFocus();
  });

  it("zeigt das Zertifikat eines Geräts und bestätigt es erst nach Rückfrage", async () => {
    const device = {
      id: 7,
      name: "fw-edge",
      url: "https://fw-edge.example.com",
      enabled: true,
      token_set: true,
      last_run_at: null,
      last_ok: false,
      last_error: "Das Zertifikat des Geräts ist nicht vertrauenswürdig.",
      cert_fingerprint: null,
      cert_not_after: null,
      cert_pinned_at: null,
      analyzer_name: null,
      serials: [],
    };
    const settings: FgAdminSettings = {
      interval_minutes: 60,
      intervals: [60],
      retention_months: 3,
      ca_set: false,
      analyzer_enabled: false,
      analyzer_url: "",
      analyzer_adom: "root",
      analyzer_key_set: false,
      analyzer_cert_fingerprint: null,
      analyzer_cert_not_after: null,
      analyzer_cert_pinned_at: null,
      token_storage_available: true,
      devices: [device],
    };
    const fingerprint = Array.from({ length: 32 }, () => "AB").join(":");
    const calls = stub({
      "GET /api/admin/settings/fortigate/rules": rules,
      "GET /api/admin/settings/fortigate": settings,
      "POST /api/admin/settings/fortigate/devices/7/certificate": {
        fingerprint,
        sha256: "ab".repeat(32),
        subject: "CN=FGT60FTK00000000",
        issuer: "CN=FGT60FTK00000000",
        self_signed: true,
        not_before: "2026-01-01T00:00:00Z",
        not_after: "2036-01-01T00:00:00Z",
        expired: false,
        pinned: false,
      },
      "PUT /api/admin/settings/fortigate/devices/7/certificate": {
        ...settings,
        devices: [
          {
            ...device,
            cert_fingerprint: fingerprint,
            cert_not_after: "2036-01-01T00:00:00Z",
            cert_pinned_at: "2026-11-29T10:00:00Z",
          },
        ],
      },
    });
    render(<FortigateAdminPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Zertifikat prüfen" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Zertifikat von fw-edge bestätigen?",
    });
    expect(dialog).toHaveTextContent(fingerprint);
    expect(dialog).toHaveTextContent("selbst signiert");
    expect(calls.some((call) => call.startsWith("PUT"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bestätigen" }));
    await waitFor(() =>
      expect(calls).toContain("PUT /api/admin/settings/fortigate/devices/7/certificate"),
    );
    expect(await screen.findByText("bestätigt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bestätigung aufheben" })).toBeInTheDocument();
  });

  it("ordnet einer FortiGate ihr Gerät im FortiAnalyzer zu", async () => {
    const device = {
      id: 7,
      name: "fw-neu",
      url: "https://fw-neu.example.com",
      enabled: true,
      token_set: true,
      last_run_at: null,
      last_ok: true,
      last_error: null,
      cert_fingerprint: null,
      cert_not_after: null,
      cert_pinned_at: null,
      analyzer_name: null,
      serials: ["FGT00000000E", "FGT00000000F"],
    };
    const settings: FgAdminSettings = {
      interval_minutes: 60,
      intervals: [60],
      retention_months: 3,
      ca_set: false,
      analyzer_enabled: true,
      analyzer_url: "https://faz.example.com",
      analyzer_adom: "root",
      analyzer_key_set: true,
      analyzer_cert_fingerprint: null,
      analyzer_cert_not_after: null,
      analyzer_cert_pinned_at: null,
      token_storage_available: true,
      devices: [device],
    };
    const calls = stub({
      "GET /api/admin/settings/fortigate/analyzer/devices": {
        devices: [
          { name: "fw-b", hostname: "fw-b", sn: "FGT00000000B" },
          { name: "fw-edge", hostname: "fw-edge-1", sn: "FGT00000000E" },
        ],
      },
      "PUT /api/admin/settings/fortigate/devices/7/analyzer": {
        ...settings,
        devices: [{ ...device, analyzer_name: "fw-edge" }],
      },
      "GET /api/admin/settings/fortigate/rules": rules,
      "GET /api/admin/settings/fortigate": settings,
    });
    render(<FortigateAdminPage />);
    const section = await screen.findByRole("region", { name: "Geräte im FortiAnalyzer" });
    expect(within(section).getByText("Automatisch")).toBeInTheDocument();
    fireEvent.click(
      within(section).getByRole("button", { name: "Geräte aus dem FortiAnalyzer lesen" }),
    );
    const select = await within(section).findByRole("combobox", {
      name: "Gerät im FortiAnalyzer für fw-neu",
    });
    expect(
      within(select).getByRole("option", { name: "fw-edge (fw-edge-1, FGT00000000E)" }),
    ).toBeInTheDocument();
    // Ohne Zuordnung zeigt die Tabelle, was die Seriennummer findet
    expect(
      within(section).getByText("Automatisch über die Seriennummer: fw-edge"),
    ).toBeInTheDocument();
    const save = within(section).getByRole("button", { name: "Zuordnung für fw-neu speichern" });
    expect(save).toBeDisabled();
    fireEvent.change(select, { target: { value: "fw-edge" } });
    fireEvent.click(save);
    expect(
      await screen.findByText("fw-neu ist dem Gerät fw-edge im FortiAnalyzer zugeordnet."),
    ).toBeInTheDocument();
    expect(calls).toContain("PUT /api/admin/settings/fortigate/devices/7/analyzer");
  });

  it("bestätigt das Zertifikat des FortiAnalyzers erst nach Rückfrage", async () => {
    const settings: FgAdminSettings = {
      interval_minutes: 60,
      intervals: [60],
      retention_months: 3,
      ca_set: false,
      analyzer_enabled: true,
      analyzer_url: "https://faz.example.com",
      analyzer_adom: "root",
      analyzer_key_set: true,
      analyzer_cert_fingerprint: null,
      analyzer_cert_not_after: null,
      analyzer_cert_pinned_at: null,
      token_storage_available: true,
      devices: [],
    };
    const fingerprint = Array.from({ length: 32 }, () => "CD").join(":");
    const calls = stub({
      "GET /api/admin/settings/fortigate/rules": rules,
      "GET /api/admin/settings/fortigate": settings,
      "POST /api/admin/settings/fortigate/analyzer/certificate": {
        fingerprint,
        sha256: "cd".repeat(32),
        subject: "CN=FAZ-VM0000000000",
        issuer: "CN=FAZ-VM0000000000",
        self_signed: true,
        not_before: "2026-01-01T00:00:00Z",
        not_after: "2036-01-01T00:00:00Z",
        expired: false,
        pinned: false,
      },
      "PUT /api/admin/settings/fortigate/analyzer/certificate": {
        ...settings,
        analyzer_cert_fingerprint: fingerprint,
        analyzer_cert_not_after: "2036-01-01T00:00:00Z",
        analyzer_cert_pinned_at: "2026-11-30T10:00:00Z",
      },
    });
    render(<FortigateAdminPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Zertifikat prüfen" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Zertifikat des FortiAnalyzers bestätigen?",
    });
    expect(dialog).toHaveTextContent(fingerprint);
    expect(calls.some((call) => call.startsWith("PUT"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bestätigen" }));
    await waitFor(() =>
      expect(calls).toContain("PUT /api/admin/settings/fortigate/analyzer/certificate"),
    );
    expect(await screen.findByText("bestätigt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bestätigung aufheben" })).toBeInTheDocument();
  });

  it("prüft das Gerät beim Anlegen und fragt vor dem Verkürzen der Aufbewahrung", async () => {
    const settings: FgAdminSettings = {
      interval_minutes: 60,
      intervals: [15, 30, 60, 120, 240],
      retention_months: 3,
      ca_set: false,
      analyzer_enabled: false,
      analyzer_url: "",
      analyzer_adom: "root",
      analyzer_key_set: false,
      analyzer_cert_fingerprint: null,
      analyzer_cert_not_after: null,
      analyzer_cert_pinned_at: null,
      token_storage_available: true,
      devices: [],
    };
    const calls = stub({
      "GET /api/admin/settings/fortigate/rules": rules,
      "GET /api/admin/settings/fortigate/retention-preview": { runs: 12, snapshots: 4 },
      "GET /api/admin/settings/fortigate": settings,
      "PUT /api/admin/settings/fortigate": { ...settings, retention_months: 1 },
    });
    render(<FortigateAdminPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Gerät hinzufügen" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), {
      target: { value: "fw edge" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));
    expect(screen.getByText(/Nur Buchstaben, Ziffern/)).toBeInTheDocument();
    expect(screen.getByText("Das API-Token fehlt.")).toBeInTheDocument();
    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));

    fireEvent.change(screen.getByRole("combobox", { name: /Aufbewahrung/ }), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
    const dialog = await screen.findByRole("alertdialog", { name: /Aufbewahrung auf 1 Monat/ });
    expect(dialog).toHaveTextContent("12 Abrufe und 4 Konfigurationsstände");
    expect(calls.some((call) => call.startsWith("PUT"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Verkürzen" }));
    await waitFor(() => expect(calls.some((call) => call.startsWith("PUT"))).toBe(true));
    expect(
      await screen.findByText("Die Einstellungen für FortiGate sind gespeichert."),
    ).toBeInTheDocument();
  });

  it("listet unbenutzte Objekte, filtert mit Schaltern und lädt die Aufräumliste", async () => {
    const unused = {
      rows: [
        {
          kind: "addresses",
          name: "Netz-Gast-alt",
          value: "10.99.0.0/24",
          devices: ["fw-edge", "fw-core"],
          reasons: ["keine Verwendung"],
          since: "2026-11-01T10:00:00Z",
          fabric: true,
        },
        {
          kind: "addresses",
          name: "test-host-1",
          value: "10.20.40.9/32",
          devices: ["fw-core"],
          reasons: ["nur in deaktivierten Einträgen: #52"],
          since: null,
          fabric: false,
        },
      ],
      counts: {
        addresses: 2,
        address_groups: 0,
        services: 0,
        service_groups: 0,
        vips: 0,
        ippools: 0,
      },
      devices: ["fw-edge", "fw-core"],
    };
    const calls = stub({
      "GET /api/monitoring/fortigate/unused": unused,
      "POST /api/monitoring/fortigate/unused/cleanup.xlsx": "Art;Name",
    });
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();
    render(<FortigateUnusedPage />);
    const table = await screen.findByRole("table", { name: "Unbenutzte Objekte" });
    expect(within(table).getByRole("row", { name: /Netz-Gast-alt/ })).toHaveTextContent(
      "Fabric-Objekt",
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /Nur in deaktivierten Policies/ }));
    await waitFor(() => expect(calls.some((call) => call.includes("disabled=false"))).toBe(true));
    const exportButton = await screen.findByRole("button", {
      name: "Auswahl als Aufräumliste (0)",
    });
    expect(exportButton).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Netz-Gast-alt für die Aufräumliste wählen" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Auswahl als Aufräumliste (1)" }));
    expect(
      await screen.findByText(/Aufräumliste mit 1 Objekten ist heruntergeladen/),
    ).toBeInTheDocument();
    expect(
      calls.some((call) => call.startsWith("POST /api/monitoring/fortigate/unused/cleanup.xlsx")),
    ).toBe(true);
  });

  it("zeigt Befunde, nimmt einen als Ausnahme mit Begründung hin und prüft die Eingabe", async () => {
    const calls = stub({
      "GET /api/monitoring/fortigate/findings": findings,
      "POST /api/monitoring/fortigate/exceptions": { id: 3, expires_at: null },
    });
    render(<FortigateFindingsPage />);
    const table = await screen.findByRole("table", { name: "Befunde" });
    const row = within(table).getByRole("row", { name: /Fernwartung Altsystem/ });
    expect(row).toHaveTextContent("Hoch");
    expect(within(table).getByRole("row", { name: /srv-app/ })).toHaveTextContent("alle Geräte");
    fireEvent.click(within(row).getByRole("button", { name: /Aus dem Internet/ }));
    const detail = await screen.findByRole("dialog", { name: /^Befund: / });
    expect(within(detail).getByRole("link", { name: "Policy ansehen" })).toHaveAttribute(
      "href",
      findings.rows[0]!.link,
    );
    // „So lassen“ erst mit Grund
    const keep = within(detail).getByRole("button", { name: "So lassen" });
    expect(keep).toBeDisabled();
    fireEvent.change(within(detail).getByRole("textbox", { name: /Grund/ }), {
      target: { value: "Fernwartung bewusst offen" },
    });
    fireEvent.click(within(detail).getByRole("radio", { name: /unbegrenzt/ }));
    fireEvent.click(keep);
    const dialog = await screen.findByRole("alertdialog", { name: "Bewusst so lassen?" });
    expect(dialog).toHaveTextContent("unbegrenzt");
    expect(calls.some((call) => call.startsWith("POST"))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "So lassen" }));
    await waitFor(() => expect(calls.some((call) => call.startsWith("POST"))).toBe(true));
    expect(await screen.findByText("Der Befund ist bewusst so gelassen.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /Bewusst so gelassene zeigen/ }));
    await waitFor(() => expect(calls.some((call) => call.includes("excepted=true"))).toBe(true));
  });

  it("zeigt Befunde in der Übersicht und an der Policy", async () => {
    stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/policies": policies,
    });
    render(<FortigatePoliciesPage roles={["FortiGate.Reader"]} />);
    const table = await screen.findByRole("table", { name: "Policies" });
    const row = within(table).getByRole("row", { name: /Fernwartung Altsystem/ });
    expect(row).toHaveTextContent("1 Befund");
    fireEvent.click(within(row).getByRole("button", { name: "Fernwartung Altsystem" }));
    const detail = await screen.findByRole("dialog", { name: "Detail der Policy" });
    expect(within(detail).getByRole("link", { name: /Aus dem Internet/ })).toHaveAttribute(
      "href",
      "/monitoring/fortigate/befunde?geraet=fw-edge&auswahl=fw-edge%7Cwan_any_internal%7Cpolicy%3A7",
    );
    cleanup();
    stub({ "GET /api/monitoring/fortigate/overview": overview });
    render(<FortigateOverviewPage roles={["FortiGate.Reader"]} />);
    expect(await screen.findByRole("link", { name: "1 hoch" })).toHaveAttribute(
      "href",
      "/monitoring/fortigate/befunde?stufe=hoch",
    );
  });

  it("speichert Prüfregeln und fragt vor dem Abschalten", async () => {
    const settings: FgAdminSettings = {
      interval_minutes: 60,
      intervals: [60],
      retention_months: 3,
      ca_set: false,
      analyzer_enabled: false,
      analyzer_url: "",
      analyzer_adom: "root",
      analyzer_key_set: false,
      analyzer_cert_fingerprint: null,
      analyzer_cert_not_after: null,
      analyzer_cert_pinned_at: null,
      token_storage_available: true,
      devices: [],
    };
    const calls = stub({
      "GET /api/admin/settings/fortigate/rules": rules,
      "PUT /api/admin/settings/fortigate/rules": rules,
      "GET /api/admin/settings/fortigate": settings,
    });
    render(<FortigateAdminPage />);
    const box = await screen.findByRole("checkbox", { name: /Keine Treffer im Zeitraum/ });
    expect(screen.getByRole("textbox", { name: /Schützenswerte Zonen/ })).toHaveValue("dmz-server");
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Prüfregeln speichern" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Prüfregel abschalten?" });
    expect(dialog).toHaveTextContent("Keine Treffer im Zeitraum");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abschalten" }));
    await waitFor(() =>
      expect(calls.some((call) => call.startsWith("PUT /api/admin/settings/fortigate/rules"))).toBe(
        true,
      ),
    );
    expect(await screen.findByText("Die Prüfregeln sind gespeichert.")).toBeInTheDocument();
  });

  it("prüft die Eingaben der Pfad-Analyse und zeigt die Geräte auf dem Weg", async () => {
    const path: FgPath = {
      verdict: "Erlaubt über 2 Firewall(s) · Ausgang ins Internet: fw-edge wan1 mit SNAT",
      allowed: true,
      limits: "Internet-Dienste (ISDB) … wertet die Berechnung nicht aus.",
      devices: ["fw-edge", "fw-standort-b"],
      data_at: "2026-11-28T10:00:00Z",
      hops: [
        {
          device: "fw-standort-b",
          ingress: "lan",
          src: "10.40.12.7",
          dst: "203.0.113.10",
          dnat: "",
          route: "0.0.0.0/0 über ipsec-zentrale (OSPF, Distanz 110)",
          egress: "ipsec-zentrale",
          policy: { id: 3, name: "Standort B ins Internet", action: "accept" },
          why: ["lan → ipsec-zentrale passt"],
          skipped: [],
          snat: "",
          profiles: {},
          notes: [],
          outcome: "Weiter zu fw-edge (ipsec-standort-b)",
          check: { ok: true, text: "Policy-Lookup bestätigt #3" },
          findings: [{ code: "service_all", rule: "Alle Dienste erlaubt", severity: "mittel" }],
          ingress_why: "10.40.12.7 liegt in einem verbundenen Netz an lan (Startgerät erkannt)",
          egress_why:
            "Route 0.0.0.0/0 über ipsec-zentrale (OSPF), aus der Routingtabelle des letzten Abrufs",
          candidates: [],
          expected: null,
        },
        {
          device: "fw-edge",
          ingress: "ipsec-standort-b",
          src: "10.40.12.7",
          dst: "203.0.113.10",
          dnat: "",
          route: "0.0.0.0/0 über wan1 (Gateway 192.0.2.1) (statisch, Distanz 10)",
          egress: "wan1",
          policy: { id: 18, name: "Standorte ins Internet", action: "accept" },
          why: ["ipsec-standort-b → wan1 passt"],
          skipped: ["#15 davor passt nicht (Dienst nur DNS)"],
          snat: "SNAT auf wan1-Adresse 192.0.2.2",
          profiles: { web: "Standard" },
          notes: [],
          outcome: "Ins Internet über wan1",
          check: null,
          findings: [],
          ingress_why: "kommt von fw-standort-b über ipsec-zentrale",
          egress_why:
            "Route 0.0.0.0/0 über wan1 (statisch), aus der Routingtabelle des letzten Abrufs",
          candidates: [],
          expected: { id: 18, name: "Standorte ins Internet", matches: true, reasons: [] },
        },
      ],
    };
    const calls = stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/path": path,
    });
    render(<FortigatePathPage />);
    fireEvent.change(await screen.findByRole("textbox", { name: /Quelle/ }), {
      target: { value: "10.40.12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Pfad berechnen" }));
    expect(await screen.findByText(/2 Angaben fehlen noch/)).toBeInTheDocument();
    expect(calls.some((call) => call.includes("/path"))).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: /Quelle/ }), {
      target: { value: "10.40.12.7" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /Ziel/ }), {
      target: { value: "203.0.113.10" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Policy-Lookup/ }));
    fireEvent.change(screen.getByRole("textbox", { name: /Erwartete Policy/ }), {
      target: { value: "#18" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Pfad berechnen" }));
    expect(await screen.findByText(/Ausgang ins Internet: fw-edge wan1/)).toBeInTheDocument();
    expect(calls.some((call) => call.includes("check=true") && call.includes("port=443"))).toBe(
      true,
    );
    const hops = screen
      .getAllByRole("listitem")
      .filter((item) => item.classList.contains("fg-hop"));
    expect(hops).toHaveLength(2);
    expect(hops[0]).toHaveTextContent("Policy-Lookup bestätigt #3");
    expect(hops[1]).toHaveTextContent("#15 davor passt nicht");
    expect(hops[1]).toHaveTextContent("kommt von fw-standort-b über ipsec-zentrale");
    expect(hops[1]).toHaveTextContent(/Erwartete Policy passt #18 Standorte ins Internet/);
    expect(calls.some((call) => call.includes("expect=18"))).toBe(true);
    expect(within(hops[1]!).getByRole("link", { name: /Policy #18/ })).toHaveAttribute(
      "href",
      "/monitoring/fortigate/policies?geraet=fw-edge&q=%2318&auswahl=fw-edge%3A18",
    );
    fireEvent.click(screen.getByRole("button", { name: "ICMP" }));
    expect(screen.queryByRole("textbox", { name: /Port/ })).not.toBeInTheDocument();
  });

  it("erklärt ohne passende Policy, woran jede Policy scheitert", async () => {
    const candidates = Array.from({ length: 7 }, (_, index) => ({
      id: index + 1,
      name: `Regel ${index + 1}`,
      action: "accept",
      reasons: index === 0 ? ["Ausgang wan2 passt nicht zu wan1"] : ["Quelle A", "Dienst B"],
    }));
    const path: FgPath = {
      verdict: "Verworfen auf fw-core: keine passende Policy.",
      allowed: false,
      limits: "Grenzen.",
      devices: ["fw-core"],
      data_at: null,
      hops: [
        {
          device: "fw-core",
          ingress: "lan",
          src: "10.20.30.20",
          dst: "203.0.113.10",
          dnat: "",
          route: "0.0.0.0/0 über wan2",
          egress: "wan2",
          policy: null,
          why: [],
          skipped: [],
          snat: "",
          profiles: {},
          notes: [],
          outcome: "Keine passende Policy: FortiOS verwirft (implizites Deny)",
          check: null,
          findings: [],
          ingress_why: "verbundenes Netz",
          egress_why: "Route 0.0.0.0/0 über wan2 (statisch), aus der Konfiguration",
          candidates,
          expected: {
            id: 1,
            name: "Regel 1",
            matches: false,
            reasons: ["Ausgang wan2 passt nicht zu wan1"],
          },
        },
      ],
    };
    window.history.replaceState(
      null,
      "",
      "/monitoring/fortigate/pfad?quelle=10.20.30.20&ziel=203.0.113.10&port=443&erwartet=1&ausgang=wan2",
    );
    const calls = stub({
      "GET /api/monitoring/fortigate/overview": overview,
      "GET /api/monitoring/fortigate/path": path,
    });
    render(<FortigatePathPage />);
    expect(await screen.findByText(/keine passende Policy/)).toBeInTheDocument();
    expect(calls.some((call) => call.includes("expect=1") && call.includes("egress=wan2"))).toBe(
      true,
    );
    expect(screen.getByText("passt nicht")).toBeInTheDocument();
    expect(screen.getAllByText("Ausgang wan2 passt nicht zu wan1")).toHaveLength(2);
    const list = document.querySelector(".fg-candidates")!;
    expect(within(list as HTMLElement).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Alle anzeigen" }));
    expect(within(list as HTMLElement).getAllByRole("listitem")).toHaveLength(7);
    window.history.replaceState(null, "", "/");
  });

  it("zeigt den Internet-Ausgang je Netz und die Verbindungen als Liste", async () => {
    const exits: FgExits = {
      probe: "203.0.113.10",
      limits: "Grenzen.",
      exits: [
        {
          device: "fw-core",
          interface: "lan",
          network: "10.20.30.0/24",
          allowed: true,
          verdict: "Erlaubt",
          exit: "fw-edge wan1",
          path: ["fw-core", "fw-edge"],
          policies: ["fw-core #60", "fw-edge #12"],
          snat: "SNAT auf wan1-Adresse 192.0.2.2",
          profiles: {},
        },
        {
          device: "fw-core",
          interface: "server",
          network: "10.20.31.0/24",
          allowed: false,
          verdict: "Verworfen auf fw-core: keine passende Policy.",
          exit: "",
          path: ["fw-core"],
          policies: [],
          snat: "",
          profiles: {},
        },
      ],
      topology: {
        nodes: [
          { name: "fw-edge", internet: ["wan1"] },
          { name: "fw-core", internet: [] },
        ],
        links: [
          { a: "fw-core", b: "fw-edge", kind: "Route", label: "uplink → lan" },
          { a: "fw-edge", b: "fw-core", kind: "IPsec", label: "ipsec-core" },
        ],
      },
    };
    stub({ "GET /api/monitoring/fortigate/exits": exits });
    render(<FortigateInternetPage />);
    const table = await screen.findByRole("table", { name: "Internet-Ausgang je Netz" });
    const row = within(table).getByRole("row", { name: /10.20.30.0\/24/ });
    expect(row).toHaveTextContent("fw-core #60 → fw-edge #12");
    expect(within(row).getByRole("link", { name: "Pfad im Detail" })).toHaveAttribute(
      "href",
      "/monitoring/fortigate/pfad?quelle=10.20.30.1&ziel=203.0.113.10&protokoll=tcp&port=443&geraet=fw-core",
    );
    expect(within(table).getByRole("row", { name: /10.20.31.0/ })).toHaveTextContent("nein");
    expect(screen.getByRole("img", { name: /Skizze der Verbindungen/ })).toBeInTheDocument();
    const side = screen.getByRole("heading", { name: "Verbindungen" }).parentElement!;
    expect(within(side).getByText("fw-core ↔ fw-edge")).toBeInTheDocument();
    expect(within(side).getByText("Route uplink → lan · IPsec ipsec-core")).toBeInTheDocument();
    expect(within(side).getByText("fw-edge ↔ Internet")).toBeInTheDocument();
    const summary = screen.getByRole("list", { name: "Auf einen Blick" });
    expect(summary).toHaveTextContent("1 von 2Netze mit Internet");
    expect(summary).toHaveTextContent("1Netze ohne Internet");

    // Filter: nur ohne Internet, dann nach Gerät
    fireEvent.click(screen.getAllByRole("button", { name: "Ohne Internet" })[0]!);
    expect(within(table).queryByRole("row", { name: /10.20.30.0/ })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Alle" })[0]!);
    fireEvent.change(screen.getByRole("combobox", { name: "Gerät" }), {
      target: { value: "fw-edge" },
    });
    expect(screen.getByText("Kein Netz passt zur Auswahl.")).toBeInTheDocument();
  });

  it("bündelt Verbindungen je Gerätepaar und setzt Schilder ohne Überschneidung", () => {
    const bundles = bundleLinks({
      nodes: [],
      links: [
        { a: "fw-b", b: "fw-a", kind: "Netz", label: "10.0.0.0/30" },
        { a: "fw-a", b: "fw-b", kind: "IPsec", label: "vpn-a" },
        { a: "fw-a", b: "fw-b", kind: "Netz", label: "10.0.0.0/30" },
      ],
    });
    expect(bundles).toEqual([
      { a: "fw-a", b: "fw-b", vpn: true, lines: ["Netz 10.0.0.0/30", "IPsec vpn-a"] },
    ]);
    const taken = [{ x: 100, y: 100, w: 100, h: 40 }];
    const box = placeLabel({ x: 150, y: 120 }, { w: 80, h: 24 }, taken);
    const clear = box.x >= 204 || box.x + box.w <= 96 || box.y >= 144 || box.y + box.h <= 96;
    expect(clear).toBe(true);
  });

  it("listet Änderungen mit Feldern und vergleicht zwei Abrufe", async () => {
    const changes: FgChanges = {
      devices: ["fw-edge"],
      kinds: ["policy"],
      entries: [
        {
          snapshot_id: 9,
          previous_id: 8,
          device: "fw-edge",
          at: "2026-11-28T10:00:00Z",
          since: "2026-11-28T09:00:00Z",
          analyzer: true,
          analyzer_error: null,
          changes: [
            {
              section: "policies",
              label: "Policy",
              kind: "geändert",
              key: "7",
              title: "#7 Fernwartung Altsystem",
              fields: [{ field: "Dienst", before: "ALL", after: "HTTPS" }],
              who: [{ user: "admin-a", ui: "GUI", time: "2026-11-28 09:30:00" }],
            },
          ],
        },
      ],
    };
    const calls = stub({
      "GET /api/monitoring/fortigate/changes": changes,
      "GET /api/monitoring/fortigate/snapshots": {
        device: "fw-edge",
        snapshots: [
          { id: 9, taken_at: "2026-11-28T10:00:00Z", seen_at: "2026-11-28T10:00:00Z" },
          { id: 8, taken_at: "2026-11-27T10:00:00Z", seen_at: "2026-11-28T09:00:00Z" },
        ],
      },
      "GET /api/monitoring/fortigate/compare": {
        device: "fw-edge",
        from: { id: 8, taken_at: "2026-11-27T10:00:00Z" },
        to: { id: 9, taken_at: "2026-11-28T10:00:00Z" },
        changes: changes.entries[0]!.changes,
      },
    });
    render(<FortigateChangesPage />);
    const section = await screen.findByRole("region", { name: /fw-edge ·/ });
    expect(section).toHaveTextContent("von admin-a (GUI)");
    const diff = within(section).getByRole("table", { name: /Policy #7/ });
    expect(within(diff).getByRole("row", { name: /Dienst/ })).toHaveTextContent(
      "ALLnachher: HTTPS",
    );
    const compare = screen.getByRole("region", { name: /Zwei Abrufe vergleichen/ });
    fireEvent.change(within(compare).getByRole("combobox", { name: "Gerät" }), {
      target: { value: "fw-edge" },
    });
    await waitFor(() =>
      expect(within(compare).getByRole("combobox", { name: "Älterer Abruf" })).toHaveValue("8"),
    );
    fireEvent.click(within(compare).getByRole("button", { name: "Vergleichen" }));
    expect(await within(compare).findByText(/1 Änderung/)).toBeInTheDocument();
    expect(calls.some((call) => call.includes("compare?device=fw-edge&a=8&b=9"))).toBe(true);
  });
});
