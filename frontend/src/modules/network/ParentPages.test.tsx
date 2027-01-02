import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParentPage } from "./ParentPage";
import {
  parseParentPath,
  shareText,
  sizeText,
  usualSize,
  type ParentDetail,
  type ParentNet,
} from "./parentsApi";
import { SubnetPage } from "./SubnetPage";
import { SubnetsPage } from "./SubnetsPage";
import type { Subnet, SubnetsData } from "./subnetsApi";

const areaA = { id: 1, name: "Haustechnik" };
const areaB = { id: 2, name: "Fremd" };
const site = { id: 7, name: "Standort A" };
const stamps = {
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};

const building: ParentNet = {
  id: 1,
  within: [],
  cidr: "10.0.0.0/16",
  version: 4,
  name: "Gebäude A",
  note: "",
  area: areaA,
  site,
  department: { id: 3, name: "Abteilung A" },
  nets: 2,
  share: 0.8,
  can_edit: true,
  ...stamps,
};
const floor: ParentNet = {
  ...building,
  id: 2,
  within: [{ id: 1, cidr: building.cidr, name: building.name }],
  cidr: "10.0.4.0/22",
  name: "Etage 1",
  nets: 1,
  share: 25,
};

function net(id: number, cidr: string, name: string, parents: ParentNet[]): Subnet {
  return {
    id,
    within: parents.map((parent) => ({ id: parent.id, cidr: parent.cidr, name: parent.name })),
    cidr,
    version: 4,
    name,
    vlan_ref: null,
    dhcp_from: "",
    dhcp_to: "",
    note: "",
    area: areaA,
    site,
    responsible: null,
    usable: 254,
    used: 3,
    free: 251,
    hints: 0,
    next_free: null,
    can_edit: true,
    ...stamps,
  };
}
const servers = net(11, "10.0.0.0/24", "Server", [building]);
const clients = net(12, "10.0.4.0/24", "Clients", [building, floor]);
const other = net(13, "192.168.1.0/24", "Labor", []);

const list: SubnetsData = {
  subnets: [servers, clients, other],
  todo: [],
  todo_total: 0,
  parents: [building, floor],
  public: [],
  areas: [areaA, areaB],
  own_areas: [{ ...areaA, member: true, department_id: null }],
  departments: [{ id: 3, name: "Abteilung A" }],
  sites: [{ ...site, short: site.name, color: "petrol" }],
  vlans: [],
  without_area: false,
  can_create: true,
  can_manage: false,
  can_firewall: false,
};

const detail: ParentDetail = {
  parent: floor,
  site_ref: null,
  parts: [
    {
      kind: "netz",
      first: "10.0.4.0",
      last: "10.0.4.255",
      size: 256,
      share: 25,
      subnet: clients,
      parent: null,
      sizes: [],
    },
    {
      kind: "frei",
      first: "10.0.5.0",
      last: "10.0.7.255",
      size: 768,
      share: 75,
      subnet: null,
      parent: null,
      sizes: ["10.0.6.0/23", "10.0.5.0/24", "10.0.5.0/25"],
    },
  ],
  free: 768,
  can_create: true,
};

let calls: { method: string; path: string; body: unknown }[] = [];
function serve(given: Record<string, unknown>) {
  const answers: Record<string, unknown> = {
    "GET /api/netz/genutzt": { rows: [], total: 0 },
    ...given,
  };
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({
        method,
        path: input,
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
      });
      return Promise.resolve(
        new Response(JSON.stringify(answers[`${method} ${input}`] ?? []), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const nets = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("link")[0]?.textContent);

describe("Hilfsfunktionen", () => {
  it("liest die Kennung aus der Adresse", () => {
    expect(parseParentPath("/bestand/netz/netze/uebergeordnet/12")).toBe(12);
    expect(parseParentPath("/bestand/netz/netze/12")).toBeNull();
    expect(parseParentPath("/bestand/netz/netze/uebergeordnet/x")).toBeNull();
  });

  it("nennt Anteil und Größe, ohne auf voll oder leer zu runden", () => {
    expect(shareText(0)).toBe("0 % verplant");
    expect(shareText(0.4)).toBe("unter 1 % verplant");
    expect(shareText(99.9)).toBe("99 % verplant");
    expect(shareText(100)).toBe("100 % verplant");
    expect(sizeText(1)).toBe("1 Adresse");
    expect(sizeText(2 ** 80)).toBe("sehr viele Adressen");
  });

  it("schlägt die übliche Größe vor, sonst die größte", () => {
    expect(usualSize(["10.0.0.0/23", "10.0.0.0/24"])).toBe("10.0.0.0/24");
    expect(usualSize(["10.0.0.0/26", "10.0.0.0/27"])).toBe("10.0.0.0/26");
    expect(usualSize([])).toBe("");
  });
});

describe("Liste mit übergeordneten Netzen", () => {
  beforeEach(() => serve({ "GET /api/netz/netze": list }));

  it("zeigt Netze unter ihrem übergeordneten und klappt zu", async () => {
    render(<SubnetsPage />);
    const fold = await screen.findByRole("button", { name: "Netze in 10.0.4.0/22" });
    expect(nets()).toEqual([
      "10.0.0.0/16",
      "10.0.0.0/24",
      "10.0.4.0/22",
      "10.0.4.0/24",
      "192.168.1.0/24",
    ]);
    expect(screen.getByText("3 Netze · 2 übergeordnete")).toBeTruthy();
    expect(screen.getByText("unter 1 % verplant")).toBeTruthy();
    // nur Netze lassen sich ankreuzen, übergeordnete nicht
    expect(screen.queryByRole("checkbox", { name: "10.0.0.0/16 auswählen" })).toBeNull();
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(nets()).not.toContain("10.0.4.0/24");
    fireEvent.click(screen.getByRole("button", { name: "Alle aufklappen" }));
    expect(nets()).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Alle zuklappen" }));
    expect(nets()).toEqual(["10.0.0.0/16", "192.168.1.0/24"]);
  });

  it("zeigt Treffer der Suche samt allem, worin sie liegen", async () => {
    render(<SubnetsPage />);
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "clients" } });
    expect(nets()).toEqual(["10.0.0.0/16", "10.0.4.0/22", "10.0.4.0/24"]);
    expect(screen.queryByRole("button", { name: "Netze in 10.0.4.0/22" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "etage 1" } });
    expect(nets()).toEqual(["10.0.0.0/16", "10.0.4.0/22"]);
  });

  it("zählt übergeordnete ohne Bereich mit und exportiert auch leere Treffer", async () => {
    serve({
      "GET /api/netz/netze": {
        ...list,
        parents: [
          ...list.parents,
          { ...building, id: 3, cidr: "10.9.0.0/16", name: "Leer", area: null },
        ],
      },
    });
    window.history.replaceState(null, "", "/bestand/netz/netze?ansicht=ohne-bereich");
    render(<SubnetsPage />);
    await screen.findByRole("link", { name: "10.9.0.0/16" });
    expect(nets()).toEqual(["10.9.0.0/16"]);
    expect(screen.getByRole("button", { name: /Ohne Bereich · 1/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Excel-Export" }));
    await waitFor(() =>
      expect(calls.find((call) => call.path.endsWith("/export"))?.body).toEqual({
        ids: [],
        parent_ids: [3],
      }),
    );
  });

  it("zeigt ohne Gruppen nur die Netze", async () => {
    window.history.replaceState(null, "", "/bestand/netz/netze?gruppe=keine");
    render(<SubnetsPage />);
    await screen.findByRole("link", { name: "10.0.0.0/24" });
    expect(nets()).toEqual(["10.0.0.0/24", "10.0.4.0/24", "192.168.1.0/24"]);
  });

  it("legt ein übergeordnetes Netz an und öffnet es", async () => {
    serve({
      "GET /api/netz/netze": list,
      "POST /api/netz/uebergeordnet": { id: 5 },
    });
    render(<SubnetsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Weitere Wege, Netze anzulegen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Übergeordnetes Netz anlegen" }));
    const dialog = screen.getByRole("dialog", { name: "Übergeordnetes Netz anlegen" });
    const submit = within(dialog).getByRole("button", { name: "Übergeordnetes Netz anlegen" });
    fireEvent.click(submit);
    expect(within(dialog).getAllByText(/Trag das Netz mit Präfix ein/).length).toBeGreaterThan(0);
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Netz/ }), {
      target: { value: "172.16.0.0/16" },
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Gebäude B" },
    });
    fireEvent.click(submit);
    // Die Abteilung ist Pflicht
    expect(within(dialog).getAllByText("Wähl eine Abteilung.").length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole("radio", { name: "Abteilung A" }));
    fireEvent.click(submit);
    await waitFor(() =>
      expect(window.location.pathname).toBe("/bestand/netz/netze/uebergeordnet/5"),
    );
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      cidr: "172.16.0.0/16",
      name: "Gebäude B",
      note: "",
      area_id: 1,
      site_id: null,
      department_id: 3,
    });
  });
});

describe("Ein übergeordnetes Netz", () => {
  const answers = {
    "GET /api/netz/uebergeordnet/2": detail,
    "GET /api/netz/netze": list,
    "POST /api/netz/netze": { id: 20 },
    "DELETE /api/netz/uebergeordnet/2": { netze: 1 },
  };

  it("zeigt Weg, Aufteilung und freie Bereiche der Reihe nach", async () => {
    serve(answers);
    render(<ParentPage id={2} />);
    await screen.findByRole("heading", { name: "10.0.4.0/22", level: 1 });
    const path = screen.getByRole("navigation", { name: "Liegt in" });
    expect(within(path).getByRole("link").getAttribute("href")).toBe(
      "/bestand/netz/netze/uebergeordnet/1",
    );
    expect(screen.getByRole("heading", { name: "25 % verplant, 768 Adressen frei" })).toBeTruthy();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]?.textContent).toContain("3 von 254");
    expect(rows[1]?.textContent).toContain("10.0.5.0 bis 10.0.7.255");
  });

  it("legt im freien Bereich ein Netz an und bringt Standort und Bereich mit", async () => {
    serve(answers);
    render(<ParentPage id={2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Netz hier anlegen, ab 10.0.5.0" }));
    const dialog = await screen.findByRole("dialog", { name: "Netz anlegen" });
    const size = within(dialog).getByRole("combobox", { name: "Größe" });
    expect((size as HTMLSelectElement).value).toBe("10.0.5.0/24");
    fireEvent.change(size, { target: { value: "10.0.6.0/23" } });
    const cidr = within(dialog).getByRole("textbox", { name: /^Netz/ });
    expect((cidr as HTMLInputElement).value).toBe("10.0.6.0/23");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Drucker" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Netz anlegen" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
      cidr: "10.0.6.0/23",
      name: "Drucker",
      area_id: 1,
      site_id: 7,
      department_id: 3,
    });
  });

  it("wählt ohne Abteilung am übergeordneten Netz die seines Bereichs", async () => {
    serve({
      ...answers,
      "GET /api/netz/uebergeordnet/2": {
        ...detail,
        parent: { ...floor, area: { id: 2, name: "Zweiter" }, department: null },
      },
      "GET /api/netz/netze": {
        ...list,
        own_areas: [
          { id: 1, name: "Erster", member: true, department_id: 3 },
          { id: 2, name: "Zweiter", member: false, department_id: 4 },
        ],
        departments: [
          { id: 3, name: "Abteilung A" },
          { id: 4, name: "Abteilung B" },
        ],
      },
    });
    render(<ParentPage id={2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Netz hier anlegen, ab 10.0.5.0" }));
    const dialog = await screen.findByRole("dialog", { name: "Netz anlegen" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Drucker" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Netz anlegen" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
      area_id: 2,
      department_id: 4,
    });
  });

  it("übernimmt keinen Bereich, den man nicht pflegt", async () => {
    serve({
      ...answers,
      "GET /api/netz/uebergeordnet/2": {
        ...detail,
        parent: { ...floor, area: areaB, can_edit: false },
      },
      "GET /api/netz/netze": {
        ...list,
        own_areas: [
          ...list.own_areas,
          { id: 9, name: "Zweiter", member: true, department_id: null },
        ],
      },
    });
    render(<ParentPage id={2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Netz hier anlegen, ab 10.0.5.0" }));
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: "Netz anlegen" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Drucker" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Netz anlegen" }));
    expect(within(dialog).getByRole("alert").textContent).toContain("Bereich");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("sagt beim Löschen, was mit den Netzen darin passiert", async () => {
    serve(answers);
    render(<ParentPage id={2} />);
    fireEvent.click(await screen.findByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Löschen" }));
    const ask = screen.getByRole("alertdialog", { name: "10.0.4.0/22 löschen?" });
    expect(ask.textContent).toContain(
      "steht danach direkt unter 10.0.0.0/16 (Gebäude A): 10.0.4.0/24.",
    );
    fireEvent.click(within(ask).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(window.location.pathname).toBe("/bestand/netz/netze"));
  });

  it("bietet Lesenden nichts zum Ändern an", async () => {
    serve({
      "GET /api/netz/uebergeordnet/2": {
        ...detail,
        parent: { ...floor, can_edit: false },
        can_create: false,
      },
    });
    render(<ParentPage id={2} />);
    await screen.findByRole("heading", { name: "10.0.4.0/22", level: 1 });
    expect(
      screen.queryByRole("button", { name: /anlegen|Bearbeiten|Weitere Aktionen/ }),
    ).toBeNull();
  });

  it("nennt den Weg auch am Netz darin", async () => {
    serve({
      "GET /api/netz/netze/12": {
        subnet: clients,
        site: { id: 7, name: "Standort A, Ort B", short: "Standort A", color: "petrol" },
        hosts: [],
        seen: [],
        used: [],
        used_total: 0,
        next_free: "10.0.4.1",
        tiles: false,
        kinds: {},
        dns_zones: [],
        can_pick_hardware: false,
        can_pick_device: false,
      },
    });
    render(<SubnetPage id={12} />);
    const fact = (await screen.findByText("Liegt in")).closest("div")!;
    expect(
      within(fact)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["10.0.0.0/16 Gebäude A", "10.0.4.0/22 Etage 1"]);
    expect(screen.getByText("Nächste freie Adresse").closest("div")).toHaveTextContent("10.0.4.1");
    expect(screen.getByText("Standort A")).toBeVisible();
  });
});
