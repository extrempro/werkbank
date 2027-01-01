import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { areasFor, TICKETS_MEMBER, TICKETS_SETTINGS } from "../../navigation";
import {
  auditDetails,
  exportUrl,
  fillTemplate,
  parseTicketPath,
  retentionText,
  type Entry,
  type Stats,
  type Template,
  type Ticket,
} from "./api";
import { NewTicketPage, parseMails } from "./NewTicketPage";
import { PersonTickets } from "./PersonTickets";
import { parseSettingsPath, settingsPath, TicketSettingsPage } from "./TicketSettingsPage";
import {
  changeSummary,
  entryMarker,
  entryParties,
  inFuture,
  matchTemplates,
  reminderIso,
  shortcutAt,
  splitEntries,
  TicketPage,
} from "./TicketPage";
import { shareText, tilesOf, TicketsOverviewPage } from "./TicketsOverviewPage";
import { TicketsPage, TicketTable, viewFromUrl } from "./TicketsPage";
import { fromClock, joinMonths, splitMonths, toClock } from "./TicketWorkSettings";
import { ticketNavRoles } from "./useTicketAccess";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function entry(id: string, kind: Entry["kind"], original = false): Entry {
  return {
    id,
    kind,
    body: `Text ${id}`,
    author_name: "Ina Beispiel",
    original,
    created_at: "2026-11-22T08:00:00Z",
    quote: "",
    from_number: null,
    origin: kind === "inbound" ? "reporter" : "",
    recipients: kind === "reply" ? "m.muster@example.com" : "",
    recipients_cc: null,
    attachments: [],
  };
}

function ticket(extra: Partial<Ticket> = {}): Ticket {
  return {
    number: 1042,
    subject: "Drucker druckt nicht",
    area: { id: 1, name: "IT", role: "edit" },
    status: "new",
    priority: "medium",
    assignee_oid: null,
    assignee_name: "",
    reporter_name: "M. Muster",
    reporter_mail: "m.muster@example.com",
    channel: "phone",
    created_at: "2026-11-22T08:00:00Z",
    updated_at: "2026-11-22T08:00:00Z",
    created_by: "Ina Beispiel",
    participants: [],
    entries: [entry("a", "inbound", true), entry("b", "note"), entry("c", "system")],
    permissions: { edit: true, note: true, assign_any: false, move: true },
    assignees: [
      { oid: "oid-ina", name: "Ina Beispiel" },
      { oid: "oid-max", name: "Max Muster" },
    ],
    move_targets: [],
    me_oid: "oid-ina",
    can_reply: true,
    reply_hint: "",
    category: "",
    reminder_at: null,
    sla_solution_due: null,
    sla_overdue: false,
    category_id: null,
    categories: [],
    solution: null,
    solution_types: [],
    reminder_note: "",
    sla: null,
    inventory: false,
    reporter_inventory: null,
    merged_into: null,
    retention: {
      active: false,
      months: 0,
      action: "",
      hold_until: null,
      hold_reason: "",
      hold_by: "",
      can_manage: false,
    },
    anonymized_at: null,
    ...extra,
  };
}

describe("Hilfsfunktionen", () => {
  it("liest die Nummer aus dem Pfad", () => {
    expect(parseTicketPath("/tickets/1042")).toBe(1042);
    expect(parseTicketPath("/tickets/neu")).toBeNull();
    expect(parseTicketPath("/tickets/1042/x")).toBeNull();
  });

  it("teilt den Verlauf: Meldung oben, ältere eingeklappt, letzte vier", () => {
    const entries = [
      entry("o", "inbound", true),
      ...["1", "2", "3", "4", "5", "6"].map((id) => entry(id, "note")),
    ];
    const split = splitEntries(entries, false);
    expect(split.original?.id).toBe("o");
    expect(split.hidden).toBe(2);
    expect(split.shown.map((e) => e.id)).toEqual(["3", "4", "5", "6"]);
    expect(splitEntries(entries, true).hidden).toBe(0);
  });

  it("kennzeichnet Einträge mit Text", () => {
    const t = ticket();
    expect(entryMarker(entry("a", "inbound", true), t)).toBe("Anruf erfasst");
    expect(entryMarker(entry("a", "inbound"), t)).toBe("Eingang vom Melder");
    expect(entryMarker(entry("b", "note"), t)).toBe("Interne Notiz · nur für das Team");
    expect(entryMarker(entry("r", "reply"), t)).toBe("Antwort an den Melder");
  });

  it("fasst offene Änderungen zusammen", () => {
    const t = ticket({
      status: "in_progress",
      assignee_oid: "oid-ina",
      assignee_name: "Ina Beispiel",
    });
    expect(changeSummary(t, "solved", "oid-max")).toBe(
      "Status: In Arbeit → Gelöst · Zuständig: Ina Beispiel → Max Muster",
    );
    expect(changeSummary(t, "in_progress", "oid-ina")).toBe("");
  });

  it("liest Mailadressen aus Freitext", () => {
    expect(parseMails("a@example.com, B@example.com;a@example.com\nc@example.com")).toEqual([
      "a@example.com",
      "b@example.com",
      "c@example.com",
    ]);
  });

  it("zeigt Tickets nur mit Bereich oder Einstellungsrolle in der Navigation", () => {
    expect(ticketNavRoles({ oid: "test:ina", manager: true, settings: true, areas: [] })).toEqual([
      TICKETS_SETTINGS,
    ]);
    const roles = ticketNavRoles({
      oid: "test:ina",
      manager: false,
      settings: false,
      areas: [{ id: 1, name: "IT", role: "edit" }],
    });
    expect(roles).toEqual([TICKETS_MEMBER]);
    const area = areasFor(roles).find((a) => a.id === "tickets");
    expect(area?.groups.flatMap((g) => g.items.map((i) => i.path))).toEqual([
      "/tickets/uebersicht",
      "/tickets",
      "/tickets/neu",
      "/tickets/erfolge",
    ]);
    expect(areasFor([]).some((a) => a.id === "tickets")).toBe(false);
  });
});

describe("TicketPage", () => {
  it("speichert Status und Zuständigkeit erst nach „Bestätigen“", async () => {
    const calls: { method: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (method === "PATCH") {
          calls.push({ method, body: JSON.parse(String(init?.body)) });
          return new Response(
            JSON.stringify(
              ticket({
                status: "in_progress",
                assignee_oid: "oid-ina",
                assignee_name: "Ina Beispiel",
              }),
            ),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify(ticket()), { status: 200 });
      }),
    );
    render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "in_progress" } });
    fireEvent.click(screen.getByRole("button", { name: "Mir zuweisen" }));
    expect(
      await screen.findByText(/Status: Neu → In Arbeit · Zuständig: niemand → Ina Beispiel/),
    ).toBeTruthy();
    expect(calls).toHaveLength(0);
    // Verwerfen nimmt alles zurück
    fireEvent.click(screen.getByRole("button", { name: "Verwerfen" }));
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("new");
    expect(calls).toHaveLength(0);
    // Erneut ändern und bestätigen
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "in_progress" } });
    fireEvent.click(screen.getByRole("button", { name: "Mir zuweisen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bestätigen" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({
      expected_status: "new",
      expected_assignee_oid: null,
      status: "in_progress",
      change_assignee: true,
      assignee_oid: "oid-ina",
    });
    expect(await screen.findByText("Die Änderung wurde gespeichert.")).toBeTruthy();
  });

  it("bietet bei freien Tickets alle Personen an, bei fremden keine Auswahl", async () => {
    const names = () =>
      Array.from((screen.getByLabelText("Zuständig") as HTMLSelectElement).options).map(
        (option) => option.text,
      );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(ticket()), { status: 200 })),
    );
    const { unmount } = render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    expect(names()).toEqual(expect.arrayContaining(["Ina Beispiel", "Max Muster"]));
    expect((screen.getByLabelText("Zuständig") as HTMLSelectElement).disabled).toBe(false);
    unmount();
    // Ticket gehört Max: Ina (Bearbeiten) kann die Zuständigkeit nicht ändern
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(ticket({ assignee_oid: "oid-max", assignee_name: "Max Muster" })),
            { status: 200 },
          ),
      ),
    );
    render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    expect((screen.getByLabelText("Zuständig") as HTMLSelectElement).disabled).toBe(true);
  });

  it("fragt beim Wechsel auf Gelöst nach der Lösung", async () => {
    const calls: { body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          calls.push({ body: JSON.parse(String(init.body)) });
          return new Response(
            JSON.stringify(
              ticket({
                status: "solved",
                solution: {
                  type_id: 3,
                  type_name: "Behoben",
                  text: "Neu gestartet.",
                  public: false,
                },
              }),
            ),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify(ticket({ solution_types: [{ id: 3, name: "Behoben" }] })),
          { status: 200 },
        );
      }),
    );
    render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    expect(screen.queryByRole("group", { name: "Lösungsart" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "solved" } });
    const kinds = screen.getByRole("group", { name: "Lösungsart" });
    fireEvent.click(within(kinds).getByRole("radio", { name: "Behoben" }));
    fireEvent.change(screen.getByLabelText("Was wurde gemacht?"), {
      target: { value: " Neu gestartet. " },
    });
    fireEvent.click(screen.getByLabelText("In der Mail an den Melder zeigen"));
    fireEvent.click(screen.getByRole("button", { name: "Bestätigen" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({
      status: "solved",
      solution: { type_id: 3, text: "Neu gestartet.", public: false },
    });
    expect(await screen.findByText("nur intern")).toBeTruthy();
  });

  it("zeigt für fremde Tickets „nicht gefunden“", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    render(<TicketPage number={9} />);
    expect(await screen.findByText(/Dieses Ticket gibt es nicht/)).toBeTruthy();
  });

  it("speichert eine interne Notiz mit Hinweis, dass der Melder sie nicht sieht", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST" && url.endsWith("/notes")) {
          bodies.push(JSON.parse(String(init.body)));
        }
        return new Response(JSON.stringify(ticket()), { status: 200 });
      }),
    );
    render(<TicketPage number={1042} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Interne Notiz/ }));
    expect(
      screen.getByText("M. Muster sieht diesen Text nicht und bekommt keine Mail."),
    ).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: /^Interne Notiz/ }), {
      target: { value: "Toner bestellt" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Interne Notiz speichern" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ body: "Toner bestellt", templates: [], attachments: [] }]),
    );
  });

  it("lädt Anhänge zur Notiz hoch, zeigt sie und schickt ihre Kennungen mit", async () => {
    const bodies: unknown[] = [];
    const deleted: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST" && url.endsWith("/uploads")) {
          const name = decodeURIComponent(new Headers(init.headers).get("X-Dateiname") ?? "");
          return new Response(
            JSON.stringify({
              id: `u-${name}`,
              filename: name,
              size: 2048,
              content_type: "application/pdf",
            }),
            { status: 201 },
          );
        }
        if (init?.method === "DELETE") {
          deleted.push(url);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (init?.method === "POST" && url.endsWith("/notes")) {
          bodies.push(JSON.parse(String(init.body)));
        }
        return new Response(JSON.stringify(ticket()), { status: 200 });
      }),
    );
    render(<TicketPage number={1042} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Interne Notiz/ }));
    fireEvent.change(screen.getByLabelText("Anhänge (freiwillig)"), {
      target: {
        files: [new File(["%PDF"], "Plan März.pdf"), new File(["%PDF"], "alt.pdf")],
      },
    });
    expect(await screen.findByText("Plan März.pdf")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "alt.pdf entfernen" }));
    await waitFor(() => expect(deleted).toHaveLength(1));
    fireEvent.change(screen.getByRole("textbox", { name: /^Interne Notiz/ }), {
      target: { value: "Plan anbei" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Interne Notiz speichern" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { body: "Plan anbei", templates: [], attachments: ["u-Plan März.pdf"] },
      ]),
    );
  });

  it("öffnet bei der letzten Mitteilung, nicht bei Systemeinträgen", async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent ?? "");
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(ticket()), { status: 200 })),
    );
    try {
      render(<TicketPage number={1042} />);
      await screen.findByText("Text b");
      await waitFor(() => expect(scrolled).toHaveLength(1));
      expect(scrolled[0]).toContain("Text b");
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

describe("Verschieben mit Übergabenotiz", () => {
  it("schickt die Notiz aus dem Dialog mit", async () => {
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST" && url.endsWith("/move")) {
          posts.push({ url, body: JSON.parse(String(init.body)) });
          return new Response(
            JSON.stringify({
              visible: true,
              ticket: ticket({ area: { id: 2, name: "Haustechnik", role: "edit" } }),
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify(ticket({ move_targets: [{ id: 2, name: "Haustechnik", role: "edit" }] })),
          { status: 200 },
        );
      }),
    );
    render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    fireEvent.change(screen.getByLabelText("Verschieben nach"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
    const dialog = await screen.findByRole("alertdialog");
    const note = within(dialog).getByLabelText(/Übergabenotiz/);
    fireEvent.change(note, { target: { value: "  Heizung im Serverraum  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verschieben" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      url: "/api/tickets/1042/move",
      body: { area_id: 2, note: "Heizung im Serverraum" },
    });
  });
});

describe("Antwort an den Melder", () => {
  it("zeigt Empfänger, Kopie und sendet mit „Status danach“", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST" && url.endsWith("/replies")) {
          bodies.push(JSON.parse(String(init.body)));
        }
        return new Response(
          JSON.stringify(ticket({ participants: [{ name: "", mail: "kopie@example.com" }] })),
          { status: 200 },
        );
      }),
    );
    render(<TicketPage number={1042} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Antworten( \(Entwurf\))?$/ }));
    // Beteiligte kommen nur noch über An und Cc dazu, nicht über ein eigenes Feld beim Melder
    expect(screen.queryByLabelText("Mailadresse einer beteiligten Person")).toBeNull();
    expect(screen.getByRole("button", { name: "kopie@example.com entfernen" })).toBeTruthy();
    // „Antworten“: Melder in An, Cc leer
    expect(screen.getByRole("list", { name: "An: gewählte Empfänger" })).toHaveTextContent(
      "m.muster@example.com",
    );
    expect(screen.queryByRole("list", { name: "Cc: gewählte Empfänger" })).toBeNull();
    expect(screen.getByText(/Geht per E-Mail an 1 Person/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Einklappen" }));
    // „Antworten an alle“: Beteiligte in Cc
    fireEvent.click(screen.getByRole("button", { name: "Antworten an alle" }));
    expect(screen.getByRole("list", { name: "Cc: gewählte Empfänger" })).toHaveTextContent(
      "kopie@example.com",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Text der Antwort" }), {
      target: { value: "Bitte starte neu." },
    });
    fireEvent.change(screen.getByLabelText("Status danach"), { target: { value: "waiting" } });
    // Melder aus An entfernen, neue Adresse in Cc tippen
    fireEvent.click(
      screen.getByRole("button", {
        name: /m.muster@example.com aus „An“ entfernen|M. Muster aus „An“ entfernen/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Senden" }));
    expect(await screen.findByText("Trag mindestens eine Adresse bei „An“ ein.")).toBeTruthy();
    const toField = screen.getByRole("combobox", { name: /^An/ });
    fireEvent.change(toField, { target: { value: "Neu@Example.com" } });
    fireEvent.keyDown(toField, { key: "Enter" });
    const ccField = screen.getByRole("combobox", { name: /^Cc/ });
    fireEvent.change(ccField, { target: { value: "keine-adresse" } });
    fireEvent.blur(ccField);
    expect(screen.getByText("keine-adresse ist keine gültige Mailadresse.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Senden" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        {
          body: "Bitte starte neu.",
          status_after: "waiting",
          to: ["neu@example.com"],
          cc: ["kopie@example.com"],
          solution: null,
          templates: [],
          attachments: [],
        },
      ]),
    );
  });

  it("erklärt, warum keine Antwort möglich ist, und zeigt Anhänge und Zitate", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              ticket({
                can_reply: false,
                reply_hint: "Für den Melder ist keine Mailadresse eingetragen.",
                entries: [
                  {
                    ...entry("a", "inbound", true),
                    quote: "> alt",
                    attachments: [
                      {
                        id: "f1",
                        filename: "a.pdf",
                        size: 2048,
                        original: false,
                        removed_reason: "",
                        inline_number: null,
                        preview: "pdf",
                      },
                      {
                        id: "f2",
                        filename: "b.exe",
                        size: 10,
                        original: false,
                        removed_reason: "Dateityp nicht erlaubt",
                        inline_number: null,
                        preview: "",
                      },
                    ],
                  },
                ],
              }),
            ),
            { status: 200 },
          ),
      ),
    );
    render(<TicketPage number={1042} />);
    expect(await screen.findByText(/keine Mailadresse eingetragen/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /^Antworten( \(Entwurf\))?$/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByRole("link", { name: "a.pdf herunterladen" }).getAttribute("href")).toBe(
      "/api/tickets/1042/attachments/f1",
    );
    const view = screen.getByRole("link", { name: "a.pdf ansehen (neuer Tab)" });
    expect(view.getAttribute("href")).toBe("/api/tickets/1042/attachments/f1?view=true");
    expect(view.getAttribute("target")).toBe("_blank");
    expect(screen.getByText(/b.exe: entfernt/)).toBeTruthy();
    expect(screen.getByText("Zitat aus früheren Mails anzeigen")).toBeTruthy();
  });

  it("zeigt eingebettete Bilder im Text, groß zum Blättern und Textdateien als Auszug", async () => {
    const file = (
      id: string,
      filename: string,
      inline: number | null,
      preview: "image" | "text",
    ) => ({
      id,
      filename,
      size: 4096,
      original: false,
      removed_reason: "",
      inline_number: inline,
      preview,
    });
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.endsWith("/text")) {
          return new Response(JSON.stringify({ text: "Zeile 1\nZeile 2", truncated: true }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify(
            ticket({
              entries: [
                {
                  ...entry("a", "inbound", true),
                  body: "So sieht es aus: [Bild 1] und hier [Bild 3]. Danke!",
                  attachments: [
                    file("i1", "bild-1.png", 1, "image"),
                    file("f1", "foto.jpg", null, "image"),
                    file("f2", "protokoll.log", null, "text"),
                  ],
                },
              ],
            }),
          ),
          { status: 200 },
        );
      }),
    );
    render(<TicketPage number={1042} />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Bild 1 groß anzeigen" }))[0]!);
    let dialog = screen.getByRole("dialog", { name: "Bild 1" });
    expect(within(dialog).getByText(/1 von 2/)).toBeTruthy();
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe(
      "/api/tickets/1042/attachments/i1?view=true",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Nächstes Bild" }));
    dialog = screen.getByRole("dialog", { name: "foto.jpg" });
    expect(within(dialog).getByText(/2 von 2/)).toBeTruthy();
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(screen.getByRole("dialog", { name: "Bild 1" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    // Bild 3 gibt es nicht: Hinweis ohne Knopf
    expect(screen.getByText("Bild 3 (nicht verfügbar)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "protokoll.log ansehen" }));
    const text = await screen.findByRole("dialog", { name: "protokoll.log" });
    expect(await within(text).findByText(/Zeile 2/)).toBeTruthy();
    expect(within(text).getByText(/gekürzt auf die ersten 200 KB/)).toBeTruthy();
    expect(urls).toContain("/api/tickets/1042/attachments/f2/text");
  });
});

describe("TicketsPage", () => {
  it("listet Tickets und filtert nach Auswahl", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response(JSON.stringify({ items: [ticket()], total: 1, has_more: false }), {
          status: 200,
        });
      }),
    );
    render(
      <TicketsPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: false,
          areas: [{ id: 1, name: "IT", role: "edit" }],
        }}
      />,
    );
    const table = await screen.findByRole("region", { name: "Ticketliste" });
    expect(within(table).getByRole("link", { name: /T-1042 Drucker druckt nicht/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mir zugewiesen" }));
    await waitFor(() => expect(urls.some((u) => u.includes("view=mine"))).toBe(true));
  });
});

describe("TicketsPage: mehrere Tickets", () => {
  it("setzt den Status für alle Treffer, ohne Mails an die Melder", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const routes: [string, unknown][] = [
      [
        "/api/tickets/bulk/preview",
        {
          total: 3,
          affected: 2,
          groups: [
            { kind: "aendern", count: 2, reason: "" },
            { kind: "nicht_moeglich", count: 1, reason: "nur lesen in diesem Bereich" },
          ],
          samples: [{ id: 1042, title: "T-1042", before: "Neu", after: "Gelöst" }],
        },
      ],
      ["/api/tickets/bulk/apply", { affected: 2, unchanged: 0, skipped: 1 }],
      ["/api/tickets/bulk/assignable", []],
      ["/api/tickets/areas/1/categories", []],
      ["/api/tickets/stats", {}],
      [
        "/api/tickets",
        {
          items: [ticket(), ticket({ number: 1043 })],
          total: 3,
          has_more: true,
          numbers: [1042, 1043, 1044],
        },
      ],
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ url, body });
        const found = routes.find(([prefix]) => url.startsWith(prefix));
        return new Response(JSON.stringify(found ? found[1] : {}), { status: 200 });
      }),
    );
    render(
      <TicketsPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: false,
          areas: [{ id: 1, name: "IT", role: "edit" }],
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    const bar = screen.getByRole("region", { name: "Auswahl" });
    fireEvent.click(within(bar).getByRole("button", { name: "Alle 3 Treffer wählen" }));
    expect(bar).toHaveTextContent("3 Tickets ausgewählt");
    // Nur die Bereichsverwaltung exportiert
    expect(within(bar).queryByRole("button", { name: "Auswahl exportieren" })).toBeNull();
    fireEvent.click(within(bar).getByRole("button", { name: "Bearbeiten" }));
    const dialog = screen.getByRole("dialog", { name: "3 Tickets bearbeiten" });
    const panel = within(dialog);
    fireEvent.change(panel.getByLabelText("Feld"), { target: { value: "status" } });
    fireEvent.change(panel.getByLabelText("Neuer Wert"), { target: { value: "solved" } });
    const run = await panel.findByRole("button", { name: "2 Tickets ändern" });
    expect(dialog).toHaveTextContent("Die Melder bekommen dazu keine Mail.");
    expect(dialog).toHaveTextContent("nur lesen in diesem Bereich");
    expect(panel.queryByRole("button", { name: "Ganze Liste als Excel" })).toBeNull();
    fireEvent.click(run);
    expect(await screen.findByText("2 Tickets geändert, 1 übersprungen.")).toBeTruthy();
    expect(calls.find((call) => call.url.endsWith("/bulk/apply"))?.body).toEqual({
      numbers: [1042, 1043, 1044],
      field: "status",
      value: "solved",
    });
  });
});

function template(id: number, shortcut: string, extra: Partial<Template> = {}): Template {
  return {
    id,
    name: `Baustein ${shortcut}`,
    shortcut,
    kind: "reply",
    status_after: "",
    body: `Hallo {Vorname}, zu {Nr}: ${shortcut}`,
    ...extra,
  };
}

describe("Arbeitshilfen: Hilfsfunktionen", () => {
  it("erkennt das Kürzel vor der Schreibmarke", () => {
    expect(shortcutAt("Hallo /dru", 10)).toEqual({ start: 6, word: "dru" });
    expect(shortcutAt("/", 1)).toEqual({ start: 0, word: "" });
    expect(shortcutAt("a/b", 3)).toBeNull();
    expect(shortcutAt("Pfad /x y", 9)).toBeNull();
  });

  it("sortiert Bausteine: Treffer am Anfang zuerst", () => {
    const list = [template(1, "zugang"), template(2, "drucker"), template(3, "druckerpatrone")];
    expect(matchTemplates(list, "dru").map((t) => t.id)).toEqual([2, 3]);
    expect(matchTemplates(list, "gang").map((t) => t.id)).toEqual([1]);
    expect(matchTemplates(list, "").length).toBe(3);
  });

  it("setzt Platzhalter ein und lässt unbekannte stehen", () => {
    expect(fillTemplate("Hallo {Vorname} {X}", { Vorname: "Max" })).toBe("Hallo Max {X}");
  });

  it("rechnet Erinnerung und Arbeitszeit um", () => {
    expect(reminderIso("2026-12-01", "08:00")).toBe(new Date("2026-12-01T08:00:00").toISOString());
    expect(reminderIso("kaputt", "08:00")).toBe("");
    expect(inFuture("")).toBe(false);
    expect(inFuture("2000-01-01T00:00:00Z")).toBe(false);
    expect(inFuture("2999-01-01T00:00:00Z")).toBe(true);
    expect(toClock(480)).toBe("08:00");
    expect(fromClock("17:30", 0)).toBe(1050);
    expect(fromClock("x", 42)).toBe(42);
  });

  it("zeigt die Erinnerung in der Zusammenfassung", () => {
    const text = changeSummary(ticket(), "reminder", null, "2026-12-01T07:00:00Z");
    expect(text).toMatch(/Status: Neu → Erinnerung am/);
  });
});

describe("TicketTable", () => {
  it("zeigt Kategorie und Frist nur, wenn es welche gibt", () => {
    const { unmount } = render(<TicketTable items={[ticket()]} showArea={false} />);
    expect(screen.queryByRole("columnheader", { name: "Frist" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Kategorie" })).toBeNull();
    unmount();
    render(
      <TicketTable
        items={[
          ticket({
            category: "Drucker",
            sla_solution_due: "2026-11-23T10:00:00Z",
            sla_overdue: true,
          }),
        ]}
        showArea={false}
      />,
    );
    expect(screen.getByRole("columnheader", { name: "Frist" })).toBeTruthy();
    expect(screen.getByText("Drucker")).toBeTruthy();
    expect(screen.getByText("überfällig")).toBeTruthy();
  });

  it("zeigt den Bereich mit Farbe und hebt eigene Tickets hervor", () => {
    render(
      <TicketTable
        items={[
          ticket({ assignee_oid: "oid-ina", assignee_name: "Ina Beispiel" }),
          ticket({ number: 1043, assignee_oid: "oid-max", assignee_name: "Max Muster" }),
        ]}
        showArea
        colors={{ 1: "orange" }}
        meOid="oid-ina"
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]?.className).toBe("row-link bereich-orange ticket-row-mine");
    expect(within(rows[0]!).getByText("Du")).toBeTruthy();
    expect(rows[1]?.className).toBe("row-link bereich-orange");
    expect(within(rows[1]!).queryByText("Du")).toBeNull();
    // Der Name des Bereichs steht immer neben der Farbe
    expect(within(rows[1]!).getByText("IT")).toBeTruthy();
  });

  it("gruppiert nach Status mit der Zahl des Servers und klappt Gruppen zu", () => {
    render(
      <TicketTable
        items={[ticket(), ticket({ number: 1043, status: "solved" })]}
        showArea={false}
        grouping={{
          group: "status",
          counts: [
            { key: "new", count: 1 },
            { key: "solved", count: 7 },
          ],
        }}
      />,
    );
    const solved = screen.getByRole("button", { name: /Gelöst.*7 Tickets/ });
    expect(screen.getByRole("button", { name: /Neu.*1 Ticket/ })).toBeTruthy();
    expect(solved.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(solved);
    expect(solved.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("T-1043")).toBeNull();
  });
});

describe("TicketPage: Arbeitshilfen", () => {
  it("verlangt für „Erinnerung“ einen Zeitpunkt und schickt ihn erst nach „Bestätigen“", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          calls.push(JSON.parse(String(init.body)));
        }
        return new Response(JSON.stringify(ticket()), { status: 200 });
      }),
    );
    render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "reminder" } });
    const confirm = screen.getByRole("button", { name: "Bestätigen" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Erinnern am/, { selector: "input" }), {
      target: { value: "2999-01-04" },
    });
    fireEvent.change(screen.getByLabelText("Stichwort (freiwillig)"), {
      target: { value: "Toner da?" },
    });
    expect(confirm.disabled).toBe(false);
    expect(calls).toHaveLength(0);
    fireEvent.click(confirm);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      status: "reminder",
      reminder_at: new Date("2999-01-04T08:00:00").toISOString(),
      reminder_note: "Toner da?",
    });
  });

  it("bietet bei Übergabe an andere „Person benachrichtigen“ an", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          calls.push(JSON.parse(String(init.body)));
        }
        return new Response(
          JSON.stringify(
            ticket({ permissions: { edit: true, note: true, assign_any: true, move: false } }),
          ),
          { status: 200 },
        );
      }),
    );
    render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    fireEvent.change(screen.getByLabelText("Zuständig"), { target: { value: "oid-max" } });
    const box = screen.getByRole("checkbox", {
      name: "Person benachrichtigen",
    }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Bestätigen" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ assignee_oid: "oid-max", notify_assignee: false });
  });

  it("zeigt zusammengeführte Tickets und Einträge „aus T-…“", async () => {
    const merged = entry("m", "note");
    merged.from_number = 1001;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              ticket({
                status: "merged",
                merged_into: 1050,
                entries: [entry("a", "inbound", true), merged],
              }),
            ),
            { status: 200 },
          ),
      ),
    );
    render(<TicketPage number={1042} />);
    expect(await screen.findByRole("link", { name: "T-1050" })).toBeTruthy();
    expect(screen.getByText(/aus T-1001/)).toBeTruthy();
    expect(screen.queryByText("Zusammenführen")).toBeNull();
  });

  it("fügt Textbausteine über /kürzel ein und übernimmt „Status danach“", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/replies")) {
          sent.push(JSON.parse(String(init?.body)));
          return new Response(JSON.stringify(ticket()), { status: 201 });
        }
        if (url.endsWith("/templates")) {
          return new Response(
            JSON.stringify({
              templates: [
                template(1, "drucker", { status_after: "solved" }),
                template(2, "notiz", { kind: "note" }),
              ],
              values: { Vorname: "Max", Nr: "T-1042" },
              signature: "",
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify(ticket()), { status: 200 });
      }),
    );
    render(<TicketPage number={1042} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Antworten( \(Entwurf\))?$/ }));
    await screen.findByText(/Schrägstrich und Kürzel tippen/);
    const field = screen.getByLabelText("Text der Antwort") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Danke! /dr", selectionStart: 10 } });
    const list = await screen.findByRole("listbox", { name: "Textbausteine" });
    // Notiz-Bausteine erscheinen in der Antwort nicht
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.value).toBe("Danke! Hallo Max, zu T-1042: drucker");
    expect((screen.getByLabelText("Status danach") as HTMLSelectElement).value).toBe("solved");
    // Der genutzte Baustein geht mit (für den Erfolg „Wissensquelle“)
    fireEvent.click(screen.getByRole("button", { name: "Senden" }));
    await waitFor(() => expect(sent).toMatchObject([{ templates: [1] }]));
  });
});

function stats(extra: Partial<Stats> = {}): Stats {
  return {
    open: 5,
    mine: 2,
    unassigned: 1,
    unassigned_new: 1,
    waiting: 1,
    reminder: 0,
    overdue: null,
    sla: null,
    solved_recent: 7,
    created_by_channel: [
      { key: "mail", label: "E-Mail", count: 3 },
      { key: "manual", label: "Von Hand", count: 1 },
      { key: "phone", label: "Telefon", count: 0 },
    ],
    open_by_category: [{ key: "0", label: "Ohne Kategorie", count: 5 }],
    solved_by_type: [{ key: "Behoben", label: "Behoben", count: 2 }],
    mine_list: [ticket({ number: 1050, subject: "Monitor flackert" })],
    unassigned_list: [],
    ...extra,
  };
}

describe("Betrieb: Hilfsfunktionen", () => {
  it("zeigt Frist-Kacheln nur mit Fristen", () => {
    expect(tilesOf(stats()).map((t) => t.label)).not.toContain("Überfällig");
    const labels = tilesOf(stats({ overdue: 2, sla: { met: 7, total: 8 } })).map(
      (t) => `${t.label}=${t.value}`,
    );
    expect(labels).toContain("Überfällig=2");
    expect(labels).toContain("Frist eingehalten=88 %");
    expect(shareText(1, 0)).toBe("–");
  });

  it("liest die Ansicht aus der Adresse", () => {
    expect(viewFromUrl("?ansicht=mine")).toBe("mine");
    expect(viewFromUrl("?ansicht=kaputt")).toBe("open");
    expect(viewFromUrl("")).toBe("open");
  });

  it("rechnet Fristen der Aufbewahrung um", () => {
    expect(retentionText(0)).toBe("aus");
    expect(retentionText(12)).toBe("1 Jahr");
    expect(retentionText(36)).toBe("3 Jahre");
    expect(retentionText(18)).toBe("18 Monate");
    expect(splitMonths(24)).toEqual({ amount: 2, unit: "years" });
    expect(splitMonths(18)).toEqual({ amount: 18, unit: "months" });
    expect(joinMonths(3, "years")).toBe(36);
    expect(joinMonths(5000, "months")).toBe(1200);
  });

  it("zeigt Angaben im Protokoll ohne Verschachtelung", () => {
    expect(auditDetails({ anzahl: 3, suche: false })).toBe("anzahl: 3 · suche: nein");
    expect(auditDetails({ nachher: { monate: 12, aktion: "delete" } })).toBe(
      "nachher: monate 12, aktion delete",
    );
  });

  it("baut die Adresse des Exports", () => {
    expect(exportUrl("done", 2, " Drucker ")).toBe(
      "/api/tickets/export?view=done&area=2&q=Drucker",
    );
  });
});

describe("Übersicht und Export", () => {
  it("zeigt Kennzahlen, Listen und Balken", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(stats()), { status: 200 })),
    );
    render(
      <TicketsOverviewPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: false,
          areas: [{ id: 1, name: "IT", role: "edit" }],
        }}
      />,
    );
    const tiles = await screen.findByRole("list", { name: "Kennzahlen" });
    const links = within(tiles).getAllByRole("link");
    const mine = links.find((l) => l.textContent?.startsWith("Mir zugewiesen"));
    expect(mine?.textContent).toBe("Mir zugewiesen: 2, offen");
    expect(mine?.getAttribute("href")).toBe("/tickets?ansicht=mine");
    expect(screen.getByRole("link", { name: /T-1050 Monitor flackert/ })).toBeTruthy();
    expect(screen.getByText("Keine freien neuen Tickets.")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Neue Tickets nach Eingangsweg" })).toBeTruthy();
  });

  it("bietet den Export nur der Bereichsverwaltung an", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ items: [], total: 0, has_more: false }), { status: 200 }),
      ),
    );
    const { unmount } = render(
      <TicketsPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: false,
          areas: [{ id: 1, name: "IT", role: "edit" }],
        }}
      />,
    );
    await screen.findByText("Keine offenen Tickets.");
    expect(screen.queryByRole("link", { name: "Als Excel exportieren" })).toBeNull();
    unmount();
    render(
      <TicketsPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: true,
          areas: [
            { id: 1, name: "IT", role: "admin" },
            { id: 2, name: "Haustechnik", role: "edit" },
          ],
        }}
      />,
    );
    const link = await screen.findByRole("link", { name: "Als Excel exportieren" });
    expect(link.getAttribute("href")).toBe("/api/tickets/export?view=open");
    expect(screen.getByText(/nur Tickets aus Bereichen, die du verwaltest/)).toBeTruthy();
  });
});

describe("TicketPage: Aufbewahrung", () => {
  it("setzt eine Ausnahme mit Begründung und hebt sie mit Bestätigung auf", async () => {
    const calls: { method: string; body: unknown }[] = [];
    const held = ticket({
      status: "closed",
      retention: {
        active: true,
        months: 36,
        action: "anonymize",
        hold_until: "2027-11-22T10:00:00Z",
        hold_reason: "Prüfung",
        hold_by: "Ina Beispiel",
        can_manage: true,
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (url.endsWith("/hold")) {
          calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null });
          return new Response(
            JSON.stringify(
              method === "PUT"
                ? held
                : ticket({ status: "closed", retention: { ...held.retention, hold_until: null } }),
            ),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify(
            ticket({
              status: "closed",
              retention: { ...held.retention, hold_until: null, hold_reason: "", hold_by: "" },
            }),
          ),
          { status: 200 },
        );
      }),
    );
    render(<TicketPage number={1042} />);
    expect(await screen.findByText("3 Jahre nach dem Schließen anonymisieren")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ausnahme setzen" }));
    const save = screen.getByRole("button", { name: "Ausnahme setzen" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Begründung" }), {
      target: { value: "Prüfung" },
    });
    fireEvent.click(save);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ method: "PUT", body: { reason: "Prüfung" } });
    expect(await screen.findByText(/Ausnahme bis/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Aufheben" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/gilt wieder die Frist des Bereichs/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Aufheben" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.method).toBe("DELETE");
  });

  it("zeigt anonymisierte Tickets ohne Bearbeitung", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              ticket({
                status: "closed",
                subject: "(anonymisiert)",
                entries: [],
                anonymized_at: "2026-11-01T03:00:00Z",
                permissions: { edit: false, note: false, assign_any: false, move: false },
              }),
            ),
            { status: 200 },
          ),
      ),
    );
    render(<TicketPage number={1042} />);
    expect(await screen.findByText(/nach der Aufbewahrungsfrist/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Interne Notiz/ })).toBeNull();
    expect((screen.getByLabelText("Status") as HTMLSelectElement).disabled).toBe(true);
  });
});

describe("Einstellungen in Reitern", () => {
  it("liest den Reiter aus dem Pfad, alte Reiter führen auf die neuen", () => {
    expect(parseSettingsPath("/tickets/einstellungen")).toBe("allgemein");
    expect(parseSettingsPath("/tickets/einstellungen/email")).toBe("email");
    expect(parseSettingsPath("/tickets/einstellungen/bereiche")).toBe("bereiche");
    expect(parseSettingsPath("/tickets/einstellungen/kategorien")).toBe("arbeit");
    expect(parseSettingsPath("/tickets/einstellungen/textbausteine")).toBe("arbeit");
    expect(parseSettingsPath("/tickets/einstellungen/aufbewahrung")).toBe("pflege");
    expect(parseSettingsPath("/tickets/einstellungen/rollen")).toBe("allgemein");
    expect(parseSettingsPath("/tickets/einstellungen/unbekannt")).toBeNull();
    expect(parseSettingsPath("/tickets")).toBeNull();
    expect(settingsPath("allgemein")).toBe("/tickets/einstellungen");
    expect(settingsPath("pflege", 3)).toBe("/tickets/einstellungen/pflege?bereich=3");
  });

  it("zeigt vier Reiter je Bereich und „Bereiche verwalten“ für die Verwaltung", async () => {
    const area = (id: number, name: string) => ({
      id,
      name,
      mailbox: `${name.toLowerCase()}@example.com`,
      assignment: "first",
      active: true,
      manage: true,
      color: "blau",
      grants: [],
    });
    const settings = (manager: boolean) =>
      new Response(JSON.stringify({ manager, areas: [area(1, "IT"), area(2, "Haus")] }), {
        status: 200,
      });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => settings(false)),
    );
    const { unmount } = render(<TicketSettingsPage tab="allgemein" />);
    const nav = await screen.findByRole("navigation", { name: "Einstellungen des Bereichs" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Allgemein", "E-Mail", "Arbeit", "Pflege"]);
    expect(within(nav).getByRole("link", { name: "Allgemein" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Pflege" }).getAttribute("href")).toBe(
      "/tickets/einstellungen/pflege?bereich=1",
    );
    // Bereich einmal oben wählen, die Reiter folgen
    fireEvent.click(screen.getByRole("radio", { name: /Haus/ }));
    expect(within(nav).getByRole("link", { name: "Pflege" }).getAttribute("href")).toBe(
      "/tickets/einstellungen/pflege?bereich=2",
    );
    const manage = screen.getByRole("link", { name: "Alle Bereiche und Rechte" });
    // Knopf im Seitenkopf statt Textlink unter der Auswahl
    expect(manage.closest("header")).not.toBeNull();
    expect(manage.className).toContain("button");
    unmount();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => settings(true)),
    );
    render(<TicketSettingsPage tab="bereiche" />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Bereiche verwalten" }),
    ).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Einstellungen des Bereichs" })).toBeNull();
    expect(screen.getByRole("link", { name: "Zurück: Einstellungen" })).toBeTruthy();
  });
});

describe("Melder und IT-Bestand", () => {
  it("schlägt Melder aus Entra vor und übernimmt die Mailadresse", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/people?")) {
          return new Response(
            JSON.stringify([{ name: "Ina Beispiel", mail: "ina@example.com", detail: "IT" }]),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );
    render(
      <NewTicketPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: false,
          areas: [{ id: 1, name: "IT", role: "edit" }],
        }}
      />,
    );
    const field = screen.getByRole("combobox", { name: /Name oder Mailadresse/ });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Ina" } });
    const list = await screen.findByRole("listbox", { name: /Name oder Mailadresse/ });
    expect(
      await within(list).findByRole("option", { name: /Ina Beispiel/ }, { timeout: 2000 }),
    ).toHaveTextContent("ina@example.com · IT");
    expect(screen.getByRole("status")).toHaveTextContent("1 Treffer");
    // Enter ohne ↑↓ übernimmt keinen Vorschlag, der Name bleibt frei eingetragen
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue("Ina");
    expect(field).toHaveAttribute("aria-expanded", "false");
    // ↓ markiert den Vorschlag, Enter übernimmt ihn
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });
    // Statt der Felder steht die Person als Karte da
    expect(screen.getByText("Ina Beispiel")).toBeTruthy();
    expect(screen.getByText(/IT · ina@example.com/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: /Name oder Mailadresse/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ändern" }));
    expect(screen.getByRole("combobox", { name: /Name oder Mailadresse/ })).toHaveValue(
      "Ina Beispiel",
    );
  });

  it("meldet, wenn die Suche in Entra nicht geht, und lässt den Namen frei eintragen", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/people?")
          ? new Response(JSON.stringify({ detail: "nicht eingerichtet" }), { status: 503 })
          : new Response(JSON.stringify([]), { status: 200 }),
      ),
    );
    render(
      <NewTicketPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: false,
          areas: [{ id: 1, name: "IT", role: "edit" }],
        }}
      />,
    );
    const field = screen.getByRole("combobox", { name: /Name oder Mailadresse/ });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Paul Beispiel" } });
    expect(await screen.findByRole("alert", undefined, { timeout: 2000 })).toHaveTextContent(
      "Die Suche in Entra ist gerade nicht verfügbar",
    );
    expect(field).toHaveValue("Paul Beispiel");
  });

  it("warnt vor offenen Tickets, legt mit Anhang an und leert für das nächste", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        if (url.includes("/people/open")) {
          return new Response(
            JSON.stringify({
              total: 1,
              tickets: [{ number: 1038, subject: "VPN geht nicht", status: "new", area: "IT" }],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/api/tickets") && method === "POST") {
          return new Response(JSON.stringify({ number: 1050 }), { status: 201 });
        }
        if (url.endsWith("/1050/uploads")) {
          return new Response(
            JSON.stringify({
              id: "a1",
              filename: "foto.png",
              size: 3,
              content_type: "image/png",
            }),
            { status: 201 },
          );
        }
        if (url.endsWith("/1050/uploads/original")) {
          return new Response(JSON.stringify({ attached: 1 }), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );
    render(
      <NewTicketPage
        access={{
          oid: "test:ina",
          manager: false,
          settings: false,
          areas: [{ id: 1, name: "IT", role: "edit" }],
        }}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: /Name oder Mailadresse/ }), {
      target: { value: "Max Muster" },
    });
    fireEvent.change(screen.getByLabelText("Mailadresse"), {
      target: { value: "max@example.com" },
    });
    expect(
      await screen.findByText(/Es gibt schon ein offenes Ticket/, undefined, { timeout: 2000 }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "#1038 VPN geht nicht" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Betreff" }), {
      target: { value: "Bildschirm schwarz" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Anliegen" }), {
      target: { value: "Seit heute früh." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Persönlich" }));
    fireEvent.change(screen.getByLabelText("Anhänge (freiwillig)"), {
      target: { files: [new File(["png"], "foto.png", { type: "image/png" })] },
    });
    expect(screen.getByText("foto.png")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Anlegen und nächstes" }));
    expect(await screen.findByText("Ticket 1050 ist angelegt.")).toBeTruthy();
    const created = calls.find(
      (call) => call.url.endsWith("/api/tickets") && call.method === "POST",
    );
    expect(created?.body).toMatchObject({
      area_id: 1,
      reporter_name: "Max Muster",
      reporter_mail: "max@example.com",
      channel: "person",
      assignee: "me",
    });
    expect(calls.find((call) => call.url.endsWith("/uploads/original"))?.body).toEqual({
      attachments: ["a1"],
    });
    // Maske leer, Bereich bleibt
    expect((screen.getByRole("textbox", { name: "Betreff" }) as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("foto.png")).toBeNull();
  });

  it("zeigt Stelle, Geräte und Verleih des Melders nur mit Angaben aus dem IT-Bestand", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify(
              ticket({
                inventory: true,
                reporter_inventory: {
                  positions: [
                    {
                      id: 7,
                      number: "ST-007",
                      name: "Sachbearbeitung",
                      department: "Verwaltung",
                      department_ref: { id: 1, name: "Verwaltung", color: "rot", short: "VW" },
                      workplaces: [{ id: 3, number: "AP-003", room: "Raum 1" }],
                      devices: [{ id: 9, name: "NB-9", kind: "Notebook", inventory_no: "INV-9" }],
                    },
                  ],
                  loans: [
                    { id: 4, number: "V-004", due_on: "2026-11-01", overdue: true, items: 2 },
                  ],
                },
              }),
            ),
            { status: 200 },
          ),
      ),
    );
    render(<TicketPage number={1042} />);
    expect(await screen.findByText("Im IT-Bestand")).toBeTruthy();
    expect(screen.getByRole("link", { name: /ST-007 Sachbearbeitung/ })).toBeTruthy();
    expect(screen.getByText(/AP-003 \(Raum 1\)/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "NB-9" })).toBeTruthy();
    expect(screen.getByText(/2 Geräte/)).toBeTruthy();
  });

  it("zeigt Tickets zur Stelle, fremde nur als Anzahl", async () => {
    render(
      <PersonTickets
        title="Tickets der Person"
        named={false}
        empty="Keine Tickets."
        data={{
          items: [
            { number: 1042, subject: "Drucker", status: "new", person: "", person_oid: null },
          ],
          hidden: 2,
          open: 1,
          total: 1,
        }}
      />,
    );
    expect(await screen.findByRole("link", { name: /Drucker/ })).toBeTruthy();
    expect(
      screen.getByText("2 weitere Tickets liegen in Bereichen, die du nicht siehst."),
    ).toBeTruthy();
  });
});

describe("Weiterleiten und Kennzeichnung", () => {
  it("kennzeichnet Antworten von Beteiligten, von außen und Weiterleitungen", () => {
    const t = ticket();
    expect(entryMarker({ ...entry("x", "inbound"), origin: "participant" }, t)).toBe(
      "Eingang von Beteiligten",
    );
    expect(entryMarker({ ...entry("x", "inbound"), origin: "external" }, t)).toBe(
      "Antwort von extern",
    );
    expect(entryMarker({ ...entry("x", "forward"), recipients: "service@example.com" }, t)).toBe(
      "Weitergeleitet nach außen · der Melder sieht das nicht",
    );
    expect(
      entryMarker({ ...entry("x", "reply"), recipients: "a@example.com, b@example.com" }, t),
    ).toBe("Antwort an Melder und Beteiligte");
  });

  it("zeigt bei jedem Eintrag, von wem an wen", () => {
    const t = ticket();
    expect(entryParties(entry("a", "inbound"), t)).toEqual({
      from: "M. Muster",
      to: ["IT"],
      cc: [],
    });
    expect(
      entryParties(
        { ...entry("r", "reply"), recipients: "b@example.com, M.Muster@example.com" },
        t,
      ),
    ).toEqual({ from: "Ina Beispiel (IT)", to: ["M. Muster"], cc: ["b@example.com"] });
    expect(entryParties(entry("n", "note"), t)).toEqual({
      from: "Ina Beispiel",
      to: ["Team IT"],
      cc: [],
    });
    expect(
      entryParties({ ...entry("f", "forward"), recipients: "service@example.com" }, t).to,
    ).toEqual(["service@example.com (extern)"]);
  });

  it("leitet eine Nachricht mit Text weiter", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST" && url.endsWith("/forward")) {
          bodies.push(JSON.parse(String(init.body)));
        }
        return new Response(JSON.stringify(ticket()), { status: 200 });
      }),
    );
    render(<TicketPage number={1042} />);
    await screen.findByText("Drucker druckt nicht");
    fireEvent.click(screen.getAllByRole("button", { name: "Weiterleiten" })[0] as HTMLElement);
    const panel = await screen.findByRole("region", { name: /Weiterleiten:/ });
    const send = within(panel).getByRole("button", { name: "Weiterleiten" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText(/^An/), {
      target: { value: "Service@Example.com, b@example.com" },
    });
    fireEvent.change(within(panel).getByLabelText(/Text dazu/), {
      target: { value: "Bitte prüf sie." },
    });
    fireEvent.click(send);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      to: ["service@example.com", "b@example.com"],
      text: "Bitte prüf sie.",
      entry_id: null,
      attachments: true,
    });
    expect(await screen.findByText(/Weitergeleitet an service@example.com/)).toBeTruthy();
  });
});
