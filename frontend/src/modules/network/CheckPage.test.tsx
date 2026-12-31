import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdoptResult, DnsOverview, DnsRow } from "./checkApi";
import { PageTabsContext } from "../../components/PageTabs";
import { CheckPage } from "./CheckPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

function row(fqdn: string, status: DnsRow["status"], extra: Partial<DnsRow> = {}): DnsRow {
  const fine = status === "ok" || status === "uebernommen";
  return {
    key: `${fqdn}|A`,
    fqdn,
    type: "A",
    zone: "example.com",
    status,
    new: false,
    expected: ["192.0.2.5"],
    inactive: [],
    public: fine ? ["192.0.2.5"] : ["192.0.2.6"],
    missing: fine ? [] : ["192.0.2.5"],
    extra: fine ? [] : ["192.0.2.6"],
    notes: [],
    link: null,
    can_adopt: status === "abweichend" || status === "fehlt",
    stamp: `stand-${fqdn}`,
    ...extra,
  };
}

const guessed = {
  missing: [],
  extra: [],
  public: ["192.0.2.5"],
  public_ttl: 85012,
  zone_ttl: 3600,
  suggested_ttl: 86400,
};
const exact = { ...guessed, public_ttl: 300, suggested_ttl: 300, ttl_server: "ns1.example.net" };

const adopted: AdoptResult = {
  added: 1,
  removed: 1,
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
    row("mail.example.com", "abweichend", { new: true, link: "/bestand/netz/dns/1?auswahl=4" }),
  ],
  decided: [],
  history: [
    { started_at: "2026-11-15T08:00:00Z", status: "ok", counts: { ok: 2 } },
    { started_at: "2026-11-16T08:00:00Z", status: "ok", counts: { ok: 1, abweichend: 1 } },
  ],
};

interface Call {
  url: string;
  body: unknown;
}

/** Antwortet auf GET mit dem Stand und auf POST mit `answer`; merkt sich die Aufrufe. */
function server(state: () => Partial<DnsOverview>, answer: (call: Call) => unknown = () => ({})) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") {
        return new Response(JSON.stringify({ ...overview, ...state() }), { status: 200 });
      }
      const call = { url, body: init.body ? JSON.parse(String(init.body)) : null };
      calls.push(call);
      const result = answer(call);
      return result instanceof Response
        ? result
        : new Response(JSON.stringify(result), { status: 200 });
    }),
  );
  return calls;
}

const openRow = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.getByRole("dialog", { name: `DNS-Eintrag: ${name} (A)` });
};
const choose = (dialog: HTMLElement, name: RegExp) =>
  fireEvent.click(within(dialog).getByRole("radio", { name }));

/** Bis die Seite das nächste Mal nachgesehen hat; der Zeitgeber dafür entsteht erst nach dem
    Neuzeichnen, darum mehrmals vorspulen */
async function lookAgain(check: () => void) {
  for (let round = 0; round < 5; round += 1) {
    await act(() => vi.advanceTimersByTimeAsync(5100));
    try {
      check();
      return;
    } catch {
      // noch nicht da
    }
  }
  check();
}

describe("CheckPage", () => {
  it("zeigt beide Seiten in der Liste und im Fenster, ohne Pflegerecht nur zum Lesen", async () => {
    server(() => ({}));
    render(<CheckPage canEdit={false} isAdmin={false} />);
    const line = (await screen.findByText("mail.example.com")).closest("tr")!;
    expect(line).toHaveTextContent("192.0.2.5 (nur in der Zone)");
    expect(line).toHaveTextContent("192.0.2.6 (nur im DNS)");
    expect(within(line).getByText("Andere Werte")).toBeVisible();
    expect(screen.queryByText("www.example.com")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Jetzt prüfen" })).toBeNull();
    expect(screen.getByText("kunde.example.com")).toBeInTheDocument();

    const dialog = await openRow("mail.example.com");
    expect(window.location.search).toBe("?auswahl=mail.example.com%7CA");
    const table = within(dialog).getByRole("table", { name: "Vergleich" });
    expect(within(table).getByRole("columnheader", { name: "Öffentlich" })).toBeInTheDocument();
    expect(within(table).getByText("fällt weg")).toBeVisible();
    expect(within(table).getByText("kommt dazu")).toBeVisible();
    expect(within(dialog).getByRole("link", { name: "example.com" })).toHaveAttribute(
      "href",
      "/bestand/netz/dns/1?auswahl=4",
    );
    expect(within(dialog).queryByRole("radio")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Fenster schließen" }));
    fireEvent.click(screen.getByRole("button", { name: "Alle · 2" }));
    expect(screen.getByText("www.example.com")).toBeVisible();
    expect(window.location.search).toBe("?ansicht=alle");
  });

  it("bleibt nach dem Übernehmen stehen, zeigt das Ergebnis und geht mit einem Knopf weiter", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let first: DnsRow["status"] = "abweichend";
    const calls = server(
      () => ({ rows: [row("a.example.com", first), row("b.example.com", "abweichend", exact)] }),
      () => {
        first = "uebernommen";
        return adopted;
      },
    );
    render(<CheckPage canEdit isAdmin={false} />);
    const dialog = await openRow("a.example.com");
    // Ohne Wahl gibt es keinen Knopf zum Übernehmen
    expect(within(dialog).queryByRole("button", { name: "In die Zone übernehmen" })).toBeNull();
    choose(dialog, /Der öffentliche Stand gilt/);
    fireEvent.click(within(dialog).getByRole("button", { name: "In die Zone übernehmen" }));
    const done = await screen.findByText("Übernommen: 1 Wert neu, 1 Wert entfernt.");
    expect(done).toBeVisible();
    expect(calls).toEqual([
      {
        url: "/api/netz/abgleich/adopt",
        body: { key: "a.example.com|A", stamp: "stand-a.example.com", ttl: null },
      },
    ]);
    // Derselbe Eintrag, weiter mit dem Vergleich von vorher
    const same = screen.getByRole("dialog", { name: "DNS-Eintrag: a.example.com (A)" });
    expect(await within(same).findByText("übernommen, wird geprüft")).toBeVisible();
    expect(within(same).getByText("fällt weg")).toBeVisible();
    first = "ok";
    await lookAgain(() => expect(within(same).getByText("geprüft, stimmt")).toBeVisible());
    const go = within(same).getByRole("button", { name: "Weiter zu b.example.com A" });
    expect(go).toHaveFocus();
    fireEvent.click(go);
    // Keine Rückfrage, und der nächste beginnt ohne Vorauswahl
    const next = await screen.findByRole("dialog", { name: "DNS-Eintrag: b.example.com (A)" });
    expect(within(next).getByText("Wähl zuerst, was gelten soll.")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("fragt bei genauer TTL nichts ab und nennt den Nameserver", async () => {
    const calls = server(
      () => ({ rows: [row("a.example.com", "abweichend", exact)] }),
      () => ({ ...adopted, added: 0, removed: 0, ttl: 300, recheck: false }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    expect(await screen.findByText("Die TTL in der Zone ist zu hoch.")).toBeVisible();
    expect(screen.queryByText("geschätzt")).toBeNull();
    const dialog = await openRow("a.example.com");
    choose(dialog, /Der öffentliche Stand gilt/);
    expect(within(dialog).getByText("ns1.example.net")).toBeVisible();
    expect(within(dialog).queryByLabelText(/Neue TTL/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "In die Zone übernehmen" }));
    expect(await screen.findByText("Übernommen: TTL jetzt 300 s.")).toBeVisible();
    expect(screen.getByText(/Der Abgleich ist ausgeschaltet\. Geprüft wird erst/)).toBeVisible();
    expect(screen.getByText("Das war der letzte offene Eintrag dieser Liste.")).toBeVisible();
    expect(calls[0]?.body).toMatchObject({ ttl: 300 });
  });

  it("schlägt eine geschätzte TTL vor, folgt dem neuen Lauf und lässt zu kleine nicht zu", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let ttl: Partial<DnsRow> = guessed;
    server(() => ({
      rows: [row("a.example.com", "abweichend", ttl), row("b.example.com", "uebernommen")],
    }));
    render(<CheckPage canEdit isAdmin={false} />);
    expect(await screen.findByText("geschätzt")).toBeVisible();
    const dialog = await openRow("a.example.com");
    choose(dialog, /Der öffentliche Stand gilt/);
    const field = within(dialog).getByLabelText(/Neue TTL in Sekunden/);
    const button = within(dialog).getByRole("button", { name: "In die Zone übernehmen" });
    expect(field).toHaveValue(86400);
    expect(field).toHaveAccessibleDescription(/Gemessen sind 85\.012 s.*Restzeit/);
    ttl = { ...guessed, public_ttl: 6912, suggested_ttl: 7200 };
    await lookAgain(() => expect(field).toHaveValue(7200));
    fireEvent.change(field, { target: { value: "3600" } });
    expect(within(dialog).getByText("Gib eine ganze Zahl ab 6912 an.")).toBeVisible();
    expect(button).toBeDisabled();
    fireEvent.change(field, { target: { value: "86400" } });
    expect(button).toBeEnabled();
  });

  it("lässt das Fenster offen, wenn sich der Eintrag inzwischen geändert hat", async () => {
    server(
      () => ({}),
      () => new Response(JSON.stringify({ detail: "Hat sich geändert." }), { status: 409 }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    const dialog = await openRow("mail.example.com");
    choose(dialog, /Der öffentliche Stand gilt/);
    fireEvent.click(within(dialog).getByRole("button", { name: "In die Zone übernehmen" }));
    expect(await screen.findByText("Hat sich geändert.")).toBeVisible();
    expect(dialog).toBeVisible();
    expect(within(dialog).queryByText("Entschieden")).toBeNull();
  });

  it("lässt eine Abweichung mit Grund so und öffnet sie über der Liste wieder", async () => {
    let accepted = false;
    const calls = server(
      () => ({
        rows: [
          row("mail.example.com", "abweichend", {
            accepted,
            accepted_reason: accepted ? "Umzug geplant" : "",
            accepted_by: accepted ? "Ina Beispiel" : "",
          }),
        ],
        decided: accepted
          ? [
              {
                key: "mail.example.com|A",
                fqdn: "mail.example.com",
                type: "A",
                kind: "gelassen",
                state: null,
                result: null,
                reason: "Umzug geplant",
                by: "Ina Beispiel",
                by_oid: null,
                at: "2026-11-16T08:30:00Z",
              },
            ]
          : [],
      }),
      (call) => {
        accepted = call.url.endsWith("/accept");
        return { accepted };
      },
    );
    render(<CheckPage canEdit isAdmin />);
    const dialog = await openRow("mail.example.com");
    choose(dialog, /Bewusst so lassen/);
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Grund/ }), {
      target: { value: "Umzug geplant" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "So lassen" }));
    expect(await screen.findByText("Bewusst so gelassen: Umzug geplant")).toBeVisible();
    expect(calls[0]).toEqual({
      url: "/api/netz/abgleich/accept",
      body: {
        key: "mail.example.com|A",
        stamp: "stand-mail.example.com",
        reason: "Umzug geplant",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fenster schließen" }));
    expect(
      await screen.findByText("Nichts zu klären: Zone und DNS stimmen überein."),
    ).toBeVisible();
    fireEvent.click(await screen.findByText(/1 Eintrag in den letzten 24 Stunden/));
    expect(screen.getByText("Grund: Umzug geplant")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Wieder öffnen" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Wieder öffnen" }),
    );
    expect(await screen.findByText("mail.example.com ist wieder offen.")).toBeVisible();
    expect(calls[1]?.url).toBe("/api/netz/abgleich/reopen");
  });

  it("übernimmt mehrere auf einmal, Abgewähltes nicht, und nennt Übersprungenes", async () => {
    const calls = server(
      () => ({
        rows: [
          row("a.example.com", "abweichend"),
          row("b.example.com", "abweichend", exact),
          row("c.example.com", "abweichend", guessed),
          row("d.example.com", "fehler", { can_adopt: false }),
          row("mail.example.com", "abweichend", { key: "mail.example.com|MX", type: "MX" }),
        ],
      }),
      () => ({
        done: ["b.example.com|A", "c.example.com|A"],
        skipped: [{ key: "mail.example.com|MX", reason: "Hat sich geändert." }],
        recheck: true,
      }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Alle 5 wählen" }));
    expect(screen.getByText("5 Einträge ausgewählt")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Stand aus dem DNS übernehmen" }));
    const dialog = screen.getByRole("dialog", { name: "Stand aus dem DNS übernehmen" });
    // Mail zuerst und gekennzeichnet; was nicht geht, steht darunter
    const items = within(dialog).getAllByRole("checkbox");
    expect(items).toHaveLength(4);
    expect(within(dialog).getAllByRole("listitem")[0]).toHaveTextContent(
      "mail.example.com MXBetrifft den Empfang von Mails",
    );
    expect(within(dialog).getByText(/1 Eintrag bleibt, wie er ist/)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "a.example.com A" }));
    const field = within(dialog).getByLabelText(/Neue TTL in Sekunden für c\.example\.com/);
    fireEvent.change(field, { target: { value: "10" } });
    const button = within(dialog).getByRole("button", { name: "3 Einträge übernehmen" });
    expect(button).toBeDisabled();
    fireEvent.change(field, { target: { value: "90000" } });
    fireEvent.click(button);
    expect(
      await screen.findByText(
        "2 Einträge übernommen, 1 übersprungen. mail.example.com MX: Hat sich geändert.",
      ),
    ).toBeVisible();
    expect(calls[0]).toEqual({
      url: "/api/netz/abgleich/adopt/bulk",
      body: {
        items: [
          { key: "mail.example.com|MX", stamp: "stand-mail.example.com", ttl: null },
          { key: "b.example.com|A", stamp: "stand-b.example.com", ttl: 300 },
          { key: "c.example.com|A", stamp: "stand-c.example.com", ttl: 90000 },
        ],
      },
    });
    expect(screen.queryByText(/ausgewählt/)).toBeNull();
  });

  it("sagt bei nicht aktiven Einträgen, was wirklich passiert", async () => {
    const idle = { expected: [], inactive: ["192.0.2.1"], missing: [] };
    server(() => ({
      rows: [
        row("a.example.com", "abweichend", idle),
        row("b.example.com", "abweichend", {
          ...idle,
          public: ["192.0.2.1"],
          extra: ["192.0.2.1"],
        }),
      ],
    }));
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Alle 2 wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Stand aus dem DNS übernehmen" }));
    const bulk = screen.getByRole("dialog", { name: "Stand aus dem DNS übernehmen" });
    expect(within(bulk).getByText("192.0.2.6")).toBeVisible();
    expect(within(bulk).getAllByText("Wird wieder aktiv")).toHaveLength(1);
    fireEvent.click(within(bulk).getByRole("button", { name: "Abbrechen" }));
    fireEvent.click(screen.getByRole("button", { name: "a.example.com" }));
    const dialog = await screen.findByRole("dialog", { name: "DNS-Eintrag: a.example.com (A)" });
    expect(within(dialog).getByText("bleibt nicht aktiv")).toBeVisible();
    expect(within(dialog).queryByText("fällt weg")).toBeNull();
  });

  it("lässt mehrere mit einem gemeinsamen Grund so", async () => {
    const calls = server(
      () => ({ rows: [row("a.example.com", "abweichend"), row("b.example.com", "fehler")] }),
      () => ({ done: ["a.example.com|A", "b.example.com|A"], skipped: [], recheck: false }),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bewusst so lassen" }));
    const dialog = screen.getByRole("dialog", { name: "Bewusst so lassen" });
    const button = within(dialog).getByRole("button", { name: "2 Einträge so lassen" });
    expect(button).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Grund/ }), {
      target: { value: "Umzug" },
    });
    fireEvent.click(button);
    expect(await screen.findByText("2 Einträge bewusst so gelassen.")).toBeVisible();
    expect(calls[0]).toMatchObject({
      url: "/api/netz/abgleich/accept/bulk",
      body: { reason: "Umzug" },
    });
  });

  it("stellt lange Werte untereinander und zeigt sie auf Wunsch ganz", async () => {
    const key = "A".repeat(200);
    const value = (end: string) => `v=DKIM1; k=rsa; p=${key}${end}`;
    server(() => ({
      rows: [
        row("sel._domainkey.example.com", "abweichend", {
          expected: [value("alt")],
          public: [value("neu")],
          missing: [value("alt")],
          extra: [value("neu")],
        }),
      ],
    }));
    render(<CheckPage canEdit isAdmin={false} />);
    const line = (await screen.findByText("sel._domainkey.example.com")).closest("tr")!;
    expect(line.querySelectorAll("mark")).toHaveLength(2);
    expect(line).not.toHaveTextContent(key);
    fireEvent.click(within(line).getByRole("button", { name: "Ganz zeigen" }));
    expect(line).toHaveTextContent(key);
    // Der Knopf in der Zeile öffnet nicht das Fenster
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("öffnet aus der Benachrichtigung die neuen und blendet „Neu“ sonst aus", async () => {
    window.history.replaceState(null, "", "/bestand/netz/abgleich?ansicht=neu");
    server(() => ({}));
    const { unmount } = render(<CheckPage canEdit isAdmin />);
    expect(await screen.findByRole("button", { name: "Neu · 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    unmount();
    window.history.replaceState(null, "", "/bestand/netz/abgleich");
    server(() => ({ rows: [row("a.example.com", "abweichend")] }));
    render(<CheckPage canEdit isAdmin />);
    expect(await screen.findByRole("button", { name: "Zu klären · 1" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Neu ·/ })).toBeNull();
  });

  it("zählt am Reiter „Abgleich“, was offen ist", async () => {
    server(() => ({}));
    const path = "/bestand/netz/abgleich";
    const tabs = [
      { path: "/bestand/netz/dns", label: "Zonen", count: 0 },
      { path, label: "Abgleich", count: 0 },
    ];
    render(
      <PageTabsContext.Provider value={{ path, tabs }}>
        <CheckPage canEdit isAdmin />
      </PageTabsContext.Provider>,
    );
    expect(await screen.findByRole("link", { name: "Abgleich 1 offen" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Zonen" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "DNS-Zonen" })).toBeVisible();
  });

  it("öffnet einen Link auf einen Eintrag, den die Ansicht nicht zeigt", async () => {
    window.history.replaceState(null, "", "/bestand/netz/abgleich?auswahl=www.example.com%7CA");
    server(() => ({}));
    render(<CheckPage canEdit isAdmin />);
    const dialog = await screen.findByRole("dialog", { name: "DNS-Eintrag: www.example.com (A)" });
    expect(within(dialog).getByText("Zone und DNS stimmen überein.")).toBeVisible();
  });

  it("sagt, wenn TTLs nur geschätzt sind oder der Abgleich ausgeschaltet ist", async () => {
    server(() => ({ enabled: false, result_run: { ...run, ttl_estimated: true } }));
    render(<CheckPage canEdit isAdmin={false} />);
    expect(await screen.findByText("TTLs sind gerade nur geschätzt.")).toBeVisible();
    expect(screen.getByText(/Der Abgleich ist ausgeschaltet/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Jetzt prüfen" })).toBeNull();
  });

  it("nennt bei internen Zonen den Grund, wenn sich nichts übernehmen lässt", async () => {
    server(() => ({
      rows: [
        row("neu.intern.example", "abweichend", {
          source: "intern",
          public: ["192.0.2.5"],
          missing: [],
          extra: [],
          second: [],
          can_adopt: false,
          adopt_blocked: "Hier gibt es nichts zu übernehmen.",
          notes: ["Die DNS-Server antworten unterschiedlich."],
        }),
      ],
    }));
    render(<CheckPage canEdit isAdmin={false} />);
    const dialog = await openRow("neu.intern.example");
    expect(within(dialog).getByText(/Hier gibt es nichts zu übernehmen/)).toBeVisible();
    expect(within(dialog).getByText("Die DNS-Server antworten unterschiedlich.")).toBeVisible();
    expect(
      within(dialog).getByRole("columnheader", { name: "Auf den DNS-Servern" }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("radio", { name: /Stand der DNS-Server/ })).toBeNull();
    expect(within(dialog).getByRole("radio", { name: /Bewusst so lassen/ })).toBeVisible();
  });

  it("exportiert die Treffer und die Auswahl", async () => {
    vi.stubGlobal("URL", { ...URL, createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
    const calls = server(
      () => ({}),
      () => new Response("xlsx"),
    );
    render(<CheckPage canEdit isAdmin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Excel-Export" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "mail.example.com A auswählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Auswahl exportieren" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    for (const call of calls) {
      expect(call).toEqual({
        url: "/api/netz/abgleich/export",
        body: { keys: ["mail.example.com|A"] },
      });
    }
  });
});
