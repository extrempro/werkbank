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

  it("zeigt im IT-Bestand nur Software und Zuständigkeiten, wenn nur Software-Rechte da sind", () => {
    const area = areasFor(["Software.Reader"]).find((entry) => entry.id === "bestand");
    expect(area?.home).toBe("/bestand/software");
    expect(area?.groups.flatMap((group) => group.items.map((item) => item.path))).toEqual([
      "/bestand/software",
      "/bestand/zustaendigkeiten",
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
  const single: Software = {
    ...software,
    name: "Zeiterfassung Plus",
    is_package: false,
    components: [],
    quotas: [{ ...software.quotas[0]!, name: "Lizenz", quantity: 4, assigned: 2 }],
  };
  const mismatch = {
    key: "2:44:nur_gruppe",
    kind: "nur_gruppe",
    kind_label: "In der Gruppe, nicht in der Liste",
    quota_id: 2,
    quota_name: "Lizenz",
    oid: "44444444-4444-4444-4444-4444444444a3",
    name: "Eva Probe",
    upn: "eva@example.com",
    groups: ["SW-Zeit-Lizenz"],
    in_list: false,
    in_group: true,
    decided: false,
    reason: "",
    decided_by_oid: "",
    decided_by_name: "",
    decided_at: null,
    actions: [
      {
        key: "in_liste",
        label: "In die Nutzerliste aufnehmen",
        result: "Eva Probe steht danach in der Nutzerliste.",
      },
      { key: "bewusst", label: "Bewusst so lassen", result: "…" },
    ],
  };

  it("zeigt Gruppen, Abgleich und Nutzerliste und nimmt eine Person aus der Gruppe auf", async () => {
    const calls = stubFetch({
      "GET /api/software/4": single,
      "GET /api/software/4/groups": [
        {
          id: 1,
          group_oid: "11111111-1111-1111-1111-11111111aaaa",
          name: "SW-Zeit-Lizenz",
          purpose: "lizenz",
          quota_id: 2,
          member_count: 2,
          synced_at: "2026-12-06T06:00:00Z",
          sync_error: "",
        },
      ],
      "GET /api/software/4/mismatches": [mismatch],
      "GET /api/software/4/quotas/2/users": {
        items: [
          {
            id: 9,
            oid: "44444444-4444-4444-4444-4444444444a2",
            name: "Tom Test",
            upn: "tom@example.com",
            since: "2026-01-01",
            note: "",
            entra_state: "deaktiviert",
            missing_since: null,
            position: "Technik",
            department: "Abteilung A",
            in_group: false,
          },
        ],
      },
      "POST /api/software/4/mismatches/decide": [],
    });
    render(<SoftwareDetailPage softwareId={4} tab="nutzer" roles={["Software.Manager"]} />);
    expect(await screen.findByText("SW-Zeit-Lizenz")).toBeTruthy();
    const people = await screen.findByRole("region", { name: "Personen in der Nutzerliste" });
    expect(within(people).getByText("deaktiviert")).toBeTruthy();
    expect(within(people).getByText("nicht in der Gruppe")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Eva Probe" }));
    const sheet = await screen.findByRole("dialog", { name: "Abweichung: Eva Probe" });
    fireEvent.click(within(sheet).getByRole("button", { name: "In die Nutzerliste aufnehmen" }));
    const confirm = await screen.findByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "In die Nutzerliste aufnehmen" }));
    await vi.waitFor(() =>
      expect(calls.some((c) => c.url.endsWith("/mismatches/decide"))).toBe(true),
    );
    const decide = calls.find((c) => c.url.endsWith("/mismatches/decide"))!;
    expect(decide.body).toEqual({ key: mismatch.key, action: "in_liste" });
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
    fireEvent.click(await screen.findByRole("button", { name: "Löschen" }));
    const dialog = await screen.findByRole("dialog", { name: "Löschen nicht möglich" });
    expect(within(dialog).getByText("5 verknüpfte Tickets")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Endgültig löschen" })).toBeNull();
  });
});
