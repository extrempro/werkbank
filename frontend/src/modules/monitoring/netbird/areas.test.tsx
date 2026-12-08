import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AreaChoices } from "../AreaPicker";
import { NetbirdAreasPage } from "./NetbirdAreasPage";
import { NetbirdPeersPage } from "./NetbirdPages";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

function stub(routes: Record<string, unknown>) {
  const calls: { method: string; url: string; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: String(init?.body ?? "") });
      const key = Object.keys(routes)
        .filter((prefix) => `${method} ${url}`.startsWith(prefix))
        .sort((a, b) => b.length - a.length)[0];
      if (!key) {
        return new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
      }
      return new Response(JSON.stringify(routes[key]), { status: 200 });
    }),
  );
  return calls;
}

const base = {
  configured: true,
  data_at: "2026-12-07T10:00:00Z",
  last_run_at: "2026-12-07T10:00:00Z",
  last_ok: true,
  error: null,
  notes: [],
  dashboard_url: "https://netbird.example.com",
};

const me: AreaChoices = {
  legacy: false,
  admin: false,
  others: true,
  areas: [
    { id: 1, name: "IT", role: "lesen", own: true },
    { id: 2, name: "Haustechnik", role: "lesen", own: false },
  ],
};

describe("NetBird-Bereiche", () => {
  it("zeigt Peers eines fremden Bereichs nur mit Namen", async () => {
    window.history.replaceState(null, "", "/monitoring/netbird/peers?bereich=2");
    const calls = stub({
      "GET /api/monitoring/netbird/areas/me": me,
      "GET /api/monitoring/netbird/peers": {
        ...base,
        names_only: true,
        foreign: true,
        scoped: true,
        rows: [{ name: "nb-peer-19" }, { name: "nb-peer-23" }],
        total: 2,
        counts: {},
        groups: [],
        families: [],
        approval_known: false,
        can_export: false,
      },
    });
    render(<NetbirdPeersPage />);
    const list = await screen.findByRole("region", { name: "Peers im Bereich" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["nb-peer-19", "nb-peer-23"]);
    expect(screen.getByText(/eines anderen Teams, nur lesend/)).toHaveTextContent(
      "Peers stehen dort nur mit Namen.",
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    await waitFor(() =>
      expect(calls.some((call) => call.url.includes("peers?bereich=2"))).toBe(true),
    );
  });

  it("legt einen Bereich mit Gruppe und Freigabe „Bestätigen“ an", async () => {
    const admin = {
      areas: [],
      groups: [{ id: "g-it", name: "grp-beispiel-it", peers: 1, areas: [] }],
      unassigned: [],
      people: [{ id: "u-1", oid: "oid-1", name: "Ina Beispiel" }],
      profiles: [],
    };
    const calls = stub({ "GET /api/monitoring/netbird/areas": admin, "POST ": admin });
    render(<NetbirdAreasPage />);
    expect(await screen.findByText(/Noch keine Bereiche/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Bereich anlegen" }));
    const form = screen.getByRole("region", { name: "Neuer Bereich" });
    expect(within(form).queryByRole("checkbox", { name: /Bei neuen Warnungen/ })).toBeNull();
    fireEvent.change(within(form).getByRole("textbox", { name: /Name/ }), {
      target: { value: "IT" },
    });
    const groups = within(form).getByRole("combobox", { name: "Gruppe hinzufügen" });
    fireEvent.focus(groups);
    fireEvent.change(groups, { target: { value: "grp" } });
    fireEvent.click(await screen.findByRole("option", { name: /grp-beispiel-it/ }));
    const target = within(form).getByRole("combobox", { name: "Person oder Profil hinzufügen" });
    fireEvent.focus(target);
    fireEvent.change(target, { target: { value: "Ina" } });
    fireEvent.click(await screen.findByRole("option", { name: /Ina Beispiel/ }));
    fireEvent.change(within(form).getByRole("combobox", { name: "Recht für Ina Beispiel" }), {
      target: { value: "bestaetigen" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Bereich anlegen" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const post = calls.find((call) => call.method === "POST")!;
    expect(post.url).toBe("/api/monitoring/netbird/areas");
    expect(JSON.parse(post.body)).toEqual({
      name: "IT",
      all_groups: false,
      groups: [{ id: "g-it" }],
      prefixes: [],
      policy_prefixes: [],
      grants: [{ user_id: "u-1", profile_id: null, role: "bestaetigen", others: false }],
    });
  });

  it("legt einen Bereich nur über Präfixe an", async () => {
    const admin = {
      areas: [],
      groups: [
        { id: "g-v1", name: "grp-vertrieb-nord", peers: 2, areas: [] },
        { id: "g-v2", name: "GRP-Vertrieb-Süd", peers: 1, areas: [] },
        { id: "g-it", name: "grp-it", peers: 1, areas: [] },
      ],
      unassigned: [],
      policies: [
        { id: "p-1", name: "pol-vertrieb-web" },
        { id: "p-2", name: "POL-Vertrieb-VPN" },
        { id: "p-3", name: "pol-it-admin" },
      ],
      people: [],
      profiles: [],
    };
    const calls = stub({ "GET /api/monitoring/netbird/areas": admin, "POST ": admin });
    render(<NetbirdAreasPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Bereich anlegen" }));
    const form = screen.getByRole("region", { name: "Neuer Bereich" });
    expect(within(form).getByText(/überwacht die Werkbank auch auf Änderungen/)).toBeVisible();
    fireEvent.change(within(form).getByRole("textbox", { name: /Name/ }), {
      target: { value: "Vertrieb" },
    });
    const prefix = within(form).getByRole("textbox", { name: /Präfix hinzufügen/ });
    fireEvent.change(prefix, { target: { value: "grp-vertrieb-" } });
    fireEvent.click(within(form).getByRole("button", { name: "Hinzufügen – Präfix für Gruppen" }));
    fireEvent.change(prefix, { target: { value: "grp-labor-" } });
    expect(
      within(form).getByText(/Trifft heute keine Gruppe; künftige mit diesem Anfang/),
    ).toBeVisible();
    fireEvent.keyDown(prefix, { key: "Enter" });
    expect(within(form).getByText("Die Präfixe treffen heute 2 Gruppen:")).toBeVisible();
    fireEvent.click(within(form).getByRole("button", { name: "Präfix grp-labor- entfernen" }));
    // Policies über den Namen
    const policies = within(form).getByRole("group", { name: "Policies" });
    const policyPrefix = within(policies).getByRole("textbox", { name: /Präfix für Policies/ });
    fireEvent.change(policyPrefix, { target: { value: "pol-vertrieb-" } });
    expect(within(policies).getByText("Trifft heute 2 Policies.")).toBeVisible();
    fireEvent.click(
      within(policies).getByRole("button", { name: "Hinzufügen – Präfix für Policies" }),
    );
    expect(within(policies).getByText("Die Präfixe treffen heute 2 Policies:")).toBeVisible();
    fireEvent.click(within(form).getByRole("button", { name: "Bereich anlegen" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const post = calls.find((call) => call.method === "POST")!;
    expect(JSON.parse(post.body)).toMatchObject({
      name: "Vertrieb",
      groups: [],
      prefixes: ["grp-vertrieb-"],
      policy_prefixes: ["pol-vertrieb-"],
    });
  });
});
