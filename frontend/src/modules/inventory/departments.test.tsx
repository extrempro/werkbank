import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { siteParam } from "../../components/PickFilter";
import { TICKETS_MEMBER } from "../../navigation";
import { DepartmentDetailPage } from "./DepartmentDetailPage";
import { DepartmentsPage } from "./DepartmentsPage";
import {
  dutyList,
  parseDepartmentPath,
  type DepartmentList,
  type DepartmentPageData,
  type DepartmentTab,
} from "./departmentsApi";

const READER = ["Bestand.Reader"];
const EDITOR = ["Bestand.Editor"];
const BASE = "/api/inventory/departments";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/bestand/abteilungen");
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      const answer = routes[`${method} ${url}`.split("?")[0] ?? ""];
      return answer === undefined
        ? new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 })
        : new Response(JSON.stringify(answer), { status: 200 });
    }),
  );
  return calls;
}

const list: DepartmentList = {
  items: [
    {
      id: 3,
      name: "Einkauf",
      color: "violett",
      short: "EK",
      positions: 2,
      vacant: 1,
      workplaces: 1,
      pool: 2,
      kinds: [{ kind: "Notebook", count: 2 }],
      duties: [
        { key: "netze", count: 1 },
        { key: "racks", count: 3 },
      ],
    },
    {
      id: 4,
      name: "Vertrieb",
      color: "blau",
      short: "VT",
      positions: 0,
      vacant: 0,
      workplaces: 0,
      pool: 0,
      kinds: [],
      duties: [],
    },
  ],
  positions_without: 1,
  duties_without: [{ key: "vlans", count: 2 }],
};

const ina = { oid: "oid-1", name: "Ina Beispiel", upn: "ina@example.com" };

function device(id: number, kind: string) {
  return {
    id,
    name: `${kind} ${id}`,
    label: `${kind} ${id}`,
    kind_id: kind === "Notebook" ? 1 : 2,
    kind,
    maker: null,
    model: null,
    serial: "",
    inventory_no: `INV-${id}`,
    hostname: "",
    source: "hand",
    status: "aktiv" as const,
    place: null,
    holder: "ST-001 Leitung",
    use: "zugeordnet" as const,
    people: [ina],
    where: null,
    lent: null,
    todo: [],
  };
}

const position = {
  id: 7,
  number: "ST-001",
  name: "Leitung",
  department_id: 3,
  department: "Einkauf",
  department_ref: null,
  person: ina,
  workplaces: 1,
  hardware: 1,
  sites: "",
  seats: [{ id: 1, number: "AP-001", room: "1.01", place: "1.01 · EG", shared: true }],
  kinds: [{ kind: "Notebook", count: 1 }],
  todo: [{ reason: "konto" as const, exit_id: 5, entry_id: null, first_day: null }],
  packages: { names: ["Büro Basis"], quota: false },
};

const page = {
  id: 3,
  name: "Einkauf",
  color: "violett",
  short: "EK",
  positions: [
    position,
    {
      ...position,
      id: 8,
      number: "ST-002",
      name: "Sachbearbeitung",
      person: null,
      seats: [],
      kinds: [],
      todo: [],
      packages: { names: [], quota: false },
    },
  ],
  hidden: 1,
  workplaces: [],
  pool: [],
  devices: [
    ...Array.from({ length: 11 }, (_, index) => device(index + 1, "Notebook")),
    device(40, "Monitor"),
  ],
  shared_devices: 1,
  kinds: [
    { kind: "Monitor", count: 1 },
    { kind: "Notebook", count: 11 },
  ],
  packages: [{ name: "Büro Basis", count: 1 }],
  quotas: [{ id: 9, name: "Aushilfen", package: "Büro Basis", amount: 5, used: 2 }],
  software: [
    {
      id: 1,
      name: "Planer",
      persons: 2,
      price_cents: 12_000,
      cents: 24_000,
      incomplete: false,
    },
    { id: 2, name: "Zeichner", persons: 1, price_cents: null, cents: null, incomplete: true },
  ],
  duties: [
    {
      key: "netze",
      items: [{ name: "10.0.0.0/24", sub: "Büro", link: "/bestand/netz/netze/5" }],
    },
  ],
  duty_keys: ["netze", "uebergeordnet", "vlans", "racks", "geraete", "software"],
} as unknown as DepartmentPageData;

const show = (tab: DepartmentTab, roles: readonly string[] = READER) =>
  render(<DepartmentDetailPage departmentId={3} tab={tab} roles={roles} />);

describe("Abteilungen: Liste", () => {
  it("nennt je Abteilung, was sie nutzt und wofür sie zuständig ist", async () => {
    stubFetch({ [`GET ${BASE}`]: list });
    render(<DepartmentsPage roles={READER} />);
    const row = (await screen.findByText("Einkauf")).closest("tr")!;
    expect(row.textContent).toContain("1 unbesetzt");
    expect(row.textContent).toContain("dazu 2 im Pool");
    expect(row.textContent).toContain("2 x Notebook");
    expect(within(row).getByText("1 Netz")).toBeTruthy();
    expect(within(row).getByText("3 Racks")).toBeTruthy();
    expect(screen.getByText("nichts eingetragen")).toBeTruthy();
    expect(screen.getByText("2 Abteilungen")).toBeTruthy();
    // Was fehlt, führt in die Liste, in der man es einträgt
    expect(screen.getByRole("link", { name: "1 Stelle" }).getAttribute("href")).toBe(
      "/bestand/stellen?abteilung=ohne",
    );
    expect(screen.getByRole("link", { name: "2 VLANs" }).getAttribute("href")).toBe(
      "/bestand/netz/vlans?abteilung=ohne",
    );
    expect(screen.queryByRole("link", { name: "In den Stammdaten verwalten" })).toBeNull();
    // Die ganze Zeile führt zur Abteilung
    fireEvent.click(within(row).getByText("1 Netz"));
    expect(window.location.pathname).toBe("/bestand/abteilungen/3");
  });

  it("meldet, wenn nichts geladen werden konnte", async () => {
    stubFetch({});
    render(<DepartmentsPage roles={EDITOR} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("link", { name: "In den Stammdaten verwalten" })).toBeTruthy();
  });
});

describe("Abteilungen: Seite", () => {
  it("zeigt im Überblick je Thema eine Zeile, die zum Reiter führt", async () => {
    stubFetch({ [`GET ${BASE}/3`]: page });
    show("uebersicht");
    expect(await screen.findByRole("heading", { level: 1, name: "Einkauf" })).toBeTruthy();
    expect(document.querySelector(".head-card .dept-sign")).toBeTruthy();
    const href = (name: RegExp) => screen.getByRole("link", { name }).getAttribute("href");
    expect(href(/^Stellen\s*2/)).toBe("/bestand/abteilungen/3/stellen");
    expect(href(/^Geräte\s*12/)).toBe("/bestand/abteilungen/3/geraete");
    expect(href(/^Software\s*2/)).toBe("/bestand/abteilungen/3/lizenzen");
    expect(href(/^Netze\s*1/)).toBe("/bestand/abteilungen/3/zustaendig");
    expect(screen.getByText(/240,00\s€ netto im Jahr/)).toBeTruthy();
    // Zu klären: die Stelle mit dem abgelaufenen Konto
    fireEvent.click(screen.getByRole("button", { name: "Stelle öffnen, Leitung" }));
    expect(window.location.pathname).toBe("/bestand/stellen/7");
  });

  it("sagt, was wegen der Rechte fehlt, und zeigt keinen Reiter für Tickets", async () => {
    stubFetch({
      [`GET ${BASE}/3`]: {
        ...page,
        quotas: null,
        software: null,
        duties: [],
        duty_keys: ["software", "laufwerke", "teams"],
      },
    });
    show("tickets");
    expect(await screen.findByText(/^Mit deinen Rechten stehen hier nicht:/)).toBeTruthy();
    expect(
      screen.getByText(
        /Netze, VLANs, DNS-Zonen und öffentliche IPs, Racks und Infrastruktur, Software mit Kosten, Kontingente, Tickets/,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Tickets/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    // Ohne den Reiter gilt der Überblick, samt Hinweis auf direkt Eingetragene
    expect(screen.getByText(/Wer dort direkt als Person eingetragen ist, fehlt hier/)).toBeTruthy();
  });

  it("listet Stellen und die ausgeblendeten als Zahl", async () => {
    stubFetch({ [`GET ${BASE}/3`]: page });
    show("stellen");
    const row = (await screen.findByRole("link", { name: "Leitung" })).closest("tr")!;
    expect(row.textContent).toContain("Ina Beispiel");
    expect(row.textContent).toContain("Raum 1.01");
    expect(row.textContent).toContain("Büro Basis");
    expect(screen.getByText("unbesetzt")).toBeTruthy();
    expect(screen.getByText(/Eine weitere Stelle/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "In „Stellen“ öffnen" }).getAttribute("href")).toBe(
      "/bestand/stellen?abteilung=3",
    );
  });

  it("zeigt Geräte stückweise und nach Art", async () => {
    stubFetch({ [`GET ${BASE}/3`]: page });
    show("geraete");
    const rows = () => screen.getAllByRole("row").length - 1;
    await screen.findByRole("button", { name: "Alle (12)" });
    expect(rows()).toBe(10);
    fireEvent.click(screen.getByRole("button", { name: "Monitor (1)" }));
    expect(rows()).toBe(1);
    expect(screen.getByRole("link", { name: "In „Hardware“ öffnen" }).getAttribute("href")).toBe(
      "/bestand/hardware?abteilung=3&art=2",
    );
    expect(screen.getByText(/1 Gerät nutzt auch eine andere Abteilung/)).toBeTruthy();
  });

  it("rechnet nur bekannte Preise zusammen und nennt die Lücken", async () => {
    stubFetch({ [`GET ${BASE}/3`]: page });
    show("lizenzen");
    expect(await screen.findByText(/240,00\s€ netto im Jahr/)).toBeTruthy();
    expect(screen.getByText("In der Summe fehlen Preise bei Zeichner.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Kontingent Aushilfen" })).toBeTruthy();
    expect(screen.getByText("2 von 5 vergeben")).toBeTruthy();
  });

  it("zeigt offene Tickets und die Zahl im Reiter", async () => {
    stubFetch({
      [`GET ${BASE}/3`]: page,
      "GET /api/tickets/by-department/3": {
        items: [
          {
            number: 12,
            subject: "Drucker klemmt",
            status: "new",
            person: "Ina Beispiel",
            person_oid: "oid-1",
          },
        ],
        hidden: 2,
        open: 1,
        total: 1,
      },
    });
    show("tickets", [...READER, TICKETS_MEMBER]);
    expect(await screen.findByRole("link", { name: "Drucker klemmt" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Tickets (1)" })).toBeTruthy();
    expect(screen.getByText(/2 weitere Tickets liegen in Bereichen/)).toBeTruthy();
  });

  it("zeigt Doku-Seiten, die auf die Abteilung verweisen, auch ohne Zugang zu den Tickets", async () => {
    stubFetch({
      [`GET ${BASE}/3`]: page,
      "GET /api/doku/backlinks": [
        {
          id: "s-1",
          title: "Notfallplan",
          path: "IT › Abläufe",
          updated_at: "2026-12-01T08:00:00Z",
          updated_by_name: "Ina Beispiel",
          snippet: "",
        },
      ],
    });
    const { unmount } = show("uebersicht");
    const row = await screen.findByRole("link", { name: /^Doku-Seiten\s*1/ });
    expect(row.textContent).toContain("Notfallplan");
    expect(row.getAttribute("href")).toBe("/bestand/abteilungen/3/tickets");
    expect(screen.getByRole("link", { name: "Doku (1)" })).toBeTruthy();
    unmount();
    show("tickets");
    expect(await screen.findByRole("link", { name: "Notfallplan" })).toBeTruthy();
    expect(screen.queryByText("Keine offenen Tickets.")).toBeNull();
  });

  it("ändert Name, Kürzel und Farbe", async () => {
    const calls = stubFetch({
      [`GET ${BASE}/3`]: page,
      [`PUT ${BASE}/3`]: { departments: [] },
    });
    show("uebersicht", EDITOR);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Kürzel/), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    expect(within(dialog).getAllByText("Bitte trag ein Kürzel ein.").length).toBeGreaterThan(0);
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    fireEvent.change(within(dialog).getByLabelText(/^Kürzel/), { target: { value: "ein" } });
    fireEvent.click(within(dialog).getByLabelText("Blau"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      name: "Einkauf",
      color: "blau",
      short: "EIN",
    });
    expect(screen.getByText("Die Abteilung ist gespeichert.")).toBeTruthy();
  });
});

describe("Abteilungen: Adressen", () => {
  it("kennt nur eigene Reiter", () => {
    expect(parseDepartmentPath("/bestand/abteilungen/3")).toEqual({ id: 3, tab: "uebersicht" });
    expect(parseDepartmentPath("/bestand/abteilungen/3/geraete")).toEqual({
      id: 3,
      tab: "geraete",
    });
    expect(parseDepartmentPath("/bestand/abteilungen/3/anderes")).toBeNull();
    expect(parseDepartmentPath("/bestand/abteilungen/x")).toBeNull();
  });

  it("öffnet übergeordnete Netze in der Gruppierung, die sie zeigt", () => {
    expect(dutyList("uebergeordnet", 3)).toBe(
      "/bestand/netz/netze?abteilung=3&gruppe=uebergeordnet",
    );
  });

  it("öffnet DNS-Zonen und öffentliche IPs gefiltert", () => {
    expect(dutyList("zonen", 3)).toBe("/bestand/netz/dns?abteilung=3");
    expect(dutyList("bloecke", "ohne")).toBe("/bestand/netz/ips?abteilung=ohne");
  });

  it("zeigt Konten und Einstellungen ohne Absprung, weil ihre Listen nicht filtern", () => {
    expect(dutyList("konten", 3)).toBeUndefined();
    expect(dutyList("einstellungen", 3)).toBeUndefined();
  });

  it("öffnet Zuständigkeiten nur für die gemeinte Art", () => {
    expect(dutyList("laufwerke", 3)).toBe("/bestand/zustaendigkeiten?abteilung=3&art=laufwerk");
  });

  it("findet bei einer unbekannten Angabe in der Adresse nichts", () => {
    expect([siteParam(""), siteParam("ohne"), siteParam("7")]).toEqual([null, 0, 7]);
    for (const value of ["abc", "0", "-1", "99999999999"]) {
      expect(siteParam(value)).toBe(2_000_000_000);
    }
  });
});
