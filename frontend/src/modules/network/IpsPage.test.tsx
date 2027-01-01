import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { behind, rackServer } from "./behindFixtures";
import { blockLines } from "./IpBlockSection";
import { IpsPage } from "./IpsPage";
import { addressKey, edgeLabel, ipv4Range, type IpAddress, type IpsData } from "./ipsApi";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const dns = { names: [], via_cname: [], ptr: [], reverse_zone: false };
const firewall = { uses: [], count: 0 };

const web: IpAddress = {
  id: 1,
  address: "203.0.113.10",
  block_id: 1,
  block: "203.0.113.8/29",
  purpose: "nat",
  service: "Webauftritt",
  target: "Webserver",
  note: "",
  dns: { ...dns, names: ["web.example.com"], via_cname: ["www.example.com"] },
  firewall: {
    uses: [{ kind: "vip", device: "fw-a", name: "web-https", detail: "→ 10.0.20.15:443" }],
    count: 1,
  },
  software: { id: 4, name: "Webauftritt CMS", link: "/bestand/software/4" },
  responsible: [
    {
      role: "verantwortlich",
      name: "Tom Muster",
      oid: "test:tom",
      external: false,
      vacant: false,
      position: "",
    },
  ],
  responsible_link: "/bestand/zustaendigkeiten?auswahl=9",
  hints: [],
  device: null,
  device_hidden: false,
  behind: behind({ address: "203.0.113.10" }),
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
};

const data: IpsData = {
  firewall_details: true,
  firewall_at: "2026-12-01T08:00:00Z",
  blocks: [
    {
      id: 1,
      cidr: "203.0.113.8/29",
      version: 4,
      label: "Leitung A",
      provider: "Provider C",
      site: null,
      department: null,
      contract: null,
      note: "",
      usable: 6,
      used: 2,
      hints: 1,
      tiles: true,
      free_used: [
        {
          address: "203.0.113.14",
          dns: { ...dns, names: ["alt.example.com"] },
          firewall,
          hints: ["Hier als frei eingetragen, aber alt.example.com zeigt hierher."],
        },
      ],
      created_at: "2026-12-01T08:00:00Z",
      updated_at: "2026-12-01T08:00:00Z",
      updated_by: "Ina Beispiel",
      updated_by_oid: null,
    },
  ],
  addresses: [
    web,
    {
      ...web,
      id: 2,
      address: "203.0.113.12",
      purpose: "vpn",
      service: "",
      dns,
      firewall,
      hints: ["Der Reverse-Eintrag (PTR) fehlt, obwohl ein Name hierher zeigt."],
    },
  ],
  external: [
    {
      key: "shop.example.com|192.0.2.40",
      name: "shop.example.com",
      address: "192.0.2.40",
      zone: "example.com",
      accepted: false,
      reason: "",
      accepted_by: "",
      accepted_by_oid: null,
      accepted_at: null,
    },
  ],
  purposes: {
    nat: "NAT auf internen Dienst",
    dienst: "Dienst direkt",
    gateway: "Gateway",
    vpn: "VPN",
    mail: "Mail",
    reserviert: "reserviert",
    sonstiges: "sonstiges",
  },
  sites: [
    { id: 7, name: "Standort A, Musterstadt", short: "Standort A", color: "petrol" },
    { id: 8, name: "Standort B, Musterstadt", short: "Standort B", color: "orange" },
  ],
  departments: [],
  can_edit: true,
  can_pick_contract: false,
  can_pick_device: false,
};

function stub(responses: Record<string, unknown>) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
      const body = responses[`${method} ${url}`];
      return new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200 });
    }),
  );
  return calls;
}

describe("Adressen rechnen", () => {
  it("zählt die Adressen eines kleinen Blocks und erkennt die Ränder", () => {
    const all = ipv4Range("203.0.113.8/29");
    expect(all).toHaveLength(8);
    expect(all[0]).toBe("203.0.113.8");
    expect(edgeLabel("203.0.113.8/29", "203.0.113.8", all)).toBe("Netz");
    expect(edgeLabel("203.0.113.8/29", "203.0.113.15", all)).toBe("Broadcast");
    expect(edgeLabel("198.51.100.16/31", "198.51.100.16", ipv4Range("198.51.100.16/31"))).toBe(
      null,
    );
    expect(ipv4Range("10.0.0.0/16")).toEqual([]);
    expect(addressKey("203.0.113.9") < addressKey("203.0.113.10")).toBe(true);
  });
});

describe("blockLines", () => {
  const block = data.blocks[0]!;

  it("fasst freie Adressen zusammen und lässt die Ränder weg", () => {
    const lines = blockLines({ ...block, free_used: [] }, [web]);
    expect(lines.map((line) => line.item?.address ?? line.range?.count)).toEqual([
      1,
      "203.0.113.10",
      4,
    ]);
    expect(lines[2]?.range).toMatchObject({ from: "203.0.113.11", to: "203.0.113.14" });
  });

  it("zeigt eine genutzte Randadresse trotzdem", () => {
    const use = { ...block.free_used[0]!, address: "203.0.113.15" };
    expect(blockLines({ ...block, free_used: [use] }, []).at(-1)?.range?.use).toBe(use);
  });
});

describe("IpsPage", () => {
  it("zeigt je Block Adressen und freie Bereiche, oben was zu klären ist", async () => {
    stub({ "GET /api/netz/ips": data });
    render(<IpsPage />);
    const table = await screen.findByRole("region", { name: "Adressen in 203.0.113.8/29" });
    expect(
      within(table)
        .getAllByRole("rowheader")
        .map((cell) => cell.textContent?.trim()),
    ).toEqual([
      "203.0.113.9",
      "203.0.113.10",
      "203.0.113.11",
      "203.0.113.121 zu klären",
      "203.0.113.13",
      "203.0.113.14 1 zu klären",
    ]);
    expect(within(table).getByText("frei, aber genutzt")).toBeVisible();
    const todo = screen.getByRole("region", { name: "3 Punkte zu klären" });
    expect(within(todo).getByRole("button", { name: "Eintragen, 203.0.113.14" })).toBeVisible();
    expect(within(todo).getByRole("button", { name: "Prüfen, shop.example.com" })).toBeVisible();

    // Die Suche lässt freie Bereiche weg, findet aber genutzte Adressen über ihren Namen
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "alt.example" } });
    expect(within(table).getAllByRole("rowheader")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "gibt es nicht" } });
    expect(screen.getByText("Keine Adresse passt zu Suche und Filter.")).toBeVisible();
  });

  it("grenzt auf einen Standort ein und zeigt dort die freien Bereiche weiter", async () => {
    const [first] = data.blocks;
    const other = {
      ...first!,
      id: 2,
      cidr: "198.51.100.8/29",
      site: { id: 8, name: "Standort B, Musterstadt" },
      free_used: [],
    };
    const third = { ...other, id: 3, cidr: "198.51.100.16/29", site: null };
    const placed = { ...first!, site: { id: 7, name: "Standort A, Musterstadt" } };
    stub({ "GET /api/netz/ips": { ...data, blocks: [placed, other, third] } });
    render(<IpsPage />);
    const bar = await screen.findByRole("group", { name: "Standort" });
    expect(
      within(bar)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Alle 3", "Standort A 1", "Standort B 1", "Ohne Standort 1"]);
    fireEvent.click(within(bar).getByRole("button", { name: "Standort B 1" }));
    expect(window.location.search).toContain("standort=8");
    expect(screen.queryByRole("heading", { name: "203.0.113.8/29" })).toBeNull();
    const table = screen.getByRole("region", { name: "Adressen in 198.51.100.8/29" });
    expect(within(table).getAllByRole("rowheader")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Filter aufheben/ }));
    expect(screen.getByRole("heading", { name: "203.0.113.8/29" })).toBeVisible();
  });

  it("ordnet einem Block ohne Standort einen zu", async () => {
    const calls = stub({ "GET /api/netz/ips": data, "PUT /api/netz/ip-blocks/1": { id: 1 } });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Standort wählen, 203.0.113.8/29" }));
    const dialog = screen.getByRole("dialog", { name: "Block 203.0.113.8/29 bearbeiten" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Standort B, Musterstadt" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Änderungen speichern" }));
    await screen.findByText("Der Block ist gespeichert.");
    expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({ site_id: 8 });
  });

  const departments = [
    { id: 3, name: "Abteilung A", short: "AA", color: "petrol" },
    { id: 4, name: "Abteilung B", short: "AB", color: "orange" },
  ];
  const [leitung] = data.blocks;
  const owned = {
    ...data,
    departments,
    blocks: [
      { ...leitung!, department: departments[0] },
      { ...leitung!, id: 2, cidr: "198.51.100.8/29", label: "Leitung B", free_used: [] },
    ],
  };

  it("zeigt die Abteilung am Block, filtert danach und verlangt sie beim Bearbeiten", async () => {
    stub({ "GET /api/netz/ips": owned });
    render(<IpsPage />);
    expect(await screen.findByText("Abteilung A", { selector: ".dept-tag *" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Ohne Abteilung/ }));
    expect(screen.queryByRole("heading", { name: "203.0.113.8/29" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Abteilung wählen, 198.51.100.8/29" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Änderungen speichern" }));
    expect(dialog.getAllByText(/Wähl eine Abteilung\./)[0]).toBeVisible();
  });

  it("zeigt über die Adresse nur die Blöcke einer Abteilung", async () => {
    window.history.replaceState(null, "", "/bestand/netz/ips?abteilung=3");
    stub({ "GET /api/netz/ips": owned });
    render(<IpsPage />);
    expect(await screen.findByRole("heading", { name: "203.0.113.8/29" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "198.51.100.8/29" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(screen.getByRole("heading", { name: "198.51.100.8/29" })).toBeVisible();
    expect(window.location.search).not.toContain("abteilung");
  });

  it("ordnet mehrere Blöcke einer Abteilung zu, vorgewählt sind die ohne", async () => {
    const calls = stub({
      "GET /api/netz/ips": owned,
      "POST /api/netz/ip-blocks/bulk/preview": {
        total: 1,
        affected: 1,
        groups: [{ kind: "aendern", count: 1, reason: "" }],
        samples: [],
      },
      "POST /api/netz/ip-blocks/bulk/apply": { changed: 1, skipped: 0, queued: false },
    });
    window.history.replaceState(null, "", "/bestand/netz/ips?auswahl=bloecke-abteilung");
    render(<IpsPage />);
    const dialog = within(
      await screen.findByRole("dialog", { name: "Abteilung für mehrere Blöcke" }),
    );
    expect(dialog.getByRole("checkbox", { name: /203\.0\.113\.8/ })).not.toBeChecked();
    expect(dialog.getByRole("checkbox", { name: /198\.51\.100\.8/ })).toBeChecked();
    fireEvent.click(dialog.getByRole("radio", { name: "Abteilung B" }));
    const save = await dialog.findByRole("button", { name: "1 Block ändern" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() =>
      expect(calls.find((call) => call.url.endsWith("/apply"))?.body).toMatchObject({
        ids: [2],
        action: "abteilung",
        value: 4,
      }),
    );
  });

  it("zeigt im Kopf eines Blocks die nächste freie Adresse, auch bei einer Suche", async () => {
    const note = "Störungen mit Kundennummer melden";
    stub({
      "GET /api/netz/ips": {
        ...data,
        blocks: [{ ...data.blocks[0]!, note }],
        addresses: [{ ...web, address: "203.0.113.9" }, web],
      },
    });
    render(<IpsPage />);
    const head = (
      await screen.findByRole("heading", { name: "203.0.113.8/29" })
    ).closest<HTMLElement>(".head-card")!;
    expect(within(head).getByText("203.0.113.11")).toBeVisible();
    expect(head).toHaveTextContent("Provider C");
    expect(head).toHaveTextContent(note);
    expect(head).toHaveTextContent("1.12.2026");
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "203.0.113.10" } });
    expect(within(head).getByText("203.0.113.11")).toBeVisible();
  });

  it("zeigt am Handy im Kopf eines Blocks nur das Wichtigste, den Rest mit „Mehr“", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    stub({ "GET /api/netz/ips": data });
    render(<IpsPage />);
    const more = await screen.findByRole("button", { name: "Mehr zu 203.0.113.8/29" });
    expect(screen.queryByText("Provider C")).toBeNull();
    fireEvent.click(more);
    expect(screen.getByText("Provider C")).toBeVisible();
    expect(screen.getByRole("button", { name: "Weniger zu 203.0.113.8/29" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("hat fremde Adressen in einem eigenen Reiter", async () => {
    stub({ "GET /api/netz/ips": data });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("tab", { name: "Fremde Adressen (1 offen)" }));
    expect(screen.getByRole("cell", { name: "unbekannt" })).toBeVisible();
    expect(screen.queryByRole("region", { name: /^Adressen in/ })).toBeNull();
  });

  it("wählt die Adressen eines Blocks über den Kopf", async () => {
    stub({ "GET /api/netz/ips": data });
    render(<IpsPage />);
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Alle angezeigten Adressen in 203.0.113.8/29 auswählen",
      }),
    );
    expect(screen.getByText("2 Adressen ausgewählt")).toBeVisible();
    // Im anderen Reiter wäre die Auswahl nicht zu sehen
    fireEvent.click(screen.getByRole("tab", { name: /^Fremde Adressen/ }));
    expect(screen.queryByRole("button", { name: "Freigeben" })).toBeNull();
  });

  it("öffnet eine Adresse mit DNS und trägt eine freie ein", async () => {
    const calls = stub({
      "GET /api/netz/ips": data,
      "POST /api/netz/ips": { id: 3 },
      "GET /api/netz/choices/software": [{ id: 4, name: "Webauftritt CMS" }],
      "GET /api/netz/ip-verlauf?adresse=203.0.113.10": [
        {
          at: "2026-12-01T09:00:00Z",
          action: "geaendert",
          changes: [{ feld: "Zweck", vorher: "NAT auf internen Dienst", nachher: "VPN" }],
          by: "Ina Beispiel",
          by_oid: null,
        },
      ],
      "GET /api/netz/ip-verlauf?adresse=203.0.113.11": [],
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    const sheet = screen.getByRole("dialog", { name: "Adresse 203.0.113.10" });
    expect(within(sheet).getByText("web.example.com")).toBeVisible();
    expect(within(sheet).getByText(/über CNAME/)).toBeVisible();
    expect(within(sheet).getByRole("link", { name: "Webauftritt CMS" })).toBeVisible();
    expect(within(sheet).getByText("Tom Muster")).toBeVisible();
    expect(await within(sheet).findByText("Geändert", { selector: "strong" })).toBeVisible();
    expect(within(sheet).getByRole("region", { name: "Verlauf" })).toHaveTextContent(
      "ZweckNAT auf internen DienstjetztVPN",
    );
    expect(within(sheet).getByRole("link", { name: "web-https" })).toHaveAttribute(
      "href",
      "/monitoring/fortigate/objekte?art=vips&q=web-https&auswahl=web-https",
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Detail schließen" }));
    fireEvent.click(screen.getByRole("button", { name: "Eintragen, 203.0.113.11" }));
    const add = screen.getByRole("dialog", { name: "Adresse 203.0.113.11 eintragen" });
    expect(within(add).getByLabelText(/^Adresse/)).toHaveValue("203.0.113.11");
    fireEvent.change(within(add).getByLabelText(/Zweck/), { target: { value: "vpn" } });
    fireEvent.click(within(add).getByRole("button", { name: "Adresse eintragen" }));
    await screen.findByText("Die Adresse 203.0.113.11 ist eingetragen.");
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toMatchObject({ address: "203.0.113.11", purpose: "vpn" });
  });

  it("zeichnet den Weg nach innen und blättert in der Reihenfolge der Liste", async () => {
    const target = behind({
      address: "10.0.20.15",
      state: "geraet",
      device: rackServer,
      way: [{ label: "Server, 10.0.20.0/24", text: "10.0.20.15", link: "/bestand/netz/netze/2" }],
    });
    const own = { id: 9, name: "fw-a", port_id: 3, port: "wan1", management: false };
    stub({
      "GET /api/netz/ips": {
        ...data,
        addresses: [
          { ...web, target: "10.0.20.15", behind: target, device: own, note: "Nur über HTTPS" },
          data.addresses[1],
        ],
      },
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    const sheet = screen.getByRole("dialog", { name: "Adresse 203.0.113.10" });
    const way = within(sheet).getByRole("region", { name: "Weg nach innen" });
    expect(
      within(way)
        .getAllByText(/^(Namen im DNS|Diese Adresse|Firewall|Ziel intern)$/)
        .map((label) => label.textContent),
    ).toEqual(["Namen im DNS", "Diese Adresse", "Firewall", "Ziel intern"]);
    expect(within(way).getByRole("link", { name: "srv-web-01" })).toBeVisible();
    expect(within(way).getByRole("link", { name: "Server, 10.0.20.0/24" })).toBeVisible();
    // An der Adresse selbst hängt ein anderes Gerät als am Ziel
    expect(within(way).getByRole("link", { name: "fw-a" })).toBeVisible();
    expect(within(sheet).getByRole("region", { name: "Notiz" })).toHaveTextContent("HTTPS");
    expect(within(sheet).getByText("1 von 2")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "Vorige" })).toBeDisabled();
    fireEvent.click(within(sheet).getByRole("button", { name: "Nächste" }));
    const next = screen.getByRole("dialog", { name: "Adresse 203.0.113.12" });
    expect(within(next).getByText(/Der Reverse-Eintrag \(PTR\) fehlt/)).toBeVisible();
    expect(within(next).getByText("Kein Name zeigt hierher")).toBeVisible();
    expect(within(next).getByText("2 von 2")).toBeVisible();
  });

  it("zeigt einen IP-Pool von innen nach außen", async () => {
    const pool = { kind: "ippool" as const, device: "fw-a", name: "pool-clients", detail: "" };
    stub({
      "GET /api/netz/ips": {
        ...data,
        addresses: [{ ...web, target: "", dns, firewall: { uses: [pool], count: 1 } }],
      },
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    const way = screen.getByRole("region", { name: "Weg ins Internet" });
    expect(
      within(way)
        .getAllByText(/^(Namen im DNS|Diese Adresse|Firewall|Ziel intern)$/)
        .map((label) => label.textContent),
    ).toEqual(["Firewall", "Diese Adresse"]);
  });

  it("verknüpft ein Gerät, das genauso heißt, aus dem Weg heraus", async () => {
    const hinted = behind({
      address: "10.0.20.15",
      host_id: 15,
      hint: rackServer,
      can_link: true,
      way: [{ label: "", text: "10.0.20.15", link: "/bestand/netz/netze/2" }],
    });
    const calls = stub({
      "GET /api/netz/ips": {
        ...data,
        addresses: [{ ...web, target: "10.0.20.15", behind: hinted }],
      },
      "POST /api/netz/netze/adressen/15/geraet": {},
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    fireEvent.click(screen.getByRole("button", { name: "srv-web-01 mit 10.0.20.15 verknüpfen" }));
    expect(await screen.findByText("srv-web-01 ist mit 10.0.20.15 verknüpft.")).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ source: "rack", id: 51 });
  });

  it("nennt am Ziel ohne Gerät, unter welchem Namen es eingetragen ist", async () => {
    const way = [
      { label: "Server, 10.0.20.0/24", text: "10.0.20.15", link: "/bestand/netz/netze/2" },
    ];
    const found = behind({ address: "10.0.20.15", entry: "Druckdienst", way });
    const gone = behind({ address: "10.0.20.16", state: "frei", way });
    stub({
      "GET /api/netz/ips": {
        ...data,
        addresses: [
          { ...web, target: "10.0.20.15", behind: found },
          { ...data.addresses[1], target: "10.0.20.16", behind: gone },
        ],
      },
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    expect(screen.getByText("kein Gerät verknüpft · eingetragen als „Druckdienst“")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Nächste" }));
    expect(screen.getByText("Adresse nicht eingetragen")).toBeVisible();
  });

  it("zeigt die Firewall mit Art und Ort, wenn die Adresse ihr selbst gehört", async () => {
    const wan = { kind: "interface" as const, device: rackServer.name, name: "wan1", detail: "" };
    stub({
      "GET /api/netz/ips": {
        ...data,
        addresses: [
          {
            ...web,
            target: "",
            behind: behind({
              address: web.address,
              state: "geraet",
              device: { ...rackServer, management: true },
            }),
            firewall: { uses: [wan], count: 1 },
          },
        ],
      },
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    const way = screen.getByRole("region", { name: "Weg nach innen" });
    expect(within(way).getAllByRole("link", { name: rackServer.name })).toHaveLength(1);
    expect(within(way).getByText(new RegExp(rackServer.place))).toBeVisible();
    expect(within(way).getByText(/Verwaltungsadresse/)).toBeVisible();
  });

  it("glaubt der Adresszeile nicht: nur Adressen, Eingetragenes zeigt den Eintrag", async () => {
    window.history.replaceState(null, "", "/?auswahl=frei-203.0.113.10");
    stub({ "GET /api/netz/ips": { ...data, can_edit: false } });
    const { unmount } = render(<IpsPage />);
    const sheet = await screen.findByRole("dialog", { name: "Adresse 203.0.113.10" });
    expect(within(sheet).getByText("web.example.com")).toBeVisible();
    unmount();
    window.history.replaceState(null, "", "/?auswahl=frei-Bitte%20anrufen");
    render(<IpsPage />);
    expect(await screen.findByRole("button", { name: "203.0.113.10" })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("zeigt zuerst die neuesten Einträge im Verlauf, den Rest auf Knopfdruck", async () => {
    stub({
      "GET /api/netz/ips": data,
      "GET /api/netz/ip-verlauf?adresse=203.0.113.10": [5, 4, 3, 2, 1].map((day) => ({
        at: `2026-12-0${day}T09:00:00Z`,
        action: "eingetragen",
        changes: [],
        by: "Ina Beispiel",
        by_oid: null,
      })),
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    const history = screen.getByRole("region", { name: "Verlauf" });
    fireEvent.click(await within(history).findByRole("button", { name: "Weitere 2 zeigen" }));
    expect(within(history).getAllByRole("listitem")).toHaveLength(5);
  });

  it("zeigt Lesenden eine freie, aber genutzte Adresse ohne Knöpfe", async () => {
    window.history.replaceState(null, "", "/?auswahl=frei-203.0.113.14");
    stub({ "GET /api/netz/ips": { ...data, can_edit: false } });
    render(<IpsPage />);
    const sheet = await screen.findByRole("dialog", { name: "Adresse 203.0.113.14" });
    expect(within(sheet).getByText("nicht eingetragen")).toBeVisible();
    expect(within(sheet).getByText("alt.example.com")).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Nächste" })).toBeDisabled();
  });

  it("zeigt ohne FortiGate-Recht nur, dass die Firewall die Adresse nutzt", async () => {
    stub({
      "GET /api/netz/ips": {
        ...data,
        firewall_details: false,
        addresses: [{ ...web, firewall: { uses: [], count: 1 } }],
      },
    });
    render(<IpsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "203.0.113.10" }));
    const sheet = screen.getByRole("dialog", { name: "Adresse 203.0.113.10" });
    expect(within(sheet).getByText(/Auf der Firewall genutzt \(1\)/)).toBeVisible();
    expect(within(sheet).queryByText(/web-https/)).toBeNull();
  });

  it("zeigt Lesenden keine Knöpfe zum Pflegen", async () => {
    stub({ "GET /api/netz/ips": { ...data, can_edit: false } });
    render(<IpsPage />);
    await screen.findByRole("region", { name: "Adressen in 203.0.113.8/29" });
    expect(screen.queryByRole("button", { name: "Block anlegen" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Eintragen/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
