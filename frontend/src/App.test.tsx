import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTH_EVENT, notifyTasksChanged } from "./api";
import { App } from "./App";

function mockFetch(status: number, body: unknown = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  delete document.documentElement.dataset.theme;
});

describe("App", () => {
  it("zeigt ohne Anmeldung die Login-Seite", async () => {
    mockFetch(401);
    render(<App />);
    const link = await screen.findByRole("link", { name: "Mit Microsoft anmelden" });
    expect(link).toHaveAttribute("href", "/auth/login");
  });

  it("zeigt nach der Anmeldung Name und Navigation", async () => {
    mockFetch(200, {
      display_name: "Erika Beispiel",
      email: "erika@example.com",
      roles: ["Evergreen.Reader"],
      authenticated_at: "2026-11-14T08:00:00Z",
    });
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: /^(Guten Morgen|Hallo|Guten Abend), Erika$/ }),
    ).toBeVisible();
    // Auf der Startseite zeigt die Navigation den Start-Bereich; die Neuerungen stehen unter M365.
    const bar = screen.getByRole("navigation", { name: "Bereiche" });
    expect(within(bar).getByRole("link", { name: "Microsoft 365" })).toHaveAttribute(
      "href",
      "/m365/neuerungen",
    );
    expect(within(bar).queryByRole("link", { name: "Evergreen" })).toBeNull();
    expect(within(bar).getByRole("link", { name: "Start" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // Das Handbuch steht im Kontomenü, nicht in der Bereichsleiste
    expect(within(bar).queryByRole("link", { name: "Handbuch" })).toBeNull();
    // Aufgaben öffnen ein Fenster wie die Glocke, mit dem Weg zur Startseite
    const tasksButton = screen.getByRole("button", { name: "Meine Aufgaben" });
    expect(tasksButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(tasksButton);
    const panel = screen.getByRole("region", { name: "Meine Aufgaben" });
    expect(
      within(panel).getByRole("link", { name: "Alle Aufgaben auf der Startseite" }),
    ).toHaveAttribute("href", "/");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(tasksButton).toHaveAttribute("aria-expanded", "false");
    expect(tasksButton).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Menü einklappen" }));
    expect(screen.queryByRole("navigation", { name: "Seiten: Start" })).toBeNull();
    expect(screen.getByRole("button", { name: "Menü ausklappen" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(window.localStorage.getItem("werkbank-navigation")).toBe("eingeklappt");
    fireEvent.click(screen.getByRole("button", { name: "Menü ausklappen" }));
    expect(screen.getByRole("navigation", { name: "Seiten: Start" })).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: /^Konto und Einstellungen: Erika Beispiel/ }),
    );
    const menu = screen.getByRole("menu", { name: "Konto" });
    expect(within(menu).getByRole("menuitem", { name: "Konto" })).toHaveAttribute("href", "/konto");
    expect(within(menu).getByRole("menuitem", { name: /^Release Notes/ })).toHaveAttribute(
      "href",
      "/neuigkeiten",
    );
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Dunkel" }));
    expect(document.documentElement.dataset.theme).toBe("dunkel");
    expect(screen.getAllByText("EB").length).toBeGreaterThan(0);
    expect(screen.getByText("Evergreen-Leser")).toBeInTheDocument();
    expect(screen.queryByText("M365-Konfiguration")).not.toBeInTheDocument();
  });

  it("lädt die Zähler nach einer Änderung neu", async () => {
    let tasks = [
      { module: "Evergreen", title: "Neue Meldungen", subtitle: null, link: "/", count: 2 },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === "/api/tasks"
          ? new Response(JSON.stringify({ tasks }), { status: 200 })
          : new Response(
              JSON.stringify({
                display_name: "Erika Beispiel",
                email: "erika@example.com",
                roles: ["Evergreen.Reader"],
                authenticated_at: "2026-11-14T08:00:00Z",
              }),
              { status: 200 },
            ),
      ),
    );
    render(<App />);
    const link = await screen.findByRole("button", { name: "Meine Aufgaben: 2 offen" });
    // Die Aufgabe ist erledigt; nach der Änderung verschwindet der Zähler.
    tasks = [];
    act(() => notifyTasksChanged());
    await vi.waitFor(() => expect(link).toHaveAttribute("aria-label", "Meine Aufgaben"));

    // Zurück in die App (z. B. am Handy): Die Zähler laden ebenfalls neu.
    tasks = [{ module: "Tenant", title: "Secrets", subtitle: null, link: "/", count: 1 }];
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await vi.waitFor(() => expect(link).toHaveAttribute("aria-label", "Meine Aufgaben: 1 offen"));
  });

  it("zeigt in der Glocke die ungelesenen Benachrichtigungen", async () => {
    const me = {
      display_name: "Erika Beispiel",
      email: "erika@example.com",
      roles: ["Budget.Manager"],
      authenticated_at: "2026-11-14T08:00:00Z",
    };
    const list = {
      unread: 1,
      entries: [
        {
          id: 7,
          kind: "budget.rechnung_pruefen",
          module: "IT-Budget",
          title: "Rechnung R-1 von Beispiel GmbH prüfen",
          link: "/budget/rechnungen",
          created_at: "2026-11-14T08:00:00Z",
          read: false,
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/api/notifications")
          ? new Response(JSON.stringify(list), { status: 200 })
          : url === "/api/tasks"
            ? new Response(JSON.stringify({ tasks: [] }), { status: 200 })
            : new Response(JSON.stringify(me), { status: 200 }),
      ),
    );
    render(<App />);
    const bell = await screen.findByRole("button", { name: "Benachrichtigungen: 1 ungelesen" });
    expect(bell).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(bell);
    expect(bell).toHaveAttribute("aria-expanded", "true");
    // Dieselbe Meldung steht auch unter „Letzte Aktivitäten“ auf der Startseite.
    const popup = document.getElementById(bell.getAttribute("aria-controls") ?? "") as HTMLElement;
    expect(
      within(popup).getByRole("link", { name: /Rechnung R-1 von Beispiel GmbH prüfen/ }),
    ).toHaveAttribute("href", "/budget/rechnungen");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(bell).toHaveAttribute("aria-expanded", "false");
  });

  // Die Rechte im Ticketsystem stehen nicht in den App-Rollen, sondern kommen eigens vom Server
  it.each([
    ["/bestand/abteilungen/3", "/api/tickets/by-department/3"],
    ["/bestand/stellen/7", "/api/tickets/by-position/7"],
  ])("lädt auf %s die Tickets, wenn die Person Zugang hat", async (path, wanted) => {
    const ina = { oid: "oid-1", name: "Ina Beispiel", upn: "ina@example.com" };
    const answers: Record<string, unknown> = {
      "/api/me": {
        display_name: "Erika Beispiel",
        email: "erika@example.com",
        roles: ["Bestand.Reader"],
        authenticated_at: "2026-11-14T08:00:00Z",
      },
      "/api/tickets/me": {
        oid: "oid-9",
        manager: false,
        settings: false,
        areas: [{ id: 1, name: "Service", role: "edit" }],
      },
      "/api/inventory/departments/3": {
        id: 3,
        name: "Einkauf",
        color: "violett",
        short: "EK",
        positions: [
          {
            id: 7,
            number: "ST-001",
            name: "Leitung",
            person: ina,
            seats: [],
            kinds: [],
            todo: [],
            packages: { names: [], quota: false },
          },
        ],
        hidden: 0,
        workplaces: [],
        pool: [],
        devices: [],
        shared_devices: 0,
        kinds: [],
        packages: [],
        quotas: null,
        software: null,
        duties: [],
        duty_keys: [],
      },
      "/api/inventory/positions/7": {
        id: 7,
        number: "ST-001",
        name: "Leitung",
        department_id: null,
        department: "",
        department_ref: null,
        person: ina,
        note: "",
        workplaces: 0,
        hardware: 0,
        workplace_list: [],
        hardware_list: [],
        workplace_hardware: [],
        seats: [],
        kinds: [],
        todo: [],
        events: [],
      },
    };
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        const answer = answers[url.split("?")[0] ?? ""];
        return new Response(JSON.stringify(answer ?? {}), { status: answer ? 200 : 404 });
      }),
    );
    window.history.replaceState(null, "", path);
    render(<App />);
    await waitFor(() => expect(calls).toContain(wanted));
  });

  it("zeigt bei Serverfehler einen Hinweis", async () => {
    mockFetch(500);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Werkbank nicht erreichbar" })).toBeVisible();
  });

  it("zeigt die Anmeldeseite mit Hinweis, sobald die Sitzung abgelaufen ist", async () => {
    mockFetch(200, {
      display_name: "Erika Beispiel",
      email: "erika@example.com",
      roles: ["Evergreen.Reader"],
      authenticated_at: "2026-11-14T08:00:00Z",
    });
    render(<App />);
    await screen.findByRole("heading", { name: /, Erika$/ });
    act(() => {
      window.dispatchEvent(new CustomEvent(AUTH_EVENT, { detail: "abgemeldet" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Deine Sitzung ist abgelaufen.");
    expect(screen.getByRole("link", { name: "Mit Microsoft anmelden" })).toBeVisible();
  });
});
