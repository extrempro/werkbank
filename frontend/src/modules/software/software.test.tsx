import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { areasFor } from "../../navigation";
import {
  parseKeywords,
  parseSoftwarePath,
  softwarePath,
  usagePercent,
  usageText,
  type PersonChange,
  type QuotaPerson,
  type QuotaPersons,
  type Software,
  type SoftwareSummary,
} from "./api";
import { ProjectSoftwareTab } from "./ProjectSoftwareTab";
import { SoftwareDetailPage } from "./SoftwareDetailPage";
import { TicketSoftwarePanel } from "./TicketSoftwarePanel";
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
      leader: "hand",
      by_number: false,
      used: null,
      used_note: "",
      used_at: null,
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

  it("zeigt im IT-Bestand nur Statistik, Software, Zuständigkeiten, Eintritte und Austritte, wenn nur Software-Rechte da sind", () => {
    const area = areasFor(["Software.Reader"]).find((entry) => entry.id === "bestand");
    expect(area?.home).toBe("/bestand/software");
    expect(area?.groups.flatMap((group) => group.items.map((item) => item.path))).toEqual([
      "/bestand/statistik",
      "/bestand/software",
      "/bestand/zustaendigkeiten",
      "/bestand/eintritte",
      "/bestand/austritte",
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

  it("nennt Zuständige über die Stelle, auch wenn sie unbesetzt ist", async () => {
    const contact = {
      role: "Ansprechpartner",
      kind: "stelle" as const,
      oid: null,
      name: "",
      title: "",
      partner_id: null,
      partner_name: "",
      email: "",
      phone: "",
      mobile: "",
      url: "",
      is_primary: false,
      active: true,
      contact: "",
    };
    const responsible = [
      { ...contact, id: 1, oid: "a-1", name: "Pia Beispiel", position_label: "ST-001 Technik" },
      { ...contact, id: 2, position_label: "ST-002 Empfang", vacant: true },
    ];
    stubFetch({ "GET /api/software": [{ ...summary, responsible }] });
    render(<SoftwarePage roles={["Software.Reader"]} />);
    const row = (await screen.findByRole("link", { name: "Zeiterfassung Plus" })).closest("tr")!;
    expect(within(row).getByText("Pia Beispiel")).toBeTruthy();
    expect(within(row).getByText("ST-002 Empfang (unbesetzt)")).toBeTruthy();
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
    // Im Kopf und im Abschnitt „IT-Budget“
    expect(screen.getAllByText("nicht verknüpft")).toHaveLength(2);
  });

  it("nennt das Wichtigste im Kopf und wiederholt es nicht unter „Angaben“", async () => {
    stubFetch({
      "GET /api/software/4": { ...software, customer_number: "K-1", note: "Erst Team fragen" },
    });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Manager"]} />);
    const title = await screen.findByRole("heading", { name: "Kreativ-Suite", level: 1 });
    const head = title.closest<HTMLElement>(".head-card");
    expect(head).not.toBeNull();
    expect(head).toHaveTextContent("K-1");
    expect(head).toHaveTextContent("Erst Team fragen");
    expect(screen.getAllByText("K-1")).toHaveLength(1);
    expect(screen.getAllByText("Erst Team fragen")).toHaveLength(1);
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

  it("Ansprechpartner: Rolle aus den Zuständigkeiten, für Externe nur erlaubte", async () => {
    const role = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
      id,
      name,
      description: "",
      for_software: true,
      for_drive: true,
      required_software: false,
      required_drive: false,
      allow_external: false,
      offered: true,
      position: id,
      used: 0,
      ...extra,
    });
    stubFetch({
      "GET /api/software/4": software,
      "GET /api/software/choices/partners": [],
      "GET /api/responsibilities/roles": [
        role(1, "verantwortlich"),
        role(2, "gibt Zugriffe frei", { for_software: false }),
        role(3, "Hersteller-Support", { allow_external: true }),
        role(4, "Alt", { offered: false }),
      ],
    });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Manager"]} />);
    const panel = (await screen.findByRole("heading", { name: "Ansprechpartner" })).closest(
      "section",
    )!;
    fireEvent.click(within(panel).getByRole("button", { name: "Hinzufügen" }));
    const dialog = screen.getByRole("dialog", { name: "Ansprechpartner hinzufügen" });
    const options = async () =>
      [...((await within(dialog).findByLabelText(/^Rolle/)) as HTMLSelectElement).options].map(
        (option) => option.text,
      );
    // Vorgabe ist „Stelle“ (wie in den Zuständigkeiten): alle angebotenen Rollen
    expect(
      (within(dialog).getByRole("radio", { name: /^Stelle/ }) as HTMLInputElement).checked,
    ).toBe(true);
    await vi.waitFor(async () =>
      expect(await options()).toEqual(["bitte wählen", "verantwortlich", "Hersteller-Support"]),
    );
    expect(within(dialog).getByRole("combobox", { name: /^Stelle/ })).toBeTruthy();
    // Extern: nur Rollen, die Externe erlauben
    fireEvent.click(within(dialog).getByRole("radio", { name: /Extern/ }));
    expect(await options()).toEqual(["bitte wählen", "Hersteller-Support"]);
    fireEvent.click(within(dialog).getByRole("radio", { name: /Person direkt/ }));
    expect(await options()).toEqual(["bitte wählen", "verantwortlich", "Hersteller-Support"]);
  });

  it("zeigt Lesern keine Knöpfe zum Ändern", async () => {
    stubFetch({ "GET /api/software/4": { ...software, can_manage: false } });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Reader"]} />);
    await screen.findByRole("heading", { name: "Kreativ-Suite", level: 1 });
    expect(screen.queryByRole("button", { name: "Kontingent hinzufügen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
  });
});

describe("Nutzer & Lizenzen", () => {
  const PERSONS = "/api/software/4/quotas/2/persons";
  const quota = { ...software.quotas[0]!, name: "Lizenz", quantity: 4, assigned: 2 };
  const single: Software = {
    ...software,
    name: "Zeiterfassung Plus",
    is_package: false,
    components: [],
    quotas: [quota],
  };
  const group = {
    id: 1,
    group_oid: "11111111-1111-1111-1111-11111111aaaa",
    name: "SW-Zeit-Lizenz",
    purpose: "lizenz",
    quota_id: 2,
    member_count: 2,
    synced_at: "2026-12-06T06:00:00Z",
    sync_error: "",
  };
  const base: QuotaPerson = {
    oid: "44444444-4444-4444-4444-4444444444a1",
    name: "Ina Beispiel",
    upn: "ina@example.com",
    in_list: true,
    in_group: true,
    groups: ["SW-Zeit-Lizenz"],
    since: "2026-01-01",
    note: "",
    entra_state: "aktiv",
    position: "Technik",
    department: "Abteilung A",
    department_ref: { id: 1, name: "Abteilung A", color: "rot", short: "AA" },
    status: "passt",
    issues: [],
    reason: "",
    decided_by_oid: "",
    decided_by_name: "",
    decided_at: null,
    actions: [{ key: "aus_liste", label: "Aus der Liste nehmen", result: "Ina ist dann weg." }],
  };
  const keep = { key: "bewusst" as const, label: "Bewusst so lassen", result: "…" };
  const tom: QuotaPerson = {
    ...base,
    oid: "44444444-4444-4444-4444-4444444444a2",
    name: "Tom Test",
    upn: "tom@example.com",
    in_group: false,
    groups: [],
    entra_state: "deaktiviert",
    status: "offen",
    issues: [
      { kind: "deaktiviert", label: "Konto deaktiviert" },
      { kind: "nur_liste", label: "fehlt in der Gruppe" },
    ],
    actions: [
      { key: "aus_liste", label: "Aus der Liste nehmen", result: "Tom ist dann weg." },
      keep,
    ],
  };
  const eva: QuotaPerson = {
    ...base,
    oid: "44444444-4444-4444-4444-4444444444a3",
    name: "Eva Probe",
    upn: "eva@example.com",
    in_list: false,
    since: null,
    position: "",
    department: "",
    department_ref: null,
    status: "offen",
    issues: [{ kind: "nur_gruppe", label: "nur in der Gruppe" }],
    actions: [
      { key: "in_liste", label: "In die Liste aufnehmen", result: "Eva steht danach drin." },
      keep,
    ],
  };
  const persons: QuotaPersons = {
    quota_id: 2,
    leader: "hand",
    empty_since: null,
    compare: "abgeglichen",
    groups: ["SW-Zeit-Lizenz"],
    failed_groups: [],
    synced_at: "2026-12-06T06:00:00Z",
    items: [eva, base, tom],
  };
  const change: PersonChange = {
    id: 1,
    oid: tom.oid,
    name: tom.name,
    at: "2026-12-06T06:00:00Z",
    kind: "abgang",
    source: "gruppe",
    detail: "",
    by_oid: "",
    by_name: "",
    pending: true,
    confirmed_at: null,
    confirmed_by_oid: "",
    confirmed_by_name: "",
  };
  const routes = (data: QuotaPersons = persons, item: Software = single) => ({
    "GET /api/software/4": item,
    "GET /api/software/4/groups": [group],
    [`GET ${PERSONS}`]: data,
    "GET /api/software/4/quotas/2/history": { total: 1, items: [change] },
    [`GET /api/software/4/quotas/2/history?oid=${base.oid}`]: { total: 0, items: [] },
    [`GET /api/software/4/quotas/2/history?oid=${tom.oid}`]: { total: 1, items: [change] },
    [`GET /api/software/4/quotas/2/history?oid=${eva.oid}`]: { total: 0, items: [] },
    [`POST ${PERSONS}/decide`]: { affected: 1, unchanged: 0, skipped: 0 },
    [`POST ${PERSONS}/bulk/preview`]: {
      total: 2,
      affected: 2,
      groups: [{ kind: "aendern", count: 2, reason: "" }],
      samples: [],
      note: "Danach sind in „Einzel“ 2 von 1 vergeben.",
      warning: "Das sind 1 mehr, als das Kontingent hat.",
    },
    [`POST ${PERSONS}/bulk/apply`]: { affected: 2, unchanged: 0, skipped: 0 },
  });
  const open = (item: Software = single) => {
    window.history.replaceState(null, "", "/bestand/software/4/nutzer");
    window.localStorage.clear();
    render(
      <SoftwareDetailPage
        softwareId={4}
        tab="nutzer"
        roles={[item.can_manage ? "Software.Manager" : "Software.Reader"]}
      />,
    );
    return screen.findByRole("region", { name: "Personen des Kontingents" });
  };

  it("zeigt Liste und Gruppe zusammen, was zu klären ist, steht oben", async () => {
    stubFetch(routes());
    const table = await open();
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("button")[0]!.textContent)).toEqual([
      expect.stringContaining("Eva Probe"),
      expect.stringContaining("Tom Test"),
      expect.stringContaining("Ina Beispiel"),
    ]);
    expect(within(rows[1]!).getByText("Konto deaktiviert")).toBeTruthy();
    expect(within(rows[1]!).getByText("fehlt in der Gruppe")).toBeTruthy();
    expect(within(rows[2]!).getByText("passt")).toBeTruthy();
    // Wer nur in der Gruppe ist, zählt nicht als vergeben; jede Person zählt einmal
    const stand = screen.getByRole("region", { name: "Stand des Kontingents" });
    expect(within(stand).getByText("2 von 4")).toBeTruthy();
    expect(within(stand).getAllByText("2")).toHaveLength(2);
    // Die Einrichtung ist zugeklappt, solange nichts daran hakt
    expect(screen.getByText("Einrichtung").closest("details")!.open).toBe(false);
  });

  it("nennt Gäste: von Hand zu klären, bei „folgt der Gruppe“ nur als Stand", async () => {
    const guest: QuotaPerson = {
      ...tom,
      entra_state: "gast",
      issues: [{ kind: "gast", label: "Konto ist Gast" }],
    };
    const member: QuotaPerson = { ...base, entra_state: "gast" };
    stubFetch(routes({ ...persons, items: [guest, member] }));
    const table = await open();
    expect(within(table).getAllByText("Konto ist Gast")).toHaveLength(2);
    fireEvent.click(within(table).getByText("Tom Test"));
    const sheet = await screen.findByRole("dialog", { name: "Person: Tom Test" });
    expect(within(sheet).getByText(/sondern ein Gast/)).toBeTruthy();
    const out = within(sheet).getByRole("button", { name: "Aus der Liste nehmen" });
    expect(out.className).toContain("button-primary");
  });

  it("filtert, was zu klären ist, und sortiert über den Spaltenkopf", async () => {
    stubFetch(routes());
    const table = await open();
    fireEvent.click(within(table).getByRole("button", { name: "Person" }));
    expect(window.location.search).toContain("sortierung=name-auf");
    fireEvent.click(screen.getByRole("button", { name: /^Zu klären/ }));
    expect(screen.getByText("2 von 3 Personen")).toBeTruthy();
    expect(screen.queryByText("Ina Beispiel")).toBeNull();
    fireEvent.change(screen.getByLabelText("In der Liste suchen"), { target: { value: "xyz" } });
    expect(screen.getByText("Nichts gefunden für „xyz“.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Alle anzeigen" }));
    expect(screen.getByText("3 Personen")).toBeTruthy();
  });

  it("nimmt im Prüfblatt auf und springt zur nächsten offenen Person", async () => {
    const calls = stubFetch(routes());
    const table = await open();
    fireEvent.click(within(table).getByText("Eva Probe"));
    const sheet = await screen.findByRole("dialog", { name: "Person: Eva Probe" });
    expect(within(sheet).getByText("steht nicht drin")).toBeTruthy();
    expect(within(sheet).getByText("Mitglied in SW-Zeit-Lizenz")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "In die Liste aufnehmen" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("Eva steht danach drin.")).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "In die Liste aufnehmen" }));
    expect(await screen.findByRole("dialog", { name: "Person: Tom Test" })).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/decide"))!.body).toEqual({
      oid: eva.oid,
      action: "in_liste",
    });
    expect(screen.getByText("Eva Probe steht jetzt in der Liste.")).toBeTruthy();
  });

  it("verschiebt mehrere nach der Vorschau und warnt, wenn es zu viele werden", async () => {
    const pack = { ...software, quotas: [quota, { ...quota, id: 3, name: "Einzel", quantity: 1 }] };
    const calls = stubFetch(routes(persons, pack));
    const table = await open(pack);
    fireEvent.click(within(table).getByRole("checkbox", { name: "Ina Beispiel wählen" }));
    fireEvent.click(within(table).getByRole("checkbox", { name: "Tom Test wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(within(bar).getByText("2 Personen ausgewählt")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "Verschieben" }));
    const dialog = await screen.findByRole("dialog", { name: "2 Personen verschieben" });
    expect(
      await within(dialog).findByText("Das sind 1 mehr, als das Kontingent hat."),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "2 Personen verschieben" }));
    expect(await screen.findByText("2 Personen verschoben.")).toBeTruthy();
    const body = { oids: [tom.oid, base.oid], action: "verschieben", target_quota_id: 3 };
    expect(calls.find((c) => c.url.endsWith("/bulk/preview"))!.body).toEqual(body);
    expect(calls.find((c) => c.url.endsWith("/bulk/apply"))!.body).toEqual(body);
    expect(screen.queryByRole("region", { name: "Auswahl" })).toBeNull();
  });

  it("folgt der Gruppe: Zu- und Abgänge werden nur bestätigt", async () => {
    const follows = { ...single, quotas: [{ ...single.quotas[0]!, leader: "gruppe" as const }] };
    const confirmAction = {
      key: "bestaetigen" as const,
      label: "Bestätigen",
      result: "Tom steht danach nur noch im Verlauf.",
    };
    const gone: QuotaPerson = {
      ...tom,
      in_list: false,
      entra_state: "aktiv",
      issues: [{ kind: "abgang", label: "nicht mehr in der Gruppe" }],
      actions: [confirmAction],
    };
    const data: QuotaPersons = {
      ...persons,
      leader: "gruppe",
      items: [{ ...base, actions: [] }, gone],
    };
    const calls = stubFetch(routes(data, follows));
    const table = await open(follows);
    const stand = screen.getByRole("region", { name: "Stand des Kontingents" });
    expect(within(stand).getByText("folgt der Gruppe")).toBeTruthy();
    expect(within(stand).getByText(/^1 von/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Person hinzufügen" })).toBeNull();

    fireEvent.click(within(table).getByRole("checkbox", { name: "Tom Test wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    expect(within(bar).getByRole("button", { name: "Bestätigen" })).toBeTruthy();
    expect(within(bar).queryByRole("button", { name: "Aus der Liste nehmen" })).toBeNull();

    fireEvent.click(within(table).getByText("Tom Test"));
    const sheet = await screen.findByRole("dialog", { name: "Person: Tom Test" });
    expect(await within(sheet).findByText("noch nicht bestätigt")).toBeTruthy();
    expect(within(sheet).queryByLabelText(/^Grund/)).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Bestätigen" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(confirmAction.result)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Bestätigen" }));
    expect(await screen.findByText("Tom Test ist bestätigt.")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/decide"))!.body).toEqual({
      oid: tom.oid,
      action: "bestaetigen",
    });
  });

  it("stellt nach der Vorschau auf „folgt der Gruppe“ um", async () => {
    const calls = stubFetch({
      ...routes(),
      "GET /api/software/4/quotas/2/leader/preview": {
        come: 1,
        go: 12,
        kept: 1,
        come_names: ["Eva Probe"],
        go_names: ["Tom Test"],
        note: "Danach sind in „Alle Apps“ 2 von 10 vergeben.",
        warning: "",
        synced_at: "2026-12-06T06:00:00Z",
      },
      "PUT /api/software/4/quotas/2/leader": { leader: "gruppe" },
    });
    await open();
    fireEvent.click(screen.getByText("Einrichtung"));
    fireEvent.click(screen.getByRole("button", { name: "Der Gruppe folgen" }));
    const dialog = await screen.findByRole("dialog", { name: /der Gruppe folgen lassen/ });
    expect(within(dialog).getByText("Tom Test + 11 weitere")).toBeTruthy();
    expect(within(dialog).getByText(/1 Person, die du bewusst so gelassen hast/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Der Gruppe folgen" }));
    expect(await screen.findByText(/folgt jetzt der Gruppe/)).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/leader"))!.body).toEqual({
      leader: "gruppe",
      come: 1,
      go: 12,
    });
  });

  it("leert eine plötzlich leere Gruppe erst nach Rückfrage und zeigt den Verlauf", async () => {
    const calls = stubFetch({
      ...routes({ ...persons, leader: "gruppe", empty_since: "2026-12-06T06:00:00Z" }),
      "POST /api/software/4/quotas/2/leader/empty": { leader: "gruppe" },
    });
    await open();
    fireEvent.click(screen.getByText("Verlauf"));
    expect(await screen.findByText("nicht mehr in der Gruppe")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Gruppe ist wirklich leer" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(calls.some((c) => c.url.endsWith("/leader/empty"))).toBe(false);
    fireEvent.click(within(confirm).getByRole("button", { name: "Liste leeren" }));
    expect(await screen.findByText("Die Liste ist leer.")).toBeTruthy();
  });

  it("zeigt Lizenzen ohne Personen als Zahl", async () => {
    const devices: Software = {
      ...single,
      quotas: [
        {
          ...single.quotas[0]!,
          model: "geraet",
          quantity: 10,
          by_number: true,
          used: 7,
          assigned: 7,
          used_note: "laut Verwaltungskonsole",
          used_at: "2026-12-06T06:00:00Z",
        },
      ],
    };
    const calls = stubFetch({
      ...routes(persons, devices),
      "PUT /api/software/4/quotas/2/used": { used: 12, note: "" },
    });
    window.history.replaceState(null, "", "/bestand/software/4/nutzer");
    render(<SoftwareDetailPage softwareId={4} tab="nutzer" roles={["Software.Manager"]} />);
    const stand = await screen.findByRole("region", { name: "Stand des Kontingents" });
    expect(within(stand).getByText("7 von 10")).toBeTruthy();
    expect(screen.getByText(/laut Verwaltungskonsole/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Personen des Kontingents" })).toBeNull();
    expect(calls.some((c) => c.url.endsWith("/persons"))).toBe(false);

    fireEvent.click(within(stand).getByRole("button", { name: "Zahl ändern" }));
    const dialog = await screen.findByRole("dialog", { name: /in Benutzung/ });
    const field = within(dialog).getByLabelText(/^In Benutzung/);
    fireEvent.change(field, { target: { value: "viele" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(within(dialog).getByText(/Nur eine ganze Zahl/)).toBeTruthy();
    fireEvent.change(field, { target: { value: "12" } });
    expect(within(dialog).getByText(/Das sind 2 mehr/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("„In Benutzung“ ist gespeichert.")).toBeTruthy();
    expect(calls.find((c) => c.url.endsWith("/used"))!.body).toEqual({
      used: 12,
      note: "laut Verwaltungskonsole",
    });
  });

  it("sagt, wenn die Gruppe nicht lesbar ist, und klappt die Einrichtung auf", async () => {
    stubFetch({
      ...routes({
        ...persons,
        compare: "fehler",
        failed_groups: ["SW-Zeit-Lizenz"],
        items: [{ ...base, in_group: null, groups: [], status: "ungeprueft" }],
      }),
      "GET /api/software/4/groups": [{ ...group, sync_error: "Zeitüberschreitung" }],
    });
    const table = await open();
    expect(within(table).getByText("nicht abgeglichen")).toBeTruthy();
    expect(
      screen.getByText("Die Gruppe „SW-Zeit-Lizenz“ ließ sich nicht lesen.").closest("p")!,
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Erneut versuchen" })).toBeTruthy();
    await vi.waitFor(() =>
      expect(screen.getByText("Einrichtung").closest("details")!.open).toBe(true),
    );
  });

  it("sagt, dass M365 eine Lizenzgruppe schon führt", async () => {
    const other = { ...group, id: 2, name: "SW-Andere" };
    stubFetch({
      ...routes(persons),
      "GET /api/software/4/groups": [
        { ...group, m365_package: "E3 full" },
        { ...other, m365_package: "" },
        { ...other, id: 3, name: "SW-Frei", m365_package: null },
      ],
    });
    await open();
    const named = (await screen.findByText(/ist sie das Paket „E3 full“/)).closest("li")!;
    expect(within(named).getByRole("link", { name: "Pakete", hidden: true })).toBeTruthy();
    // Ohne Leserecht in der Lizenzverwaltung weder Name noch Verweis
    const hidden = screen.getByText(/ist sie ein Paket\./).closest("li")!;
    expect(within(hidden).queryByRole("link", { hidden: true })).toBeNull();
    expect(screen.getAllByText(/Doppelt geführt/)).toHaveLength(2);
  });

  it("zeigt einen Ladefehler statt einer leeren Liste", async () => {
    stubFetch({ "GET /api/software/4": single, "GET /api/software/4/groups": [] });
    render(<SoftwareDetailPage softwareId={4} tab="nutzer" roles={["Software.Manager"]} />);
    expect(await screen.findByRole("button", { name: "Erneut laden" })).toBeTruthy();
    expect(screen.queryByText(/Noch keine Personen/)).toBeNull();
    expect(screen.queryByText("0 von 4")).toBeNull();
  });

  it("lässt Leser alles sehen, aber nichts ändern", async () => {
    const readonly = { ...single, can_manage: false };
    stubFetch(routes(persons, readonly));
    const table = await open(readonly);
    expect(screen.getByText(/nur Lesezugriff/)).toBeTruthy();
    expect(within(table).queryByRole("checkbox")).toBeNull();
    for (const name of ["Person hinzufügen", "Jetzt abgleichen", "Gruppe hinzufügen"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Excel-Export" })).toBeTruthy();
    fireEvent.click(within(table).getByText("Tom Test"));
    const sheet = await screen.findByRole("dialog", { name: "Person: Tom Test" });
    expect(within(sheet).queryByText("Was du tun kannst")).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "So lassen" })).toBeNull();
  });
});

describe("Tickets und Projekte", () => {
  const ticketData = {
    can_edit: true,
    can_read_software: true,
    linked: [],
    suggestions: [
      {
        software_id: 4,
        name: "Kreativ-Suite",
        component_id: 7,
        component_name: "Layout",
        reasons: [{ word: "Satz", kind: "stichwort" }],
      },
    ],
    choices: [{ software_id: 4, component_id: null, name: "Kreativ-Suite", component_name: "" }],
  };

  it("schlägt am Ticket Software vor und verknüpft den Bestandteil", async () => {
    const calls = stubFetch({
      "GET /api/software/tickets/12": ticketData,
      "POST /api/software/tickets/12/links": { ...ticketData, suggestions: [] },
    });
    const onMessage = vi.fn();
    render(<TicketSoftwarePanel number={12} headingId="t-software" onMessage={onMessage} />);
    expect(await screen.findByText("Kreativ-Suite: Layout")).toBeTruthy();
    expect(screen.getByText(/„Satz“ im Ticket \(eigenes Stichwort\)/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Verknüpfen" })[0]!);
    await vi.waitFor(() => expect(onMessage).toHaveBeenCalled());
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({ software_id: 4, component_id: 7 });
  });

  it("zeigt am Ticket nichts ohne passende Antwort", async () => {
    stubFetch({});
    const { container } = render(
      <TicketSoftwarePanel number={12} headingId="t-software" onMessage={vi.fn()} />,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.textContent).toBe("");
  });

  it("listet Tickets und Projekte der Software, verborgene nur als Anzahl", async () => {
    stubFetch({
      "GET /api/software/4": software,
      "GET /api/software/4/tickets": {
        items: [
          {
            number: 12,
            subject: "Layout startet nicht",
            status: "offen",
            open: true,
            component_name: "Layout",
            updated_at: "2026-12-05T10:00:00Z",
          },
        ],
        hidden: 2,
      },
      "GET /api/software/4/projects": [
        {
          id: 1,
          project_id: 3,
          name: "Neue Kreativ-Suite",
          status: "aktiv",
          starts_on: null,
          ends_on: null,
          kind: "einfuehrung",
        },
      ],
    });
    render(<SoftwareDetailPage softwareId={4} tab="tickets" roles={["Software.Reader"]} />);
    expect(await screen.findByText("#12 Layout startet nicht")).toBeTruthy();
    expect(screen.getByText(/2 weitere Tickets/)).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Neue Kreativ-Suite" })).toBeTruthy();
    expect(screen.getByText("Einführung")).toBeTruthy();
  });

  it("verknüpft im Projekt eine Software als Ablösung", async () => {
    const data = {
      can_edit: true,
      can_read_software: false,
      items: [],
      choices: [
        { id: 4, name: "Alte Suite", status: "betrieb" },
        { id: 5, name: "Neue Suite", status: "einfuehrung" },
      ],
    };
    const calls = stubFetch({
      "GET /api/software/projects/3": data,
      "POST /api/software/projects/3/links": {
        ...data,
        items: [
          {
            id: 1,
            software_id: 4,
            name: "Alte Suite",
            kind: "abloesung",
            status: "betrieb",
            replaced_by: { id: 5, name: "Neue Suite" },
            details: null,
          },
        ],
      },
    });
    render(<ProjectSoftwareTab projectId={3} closed={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Software verknüpfen" }));
    const dialog = await screen.findByRole("dialog", { name: "Software verknüpfen" });
    fireEvent.change(within(dialog).getByLabelText(/^Software/), { target: { value: "4" } });
    fireEvent.click(within(dialog).getByLabelText(/Ablösung/));
    fireEvent.change(within(dialog).getByLabelText(/Abgelöst durch/), { target: { value: "5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verknüpfen" }));
    expect(await screen.findByText("Abgelöst durch Neue Suite")).toBeTruthy();
    expect(screen.getByText(/Recht „Software lesen“/)).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({ software_id: 4, kind: "abloesung", replaced_by_id: 5 });
  });

  it("verlinkt im Projekt auch Personen, die über ihre Stelle zuständig sind", async () => {
    const contact = { kind: "stelle", oid: null, name: "", partner: "", email: "" };
    stubFetch({
      "GET /api/software/projects/3": {
        can_edit: false,
        can_read_software: true,
        choices: [],
        items: [
          {
            id: 1,
            software_id: 4,
            name: "Alte Suite",
            kind: "einfuehrung",
            status: "betrieb",
            replaced_by: null,
            details: {
              partner: null,
              quotas: [],
              contract: null,
              contacts: [
                { ...contact, id: 1, oid: "a-1", name: "Pia Beispiel", position: "ST-001 Technik" },
                { ...contact, id: 2, position: "ST-002 Empfang" },
              ],
              open_tickets: 0,
              groups: 0,
            },
          },
        ],
      },
    });
    render(<ProjectSoftwareTab projectId={3} closed={false} />);
    const link = await screen.findByRole("link", { name: /Pia Beispiel/ });
    expect(link.getAttribute("href")).toBe("/personen/a-1");
    expect(screen.getByText("ST-002 Empfang (unbesetzt)")).toBeTruthy();
  });

  it("zeigt nach dem Projektabschluss Vorschläge und übernimmt die angehakten", async () => {
    const proposals = {
      can_apply: true,
      items: [
        {
          link_id: 1,
          software_id: 4,
          name: "Alte Suite",
          action: "ausser_betrieb",
          replaced_by: { id: 5, name: "Neue Suite" },
          open_points: ["3 Personen in der Nutzerliste"],
        },
        {
          link_id: 2,
          software_id: 5,
          name: "Neue Suite",
          action: "in_betrieb",
          replaced_by: null,
          open_points: [],
        },
      ],
    };
    const calls = stubFetch({
      "GET /api/software/projects/3": {
        can_edit: false,
        can_read_software: true,
        items: [],
        choices: [],
      },
      "GET /api/software/projects/3/proposals": proposals,
      "POST /api/software/projects/3/proposals": { can_apply: true, items: [] },
    });
    render(<ProjectSoftwareTab projectId={3} closed />);
    const first = await screen.findByLabelText(/Alte Suite außer Betrieb nehmen/);
    expect(screen.getByText("3 Personen in der Nutzerliste")).toBeTruthy();
    fireEvent.click(first);
    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Übernehmen" }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ accept: [2], decline: [1] });
  });
});

describe("Nachweise und Lebenszyklus", () => {
  it("zeigt Nachweise der Software mit Arten der Software", async () => {
    stubFetch({
      "GET /api/software/4": software,
      "GET /api/software/4/evidence": [
        {
          id: 1,
          kind: "lizenz",
          title: "Lizenzzertifikat 2027",
          happened_on: "2026-12-02",
          partner_id: null,
          partner_name: "",
          note: "",
          filename: "lizenz.pdf",
          size: 2048,
          content_type: "application/pdf",
          preview: "pdf",
          created_at: "2026-12-03T10:00:00Z",
          created_by_name: "Tom Test",
          created_by_oid: null,
        },
      ],
      "GET /api/software/choices/partners": [],
    });
    render(<SoftwareDetailPage softwareId={4} tab="nachweise" roles={["Software.Manager"]} />);
    expect(await screen.findByRole("button", { name: "Lizenzzertifikat 2027" })).toBeTruthy();
    expect(screen.getAllByText("Lizenznachweis").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Nachweis hochladen" })).toBeTruthy();
  });

  it("nimmt außer Betrieb mit offenen Punkten und Nachfolge", async () => {
    const calls = stubFetch({
      "GET /api/software/4": software,
      "GET /api/software/4/retire-check": {
        open_points: ["Vertrag „Wartung“ läuft noch bis 31.12.2027"],
        delete_blockers: ["5 verknüpfte Tickets"],
      },
      "GET /api/software": [summary, { ...summary, id: 9, name: "Zeiterfassung Neo" }],
      "POST /api/software/4/retire": {
        ...software,
        status: "ausser_betrieb",
        retired_on: "2026-12-06",
        replaced_by: { id: 9, name: "Zeiterfassung Neo" },
      },
    });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Außer Betrieb nehmen" }));
    const dialog = await screen.findByRole("dialog", { name: /außer Betrieb nehmen\?/ });
    expect(within(dialog).getByText(/Vertrag „Wartung“ läuft noch/)).toBeTruthy();
    await vi.waitFor(() =>
      expect(within(dialog).getByRole("option", { name: "Zeiterfassung Neo" })).toBeTruthy(),
    );
    fireEvent.change(within(dialog).getByLabelText(/Abgelöst durch/), { target: { value: "9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Außer Betrieb nehmen" }));
    expect(await screen.findByText(/Außer Betrieb seit/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Zeiterfassung Neo" })).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ replaced_by_id: 9 });
  });

  it("verweigert das Löschen verknüpfter Software und nennt die Gründe", async () => {
    stubFetch({
      "GET /api/software/4": software,
      "GET /api/software/4/retire-check": {
        open_points: [],
        delete_blockers: ["5 verknüpfte Tickets"],
      },
    });
    render(<SoftwareDetailPage softwareId={4} tab="uebersicht" roles={["Software.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Software löschen" }));
    const dialog = await screen.findByRole("dialog", { name: "Löschen nicht möglich" });
    expect(within(dialog).getByText("5 verknüpfte Tickets")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Endgültig löschen" })).toBeNull();
  });
});
