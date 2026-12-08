import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AreasAdmin, MyAreas, ZbxMaintenance } from "./api";
import { MonitoringAreasPage } from "./MonitoringAreasPage";
import { ZabbixMaintenancesPage } from "./ZabbixPages";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = handler(String(input), init);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const me: MyAreas = {
  legacy: false,
  admin: false,
  others: true,
  areas: [
    { id: 1, name: "IT", role: "lesen", own: true },
    { id: 2, name: "Haustechnik", role: "lesen", own: false },
  ],
};

const maintenance: ZbxMaintenance = {
  maintenanceid: "301",
  name: "Firmware Strom",
  state: "laeuft",
  with_data: true,
  active_since: "2026-11-01T00:00:00Z",
  active_till: "2027-11-01T00:00:00Z",
  windows: [],
  recurring: [],
  hosts: 1,
  host_names: ["USV C"],
  groups: [],
  other_hosts: 2,
  other_host_names: ["Server D", "Server E"],
};

describe("Bereiche auf den Seiten", () => {
  it("wählt einen fremden Bereich, zeigt den Hinweis und lädt gefiltert", async () => {
    const fetchMock = stubFetch((url) => (url.endsWith("/areas/me") ? me : [maintenance]));
    render(<ZabbixMaintenancesPage />);
    const picker = await screen.findByRole("combobox", { name: /Bereich/ });
    fireEvent.change(picker, { target: { value: "2" } });
    expect(await screen.findByText(/eines anderen Teams, nur lesend/)).toBeVisible();
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("bereich=2"))).toBe(true),
    );
    expect(window.location.search).toBe("?bereich=2");
    fireEvent.click(screen.getByRole("button", { name: "Zurück zu meinen Bereichen" }));
    expect(screen.queryByText(/eines anderen Teams/)).toBeNull();
  });

  it("nennt betroffene Hosts anderer Bereiche erst auf Wunsch", async () => {
    stubFetch((url) => (url.endsWith("/areas/me") ? me : [maintenance]));
    render(<ZabbixMaintenancesPage />);
    expect(
      await screen.findByText(/2 weitere Hosts in anderen Bereichen sind betroffen/),
    ).toBeVisible();
    expect(screen.queryByText("Server D, Server E")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Alle betroffenen Hosts zeigen" }));
    expect(screen.getByText("Server D, Server E")).toBeVisible();
  });

  it("zeigt ohne Bereiche keine Auswahl", async () => {
    stubFetch((url) =>
      url.endsWith("/areas/me")
        ? { legacy: true, admin: false, others: false, areas: [] }
        : [{ ...maintenance, other_hosts: 0, other_host_names: [] }],
    );
    render(<ZabbixMaintenancesPage />);
    expect(await screen.findByText("Firmware Strom")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: /Bereich/ })).toBeNull();
  });
});

const admin: AreasAdmin = {
  areas: [
    {
      id: 1,
      name: "IT",
      all_groups: false,
      groups: [{ id: "11", name: "Server" }],
      prefixes: ["srv-"],
      prefix_groups: [{ id: "13", name: "srv-web" }],
      hosts: 4,
      shared: 1,
      notify: true,
      min_severity: 4,
      grants: [
        {
          kind: "profil",
          user_id: null,
          oid: null,
          profile_id: 3,
          name: "IT-Team",
          role: "lesen",
          role_label: "Lesen",
          others: false,
        },
      ],
      updated_at: "2026-12-01T08:00:00Z",
    },
  ],
  groups: [
    { id: "11", name: "Server", hosts: 4, areas: [1] },
    { id: "12", name: "Gebäudetechnik", hosts: 2, areas: [] },
    { id: "13", name: "srv-web", hosts: 1, areas: [1] },
    { id: "14", name: "SRV-Datenbank", hosts: 1, areas: [] },
  ],
  unassigned: [{ id: "12", name: "Gebäudetechnik", hosts: 2, areas: [] }],
  people: [{ id: "u-1", oid: "oid-1", name: "Ina Beispiel" }],
  profiles: [{ id: 3, name: "IT-Team" }],
};

describe("MonitoringAreasPage", () => {
  it("zeigt Bereiche und Hostgruppen ohne Bereich", async () => {
    stubFetch(() => admin);
    render(<MonitoringAreasPage />);
    expect(await screen.findByRole("button", { name: "IT" })).toBeVisible();
    expect(screen.getByText("Eine Hostgruppe gehört zu keinem Bereich.", { exact: false }));
    expect(screen.getByText("ab Hoch")).toBeVisible();
    expect(screen.getByText(/1 auch in anderen Bereichen/)).toBeVisible();
    expect(screen.getByText(/Präfix „srv-“ · 1 Hostgruppe/)).toBeVisible();
  });

  it("legt einen Bereich mit Gruppe, Person und Benachrichtigung an", async () => {
    const fetchMock = stubFetch(() => admin);
    render(<MonitoringAreasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Bereich anlegen" }));
    const form = screen.getByRole("region", { name: "Neuer Bereich" });
    fireEvent.click(within(form).getByRole("button", { name: "Bereich anlegen" }));
    expect(await within(form).findByText("2 Angaben fehlen noch.")).toBeVisible();

    fireEvent.change(within(form).getByRole("textbox", { name: /Name/ }), {
      target: { value: "Haustechnik" },
    });
    const groups = within(form).getByRole("combobox", { name: "Hostgruppe hinzufügen" });
    fireEvent.focus(groups);
    fireEvent.change(groups, { target: { value: "Gebäude" } });
    fireEvent.click(await screen.findByRole("option", { name: /Gebäudetechnik/ }));
    expect(within(form).getByRole("list", { name: "Gewählte Hostgruppen" })).toHaveTextContent(
      "Gebäudetechnik",
    );

    // Präfix: Vorschau beim Tippen, dann alle Treffer (ohne Groß-/Kleinschreibung)
    const prefix = within(form).getByRole("textbox", { name: /Präfix hinzufügen/ });
    fireEvent.click(
      within(form).getByRole("button", { name: "Hinzufügen – Präfix für Hostgruppen" }),
    );
    expect(within(form).getByText(/Gib den Anfang der Namen ein/)).toBeVisible();
    fireEvent.change(prefix, { target: { value: "srv-" } });
    expect(within(form).getByText("Trifft heute 2 Hostgruppen.")).toBeVisible();
    fireEvent.keyDown(prefix, { key: "Enter" });
    expect(
      within(form).getByRole("list", { name: "Gewählte Präfixe für Hostgruppen" }),
    ).toHaveTextContent("srv-");
    expect(within(form).getByRole("list", { name: "Hostgruppen über Präfixe" })).toHaveTextContent(
      /srv-web.*SRV-Datenbank|SRV-Datenbank.*srv-web/,
    );
    fireEvent.change(prefix, { target: { value: "SRV-" } });
    fireEvent.click(
      within(form).getByRole("button", { name: "Hinzufügen – Präfix für Hostgruppen" }),
    );
    expect(within(form).getByText("Dieses Präfix steht schon in der Liste.")).toBeVisible();
    fireEvent.change(prefix, { target: { value: "" } });

    const target = within(form).getByRole("combobox", { name: "Person oder Profil hinzufügen" });
    fireEvent.focus(target);
    fireEvent.change(target, { target: { value: "Ina" } });
    fireEvent.click(await screen.findByRole("option", { name: /Ina Beispiel/ }));
    fireEvent.change(within(form).getByRole("combobox", { name: "Recht für Ina Beispiel" }), {
      target: { value: "berichte" },
    });
    fireEvent.click(within(form).getByRole("checkbox", { name: /Andere Bereiche einsehen/ }));
    fireEvent.click(within(form).getByRole("checkbox", { name: /Bei neuen Warnungen/ }));
    fireEvent.change(within(form).getByRole("combobox", { name: /Ab Schweregrad/ }), {
      target: { value: "5" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Bereich anlegen" }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true),
    );
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({
      name: "Haustechnik",
      all_groups: false,
      groups: [{ id: "12" }],
      prefixes: ["srv-"],
      notify: true,
      min_severity: 5,
      grants: [{ user_id: "u-1", profile_id: null, role: "berichte", others: true }],
    });
    expect(await screen.findByText("Der Bereich „Haustechnik“ ist angelegt.")).toBeVisible();
  });

  it("löscht einen Bereich erst nach Bestätigung", async () => {
    const fetchMock = stubFetch(() => admin);
    render(<MonitoringAreasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "IT" }));
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("letzte Bereich");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true),
    );
  });
});
