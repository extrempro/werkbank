import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NetboxSettings as Settings, NetzDnsSettings } from "../modules/network/adminApi";
import { NetboxSettings } from "./NetboxSettings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const netbox: Settings = {
  configured: true,
  url: "https://netbox.example.com",
  token_set: true,
  token_storage_available: true,
  view_id: null,
  ca_set: false,
};

const dns: NetzDnsSettings = {
  enabled: true,
  resolver: "cloudflare",
  compare_ttl: true,
  internal_servers: [],
  resolvers: [
    { id: "cloudflare", name: "Cloudflare (1.1.1.1)" },
    { id: "google", name: "Google (8.8.8.8)" },
  ],
};

function stubFetch(responses: Record<string, unknown>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const key = `${init?.method ?? "GET"} ${url}`;
      const fallback = url.includes("netz-dns") ? dns : netbox;
      return new Response(JSON.stringify(responses[key] ?? fallback), { status: 200 });
    }),
  );
  return calls;
}

describe("NetboxSettings", () => {
  it("speichert Resolver und Schalter des DNS-Abgleichs", async () => {
    const calls = stubFetch({});
    render(<NetboxSettings />);
    const panel = (await screen.findByRole("heading", { name: /DNS-Abgleich/ })).closest(
      "section",
    ) as HTMLElement;
    fireEvent.click(within(panel).getByRole("button", { name: "Google (8.8.8.8)" }));
    fireEvent.click(within(panel).getByRole("button", { name: "DNS-Abgleich speichern" }));
    expect(await screen.findByText("Der DNS-Abgleich ist gespeichert.")).toBeVisible();
    const put = calls.find((call) => call.init?.method === "PUT" && call.url.endsWith("/netz-dns"));
    expect(JSON.parse(String(put?.init?.body))).toEqual({
      enabled: true,
      resolver: "google",
      compare_ttl: true,
      internal_servers: [],
    });
  });

  it("zeigt den NetBox-Token nie und behält ihn beim Speichern", async () => {
    const calls = stubFetch({});
    render(<NetboxSettings />);
    expect(await screen.findByLabelText("Adresse von NetBox")).toHaveValue(
      "https://netbox.example.com",
    );
    expect(screen.getByLabelText("Neuer API-Token")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "NetBox speichern" }));
    expect(await screen.findByText("Die Anbindung an NetBox ist gespeichert.")).toBeVisible();
    const put = calls.find((call) => call.init?.method === "PUT" && call.url.endsWith("/netbox"));
    expect(JSON.parse(String(put?.init?.body))).toEqual({
      url: "https://netbox.example.com",
      view_id: null,
    });
  });

  it("führt zum Holen und übernimmt hier nichts mehr", async () => {
    stubFetch({});
    render(<NetboxSettings />);
    const link = await screen.findByRole("link", { name: "Import und Export" });
    expect(link).toHaveAttribute("href", "/bestand/import-export?reiter=import");
    expect(screen.queryByRole("button", { name: "Übernahme ansehen" })).toBeNull();
  });

  it("prüft die Verbindung und bietet danach die Views an", async () => {
    stubFetch({
      "POST /api/admin/settings/netbox/test": {
        version: "4.4.1",
        dns_plugin: "1.4.0",
        views: [{ id: 7, name: "extern" }],
        zones: 12,
        missing: ["Racks", "Kabel"],
      },
    });
    render(<NetboxSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Verbindung prüfen" }));
    expect(await screen.findByText(/NetBox 4.4.1/)).toBeVisible();
    expect(screen.getByText(/diese Listen nicht lesen: Racks, Kabel\./)).toBeVisible();
    expect(screen.getByRole("radio", { name: "extern" })).toBeInTheDocument();
  });

  it("speichert die internen DNS-Server und prüft sie", async () => {
    const calls = stubFetch({
      "GET /api/admin/settings/netz-dns": { ...dns, internal_servers: ["10.0.0.10"] },
      "PUT /api/admin/settings/netz-dns": {
        ...dns,
        internal_servers: ["10.0.0.10", "10.0.0.11"],
      },
      "POST /api/admin/settings/netz-dns/test-intern": {
        zone: "intern.example",
        servers: [{ server: "10.0.0.10", ok: true, message: "Antwortet für die Zone." }],
      },
    });
    render(<NetboxSettings />);
    expect(await screen.findByLabelText("Interner DNS-Server 1")).toHaveValue("10.0.0.10");
    fireEvent.change(screen.getByLabelText(/Interner DNS-Server 2/), {
      target: { value: " 10.0.0.11 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "DNS-Abgleich speichern" }));
    expect(await screen.findByText("Der DNS-Abgleich ist gespeichert.")).toBeVisible();
    const put = calls.find((call) => call.init?.method === "PUT" && call.url.endsWith("/netz-dns"));
    expect(JSON.parse(String(put?.init?.body)).internal_servers).toEqual([
      "10.0.0.10",
      "10.0.0.11",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "DNS-Server prüfen" }));
    expect(await screen.findByText(/10\.0\.0\.10: Antwortet für die Zone/)).toBeVisible();
  });
});
