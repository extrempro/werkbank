import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { behind, rackServer } from "./behindFixtures";
import { NetAreasPage } from "./NetAreasPage";
import { dnsName } from "./SubnetForms";
import { SubnetPage } from "./SubnetPage";
import { SubnetsPage } from "./SubnetsPage";
import {
  hitPath,
  isTight,
  parseSubnetPath,
  type Host,
  type NetAreasData,
  type Subnet,
  type SubnetDetail,
  type SubnetsData,
} from "./subnetsApi";
import { vlanOf } from "./vlansApi";

const areaA = { id: 1, name: "Haustechnik" };
const site = { id: 7, name: "Standort A" };

const clients: Subnet = {
  id: 11,
  within: [],
  cidr: "10.0.0.0/29",
  version: 4,
  name: "Clients",
  vlan_ref: { id: 41, number: 20, name: "Clients", color: "blau" },
  dhcp_from: "10.0.0.5",
  dhcp_to: "10.0.0.6",
  note: "",
  area: areaA,
  site,
  responsible: {
    department: { id: 3, name: "Abteilung A", color: "rot", short: "AA" },
    position: "",
    name: "",
    oid: null,
    link: null,
  },
  usable: 6,
  used: 1,
  free: 3,
  hints: 1,
  next_free: "10.0.0.2",
  can_edit: true,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};
const printers: Subnet = {
  ...clients,
  id: 12,
  cidr: "10.0.1.0/24",
  name: "Drucker",
  vlan_ref: { id: 42, number: 30, name: "VLAN 30", color: "blau" },
  area: null,
  site: null,
  responsible: null,
  usable: 254,
  hints: 0,
  next_free: null,
  can_edit: false,
};

const list: SubnetsData = {
  subnets: [printers, clients],
  todo: [
    {
      subnet_id: 11,
      address: "10.0.0.3",
      name: "",
      registered: false,
      reserved: false,
      hints: ["Nicht eingetragen, aber alt.intern.example.com zeigt hierher."],
    },
  ],
  todo_total: 1,
  parents: [],
  public: [
    {
      id: 5,
      cidr: "203.0.113.8/29",
      label: "Leitung A",
      provider: "Provider C",
      site: null,
      department: { id: 4, name: "Abteilung B" },
      usable: 6,
      used: 2,
    },
  ],
  areas: [areaA],
  own_areas: [{ ...areaA, member: true, department_id: null }],
  departments: [
    { id: 3, name: "Abteilung A" },
    { id: 4, name: "Abteilung B" },
  ],
  sites: [{ ...site, short: "Standort A", color: "petrol" }],
  vlans: [
    { id: 41, number: 20, name: "Clients", site_id: 7 },
    { id: 42, number: 30, name: "VLAN 30", site_id: null },
    { id: 43, number: 20, name: "Clients B", site_id: 8 },
  ],
  without_area: false,
  can_create: true,
  can_manage: false,
  can_firewall: true,
};

const router: Host = {
  id: 21,
  address: "10.0.0.1",
  name: "router-01",
  kind: "gateway",
  purpose: "",
  device: null,
  device_hidden: false,
  behind: behind({ state: "verdeckt", entry: "router-01", host_id: 21 }),
  note: "",
  hardware: null,
  hardware_hidden: true,
  in_dhcp: false,
  dns: { names: ["router-01.intern.example.com"], via_cname: [], ptr: [], reverse_zone: false },
  hints: [],
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};

const detail: SubnetDetail = {
  subnet: clients,
  site: null,
  hosts: [router],
  seen: [
    {
      address: "10.0.0.4",
      names: ["alt.intern.example.com"],
      hints: ["Nicht eingetragen, aber alt.intern.example.com zeigt hierher."],
    },
  ],
  used: [],
  used_total: 0,
  next_free: "10.0.0.2",
  tiles: true,
  kinds: { vergeben: "vergeben", gateway: "Gateway", reserviert: "reserviert" },
  dns_zones: [{ id: 9, name: "intern.example.com" }],
  can_pick_hardware: false,
  can_pick_device: false,
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** Antworten nach „METHODE Pfad“; alles andere liefert eine leere Liste. */
function serve(given: Record<string, unknown>): Call[] {
  const answers: Record<string, unknown> = {
    "GET /api/netz/genutzt": { rows: [], total: 0 },
    ...given,
  };
  const calls: Call[] = [];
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
  return calls;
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

describe("Hilfsfunktionen", () => {
  it("nennt ein Netz fast voll, wenn von Hand kaum noch etwas zu vergeben ist", () => {
    expect(isTight({ usable: 254, used: 240, free: 14 })).toBe(true);
    expect(isTight({ usable: 254, used: 200, free: 54 })).toBe(false);
    expect(isTight({ usable: 2, used: 2, free: 0 })).toBe(false);
    expect(isTight({ usable: 254, used: 1, free: 0 })).toBe(false);
  });

  it("liest das Netz aus der Adresse der Seite", () => {
    expect(parseSubnetPath("/bestand/netz/netze/12")).toBe(12);
    expect(parseSubnetPath("/bestand/netz/netze")).toBeNull();
    expect(parseSubnetPath("/bestand/netz/netze/12/x")).toBeNull();
  });

  it("führt Treffer zum Netz oder zur öffentlichen Adresse", () => {
    const hit = { net: "", net_id: 11, text: "" };
    expect(hitPath({ ...hit, kind: "intern", item_id: null, address: "fd00::1" })).toBe(
      "/bestand/netz/netze/11?auswahl=fd00%3A%3A1",
    );
    expect(hitPath({ ...hit, kind: "oeffentlich", item_id: 4, address: "203.0.113.10" })).toBe(
      "/bestand/netz/ips?auswahl=ip-4",
    );
  });

  it("prüft das VLAN und schlägt einen DNS-Namen vor", () => {
    expect(vlanOf(" ")).toBeNull();
    expect(vlanOf("20")).toBe(20);
    for (const wrong of ["0", "4095", "1e2", "-1", "zwanzig"]) {
      expect(vlanOf(wrong)).toBeUndefined();
    }
    expect(dnsName(" Drucker 01 (Büro) ")).toBe("drucker-01-buero");
  });
});

describe("IP-Adressen", () => {
  it("zeigt interne Netze und öffentliche Blöcke der Reihe nach", async () => {
    serve({ "GET /api/netz/netze": list });
    render(<SubnetsPage />);
    await screen.findByRole("link", { name: "10.0.0.0/29" });
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("link")[0]?.textContent)).toEqual([
      "10.0.0.0/29",
      "10.0.1.0/24",
      "Öffentliche IPs",
      "203.0.113.8/29",
    ]);
    expect(rows[0]?.textContent).toContain("Abteilung A");
    expect(rows[0]?.textContent).toContain("1 von 6");
    // wählbar ist nur, was man pflegen darf
    expect(screen.getByRole("checkbox", { name: "10.0.0.0/29 auswählen" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "10.0.1.0/24 auswählen" })).toBeNull();
    fireEvent.click(rows[0] as HTMLElement);
    expect(window.location.pathname).toBe("/bestand/netz/netze/11");
  });

  it("zeigt offene Punkte, Belegung und die nächste freie Adresse", async () => {
    const guest = { ...printers, id: 13, cidr: "10.0.2.0/24", used: 1, free: 0, hints: 0 };
    const full = { ...printers, id: 14, cidr: "10.0.3.0/24", used: 240, free: 14, site };
    serve({ "GET /api/netz/netze": { ...list, subnets: [printers, clients, guest, full] } });
    render(<SubnetsPage />);
    const table = await screen.findByRole("region", { name: "Netze" });
    const row = (cidr: string) => within(table).getByRole("link", { name: cidr }).closest("tr")!;
    expect(row("10.0.0.0/29")).toHaveTextContent("1 zu klären");
    expect(row("10.0.0.0/29")).toHaveTextContent("1 von 63 frei2 DHCP");
    expect(row("10.0.3.0/24")).toHaveTextContent("nur noch 14 frei");
    expect(within(table).queryByText("keine")).toBeNull();

    // Nur was man von Hand vergibt, kann fast voll sein, kein reines DHCP-Netz
    fireEvent.click(screen.getByRole("button", { name: "Fast voll · 1" }));
    expect(within(table).queryByRole("link", { name: "10.0.2.0/24" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Alle · / }));

    // Vergeben nur, wo man pflegen darf
    fireEvent.click(
      within(table).getByRole("button", { name: "Adresse vergeben in 10.0.0.0/29, 10.0.0.2" }),
    );
    expect(window.location.pathname + window.location.search).toBe(
      "/bestand/netz/netze/11?auswahl=neu",
    );
    expect(within(table).getAllByRole("button", { name: /^Adresse vergeben/ })).toHaveLength(1);
    const todo = screen.getByRole("region", { name: "1 Punkt zu klären" });
    fireEvent.click(within(todo).getByRole("button", { name: "Ansehen, 10.0.0.3" }));
    expect(window.location.search).toBe("?auswahl=10.0.0.3");
  });

  it("zeigt die Abteilung gleich hinter dem Netz, gruppiert nur im Kopf", async () => {
    serve({ "GET /api/netz/netze": list });
    render(<SubnetsPage />);
    await screen.findAllByText("Abteilung A");
    const tag = document.querySelector("td .dept-tag.bereich-rot");
    expect(tag).toHaveTextContent("AAAbteilung A");
    expect(tag?.closest("td")?.previousElementSibling?.tagName).toBe("TH");
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "zustaendig" } });
    expect(screen.getByRole("button", { name: /^Abteilung A/ })).toBeVisible();
    expect(document.querySelectorAll("td .dept-tag")).toHaveLength(0);
  });

  it("grenzt auf einen Standort ein", async () => {
    serve({ "GET /api/netz/netze": list });
    render(<SubnetsPage />);
    await screen.findByRole("region", { name: "Netze" });
    const bar = screen.getByRole("group", { name: "Standort" });
    fireEvent.click(within(bar).getByRole("button", { name: "Standort A 1" }));
    expect(window.location.search).toContain("standort=7");
    expect(screen.getByText("1 von 3 Netze")).toBeVisible();
    expect(screen.queryByRole("link", { name: "10.0.1.0/24" })).toBeNull();
    // Noch einmal gedrückt gilt wieder alles; „Ohne Standort“ findet auch öffentliche Blöcke
    fireEvent.click(within(bar).getByRole("button", { name: "Standort A 1" }));
    fireEvent.click(within(bar).getByRole("button", { name: "Ohne Standort 2" }));
    expect(screen.getByText("2 von 3 Netze")).toBeVisible();
    expect(screen.getByRole("link", { name: "203.0.113.8/29" })).toBeVisible();
  });

  it("sucht Adressen auf dem Server und zeigt ihr Netz", async () => {
    serve({
      "GET /api/netz/netze": list,
      "GET /api/netz/netze/suche?q=router": [
        {
          kind: "intern",
          net_id: 11,
          net: "10.0.0.0/29",
          item_id: 21,
          address: "10.0.0.1",
          text: "router-01",
        },
      ],
    });
    render(<SubnetsPage />);
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "router" } });
    const hits = await screen.findByRole("region", { name: "Adressen zur Suche" });
    expect(within(hits).getByRole("link").getAttribute("href")).toBe(
      "/bestand/netz/netze/11?auswahl=10.0.0.1",
    );
    expect(screen.getByRole("link", { name: "10.0.0.0/29" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "10.0.1.0/24" })).toBeNull();
  });

  it("bietet ohne Recht nichts zum Ändern an", async () => {
    serve({
      "GET /api/netz/netze": {
        ...list,
        subnets: [printers],
        racks: 0,
        own_areas: [],
        can_create: false,
        can_firewall: false,
      },
    });
    render(<SubnetsPage />);
    await screen.findByRole("link", { name: "10.0.1.0/24" });
    expect(screen.queryByRole("button", { name: "Netz anlegen" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(/Du siehst alle Netze/)).toBeTruthy();
  });

  it("öffnet die Liste mit dem Filter „Ohne Bereich“ aus der Adresse", async () => {
    window.history.replaceState(null, "", "/?ansicht=ohne-bereich");
    serve({ "GET /api/netz/netze": list });
    render(<SubnetsPage />);
    // Öffentliche Blöcke haben nie einen Bereich und zählen nicht
    expect(await screen.findByText("1 von 3 Netze")).toBeTruthy();
    expect(screen.getByRole("link", { name: "10.0.1.0/24" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "10.0.0.0/29" })).toBeNull();
  });

  it("verlangt beim Anlegen Netz, Name, Bereich und Abteilung", async () => {
    window.history.replaceState(null, "", "/?auswahl=neu");
    const calls = serve({
      "GET /api/netz/netze": {
        ...list,
        own_areas: [...list.own_areas, { id: 2, name: "Labor", member: true, department_id: null }],
      },
    });
    render(<SubnetsPage />);
    const dialog = await screen.findByRole("dialog", { name: "Netz anlegen" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Netz anlegen" }));
    const summary = (await within(dialog).findByText("4 Angaben fehlen noch.")).parentElement;
    expect(summary?.textContent).toContain("10.0.0.0/24");
    expect(summary?.textContent).toContain("Gib dem Netz einen Namen");
    expect(summary?.textContent).toContain("Wähl einen deiner Bereiche");
    expect(summary?.textContent).toContain("Wähl eine Abteilung");
    expect(within(dialog).queryByRole("radio", { name: "keine Abteilung" })).toBeNull();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("bietet am Netz nur VLANs an, die zum Standort passen, und legt ein neues an", async () => {
    window.history.replaceState(null, "", "/?auswahl=neu");
    const calls = serve({
      "GET /api/netz/netze": { ...list, sites: [site, { id: 8, name: "Standort B" }] },
      "POST /api/netz/vlans": { id: 44 },
      "POST /api/netz/netze": { id: 13 },
    });
    render(<SubnetsPage />);
    const dialog = await screen.findByRole("dialog", { name: "Netz anlegen" });
    const type = (label: RegExp, value: string, inside = dialog) =>
      fireEvent.change(within(inside).getByRole("textbox", { name: label }), { target: { value } });
    type(/^Netz/, "10.0.5.0/24");
    type(/^Name/, "Telefone");
    fireEvent.click(within(dialog).getByRole("radio", { name: /20 Clients B/ }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Standort A" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Abteilung A" }));
    // Das gewählte VLAN gehört zu Standort B: Es steht nicht mehr zur Wahl
    expect(within(dialog).queryByRole("radio", { name: /20 Clients B/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Netz anlegen" }));
    expect(
      (await within(dialog).findAllByText(/gehört zu einem anderen Standort/)).length,
    ).toBeGreaterThan(0);
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    fireEvent.click(within(dialog).getByRole("button", { name: "Neues VLAN anlegen" }));
    const second = await screen.findByRole("dialog", { name: "VLAN anlegen" });
    // Auch mit leerer Maske für das VLAN: Die Eingaben zum Netz gehen nicht unbemerkt verloren
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
    type(/^Nummer/, "50", second);
    fireEvent.click(within(second).getByRole("button", { name: "VLAN anlegen" }));
    expect(
      (await within(dialog).findByRole<HTMLInputElement>("radio", { name: /50 Telefone/ })).checked,
    ).toBe(true);
    // Anlegen des VLANs speichert das Netz nicht mit
    expect(calls.filter((call) => call.method === "POST")).toEqual([
      {
        method: "POST",
        path: "/api/netz/vlans",
        body: {
          number: 50,
          name: "Telefone",
          color: null,
          note: "",
          area_id: 1,
          site_id: 7,
          department_id: 3,
        },
      },
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Netz anlegen" }));
    await waitFor(() => expect(window.location.pathname).toBe("/bestand/netz/netze/13"));
    expect(calls.at(-1)?.body).toMatchObject({ vlan_id: 44, site_id: 7 });
  });

  it("nennt VLANs, die mit einer Liste entstehen", async () => {
    window.history.replaceState(null, "", "/?auswahl=liste");
    const row = { line: 1, value: "10.0.2.0/24", name: "Labor", vlan: 40, note: "", problem: null };
    serve({
      "GET /api/netz/netze": list,
      "POST /api/netz/netze/liste/preview": { rows: [row], problems: 0, new_vlans: [40] },
    });
    render(<SubnetsPage />);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Liste/ }), {
      target: { value: "10.0.2.0/24;Labor;40" },
    });
    // Geprüft wird erst, wenn die Pflichtfelder darüber stehen
    expect(within(dialog).getByText("Es fehlt noch: Zuständige Abteilung.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Abteilung A" }));
    expect(
      await within(dialog).findByText("Das VLAN 40 gibt es hier noch nicht und wird mit angelegt."),
    ).toBeTruthy();
  });

  it("übernimmt eine Liste erst, wenn alle Zeilen passen", async () => {
    window.history.replaceState(null, "", "/?auswahl=liste");
    const row = { line: 1, value: "10.0.2.0/24", name: "Labor", vlan: 40, note: "" };
    const calls = serve({
      "GET /api/netz/netze": list,
      "POST /api/netz/netze/liste/preview": {
        rows: [row, { ...row, line: 2, value: "10.0.0.0/24", problem: "Überschneidet sich." }].map(
          (entry) => ({ problem: null, ...entry }),
        ),
        problems: 1,
      },
    });
    render(<SubnetsPage />);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Liste/ }), {
      target: { value: "10.0.2.0/24;Labor;40\n10.0.0.0/24;Labor" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Abteilung A" }));
    expect(await within(dialog).findByText("Überschneidet sich.")).toBeTruthy();
    expect(
      within(dialog).getByRole<HTMLButtonElement>("button", { name: "Übernehmen" }).disabled,
    ).toBe(true);
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
      area_id: 1,
      department_id: 3,
    });
  });

  it("übernimmt gewählte Netze der Firewall mit geändertem Namen", async () => {
    window.history.replaceState(null, "", "/?auswahl=firewall");
    const net = {
      cidr: "10.0.9.0/24",
      gateway: "10.0.9.1",
      name: "vlan90",
      vlan: 90,
      device: "fw-a",
      interface: "vlan90",
      problem: null,
    };
    const calls = serve({
      "GET /api/netz/netze": list,
      "GET /api/netz/netze/firewall": [
        net,
        { ...net, cidr: "10.0.0.0/29", problem: "Schon eingetragen." },
      ],
      "POST /api/netz/netze/firewall/apply": { count: 1 },
    });
    render(<SubnetsPage />);
    fireEvent.click(await screen.findByRole("checkbox", { name: /10\.0\.9\.0/ }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Gäste" },
    });
    expect(screen.getByText("1 Netz geht nicht")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Abteilung B" }));
    fireEvent.click(screen.getByRole("button", { name: "1 Netz übernehmen" }));
    await screen.findByText("1 Netz ist übernommen.");
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      items: [{ cidr: "10.0.9.0/24", name: "Gäste", vlan: 90 }],
      area_id: 1,
      site_id: null,
      department_id: 4,
    });
  });

  it("findet Netze ohne Abteilung und trägt sie nicht mehr aus", async () => {
    window.history.replaceState(null, "", "/?ansicht=ohne-abteilung");
    serve({ "GET /api/netz/netze": list });
    render(<SubnetsPage />);
    const lacking = list.subnets.filter((net) => !net.responsible?.department);
    expect(lacking.length).toBeGreaterThan(0);
    expect(
      await screen.findByRole("button", { name: `Ohne Abteilung · ${lacking.length}` }),
    ).toHaveAttribute("aria-pressed", "true");
    for (const net of list.subnets) {
      expect(screen.queryByRole("link", { name: net.cidr }) !== null).toBe(lacking.includes(net));
    }
    fireEvent.click(screen.getByRole("button", { name: /Filter aufheben/ }));
    fireEvent.click(screen.getAllByRole("checkbox", { name: /auswählen/ })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const what = within(await screen.findByRole("dialog")).getByLabelText(/^Was ändern/);
    expect(within(what).getByRole("option", { name: "Zuständige Abteilung" })).toBeTruthy();
    expect(within(what).queryByRole("option", { name: "Zuständige austragen" })).toBeNull();
  });
});

describe("Ein Netz", () => {
  it("zeigt je Adresse eine Kachel mit Zustand im Namen", async () => {
    serve({ "GET /api/netz/netze/11": detail });
    render(<SubnetPage id={11} />);
    const tiles = await screen.findByRole("list", { name: "Adressen von 10.0.0.0/29" });
    expect(within(tiles).getAllByRole("listitem")).toHaveLength(8);
    for (const name of [
      "10.0.0.1 router-01, Gateway",
      "10.0.0.2 frei",
      "10.0.0.4 nicht eingetragen, aber genutzt",
      "10.0.0.5 DHCP-Bereich",
    ]) {
      expect(within(tiles).getByRole("button", { name })).toBeTruthy();
    }
    // Netz- und Broadcast-Adresse lassen sich nicht vergeben
    expect(within(tiles).getAllByRole("button")).toHaveLength(6);
  });

  it("öffnet eine Adresse als Blatt, ohne ein verborgenes Gerät zu nennen", async () => {
    window.history.replaceState(null, "", "/?auswahl=10.0.0.1");
    serve({ "GET /api/netz/netze/11": detail });
    render(<SubnetPage id={11} />);
    const sheet = await screen.findByRole("dialog", { name: "Adresse 10.0.0.1" });
    expect(sheet.textContent).toContain("sichtbar mit Leserecht im IT-Bestand");
    expect(sheet.textContent).toContain("router-01.intern.example.com");
    fireEvent.click(within(sheet).getByRole("button", { name: "Adresse freigeben" }));
    expect(
      await screen.findByText(/Im DNS zeigt router-01\.intern\.example\.com weiter hierher/),
    ).toBeTruthy();
  });

  it("vergibt die nächste freie Adresse samt DNS-Eintrag", async () => {
    window.history.replaceState(null, "", "/?auswahl=neu");
    const calls = serve({
      "GET /api/netz/netze/11": detail,
      "POST /api/netz/netze/11/adressen": { id: 30 },
    });
    render(<SubnetPage id={11} />);
    const dialog = await screen.findByRole("dialog", { name: "Adresse vergeben" });
    expect(within(dialog).getByRole<HTMLInputElement>("textbox", { name: /^Adresse/ }).value).toBe(
      "10.0.0.2",
    );
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Drucker 01" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: "intern.example.com" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Adresse vergeben" }));
    await screen.findByText("10.0.0.2 ist vergeben.");
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      address: "10.0.0.2",
      name: "Drucker 01",
      kind: "vergeben",
      purpose: "",
      hardware_id: null,
      rack_device_id: null,
      rack_port_id: null,
      rack_device_before: null,
      note: "",
      dns: { zone_id: 9, name: "drucker-01" },
    });
  });

  it("füllt eine genutzte Adresse vor und wechselt mit der Adresse", async () => {
    window.history.replaceState(null, "", "/?auswahl=10.0.0.4");
    const used = {
      subnet_id: 11,
      cidr: clients.cidr,
      net: clients.name,
      address: "10.0.0.4",
      host_id: null,
      level: "sicher",
      name: "srv-web-01",
      reason: "Gleiche Seriennummer in Zabbix und Werkbank",
      device: rackServer,
      choices: [],
      gateway: false,
    };
    serve({
      "GET /api/netz/netze/11": { ...detail, used: [used], used_total: 1, can_pick_device: true },
      "GET /api/racks/geraete/51": { ports: [] },
    });
    render(<SubnetPage id={11} />);
    const dialog = await screen.findByRole("dialog", { name: "Adresse vergeben" });
    const field = (name: RegExp) => within(dialog).getByRole("textbox", { name });
    expect(field(/^Name/)).toHaveValue("srv-web-01");
    expect(within(dialog).getByText("Name und Gerät sind vorausgefüllt.")).toBeTruthy();
    // Andere Adresse: Name und Gerät der alten gehören nicht dazu
    fireEvent.change(field(/^Adresse/), { target: { value: "10.0.0.3" } });
    expect(field(/^Name/)).toHaveValue("");
    expect(within(dialog).queryByText("srv-web-01")).toBeNull();
    expect(within(dialog).queryByText("Name und Gerät sind vorausgefüllt.")).toBeNull();
    // Selbst Eingetragenes bleibt
    fireEvent.change(field(/^Name/), { target: { value: "eigener" } });
    fireEvent.change(field(/^Adresse/), { target: { value: "10.0.0.4" } });
    expect(field(/^Name/)).toHaveValue("eigener");
  });

  it("hält Zweck, Rack-Gerät und Anschluss fest", async () => {
    window.history.replaceState(null, "", "/?auswahl=neu");
    const calls = serve({
      "GET /api/netz/netze/11": { ...detail, can_pick_device: true },
      "GET /api/netz/netze/auswahl/zwecke": ["Backup", "Verwaltung"],
      "GET /api/racks/auswahl/geraete?q=server": [{ id: 21, label: "server-01", detail: "Server" }],
      "GET /api/racks/geraete/21": {
        ports: [
          {
            id: 1,
            kind: "strom",
            kind_text: "Strom",
            prefix: "",
            ports: [{ id: 8, name: "1", label: "" }],
          },
          {
            id: 2,
            kind: "kupfer",
            kind_text: "Kupfer",
            prefix: "",
            ports: [{ id: 9, name: "1", label: "Uplink" }],
          },
        ],
      },
      "POST /api/netz/netze/11/adressen": { id: 30 },
    });
    render(<SubnetPage id={11} />);
    const dialog = await screen.findByRole("dialog", { name: "Adresse vergeben" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "server-01" },
    });
    const purpose = within(dialog).getByRole("combobox", { name: /^Zweck/ });
    fireEvent.focus(purpose);
    fireEvent.change(purpose, { target: { value: "back" } });
    fireEvent.click(await within(dialog).findByRole("option", { name: /Backup/ }));
    const device = within(dialog).getByRole("combobox", { name: /^Infrastruktur-Gerät/ });
    fireEvent.focus(device);
    fireEvent.change(device, { target: { value: "server" } });
    fireEvent.click(await within(dialog).findByRole("option", { name: /server-01/ }));
    const port = await within(dialog).findByRole("combobox", { name: /^Anschluss/ });
    // Strom hat keine IP-Adresse
    expect(
      within(port)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["kein bestimmter", "1: Uplink"]);
    fireEvent.change(port, { target: { value: "9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Adresse vergeben" }));
    await screen.findByText("10.0.0.2 ist vergeben.");
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({
      purpose: "Backup",
      rack_device_id: 21,
      rack_port_id: 9,
    });
  });

  it("nennt das Rack-Gerät am Blatt und verschweigt es ohne Recht", async () => {
    window.history.replaceState(null, "", "/?auswahl=10.0.0.1");
    const at = { id: 21, name: "server-01", port_id: 9, port: "1", management: true };
    const device = { ...rackServer, id: 21, name: "server-01", port: "1", management: true };
    serve({
      "GET /api/netz/netze/11": {
        ...detail,
        subnet: { ...clients, can_edit: false },
        hosts: [
          {
            ...router,
            purpose: "Fernwartung",
            device: at,
            behind: behind({ state: "geraet", device }),
          },
        ],
      },
    });
    const view = render(<SubnetPage id={11} />);
    const sheet = await screen.findByRole("dialog", { name: /10\.0\.0\.1/ });
    expect(within(sheet).getByRole("link", { name: "server-01" })).toBeInTheDocument();
    expect(sheet.textContent).toContain("Anschluss 1 · Verwaltungsadresse");
    expect(sheet.textContent).toContain("Serverraum · Rack A1");
    expect(sheet.textContent).toContain("Fernwartung");
    view.unmount();
    serve({
      "GET /api/netz/netze/11": {
        ...detail,
        subnet: { ...clients, can_edit: false },
        hosts: [{ ...router, device_hidden: true }],
      },
    });
    render(<SubnetPage id={11} />);
    expect((await screen.findByRole("dialog", { name: /10\.0\.0\.1/ })).textContent).toContain(
      "sichtbar mit Leserecht",
    );
  });

  it("zeigt Geräte mit Art und Ort und verknüpft Vorschläge einzeln und zusammen", async () => {
    const hinted = (id: number, name: string): Host => ({
      ...router,
      id,
      address: `10.0.0.${id}`,
      name,
      kind: "vergeben",
      hardware_hidden: false,
      behind: behind({
        address: `10.0.0.${id}`,
        host_id: id,
        hint: { ...rackServer, id, name },
        can_link: true,
      }),
    });
    const linked = { ...router, behind: behind({ state: "geraet", device: rackServer }) };
    const calls = serve({
      "GET /api/netz/netze/11": {
        ...detail,
        hosts: [linked, hinted(5, "srv-db-01"), hinted(6, "srv-db-02")],
      },
      "POST /api/netz/netze/adressen/bulk/preview": {
        total: 2,
        affected: 2,
        groups: [{ kind: "aendern", count: 2, reason: "" }],
        samples: [{ id: 5, title: "10.0.0.5", before: "kein Gerät", after: "srv-db-01" }],
      },
    });
    render(<SubnetPage id={11} />);
    const row = (await screen.findByRole("link", { name: "srv-web-01" })).closest("tr")!;
    expect(row).toHaveTextContent("Server · Serverraum · Rack A1");
    expect(screen.getByRole("button", { name: "Ohne Gerät · 2" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Ansehen" }));
    expect(screen.queryByRole("link", { name: "srv-web-01" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "srv-db-01 mit 10.0.0.5 verknüpfen" }));
    expect(await screen.findByText("srv-db-01 ist mit 10.0.0.5 verknüpft.")).toBeVisible();
    expect(calls.find((call) => call.path.endsWith("/5/geraet"))?.body).toEqual({
      source: "rack",
      id: 5,
    });
    fireEvent.click(screen.getByRole("button", { name: "Alle 2 verknüpfen" }));
    expect(
      await screen.findByRole("alertdialog", { name: "2 Adressen mit Geräten verknüpfen?" }),
    ).toBeVisible();
    expect(calls.find((call) => call.path.endsWith("/bulk/preview"))?.body).toEqual({
      ids: [5, 6],
      action: "verknuepfen",
    });
  });

  it("zeigt im Blatt Netz, Zuständige und den Weg zum Gerät, blättert und verknüpft", async () => {
    window.history.replaceState(null, "", "/?auswahl=10.0.0.5");
    const second: Host = {
      ...router,
      id: 5,
      address: "10.0.0.5",
      name: "srv-db-01",
      kind: "vergeben",
      in_dhcp: true,
      hardware_hidden: false,
      behind: behind({
        address: "10.0.0.5",
        host_id: 5,
        hint: { ...rackServer, name: "srv-db-01" },
        can_link: true,
      }),
    };
    serve({ "GET /api/netz/netze/11": { ...detail, hosts: [router, second] } });
    render(<SubnetPage id={11} />);
    const sheet = await screen.findByRole("dialog", { name: "Adresse 10.0.0.5" });
    expect(within(sheet).getByText(detail.subnet.cidr)).toBeVisible();
    expect(within(sheet).getByText("Zuständig")).toBeVisible();
    const way = within(sheet).getByRole("region", { name: "Weg zum Gerät" });
    expect(way).toHaveTextContent("liegt im DHCP-Bereich");
    expect(way).toHaveTextContent("Heißt genauso, ist aber nicht verknüpft");
    expect(
      within(way).getByRole("button", { name: "srv-db-01 mit 10.0.0.5 verknüpfen" }),
    ).toBeVisible();
    fireEvent.click(within(sheet).getByRole("button", { name: "Vorige" }));
    expect(screen.getByRole("dialog", { name: "Adresse 10.0.0.1" })).toBeVisible();
  });

  it("zeigt Lesenden eine freie Adresse nur als Blatt", async () => {
    window.history.replaceState(null, "", "/?auswahl=10.0.0.4");
    serve({
      "GET /api/netz/netze/11": { ...detail, subnet: { ...clients, can_edit: false } },
    });
    render(<SubnetPage id={11} />);
    const sheet = await screen.findByRole("dialog", { name: "Adresse 10.0.0.4" });
    expect(sheet.textContent).toContain("alt.intern.example.com zeigt hierher");
    expect(screen.queryByRole("button", { name: "Adresse vergeben" })).toBeNull();
  });
});

describe("Bereiche", () => {
  const areas: NetAreasData = {
    areas: [
      {
        id: 1,
        name: "Haustechnik",
        note: "",
        department: { id: 5, name: "Gebäudetechnik" },
        subnets: 1,
        parents: 2,
        vlans: 4,
        racks: 1,
        devices: 12,
        access_points: 0,
        grants: [
          {
            kind: "person",
            user_id: "u1",
            oid: "test:tom",
            profile_id: null,
            name: "Tom Muster",
            effective: false,
          },
        ],
        updated_at: "2026-12-01T08:00:00Z",
      },
    ],
    unassigned: 2,
    unassigned_parents: 0,
    unassigned_vlans: 0,
    unassigned_racks: 3,
    unassigned_devices: 1,
    people: [{ id: "u1", oid: "test:tom", name: "Tom Muster" }],
    profiles: [{ id: 3, name: "Technik" }],
    departments: [
      { id: 5, name: "Gebäudetechnik" },
      { id: 6, name: "Verwaltung" },
    ],
  };

  it("warnt vor Netzen ohne Bereich und Freigaben ohne Recht", async () => {
    serve({ "GET /api/netz/bereiche": areas });
    render(<NetAreasPage />);
    await screen.findByRole("button", { name: "Haustechnik" });
    const hint = screen.getByText(/Zu keinem Bereich gehören/);
    expect(hint.textContent).toContain("2 Netze, 3 Racks, 1 Gerät.");
    expect(within(hint).getByRole("link", { name: "3 Racks" }).getAttribute("href")).toBe(
      "/bestand/racks?ansicht=ohne-bereich",
    );
    expect(screen.getByText("2 übergeordnete Netze, 1 Rack, 12 Geräte")).toBeTruthy();
    expect(screen.getByText("ohne Recht „Netz“ oder „Racks & Kabel“, wirkt nicht")).toBeTruthy();
  });

  it("verlinkt Racks und Geräte nur, wenn man sie öffnen darf", async () => {
    serve({ "GET /api/netz/bereiche": areas });
    render(<NetAreasPage openRacks={false} />);
    const hint = await screen.findByText(/Zu keinem Bereich gehören/);
    expect(within(hint).getAllByRole("link")).toHaveLength(1);
    expect(hint.textContent).toContain("3 Racks");
  });

  it("sagt beim ersten Bereich, was sich an „Pflegen“ ändert, und speichert Freigaben", async () => {
    const calls = serve({
      "GET /api/netz/bereiche": { ...areas, areas: [], unassigned: 3 },
      "POST /api/netz/bereiche": areas,
    });
    render(<NetAreasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Bereich anlegen" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Das ist der erste Bereich");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Haustechnik" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Verwaltung" }));
    const box = within(dialog).getByRole("combobox");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "Tech" } });
    fireEvent.click(await within(dialog).findByRole("option", { name: /Technik/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Bereich anlegen" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({
        name: "Haustechnik",
        note: "",
        department_id: 6,
        grants: [{ user_id: null, profile_id: 3 }],
      }),
    );
  });

  it("zeigt die Abteilung am Bereich und sagt, dass Vorhandenes bleibt", async () => {
    window.history.replaceState(null, "", "/");
    const calls = serve({
      "GET /api/netz/bereiche": areas,
      "PUT /api/netz/bereiche/1": areas,
    });
    render(<NetAreasPage />);
    expect(await screen.findByRole("cell", { name: "Gebäudetechnik" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Haustechnik" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole<HTMLInputElement>("radio", { name: "Gebäudetechnik" }).checked).toBe(
      true,
    );
    expect(dialog.queryByText(/behält seine Abteilung/)).toBeNull();
    fireEvent.click(dialog.getByRole("radio", { name: "keine Abteilung" }));
    expect(dialog.getByText(/Was schon im Bereich steht, behält seine Abteilung/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
        department_id: null,
      }),
    );
  });
});
