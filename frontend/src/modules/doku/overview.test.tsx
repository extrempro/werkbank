import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DokuMenuContent } from "./DokuMenu";
import { DokuStartPage } from "./DokuOverviewPage";
import type { DokuOverview, TreePage, TreeSpace } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function page(id: string, title: string, parent: string | null = null): TreePage {
  return {
    id,
    parent_id: parent,
    title,
    icon: "",
    position: 1,
    own_rights: false,
    locked: false,
    can_edit: true,
  };
}

const SPACES: TreeSpace[] = [
  {
    id: 1,
    name: "IT-Betrieb",
    icon: "",
    description: "Netzwerk und Server",
    role: "edit",
    archived: false,
    pages: [
      page("a", "Netzwerk"),
      page("a1", "Firewall-Regeln", "a"),
      page("a2", "VLAN", "a"),
      page("b", "Server"),
      page("b1", "Patchtage", "b"),
    ],
  },
  {
    id: 2,
    name: "Altes Archiv",
    icon: "",
    description: "",
    role: "read",
    archived: true,
    pages: [page("c", "Alt")],
  },
];

const OVERVIEW: DokuOverview = {
  name: "Ina Beispiel",
  mentions: [
    {
      page_id: "a1",
      page_title: "Firewall-Regeln",
      by: "Max Muster",
      at: new Date().toISOString(),
    },
  ],
  open_threads: { count: 2, pages: ["Patchtage", "VLAN"] },
  open_tasks: { count: 3, pages: ["Firewall-Regeln"] },
  recent: [
    {
      id: "a1",
      title: "Firewall-Regeln",
      icon: "",
      path: "IT-Betrieb › Netzwerk",
      by: "Max Muster",
      at: new Date().toISOString(),
    },
  ],
  recent_total: 9,
  spaces: [{ id: 1, pages: 5, changed_at: new Date().toISOString() }],
};

function stub() {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      if (url === "/api/doku/tree") {
        return new Response(JSON.stringify(SPACES), { status: 200 });
      }
      if (url === "/api/doku/me") {
        return new Response(JSON.stringify({ is_admin: false, spaces: SPACES, vault_url: "" }), {
          status: 200,
        });
      }
      if (url.startsWith("/api/doku/overview")) {
        return new Response(JSON.stringify(OVERVIEW), { status: 200 });
      }
      return new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

describe("Doku: Übersicht", () => {
  it("zeigt Für dich, Zuletzt geändert und Arbeitsbereiche", async () => {
    const calls = stub();
    render(<DokuStartPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Übersicht" })).toBeInTheDocument();
    const forMe = screen.getByRole("region", { name: /Für dich/ });
    expect(
      within(forMe).getByRole("link", { name: "Max Muster hat dich erwähnt" }),
    ).toHaveAttribute("href", "/doku/seite/a1");
    expect(within(forMe).getByText(/2 offene Kommentare/)).toBeInTheDocument();
    expect(within(forMe).getByText(/3 offene Aufgaben/)).toBeInTheDocument();
    const recent = screen.getByRole("region", { name: "Zuletzt geändert" });
    expect(within(recent).getByText("IT-Betrieb › Netzwerk")).toBeInTheDocument();
    fireEvent.click(within(recent).getByRole("button", { name: "Von mir" }));
    await waitFor(() => expect(calls.some((url) => url.includes("changes=ich"))).toBe(true));
    fireEvent.click(within(recent).getByRole("button", { name: "Weitere Änderungen zeigen" }));
    await waitFor(() => expect(calls.some((url) => url.includes("limit=20"))).toBe(true));
    const spaces = screen.getByRole("region", { name: "Arbeitsbereiche" });
    expect(
      within(spaces).getByRole("heading", { level: 3, name: /IT-Betrieb/ }),
    ).toBeInTheDocument();
    expect(within(spaces).getByText("5 Seiten")).toBeInTheDocument();
    expect(within(spaces).queryByText("Altes Archiv")).toBeNull();
    fireEvent.click(within(spaces).getByRole("checkbox", { name: "Archivierte zeigen" }));
    expect(
      within(spaces).getByRole("heading", { level: 3, name: /Altes Archiv/ }),
    ).toBeInTheDocument();
  });
});

describe("Doku: Seitenbaum alles auf- und zuklappen", () => {
  it("klappt alles auf und zu, der Weg zur offenen Seite bleibt", async () => {
    stub();
    render(<DokuMenuContent pageId="a1" adminOpen={false} onNavigate={() => undefined} />);
    const open = await screen.findByRole("button", { name: "Alle aufklappen" });
    const close = screen.getByRole("button", { name: "Alle zuklappen" });
    expect(screen.queryByRole("link", { name: "Patchtage" })).toBeNull();
    fireEvent.click(open);
    expect(screen.getByRole("link", { name: "Patchtage" })).toBeInTheDocument();
    expect(open).toBeDisabled();
    fireEvent.click(close);
    expect(screen.queryByRole("link", { name: "Patchtage" })).toBeNull();
    // Weg zu „Firewall-Regeln“ bleibt offen
    expect(screen.getByRole("link", { name: "Firewall-Regeln" })).toBeInTheDocument();
    expect(close).toBeDisabled();
  });
});
