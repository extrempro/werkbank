import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DnsOverview, DnsRow } from "./api";
import { DnsCheckPage } from "./DnsCheckPage";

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
    netbox: ["192.0.2.5"],
    inactive: [],
    public: status === "ok" ? ["192.0.2.5"] : ["192.0.2.6"],
    missing: status === "ok" ? [] : ["192.0.2.5"],
    extra: status === "ok" ? [] : ["192.0.2.6"],
    notes: [],
    netbox_url: null,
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
      netbox_url: "https://netbox.example.com/x/1",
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

describe("DnsCheckPage", () => {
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
    render(<DnsCheckPage isAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "mail.example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    fireEvent.change(within(sheet).getByLabelText(/Grund/), { target: { value: "Umzug geplant" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "So lassen" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "So lassen" }));
    expect(await screen.findByText("Der Eintrag ist bewusst so gelassen.")).toBeVisible();
    expect(calls[0]).toEqual({
      url: "/api/monitoring/dns/accept",
      body: { key: "mail.example.com|A", reason: "Umzug geplant" },
    });
    // Kein weiteres Problem: das Blatt schließt, der Eintrag steht nur noch unter „Bewusst so gelassen“
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByText("Keine Probleme: Alle Einträge aus NetBox stehen öffentlich so im DNS."),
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
    expect(calls[1]?.url).toBe("/api/monitoring/dns/reopen");
  });

  it("zeigt Probleme mit Werten, Hinweisen und Link nach NetBox", async () => {
    stubFetch(overview);
    render(<DnsCheckPage isAdmin={false} />);
    expect(await screen.findByText("mail.example.com")).toBeVisible();
    expect(screen.queryByText("www.example.com")).toBeNull();
    expect(screen.getByText("neu")).toBeVisible();
    expect(screen.getByText("kunde.example.com")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Jetzt prüfen" })).toBeNull();
    // Die Zeile öffnet das Prüfblatt mit NetBox gegen öffentlich und dem Weg nach NetBox
    fireEvent.click(screen.getByRole("button", { name: "mail.example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    expect(window.location.search).toBe("?auswahl=mail.example.com%7CA");
    expect(within(sheet).getByRole("region", { name: "NetBox" })).toHaveTextContent("192.0.2.5");
    expect(within(sheet).getByRole("region", { name: "Öffentlich" })).toHaveTextContent(
      "192.0.2.6",
    );
    expect(within(sheet).getByRole("link", { name: /In NetBox öffnen/ })).toHaveAttribute(
      "href",
      "https://netbox.example.com/x/1",
    );
    // Ohne Admin-Recht kein „Bewusst so lassen“
    expect(within(sheet).queryByRole("button", { name: "So lassen" })).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Detail schließen" }));

    fireEvent.click(screen.getByRole("button", { name: "Alle · 2" }));
    expect(screen.getByText("www.example.com")).toBeVisible();
  });

  it("filtert über die Kacheln und die Filter nach Status", async () => {
    stubFetch(overview);
    render(<DnsCheckPage isAdmin={false} />);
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

  it("öffnet aus der Benachrichtigung die neuen Probleme und lässt Admins vorziehen", async () => {
    window.history.replaceState(null, "", "/monitoring/dns?ansicht=neu");
    stubFetch(overview);
    render(<DnsCheckPage isAdmin />);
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
    render(<DnsCheckPage isAdmin={false} />);
    expect(await screen.findByText(/nicht eingerichtet oder ausgeschaltet/)).toBeVisible();
  });
});
