import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { monthLabel, percentText, pieSlices, type InventoryStatistics } from "./api";
import { monthsText, namesText, type Overview, type Planning } from "./overviewApi";
import { InventoryStatisticsPage } from "./StatisticsPage";

const ALL = ["Bestand.Reader", "Software.Reader", "Netz.Reader", "Racks.Reader"];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** Antwort je Adresse; ohne Eintrag gilt die ohne Filter */
function stubFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      const body = routes[url] ?? routes[url.split("?")[0] ?? ""];
      return body
        ? new Response(JSON.stringify(body), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

const overview: Overview = {
  sites: [
    { id: 1, name: "Standort A, Beispielstadt" },
    { id: 2, name: "Standort B, Beispielstadt" },
  ],
  areas: [{ id: 7, name: "Netzwerk" }],
  own_areas: true,
  cards: [
    {
      key: "geraete",
      title: "Geräte",
      total: 1234,
      unit: "im Bestand",
      parts: [
        {
          label: "In Benutzung",
          count: 1200,
          tone: "1",
          link: "/bestand/hardware?ansicht=zugeordnet",
        },
        { label: "Frei im Lager", count: 34, tone: "2", link: "/bestand/hardware?ansicht=frei" },
      ],
      facts: [
        {
          label: "Zu ersetzen",
          count: 5,
          of: null,
          unit: "",
          link: "/bestand/hardware?erneuerung=faellig",
          warn: true,
        },
        {
          label: "Lizenzen vergeben",
          count: 3,
          of: 8,
          unit: "",
          link: "/bestand/software",
          warn: false,
        },
      ],
    },
  ],
  by_site: {
    columns: ["Geräte", "Netze"],
    rows: [
      {
        name: "Standort A, Beispielstadt",
        cells: [
          { count: 12, link: "/bestand/hardware?standort=1" },
          { count: 0, link: "/bestand/netz/netze?standort=1" },
        ],
      },
    ],
  },
};

const planning: Planning = {
  nets: {
    rows: [
      { id: 3, name: "Clients", cidr: "10.0.0.0/24", free: 6, plus: 6, months: 5 },
      { id: 4, name: "", cidr: "10.0.1.0/24", free: 40, plus: 10, months: 23 },
    ],
    later: 2,
    early: 1,
  },
  rooms: [
    { id: 1, name: "Raum 1", place: "Standort A", rack: "A1", gap: 10.5, free: 2, poe: 0 },
    { id: 2, name: "Raum 2", place: "Standort B", rack: "B1", gap: 3, free: 12, poe: 8 },
  ],
  outages: {
    has_ups: true,
    ups: [{ id: 9, name: "USV-1", place: "Raum 1", names: ["SRV-1", "SRV-2", "SRV-3"], count: 5 }],
    switches: [],
  },
};

const stats: InventoryStatistics = {
  makers: [
    { id: 1, name: "Hersteller A", count: 3 },
    { id: 0, name: "Ohne Hersteller", count: 1 },
  ],
  kinds: [
    { id: 5, name: "Notebook", count: 3 },
    { id: 6, name: "Headset", count: 1 },
  ],
  departments: [{ id: 0, name: "Ohne Abteilung", count: 4 }],
  total: 4,
  charts: [
    {
      key: "art",
      title: "Geräte je Art",
      items: [
        { label: "Notebook", count: 3, value: 5 },
        { label: "Headset", count: 1, value: 6 },
      ],
      filter: "kind",
      note: "",
      unit: "Geräte",
    },
    {
      key: "standorte",
      title: "Geräte je Standort",
      items: [
        { label: "Standort A", count: 3, value: 1 },
        { label: "Ohne Standort", count: 1, value: 0 },
      ],
      filter: "site",
      note: "",
      unit: "Geräte",
    },
    {
      key: "os",
      title: "Betriebssystem (NinjaOne)",
      items: [
        { label: "Windows 11 Pro", count: 3 },
        { label: "Windows 10 Pro", count: 1, warn: true },
      ],
      filter: null,
      note: "",
      unit: "Geräte",
    },
  ],
};

const ROUTES = {
  "/api/inventory/overview": overview,
  "/api/inventory/planning": planning,
  "/api/inventory/statistics": stats,
};

describe("Statistik: Hilfsfunktionen", () => {
  it("rechnet Anteile, Monate und Stücke", () => {
    expect(percentText(1, 3)).toBe("33 %");
    expect(percentText(1, 300)).toBe("<1 %");
    expect(percentText(0, 0)).toBe("0 %");
    expect(monthLabel("2026-03")).toBe("03/26");
    const many = Array.from({ length: 10 }, (_, index) => ({
      label: `M${index}`,
      count: 10 - index,
    }));
    const slices = pieSlices(many);
    expect(slices).toHaveLength(8);
    expect(slices[7]).toEqual({ label: "Andere", count: 3 + 2 + 1 });
  });

  it("schreibt Namen und Zeit aus", () => {
    expect(namesText({ names: ["A", "B"], count: 2 })).toBe("A, B");
    expect(namesText({ names: ["A"], count: 4 })).toBe("A + 3 weitere");
    expect([0, 1, 5].map(monthsText)).toEqual(["unter 1 Monat", "1 Monat", "5 Monaten"]);
  });
});

describe("Statistik: Überblick", () => {
  it("führt von jeder Zahl zur passenden Liste", async () => {
    stubFetch(ROUTES);
    render(<InventoryStatisticsPage roles={ALL} />);
    const card = within(await screen.findByRole("region", { name: "Geräte" }));
    expect(card.getByText("1.234")).toBeTruthy();
    const target = (name: RegExp) => card.getByRole("link", { name }).getAttribute("href");
    expect(target(/In Benutzung\s*1.200/)).toBe("/bestand/hardware?ansicht=zugeordnet");
    expect(target(/Zu ersetzen\s*5/)).toBe("/bestand/hardware?erneuerung=faellig");
    expect(target(/Lizenzen vergeben\s*3 von 8/)).toBe("/bestand/software");
    const cell = screen.getByRole("link", { name: "12 Geräte, Standort A, Beispielstadt" });
    expect(cell.getAttribute("href")).toBe("/bestand/hardware?standort=1");
    // Wo nichts ist, führt nichts hin
    expect(screen.queryByRole("link", { name: /0 Netze/ })).toBeNull();
  });

  it("grenzt nach Standort und Pflegebereich ein, in der Adresse", async () => {
    const calls = stubFetch(ROUTES);
    render(<InventoryStatisticsPage roles={ALL} />);
    fireEvent.change(await screen.findByLabelText("Standort"), { target: { value: "2" } });
    expect(window.location.search).toBe("?standort=2");
    expect(screen.getByText(/haben keinen Standort/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Pflegebereich"), { target: { value: "meine" } });
    expect(window.location.search).toBe("?standort=2&bereich=meine");
    expect(calls).toContain("/api/inventory/overview?site=2&bereich=meine");
    expect(screen.getByText(/nur, was einen Pflegebereich hat/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(window.location.search).toBe("");
  });

  it("zeigt bei einem unbrauchbaren Standort in der Adresse alles", async () => {
    window.history.replaceState(null, "", "/bestand/statistik?standort=ohne&reiter=geraete");
    const calls = stubFetch(ROUTES);
    render(<InventoryStatisticsPage roles={ALL} />);
    // „Ohne Standort“ lässt sich nicht für die ganze Seite wählen
    fireEvent.click(await screen.findByRole("button", { name: /^Standort A/ }));
    expect(window.location.search).toBe("?standort=1&reiter=geraete");
    expect(screen.queryByRole("button", { name: /^Ohne Standort/ })).toBeNull();
    expect(calls[0]).toBe("/api/inventory/overview");
  });

  it("zeigt je Recht nur seine Reiter und nimmt alte Links hin", async () => {
    window.history.replaceState(null, "", "/bestand/statistik?bereich=verleih&reiter=geraete");
    const calls = stubFetch({
      ...ROUTES,
      "/api/inventory/overview": { ...overview, sites: [], areas: [] },
    });
    render(<InventoryStatisticsPage roles={["Software.Reader"]} />);
    expect(await screen.findByRole("region", { name: "Geräte" })).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByLabelText("Pflegebereich")).toBeNull();
    expect(calls).toEqual(["/api/inventory/overview"]);
  });
});

describe("Statistik: Planung", () => {
  it("beantwortet die drei Fragen", async () => {
    window.history.replaceState(null, "", "/bestand/statistik?reiter=planung");
    stubFetch(ROUTES);
    render(<InventoryStatisticsPage roles={ALL} />);
    const nets = within(await screen.findByRole("region", { name: "Welches Netz läuft voll?" }));
    expect(nets.getByText(/hat in etwa 5 Monaten keine freie/)).toBeTruthy();
    expect(nets.getByText(/2 weitere Netze reichen.*Noch zu früh.*einem Netz/)).toBeTruthy();
    // Ohne Namen steht der Adressbereich
    expect(nets.getByRole("link", { name: "10.0.1.0/24" })).toBeTruthy();

    const space = within(screen.getByRole("region", { name: "Wo passt es hin?" }));
    expect(space.getByText("1 von 2 Räumen")).toBeTruthy();
    const first = () => space.getAllByRole("row")[1]!.textContent;
    expect(first()).toContain("Raum 2");
    fireEvent.change(space.getByLabelText("Freie Anschlüsse"), { target: { value: "0" } });
    fireEvent.change(space.getByLabelText("Platz am Stück"), { target: { value: "8" } });
    expect(first()).toContain("Raum 1");
    expect(first()).toContain("10,5 HE");

    const fails = within(screen.getByRole("region", { name: "Was fällt aus, wenn …?" }));
    expect(fails.getByText("5 Geräte")).toBeTruthy();
    expect(fails.getByText("SRV-1, SRV-2, SRV-3 + 2 weitere")).toBeTruthy();
  });

  it("sagt, wenn es noch nichts zu sagen gibt", async () => {
    window.history.replaceState(null, "", "/bestand/statistik?reiter=planung");
    stubFetch({
      ...ROUTES,
      "/api/inventory/planning": {
        nets: { rows: [], later: 0, early: 3 },
        rooms: [],
        outages: { has_ups: false, ups: [], switches: [] },
      },
    });
    render(<InventoryStatisticsPage roles={ALL} />);
    expect(await screen.findByText("Dazu lässt sich noch nichts sagen.")).toBeTruthy();
    expect(screen.getByText("Hier gibt es noch keine Racks.")).toBeTruthy();
    expect(screen.getByText("Es ist noch keine USV eingetragen.")).toBeTruthy();
  });
});

describe("Statistik: Geräte im Detail", () => {
  it("filtert über Auswahl und Balken und wechselt zur Tabelle", async () => {
    window.history.replaceState(null, "", "/bestand/statistik?reiter=geraete&standort=1");
    const calls = stubFetch({
      ...ROUTES,
      "/api/inventory/statistics?maker=1&kind=5&site=1": { ...stats, total: 2 },
    });
    render(<InventoryStatisticsPage roles={ALL} />);
    expect(await screen.findByText("4 aktive Geräte")).toBeTruthy();
    // Geräte im Bestand haben keinen Pflegebereich
    expect(screen.queryByLabelText("Pflegebereich")).toBeNull();
    expect(calls).toContain("/api/inventory/statistics?site=1");
    fireEvent.change(screen.getByLabelText("Hersteller"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /Notebook/ }));
    expect(await screen.findByText("2 aktive Geräte")).toBeTruthy();
    expect((screen.getByLabelText("Art") as HTMLSelectElement).value).toBe("5");

    fireEvent.click(screen.getAllByRole("button", { name: "Tabelle" })[2]!);
    expect(screen.getByText("beachten")).toBeTruthy();
    expect(screen.getByRole("cell", { name: "75 %" })).toBeTruthy();
  });
});
