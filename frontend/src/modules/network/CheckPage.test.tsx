import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adoptSummary, type AdoptResult, type DnsOverview, type DnsRow } from "./checkApi";
import { CheckPage } from "./CheckPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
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

const adopted: AdoptResult = {
  added: 0,
  removed: 0,
  deactivated: 0,
  rechecked: 0,
  ttl: null,
  cname: null,
  recheck: true,
};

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
      can_adopt: true,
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

  it("übernimmt den öffentlichen Stand erst nach Bestätigung und lädt nach dem neuen Lauf nach", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls: string[] = [];
    let state: DnsRow["status"] = "abweichend";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          calls.push(url);
          state = "uebernommen";
          return new Response(JSON.stringify({ ...adopted, added: 1, removed: 1 }), {
            status: 200,
          });
        }
        const rows = [overview.rows[0], row("mail.example.com", state, { can_adopt: true })];
        return new Response(JSON.stringify({ ...overview, rows }), { status: 200 });
      }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "mail.example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Öffentlichen Stand übernehmen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(
      await screen.findByText(
        "Übernommen: 1 Wert neu, 1 Wert entfernt. Der Eintrag wird neu geprüft.",
      ),
    ).toBeVisible();
    expect(calls).toEqual(["/api/netz/abgleich/adopt"]);
    // Zählt nicht mehr als Problem, bis der neue Lauf fertig ist; dann verschwindet der Hinweis
    expect(await screen.findByText(/1 Eintrag ist übernommen und noch nicht/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Probleme · 0" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Alle · 2" }));
    expect(screen.getByText("wird neu geprüft")).toBeVisible();
    state = "ok";
    await act(() => vi.advanceTimersByTimeAsync(5100));
    await waitFor(() => expect(screen.queryByText(/noch nicht neu geprüft/)).toBeNull());
    expect(screen.getByRole("button", { name: "In Ordnung · 2" })).toBeVisible();
  });

  it("übernimmt eine abweichende TTL mit Vorschlag und lässt zu kleine Werte nicht zu", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          bodies.push(JSON.parse(String(init.body)));
          return new Response(JSON.stringify({ ...adopted, ttl: 86400, recheck: false }), {
            status: 200,
          });
        }
        const rows = [
          row("example.com", "abweichend", {
            can_adopt: true,
            missing: [],
            extra: [],
            public_ttl: 85012,
            zone_ttl: 3600,
            suggested_ttl: 86400,
          }),
        ];
        return new Response(JSON.stringify({ ...overview, rows }), { status: 200 });
      }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: example.com (A)" });
    const field = within(sheet).getByLabelText(/Neue TTL in Sekunden/);
    const button = within(sheet).getByRole("button", { name: "Öffentlichen Stand übernehmen" });
    expect(field).toHaveValue(86400);
    // Weicht der Vorschlag vom gemessenen Wert ab, steht dabei, warum
    expect(field).toHaveAccessibleDescription(
      /85012 ist vermutlich nur die Restzeit .* Wert vorgeschlagen: 86400\./,
    );
    fireEvent.change(field, { target: { value: "3600" } });
    expect(within(sheet).getByText("Gib eine ganze Zahl ab 85012 an.")).toBeVisible();
    expect(button).toBeDisabled();
    fireEvent.change(field, { target: { value: "86400" } });
    fireEvent.click(button);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Die TTL dieser Einträge wird 86400 Sekunden.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(
      await screen.findByText(/^Übernommen: TTL jetzt 86400 s\. Der Abgleich ist ausgeschaltet/),
    ).toBeVisible();
    expect(bodies).toEqual([{ key: "example.com|A", ttl: 86400 }]);
  });

  it("füllt die TTL auch, wenn der neue Lauf erst bei offenem Blatt kommt", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fresh = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const rows = [
          row("mail.example.com", fresh ? "ok" : "uebernommen"),
          row("example.com", "abweichend", {
            missing: [],
            extra: [],
            can_adopt: true,
            ...(fresh ? { public_ttl: 85012, zone_ttl: 3600, suggested_ttl: 86400 } : {}),
          }),
        ];
        return new Response(JSON.stringify({ ...overview, rows }), { status: 200 });
      }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: example.com (A)" });
    fresh = true;
    await act(() => vi.advanceTimersByTimeAsync(5100));
    expect(await within(sheet).findByLabelText(/Neue TTL in Sekunden/)).toHaveValue(86400);
    expect(
      within(sheet).getByRole("button", { name: "Öffentlichen Stand übernehmen" }),
    ).toBeEnabled();
  });

  it("nimmt nach dem Sprung zum nächsten Eintrag nichts mit und folgt dort dem neuen Lauf", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const bodies: unknown[] = [];
    let state: DnsRow["status"] = "abweichend";
    let next = { public_ttl: 80001, zone_ttl: 3600, suggested_ttl: 86400 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          bodies.push(JSON.parse(String(init.body)));
          state = "uebernommen";
          return new Response(JSON.stringify({ ...adopted, ttl: 90000 }), { status: 200 });
        }
        const ttlOnly = { can_adopt: true, missing: [], extra: [] };
        const rows = [
          row("a.example.com", state, {
            ...ttlOnly,
            public_ttl: 85012,
            zone_ttl: 3600,
            suggested_ttl: 86400,
          }),
          row("b.example.com", "abweichend", {
            ...ttlOnly,
            ...next,
            notes: [`TTL öffentlich ${next.public_ttl} s, in der Zone 3600 s.`],
          }),
        ];
        return new Response(JSON.stringify({ ...overview, rows }), { status: 200 });
      }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "a.example.com" }));
    const first = screen.getByRole("dialog", { name: "DNS-Eintrag: a.example.com (A)" });
    fireEvent.change(within(first).getByLabelText(/Neue TTL in Sekunden/), {
      target: { value: "90000" },
    });
    fireEvent.click(within(first).getByRole("button", { name: "Öffentlichen Stand übernehmen" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Übernehmen" }),
    );
    const second = await screen.findByRole("dialog", { name: "DNS-Eintrag: b.example.com (A)" });
    expect(within(second).getByLabelText(/Neue TTL in Sekunden/)).toHaveValue(86400);
    // Das Übernehmen hat einen neuen Lauf ausgelöst: Hinweis und Feld zeigen beide dessen Stand
    next = { public_ttl: 6912, zone_ttl: 3600, suggested_ttl: 7200 };
    await act(() => vi.advanceTimersByTimeAsync(5100));
    expect(await within(second).findByText(/TTL öffentlich 6912 s/)).toBeVisible();
    expect(within(second).getByLabelText(/Neue TTL in Sekunden/)).toHaveValue(7200);
    expect(bodies).toEqual([{ key: "a.example.com|A", ttl: 90000 }]);
  });

  it("nennt in der Rückmeldung nur, was sich geändert hat", () => {
    expect(adoptSummary(adopted)).toBe(
      "In der Zone stand schon alles so wie im DNS. Der Eintrag wird neu geprüft.",
    );
    expect(
      adoptSummary({ ...adopted, deactivated: 1, rechecked: 2, cname: "ziel.example.net." }),
    ).toBe(
      "Übernommen: 1 Eintrag jetzt nicht aktiv, CNAME auf ziel.example.net. eingetragen, „Im Abgleich prüfen“ bei 2 Einträgen wieder eingeschaltet. Der Eintrag wird neu geprüft.",
    );
  });

  it("bietet das Übernehmen nicht an, wenn der Server einen Grund nennt", async () => {
    stubFetch({
      ...overview,
      rows: [
        row("mail.example.com", "abweichend", {
          can_adopt: false,
          adopt_blocked: "Starte zuerst „Jetzt prüfen“.",
        }),
      ],
    });
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "mail.example.com" }));
    const sheet = screen.getByRole("dialog", { name: "DNS-Eintrag: mail.example.com (A)" });
    expect(within(sheet).getByText("Starte zuerst „Jetzt prüfen“.")).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: /übernehmen/ })).toBeNull();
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
          can_adopt: false,
          adopt_blocked: "Hier gibt es nichts zu übernehmen: nur der zweite antwortet anders.",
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
    // Soll und erster Server sind gleich: Übernehmen würde nichts ändern
    expect(within(sheet).getByText(/nur der zweite antwortet anders/)).toBeVisible();
    expect(
      within(sheet).queryByRole("button", { name: "Stand der DNS-Server übernehmen" }),
    ).toBeNull();
  });
});
