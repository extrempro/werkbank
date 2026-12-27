import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry, EntryMailState } from "./entriesApi";
import { EntryMailSection } from "./EntryMailSection";
import { EntryMailsPage } from "./EntryMailsPage";
import type {
  MailPage,
  MailPreview,
  MailSettings,
  PageApproval,
  TemplateMail,
} from "./entryMailsApi";
import { PageApproval as PageApprovalBox } from "./PageApproval";
import { TemplateMailDialog } from "./TemplateMailDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const API = "/api/inventory/entry-mails";
const PAGE = "11111111-1111-1111-1111-111111111111";
const DRAFT = "22222222-2222-2222-2222-222222222222";

const preview: MailPreview = {
  subject: "Deine IT zum Start",
  sender: "IT-Service <it@example.com>",
  html: "<p>Hallo Mika</p>",
  files: ["VPN.pdf"],
  words: 420,
  long: true,
  left_out: ["VPN: Eine Live-Tabelle"],
  missing: 1,
  problem: "",
};
const page: MailPage = {
  id: PAGE,
  title: "VPN einrichten",
  state: "frei",
  approved_at: "2026-12-20T08:00:00Z",
  approved_by: "Alex Beispiel",
  templates: ["Büroarbeitsplatz"],
  readable: true,
};
const pages: MailPage[] = [
  page,
  { ...page, id: DRAFT, title: "Drucker", state: "offen", approved_at: null, templates: [] },
];

/** Antworten je „METHODE Adresse“; alles andere ist ein Fehler im Test. */
function stub(answers: Record<string, unknown>) {
  const calls: { key: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      calls.push({ key, body: init?.body ? JSON.parse(init.body as string) : null });
      const answer = answers[key];
      return Promise.resolve(
        new Response(JSON.stringify(answer ?? { detail: `Fehlt: ${key}` }), {
          status: answer === undefined ? 500 : 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}

describe("Freigabe an der Doku-Seite", () => {
  const approval: PageApproval = {
    in_mails: true,
    state: "geaendert",
    approved_at: "2026-12-20T08:00:00Z",
    approved_by: "Alex Beispiel",
    templates: ["Büroarbeitsplatz"],
    can_approve: true,
  };
  const data = {
    revision: 7,
    preview,
    changes: [
      { kind: "weg", text: "Alte Adresse" },
      { kind: "neu", text: "Neue Adresse" },
    ],
    more_changes: false,
    links: [{ text: "Hilfe", url: "https://hilfe.example.com" }],
    more_links: true,
    unknown: ["Raum"],
    secret: false,
  };
  const show = () => {
    const onFeedback = vi.fn();
    render(
      <PageApprovalBox pageId={PAGE} version="1" beforeOpen={vi.fn()} onFeedback={onFeedback} />,
    );
    return onFeedback;
  };

  it("bleibt auf Seiten außerhalb des Arbeitsbereichs weg", async () => {
    const calls = stub({ [`GET ${API}/pages/${PAGE}`]: { ...approval, in_mails: false } });
    show();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("zeigt Änderungen und gibt genau den gezeigten Stand frei", async () => {
    const calls = stub({
      [`GET ${API}/pages/${PAGE}`]: approval,
      [`GET ${API}/pages/${PAGE}/preview`]: data,
      [`POST ${API}/pages/${PAGE}/approve`]: { ...approval, state: "frei" },
    });
    const onFeedback = show();
    fireEvent.click(await screen.findByRole("button", { name: "Änderungen prüfen" }));
    const dialog = await screen.findByRole("dialog", { name: "Für Mails freigeben" });
    expect(await within(dialog).findByText("Neue Adresse")).toBeTruthy();
    expect(within(dialog).getByText(/\{Raum\}/)).toBeTruthy();
    expect(within(dialog).getByText("Hilfe: https://hilfe.example.com")).toBeTruthy();
    expect(within(dialog).getByText(/Es gibt noch mehr Links/)).toBeTruthy();
    expect(within(dialog).getByText(/Gilt sofort für neue und laufende/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Freigeben" }));
    await waitFor(() => expect(onFeedback).toHaveBeenCalled());
    expect(calls.at(-1)).toEqual({
      key: `POST ${API}/pages/${PAGE}/approve`,
      body: { revision: 7 },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lässt Seiten mit Zugangsdaten nicht freigeben", async () => {
    stub({
      [`GET ${API}/pages/${PAGE}`]: { ...approval, state: "offen" },
      [`GET ${API}/pages/${PAGE}/preview`]: { ...data, secret: true },
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Für Mails freigeben" }));
    expect(await screen.findByText(/anscheinend Zugangsdaten/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Freigeben" }).disabled).toBe(
      true,
    );
  });

  it("zeigt nach einem fremden Zwischenstand die neue Vorschau", async () => {
    const calls = stub({
      [`GET ${API}/pages/${PAGE}`]: approval,
      [`GET ${API}/pages/${PAGE}/preview`]: data,
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Änderungen prüfen" }));
    await screen.findByText("Neue Adresse");
    fireEvent.click(screen.getByRole("button", { name: "Freigeben" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await waitFor(() =>
      expect(calls.filter((call) => call.key.endsWith("/preview"))).toHaveLength(2),
    );
  });

  it("bietet ohne Rechte keine Knöpfe", async () => {
    stub({ [`GET ${API}/pages/${PAGE}`]: { ...approval, can_approve: false } });
    show();
    expect(await screen.findByText(/Freigeben darf, wer/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /prüfen|zurückziehen/ })).toBeNull();
  });
});

describe("Mail einer Vorlage", () => {
  const data: TemplateMail = {
    template: "Büroarbeitsplatz",
    steps: [{ id: "vpn", title: "VPN einrichten" }],
    mail: {
      subject: "Willkommen",
      parts: [{ page_id: null, text: "Hallo {Vorname}", form: "text", step: "weg" }],
    },
    space: "Onboarding",
    pages,
    placeholders: ["Vorname"],
  };
  const open = async (answer: TemplateMail = data) => {
    const calls = stub({
      [`GET ${API}/templates/3`]: answer,
      [`PUT ${API}/templates/3`]: answer,
      [`POST ${API}/preview`]: preview,
    });
    const onSaved = vi.fn();
    render(
      <TemplateMailDialog
        template={{ id: 3, name: "Büroarbeitsplatz" }}
        onSaved={onSaved}
        onClose={vi.fn()}
        onFail={vi.fn()}
      />,
    );
    await screen.findByRole("dialog", { name: /Büroarbeitsplatz/ });
    return { calls, onSaved };
  };

  it("nimmt nur freigegebene Seiten auf und speichert Reihenfolge, Form und Aufgabe", async () => {
    const { calls, onSaved } = await open();
    expect(screen.getByText(/Diese Aufgabe gibt es in der Vorlage nicht mehr/)).toBeTruthy();
    expect(screen.getByText(/Eine weitere ist noch nicht freigegeben/)).toBeTruthy();
    fireEvent.focus(screen.getByRole("combobox", { name: /Seite aufnehmen/ }));
    fireEvent.click(await screen.findByRole("option", { name: "VPN einrichten" }));
    expect(screen.queryByRole("option", { name: /Drucker/ })).toBeNull();
    const rows = screen.getAllByRole("listitem").filter((row) => row.matches(".mail-part"));
    const added = within(rows[1]!);
    fireEvent.click(added.getByRole("button", { name: "Als PDF im Anhang" }));
    fireEvent.change(added.getByLabelText("Kommt mit"), { target: { value: "vpn" } });
    fireEvent.click(added.getByRole("button", { name: "VPN einrichten nach oben" }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls.find((call) => call.key.startsWith("PUT"))?.body).toEqual({
      mail: {
        subject: "Willkommen",
        parts: [
          { page_id: PAGE, text: "", form: "pdf", step: "vpn" },
          { page_id: null, text: "Hallo {Vorname}", form: "text", step: "weg" },
        ],
      },
    });
  });

  it("zeigt die Vorschau je Beispielperson mit Hinweisen", async () => {
    const { calls } = await open();
    expect(await screen.findByText(/etwa 420 Wörtern/)).toBeTruthy();
    expect(screen.getByText(/Eine Seite fehlt in der Mail/)).toBeTruthy();
    expect(screen.getByText("VPN.pdf")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Nur mit Konto" }));
    await waitFor(() => {
      const sent = calls.filter((call) => call.key.startsWith("POST"));
      expect(sent.map((call) => (call.body as { steps: string[] }).steps)).toEqual([["vpn"], []]);
    });
  });

  it("speichert keine leere Mail, aber das Abschalten", async () => {
    const { calls, onSaved } = await open();
    fireEvent.click(screen.getByRole("button", { name: "Freier Text entfernen" }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(screen.getAllByText(/Nimm mindestens eine Seite/).length).toBeGreaterThan(0);
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls.find((call) => call.key.startsWith("PUT"))?.body).toEqual({ mail: null });
  });

  it("führt ohne Arbeitsbereich zu den Einstellungen", async () => {
    await open({ ...data, mail: null, space: "", pages: [] });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("link", { name: "Mails für Eintritte" })).toBeTruthy();
  });
});

describe("Mails eines Eintritts", () => {
  const mail: EntryMailState = {
    state: "geplant",
    at: null,
    to: "",
    error: "",
    retry_at: null,
    can_send: false,
    missing: 0,
    lead_state: "",
    lead_at: null,
    lead_missing: ["Geräte"],
    can_send_lead: false,
  };
  const entry = {
    id: 5,
    state: "offen",
    first_day: "2099-02-02",
    person_upn: "ina@example.com",
    lead_oid: "x",
    lead_name: "Toni Beispiel",
  } as Entry;
  const show = (state: Partial<EntryMailState>, run = vi.fn()) => {
    render(<EntryMailSection entry={entry} mail={{ ...mail, ...state }} busy={false} run={run} />);
    return run;
  };

  it("nennt Zeitpunkt und was der Führungskraft noch fehlt", () => {
    show({});
    expect(screen.getByText(/Geht am 2\.2\.2099 ab 7 Uhr/)).toBeTruthy();
    expect(screen.getByText(/Es fehlt noch: Geräte/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /verschicken/ })).toBeNull();
  });

  it("zeigt nach dem Verschicken den Text", async () => {
    stub({ [`GET ${API}/entries/5`]: { sent_text: "Hallo Ina", preview: null } });
    show({ state: "gesendet", at: "2099-02-02T07:00:00Z", to: "ina@example.com" });
    fireEvent.click(screen.getByRole("button", { name: "Text ansehen" }));
    expect(await screen.findByText("Hallo Ina")).toBeTruthy();
  });

  it("warnt bei unklarem Versand vor einer doppelten Mail", async () => {
    const run = show({ state: "unklar", at: "2099-02-02T07:00:00Z", can_send: true });
    fireEvent.click(screen.getByRole("button", { name: "Jetzt verschicken" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/doppelt/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Verschicken" }));
    await waitFor(() => expect(run).toHaveBeenCalled());
  });

  it("verschickt ohne nicht freigegebene Seiten nur nach Rückfrage", async () => {
    const calls = stub({ [`POST ${API}/entries/5/send`]: null });
    const run = vi.fn((action: () => Promise<unknown>) => action().catch(() => undefined));
    show({ state: "fehler", error: "Es fehlt etwas.", can_send: true, missing: 1 }, run);
    expect(screen.getByText(/Von selbst geht sie so nicht hinaus/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Jetzt verschicken" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/ohne diesen Inhalt/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Verschicken" }));
    await waitFor(() => expect(calls[0]?.body).toEqual({ incomplete: true }));
  });

  it("zeigt die Info an die Führungskraft vor dem Verschicken", async () => {
    stub({ [`GET ${API}/entries/5/lead`]: { ...preview, files: [], missing: 0 } });
    const run = show({ lead_missing: [], can_send_lead: true });
    fireEvent.click(screen.getByRole("button", { name: "Info ansehen und verschicken" }));
    fireEvent.click(await screen.findByRole("button", { name: "An Toni Beispiel verschicken" }));
    expect(run).toHaveBeenCalled();
  });
});

describe("Einstellungen der Mails", () => {
  const settings: MailSettings = {
    space_id: 4,
    space: "Onboarding",
    area_id: null,
    sender: "",
    signature: "",
    problem: "Es ist kein Mailserver eingerichtet.",
    lead_subject: "Alles bereit",
    lead_body: "Hallo",
    spaces: [{ id: 5, name: "Technik" }],
    areas: [
      { id: 2, name: "IT", sender: "IT-Service", mailbox: "it@example.com", signature: "Gruß" },
    ],
    pages,
    placeholders: ["Vorname"],
  };

  it("behält einen fremden Arbeitsbereich zur Wahl und speichert den Absender", async () => {
    const calls = stub({
      [`GET ${API}/settings`]: settings,
      [`PUT ${API}/settings`]: { ...settings, area_id: 2 },
    });
    render(<EntryMailsPage />);
    const own = await screen.findByRole("button", { name: "Onboarding" });
    expect(own.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Es ist kein Mailserver eingerichtet.")).toBeTruthy();
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "IT" }));
    expect(screen.getByText("IT-Service <it@example.com>")).toBeTruthy();
    expect(screen.getByText("Werden ein Ticket in diesem Bereich")).toBeTruthy();
    fireEvent.click(save);
    expect(await screen.findByText("Gespeichert.")).toBeTruthy();
    expect(calls.at(-1)?.body).toEqual({
      space_id: 4,
      area_id: 2,
      lead_subject: "Alles bereit",
      lead_body: "Hallo",
    });
  });

  it("zeigt Stand und Vorlagen je Seite", async () => {
    stub({ [`GET ${API}/settings`]: settings });
    render(<EntryMailsPage />);
    const table = await screen.findByRole("table", { name: "Seiten für Mails" });
    expect(within(table).getByRole("link", { name: "VPN einrichten" })).toBeTruthy();
    expect(within(table).getByText("nicht freigegeben")).toBeTruthy();
    expect(within(table).getByText("Büroarbeitsplatz")).toBeTruthy();
  });
});
