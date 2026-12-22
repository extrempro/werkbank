import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DnsOverview, DnsRow } from "./checkApi";
import { CheckPage } from "./CheckPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function row(fqdn: string, status: DnsRow["status"], extra: Partial<DnsRow> = {}): DnsRow {
  return {
    key: `${fqdn}|A`,
    fqdn,
    type: "A",
    zone: "example.com",
    status,
    new: false,
    expected: ["192.0.2.5"],
    inactive: [],
    public: status === "ok" ? ["192.0.2.5"] : ["192.0.2.6"],
    missing: status === "ok" ? [] : ["192.0.2.5"],
    extra: status === "ok" ? [] : ["192.0.2.6"],
    notes: [],
    link: null,
    ...extra,
  };
}

const run = {
  id: 2,
  started_at: "2026-11-16T08:00:00Z",
  finished_at: "2026-11-16T08:01:00Z",
  status: "ok" as const,
  error: null,
  zones: 1,
  records: 2,
  queries: 2,
  counts: { ok: 1, abweichend: 1 },
  delegations: ["kunde.example.com"],
  skipped_types: { HINFO: 1 },
};

const overview: DnsOverview = {
  enabled: true,
  interval_hours: 4,
  last_run: run,
  result_run: run,
  next_run_at: "2026-11-16T12:00:00Z",
  rows: [
    row("www.example.com", "ok"),
    row("mail.example.com", "abweichend", {
      new: true,
      link: "/bestand/netz/dns/1?auswahl=4",
    }),
  ],
  history: [
    { started_at: "2026-11-15T08:00:00Z", status: "ok", counts: { ok: 2 } },
    { started_at: "2026-11-16T08:00:00Z", status: "ok", counts: { ok: 1, abweichend: 1 } },
  ],
};

function stubFetch(body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  );
}

describe("CheckPage", () => {
  it("lässt eine Abweichung mit Grund bewusst so und zeigt sie im eigenen Filter", async () => {
    const calls: { url: string; body: unknown }[] = [];
    let accepted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          calls.push({ url, body: JSON.parse(String(init.body)) });
          accepted = url.endsWith("/accept");
          return new Response(JSON.stringify({ accepted }), { status: 200 });
        }
        const rows = overview.rows.map((item) =>
          item.status !== "ok" && accepted
            ? {
                ...item,
                accepted: true,
                accepted_reason: "Umzug geplant",
                accepted_by: "Ina Beispiel",
              }
            : item,
        );
        return new Response(JSON.stringify({ ...overview, rows }), { status: 200 });
      }),
    );
    render(<CheckPage canEdit isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "mail.example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    fireEvent.change(within(sheet).getByLabelText(/Grund/), { target: { value: "Umzug geplant" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "So lassen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "So lassen" }));
    expect(await screen.findByText("Der Eintrag ist bewusst so gelassen.")).toBeVisible();
    expect(calls[0]).toEqual({
      url: "/api/netz/abgleich/accept",
      body: { key: "mail.example.com|A", reason: "Umzug geplant" },
    });
    // Kein weiteres Problem: das Blatt schließt, der Eintrag steht nur noch unter „Bewusst so gelassen“
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByText("Keine Probleme: Alle eingetragenen Einträge stehen so im DNS."),
      ).toBeVisible(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Bewusst so gelassen · 1" }));
    fireEvent.click(screen.getByRole("button", { name: "mail.example.com" }));
    const kept = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    expect(within(kept).getByRole("region", { name: "Bewusst so gelassen" })).toHaveTextContent(
      "Umzug geplant",
    );
    fireEvent.click(within(kept).getByRole("button", { name: "Wieder öffnen" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Wieder öffnen" }),
    );
    expect(await screen.findByText("Der Eintrag ist wieder offen.")).toBeVisible();
    expect(calls[1]?.url).toBe("/api/netz/abgleich/reopen");
  });

  it("zeigt Probleme mit Werten, Hinweisen und Link zum Eintrag", async () => {
    stubFetch(overview);
    render(<CheckPage canEdit={false} isAdmin={false} />);
    expect(await screen.findByText("mail.example.com")).toBeVisible();
    expect(screen.queryByText("www.example.com")).toBeNull();
    expect(screen.getByText("neu")).toBeVisible();
    expect(screen.getByText("kunde.example.com")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Jetzt prüfen" })).toBeNull();
    // Die Zeile öffnet das Prüfblatt mit Soll gegen öffentlich und dem Weg zum Eintrag
    fireEvent.click(screen.getByRole("button", { name: "mail.example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    expect(window.location.search).toBe("?auswahl=mail.example.com%7CA");
    expect(within(sheet).getByRole("region", { name: "Soll (Werkbank)" })).toHaveTextContent(
      "192.0.2.5",
    );
    expect(within(sheet).getByRole("region", { name: "Öffentlich" })).toHaveTextContent(
      "192.0.2.6",
    );
    expect(within(sheet).getByRole("link", { name: "Zum Eintrag in der Zone" })).toHaveAttribute(
      "href",
      "/bestand/netz/dns/1?auswahl=4",
    );
    // Ohne „Pflegen“ weder „Bewusst so lassen“ noch Übernehmen
    expect(within(sheet).queryByRole("button", { name: "So lassen" })).toBeNull();
    expect(
      within(sheet).queryByRole("button", { name: "Öffentlichen Stand übernehmen" }),
    ).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Detail schließen" }));

    fireEvent.click(screen.getByRole("button", { name: "Alle · 2" }));
    expect(screen.getByText("www.example.com")).toBeVisible();
  });

  it("filtert über die Kacheln und die Filter nach Status", async () => {
    stubFetch(overview);
    render(<CheckPage canEdit={false} isAdmin={false} />);
    const ok = await screen.findByRole("button", { name: /^In Ordnung 1$/ });
    fireEvent.click(ok);
    expect(ok).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "In Ordnung · 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("www.example.com")).toBeVisible();
    expect(screen.queryByText("mail.example.com")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Abweichend · 1" }));
    expect(screen.getByText("mail.example.com")).toBeVisible();
    expect(screen.queryByText("www.example.com")).toBeNull();
    expect(screen.getByRole("button", { name: /^Abweichend 1$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Fehler · 0" }));
    expect(screen.getByText("Keine Einträge für diese Auswahl.")).toBeVisible();
    // Zone als Überschrift über ihrer Tabelle
    fireEvent.click(screen.getByRole("button", { name: /^Geprüft 2/ }));
    expect(screen.getByRole("heading", { level: 3, name: "example.com 2 Einträge" })).toBeVisible();
  });

  it("öffnet aus der Benachrichtigung die neuen Probleme und lässt Pflegende vorziehen", async () => {
    window.history.replaceState(null, "", "/bestand/netz/abgleich?ansicht=neu");
    stubFetch(overview);
    render(<CheckPage canEdit isAdmin />);
    expect(await screen.findByRole("button", { name: "Neu · 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Neu seit dem letzten Lauf 1$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Jetzt prüfen" })).toBeVisible();
  });

  it("weist darauf hin, wenn der Abgleich nicht eingerichtet ist", async () => {
    stubFetch({
      ...overview,
      enabled: false,
      last_run: null,
      result_run: null,
      rows: [],
      history: [],
    });
    render(<CheckPage canEdit={false} isAdmin={false} />);
    expect(await screen.findByText(/Der Abgleich ist ausgeschaltet/)).toBeVisible();
  });

  it("übernimmt den öffentlichen Stand erst nach Bestätigung", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          calls.push(url);
          return new Response(JSON.stringify({ added: 1, removed: 1, deactivated: 0 }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify(overview), { status: 200 });
      }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "mail.example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Öffentlichen Stand übernehmen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(await screen.findByText("Der öffentliche Stand ist übernommen.")).toBeVisible();
    expect(calls).toEqual(["/api/netz/abgleich/adopt"]);
  });

  it("zeigt bei internen Zonen die DNS-Server und den zweiten Server", async () => {
    stubFetch({
      ...overview,
      rows: [
        row("neu.intern.example", "abweichend", {
          zone: "intern.example",
          source: "intern",
          public: ["10.0.0.20"],
          expected: ["10.0.0.20"],
          missing: [],
          extra: [],
          second: [],
          notes: ["Die DNS-Server antworten unterschiedlich: 10.0.0.10 und 10.0.0.11."],
        }),
      ],
    });
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "neu.intern.example" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: neu.intern.example (A)" });
    expect(within(sheet).getByRole("region", { name: "DNS-Server (intern)" })).toHaveTextContent(
      "Zweiter Server: kein Eintrag",
    );
    expect(
      within(sheet).getByRole("button", { name: "Stand der DNS-Server übernehmen" }),
    ).toBeVisible();
  });
});
