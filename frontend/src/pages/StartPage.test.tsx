import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../api";
import { resetNavPrefs } from "../navPrefs";
import { configTile } from "./ModuleTiles";
import { leadText, StartPage } from "./StartPage";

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
    ).toEqual(["Mit Frist 2", "Für dich 1", "Zum Abarbeiten 3"]);
    const frist = screen.getByRole("heading", { level: 3, name: /^Mit Frist/ }).parentElement!;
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
    ).toEqual(["Zum Abarbeiten 1"]);
  });

  it("sagt in einem Satz, was ansteht, das Dringende zuerst", () => {
    const task = (group: "frist" | "dich" | "stapel", count: number) => ({
      module: "Tickets",
      title: "A",
      subtitle: null,
      link: "/tickets",
      count,
      group,
    });
    expect(leadText([])).toBe("Für dich ist nichts offen.");
    expect(leadText([task("frist", 1), task("dich", 1)])).toBe(
      "1 Frist steht an. 1 Eintrag wartet auf dich.",
    );
    expect(leadText([task("frist", 2), task("dich", 1), task("dich", 3), task("stapel", 9)])).toBe(
      "2 Fristen stehen an. 4 Einträge warten auf dich.",
    );
    expect(leadText([task("stapel", 9)])).toBe("Nichts Dringendes, 9 zum Abarbeiten.");
  });

  const summary = {
    since: "2026-11-13T16:42:00Z",
    total: 5,
    needs_you: 2,
    important: 1,
    modules: [],
    highlights: [
      {
        level: "braucht_dich",
        module: "Tickets",
        label: "Neue Antwort",
        title: "Antwort im Ticket 1042",
        link: "/tickets/1042",
        at: "2026-11-14T06:10:00Z",
      },
      {
        level: "wichtig",
        module: "M365-Tenant",
        label: "Störung",
        title: "Störung bei Exchange Online",
        link: "//boese.example.com",
        at: "2026-11-14T06:00:00Z",
      },
    ],
    info_modules: ["Dokumentation", "IT-Budget"],
  };

  it("zeigt Neues seit dem letzten Besuch im Klartext, den Rest als Zahl", async () => {
    mockApi({ "/api/catchup/summary": summary });
    render(<StartPage me={me} tasks={[]} now={new Date(2026, 10, 14, 8, 30)} />);
    const panel = await screen.findByRole("region", { name: /^Neu seit gestern, / });
    const ticket = within(panel).getByRole("link", { name: "Antwort im Ticket 1042" });
    expect(ticket).toHaveAttribute("href", "/tickets/1042");
    expect(ticket.closest("li")).toHaveTextContent("für dich");
    const outage = within(panel).getByRole("link", { name: "Störung bei Exchange Online" });
    // Fremde Ziele führen nie aus der Werkbank heraus
    expect(outage).toHaveAttribute("href", "/benachrichtigungen");
    expect(outage.closest("li")).toHaveTextContent("wichtig");
    expect(panel).toHaveTextContent("1 weiterer EintragFür dich oder wichtig");
    expect(panel).toHaveTextContent("2 Einträge zur InfoDokumentation, IT-Budget");
    expect(within(panel).getByRole("link", { name: "Alle 5 ansehen" })).toHaveAttribute(
      "href",
      "/was-ist-passiert",
    );
  });

  it("leert die Neuigkeiten nach „Alles gesehen“ und meldet einen Fehler", async () => {
    mockApi({ "/api/catchup/summary": summary });
    render(<StartPage me={me} tasks={[]} now={new Date(2026, 10, 14, 8, 30)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Alles gesehen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Konnte nicht gespeichert werden.");
    expect(screen.getByRole("link", { name: "Antwort im Ticket 1042" })).toBeVisible();

    mockApi({ "/api/catchup/seen": { since: "2026-11-14T07:30:00Z" } });
    fireEvent.click(screen.getByRole("button", { name: "Alles gesehen" }));
    expect(await screen.findByText("Nichts Neues.")).toBeVisible();
    expect(screen.getByText("Alles gesehen. Neues zählt ab jetzt.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Alles gesehen" })).toBeNull();
    expect(screen.getByRole("heading", { name: /^Neu seit/ })).toHaveFocus();
  });

  it("sagt, wenn die Neuigkeiten nicht abrufbar sind", async () => {
    mockApi({});
    render(<StartPage me={me} tasks={[]} />);
    expect(await screen.findByText("Konnte nicht geladen werden.")).toBeVisible();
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
});
