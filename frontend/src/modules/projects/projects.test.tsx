import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  budgetShares,
  filterProjects,
  initials,
  isHttpsUrl,
  parseProjectPath,
  periodText,
  projectPath,
  type Project,
  type ProjectSummary,
} from "./api";
import { areasFor, projectGroups } from "../../navigation";
import { applyFormat, parseInline, parseMarkdown, plainExcerpt } from "./markdown";
import { Markdown } from "./Markdown";
import { ProjectPage } from "./ProjectPage";
import { ProjectsPage } from "./ProjectsPage";
import { moved } from "./ProjectSettings";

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
      // Längster passender Eintrag gewinnt, damit „/api/projects/3“ nicht „/api/projects“ trifft.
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

const sums = {
  budget_cents: 1_000_000,
  planned_cents: 300_000,
  actual_cents: 200_000,
  remaining_cents: 500_000,
  items: 2,
};

const summary: ProjectSummary = {
  id: 3,
  name: "WLAN-Erneuerung",
  description: "Neue Access Points",
  status: "aktiv",
  starts_on: "2026-01-01",
  ends_on: null,
  budget: sums,
  open_tasks: 2,
  last_meeting_on: "2026-03-05",
  member_role: null,
};

const contactBase = {
  oid: null,
  budget_contact_id: null,
  partner_id: null,
  partner_name: "",
  function: "",
  topics: [],
  email: "",
  phone: "",
  mobile: "",
  url: "",
  is_primary: false,
  active: true,
  contact: "",
};

const project: Project = {
  id: 3,
  name: "WLAN-Erneuerung",
  description: "Neue Access Points",
  status: "aktiv",
  starts_on: "2026-01-01",
  ends_on: "2026-12-31",
  budget_approved_on: null,
  budget_note: "",
  budget: sums,
  contacts: [
    {
      ...contactBase,
      id: 1,
      kind: "intern",
      name: "Erika Beispiel",
      role: "Projektleitung",
      oid: "11111111-1111-1111-1111-111111111111",
    },
    {
      ...contactBase,
      id: 2,
      kind: "extern",
      name: "Jana Muster",
      role: "Technik",
      budget_contact_id: 7,
      partner_id: 4,
      partner_name: "Beispiel GmbH",
      email: "jana@example.com",
      is_primary: true,
    },
  ],
  modules: ["budget", "zeitplan", "jour_fixe", "aufgaben", "nachweise", "links"],
  members_only: true,
  access: {
    manage: false,
    member_role: "lesen",
    rights: {
      budget: "read",
      zeitplan: "read",
      jour_fixe: "read",
      aufgaben: "read",
      nachweise: "read",
    },
  },
  evidence_count: 0,
  links: [{ label: "Ablage", url: "https://ablage.example.com/projekt" }],
  open_tasks: 1,
  tasks: [
    {
      id: 1,
      text: "Angebote vergleichen",
      owner: "Erika",
      due_on: "2026-03-01",
      done: false,
      done_at: null,
    },
  ],
  last_meeting: {
    id: 9,
    held_on: "2026-03-05",
    title: "Jour Fixe",
    body: "## Stand\n- Ausleuchtung fertig",
    files: [{ id: 1, name: "Protokoll.pdf", size: 2048 }],
    created_at: "2026-03-05T10:00:00Z",
    updated_at: "2026-03-05T10:00:00Z",
  },
  year_label: "Geschäftsjahr",
};

/** Dasselbe Projekt aus Sicht der Projektleitung. */
const led: Project = {
  ...project,
  access: {
    manage: true,
    member_role: "leitung",
    rights: {
      budget: "write",
      zeitplan: "write",
      jour_fixe: "write",
      aufgaben: "write",
      nachweise: "write",
    },
  },
};

describe("Pfade und Hilfen", () => {
  it("liest Projekt und Reiter aus dem Pfad", () => {
    expect(parseProjectPath("/projekte/12")).toEqual({ id: 12, tab: "uebersicht" });
    expect(parseProjectPath("/projekte/12/jour-fixe")).toEqual({ id: 12, tab: "jour-fixe" });
    expect(parseProjectPath("/projekte/12/unbekannt")).toBeNull();
    expect(parseProjectPath("/projekte")).toBeNull();
    expect(projectPath(12)).toBe("/projekte/12");
    expect(projectPath(12, "budget")).toBe("/projekte/12/budget");
  });

  it("setzt die Projekte ins Menü: laufende offen, abgeschlossene zugeklappt", () => {
    const groups = projectGroups([
      { id: 1, name: "WLAN", status: "aktiv" },
      { id: 2, name: "Telefonie", status: "geplant" },
      { id: 3, name: "Archiv", status: "abgeschlossen" },
    ]);
    expect(groups.map((group) => [group.title, group.collapsed ?? false])).toEqual([
      [null, false],
      ["Laufend", false],
      ["Abgeschlossen", true],
    ]);
    expect(groups[1]?.items).toEqual([
      { path: "/projekte/1", label: "WLAN", icon: "projekte" },
      { path: "/projekte/2", label: "Telefonie", icon: "projekte", detail: "geplant" },
    ]);
    // Ohne Projekte nur die Übersicht; ohne Recht kein Bereich
    expect(projectGroups([]).map((group) => group.title)).toEqual([null]);
    expect(areasFor(["Budget.Reader"]).some((area) => area.id === "projekte")).toBe(false);
  });

  it("lässt nur https-Links zu", () => {
    expect(isHttpsUrl("https://ablage.example.com/a")).toBe(true);
    for (const bad of [
      "http://example.com",
      "javascript:alert(1)",
      "https://nutzer:pw@example.com",
      "https://example.com/ a",
      "ablage",
    ]) {
      expect(isHttpsUrl(bad)).toBe(false);
    }
  });

  it("rechnet die Anteile für den Balken und schreibt Laufzeit und Initialen", () => {
    expect(budgetShares(sums)).toEqual({ actual: 20, planned: 30 });
    // Über dem Budget zählt die Summe als Ganzes.
    expect(budgetShares({ ...sums, budget_cents: 250_000 })).toEqual({ actual: 40, planned: 60 });
    expect(budgetShares({ ...sums, budget_cents: null })).toBeNull();
    expect(periodText("2026-01-01", "2026-12-31")).toBe("01.01.2026 – 31.12.2026");
    expect(periodText("2026-01-01", null)).toBe("ab 01.01.2026");
    expect(periodText(null, null)).toBe("");
    expect(initials("Erika Beispiel")).toBe("EB");
    expect(initials("  jana  ")).toBe("J");
    expect(parseProjectPath("/projekte/12/nachweise")).toEqual({ id: 12, tab: "nachweise" });
  });

  it("filtert Projekte nach Status und Suchtext", () => {
    const done = {
      ...summary,
      id: 4,
      name: "Archiv",
      description: "",
      status: "abgeschlossen" as const,
    };
    expect(filterProjects([summary, done], "offen", "").map((entry) => entry.id)).toEqual([3]);
    expect(filterProjects([summary, done], "alle", "access").map((entry) => entry.id)).toEqual([3]);
    expect(filterProjects([summary, done], "abgeschlossen", "").map((entry) => entry.id)).toEqual([
      4,
    ]);
  });

  it("verschiebt Einträge in der Liste", () => {
    expect(moved(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b"], 0, -1)).toEqual(["a", "b"]);
  });
});

describe("Markdown", () => {
  it("zerlegt Blöcke, Listen und Checklisten", () => {
    const blocks = parseMarkdown(
      "# Titel\n\nErste Zeile\nzweite Zeile\n- [ ] offen\n- [x] erledigt\n1. eins\n2. zwei\n> Zitat\n---",
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "quote",
      "rule",
    ]);
    const checks = blocks[2];
    expect(checks?.kind === "list" && checks.items.map((item) => item.checked)).toEqual([
      false,
      true,
    ]);
    const numbered = blocks[3];
    expect(numbered?.kind === "list" && numbered.ordered).toBe(true);
  });

  it("erkennt fett, kursiv, Code und nur https-Links", () => {
    expect(parseInline("a **b** *c* `d`").map((part) => part.kind)).toEqual([
      "text",
      "strong",
      "text",
      "em",
      "text",
      "code",
    ]);
    expect(parseInline("[Ablage](https://ablage.example.com)")[0]).toMatchObject({
      kind: "link",
      href: "https://ablage.example.com/",
    });
    // Andere Adressen bleiben Text.
    expect(parseInline("[x](javascript:alert(1))")).toEqual([
      { kind: "text", text: "[x](javascript:alert(1))" },
    ]);
    expect(plainExcerpt("## Stand\n- **eins**\n- zwei\n\nmehr\nnoch mehr", 3)).toEqual([
      "Stand",
      "eins",
      "zwei",
    ]);
  });

  it("stellt alles als Text dar, nie als HTML", () => {
    const { container } = render(
      <Markdown source={'<img src=x onerror="alert(1)"> **fett** [Link](https://example.com)'} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/<img src=x/)).toBeVisible();
    expect(screen.getByText("fett").closest("strong")).not.toBeNull();
    const link = screen.getByRole("link", { name: /Link/ });
    expect(link).toHaveAttribute("href", "https://example.com/");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("setzt die Zeichen der Leiste um die Auswahl", () => {
    expect(applyFormat("Hallo Welt", 6, 10, "bold")).toEqual({
      value: "Hallo **Welt**",
      start: 8,
      end: 12,
    });
    expect(applyFormat("eins\nzwei", 0, 9, "check").value).toBe("- [ ] eins\n- [ ] zwei");
    expect(applyFormat("eins\nzwei", 2, 7, "numbered").value).toBe("1. eins\n2. zwei");
    const link = applyFormat("Ablage", 0, 6, "link");
    expect(link.value).toBe("[Ablage](https://)");
    expect(link.value.slice(link.start, link.end)).toBe("https://");
  });
});

describe("Seiten", () => {
  it("zeigt die Projektliste und Bearbeitenden den Knopf für neue Projekte", async () => {
    stubFetch({ "GET /api/projects": [summary] });
    render(<ProjectsPage roles={["Projekte.Editor"]} />);
    const table = within(await screen.findByRole("region", { name: "Projektliste" }));
    expect(table.getByRole("link", { name: "WLAN-Erneuerung" })).toHaveAttribute(
      "href",
      "/projekte/3",
    );
    expect(screen.getByRole("button", { name: "Neues Projekt" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Neues Projekt" }));
    fireEvent.click(screen.getByRole("button", { name: "Projekt anlegen" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Name: Trag einen Namen ein.");
  });

  it("sortiert die Projekte über den Spaltenkopf und gruppiert nach Status", async () => {
    window.localStorage.clear();
    stubFetch({
      "GET /api/projects": [
        summary,
        { ...summary, id: 4, name: "Archiv", status: "geplant", open_tasks: 9 },
        { ...summary, id: 5, name: "Zentrale", status: "aktiv", open_tasks: 0 },
      ],
    });
    render(<ProjectsPage roles={["Projekte.Reader"]} />);
    const region = await screen.findByRole("region", { name: "Projektliste" });
    const names = () =>
      within(region)
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(names()).toEqual(["Archiv", "WLAN-Erneuerung", "Zentrale"]);
    fireEvent.click(within(region).getByRole("button", { name: /Offene Punkte/ }));
    expect(names()).toEqual(["Zentrale", "WLAN-Erneuerung", "Archiv"]);
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "status" } });
    const heads = within(region).getAllByRole("button", { expanded: true });
    expect(heads.map((head) => head.textContent)).toEqual([
      expect.stringContaining("geplant"),
      expect.stringContaining("aktiv"),
    ]);
    expect(heads[1]).toHaveTextContent("2 Projekte");
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("zeigt Lesenden keinen Knopf für neue Projekte", async () => {
    stubFetch({ "GET /api/projects": [] });
    render(<ProjectsPage roles={["Projekte.Reader"]} />);
    expect(await screen.findByText(/Es gibt noch kein Projekt/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Neues Projekt" })).toBeNull();
  });

  it("zeigt die Übersicht mit Budget, offenen Punkten, Ansprechpartnern und Links", async () => {
    stubFetch({ "GET /api/projects/3": project });
    render(<ProjectPage projectId={3} tab="uebersicht" roles={["Projekte.Reader"]} />);
    expect(await screen.findByRole("heading", { level: 1, name: "WLAN-Erneuerung" })).toBeVisible();
    expect(screen.getByText("Angebote vergleichen")).toBeVisible();
    expect(screen.getByText("Jana Muster")).toBeVisible();
    expect(screen.getByText("Beispiel GmbH")).toBeVisible();
    expect(screen.getByRole("link", { name: "jana@example.com" })).toHaveAttribute(
      "href",
      "mailto:jana@example.com",
    );
    expect(screen.getByRole("link", { name: "Erika Beispiel" })).toHaveAttribute(
      "href",
      "/personen/11111111-1111-1111-1111-111111111111",
    );
    expect(screen.getByText("Deine Rolle: Lesen")).toBeVisible();
    // Ohne Projektleitung kein Hinzufügen
    expect(screen.queryByRole("button", { name: "Hinzufügen" })).toBeNull();
    expect(screen.getByRole("link", { name: /Ablage/ })).toHaveAttribute(
      "href",
      "https://ablage.example.com/projekt",
    );
    expect(screen.getByText("Ausleuchtung fertig")).toBeVisible();
    // Ohne Projektleitung gibt es keinen Reiter Einstellungen.
    const tabs = within(screen.getByRole("navigation", { name: "Bereiche des Projekts" }));
    expect(tabs.queryByRole("link", { name: "Einstellungen" })).toBeNull();
    expect(tabs.getByRole("link", { name: "Übersicht" })).toHaveAttribute("aria-current", "page");
  });

  it("blendet Reiter aus, wenn das Modul aus ist oder das Recht fehlt", async () => {
    stubFetch({
      "GET /api/projects/3": {
        ...project,
        budget: null,
        modules: ["jour_fixe", "aufgaben", "links"],
        access: {
          ...project.access,
          rights: {
            budget: "none",
            zeitplan: "none",
            jour_fixe: "read",
            aufgaben: "none",
            nachweise: "none",
          },
        },
      },
    });
    render(<ProjectPage projectId={3} tab="budget" roles={["Projekte.Reader"]} />);
    const tabs = within(await screen.findByRole("navigation", { name: "Bereiche des Projekts" }));
    expect(tabs.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Übersicht",
      "Jour Fixe",
    ]);
    expect(screen.getByText(/ausgeschaltet oder du hast darauf kein Recht/)).toBeVisible();
  });

  it("prüft die Einstellungen vor dem Speichern und speichert Links", async () => {
    const calls = stubFetch({
      "GET /api/projects/3": led,
      "PUT /api/projects/3": led,
      "GET /api/projects/3/team": {
        members_only: true,
        modules: led.modules,
        members: [
          {
            oid: "11111111-1111-1111-1111-111111111111",
            name: "Erika Beispiel",
            role: "leitung",
            rights: led.access.rights,
          },
        ],
        access: led.access,
      },
    });
    render(<ProjectPage projectId={3} tab="einstellungen" roles={["Projekte.Editor"]} />);
    await screen.findByRole("heading", { name: "Allgemein" });
    fireEvent.change(screen.getByLabelText("Adresse"), { target: { value: "http://ablage" } });
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
    expect(screen.getByRole("alert")).toHaveTextContent("https://");
    fireEvent.change(screen.getByLabelText("Adresse"), {
      target: { value: "https://ablage.example.com/neu" },
    });
    fireEvent.change(screen.getByLabelText(/^Betrag/), { target: { value: "12.000,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen speichern" }));
    expect(await screen.findByText("Die Einstellungen sind gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
      name: "WLAN-Erneuerung",
      budget_cents: 1_200_000,
      links: [{ label: "Ablage", url: "https://ablage.example.com/neu" }],
    });
    expect(calls.find((call) => call.method === "PUT")?.body).not.toHaveProperty("people");
  });

  it("speichert Module und Mitglieder mit Rechten je Modul", async () => {
    const lead = {
      oid: "11111111-1111-1111-1111-111111111111",
      name: "Erika Beispiel",
      role: "leitung",
      rights: led.access.rights,
    };
    const worker = {
      oid: "22222222-2222-2222-2222-222222222222",
      name: "Tom Test",
      role: "mitarbeit",
      rights: {
        budget: "read",
        zeitplan: "write",
        jour_fixe: "write",
        aufgaben: "write",
        nachweise: "write",
      },
    };
    const calls = stubFetch({
      "GET /api/projects/3": led,
      "GET /api/projects/3/team": {
        members_only: true,
        modules: led.modules,
        members: [lead, worker],
        access: led.access,
      },
      "PUT /api/projects/3/team": {
        members_only: true,
        modules: ["budget", "jour_fixe", "nachweise", "links"],
        members: [lead, { ...worker, rights: { ...worker.rights, budget: "none" } }],
        access: led.access,
      },
    });
    render(<ProjectPage projectId={3} tab="einstellungen" roles={["Projekte.Editor"]} />);
    const tasks = await screen.findByRole("switch", { name: /Aufgaben/ });
    fireEvent.click(tasks);
    fireEvent.change(screen.getByLabelText("Budget für Tom Test"), { target: { value: "none" } });
    // Für die Projektleitung gibt es keine Auswahl je Modul
    expect(screen.queryByLabelText("Budget für Erika Beispiel")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mitglieder und Module speichern" }));
    expect(await screen.findByText("Mitglieder und Module sind gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      members_only: true,
      modules: ["budget", "zeitplan", "jour_fixe", "nachweise", "links"],
      members: [lead, { ...worker, rights: { ...worker.rights, budget: "none" } }],
    });
  });

  it("zeigt Nachweise mit Vorschau je Art", async () => {
    const evidence = {
      id: 5,
      kind: "mail",
      title: "Zusage Termin",
      happened_on: "2026-11-04",
      partner_id: 4,
      partner_name: "Beispiel GmbH",
      note: "",
      filename: "zusage.eml",
      size: 2048,
      content_type: "message/rfc822",
      preview: "mail",
      created_at: "2026-11-05T10:00:00Z",
      created_by_name: "Erika Beispiel",
      created_by_oid: "11111111-1111-1111-1111-111111111111",
    };
    const pdf = {
      ...evidence,
      id: 6,
      kind: "angebot",
      title: "Angebot",
      filename: "angebot.pdf",
      content_type: "application/pdf",
      preview: "pdf",
    };
    stubFetch({
      "GET /api/projects/3": project,
      "GET /api/projects/3/evidence": [evidence, pdf],
      "GET /api/projects/3/evidence/5/mail": {
        sender: "Ina Beispiel <ina@example.com>",
        to: "projekt@example.com",
        cc: "",
        date: "2026-11-04T10:00:00+01:00",
        subject: "Zusage Termin",
        text: "Der Termin steht.",
        truncated: false,
        attachments: ["angebot.pdf"],
      },
    });
    render(<ProjectPage projectId={3} tab="nachweise" roles={["Projekte.Reader"]} />);
    const list = await screen.findByRole("region", { name: "Liste der Nachweise" });
    expect(screen.getByText("2 von 2")).toBeVisible();
    // Lesen: kein Hochladen
    expect(screen.queryByRole("heading", { name: "Nachweis hochladen" })).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: "Angebot" }));
    expect(screen.getByRole("link", { name: /Ansehen/ })).toHaveAttribute(
      "href",
      "/api/projects/3/evidence/6/file?view=true",
    );
    expect(screen.queryByRole("button", { name: "Löschen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Detail schließen" }));
    fireEvent.click(within(list).getByRole("button", { name: "Zusage Termin" }));
    expect(await screen.findByText("Der Termin steht.")).toBeVisible();
    expect(screen.getByText("Anhänge in der Mail: angebot.pdf")).toBeVisible();
  });

  it("zeigt Jour-Fixe-Einträge und legt einen neuen an", async () => {
    const meeting = project.last_meeting;
    const calls = stubFetch({
      "GET /api/projects/3": led,
      "GET /api/projects/3/meetings": [
        { id: 9, held_on: "2026-03-05", title: "Jour Fixe", files: 1, updated_at: "" },
      ],
      "GET /api/projects/3/meetings/9": meeting,
      "POST /api/projects/3/meetings": { ...meeting, id: 10, held_on: "2026-04-02", files: [] },
      "GET /api/projects/3/meetings/10": { ...meeting, id: 10, held_on: "2026-04-02", files: [] },
    });
    render(<ProjectPage projectId={3} tab="jour-fixe" roles={["Projekte.Editor"]} />);
    expect(await screen.findByRole("heading", { name: "Stand" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Protokoll.pdf" })).toHaveAttribute(
      "href",
      "/api/projects/3/meetings/9/files/1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Neuer Eintrag" }));
    fireEvent.change(screen.getByLabelText("Datum"), { target: { value: "2026-04-02" } });
    const text = screen.getByLabelText("Protokoll");
    fireEvent.change(text, { target: { value: "Punkt" } });
    fireEvent.click(screen.getByRole("button", { name: "Vorschau" }));
    expect(screen.getByText("Punkt")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Eintrag speichern" }));
    expect(await screen.findByText(/02\.04\.2026 ist gespeichert/)).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      held_on: "2026-04-02",
      title: "Jour Fixe",
      body: "Punkt",
    });
  });

  it("hakt Aufgaben ab", async () => {
    const task = project.tasks[0];
    const calls = stubFetch({
      "GET /api/projects/3": led,
      "GET /api/projects/3/tasks": [task],
      "PUT /api/projects/3/tasks/1": { ...task, done: true },
    });
    render(<ProjectPage projectId={3} tab="aufgaben" roles={["Projekte.Editor"]} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Angebote vergleichen" }));
    await vi.waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        text: "Angebote vergleichen",
        owner: "Erika",
        due_on: "2026-03-01",
        done: true,
      }),
    );
  });
});
