import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../api";
import { resetNavPrefs } from "../navPrefs";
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

const NOW = new Date(2026, 10, 14, 8, 30);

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
    expect(leadText([], NOW)).toBe("Für dich ist nichts offen.");
    expect(leadText([task("frist", 1), task("dich", 1)], NOW)).toBe(
      "1 Frist steht an. 1 Eintrag wartet auf dich.",
    );
    expect(
      leadText([task("frist", 2), task("dich", 1), task("dich", 3), task("stapel", 9)], NOW),
    ).toBe("2 Fristen stehen an. 4 Einträge warten auf dich.");
    expect(leadText([task("stapel", 9)], NOW)).toBe("Nichts Dringendes, 9 zum Abarbeiten.");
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
    const panel = await screen.findByRole("region", { name: /^Neu seit/ });
    expect(await within(panel).findByText("Konnte nicht geladen werden.")).toBeVisible();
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

  const system = (name: string, state: string, extra: object = {}) => ({
    name,
    link: "/monitoring/zabbix",
    state,
    text: state === "ok" ? "in Ordnung" : "3 Probleme",
    note: null,
    at: "2026-11-14T07:20:00Z",
    outages: [],
    ...extra,
  });

  it("zeigt Systeme mit Befund einzeln, die übrigen eingeklappt", async () => {
    mockApi({
      "/api/start/systems": {
        systems: [system("Zabbix", "todo", { note: "1 Hoch" }), system("NetBird", "ok")],
      },
    });
    render(<StartPage me={me} tasks={[]} now={NOW} />);
    const panel = await screen.findByRole("region", { name: /^Stand der Systeme/ });
    const row = within(panel).getByRole("link", { name: "Zabbix" }).closest("li")!;
    expect(row).toHaveTextContent(/1 Hoch · Stand heute, .*3 Probleme/);
    expect(within(panel).getByText("1 weiteres ohne Befund")).toBeVisible();
    expect(within(panel).getByText("NetBird").closest("details")).not.toHaveAttribute("open");
    expect(document.querySelector(".start-outage")).toBeNull();
  });

  it("zeigt eine Störung ganz oben und führt hin", async () => {
    const outage = (title: string) => ({
      title,
      link: "/m365/dienststatus#EX1",
      since: "2026-11-14T06:12:00Z",
    });
    mockApi({
      "/api/start/systems": {
        systems: [
          system("Dienste", "bad", { outages: [outage("Störung A"), outage("Störung B")] }),
        ],
      },
    });
    render(<StartPage me={me} tasks={[]} now={NOW} />);
    const link = await screen.findByRole("link", { name: "Störung A" });
    expect(link).toHaveAttribute("href", "/m365/dienststatus#EX1");
    expect(link.parentElement).toHaveTextContent(/Seit heute, .* · 1 weitere Störung/);
  });

  it("blendet den Stand ohne Systeme aus und schweigt nicht bei einem Fehler", async () => {
    mockApi({ "/api/start/systems": { systems: [] }, "/api/catchup/summary": summary });
    const { unmount } = render(<StartPage me={me} tasks={[]} />);
    await screen.findByRole("link", { name: "Alle 5 ansehen" });
    expect(screen.queryByRole("region", { name: /^Stand der Systeme/ })).toBeNull();
    unmount();
    mockApi({ "/api/start/systems": { systems: [], incomplete: true } });
    const partly = render(<StartPage me={me} tasks={[]} />);
    expect(await screen.findByText(/^Ein System lässt sich/)).toBeVisible();
    partly.unmount();
    mockApi({ "/api/catchup/summary": summary });
    render(<StartPage me={me} tasks={[]} />);
    expect(await screen.findByRole("region", { name: /^Stand der Systeme/ })).toHaveTextContent(
      "Konnte nicht geladen werden.",
    );
  });

  it("zeigt Fristen einzeln nach Datum und klappt den Rest auf", () => {
    mockApi({});
    const entry = (title: string, due: string | null) => ({
      title,
      link: `/budget/vertraege/${title}`,
      due,
      note: null,
      badge: due ? null : "Hoch",
    });
    const base = { module: "IT-Budget", area: "Verträge", subtitle: "Satz", link: "/budget" };
    const tasks = [
      {
        ...base,
        title: "Kündigungstermine prüfen",
        count: 6,
        group: "frist" as const,
        entries: ["2026-12-20", "2026-11-13", "2026-11-14", "2026-11-22", "2027-01-05"].map((due) =>
          entry(due, due),
        ),
      },
      { ...base, title: "Tickets", count: 1, group: "dich" as const, entries: [entry("T", null)] },
    ];
    render(<StartPage me={me} tasks={tasks} now={NOW} />);
    const list = screen.getByRole("heading", { name: "Mit Frist 6" }).parentElement!;
    const texts = within(list)
      .getAllByRole("listitem")
      .map((row) => row.textContent);
    expect(texts).toHaveLength(5);
    expect(texts[0]).toContain("1 Tag überfällig");
    expect(texts[1]).toContain("heute");
    expect(texts[2]).toContain("in 8 Tagen");
    // Was der Server nicht einzeln nennt, bleibt als Zahl mit Link auf die Liste
    fireEvent.click(within(list).getByRole("button", { name: "1 weitere Frist anzeigen" }));
    const rest = within(list).getByRole("link", { name: /weitere Einträge$/ });
    expect(rest).toHaveAttribute("href", "/budget");
    expect(rest.closest("li")).toHaveTextContent("1 Eintrag");
    expect(within(list).getByRole("button", { name: "Weniger anzeigen" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const own = screen.getByRole("heading", { name: "Für dich 1" }).parentElement!;
    expect(within(own).getByRole("listitem")).toHaveTextContent("Hoch");
    expect(leadText(tasks, NOW)).toBe(
      "1 Frist ist überfällig. 2 weitere Fristen in den nächsten 14 Tagen. 1 Eintrag wartet auf dich.",
    );
  });
});
