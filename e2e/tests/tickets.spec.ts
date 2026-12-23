import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import {
  BASE_URL,
  expectNoA11yViolations,
  isPhone,
  loginAs,
  openMenu,
  chooseView,
  expectSelectionBarBelowList,
} from "./helpers";

// Tickets, Phase 1: Bereiche mit Rollen (Gruppen aus der Testquelle), Sichtbarkeit,
// Status und Zuständigkeit erst nach „Bestätigen“, interne Notizen, Einstellungen.

const HEADERS = { Origin: new URL(BASE_URL).origin };

/** Auf Tablet und Handy stehen die Angaben eingeklappt unter „Angaben“. */
async function openFacts(page: Page): Promise<void> {
  const toggle = page.locator("details.ticket-facts-toggle");
  if (
    (await toggle.count()) > 0 &&
    !(await toggle.evaluate((el) => (el as HTMLDetailsElement).open))
  ) {
    await toggle.locator("summary").click();
  }
}

function slug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "-");
}

/** Eigener Kontext, angemeldet mit den Rollen (für Vorbereitung über die API). */
async function apiAs(
  browser: Browser,
  roles: string[],
  name: string,
): Promise<APIRequestContext> {
  const context = await browser.newContext({ baseURL: BASE_URL });
  const response = await context.request.post("/auth/test-login", {
    data: { oid: slug(name), name, roles },
    headers: HEADERS,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  return context.request;
}

async function membership(
  api: APIRequestContext,
  group: string,
  name: string,
  member = true,
) {
  const response = await api.post("/api/tickets/test/membership", {
    data: { group_oid: group, oid: `test:${slug(name)}`, name, member },
    headers: HEADERS,
  });
  expect(response.ok()).toBe(true);
}

interface Setup {
  areaName: string;
  otherName: string;
  editor: string;
  other: string;
  group: string;
  number: number;
}

/** Zwei Bereiche: Gruppe mit „Bearbeiten“ im ersten, andere Person im zweiten; ein Ticket. */
async function setup(browser: Browser, stamp: string): Promise<Setup> {
  const manager = await apiAs(browser, ["Tickets.Verwaltung"], `Vera ${stamp}`);
  const editor = `Max ${stamp}`;
  const other = `Hans ${stamp}`;
  const group = randomUUID();
  const areaName = `IT ${stamp}`;
  const otherName = `Haustechnik ${stamp}`;
  const created = await manager.post("/api/tickets/settings/areas", {
    data: {
      name: areaName,
      mailbox: "it@example.com",
      admin: {
        role: "admin",
        kind: "person",
        oid: `test:${slug(`Ina ${stamp}`)}`,
        name: `Ina ${stamp}`,
      },
    },
    headers: HEADERS,
  });
  expect(created.status()).toBe(201);
  const area = (await created.json()) as { id: number };
  const grant = await manager.post(
    `/api/tickets/settings/areas/${area.id}/grants`,
    {
      data: { role: "edit", kind: "group", oid: group, name: "IT-Team" },
      headers: HEADERS,
    },
  );
  expect(grant.status()).toBe(201);
  const second = await manager.post("/api/tickets/settings/areas", {
    data: {
      name: otherName,
      admin: {
        role: "admin",
        kind: "person",
        oid: `test:${slug(other)}`,
        name: other,
      },
    },
    headers: HEADERS,
  });
  expect(second.status()).toBe(201);
  await membership(manager, group, editor);
  const editorApi = await apiAs(browser, ["Tickets.Nutzer"], editor);
  const ticket = await editorApi.post("/api/tickets", {
    data: {
      area_id: area.id,
      subject: `Drucker druckt nicht ${stamp}`,
      reporter_name: "M. Muster",
      reporter_mail: "m.muster@example.com",
      channel: "phone",
      body: "Seit heute früh kommen nur leere Seiten.",
    },
    headers: HEADERS,
  });
  expect(ticket.status()).toBe(201);
  const { number } = (await ticket.json()) as { number: number };
  return { areaName, otherName, editor, other, group, number };
}

test("Tickets: Status und Zuständigkeit gelten erst nach „Bestätigen“, Notiz bleibt intern", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  await loginAs(page, ["Tickets.Nutzer"], s.editor);

  await page.goto("/tickets");
  await expect(
    page.getByRole("heading", { level: 1, name: "Alle Tickets" }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Suchen", exact: true })
    .fill(`T-${s.number}`);
  const link = page.getByRole("link", { name: new RegExp(`T-${s.number}`) });
  // Lange Liste: der Kopf bleibt beim Scrollen stehen
  await expect(page.getByRole("region", { name: "Ticketliste" })).toHaveClass(
    /table-sticky/,
  );
  await expect(link).toBeVisible();
  await expectNoA11yViolations(page);
  // Ganze Zeile klickbar: Klick auf den Status öffnet das Ticket
  await page
    .getByRole("row", { name: new RegExp(`T-${s.number}`) })
    .locator('td[data-label="Status"]')
    .click();

  await expect(page).toHaveURL(new RegExp(`/tickets/${s.number}$`));
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  await expectNoA11yViolations(page);

  // Ändern, aber verwerfen: nichts gespeichert
  await page.getByLabel("Status").selectOption({ label: "In Arbeit" });
  await page.getByRole("button", { name: "Mir zuweisen" }).click();
  await expect(
    page.getByText(/Status: Neu → In Arbeit · Zuständig: niemand → Max/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await page.reload();
  await expect(page.getByLabel("Status")).toHaveValue("new");
  await expect(page.getByLabel("Zuständig")).toHaveValue("");

  // Jetzt bestätigen
  await page.getByLabel("Status").selectOption({ label: "In Arbeit" });
  await page.getByRole("button", { name: "Mir zuweisen" }).click();
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Änderung wurde gespeichert." }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Status")).toHaveValue("in_progress");
  await expect(page.getByText(/Status: Neu → In Arbeit/).first()).toBeVisible();

  // Interne Notiz mit Hinweis
  await page.getByRole("button", { name: /^Interne Notiz/ }).click();
  await expect(
    page.getByText("M. Muster sieht diesen Text nicht und bekommt keine Mail."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("textbox", { name: /^Interne Notiz/ })
    .fill("Toner ist bestellt");
  // Anhang an die Notiz: hochladen, dann mit der Notiz speichern
  await page.getByLabel("Anhänge (freiwillig)").setInputFiles({
    name: "Bestellung.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await expect(
    page.getByRole("button", { name: "Bestellung.pdf entfernen" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Interne Notiz speichern" }).click();
  await expect(page.getByText("Toner ist bestellt")).toBeVisible();
  await expect(page.getByText("Bestellung.pdf").first()).toBeVisible();
  await page
    .getByRole("group", { name: "Verlauf filtern" })
    .getByRole("button", { name: "Nur Nachrichten" })
    .click();
  await expect(page.getByText("Toner ist bestellt")).toBeHidden();

  // Gelöst mit Lösung (freiwillig), nur intern
  await page.getByLabel("Status").selectOption({ label: "Gelöst" });
  await page.getByLabel("Was wurde gemacht?").fill("Toner gewechselt.");
  await page.getByLabel("In der Mail an den Melder zeigen").uncheck();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Bestätigen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Änderung wurde gespeichert." }),
  ).toBeVisible();
  const facts = page.getByRole("complementary", { name: "Angaben zum Ticket" });
  await expect(facts.getByText("Toner gewechselt.")).toBeAttached();
  await expect(facts.getByText("nur intern")).toBeAttached();
});

test("Tickets: mehrere Tickets auf einmal übernehmen und lösen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  // Ein zweites Ticket im selben Bereich
  const editorApi = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  const second = await editorApi.post("/api/tickets", {
    data: {
      area_id: (
        (await (await editorApi.get("/api/tickets/me")).json()) as {
          areas: { id: number; name: string }[];
        }
      ).areas.find((entry) => entry.name === s.areaName)!.id,
      subject: `Monitor flackert ${stamp}`,
      reporter_name: "M. Muster",
      body: "Seit gestern.",
    },
    headers: HEADERS,
  });
  expect(second.status()).toBe(201);
  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto("/tickets");
  await page.getByRole("combobox", { name: "Suchen", exact: true }).fill(stamp);
  await expect(page.getByText("2 von 2 Tickets")).toBeVisible();
  // Sortieren und Gruppieren neben der Suche, in der Adresse und über alle Treffer
  await chooseView(page, "Sortieren", "betreff-ab");
  await expect(page).toHaveURL(/sortierung=betreff-ab/);
  await expect(page.locator("tbody tr").first()).toContainText(
    `Monitor flackert ${stamp}`,
  );
  await chooseView(page, "Gruppieren", "status");
  await expect(
    page.getByRole("button", { name: /^Neu\s*2 Tickets$/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  // Zurück zur Vorgabe: Adresse ohne Sortierung und Gruppe
  await chooseView(page, "Gruppieren", "keine");
  await chooseView(page, "Sortieren", "geaendert-ab");
  await expect(page).not.toHaveURL(/gruppe=|sortierung=/);
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await expect(bar).toContainText("2 Tickets ausgewählt");
  await expectSelectionBarBelowList(page);
  await expectNoA11yViolations(page);

  await bar.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("group", { name: "Mehrere Tickets bearbeiten" });
  await edit.getByLabel("Feld").selectOption("assignee");
  await edit.getByLabel("Neuer Wert").selectOption("ich");
  await edit.getByRole("button", { name: "Vorschau und bestätigen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("2 werden geändert");
  await expect(dialog).toContainText("Die Melder bekommen dazu keine Mail.");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "2 Tickets ändern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Tickets geändert" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await bar.getByRole("button", { name: "Bearbeiten" }).click();
  await edit.getByLabel("Feld").selectOption("status");
  await edit.getByLabel("Neuer Wert").selectOption("solved");
  await edit.getByRole("button", { name: "Vorschau und bestätigen" }).click();
  await dialog.getByRole("button", { name: "2 Tickets ändern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Tickets geändert" }),
  ).toBeVisible();
  // In der Auswahl „offen“ stehen sie nicht mehr
  await expect(
    page.getByText("Keine Tickets für diese Auswahl."),
  ).toBeVisible();
});

test("Tickets: fremder Bereich ist nicht sichtbar, auch nicht per Direktaufruf; Gruppe entzogen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);

  // Person aus dem anderen Bereich
  await loginAs(page, ["Tickets.Nutzer"], s.other);
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText(/Dieses Ticket gibt es nicht/)).toBeVisible();
  const api = await page.request.get(`/api/tickets/${s.number}`);
  expect(api.status()).toBe(404);

  // Mitglied verliert die Gruppe: danach kein Zugriff mehr
  const manager = await apiAs(browser, ["Tickets.Verwaltung"], `Vera ${stamp}`);
  const editor = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  expect((await editor.get(`/api/tickets/${s.number}`)).status()).toBe(200);
  await membership(manager, s.group, s.editor, false);
  expect((await editor.get(`/api/tickets/${s.number}`)).status()).toBe(404);
});

test("Tickets: Verschieben mit Übergabenotiz, der neue Bereich sieht die Notiz", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  await openFacts(page);
  await page
    .getByLabel("Verschieben nach")
    .selectOption({ label: s.otherName });
  await page.getByRole("button", { name: "Verschieben", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(
    "Nach dem Verschieben siehst du das Ticket nicht mehr.",
  );
  await dialog
    .getByLabel(/Übergabenotiz/)
    .fill("Heizung im Serverraum, bitte ansehen.");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Verschieben" }).click();
  await expect(
    page.getByText(/Das Ticket liegt jetzt im Bereich/),
  ).toBeVisible();

  // Im neuen Bereich steht die Notiz im Verlauf
  const target = await apiAs(browser, ["Tickets.Nutzer"], s.other);
  const detail = (await (
    await target.get(`/api/tickets/${s.number}`)
  ).json()) as {
    area: { name: string };
    entries: { kind: string; body: string }[];
  };
  expect(detail.area.name).toBe(s.otherName);
  expect(detail.entries.at(-1)).toMatchObject({
    kind: "note",
    body: "Heizung im Serverraum, bitte ansehen.",
  });
});

test("Tickets: Einstellungen nur mit Rolle; Ticket-Verwaltung sieht keine Tickets", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);

  await loginAs(page, ["Tickets.Verwaltung"], `Vera ${stamp}`);
  await page.goto("/tickets/einstellungen/bereiche");
  await expect(
    page.getByRole("heading", { level: 1, name: "Bereiche verwalten" }),
  ).toBeVisible();
  const areaPanel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 2, name: s.areaName }) });
  await expect(areaPanel).toBeVisible();
  // Bereich mit Tickets: nur abschalten, nicht löschen
  await expect(areaPanel).toContainText(
    "lässt sich nur abschalten, nicht löschen",
  );
  await expect(
    areaPanel.getByRole("button", { name: "Bereich löschen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  expect((await page.request.get(`/api/tickets/${s.number}`)).status()).toBe(
    404,
  );

  // Ohne Rolle: keine Einstellungen
  const nobody = await apiAs(browser, ["Tickets.Nutzer"], `Nora ${stamp}`);
  expect((await nobody.get("/api/tickets/settings")).status()).toBe(403);
  // Bearbeiten ohne Bereichsverwaltung: auch nicht
  const editor = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  expect((await editor.get("/api/tickets/settings")).status()).toBe(403);
});

function rawMail(subject: string, messageId: string, extra = ""): string {
  return (
    `From: M. Muster <m.muster@example.com>\r\nTo: it@example.com\r\nSubject: ${subject}\r\n` +
    `Message-ID: <${messageId}>\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\n` +
    "Seit heute früh kommen nur leere Seiten.\r\n"
  );
}

async function areaId(api: APIRequestContext, name: string): Promise<number> {
  const me = (await (await api.get("/api/tickets/me")).json()) as {
    areas: { id: number; name: string }[];
  };
  const found = me.areas.find((area) => area.name === name);
  expect(found).toBeTruthy();
  return found?.id ?? 0;
}

test("Tickets: Mail wird Ticket, Antwort landet im selben Ticket, Notiz erzeugt keine Mail", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  const area = await areaId(editor, s.areaName);

  const first = await editor.post("/api/tickets/test/mail", {
    data: {
      area_id: area,
      raw: rawMail(`Bildschirm flackert ${stamp}`, `m1-${stamp}@example.com`),
    },
    headers: HEADERS,
  });
  const created = (await first.json()) as {
    result: string;
    ticket_number: number;
  };
  expect(created.result).toBe("neu");
  const number = created.ticket_number;

  // Antwort über die Nummer im Betreff
  const reply = await editor.post("/api/tickets/test/mail", {
    data: {
      area_id: area,
      raw: rawMail(`AW: [#T-${number}] Bildschirm`, `m2-${stamp}@example.com`),
    },
    headers: HEADERS,
  });
  expect(
    ((await reply.json()) as { ticket_number: number }).ticket_number,
  ).toBe(number);

  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto(`/tickets/${number}`);
  await expect(page.getByText("Eingang vom Melder").first()).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Original-Mail/ }).first(),
  ).toBeVisible();

  // Interne Notiz: keine Mail
  await page.getByRole("button", { name: /^Interne Notiz/ }).click();
  await page
    .getByRole("textbox", { name: /^Interne Notiz/ })
    .fill("Nur für uns");
  await page.getByRole("button", { name: "Interne Notiz speichern" }).click();
  await expect(page.getByText("Nur für uns")).toBeVisible();
  let outbox = (await (
    await editor.get("/api/tickets/test/outbox", { params: { ticket: number } })
  ).json()) as { kind: string }[];
  expect(outbox).toEqual([]);

  // Am Seitenende liegt die Antwortleiste an ihrem Platz und verdeckt keine Links.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expectNoA11yViolations(page);

  // Antwort an den Melder
  await page.getByRole("button", { name: "Antworten", exact: true }).click();
  await expect(
    page.getByRole("list", { name: "An: gewählte Empfänger" }),
  ).toContainText("m.muster@example.com");
  // Weitere Adresse in Kopie wie im Mailprogramm
  const cc = page.getByRole("combobox", { name: /^Cc/ });
  await cc.fill("kollegin@example.com");
  await cc.press("Enter");
  await expect(
    page.getByRole("list", { name: "Cc: gewählte Empfänger" }),
  ).toContainText("kollegin@example.com");
  // Empfängerfelder mittig, damit die feste Kopfzeile am Handy nichts verdeckt
  await page
    .locator(".ticket-recipients")
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expectNoA11yViolations(page);
  await page
    .getByRole("textbox", { name: "Text der Antwort" })
    .fill("Bitte einmal neu starten.");
  await page
    .getByLabel("Status danach")
    .selectOption({ label: "Wartet auf Rückmeldung" });
  await page.getByRole("button", { name: "Senden", exact: true }).click();
  await expect(page.getByText("Antwort an den Melder")).toBeVisible();
  await expect(page.getByText("CC: kollegin@example.com")).toBeVisible();
  await expect(page.getByLabel("Status")).toHaveValue("waiting");
  outbox = (await (
    await editor.get("/api/tickets/test/outbox", { params: { ticket: number } })
  ).json()) as { kind: string }[];
  expect(outbox.map((mail) => mail.kind)).toEqual(["antwort"]);

  // „Weiterleiten“ am Eintrag: Symbol mittig neben dem Text
  const forwardButton = page
    .getByRole("button", { name: "Weiterleiten", exact: true })
    .first();
  const misalign = await forwardButton.evaluate((button) => {
    const icon = button.querySelector(".icon")!.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    return Math.abs(icon.top + icon.height / 2 - (box.top + box.height / 2));
  });
  expect(misalign).toBeLessThanOrEqual(1);

  // Weiterleiten: interner Eintrag, Melder bekommt nichts
  await page
    .getByRole("button", { name: "Weiterleiten", exact: true })
    .first()
    .click();
  const panel = page.getByRole("region", { name: /Weiterleiten:/ });
  await panel.getByLabel(/^An/).fill("service@example.com");
  await panel.getByLabel(/Text dazu/).fill("Bitte prüf sie.");
  // Am Seitenende liegt die Antwortleiste an ihrem Platz und verdeckt keine Knöpfe.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expectNoA11yViolations(page);
  await panel.getByRole("button", { name: "Weiterleiten" }).click();
  await expect(
    page
      .getByText("Weitergeleitet nach außen · der Melder sieht das nicht")
      .first(),
  ).toBeVisible();
  // Von wem an wen: der Empfänger ist als extern markiert
  await expect(
    page.getByText("service@example.com (extern)").first(),
  ).toBeVisible();
  outbox = (await (
    await editor.get("/api/tickets/test/outbox", { params: { ticket: number } })
  ).json()) as { kind: string }[];
  expect(outbox.map((mail) => mail.kind)).toEqual(["antwort", "weiterleitung"]);
});

test("Tickets: Mail an ein geschlossenes Ticket je nach Einstellung", async ({
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  const area = await areaId(editor, s.areaName);
  const number = s.number;
  // Ticket schließen
  const closed = await editor.patch(`/api/tickets/${number}`, {
    data: {
      expected_status: "new",
      expected_assignee_oid: null,
      status: "closed",
    },
    headers: HEADERS,
  });
  expect(closed.ok()).toBe(true);
  // Vorgabe: innerhalb von 14 Tagen wieder öffnen
  const reopened = await editor.post("/api/tickets/test/mail", {
    data: {
      area_id: area,
      raw: rawMail(`AW: [#T-${number}] x`, `z1-${stamp}@example.com`),
    },
    headers: HEADERS,
  });
  expect(
    ((await reopened.json()) as { ticket_number: number }).ticket_number,
  ).toBe(number);
  expect(
    (
      (await (await editor.get(`/api/tickets/${number}`)).json()) as {
        status: string;
      }
    ).status,
  ).toBe("in_progress");
  // Einstellung „immer neues Ticket“ (Bereichsverwaltung)
  const admin = await apiAs(browser, ["Tickets.Nutzer"], `Ina ${stamp}`);
  const current = (await (
    await admin.get(`/api/tickets/settings/areas/${area}/mail`)
  ).json()) as Record<string, unknown>;
  const keys = [
    "external_policy",
    "max_attachment_mb",
    "allowed_types",
    "processed_days",
    "ignored_days",
    "intake_log_days",
    "review_days",
    "reopen_policy",
    "reopen_days",
    "sender_name",
    "header_title",
    "signature",
    "ack_enabled",
    "ack_text",
    "mail_events",
  ];
  const body = Object.fromEntries(keys.map((key) => [key, current[key]]));
  body.reopen_policy = "new";
  expect(
    (
      await admin.put(`/api/tickets/settings/areas/${area}/mail`, {
        data: body,
        headers: HEADERS,
      })
    ).ok(),
  ).toBe(true);
  await editor.patch(`/api/tickets/${number}`, {
    data: {
      expected_status: "in_progress",
      expected_assignee_oid: null,
      status: "closed",
    },
    headers: HEADERS,
  });
  const fresh = await editor.post("/api/tickets/test/mail", {
    data: {
      area_id: area,
      raw: rawMail(`AW: [#T-${number}] x`, `z2-${stamp}@example.com`),
    },
    headers: HEADERS,
  });
  const result = (await fresh.json()) as {
    ticket_number: number;
    detail: string;
  };
  expect(result.ticket_number).not.toBe(number);
  expect(result.detail).toBe(`Bezug auf T-${number}`);
});

test("Tickets: Einstellungen zur E-Mail und „Letzte Eingänge“", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  const area = await areaId(editor, s.areaName);
  await editor.post("/api/tickets/test/mail", {
    data: {
      area_id: area,
      raw: rawMail(
        `Abwesend ${stamp}`,
        `o1-${stamp}@example.com`,
        "Auto-Submitted: auto-replied\r\n",
      ),
    },
    headers: HEADERS,
  });
  await loginAs(page, ["Tickets.Nutzer"], `Ina ${stamp}`);
  await page.goto("/tickets/einstellungen/email");
  const panel = page.locator("#inhalt");
  // Mit dem Postfach gesetzt: ältere Mails im Posteingang bleiben unberührt
  const since = panel.getByLabel(/^Mails ab/);
  await expect(since).not.toHaveValue("");
  await expect(
    panel.getByText(/Ältere Mails im Posteingang bleiben unberührt/),
  ).toBeVisible();
  await panel.getByRole("button", { name: "unbekannte erst prüfen" }).click();
  await panel
    .getByRole("button", { name: "E-Mail-Einstellungen speichern" })
    .click();
  await expect(
    page.getByText("Die Einstellungen zur E-Mail wurden gespeichert."),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Löschfristen des Eingangs stehen unter „Pflege“
  await page.getByRole("link", { name: "Pflege", exact: true }).click();
  await expect(
    panel.getByRole("spinbutton", {
      name: "„Zu prüfen“ ohne Entscheidung verwerfen nach",
    }),
  ).toHaveValue("30");
  await panel
    .getByRole("spinbutton", {
      name: "„Letzte Eingänge“ ohne Ticket löschen nach",
    })
    .fill("60");
  await panel
    .getByRole("button", { name: "Aufbewahrung des Eingangs speichern" })
    .click();
  await expect(
    page.getByText("Die Aufbewahrung des Eingangs wurde gespeichert."),
  ).toBeVisible();
  await expect(
    panel.getByText("Abwesenheitsnotiz oder automatische Antwort", {
      exact: false,
    }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Tickets: Zusammenführen, Textbaustein, ohne Fristen keine Frist", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const admin = await apiAs(browser, ["Tickets.Nutzer"], `Ina ${stamp}`);
  const editorApi = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  const id = await areaId(admin, s.areaName);
  const tpl = await admin.post(`/api/tickets/settings/areas/${id}/templates`, {
    data: {
      name: "Drucker gelöst",
      shortcut: "drucker",
      kind: "reply",
      status_after: "solved",
      body: "Hallo {Vorname}, der Drucker läuft wieder.",
    },
    headers: HEADERS,
  });
  expect(tpl.status()).toBe(201);
  const second = await editorApi.post("/api/tickets", {
    data: {
      area_id: id,
      subject: `Drucker immer noch ${stamp}`,
      reporter_name: "M. Muster",
      reporter_mail: "m.muster@example.com",
      channel: "phone",
      body: "Immer noch leere Seiten.",
    },
    headers: HEADERS,
  });
  expect(second.status()).toBe(201);
  const { number: dup } = (await second.json()) as { number: number };

  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto(`/tickets/${dup}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  // Bereich ohne Fristen: nirgends eine Frist
  await expect(page.getByText("Frist", { exact: false })).toHaveCount(0);

  // Textbaustein über /kürzel
  await page.getByRole("button", { name: "Antworten", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Text der Antwort" });
  await field.fill("/dru");
  await expect(
    page.getByRole("listbox", { name: "Textbausteine" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await field.press("Enter");
  await expect(field).toHaveValue("Hallo M., der Drucker läuft wieder.");
  await expect(page.getByLabel("Status danach")).toHaveValue("solved");
  await page
    .locator("form.ticket-reply-form")
    .getByRole("button", { name: "Einklappen" })
    .click();

  // Zusammenführen mit Bestätigung
  await page
    .getByRole("button", { name: "Zusammenführen", exact: true })
    .click();
  const candidate = page.getByRole("button", {
    name: new RegExp(`T-${s.number} Drucker druckt nicht`),
  });
  await expect(candidate).toBeVisible();
  await page
    .getByRole("checkbox", { name: "Melder benachrichtigen" })
    .uncheck();
  await expectNoA11yViolations(page);
  await candidate.click();
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(dialog).toContainText("nicht rückgängig");
  await dialog.getByRole("button", { name: "Zusammenführen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "wurde in" }),
  ).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Zusammengeführt in");
  // Abgeschlossen: weder Zusammenführen noch Status ändern
  await expect(
    page.getByRole("button", { name: "Zusammenführen", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Status")).toBeDisabled();
  await page.getByRole("link", { name: `T-${s.number}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/tickets/${s.number}$`));
  await expect(page.getByText(`aus T-${dup}`).first()).toBeVisible();
  await expect(page.getByText("Immer noch leere Seiten.")).toBeVisible();
});

test("Tickets: Einstellungen für Kategorien, Fristen und Textbausteine", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  await loginAs(page, ["Tickets.Nutzer"], `Ina ${stamp}`);
  await page.goto("/tickets/einstellungen/kategorien");
  const panel = page.locator("#inhalt");

  await panel.getByRole("textbox", { name: "Neue Kategorie" }).fill("Drucker");
  await panel.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Kategorie wurde angelegt." }),
  ).toBeVisible();

  await panel.getByRole("textbox", { name: "Neue Lösungsart" }).fill("Behoben");
  await panel.getByRole("button", { name: "Anlegen – Lösungsart" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Lösungsart wurde angelegt." }),
  ).toBeVisible();

  // Ungenutzte Kategorie lässt sich löschen, mit Bestätigung
  await panel
    .getByRole("textbox", { name: "Neue Kategorie" })
    .fill("Fehlgriff");
  await panel.getByRole("button", { name: "Anlegen", exact: true }).click();
  await panel
    .getByRole("button", { name: "Kategorie Fehlgriff löschen" })
    .click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Kein Ticket hat die Kategorie.");
  await expectNoA11yViolations(page);
  await confirm.getByRole("button", { name: "Löschen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Kategorie „Fehlgriff“ wurde gelöscht." }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Kategorie Fehlgriff löschen" }),
  ).toHaveCount(0);

  await panel
    .getByRole("checkbox", { name: "Fristen in diesem Bereich verwenden" })
    .check();
  await expect(
    panel.getByRole("textbox", { name: "Lösung bei Hoch in Stunden" }),
  ).toBeVisible();
  // Felder nicht unter der festen Kopfzeile prüfen
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  await panel.getByRole("button", { name: "Fristen speichern" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Fristen wurden gespeichert." }),
  ).toBeVisible();

  // Textbausteine stehen im selben Reiter „Arbeit“
  await expect(page).toHaveURL(/\/tickets\/einstellungen\/arbeit/);
  await panel.getByRole("button", { name: "Textbaustein anlegen" }).click();
  await panel.getByLabel(/^Name( \*)?$/).fill("Drucker gelöst");
  await panel.getByLabel("Kürzel (ohne Schrägstrich)").fill("drucker");
  await panel.getByLabel(/^Text( \*)?$/).fill("Hallo {Vorname}, erledigt.");
  await expect(panel.getByText("Hallo Max, erledigt.")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  await panel.getByRole("button", { name: "Vorlage speichern" }).click();
  await expect(panel.getByText("/drucker")).toBeVisible();

  // Mit Fristen zeigt das Ticket eine Frist
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  await openFacts(page);
  await expect(page.getByText(/Lösung bis/)).toBeVisible();
});

test("Tickets: Übersicht, Aufbewahrung mit Ausnahme, Export und Protokoll", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);

  // Übersicht für Mitglieder
  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto("/tickets/uebersicht");
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  const tiles = page.getByRole("list", { name: "Kennzahlen" });
  await expect(tiles.getByRole("link", { name: /^Offen/ })).toBeVisible();
  await expect(tiles.getByText("Überfällig")).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expect(
    page.getByRole("link", { name: "Als Excel exportieren" }),
  ).toHaveCount(0);

  // Bereichsverwaltung: eigene Regel mit Vorschau und Bestätigung
  await loginAs(page, ["Tickets.Nutzer"], `Ina ${stamp}`);
  // alter Reiter „Aufbewahrung“ führt auf „Pflege“
  await page.goto("/tickets/einstellungen/aufbewahrung");
  await expect(page).toHaveURL(/\/tickets\/einstellungen\/pflege/);
  const panel = page.locator("#inhalt");
  await panel.getByRole("radio", { name: "Eigene Regel" }).check();
  await panel
    .getByRole("checkbox", {
      name: "Nach einer Frist anonymisieren oder löschen",
    })
    .check();
  await panel.getByRole("spinbutton", { name: "Nach", exact: true }).fill("2");
  await panel.getByRole("combobox", { name: "Einheit" }).selectOption("years");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  await panel
    .getByRole("button", { name: "Aufbewahrung speichern", exact: true })
    .click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(
    "2 Jahre nach dem Schließen anonymisieren",
  );
  await expect(dialog).toContainText("Beim nächsten Lauf betroffen: 0 Tickets");
  await dialog.getByRole("button", { name: "Aufbewahrung speichern" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Aufbewahrung des Bereichs wurde gespeichert." }),
  ).toBeVisible();
  await expect(panel.getByText(/Wirksam jetzt: 2 Jahre/)).toBeVisible();

  // Ausnahme am Ticket
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  await openFacts(page);
  await expect(
    page.getByText("2 Jahre nach dem Schließen anonymisieren"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ausnahme setzen" }).click();
  await page.getByLabel("Begründung").fill("Gewährleistung");
  await page
    .getByRole("complementary", { name: "Angaben zum Ticket" })
    .getByRole("button", { name: "Ausnahme setzen" })
    .click();
  await expect(page.getByText(/Ausnahme bis/)).toBeVisible();
  await expect(page.getByText(/Gewährleistung/)).toBeVisible();
  await expectNoA11yViolations(page);

  // Export nur für die Bereichsverwaltung
  await page.goto("/tickets?ansicht=all");
  const link = page.getByRole("link", { name: "Als Excel exportieren" });
  await expect(link).toHaveAttribute(
    "href",
    /\/api\/tickets\/export\?view=all/,
  );
  const file = await page.request.get((await link.getAttribute("href")) ?? "");
  expect(file.status()).toBe(200);
  expect(file.headers()["content-disposition"]).toContain("attachment");

  // Rechte und Protokoll unter „Alle Bereiche und Rechte“
  await page.goto("/tickets/einstellungen/bereiche");
  await expect(
    page.getByRole("heading", { level: 1, name: "Bereiche verwalten" }),
  ).toBeVisible();
  const log = page.getByRole("region", { name: "Protokoll" });
  await expect(log.getByText("Export als Excel").first()).toBeVisible();
  await expect(log.getByText("Ausnahme gesetzt").first()).toBeVisible();
  await expect(
    log.getByText("Aufbewahrung des Bereichs geändert").first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Rollen", exact: true })
      .getByText(s.areaName),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Tickets: Melder im IT-Bestand nur mit Rechten dort; Melder frei eintragbar", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);

  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  await expect(page.getByText("Im IT-Bestand", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Gerät verknüpfen")).toHaveCount(0);

  await loginAs(page, ["Tickets.Nutzer", "Bestand.Reader"], s.editor);
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  await openFacts(page);
  await expect(page.getByText("Im IT-Bestand", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Keine Stelle im IT-Bestand gefunden."),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Neues Ticket: Name frei eintragbar, auch ohne Vorschläge aus Entra
  await page.goto("/tickets/neu");
  await page
    .getByRole("combobox", { name: "Name oder Mailadresse" })
    .fill("Paul Beispiel");
  await expect(
    page.getByRole("combobox", { name: "Name oder Mailadresse" }),
  ).toHaveValue("Paul Beispiel");
  await expectNoA11yViolations(page);
});

test("Tickets: neues Ticket persönlich, mit Hinweis auf offene Tickets und „Anlegen und nächstes“", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const mail = `neu-${stamp.toLowerCase()}@example.com`;
  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto("/tickets/neu");
  await expect(
    page.getByRole("heading", { level: 1, name: "Neues Ticket" }),
  ).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "Einordnen" }),
  ).toBeVisible();

  const fill = async (subject: string) => {
    await page
      .getByRole("combobox", { name: "Name oder Mailadresse" })
      .fill("Paula Beispiel");
    await page.getByLabel(/^Mailadresse( \*)?$/).fill(mail);
    await page.getByRole("textbox", { name: "Betreff" }).fill(subject);
    await page
      .getByRole("textbox", { name: "Anliegen" })
      .fill("Seit heute früh.");
  };
  await fill(`Erstes ${stamp}`);
  await page.getByRole("button", { name: "Persönlich" }).click();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Anlegen und nächstes" }).click();
  await expect(page.getByText(/Ticket \d+ ist angelegt\./)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Betreff" })).toHaveValue("");

  // Dieselbe Person noch einmal: Hinweis auf das offene Ticket
  await fill(`Zweites ${stamp}`);
  await expect(
    page.getByText(/Es gibt schon ein offenes Ticket/),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: new RegExp(`Erstes ${stamp}`) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Ticket anlegen" }).click();
  await expect(page).toHaveURL(/\/tickets\/\d+$/);
  await expect(page.getByText("Persönlich erfasst")).toBeVisible();
});

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("Tickets: eingebettete Bilder groß ansehen, Textanhang als Auszug", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  const area = await areaId(editor, s.areaName);
  const log = Buffer.from("Zeile 1: Akku 0 %\nZeile 2: kein Netzteil").toString(
    "base64",
  );
  const raw =
    `From: M. Muster <m.muster@example.com>\r\nTo: it@example.com\r\n` +
    `Subject: Netzteil ${stamp}\r\nMessage-ID: <bild-${stamp}@example.com>\r\nMIME-Version: 1.0\r\n` +
    'Content-Type: multipart/mixed; boundary="M"\r\n\r\n' +
    '--M\r\nContent-Type: multipart/related; boundary="R"\r\n\r\n' +
    "--R\r\nContent-Type: text/html; charset=utf-8\r\n\r\n" +
    '<p>So sieht es aus: <img src="cid:img1@x"> Danke!</p>\r\n' +
    "--R\r\nContent-Type: image/png\r\nContent-ID: <img1@x>\r\nContent-Disposition: inline\r\n" +
    `Content-Transfer-Encoding: base64\r\n\r\n${PNG_1PX}\r\n--R--\r\n` +
    '--M\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename="protokoll.log"\r\n' +
    `Content-Transfer-Encoding: base64\r\n\r\n${log}\r\n--M--\r\n`;
  const created = await editor.post("/api/tickets/test/mail", {
    data: { area_id: area, raw },
    headers: HEADERS,
  });
  const number = ((await created.json()) as { ticket_number: number })
    .ticket_number;

  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto(`/tickets/${number}`);
  await expect(page.getByText("Bilder in der Nachricht")).toBeVisible();
  await expectNoA11yViolations(page);

  // „Bild 1“ im Text öffnet das Bild groß
  await page
    .getByRole("button", { name: "Bild 1 groß anzeigen" })
    .first()
    .click();
  const viewer = page.getByRole("dialog", { name: "Bild 1" });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("img", { name: "Bild 1" })).toBeVisible();
  await expect(
    viewer.getByRole("link", { name: "Herunterladen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // Textdatei als Auszug
  await page.getByRole("button", { name: "protokoll.log ansehen" }).click();
  const text = page.getByRole("dialog", { name: "protokoll.log" });
  await expect(text.getByText(/Zeile 2: kein Netzteil/)).toBeVisible();
  await text.getByRole("button", { name: "Schließen" }).click();
  await expect(text).toBeHidden();
});

test("Tickets: Leiste „Favoriten“ und „Geöffnet“, Einstellung im Konto", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();

  const menu = await openMenu(page);
  const opened = menu.getByRole("list", { name: "Geöffnet" });
  const link = opened.getByRole("link", { name: new RegExp(`T-${s.number}`) });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(menu.getByText("Neu", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);

  // Stern: oben unter „Favoriten“
  await menu.getByRole("button", { name: `T-${s.number} als Favorit` }).click();
  await expect(
    menu
      .getByRole("list", { name: "Favoriten" })
      .getByRole("link", { name: new RegExp(`T-${s.number}`) }),
  ).toBeVisible();
  await expect(
    menu.getByRole("button", { name: "Geöffnet · 0" }),
  ).toBeVisible();
  // X: aus der Liste
  await menu
    .getByRole("button", { name: `T-${s.number} aus der Liste nehmen` })
    .click();
  await expect(
    menu.getByRole("button", { name: "Favoriten · 0" }),
  ).toBeVisible();
  if (isPhone(page)) {
    await page.keyboard.press("Escape");
  }

  // Konto › Tickets: normale Ansicht, Status ausgeschrieben
  await page.goto("/konto");
  const settings = page.getByRole("region", { name: /^Tickets/ });
  // Die Auswahl gilt, sobald der Server gespeichert hat
  await settings.getByRole("radio", { name: "Normal" }).click();
  await expect(settings.getByRole("radio", { name: "Normal" })).toBeChecked();
  await expect(
    page.getByRole("status").filter({ hasText: "Gespeichert." }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto(`/tickets/${s.number}`);
  await expect(page.getByText("Anruf erfasst")).toBeVisible();
  const again = await openMenu(page);
  await expect(
    again
      .getByRole("list", { name: "Geöffnet" })
      .getByText("Neu", { exact: true }),
  ).toBeVisible();
  // Zurück auf kompakt, damit andere Läufe gleich starten
  await page.request.put("/api/tickets/leiste/einstellungen", {
    data: { limit: 15, compact: true },
    headers: { Origin: BASE_URL },
  });
});

test("Tickets: Erfolge einschalten, Lösung zählt, Vitrine für Kolleginnen und Kollegen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const manager = await apiAs(browser, ["Tickets.Verwaltung"], `Vera ${stamp}`);
  const colleague = `Kim ${stamp}`;
  await membership(manager, s.group, colleague);

  await loginAs(page, ["Tickets.Nutzer"], s.editor);
  await page.goto("/tickets/erfolge");
  await expect(
    page.getByRole("heading", { level: 1, name: "Meine Erfolge" }),
  ).toBeVisible();
  // Gespeichert wird sofort; das Häkchen steht, sobald der Server bestätigt
  await page.getByRole("checkbox", { name: "Erfolge sammeln" }).click();
  await expect(
    page.getByRole("heading", { name: "Gesamtstufe 0" }),
  ).toBeVisible();

  // Lösung mit Beschreibung: zählt für „Chronist“
  const editor = await apiAs(browser, ["Tickets.Nutzer"], s.editor);
  const solved = await editor.patch(`/api/tickets/${s.number}`, {
    data: {
      expected_status: "new",
      expected_assignee_oid: null,
      status: "solved",
      change_assignee: true,
      assignee_oid: `test:${slug(s.editor)}`,
      solution: { text: "Toner getauscht.", public: false },
    },
    headers: HEADERS,
  });
  expect(solved.status()).toBe(200);

  await page.reload();
  const card = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "Chronist" }),
  });
  await expect(card.getByText("Holz I · 1/30")).toBeVisible();
  await card.getByRole("button", { name: "In die Vitrine" }).click();
  await expect(page.getByText("In die Vitrine gestellt.")).toBeVisible();
  // Glasvitrine mit sechs Plätzen; der neue Platz ist gewählt, daneben die Angaben
  await expect(
    page.getByRole("heading", { name: "Vitrine · 1 von 6" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Platz 1: Chronist, Holz I" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /^Platz \d: / })).toHaveCount(
    6,
  );
  await page.getByRole("button", { name: "Platz 2: frei" }).click();
  await expect(
    page.getByRole("heading", { name: "Freier Platz" }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Mitglieder meiner Bereiche" }).click();
  await expect(
    page.getByText("Mitglieder deiner Bereiche sehen jetzt deine Vitrine."),
  ).toBeVisible();
  // Auf dem Handy liegt sonst die feste Kopfzeile über dem Info-Symbol der Überschrift
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);

  // Kollegin öffnet über den Namen das Profil und sieht die Vitrine in ihrem eigenen Stil
  await loginAs(page, ["Tickets.Nutzer"], colleague);
  await page.goto(`/tickets/${s.number}`);
  await page.getByRole("link", { name: s.editor, exact: true }).first().click();
  await expect(page).toHaveURL(/\/personen\//);
  await expect(
    page.getByRole("heading", { level: 1, name: s.editor }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vitrine" })).toBeVisible();
  await expect(
    page.locator(".vitrine-schild").filter({ hasText: "Chronist" }),
  ).toContainText("Holz I");
  await expect(page.getByText(/· Gesamtstufe 1$/)).toBeVisible();
  await expectNoA11yViolations(page);
});
