import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEntriesPage } from "./EntriesPage";
import {
  daysText,
  splitName,
  tooEarly,
  workdaysBefore,
  type Entry,
  type EntryOptions,
  type EntryTask,
  type EntryStep,
  type EntrySummary,
} from "./entriesApi";
import { EntryTemplatesPage } from "./EntryTemplatesPage";
import { today } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** Ein erster Tag in zwei Monaten: Weiter als zwei Jahre voraus lehnt die Maske ab. */
const SOON = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

const summary: EntrySummary = {
  id: 5,
  name: "Ina Beispiel",
  person_oid: null,
  person_upn: "",
  first_day: "2099-02-02",
  position: {
    id: 4,
    number: "ST-004",
    name: "Sachbearbeitung",
    department: "Einkauf",
    department_ref: { id: 1, name: "Einkauf", color: "rot", short: "EK" },
    license_id: null,
  },
  state: "offen",
  areas: [
    { area: "lizenz", open: 1, total: 1 },
    { area: "bestand", open: 1, total: 2 },
    { area: "software", open: 2, total: 2 },
  ],
  due: 1,
  mine: true,
  created_at: "2026-12-01T08:00:00Z",
};
const closed: EntrySummary = {
  ...summary,
  id: 6,
  name: "Udo Muster",
  state: "abgeschlossen",
  mine: false,
  due: 0,
};
const task = {
  due: "2099-01-19",
  waiting: false,
  done_at: null,
  done_by: "",
  done_by_oid: null,
  can_finish: false,
  can_reopen: false,
  can_drop: false,
  groups: [],
  can_assign: false,
};
const entry: Entry = {
  ...summary,
  first_name: "Ina",
  last_name: "Beispiel",
  lead_oid: null,
  lead_name: "",
  template_name: "Büroarbeitsplatz",
  can_decide: true,
  can_account: true,
  number: "E-5",
  issues: [],
  packages: null,
  account_hints: [],
  account_inactive: false,
  mail: null,
  tasks: [
    { ...task, id: 1, kind: "konto", title: "Konto in Entra anlegen", area: "lizenz" },
    {
      ...task,
      id: 2,
      kind: "geraete",
      title: "Geräte ausgeben",
      area: "bestand",
      waiting: true,
      can_drop: true,
    },
    {
      ...task,
      id: 3,
      kind: "eigen",
      title: "Arbeitsplatz einrichten",
      area: "bestand",
      due: "2020-01-02",
      can_finish: true,
      can_drop: true,
    },
  ],
  events: [
    { at: "2026-12-01T08:00:00Z", text: "Angelegt", user_name: "Alex Beispiel", user_oid: null },
  ],
};
const step = (kind: EntryStep["kind"], days: number, id: string = kind): EntryStep => ({
  id,
  kind,
  title: kind === "eigen" ? "Karte" : kind,
  area: "bestand",
  days,
  needs_account: false,
});
const options: EntryOptions = {
  templates: [
    {
      id: 1,
      name: "Büroarbeitsplatz",
      steps: [step("konto", 10), step("stelle", 10), step("eigen", 0, "karte")],
      has_mail: false,
    },
  ],
  positions: [{ ...summary.position!, id: 9, number: "ST-009", person_text: "Muster, Eva" }],
  occupied: [{ ...summary.position!, id: 4, number: "ST-004", holder: "Udo Alt" }],
  departments: [{ id: 2, name: "Einkauf" }],
};

function stub(answers: Record<string, unknown> = {}) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const known: Record<string, unknown> = {
    "/api/inventory/entries": { entries: [summary, closed] },
    "/api/inventory/entries/options": options,
    "/api/inventory/entry-templates": { templates: options.templates },
    ...answers,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      // Nur eine Abfrage, sie ändert nichts
      if (url.endsWith("/leaving/software")) {
        return Promise.resolve(new Response("[]", { status: 200 }));
      }
      if (method !== "GET") {
        calls.push({ method, url, body: init?.body ? JSON.parse(init.body as string) : null });
      }
      const body = method === "GET" ? (known[url] ?? entry) : entry;
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}

async function openSheet() {
  window.history.replaceState(null, "", "/bestand/eintritte?auswahl=5");
  render(<StaffEntriesPage roles={["Bestand.Editor"]} />);
  await screen.findByRole("heading", { name: "Lizenzverwaltung" });
}

async function confirm(action: string) {
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: action }));
}

const type = (label: RegExp, value: string) =>
  fireEvent.change(
    within(screen.getByRole("dialog", { name: /anlegen|ändern|ergänzen/ })).getByLabelText(label),
    {
      target: { value },
    },
  );

describe("Eintritte: rechnen", () => {
  it("zählt Arbeitstage ohne Wochenende", () => {
    expect(workdaysBefore("2027-02-01", 0)).toBe("2027-02-01");
    expect(workdaysBefore("2027-02-01", 1)).toBe("2027-01-29");
    expect(workdaysBefore("2027-02-01", 10)).toBe("2027-01-18");
    expect(workdaysBefore("", 3)).toBe("");
  });

  it("nennt Fristen und findet Aufgaben vor dem Konto", () => {
    expect([0, 1, 5].map(daysText)).toEqual([
      "am ersten Tag",
      "1 Arbeitstag vorher",
      "5 Arbeitstage vorher",
    ]);
    const early = { ...step("eigen", 12), needs_account: true };
    expect(tooEarly([step("konto", 10), early, step("eigen", 20, "x")])).toEqual([early]);
  });

  it("teilt Namen in beiden Schreibweisen", () => {
    expect(splitName("Muster, Eva")).toEqual({ first: "Eva", last: "Muster" });
    expect(splitName("Eva Maria Muster")).toEqual({ first: "Eva Maria", last: "Muster" });
  });
});

describe("Eintritte: Liste", () => {
  it("zeigt offene mit Zahl je Bereich; die ganze Zeile öffnet das Blatt", async () => {
    stub();
    render(<StaffEntriesPage roles={["Bestand.Editor"]} />);
    const row = (await screen.findByRole("button", { name: "Ina Beispiel" })).closest("tr")!;
    expect(within(row).getByText("Software 2")).toBeTruthy();
    expect(within(row).getByText("1 fällig")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Udo Muster" })).toBeNull();
    fireEvent.click(within(row).getByText("Einkauf"));
    expect(await screen.findByRole("dialog", { name: "Eintritt: Ina Beispiel" })).toBeTruthy();
  });

  it("bietet Lesern weder Anlegen noch Vorlagen", async () => {
    stub();
    render(<StaffEntriesPage roles={["Bestand.Reader"]} />);
    await screen.findByRole("button", { name: "Ina Beispiel" });
    expect(screen.queryByRole("button", { name: "Eintritt anlegen" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Vorlagen" })).toBeNull();
  });

  it("öffnet mit dem Filter aus der Adresse", async () => {
    window.history.replaceState(null, "", "/bestand/eintritte?ansicht=geschlossen");
    stub();
    render(<StaffEntriesPage roles={["Bestand.Reader"]} />);
    expect(await screen.findByRole("button", { name: "Udo Muster" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ina Beispiel" })).toBeNull();
  });
});

describe("Eintritte: Blatt", () => {
  it("hakt eine Aufgabe ab und sagt, worauf andere warten", async () => {
    const calls = stub();
    await openSheet();
    expect(screen.getByText("Wartet auf das Konto in Entra.")).toBeTruthy();
    expect(screen.getByText(/überfällig seit/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Erledigt: Geräte ausgeben" })).toBeNull();
    // Von der Software gibt es hier nur die Zahl
    expect(screen.getByText(/Einzelheiten sieht nur/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Erledigt: Arbeitsplatz einrichten" }));
    await vi.waitFor(() =>
      expect(calls.map((call) => call.url)).toEqual(["/api/inventory/entries/5/tasks/3/done"]),
    );
  });

  it("bietet das Anlegen des Arbeitsplatzes an und nennt danach den Platz", async () => {
    const position = { id: 9, number: "ST-9", name: "Einkauf", department: "", license_id: null };
    const [first, second, third] = entry.tasks;
    const sheet = (changes: Partial<EntryTask>) => ({
      "/api/inventory/entries/5": {
        ...entry,
        position,
        tasks: [first!, second!, { ...third!, ...changes }],
      },
    });
    stub(sheet({ can_add_workplace: true }));
    await openSheet();
    expect(screen.getByRole("button", { name: "Arbeitsplatz anlegen" })).toBeTruthy();
    expect(screen.getByText(/ist die Stelle schon gewählt/)).toBeTruthy();
    cleanup();
    stub(
      sheet({
        done_at: "2026-12-02T08:00:00Z",
        workplaces: [{ id: 4, number: "AP-001", room: "Büro A01" }],
      }),
    );
    await openSheet();
    expect(screen.queryByRole("button", { name: "Arbeitsplatz anlegen" })).toBeNull();
    expect(screen.getByRole("link", { name: "AP-001" }).getAttribute("href")).toContain("/4");
    expect(screen.getByText(/, Büro A01/)).toBeTruthy();
  });

  it("sagt erst nach Rückfrage ab und lässt Aufgaben entfallen", async () => {
    const calls = stub();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Entfällt: Geräte ausgeben" }));
    expect(calls).toEqual([]);
    await confirm("Entfällt");
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const cancel = screen.getByRole<HTMLButtonElement>("button", { name: "Eintritt absagen" });
    await vi.waitFor(() => expect(cancel.disabled).toBe(false));
    fireEvent.click(cancel);
    await confirm("Absagen");
    await vi.waitFor(() => expect(calls[1]?.url).toBe("/api/inventory/entries/5/cancel"));
  });

  it("übernimmt ein Konto erst, wenn es gewählt ist", async () => {
    const oid = "aaaaaaaa-2222-3333-4444-555555555555";
    const calls = stub({
      "/api/inventory/entries/people?q=Ina": [
        { oid, name: "Ina Beispiel", upn: "ina@example.com", department: "", enabled: true },
      ],
    });
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Konto suchen" }));
    const dialog = await screen.findByRole("dialog", { name: "Konto bestätigen" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ja, das ist die Person" }));
    expect(calls).toEqual([]);
    expect(within(dialog).getByText("Such das Konto und wähl es aus.")).toBeTruthy();
    const field = within(dialog).getByRole("combobox");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "Ina" } });
    fireEvent.click(await screen.findByRole("option", { name: /Ina Beispiel/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Ja, das ist die Person" }));
    await vi.waitFor(() =>
      expect(calls).toEqual([
        { method: "POST", url: "/api/inventory/entries/5/account", body: { oid } },
      ]),
    );
  });

  it("ändert den ersten Tag und ergänzt eine Aufgabe", async () => {
    const calls = stub();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Angaben ändern" }));
    await screen.findByRole("dialog", { name: "Angaben ändern" });
    type(/^Erster Tag/, SOON);
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await vi.waitFor(() =>
      expect(calls[0]).toMatchObject({
        method: "PUT",
        body: { first_day: SOON, first_name: "Ina", position_id: 4 },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Aufgabe ergänzen" }));
    await screen.findByRole("dialog", { name: "Aufgabe ergänzen" });
    fireEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));
    expect(screen.getByText("1 Angabe fehlt noch.")).toBeTruthy();
    type(/^Aufgabe/, "Headset bestellen");
    fireEvent.click(screen.getByRole("button", { name: "Hinzufügen" }));
    await vi.waitFor(() =>
      expect(calls[1]?.body).toMatchObject({ title: "Headset bestellen", area: "bestand" }),
    );
  });
});

describe("Eintritte: Verknüpfungen", () => {
  const withTask = (change: Partial<Entry["tasks"][number]>, more: Partial<Entry> = {}): Entry => ({
    ...entry,
    person_oid: "aaaaaaaa-2222-3333-4444-555555555555",
    person_upn: "ina@example.com",
    ...more,
    tasks: [{ ...entry.tasks[2]!, ...change }],
  });
  const open = (value: Entry, roles: string[]) => {
    const calls = stub({ "/api/inventory/entries/5": value });
    window.history.replaceState(null, "", "/bestand/eintritte?auswahl=5");
    render(<StaffEntriesPage roles={roles} />);
    return calls;
  };

  it("führt zur Ausgabe mit der Person oder zeigt die angelegte", async () => {
    const device = { kind: "geraete", title: "Geräte ausgeben" } as const;
    open(withTask(device), ["Bestand.Editor"]);
    const link = await screen.findByRole("link", { name: "Ausgabe anlegen" });
    expect(link.getAttribute("href")).toBe("/bestand/ausgaben/neu?melder=ina%40example.com");
    cleanup();
    open(withTask(device, { issues: [{ id: 8, number: "A-0008", state: "bereit" }] }), [
      "Bestand.Editor",
    ]);
    expect((await screen.findByRole("link", { name: "A-0008" })).getAttribute("href")).toBe(
      "/bestand/ausgaben/8",
    );
    expect(screen.getByText("bereit zur Abholung")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ausgabe anlegen" })).toBeNull();
  });

  it("nennt Gruppe und fehlende Lizenzen, oder dass noch nichts geplant ist", async () => {
    const licence = { kind: "lizenz", area: "lizenz", title: "Lizenz" } as const;
    const packages = [{ name: "Büro", group: "lic-buero", shortage: "Büro: 1 zu wenig" }];
    open(withTask(licence, { packages }), ["Lizenzen.Verwaltung"]);
    expect(await screen.findByText("Gruppe: lic-buero")).toBeTruthy();
    expect(screen.getByText("Büro: 1 zu wenig")).toBeTruthy();
    cleanup();
    const position = { ...summary.position!, license_id: 12 };
    open(withTask(licence, { packages: [], position }), ["Lizenzen.Verwaltung"]);
    expect((await screen.findByRole("link", { name: "Paket planen" })).getAttribute("href")).toBe(
      "/m365/lizenzverwaltung/stellen?auswahl=12",
    );
  });

  it("setzt auf die Nutzerliste oder nennt die Gruppe in Entra", async () => {
    const software = { kind: "software", area: "software", title: "CAD: Zugang geben" } as const;
    const calls = open(withTask({ ...software, can_assign: true }), ["Software.Manager"]);
    fireEvent.click(await screen.findByRole("button", { name: /^Auf die Nutzerliste setzen/ }));
    await vi.waitFor(() => expect(calls[0]?.url).toBe("/api/inventory/entries/5/tasks/3/assign"));
    cleanup();
    open(withTask({ ...software, groups: ["app-cad", "app-cad-voll"] }), ["Software.Manager"]);
    expect(
      await screen.findByText(/in eine der Gruppen „app-cad“ oder „app-cad-voll“ auf/),
    ).toBeTruthy();
  });

  it("schlägt ein Konto mit gleichem Namen vor, bestätigt aber nichts von selbst", async () => {
    const oid = "aaaaaaaa-2222-3333-4444-555555555555";
    const hint = { oid, name: "Ina Beispiel", upn: "ina@example.com" };
    const calls = stub({
      "/api/inventory/entries/5": { ...entry, account_hints: [hint] },
      "/api/inventory/entries/people?q=ina%40example.com": [
        { ...hint, department: "Einkauf", enabled: true },
      ],
    });
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Konto suchen" }));
    const dialog = await screen.findByRole("dialog", { name: "Konto bestätigen" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ansehen: ina@example.com" }));
    expect(await within(dialog).findByText("Einkauf")).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Ja, das ist die Person" }));
    await vi.waitFor(() => expect(calls[0]?.body).toEqual({ oid }));
  });

  it("legt für einen Namen aus der Personalliste an oder lehnt ihn ab", async () => {
    const row = {
      position_id: 9,
      name: "Muster, Eva",
      number: "ST-009",
      title: "Sachbearbeitung",
      department: "Einkauf",
    };
    const calls = stub({ "/api/inventory/entries/reported": [row] });
    render(<StaffEntriesPage roles={["Lizenzen.Verwaltung"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Eintritt anlegen: Muster, Eva" }));
    const dialog = await screen.findByRole("dialog", { name: "Eintritt anlegen" });
    expect(within(dialog).getByLabelText<HTMLInputElement>(/^Vorname/).value).toBe("Eva");
    expect(within(dialog).getByLabelText<HTMLInputElement>(/^Nachname/).value).toBe("Muster");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Nicht nötig: / }));
    await confirm("Nicht nötig");
    await vi.waitFor(() => expect(calls[0]?.url).toBe("/api/inventory/entries/reported/9/decline"));
  });

  it("öffnet aus einem Ticket gleich das Anlegen und gibt das Ticket mit", async () => {
    const ticket = {
      number: 12,
      label: "T-12",
      subject: "Neue Kollegin",
      status_label: "Neu",
      area: "IT",
      created_at: "2026-12-01T08:00:00Z",
      reporter_match: false,
    };
    const calls = stub({ "/api/inventory/ticket-suggestions?q=12": [ticket] });
    window.history.replaceState(null, "", "/bestand/eintritte?neu=1&ticket=12");
    render(<StaffEntriesPage roles={["Bestand.Editor"]} />);
    const dialog = await screen.findByRole("dialog", { name: "Eintritt anlegen" });
    expect(await within(dialog).findByText(/T-12 Neue Kollegin/)).toBeTruthy();
    type(/^Vorname/, "Ina");
    type(/^Nachname/, "Neu");
    type(/^Erster Tag/, SOON);
    fireEvent.click(within(dialog).getByRole("radio", { name: /Neue Stelle/ }));
    type(/^Bezeichnung der Stelle/, "Empfang");
    fireEvent.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await vi.waitFor(() => expect(calls[0]?.body).toMatchObject({ ticket_number: 12 }));
    await vi.waitFor(() => expect(window.location.search).not.toContain("neu=1"));
  });
});

describe("Eintritte: anlegen", () => {
  async function openForm() {
    render(<StaffEntriesPage roles={["Bestand.Editor"]} />);
    await screen.findByRole("button", { name: "Ina Beispiel" });
    fireEvent.click(screen.getByRole("button", { name: "Eintritt anlegen" }));
    await screen.findByRole("dialog", { name: "Eintritt anlegen" });
  }
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Anlegen" }));

  it("prüft Pflichtangaben und schlägt den Namen von der Stelle vor", async () => {
    const calls = stub();
    await openForm();
    submit();
    expect(screen.getByText("4 Angaben fehlen noch.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /ST-009/ }));
    expect(screen.getByLabelText<HTMLInputElement>(/^Vorname/).value).toBe("Eva");
    type(/^Erster Tag/, today());
    expect(screen.getByText(/2 Aufgaben sind sofort fällig/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Karte/ }));
    submit();
    await vi.waitFor(() =>
      expect(calls[0]?.body).toEqual({
        first_name: "Eva",
        last_name: "Muster",
        first_day: today(),
        lead: null,
        template_id: 1,
        skip: ["karte"],
        position_id: 9,
        new_position: null,
        leave_on: null,
        confirm_duplicate: false,
        ticket_number: null,
      }),
    );
  });

  it("legt eine Nachfolge an einer besetzten Stelle mit letztem Tag an", async () => {
    const calls = stub();
    await openForm();
    type(/^Vorname/, "Eva");
    type(/^Nachname/, "Neu");
    type(/^Erster Tag/, SOON);
    fireEvent.click(screen.getByRole("radio", { name: /Besetzte Stelle übernehmen/ }));
    fireEvent.click(screen.getByRole("radio", { name: /ST-004.*Udo Alt/ }));
    submit();
    expect(calls).toEqual([]);
    expect(screen.getAllByText(/Wähl den letzten Tag der bisherigen Person/).length).toBeTruthy();
    type(/^Letzter Tag von Udo Alt/, today());
    expect(screen.getByText(/Keine Übergabezeit/)).toBeTruthy();
    type(/^Letzter Tag von Udo Alt/, SOON);
    expect(screen.getByText(/Übergabe vom/)).toBeTruthy();
    submit();
    await vi.waitFor(() =>
      expect(calls[0]?.body).toMatchObject({
        position_id: 4,
        new_position: null,
        leave_on: SOON,
      }),
    );
  });

  it("fragt bei einem doppelten Namen nach und legt eine neue Stelle mit an", async () => {
    const calls = stub();
    await openForm();
    type(/^Vorname/, "Ina");
    type(/^Nachname/, "Beispiel");
    type(/^Erster Tag/, today());
    fireEvent.click(screen.getByRole("radio", { name: /Neue Stelle/ }));
    type(/^Bezeichnung der Stelle/, "Empfang");
    submit();
    expect(calls).toEqual([]);
    expect(screen.getByText(/schon einen offenen Eintritt/)).toBeTruthy();
    submit();
    await vi.waitFor(() =>
      expect(calls[0]?.body).toMatchObject({
        position_id: null,
        new_position: { name: "Empfang", department_id: null },
        confirm_duplicate: true,
      }),
    );
  });
});

describe("Vorlagen für Eintritte", () => {
  async function edit() {
    render(<EntryTemplatesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Büroarbeitsplatz" }));
    return screen.findByRole("dialog", { name: "Vorlage bearbeiten" });
  }

  it("ordnet, ergänzt und speichert Aufgaben", async () => {
    const calls = stub();
    const dialog = await edit();
    // Konto und Stelle gehören immer dazu
    expect(within(dialog).queryByRole("button", { name: "konto entfernen" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Karte nach oben" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Eigene Aufgabe" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(calls).toEqual([]);
    expect(within(dialog).getByText("1 Angabe fehlt noch.")).toBeTruthy();
    fireEvent.change(within(dialog).getAllByPlaceholderText("Was ist zu tun?")[1]!, {
      target: { value: "Schulung" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await vi.waitFor(() => expect(calls[0]?.method).toBe("PUT"));
    const body = calls[0]?.body as { steps: EntryStep[] };
    expect(body.steps.map((row) => row.title)).toEqual(["konto", "Karte", "stelle", "Schulung"]);
  });

  it("lässt nichts vor dem Konto fällig werden, was es braucht", async () => {
    const calls = stub();
    const dialog = await edit();
    fireEvent.click(within(dialog).getByRole("button", { name: "Geräte ausgeben" }));
    const days = within(dialog).getAllByRole("spinbutton");
    fireEvent.change(days.at(-1)!, { target: { value: "20" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(within(dialog).getAllByText(/wäre aber vor ihm fällig/).length).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });

  it("nimmt Software mit Nutzerliste auf, jede nur einmal", async () => {
    const calls = stub({
      "/api/inventory/entry-templates/software": [{ id: 3, title: "CAD: Zugang geben" }],
    });
    const dialog = await edit();
    fireEvent.focus(await within(dialog).findByRole("combobox", { name: /Software aufnehmen/ }));
    fireEvent.click(await screen.findByRole("option", { name: "CAD: Zugang geben" }));
    fireEvent.focus(within(dialog).getByRole("combobox", { name: /Software aufnehmen/ }));
    expect(await screen.findByText(/Keine weitere Software/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await vi.waitFor(() => expect(calls[0]?.method).toBe("PUT"));
    const body = calls[0]?.body as { steps: EntryStep[] };
    expect(body.steps.at(-1)).toMatchObject({ kind: "software", quota_id: 3, id: "software-4" });
  });

  it("behält die letzte Vorlage und löscht andere nach Rückfrage", async () => {
    stub();
    render(<EntryTemplatesPage />);
    await screen.findByRole("button", { name: "Büroarbeitsplatz" });
    expect(screen.queryByRole("button", { name: /^Löschen/ })).toBeNull();
    cleanup();
    const second = { ...options.templates[0]!, id: 2, name: "Extern" };
    const calls = stub({
      "/api/inventory/entry-templates": { templates: [...options.templates, second] },
    });
    render(<EntryTemplatesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Löschen: Extern" }));
    await confirm("Löschen");
    await vi.waitFor(() =>
      expect(calls).toEqual([
        { method: "DELETE", url: "/api/inventory/entry-templates/2", body: {} },
      ]),
    );
  });
});

describe("Eintritte: Nachfolge", () => {
  const NEW = "aaaaaaaa-2222-3333-4444-555555555555";
  const OLD = "dddddddd-2222-3333-4444-555555555555";
  const succession = { replaces: "Udo Alt", replaces_oid: null, leave_on: SOON, taken_over: false };
  const next: Entry = {
    ...entry,
    person_oid: NEW,
    person_upn: "ina@example.com",
    succession,
    tasks: [
      {
        ...task,
        id: 7,
        kind: "wechsel",
        title: "Stelle übergeben",
        area: "bestand",
        can_take_over: true,
      },
    ],
  };
  const position = {
    id: 4,
    number: "ST-004",
    name: "Sachbearbeitung",
    person: { oid: OLD, name: "Udo Alt", upn: "udo@example.com" },
    hardware_list: [
      { id: 1, name: "Notebook alt" },
      { id: 2, name: "Notebook neu", owner: "Ina Beispiel", owner_oid: NEW },
      { id: 3, name: "Notebook fremd", owner: "Toni", owner_oid: OLD.replace("d", "e") },
    ],
  };
  const devices = {
    id: 4,
    number: "ST-004",
    name: "Sachbearbeitung",
    person_oid: OLD,
    person_name: "Udo Alt",
    devices: [
      { id: 1, name: "Notebook alt", kind: "Notebook", inventory_no: null, return_number: "" },
    ],
    others: [],
  };
  const answers = {
    "/api/inventory/entries": { entries: [{ ...summary, succession }] },
    "/api/inventory/entries/5": next,
    "/api/inventory/positions/4": position,
    "/api/inventory/positions/4/devices": devices,
  };

  it("übergibt die Stelle erst, wenn über jedes Gerät entschieden ist", async () => {
    const calls = stub(answers);
    window.history.replaceState(null, "", "/bestand/eintritte?auswahl=5");
    render(<StaffEntriesPage roles={["Bestand.Editor"]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Stelle übergeben" }));
    const dialog = await screen.findByRole("dialog", { name: "Stelle übergeben" });
    const choice = await within(dialog).findByLabelText(/^Notebook alt/);
    expect(
      within(dialog).getByText(/Schon ausgegeben an Ina Beispiel: Notebook neu\./),
    ).toBeTruthy();
    expect(within(dialog).getByText(/ist erst am/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Übergeben" }));
    expect(calls).toEqual([]);
    fireEvent.change(choice, { target: { value: "zurueck" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Übergeben" }));
    await vi.waitFor(() =>
      expect(calls).toEqual([
        {
          method: "POST",
          url: "/api/inventory/entries/5/takeover",
          body: {
            person_oid: OLD,
            holder: "Udo Alt",
            devices: [{ hardware_id: 1, person_oid: OLD, action: "zurueck", position_id: null }],
          },
        },
      ]),
    );
  });

  it("zeigt in Liste und Blatt, wen die neue Person ablöst, und ändert den letzten Tag", async () => {
    const calls = stub(answers);
    window.history.replaceState(null, "", "/bestand/eintritte?auswahl=5");
    render(<StaffEntriesPage roles={["Bestand.Editor"]} />);
    expect((await screen.findAllByText(/Nachfolge für/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Udo Alt").length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole("button", { name: "Angaben ändern" }));
    await screen.findByRole("dialog", { name: "Angaben ändern" });
    expect(screen.queryByRole("group", { name: /^Stelle/ })).toBeNull();
    type(/^Letzter Tag von Udo Alt/, today());
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await vi.waitFor(() => expect(calls[0]?.body).toMatchObject({ leave_on: today() }));
  });

  it("nennt Geräte, die ohne Konto der bisherigen Person mit der Stelle übergehen", async () => {
    const calls = stub({
      ...answers,
      "/api/inventory/entries/5": { ...next, account_inactive: true },
      "/api/inventory/positions/4": { ...position, person: null, person_text: "Udo Alt" },
    });
    window.history.replaceState(null, "", "/bestand/eintritte?auswahl=5");
    render(<StaffEntriesPage roles={["Bestand.Editor"]} />);
    expect(await screen.findByText(/in Entra deaktiviert oder gelöscht/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Stelle übergeben" }));
    const dialog = await screen.findByRole("dialog", { name: "Stelle übergeben" });
    expect(await within(dialog).findByText(/übernimmt sie: Notebook alt\./)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Übergeben" }));
    await vi.waitFor(() =>
      expect(calls[0]?.body).toEqual({ person_oid: null, holder: "Udo Alt", devices: [] }),
    );
  });
});
