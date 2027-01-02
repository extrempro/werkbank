import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmDialog } from "../../test/confirm";
import type { ResponsibilityRole, Subject, SubjectDetail, SubjectList } from "./api";
import { rolesFor } from "./api";
import { ResponsibilitiesPage } from "./ResponsibilitiesPage";
import { RolesPage } from "./RolesPage";
import { TicketResponsibilitiesPanel } from "./TicketResponsibilitiesPanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

beforeEach(() => {
  window.history.replaceState(null, "", "/bestand/zustaendigkeiten");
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

function role(
  id: number,
  name: string,
  extra: Partial<ResponsibilityRole> = {},
): ResponsibilityRole {
  return {
    id,
    name,
    description: "",
    for_software: true,
    for_drive: true,
    for_team: true,
    required_software: false,
    required_drive: false,
    required_team: false,
    allow_external: false,
    offered: true,
    position: id,
    used: 0,
    ...extra,
  };
}

const ROLES = [
  role(1, "verantwortlich", { required_software: true, used: 2 }),
  role(2, "gibt Zugriffe frei", { for_software: false, required_drive: true }),
  role(3, "Hersteller-Support", { for_drive: false, allow_external: true }),
  role(4, "Alt", { offered: false }),
];

function person(id: number, name: string, roleName: string, roleId: number) {
  return {
    id,
    role_id: roleId,
    role: roleName,
    kind: "intern" as const,
    oid: `00000000-0000-0000-0000-00000000000${id}`,
    name,
    budget_contact_id: null,
    partner_name: "",
    function: "",
    email: "",
    phone: "",
  };
}

const software: Subject = {
  id: 10,
  kind: "software",
  title: "Zeiterfassung Plus",
  detail: "Hersteller A",
  link: "/bestand/software/4",
  retired: false,
  people: [
    person(1, "Ina Beispiel", "verantwortlich", 1),
    person(2, "Tom Muster", "verantwortlich", 1),
    person(3, "Lea Schmidt", "verantwortlich", 1),
    person(4, "Kai Weber", "verantwortlich", 1),
  ],
  owners: [],
  hints: [],
  can_edit: false,
  created_at: "2026-12-01T10:00:00Z",
};

const drive: Subject = {
  id: 11,
  kind: "laufwerk",
  title: "Planung Neubau",
  detail: "\\\\nas-a\\Planung",
  link: null,
  retired: false,
  people: [],
  owners: [],
  hints: ["fehlt: gibt Zugriffe frei"],
  can_edit: true,
  created_at: "2026-12-10T10:00:00Z",
};

const list: SubjectList = {
  items: [software, drive],
  roles: ROLES,
  can_edit_roles: true,
  can_add_drives: true,
  can_add_teams: true,
};

const driveDetail: SubjectDetail = {
  ...drive,
  drive: { name: "Planung Neubau", path: "\\\\nas-a\\Planung", note: "" },
  team: null,
};

const team: SubjectDetail = {
  id: 12,
  kind: "team",
  title: "Team Empfang",
  detail: "Microsoft Teams",
  link: null,
  retired: false,
  people: [],
  owners: [{ oid: "20000000-0000-4000-8000-000000000003", name: "Kai Weber", enabled: false }],
  hints: ["kein aktiver Besitzer"],
  can_edit: true,
  created_at: "2026-12-11T10:00:00Z",
  drive: null,
  team: {
    group_oid: "10000000-0000-4000-8000-000000000002",
    description: "",
    synced_at: "2026-12-19T03:00:00Z",
    sync_error: "",
    gone: false,
  },
};

describe("Rollen je Art", () => {
  it("bietet nur passende, angebotene Rollen an, für Externe nur erlaubte", () => {
    expect(rolesFor(ROLES, "laufwerk").map((r) => r.name)).toEqual([
      "verantwortlich",
      "gibt Zugriffe frei",
    ]);
    expect(rolesFor(ROLES, "software", true).map((r) => r.name)).toEqual(["Hersteller-Support"]);
  });
});

describe("Liste der Zuständigkeiten", () => {
  it("zeigt Einträge mit Zuständigen, kürzt lange Listen und zeigt Hinweise", async () => {
    stubFetch({ "GET /api/responsibilities": list });
    render(<ResponsibilitiesPage />);
    const title = await screen.findByRole("button", { name: "Zeiterfassung Plus" });
    const row = title.closest("tr")!;
    expect(within(row).getByText("Ina Beispiel")).toBeTruthy();
    expect(within(row).queryByText("Kai Weber")).toBeNull();
    expect(within(row).getByText("+ 1 weitere")).toBeTruthy();
    const driveRow = screen.getByRole("button", { name: "Planung Neubau" }).closest("tr")!;
    expect(within(driveRow).getByText("fehlt: gibt Zugriffe frei")).toBeTruthy();
    expect(screen.getByText("2 Einträge")).toBeTruthy();
    // Filter „Mit Hinweis“ und Suchtreffer zuerst
    fireEvent.click(screen.getByRole("button", { name: /Mit Hinweis/ }));
    expect(screen.queryByRole("button", { name: "Zeiterfassung Plus" })).toBeNull();
    expect(screen.getByText("1 von 2 Einträge")).toBeTruthy();
  });

  it("sucht auch nach Personen und zeigt den Treffer in der gekürzten Zelle", async () => {
    stubFetch({ "GET /api/responsibilities": list });
    render(<ResponsibilitiesPage />);
    await screen.findByRole("button", { name: "Zeiterfassung Plus" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Suchen" }), {
      target: { value: "kai" },
    });
    const row = screen.getByRole("button", { name: "Zeiterfassung Plus" }).closest("tr")!;
    expect(within(row).getByText("Kai Weber")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Planung Neubau" })).toBeNull();
  });

  it("öffnet den Eintrag als Blatt über die ganze Zeile und trägt eine Person ein", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities": list,
      "GET /api/responsibilities/subjects/11": driveDetail,
      "GET /api/responsibilities/choices/people": [
        { oid: "00000000-0000-0000-0000-0000000000a1", name: "Jana Neu", upn: "jana@example.com" },
      ],
      "POST /api/responsibilities/subjects/11/people": {
        ...driveDetail,
        hints: [],
        people: [person(5, "Jana Neu", "gibt Zugriffe frei", 2)],
      },
    });
    render(<ResponsibilitiesPage />);
    const row = (await screen.findByRole("button", { name: "Planung Neubau" })).closest("tr")!;
    // Klick in eine Zelle ohne eigenes Bedienelement öffnet das Blatt
    fireEvent.click(row.querySelector('td[data-label="Art"]')!);
    expect(window.location.search).toBe("?auswahl=11");
    const sheet = await screen.findByRole("dialog", { name: "Zuständigkeiten für Planung Neubau" });
    expect(
      await within(sheet).findByText("fehlt: gibt Zugriffe frei", { exact: false }),
    ).toBeTruthy();
    // Vorgesehene Rolle ohne Person steht als Lücke da
    expect(within(sheet).getAllByText("noch niemand").length).toBeGreaterThan(0);
    fireEvent.click(within(sheet).getByRole("button", { name: "Zuständige eintragen" }));
    const form = screen.getByRole("dialog", { name: "Zuständige eintragen" });
    // Nur Rollen für Laufwerke stehen zur Wahl
    const select = within(form).getByLabelText(/Rolle/) as HTMLSelectElement;
    expect([...select.options].map((option) => option.text)).toEqual([
      "bitte wählen",
      "verantwortlich",
      "gibt Zugriffe frei",
    ]);
    // Vorgabe ist die Stelle; hier eine Person direkt
    fireEvent.click(within(form).getByRole("radio", { name: /Person direkt/ }));
    fireEvent.change(within(form).getByRole("combobox", { name: /Person/ }), {
      target: { value: "ja" },
    });
    fireEvent.click(await within(form).findByRole("option", { name: /Jana Neu/ }));
    fireEvent.change(select, { target: { value: "2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Eintragen" }));
    expect(await within(sheet).findByText("Jana Neu")).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({
      role_id: 2,
      kind: "intern",
      oid: "00000000-0000-0000-0000-0000000000a1",
      name: "Jana Neu",
    });
    expect(
      await screen.findByText("Jana Neu ist als „gibt Zugriffe frei“ eingetragen."),
    ).toBeTruthy();
  });

  it("legt ein Laufwerk an und zeigt es danach im Blatt", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities": list,
      "POST /api/responsibilities/drives": { ...driveDetail, id: 12, title: "Transfer" },
      "GET /api/responsibilities/subjects/12": { ...driveDetail, id: 12, title: "Transfer" },
    });
    render(<ResponsibilitiesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Laufwerk eintragen" }));
    const sheet = await screen.findByRole("dialog", { name: "Laufwerk eintragen" });
    fireEvent.change(within(sheet).getByLabelText(/^Name/), { target: { value: "Transfer" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Laufwerk eintragen" }));
    expect(await screen.findByText("Transfer ist eingetragen.")).toBeTruthy();
    expect(window.location.search).toBe("?auswahl=12");
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "Transfer" });
  });

  it("ersetzt eine Person in mehreren Einträgen mit Vorschau", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities": list,
      "GET /api/responsibilities/choices/people": [
        {
          oid: "00000000-0000-0000-0000-000000000001",
          name: "Ina Beispiel",
          upn: "ina@example.com",
        },
        { oid: "00000000-0000-0000-0000-0000000000a1", name: "Jana Neu", upn: "jana@example.com" },
      ],
      "POST /api/responsibilities/bulk/preview": {
        total: 2,
        affected: 1,
        groups: [
          { kind: "aendern", count: 1, reason: "" },
          { kind: "gleich", count: 1, reason: "" },
        ],
        samples: [{ id: 10, title: "Zeiterfassung Plus", before: "Ina", after: "Jana" }],
      },
      "POST /api/responsibilities/bulk/apply": { affected: 1, unchanged: 1, skipped: 0 },
    });
    render(<ResponsibilitiesPage />);
    await screen.findByRole("button", { name: "Zeiterfassung Plus" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Was ändern?"), { target: { value: "ersetzen" } });
    const pick = async (label: RegExp, name: RegExp) => {
      fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value: "xx" } });
      fireEvent.click(await screen.findByRole("option", { name }));
    };
    fireEvent.change(screen.getByLabelText("Art für „Wer gibt ab?“"), {
      target: { value: "person" },
    });
    await pick(/^Wer gibt ab/, /Ina Beispiel/);
    fireEvent.change(screen.getByLabelText("Art für „Wer übernimmt?“"), {
      target: { value: "person" },
    });
    await pick(/^Wer übernimmt/, /Jana Neu/);
    fireEvent.click(await screen.findByRole("button", { name: "1 Eintrag ändern" }));
    expect(await screen.findByText("1 Eintrag geändert.")).toBeTruthy();
    const apply = calls.find((c) => c.url.endsWith("/bulk/apply"))!;
    expect(apply.body).toMatchObject({
      // In der Reihenfolge der Liste (nach Name)
      ids: [11, 10],
      action: "ersetzen",
      person: { kind: "person", name: "Ina Beispiel" },
      new_person: { kind: "person", name: "Jana Neu" },
    });
  });
});

describe("Teams", () => {
  it("zeigt Besitzer aus Entra in der Liste und im Blatt, mit Abgleich", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities": { ...list, items: [software, drive, team] },
      "GET /api/responsibilities/subjects/12": team,
      "POST /api/responsibilities/subjects/12/team/refresh": team,
    });
    render(<ResponsibilitiesPage />);
    const row = (await screen.findByRole("button", { name: "Team Empfang" })).closest("tr")!;
    expect(within(row).getByText("Besitzer · Entra")).toBeTruthy();
    expect(within(row).getByText("Konto deaktiviert")).toBeTruthy();
    expect(within(row).getByText("kein aktiver Besitzer")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Teams/ }));
    expect(screen.queryByRole("button", { name: "Planung Neubau" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Team Empfang" }));
    const sheet = await screen.findByRole("dialog", { name: "Zuständigkeiten für Team Empfang" });
    expect(await within(sheet).findByRole("heading", { name: /Besitzer aus Entra/ })).toBeTruthy();
    // Rollen nur für Teams: „Hersteller-Support“ gilt hier nicht
    fireEvent.click(within(sheet).getByRole("button", { name: "Zuständige eintragen" }));
    const form = screen.getByRole("dialog", { name: "Zuständige eintragen" });
    const select = within(form).getByLabelText(/^Rolle/) as HTMLSelectElement;
    expect([...select.options].map((option) => option.text)).toContain("verantwortlich");
    fireEvent.click(within(form).getByRole("button", { name: "Abbrechen" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Jetzt abgleichen" }));
    expect(await screen.findByText("Die Besitzer von Team Empfang sind abgeglichen.")).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith("/team/refresh"))).toBe(true);
  });

  it("trägt ein Team aus Entra ein", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities": list,
      "GET /api/responsibilities/choices/teams": [
        {
          group_oid: "10000000-0000-4000-8000-000000000002",
          name: "Team Empfang",
          description: "",
          taken: false,
        },
      ],
      "POST /api/responsibilities/teams": team,
      "GET /api/responsibilities/subjects/12": team,
    });
    render(<ResponsibilitiesPage />);
    await screen.findByRole("button", { name: "Laufwerk eintragen" });
    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Team eintragen" }));
    const sheet = await screen.findByRole("dialog", { name: "Team eintragen" });
    fireEvent.change(within(sheet).getByRole("combobox", { name: /Team/ }), {
      target: { value: "emp" },
    });
    fireEvent.click(await within(sheet).findByRole("option", { name: /Team Empfang/ }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Team eintragen" }));
    expect(await screen.findByText("Team Empfang ist eingetragen.")).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      group_oid: "10000000-0000-4000-8000-000000000002",
    });
  });
});

describe("Rollen", () => {
  it("zeigt Rollen, löscht nur unbenutzte und legt vergebene zusammen", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities/roles": ROLES,
      "DELETE /api/responsibilities/roles/2": ROLES.filter((r) => r.id !== 2),
    });
    render(<RolesPage roles={["Bestand.Editor"]} />);
    const used = (await screen.findByText("verantwortlich")).closest("tr")!;
    expect(within(used).getByRole("button", { name: "Zusammenlegen" })).toBeTruthy();
    expect(within(used).queryByRole("button", { name: "Löschen" })).toBeNull();
    expect(screen.getByText("nicht angeboten")).toBeTruthy();
    const free = screen.getByText("gibt Zugriffe frei").closest("tr")!;
    fireEvent.click(within(free).getByRole("button", { name: "Löschen" }));
    await confirmDialog("Löschen");
    expect(await screen.findByText("„gibt Zugriffe frei“ ist gelöscht.")).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("zeigt Lesenden keine Knöpfe", async () => {
    stubFetch({ "GET /api/responsibilities/roles": ROLES });
    render(<RolesPage roles={["Bestand.Reader"]} />);
    await screen.findByText("verantwortlich");
    expect(screen.queryByRole("button", { name: "Rolle anlegen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
  });

  it("legt eine Rolle an; Pflicht geht nur, wo sie gilt", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities/roles": ROLES,
      "POST /api/responsibilities/roles": [...ROLES, role(5, "Datenschutz")],
    });
    render(<RolesPage roles={["Software.Manager"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Rolle anlegen" }));
    const form = screen.getByRole("dialog", { name: "Rolle anlegen" });
    fireEvent.change(within(form).getByLabelText(/^Name/), { target: { value: "Datenschutz" } });
    fireEvent.click(within(form).getAllByRole("checkbox", { name: "Laufwerke" })[0]!);
    expect(
      (within(form).getByRole("checkbox", { name: "Laufwerken" }) as HTMLInputElement).disabled,
    ).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: "Rolle anlegen" }));
    expect(await screen.findByText("„Datenschutz“ ist gespeichert.")).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
      name: "Datenschutz",
      for_drive: false,
      required_drive: false,
    });
  });

  it("nennt beim Bearbeiten, worauf die Rolle wirkt, und verlangt „Gilt für“", async () => {
    const calls = stubFetch({ "GET /api/responsibilities/roles": ROLES });
    render(<RolesPage roles={["Bestand.Editor"]} />);
    const [edit] = await screen.findAllByRole("button", { name: "Bearbeiten" });
    fireEvent.click(edit!);
    const form = screen.getByRole("dialog", { name: /^Rolle „.*“ bearbeiten$/ });
    expect(within(form).getByText("Wirkt auf:")).toBeTruthy();
    for (const name of ["Software", "Laufwerke", "Teams"]) {
      const box = within(form).getAllByRole("checkbox", { name })[0] as HTMLInputElement;
      if (box.checked) {
        fireEvent.click(box);
      }
    }
    fireEvent.click(within(form).getByRole("button", { name: "Änderungen speichern" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("Wähl mindestens eins");
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("legt zwei Rollen erst nach Auswahl und Rückfrage zusammen", async () => {
    const calls = stubFetch({ "GET /api/responsibilities/roles": ROLES });
    render(<RolesPage roles={["Bestand.Editor"]} />);
    const [merge] = await screen.findAllByRole("button", { name: "Zusammenlegen" });
    fireEvent.click(merge!);
    const form = screen.getByRole("dialog", { name: /zusammenlegen$/ });
    fireEvent.click(within(form).getByRole("button", { name: "Zusammenlegen" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("Wähl die Rolle");
    const target = within(form).getByLabelText(/Mit welcher Rolle/) as HTMLSelectElement;
    fireEvent.change(target, { target: { value: target.options[1]!.value } });
    fireEvent.click(within(form).getByRole("button", { name: "Zusammenlegen" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(calls.some((call) => call.method !== "GET")).toBe(false);
  });
});

describe("Zuständigkeiten am Ticket", () => {
  const empty = { can_edit: true, linked: [], suggestions: [], choices: [] };

  it("schlägt vor, verknüpft und zeigt die Zuständigen samt Besitzern", async () => {
    const linked = {
      ...empty,
      linked: [
        {
          subject_id: 21,
          kind: "team",
          title: "Projekt Neubau",
          detail: "",
          people: [
            {
              id: 1,
              role_id: 1,
              role: "verantwortlich",
              kind: "intern",
              oid: "o-ina",
              name: "Ina Beispiel",
              budget_contact_id: null,
              partner_name: "",
              function: "",
              email: "",
              phone: "",
            },
          ],
          owners: [{ oid: "o-max", name: "Max Kurz", enabled: false }],
          hints: [],
          created_by_name: "Ina Beispiel",
          created_at: "2026-12-05T10:00:00Z",
        },
      ],
    };
    const calls = stubFetch({
      "GET /api/responsibilities/tickets/12": {
        ...empty,
        suggestions: [
          {
            subject_id: 20,
            kind: "laufwerk",
            title: "Planung",
            reasons: [{ word: "\\\\nas-a\\Planung", kind: "pfad" }],
          },
        ],
        choices: [
          { subject_id: 20, kind: "laufwerk", title: "Planung" },
          { subject_id: 21, kind: "team", title: "Projekt Neubau" },
        ],
      },
      "POST /api/responsibilities/tickets/12/links": linked,
    });
    const onMessage = vi.fn();
    render(<TicketResponsibilitiesPanel number={12} headingId="t-zk" onMessage={onMessage} />);
    expect(await screen.findByText("Planung", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText(/im Ticket \(Pfad\)/)).toBeTruthy();
    expect(screen.getByRole("group", { name: "Teams" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Von Hand verknüpfen"), { target: { value: "21" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Verknüpfen" }).at(-1)!);
    await vi.waitFor(() =>
      expect(onMessage).toHaveBeenCalledWith({
        kind: "status",
        text: "Die Zuständigkeit ist verknüpft.",
      }),
    );
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ subject_id: 21 });
    const people = screen.getByRole("list", { name: "Zuständige für Projekt Neubau" });
    expect(within(people).getByText("Besitzer · Entra")).toBeTruthy();
    expect(within(people).getByText("Konto deaktiviert")).toBeTruthy();
    expect(within(people).getByText("verantwortlich")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Projekt Neubau" }).getAttribute("href")).toBe(
      "/bestand/zustaendigkeiten?auswahl=21",
    );
  });

  it("löst nach Bestätigung und lehnt Vorschläge ab", async () => {
    const ablage = {
      subject_id: 21,
      kind: "laufwerk",
      title: "Ablage",
      detail: "\\\\nas-a\\Ablage",
      people: [],
      owners: [],
      hints: ["fehlt: verantwortlich"],
      created_by_name: "Ina Beispiel",
      created_at: "2026-12-05T10:00:00Z",
    };
    const calls = stubFetch({
      "GET /api/responsibilities/tickets/12": {
        ...empty,
        suggestions: [{ subject_id: 20, kind: "laufwerk", title: "Planung", reasons: [] }],
        linked: [ablage],
      },
      "POST /api/responsibilities/tickets/12/dismiss/20": { ...empty, linked: [ablage] },
      "DELETE /api/responsibilities/tickets/12/links/21": empty,
    });
    render(<TicketResponsibilitiesPanel number={12} headingId="t-zk" onMessage={vi.fn()} />);
    expect(await screen.findByText("Noch niemand zuständig")).toBeTruthy();
    expect(screen.getByText("fehlt: verantwortlich")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Passt nicht" }));
    await vi.waitFor(() =>
      expect(calls.some((c) => c.url.endsWith("/dismiss/20") && c.method === "POST")).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ablage vom Ticket lösen" }));
    await confirmDialog("Lösen");
    await vi.waitFor(() =>
      expect(calls.some((c) => c.url.endsWith("/links/21") && c.method === "DELETE")).toBe(true),
    );
  });

  it("zeigt ohne Zugang nichts", async () => {
    stubFetch({});
    const { container } = render(
      <TicketResponsibilitiesPanel number={12} headingId="t-zk" onMessage={vi.fn()} />,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.textContent).toBe("");
  });
});

describe("Stellen", () => {
  const stelle = (id: number, label: string, holder: string, extra = {}) => ({
    ...person(id, holder, "gibt Zugriffe frei", 2),
    kind: "stelle" as const,
    position_id: 70 + id,
    position_label: label,
    position_link: `/bestand/stellen/${70 + id}`,
    vacant: holder === "",
    oid: holder ? `00000000-0000-0000-0000-00000000000${id}` : null,
    ...extra,
  });

  it("trägt eine Stelle ein (Vorgabe) und zeigt Person, Stelle und unbesetzte Stellen", async () => {
    const detail = { ...driveDetail, people: [stelle(6, "ST-3 Sachbearbeitung", "")] };
    const calls = stubFetch({
      "GET /api/responsibilities": list,
      "GET /api/responsibilities/subjects/11": detail,
      "GET /api/responsibilities/choices/positions": [
        { id: 71, number: "ST-1", name: "IT-Betrieb", person: "Ina Beispiel", oid: "o-ina" },
      ],
      "POST /api/responsibilities/subjects/11/people": {
        ...detail,
        people: [...detail.people, stelle(1, "ST-1 IT-Betrieb", "Ina Beispiel")],
      },
      "PUT /api/responsibilities/subjects/11/people/1": {
        ...detail,
        people: [
          stelle(1, "ST-1 IT-Betrieb", "Ina Beispiel", { role_id: 1, role: "verantwortlich" }),
        ],
      },
    });
    window.history.replaceState(null, "", "/bestand/zustaendigkeiten?auswahl=11");
    render(<ResponsibilitiesPage />);
    const sheet = await screen.findByRole("dialog", { name: "Zuständigkeiten für Planung Neubau" });
    expect(await within(sheet).findByText("Niemand auf der Stelle")).toBeTruthy();
    expect(within(sheet).getByRole("link", { name: "Stelle ST-3 Sachbearbeitung" })).toBeTruthy();
    expect(within(sheet).getByText("unbesetzt")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Zuständige eintragen" }));
    const form = screen.getByRole("dialog", { name: "Zuständige eintragen" });
    expect((within(form).getByRole("radio", { name: /^Stelle/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    fireEvent.change(within(form).getByRole("combobox", { name: /^Stelle/ }), {
      target: { value: "it" },
    });
    fireEvent.click(await within(form).findByRole("option", { name: /ST-1 IT-Betrieb/ }));
    fireEvent.change(within(form).getByLabelText(/^Rolle(?! von)/), { target: { value: "2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Eintragen" }));
    expect(
      await screen.findByText("Stelle ST-1 IT-Betrieb ist als „gibt Zugriffe frei“ eingetragen."),
    ).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({
      role_id: 2,
      kind: "stelle",
      position_id: 71,
    });
    // Rolle ändern steht hinter „…“ und öffnet ein eigenes Fenster
    fireEvent.click(within(sheet).getByRole("button", { name: "Aktionen für Ina Beispiel" }));
    fireEvent.click(within(sheet).getByRole("menuitem", { name: "Rolle ändern" }));
    const change = screen.getByRole("dialog", { name: "Rolle von Ina Beispiel" });
    fireEvent.change(within(change).getByLabelText(/^Rolle/), { target: { value: "1" } });
    fireEvent.click(within(change).getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Die Rolle von Ina Beispiel ist geändert.")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Rolle von Ina Beispiel" })).toBeNull();
  });

  it("ordnet einer Person aus dem Umzug eine Stelle zu oder lässt sie", async () => {
    const moved = { ...person(5, "Jana Neu", "gibt Zugriffe frei", 2), needs_position: true };
    const detail = { ...driveDetail, people: [moved], hints: ["Stelle zuordnen: Jana Neu"] };
    const calls = stubFetch({
      "GET /api/responsibilities": list,
      "GET /api/responsibilities/subjects/11": detail,
      "GET /api/responsibilities/choices/positions": [
        { id: 72, number: "ST-2", name: "Bau", person: "Jana Neu", oid: "o-jana" },
      ],
      "PUT /api/responsibilities/subjects/11/people/5/stelle": {
        ...detail,
        hints: [],
        people: [stelle(5, "ST-2 Bau", "Jana Neu")],
      },
    });
    window.history.replaceState(null, "", "/bestand/zustaendigkeiten?auswahl=11");
    render(<ResponsibilitiesPage />);
    const sheet = await screen.findByRole("dialog", { name: "Zuständigkeiten für Planung Neubau" });
    expect(await within(sheet).findByText("Stelle zuordnen")).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Als Person lassen" })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Stelle wählen" }));
    fireEvent.change(within(sheet).getByRole("combobox", { name: "Stelle für Jana Neu" }), {
      target: { value: "bau" },
    });
    fireEvent.click(await within(sheet).findByRole("option", { name: /ST-2 Bau/ }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Zuordnen" }));
    await confirmDialog("Zuordnen");
    expect(await screen.findByText("Die Stelle ST-2 Bau ist zugeordnet.")).toBeTruthy();
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ position_id: 72 });
    expect(within(sheet).queryByText("Stelle zuordnen")).toBeNull();
  });

  it("trägt eine Stelle in mehreren Einträgen ein", async () => {
    const calls = stubFetch({
      "GET /api/responsibilities": list,
      "GET /api/responsibilities/choices/positions": [
        { id: 71, number: "ST-1", name: "IT-Betrieb", person: "", oid: null },
      ],
      "POST /api/responsibilities/bulk/preview": {
        total: 2,
        affected: 2,
        groups: [{ kind: "aendern", count: 2, reason: "" }],
        samples: [],
      },
      "POST /api/responsibilities/bulk/apply": { affected: 2, unchanged: 0, skipped: 0 },
    });
    render(<ResponsibilitiesPage />);
    await screen.findByRole("button", { name: "Zeiterfassung Plus" });
    fireEvent.click(screen.getByRole("button", { name: "Angezeigte wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Was ändern?"), { target: { value: "hinzufuegen" } });
    fireEvent.change(screen.getByRole("combobox", { name: /^Wer\?/ }), {
      target: { value: "st" },
    });
    const option = await screen.findByRole("option", { name: /ST-1 IT-Betrieb/ });
    expect(within(option).getByText("unbesetzt")).toBeTruthy();
    fireEvent.click(option);
    fireEvent.change(screen.getByLabelText("Rolle"), { target: { value: "1" } });
    fireEvent.click(await screen.findByRole("button", { name: "2 Einträge ändern" }));
    const apply = calls.find((c) => c.url.endsWith("/bulk/apply"))!;
    expect(apply.body).toMatchObject({
      action: "hinzufuegen",
      role_id: 1,
      person: { kind: "stelle", position_id: 71 },
    });
  });
});
