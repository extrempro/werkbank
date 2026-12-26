import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("IpsPage", () => {
  it("zeigt Kacheln, Hinweise, Liste und fremde Adressen", async () => {
    stub({ "GET /api/netz/ips": data });
    render(<IpsPage />);
    const tiles = await screen.findByRole("list", { name: "Adressen von 203.0.113.8/29" });
    expect(within(tiles).getAllByRole("listitem")).toHaveLength(8);
    expect(
      within(tiles).getByRole("button", { name: /203\.0\.113\.10\s?Webauftritt/ }),
    ).toBeVisible();
    expect(
      within(tiles).getByRole("button", { name: /203\.0\.113\.14\s?frei, genutzt/ }),
    ).toBeVisible();
    expect(screen.getByText(/203\.0\.113\.14: Hier als frei eingetragen/)).toBeVisible();
    expect(screen.getByText("2 Adressen")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Mit Hinweis · 1" }));
    expect(screen.getByText("1 von 2 Adressen")).toBeVisible();
    expect(screen.getByRole("cell", { name: "unbekannt" })).toBeVisible();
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
    expect(await within(sheet).findByText("geändert")).toBeVisible();
    expect(within(sheet).getByText("Zweck: NAT auf internen Dienst → VPN")).toBeVisible();
    expect(within(sheet).getByRole("link", { name: "web-https" })).toHaveAttribute(
      "href",
      "/monitoring/fortigate/objekte?art=vips&q=web-https&auswahl=web-https",
    );
    fireEvent.click(within(sheet).getByRole("button", { name: "Detail schließen" }));
    fireEvent.click(screen.getByRole("button", { name: /203\.0\.113\.11\s?frei/ }));
    const add = screen.getByRole("dialog", { name: "Adresse 203.0.113.11 eintragen" });
    expect(within(add).getByLabelText(/^Adresse/)).toHaveValue("203.0.113.11");
    fireEvent.change(within(add).getByLabelText(/Zweck/), { target: { value: "vpn" } });
    fireEvent.click(within(add).getByRole("button", { name: "Adresse eintragen" }));
    await screen.findByText("Die Adresse 203.0.113.11 ist eingetragen.");
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toMatchObject({ address: "203.0.113.11", purpose: "vpn" });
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
    await screen.findByRole("list", { name: "Adressen von 203.0.113.8/29" });
    expect(screen.queryByRole("button", { name: "Block anlegen" })).toBeNull();
    expect(screen.queryByRole("button", { name: /203\.0\.113\.11\s?frei/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
