import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VlanPage } from "./VlanPage";
import { VlansPage } from "./VlansPage";
import { parseVlanPath, vlanText, type Vlan, type VlanDetail, type VlansData } from "./vlansApi";

const area = { id: 1, name: "Haustechnik" };
const siteA = { id: 7, name: "Standort A" };
const siteB = { id: 8, name: "Standort B" };

const clients: Vlan = {
  id: 41,
  number: 20,
  name: "Clients",
  color: "blau",
  note: "",
  site: siteA,
  area,
  department: { id: 3, name: "Abteilung A", color: "rot", short: "AA" },
  nets: [{ id: 11, cidr: "10.0.20.0/24", name: "Clients A", site: "Standort A", site_id: 7 }],
  can_edit: true,
  foreign_nets: false,
  ports: 0,
  switches: 0,
  foreign_ports: false,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};
const clientsDetail: VlanDetail = {
  ...clients,
  site_ref: null,
  devices: [],
  through: [],
  can_see_ports: true,
};
const other: Vlan = { ...clients, id: 42, name: "Clients B", site: siteB, nets: [] };
const phones: Vlan = {
  ...clients,
  id: 43,
  number: 10,
  name: "VLAN 10",
  site: null,
  area: null,
  department: null,
  nets: [],
  can_edit: false,
};

const list: VlansData = {
  vlans: [clients, other, phones],
  areas: [area],
  own_areas: [{ ...area, member: true, department_id: null }],
  sites: [
    { ...siteA, short: siteA.name, color: "petrol" },
    { ...siteB, short: siteB.name, color: "orange" },
  ],
  departments: [{ id: 3, name: "Abteilung A" }],
  without_area: false,
  can_create: true,
  can_manage: false,
  can_firewall: true,
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function serve(answers: Record<string, unknown>): Call[] {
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

const posted = (calls: Call[]) => calls.filter((call) => call.method !== "GET");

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

describe("VLANs", () => {
  it("zeigt die Abteilung gleich hinter dem Namen, gruppiert nur im Kopf", async () => {
    serve({ "GET /api/netz/vlans": list });
    render(<VlansPage canCheck={false} />);
    const link = await screen.findByRole("link", { name: "20 Clients" });
    const row = link.closest("tr")!;
    expect(row.querySelector("th")?.nextElementSibling).toHaveTextContent(
      "AAAbteilung ABereich Haustechnik",
    );
    expect(row.querySelector("th .dept-tag")).toBeNull();
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "zustaendig" } });
    const heads = [...document.querySelectorAll(".group-head .dept-tag")];
    expect(heads.map((head) => head.textContent)).toEqual(["AAAbteilung A", "Ohne Abteilung"]);
    expect(document.querySelectorAll("td .dept-tag")).toHaveLength(0);
    expect(screen.getByRole("columnheader", { name: "Bereich" })).toBeVisible();
  });

  it("liest die Adresse und nennt ein VLAN ohne eigenen Namen nur einmal", () => {
    expect(parseVlanPath("/bestand/netz/vlans/41")).toBe(41);
    expect(parseVlanPath("/bestand/netz/vlans")).toBeNull();
    expect(vlanText(clients)).toBe("20 Clients");
    expect(vlanText(phones)).toBe("VLAN 10");
  });

  it("zeigt die Liste nach Nummer, wählbar ist nur, was man pflegt", async () => {
    serve({ "GET /api/netz/vlans": list });
    render(<VlansPage canCheck={false} />);
    await screen.findByRole("link", { name: "20 Clients" });
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("link")[0]?.textContent)).toEqual([
      "VLAN 10",
      "20 Clients",
      "20 Clients B",
    ]);
    expect(rows[0]?.textContent).toContain("überall");
    expect(rows[1]?.textContent).toContain("10.0.20.0/24");
    expect(within(rows[0] as HTMLElement).queryByRole("checkbox")).toBeNull();
    fireEvent.click(rows[1] as HTMLElement);
    expect(window.location.pathname).toBe("/bestand/netz/vlans/41");
  });

  it("zeigt oben Abweichungen und nicht eingetragene VLANs, markiert die Zeile", async () => {
    const side = (untagged: string) => ({
      untagged,
      via: "",
      tagged: [],
      more: 0,
      everything: false,
    });
    const row = {
      id: 5,
      device_id: 7,
      device: "switch-01",
      port: "12",
      entered: side("20 Clients"),
      found: side("VLAN 10"),
      missing: [],
      changed: [41, 43],
      kept: null,
      can_edit: true,
    };
    const kept = { reason: "Umbau", by: "Ina Beispiel", by_oid: null, at: "2026-12-01T08:00:00Z" };
    const source = { read_at: "2026-12-28T08:00:00Z" };
    serve({
      "GET /api/netz/vlans": { ...list, vlans: [{ ...clients, ports: 9, switches: 2 }, phones] },
      "GET /api/racks/vlan-abgleich": {
        deviations: [row, { ...row, id: 6, kept }, { ...row, id: 8, changed: [], missing: [60] }],
        switches: [
          { id: 7, name: "switch-01", site: siteA, source, unknown: [60] },
          { id: 9, name: "switch-02", site: siteA, source, unknown: [60] },
        ],
        can_create: true,
      },
    });
    render(<VlansPage canCheck />);
    const todo = await screen.findByRole("region", { name: "3 Punkte zu klären" });
    // Dieselbe Nummer auf zwei Switches eines Standorts ist ein Punkt
    expect(within(todo).getByText(/läuft auf switch-01, switch-02/)).toBeTruthy();
    expect(screen.getByText("an 2 Switches")).toBeTruthy();
    expect(document.querySelector(".page-sub")?.textContent).toContain("Zuletzt gelesen");
    expect(screen.getAllByText("1 zu klären")).toHaveLength(2);
    fireEvent.click(within(todo).getByRole("button", { name: "Anlegen, VLAN 60, Standort A" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    fireEvent.click(
      within(todo).getAllByRole("button", {
        name: "Klären, switch-01, Anschluss 12",
      })[0] as HTMLElement,
    );
    expect(window.location.pathname + window.location.search).toBe(
      "/bestand/netz/vlans/abgleich?auswahl=5",
    );
  });

  it("meldet, wenn der Abgleich nicht lädt, und zeigt dann keine Zahl dazu", async () => {
    serve({ "GET /api/netz/vlans": list });
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      input === "/api/racks/vlan-abgleich"
        ? Promise.resolve(new Response("{}", { status: 500 }))
        : answer(input, init),
    );
    render(<VlansPage canCheck />);
    expect((await screen.findByRole("alert")).textContent).toContain("Abgleich mit den Switches");
    expect(await screen.findByRole("link", { name: "20 Clients" })).toBeTruthy();
    expect(screen.queryByText(/^Zu klären/)).toBeNull();
  });

  it("kürzt viele Punkte, Switches und Netze; Suchtreffer stehen zuerst", async () => {
    const nets = [1, 2, 3, 4, 5].map((id) => ({
      id,
      cidr: `10.0.${id}.0/24`,
      name: `Netz ${id}`,
      site: id === 4 ? "Standort B" : "Standort A",
      site_id: id === 4 ? 8 : 7,
    }));
    const numbers = Array.from({ length: 80 }, (_, index) => 100 + index);
    const switches = [1, 2, 3, 4, 5].map((id) => ({
      id,
      name: `switch-0${id}`,
      site: siteA,
      source: null,
      unknown: numbers,
    }));
    serve({
      "GET /api/netz/vlans": { ...list, vlans: [{ ...clients, nets }] },
      "GET /api/racks/vlan-abgleich": { deviations: [], switches, can_create: false },
    });
    render(<VlansPage canCheck />);
    const todo = await screen.findByRole("region", { name: "80 Punkte zu klären" });
    expect(
      within(todo).getAllByText(/switch-01, switch-02, switch-03 und 2 weiteren/).length,
    ).toBeGreaterThan(0);
    fireEvent.click(within(todo).getByRole("button", { name: "Die ersten 50 zeigen" }));
    expect(within(todo).getAllByRole("listitem")).toHaveLength(50);
    expect(within(todo).getByText(/Die übrigen stehen im Abgleich/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "10.0.5.0/24" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "10.0.5" } });
    expect(screen.getByRole("link", { name: "10.0.5.0/24" })).toBeTruthy();
  });

  it("zeigt je Standort auch, was überall gilt, und sucht im Netz", async () => {
    serve({ "GET /api/netz/vlans": list });
    render(<VlansPage canCheck={false} />);
    await screen.findByRole("link", { name: "20 Clients" });
    const bar = screen.getByRole("group", { name: "Standort" });
    expect(within(bar).getByText("1 gilt überall und zählt an jedem Standort mit.")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "Standort B 2" }));
    expect(screen.getByText("2 von 3 VLANs")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "20 Clients" })).toBeNull();
    expect(screen.getByRole("link", { name: "VLAN 10" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Filter aufheben/ }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "10.0.20" } });
    expect(screen.getByText("1 von 3 VLANs")).toBeTruthy();
  });

  it("sagt bei „überall“ am Netz, wo es liegt, und zeigt die am gewählten Standort zuerst", async () => {
    const nets = [1, 2, 3, 4].map((id) => ({
      id,
      cidr: `10.0.${id}.0/24`,
      name: `Netz ${id}`,
      site: id === 4 ? siteB.name : siteA.name,
      site_id: id === 4 ? siteB.id : siteA.id,
    }));
    serve({ "GET /api/netz/vlans": { ...list, vlans: [{ ...phones, nets }] } });
    render(<VlansPage canCheck={false} />);
    const table = await screen.findByRole("region", { name: "VLANs" });
    expect(within(table).getByText("überall")).toBeTruthy();
    expect(within(table).getAllByText("Standort A")).toHaveLength(3);
    expect(within(table).queryByRole("link", { name: "10.0.4.0/24" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Standort B 1" }));
    expect(within(table).getByRole("link", { name: "10.0.4.0/24" })).toBeTruthy();
    expect(within(table).getByText("Standort B")).toBeTruthy();
  });

  it("legt ein VLAN an und lässt das Fenster für das nächste offen", async () => {
    window.history.replaceState(null, "", "/?auswahl=neu");
    const calls = serve({ "GET /api/netz/vlans": list, "POST /api/netz/vlans": { id: 50 } });
    render(<VlansPage canCheck={false} />);
    const dialog = await screen.findByRole("dialog", { name: "VLAN anlegen" });
    const type = (name: RegExp, value: string) =>
      fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
    type(/^Nummer/, "4095");
    fireEvent.click(within(dialog).getByRole("button", { name: "VLAN anlegen" }));
    expect((await within(dialog).findAllByText(/Zahl von 1 bis 4094/)).length).toBeGreaterThan(0);
    expect(posted(calls)).toEqual([]);
    type(/^Nummer/, "30");
    type(/^Name/, "Telefone");
    fireEvent.click(within(dialog).getByRole("button", { name: "VLAN anlegen" }));
    expect(within(dialog).getAllByText("Wähl eine Abteilung.").length).toBeGreaterThan(0);
    expect(posted(calls)).toEqual([]);
    fireEvent.click(within(dialog).getByRole("radio", { name: "Abteilung A" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Anlegen und nächstes eintragen" }));
    expect(await screen.findByText("30 Telefone ist angelegt.")).toBeTruthy();
    expect(posted(calls)[0]?.body).toEqual({
      number: 30,
      name: "Telefone",
      color: null,
      note: "",
      area_id: 1,
      site_id: null,
      department_id: 3,
    });
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /^Nummer/ }).value).toBe("");
    // Die Abteilung bleibt für das nächste gewählt
    expect(screen.getByRole("radio", { name: "Abteilung A" })).toBeChecked();
  });

  it("bietet aus der Firewall an, was am gewählten Standort noch fehlt", async () => {
    window.history.replaceState(null, "", "/?auswahl=firewall");
    const vlan = { sources: ["firewall-01: vlan20"], everywhere: false, sites: [7] };
    const calls = serve({
      "GET /api/netz/vlans": list,
      "GET /api/netz/vlans/firewall": [
        { ...vlan, number: 10, name: "vlan10", everywhere: true, sites: [] },
        { ...vlan, number: 20, name: "vlan20" },
      ],
      "POST /api/netz/vlans/firewall/apply": { count: 1 },
    });
    render(<VlansPage canCheck={false} />);
    // Überall gültig machen geht nicht: 20 steht schon an Standort A
    expect(await screen.findByText(/schon eingetragen: 10, 20\./)).toBeTruthy();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Standort B" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Abteilung A" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /VLAN 20/ }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Clients" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "1 VLAN übernehmen" }));
    await screen.findByText("1 VLAN ist übernommen.");
    expect(posted(calls)[0]?.body).toEqual({
      items: [{ number: 20, name: "Clients" }],
      area_id: 1,
      site_id: 8,
      department_id: 3,
    });
  });

  it("findet VLANs ohne Abteilung", async () => {
    window.history.replaceState(null, "", "/?ansicht=ohne-abteilung");
    serve({ "GET /api/netz/vlans": list });
    render(<VlansPage canCheck={false} />);
    const lacking = list.vlans.filter((vlan) => !vlan.department).length;
    expect(await screen.findByText(`${lacking} von 3 VLANs`)).toBeTruthy();
    expect(screen.getByRole("link", { name: "VLAN 10" })).toBeTruthy();
  });

  it("macht mehrere auf einmal überall gültig", async () => {
    const calls = serve({
      "GET /api/netz/vlans": list,
      "POST /api/netz/vlans/bulk/preview": {
        total: 1,
        affected: 1,
        groups: [],
        samples: [{ id: 42, title: "20 Clients B", before: "Standort B", after: "überall" }],
      },
    });
    render(<VlansPage canCheck={false} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: /20 Clients B/ }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    fireEvent.change(await screen.findByRole("combobox", { name: /Was ändern/ }), {
      target: { value: "standort-leer" },
    });
    await waitFor(() =>
      expect(posted(calls)[0]?.body).toEqual({ ids: [42], action: "standort", value: null }),
    );
  });
});

describe("Ein VLAN", () => {
  it("zeigt die Netze und nennt vor dem Löschen, was passiert", async () => {
    const calls = serve({
      "GET /api/netz/vlans/41": {
        ...clientsDetail,
        site_ref: { id: 1, name: "Haus Nord, Musterstadt", short: "Haus Nord", color: "violett" },
      },
      "DELETE /api/netz/vlans/41": { netze: 1 },
    });
    render(<VlanPage id={41} />);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("20 Clients");
    expect(screen.getByText("Haus Nord").closest(".site-tag")?.className).toContain("violett");
    expect(screen.getByRole("link", { name: "10.0.20.0/24" }).getAttribute("href")).toBe(
      "/bestand/netz/netze/11",
    );
    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "VLAN löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Es steht noch an einem Netz.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(window.location.pathname).toBe("/bestand/netz/vlans"));
    expect(posted(calls)).toHaveLength(1);
  });

  it("bietet das Löschen nicht an, wenn fremde Netze daran hängen", async () => {
    serve({ "GET /api/netz/vlans/41": { ...clientsDetail, foreign_nets: true } });
    render(<VlanPage id={41} />);
    expect(await screen.findByRole("button", { name: "Bearbeiten" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Weitere Aktionen" })).toBeNull();
    expect(screen.getByText(/nicht zu deinen Bereichen gehören/)).toBeTruthy();
  });

  it("nennt die Switches mit ihren Anschlüssen und führt mit dem VLAN dorthin", async () => {
    serve({
      "GET /api/netz/vlans/41": {
        ...clientsDetail,
        ports: 25,
        foreign_ports: true,
        devices: [{ id: 7, name: "switch-01", untagged: "1-24", tagged: "SFP 1", uplink: "1-20" }],
        through: [{ id: 8, name: "switch-02", untagged: "", tagged: "SFP 4", uplink: "" }],
      },
    });
    render(<VlanPage id={41} />);
    const table = await screen.findByRole("table", { name: "Anschlüsse" });
    const row = within(table).getAllByRole("row")[1] as HTMLElement;
    expect(row.textContent).toBe("switch-011-24Am Switch VLAN 1, über Uplink: 1-20SFP 1");
    expect(screen.getByRole("link", { name: "switch-02" }).getAttribute("href")).toBe(
      "/bestand/racks/geraete/8?vlan=41",
    );
    expect(screen.queryByRole("button", { name: "Weitere Aktionen" })).toBeNull();
    expect(screen.getByText(/Anschlüssen von Geräten, die du nicht pflegst/)).toBeTruthy();
    fireEvent.click(row);
    expect(window.location.pathname + window.location.search).toBe(
      "/bestand/racks/geraete/7?vlan=41",
    );
  });

  it("nennt ohne das Recht für Racks nur die Zahl der Anschlüsse", async () => {
    serve({ "GET /api/netz/vlans/41": { ...clientsDetail, ports: 3, can_see_ports: false } });
    render(<VlanPage id={41} />);
    expect(await screen.findByText(/an 3 Anschlüssen eingetragen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "VLAN löschen" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "Es steht noch an einem Netz und 3 Anschlüssen.",
    );
  });
});
