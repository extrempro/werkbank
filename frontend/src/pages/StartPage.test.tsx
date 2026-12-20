import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../api";
import { resetNavPrefs } from "../navPrefs";
import { configTile } from "./ModuleTiles";
import { StartPage } from "./StartPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetNavPrefs();
});

function mockApi(routes: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const key = Object.keys(routes).find((route) => url.startsWith(route));
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response("{}", { status: 404 });
    }),
  );
}

const me: Me = {
  display_name: "Rita Reviewer",
  email: null,
  roles: ["Config.Reviewer"],
  authenticated_at: "2026-11-14T08:00:00Z",
};

describe("StartPage", () => {
  it("zeigt Angeheftet und Zuletzt besucht nicht, die stehen im Menü", () => {
    mockApi({});
    resetNavPrefs({
      pinned: ["/m365/aenderungen"],
      recent: ["/m365/snapshots"],
    });
    render(<StartPage me={me} tasks={[]} />);
    expect(screen.queryByRole("region", { name: "Angeheftet" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Zuletzt besucht" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Änderungen M365" })).toBeNull();
  });

  it("zeigt Aufgaben mit Anzahl und Ziel, gruppiert nach Frist, für dich und Stapel", () => {
    mockApi({});
    const tasks = [
      {
        module: "M365-Konfiguration",
        title: "Änderungen bewerten",
        subtitle: "Erkannte Änderungen einordnen",
        link: "/m365/aenderungen",
        count: 3,
        group: "stapel" as const,
      },
      {
        module: "M365-Konfiguration",
        title: "Abruf aus dem Tenant ist fehlgeschlagen",
        subtitle: null,
        link: "/m365/snapshots",
        count: 1,
        group: "dich" as const,
      },
      {
        module: "IT-Budget",
        title: "Kündigungstermin naht",
        subtitle: null,
        link: "/budget/vertraege",
        count: 2,
        group: "frist" as const,
      },
    ];
    render(<StartPage me={me} tasks={tasks} />);
    const link = screen.getByRole("link", { name: "Änderungen bewerten" });
    expect(link).toHaveAttribute("href", "/m365/aenderungen");
    expect(link.closest("li")).toHaveTextContent("3 Einträge");
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(["Mit Frist", "Für dich", "Zum Abarbeiten"]);
    const frist = screen.getByRole("heading", { level: 3, name: "Mit Frist" }).parentElement!;
    expect(within(frist).getByRole("link", { name: "Kündigungstermin naht" })).toBeVisible();
    expect(screen.queryByText("Keine offenen Aufgaben.")).toBeNull();
  });

  it("ordnet Aufgaben ohne Gruppe dem Stapel zu und lässt leere Gruppen weg", () => {
    mockApi({});
    render(
      <StartPage
        me={me}
        tasks={[{ module: "Tickets", title: "A", subtitle: null, link: "/tickets", count: 1 }]}
      />,
    );
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(["Zum Abarbeiten"]);
  });

  it("fasst im Überblick Bereiche, Fristen und Neuigkeiten zusammen", async () => {
    mockApi({
      "/api/catchup/summary": {
        since: "2026-11-13T16:42:00Z",
        total: 5,
        needs_you: 0,
        important: 0,
        modules: [],
      },
    });
    const tasks = [
      {
        module: "IT-Budget",
        title: "A",
        subtitle: null,
        link: "/b",
        count: 2,
        group: "frist" as const,
      },
      {
        module: "Tickets",
        title: "B",
        subtitle: null,
        link: "/t",
        count: 4,
        group: "dich" as const,
      },
      { module: "Tickets", title: "C", subtitle: null, link: "/t", count: 1 },
    ];
    render(<StartPage me={me} tasks={tasks} now={new Date(2026, 10, 14, 8, 30)} />);
    const overview = screen.getByRole("region", { name: "Überblick" });
    expect(overview).toHaveTextContent("Braucht dich2 Bereiche");
    expect(overview).toHaveTextContent("Mit Frist2 bald fällig");
    expect(await within(overview).findByText(/^Neu seit gestern, /)).toBeVisible();
    expect(overview).toHaveTextContent("5 Neuigkeiten");
  });

  it("zeigt, was seit dem letzten Besuch passiert ist, je Bereich", async () => {
    mockApi({
      "/api/catchup/summary": {
        since: "2026-11-13T16:42:00Z",
        total: 5,
        needs_you: 2,
        important: 1,
        modules: [
          { module: "IT-Budget", total: 3, needs_you: 2, important: 0 },
          { module: "Tickets", total: 2, needs_you: 0, important: 1 },
        ],
      },
    });
    render(<StartPage me={me} tasks={[]} now={new Date(2026, 10, 14, 8, 30)} />);
    const panel = screen.getByRole("region", { name: /Seit deinem letzten Besuch/ });
    const budget = await within(panel).findByRole("link", { name: /IT-Budget/ });
    expect(budget).toHaveAttribute("href", "/was-ist-passiert?bereich=IT-Budget");
    expect(budget).toHaveTextContent("2 für dich");
    expect(within(panel).getByRole("link", { name: /Tickets/ })).toHaveTextContent("1 wichtig");
    expect(panel).toHaveTextContent("· gestern");
    expect(within(panel).getByRole("link", { name: "Was ist passiert?" })).toHaveAttribute(
      "href",
      "/was-ist-passiert",
    );
  });

  it("sagt, wenn seit dem letzten Besuch nichts passiert ist", async () => {
    mockApi({
      "/api/catchup/summary": {
        since: "2026-11-14T07:10:00Z",
        total: 0,
        needs_you: 0,
        important: 0,
        modules: [],
      },
    });
    render(<StartPage me={me} tasks={[]} now={new Date(2026, 10, 14, 12, 0)} />);
    expect(await screen.findByText(/Nichts Neues seit heute/)).toBeVisible();
  });

  it("zeigt den leeren Zustand und den Ladezustand", () => {
    mockApi({});
    const { rerender } = render(<StartPage me={me} tasks={[]} />);
    expect(screen.getByText("Keine offenen Aufgaben.")).toBeVisible();
    rerender(<StartPage me={me} tasks={null} />);
    expect(
      screen.getAllByRole("status").some((node) => node.textContent?.includes("Wird geladen")),
    ).toBe(true);
  });

  it("begrüßt nach Tageszeit, nennt das Datum und führt zu „Was ist passiert?“", () => {
    mockApi({});
    render(<StartPage me={me} tasks={[]} now={new Date(2026, 10, 14, 8, 30)} />);
    expect(screen.getByRole("heading", { name: "Guten Morgen, Rita" })).toBeVisible();
    expect(screen.getByText("Samstag, 14. November 2026")).toBeVisible();
    expect(screen.getByRole("link", { name: "Was ist passiert?" })).toHaveAttribute(
      "href",
      "/was-ist-passiert",
    );
  });

  it("zeigt Bereiche im Blick nur für Module, die die Person sehen darf", async () => {
    mockApi({
      "/api/m365-config/overview": {
        collector_configured: true,
        collect_pending: false,
        last_snapshot: null,
        settings_total: 42,
        open_changes: 3,
        deviations: 1,
        resources_this_month: 0,
        monthly_limit: 20000,
        workloads: [],
      },
    });
    render(<StartPage me={me} tasks={[]} />);
    const watch = await screen.findByRole("region", { name: "Bereiche im Blick" });
    const link = await within(watch).findByRole("link", { name: "M365-Konfiguration" });
    expect(link).toHaveAttribute("href", "/m365");
    const row = link.closest("li")!;
    expect(row).toHaveTextContent("3 offen");
    expect(row).toHaveTextContent("Überwachte Einstellungen: 42");
    expect(within(watch).queryByRole("link", { name: "M365-Neuerungen" })).toBeNull();
    // Im Überblick erscheint der offene Stand ebenfalls
    expect(screen.getByRole("region", { name: "Überblick" })).toHaveTextContent(
      "M365-Konfiguration3 offen",
    );
  });

  it("zählt bei den M365-Neuerungen neue und offene Einträge", async () => {
    mockApi({
      "/api/evergreen/entries": { entries: [], total: 5, open: 5, new: 3, can_edit: false },
    });
    render(<StartPage me={{ ...me, roles: ["Evergreen.Reader"] }} tasks={[]} />);
    const watch = await screen.findByRole("region", { name: "Bereiche im Blick" });
    const row = (await within(watch).findByRole("link", { name: "M365-Neuerungen" })).closest(
      "li",
    )!;
    expect(row).toHaveTextContent("3 neu");
    expect(row).toHaveTextContent("Microsoft 365: offen: 5 · davon neu: 3");
  });

  it("meldet „alles geprüft“ nur nach einem Abruf", () => {
    const base = {
      collector_configured: true,
      collect_pending: false,
      last_snapshot: null,
      settings_total: 0,
      open_changes: 0,
      deviations: 0,
      resources_this_month: 0,
      monthly_limit: 20000,
      workloads: [],
    } as unknown as Parameters<typeof configTile>[0];
    expect(configTile({ ...base, collector_configured: false })).toMatchObject({
      status: "nicht eingerichtet",
      neutral: true,
    });
    expect(configTile(base)).toMatchObject({ status: "noch kein Abruf", neutral: true });
    const done = configTile({
      ...base,
      last_snapshot: { finished_at: "2026-12-01T08:00:00Z" },
    } as unknown as Parameters<typeof configTile>[0]);
    expect(done).toMatchObject({ status: "alles geprüft", neutral: false });
  });

  it("sagt im Überblick „Nichts offen“ und „Keine“ statt „0 keine“", () => {
    mockApi({});
    render(<StartPage me={me} tasks={[]} now={new Date(2026, 10, 14, 8, 30)} />);
    const overview = screen.getByRole("region", { name: "Überblick" });
    expect(overview).toHaveTextContent("Braucht dichNichts offen");
    expect(overview).toHaveTextContent("Mit FristKeine");
    // „Was ist passiert?“ steht nur noch einmal, im Kasten „Seit deinem letzten Besuch“
    expect(screen.getAllByRole("link", { name: "Was ist passiert?" })).toHaveLength(1);
  });
});
