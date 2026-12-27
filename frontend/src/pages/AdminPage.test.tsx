import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HelpProvider } from "../help/HelpContext";
import { AdminPage } from "./AdminPage";
import { filterPermissionPeople, rightLabels, type PermissionPerson } from "./Permissions";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AdminPage", () => {
  it("bittet um erneute Anmeldung, wenn die letzte zu lange her ist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ detail: "Erneute Anmeldung erforderlich" }), {
            status: 403,
            headers: { "X-Werkbank-Step-Up": "required" },
          }),
      ),
    );
    render(<AdminPage />);
    const link = await screen.findByRole("link", { name: "Erneut anmelden" });
    expect(link).toHaveAttribute("href", "/auth/login?step_up=true&return_to=%2Fverwaltung");
    expect(screen.queryByText(/Keine Berechtigung/)).toBeNull();
    cleanup();
    // Nach der Anmeldung geht es zurück auf dieselbe Seite der Verwaltung.
    render(<AdminPage section="mail-teams" />);
    expect(await screen.findByRole("link", { name: "Erneut anmelden" })).toHaveAttribute(
      "href",
      "/auth/login?step_up=true&return_to=%2Fverwaltung%2Fmail-teams",
    );
  });

  it("meldet fehlende Berechtigung ohne Hinweis auf erneute Anmeldung", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 403 })),
    );
    render(<AdminPage />);
    expect(await screen.findByText(/Keine Berechtigung/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Erneut anmelden" })).toBeNull();
  });
});

const OVERVIEW = {
  groups_configured: true,
  sections: ["Betrieb", "Finanzen"],
  profiles: [{ id: 7, name: "IT-Team", description: "", levels: { tools: 1 }, member_count: 1 }],
  areas: [
    {
      key: "budget",
      name: "IT-Budget",
      hint: "Hinweis",
      section: "Finanzen",
      levels: [
        { label: "Kein Zugriff", text: "Der Bereich ist nicht zu sehen." },
        {
          label: "Lesen",
          text: "Du siehst das Budget, änderst aber nichts.",
          roles: ["Budget.Reader"],
        },
        {
          label: "Bearbeiten",
          text: "Zusätzlich pflegst du Posten und Rechnungen.",
          roles: ["Budget.Reader", "Budget.Manager"],
        },
      ],
    },
    {
      key: "tools",
      name: "IT-Tools",
      hint: "Hinweis",
      section: "Betrieb",
      levels: [{ label: "Kein Zugriff" }, { label: "Nutzen", roles: ["Tools.User"] }],
    },
  ],
  people: [
    {
      id: "p1",
      oid: "00000000-0000-0000-0000-0000000000a1",
      display_name: "Ina Beispiel",
      email: "ina@example.com",
      avatar_url: null,
      last_login_at: "2026-11-24T08:00:00Z",
      is_admin: true,
      levels: {},
      permissions_since: "2026-11-24T08:00:00Z",
      permissions_origin: "app_rollen",
      profile_ids: [],
      overrides: {},
    },
    {
      id: "p2",
      oid: "00000000-0000-0000-0000-0000000000a2",
      display_name: "Max Muster",
      email: "max@example.com",
      avatar_url: null,
      last_login_at: null,
      is_admin: false,
      levels: { budget: 1, tools: 1 },
      permissions_since: null,
      permissions_origin: null,
      profile_ids: [7],
      overrides: { budget: { level: 1, reason: "" } },
    },
  ],
};

describe("Berechtigungen", () => {
  it("filtert nach Name und Bereich und fasst die Rechte zusammen", () => {
    const names = (list: PermissionPerson[]) => list.map((person) => person.display_name);
    const people = OVERVIEW.people as PermissionPerson[];
    expect(names(filterPermissionPeople(people, "MAX@", ""))).toEqual(["Max Muster"]);
    expect(names(filterPermissionPeople(people, "", "budget"))).toEqual(["Max Muster"]);
    expect(names(filterPermissionPeople(people, "", "ohne"))).toEqual(["Ina Beispiel"]);
    expect(rightLabels(people[1]!, OVERVIEW.areas)).toEqual(["IT-Budget · Lesen", "IT-Tools"]);
    expect(names(filterPermissionPeople(people, "", "", { profile: 7 }))).toEqual(["Max Muster"]);
    expect(names(filterPermissionPeople(people, "", "", { deviations: true }))).toEqual([
      "Max Muster",
    ]);
  });

  it("speichert neue Stufen einer Person", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
        if (url === "/api/admin/settings") {
          return new Response(JSON.stringify({ smtp: {} }), { status: 200 });
        }
        if (method === "PUT") {
          return new Response(
            JSON.stringify({ ...OVERVIEW.people[1], levels: { budget: 2, tools: 1 } }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify(OVERVIEW), { status: 200 });
      }),
    );
    render(<AdminPage section="berechtigungen" />);
    fireEvent.click(await screen.findByRole("link", { name: "Max Muster" }));
    const detail = await screen.findByRole("region", { name: "Max Muster" });
    // Herkunft: Tools aus dem Profil, Budget als Abweichung
    const operations = within(detail).getByRole("group", { name: "Betrieb" });
    expect(within(operations).getByText("IT-Team")).toBeInTheDocument();
    const finance = within(detail).getByRole("group", { name: "Finanzen" });
    expect(within(finance).getByText("Stufen im Überblick")).toBeInTheDocument();
    fireEvent.change(within(detail).getByRole("combobox", { name: "Stufe IT-Budget" }), {
      target: { value: "2" },
    });
    // Unter dem Bereich steht, was die gewählte Stufe darf
    expect(
      within(finance).getAllByText("Zusätzlich pflegst du Posten und Rechnungen.")[0],
    ).toBeInTheDocument();
    expect(within(finance).getByText("Bearbeiten:")).toBeInTheDocument();
    fireEvent.change(within(detail).getByRole("textbox", { name: "Begründung IT-Budget" }), {
      target: { value: "Vertretung" },
    });
    fireEvent.click(within(detail).getByRole("button", { name: "Rechte speichern" }));
    expect(await screen.findByText(/sind gespeichert/)).toBeInTheDocument();
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.url).toBe("/api/admin/permissions/p2");
    expect(put?.body).toEqual({
      levels: { budget: 2, tools: 1 },
      reasons: { budget: "Vertretung" },
    });
  });

  it("zeigt die Vorschau einer Person mit Freigaben und übernimmt eine neue Stufe", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const body = url.endsWith("/grants")
          ? {}
          : url === "/api/admin/settings"
            ? { smtp: {} }
            : OVERVIEW;
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    render(<AdminPage section="berechtigungen" />);
    fireEvent.click(await screen.findByRole("link", { name: "Max Muster" }));
    const detail = await screen.findByRole("region", { name: "Max Muster" });
    fireEvent.click(within(detail).getAllByRole("button", { name: "Vorschau" })[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Vorschau: Max Muster" });
    expect(urls).toContain("/api/admin/permissions/p2/grants");
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Bereich" }), {
      target: { value: "budget" },
    });
    expect(within(dialog).getByText(/Erst mit „Bearbeiten“/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Stufe IT-Budget" }), {
      target: { value: "2" },
    });
    expect(within(dialog).getByText(/ungespeicherten Änderungen/)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Gewählt, aber noch nicht gespeichert
    expect(within(detail).getByRole("combobox", { name: "Stufe IT-Budget" })).toHaveValue("2");
    expect(within(detail).getByRole("button", { name: "Rechte speichern" })).toBeEnabled();
  });

  describe("Hinweis an der Stufe", () => {
    const netbird = {
      key: "netbird",
      name: "NetBird",
      hint: "Hinweis",
      section: "Betrieb",
      levels: [{ label: "Kein Zugriff" }, { label: "Nutzen" }, { label: "Verwalten" }],
    };
    const open = async (roles: string[]) => {
      const overview = { ...OVERVIEW, areas: [...OVERVIEW.areas, netbird] };
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          const body = url === "/api/admin/settings" ? { smtp: {} } : overview;
          return new Response(JSON.stringify(body), { status: 200 });
        }),
      );
      render(
        <HelpProvider roles={roles}>
          <AdminPage section="berechtigungen" />
        </HelpProvider>,
      );
      fireEvent.click(await screen.findByRole("link", { name: "Max Muster" }));
      const detail = await screen.findByRole("region", { name: "Max Muster" });
      const choose = (value: string) =>
        fireEvent.change(within(detail).getByRole("combobox", { name: "Stufe NetBird" }), {
          target: { value },
        });
      return { detail, choose };
    };

    it("steht nur bei begrenzten Stufen und fragt vor dem Wechsel zur Freigabe nach", async () => {
      const { detail, choose } = await open(["Werkbank.Admin", "NetBird.Reader", "NetBird.Admin"]);
      const limit = /Sieht nur freigegebene Bereiche/;
      expect(within(detail).queryByText(limit)).toBeNull();
      choose("2");
      expect(within(detail).queryByText(limit)).toBeNull();
      choose("1");
      expect(within(detail).getByText(limit)).toBeInTheDocument();
      const link = within(detail).getByRole("link", { name: "NetBird › Bereiche" });
      expect(link).toHaveAttribute("href", "/monitoring/netbird/bereiche");
      // Die Stufe ist noch nicht gespeichert
      fireEvent.click(link);
      expect(
        await screen.findByRole("alertdialog", { name: "Seite verlassen?" }),
      ).toBeInTheDocument();
    });

    it("nennt den Weg ohne Link, wenn die Seite für einen selbst gesperrt ist", async () => {
      const { detail, choose } = await open(["Werkbank.Admin"]);
      choose("1");
      expect(within(detail).getByText(/NetBird › Bereiche/)).toBeInTheDocument();
      expect(within(detail).queryByRole("link", { name: "NetBird › Bereiche" })).toBeNull();
    });
  });
});
