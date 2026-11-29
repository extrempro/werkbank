import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatchupPage } from "./CatchupPage";

const DATA = {
  period: "besuch",
  since: "2026-11-27T16:42:00Z",
  total: 4,
  modules: [
    { module: "IT-Budget", total: 3, needs_you: 3, important: 0 },
    { module: "Dokumentation", total: 1, needs_you: 0, important: 0 },
  ],
  levels: [
    {
      level: "braucht_dich",
      label: "Braucht dich",
      count: 3,
      entries: [
        {
          kind: "budget.rechnung_pruefen",
          module: "IT-Budget",
          label: "Rechnung wartet auf Prüfung",
          count: 3,
          at: "2026-11-29T08:00:00Z",
          items: [
            {
              title: "Rechnung R-1",
              link: "/budget/rechnungen",
              at: "2026-11-29T08:00:00Z",
              read: false,
            },
            {
              title: "Rechnung R-2",
              link: "https://example.com/x",
              at: "2026-11-28T08:00:00Z",
              read: true,
            },
          ],
        },
      ],
    },
    { level: "wichtig", label: "Wichtig", count: 0, entries: [] },
    {
      level: "info",
      label: "Zur Info",
      count: 1,
      entries: [
        {
          kind: "doku.geaendert",
          module: "Dokumentation",
          label: "Seiten, die andere geändert haben",
          count: 1,
          at: "2026-11-28T10:00:00Z",
          items: [
            { title: "Drucker", link: "/doku/seite/abc", at: "2026-11-28T10:00:00Z", read: true },
          ],
        },
      ],
    },
  ],
};

let calls: { url: string; method: string; body: string }[] = [];

beforeEach(() => {
  calls = [];
  window.history.pushState(null, "", "/was-ist-passiert");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: String(init?.body ?? "") });
      if (url.startsWith("/api/catchup/seen")) {
        return new Response(JSON.stringify({ since: "2026-11-29T12:00:00Z" }), { status: 200 });
      }
      if (url.startsWith("/api/catchup/period")) {
        return new Response(init?.body as string, { status: 200 });
      }
      const period = new URL(url, "http://x").searchParams.get("period");
      return new Response(JSON.stringify({ ...DATA, period: period ?? "besuch" }), { status: 200 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CatchupPage", () => {
  it("zeigt Gruppen nach Relevanz, bündelt und führt nie aus der Werkbank", async () => {
    render(<CatchupPage />);
    const need = await screen.findByRole("region", { name: /Braucht dich/ });
    expect(within(need).getByText("Rechnung wartet auf Prüfung")).toBeVisible();
    expect(within(need).getByRole("link", { name: /Rechnung R-1/ })).toHaveTextContent(
      "Ungelesen:",
    );
    expect(within(need).getByRole("link", { name: /Rechnung R-2/ })).toHaveAttribute(
      "href",
      "/benachrichtigungen",
    );
    expect(within(need).getByText(/1 weiterer unter/)).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Wichtig" })).getByText("Nichts Wichtiges."),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: /Zur Info/ })).getByRole("link", {
        name: "Drucker",
      }),
    ).toHaveAttribute("href", "/doku/seite/abc");
    expect(screen.getByText(/4 Neuigkeiten · nur, was du sehen darfst/)).toBeVisible();
  });

  it("merkt den Zeitraum und setzt mit „Alles gesehen“ zurück", async () => {
    render(<CatchupPage />);
    await screen.findByRole("region", { name: /Braucht dich/ });
    fireEvent.click(screen.getAllByRole("button", { name: "7 Tage" })[0] as HTMLElement);
    await waitFor(() =>
      expect(calls.some((c) => c.url === "/api/catchup/period" && c.body.includes("7d"))).toBe(
        true,
      ),
    );
    expect(calls.some((c) => c.url.includes("period=7d"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Alles gesehen" }));
    expect(await screen.findByText(/Alles gesehen\. „Seit letztem Besuch“/)).toBeVisible();
    expect(calls.some((c) => c.url === "/api/catchup/seen" && c.method === "POST")).toBe(true);
  });

  it("filtert nach Bereich über die Adresszeile", async () => {
    render(<CatchupPage />);
    await screen.findByRole("region", { name: /Braucht dich/ });
    fireEvent.change(screen.getAllByRole("combobox", { name: "Bereich" })[0] as HTMLElement, {
      target: { value: "IT-Budget" },
    });
    await waitFor(() => expect(calls.some((c) => c.url.includes("bereich=IT-Budget"))).toBe(true));
    expect(window.location.search).toBe("?bereich=IT-Budget");
  });
});
