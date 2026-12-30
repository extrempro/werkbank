import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectNoA11yViolations,
  loginAs,
  pickFromList,
} from "./helpers";
import { ownRoom } from "./raeume";

const ORIGIN = new URL(BASE_URL).origin;
const EDITOR = ["Bestand.Editor"];

/** Tag in der Form JJJJ-MM-TT, `days` Tage nach heute. */
function dayFromNow(days: number): string {
  const day = new Date();
  day.setDate(day.getDate() + days);
  return day.toISOString().slice(0, 10);
}

/** Legt einen Eintritt mit eigener neuer Stelle an; jede Person ist je Lauf eindeutig. */
async function addEntry(page: Page, lastName: string): Promise<number> {
  const options = await page.request.get("/api/inventory/entries/options");
  const { templates } = await options.json();
  const answer = await page.request.post("/api/inventory/entries", {
    headers: { Origin: ORIGIN },
    data: {
      first_name: "Ina",
      last_name: lastName,
      first_day: dayFromNow(40),
      lead: null,
      template_id: templates[0].id,
      skip: [],
      position_id: null,
      new_position: { name: `Empfang ${lastName}`, department_id: null },
      confirm_duplicate: false,
    },
  });
  expect(answer.status(), await answer.text()).toBe(201);
  return (await answer.json()).id;
}

const unique = (name: string) =>
  `${name}-${test.info().project.name}-${Date.now()}`;

test("Rechte: lesen ja, anlegen und Vorlagen nein", async ({ page }) => {
  await loginAs(page, ["Tenant.Reader"], "Tom Tenant");
  expect((await page.request.get("/api/inventory/entries")).status()).toBe(403);

  await loginAs(page, ["Bestand.Reader"], "Lea Lesend");
  await page.goto("/bestand/eintritte");
  await expect(
    page.getByRole("heading", { level: 1, name: /Eintritte/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Eintritt anlegen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  const removed = await page.request.delete(
    "/api/inventory/entry-templates/1",
    {
      headers: { Origin: ORIGIN },
    },
  );
  expect(removed.status()).toBe(403);
});

test("Eintritt mit neuer Stelle anlegen", async ({ page }) => {
  await loginAs(page, EDITOR, "Bernd Bestand");
  const last = unique("Neu");
  await page.goto("/bestand/eintritte");
  await page.getByRole("button", { name: "Eintritt anlegen" }).click();
  const dialog = page.getByRole("dialog", { name: "Eintritt anlegen" });
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(dialog.getByText(/Angaben fehlen noch/)).toBeVisible();
  await expectNoA11yViolations(page);

  await dialog.getByLabel(/^Vorname/).fill("Ina");
  await dialog.getByLabel(/^Nachname/).fill(last);
  await dialog.getByLabel(/^Erster Tag/).fill(dayFromNow(40));
  await dialog.getByRole("radio", { name: /Neue Stelle/ }).check();
  await dialog.getByLabel(/^Bezeichnung der Stelle/).fill(`Empfang ${last}`);
  await expect(dialog.getByText("Konto in Entra anlegen")).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Anlegen" }).click();

  const sheet = page.getByRole("dialog", { name: `Eintritt: Ina ${last}` });
  await expect(sheet.getByText(/Wartet auf das Konto/).first()).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Aufgabe abhaken, ergänzen und absagen", async ({ page }) => {
  await loginAs(page, EDITOR, "Bernd Bestand");
  const last = unique("Ablauf");
  const id = await addEntry(page, last);
  await page.goto(`/bestand/eintritte?auswahl=${id}`);
  const sheet = page.getByRole("dialog", { name: `Eintritt: Ina ${last}` });
  await sheet
    .getByRole("button", { name: "Erledigt: Arbeitsplatz einrichten" })
    .click();
  await expect(
    sheet.getByRole("button", { name: /öffnen: Arbeitsplatz einrichten/ }),
  ).toBeVisible();

  await sheet.getByRole("button", { name: "Aufgabe ergänzen" }).click();
  const form = page.getByRole("dialog", { name: "Aufgabe ergänzen" });
  await form.getByLabel(/^Aufgabe/).fill("Headset bestellen");
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(
    sheet.getByText("Headset bestellen", { exact: true }),
  ).toBeVisible();

  await sheet.getByRole("button", { name: "Eintritt absagen" }).click();
  await confirmDialog(page, "Absagen", true);
  await expect(sheet.getByText("Abgesagt").first()).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Arbeitsplatz gleich aus der Aufgabe anlegen", async ({ page }) => {
  await loginAs(
    page,
    [...EDITOR, "Standorte.Admin"],
    "Bernd Bestand",
  );
  const last = unique("Platz");
  const room = `Büro ${last}`;
  await ownRoom(page, last, [room]);
  const id = await addEntry(page, last);
  await page.goto(`/bestand/eintritte?auswahl=${id}`);
  const sheet = page.getByRole("dialog", { name: `Eintritt: Ina ${last}` });
  await sheet.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Arbeitsplatz anlegen" });
  // Die Stelle des Eintritts ist schon gewählt, offen ist nur der Raum
  await expect(form.getByText(`Empfang ${last}`).first()).toBeVisible();
  await pickFromList(form, /^Raum/, room);
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  await expect(form).toBeHidden();
  await expect(
    page.getByText(/ist angelegt, die Aufgabe ist erledigt\./),
  ).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: /öffnen: Arbeitsplatz einrichten/ }),
  ).toBeVisible();
  await expect(sheet.getByText(`, ${room}`)).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Konto suchen und bestätigen", async ({ page }) => {
  // Die Tests haben keine Verbindung zu Entra, deshalb eine erfundene Trefferliste
  await loginAs(page, [...EDITOR, "Lizenzen.Verwaltung"], "Bernd Bestand");
  const last = unique("Konto");
  const id = await addEntry(page, last);
  await page.route("**/api/inventory/entries/people?*", (route) =>
    route.fulfill({
      json: [
        {
          oid: "aaaaaaaa-2222-3333-4444-555555555555",
          name: `Ina ${last}`,
          upn: "ina@example.com",
          department: "",
          enabled: true,
        },
      ],
    }),
  );
  await page.goto(`/bestand/eintritte?auswahl=${id}`);
  await page.getByRole("button", { name: "Konto suchen" }).click();
  const dialog = page.getByRole("dialog", { name: "Konto bestätigen" });
  await dialog.getByRole("combobox").fill("Ina");
  await page.getByRole("option", { name: new RegExp(last) }).click();
  await expectNoA11yViolations(page);
  // Der Server fragt Entra selbst und glaubt dem Browser nicht
  await dialog.getByRole("button", { name: "Ja, das ist die Person" }).click();
  await expect(dialog.getByRole("alert").first()).toBeVisible();
  const entry = await page.request.get(`/api/inventory/entries/${id}`);
  expect((await entry.json()).person_oid).toBeNull();
});

test("Vorlage kopieren, ändern und löschen", async ({ page }) => {
  await loginAs(page, EDITOR, "Bernd Bestand");
  const name = unique("Vorlage");
  await page.goto("/bestand/eintrittsvorlagen");
  await expect(
    page.getByRole("heading", { level: 1, name: /Vorlagen für Eintritte/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "Kopieren: Büroarbeitsplatz" })
    .click();
  const dialog = page.getByRole("dialog", { name: /Vorlage/ });
  await dialog.getByLabel(/^Name/).fill(name);
  await dialog.getByRole("button", { name: "Eigene Aufgabe" }).click();
  await dialog.getByPlaceholder("Was ist zu tun?").last().fill("Schulung");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: /^(Speichern|Anlegen)$/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: `Löschen: ${name}` }).click();
  await confirmDialog(page, "Löschen", true);
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("Software in die Vorlage aufnehmen, die Aufgabe wartet auf das Konto", async ({
  page,
}) => {
  await loginAs(page, [...EDITOR, "Software.Manager"], "Bernd Bestand");
  const headers = { Origin: ORIGIN };
  const program = unique("Zeichenprogramm");
  const created = await page.request.post("/api/software", {
    data: { name: program, is_package: true },
    headers,
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id: software } = await created.json();
  const added = await page.request.post(`/api/software/${software}/quotas`, {
    data: { name: "Vollversion", model: "person", quantity: 5 },
    headers,
  });
  expect(added.ok(), await added.text()).toBeTruthy();

  const name = unique("Technik");
  await page.goto("/bestand/eintrittsvorlagen");
  await page
    .getByRole("button", { name: "Kopieren: Büroarbeitsplatz" })
    .click();
  const dialog = page.getByRole("dialog", { name: /Vorlage/ });
  await dialog.getByLabel(/^Name/).fill(name);
  const title = `${program} (Vollversion): Zugang geben`;
  await dialog
    .getByRole("combobox", { name: /Software aufnehmen/ })
    .fill(program);
  await page.getByRole("option", { name: title }).click();
  await expect(dialog.getByRole("listitem").last()).toContainText(title);
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toHaveCount(0);

  const last = unique("Software");
  await page.goto("/bestand/eintritte?neu=1");
  const form = page.getByRole("dialog", { name: "Eintritt anlegen" });
  await form.getByLabel(/^Vorname/).fill("Ina");
  await form.getByLabel(/^Nachname/).fill(last);
  await form.getByLabel(/^Erster Tag/).fill(dayFromNow(40));
  await form.getByRole("radio", { name: /Neue Stelle/ }).check();
  await form.getByLabel(/^Bezeichnung der Stelle/).fill(`Technik ${last}`);
  // Bis vier Vorlagen sind es Karten, darüber ein Suchfeld mit der ersten als Vorgabe
  const card = form.getByRole("radio", { name });
  const change = form.getByRole("button", { name: /^Vorlage ändern/ });
  await expect(card.or(change)).toBeVisible();
  if ((await card.count()) > 0) {
    await card.check();
  } else {
    await change.click();
    await form.getByRole("combobox", { name: /^Vorlage/ }).fill(name);
    await page.getByRole("option", { name }).click();
  }
  await form.getByRole("button", { name: "Anlegen" }).click();
  const sheet = page.getByRole("dialog", { name: `Eintritt: Ina ${last}` });
  await expect(sheet.getByText(title)).toBeVisible();
  // Ohne Konto gibt es nichts einzutragen
  await expect(sheet.getByRole("button", { name: /Nutzerliste/ })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);

  const list = await page.request.get("/api/inventory/entry-templates");
  const { templates } = await list.json();
  const own = templates.find((row: { name: string }) => row.name === name);
  await page.request.delete(`/api/inventory/entry-templates/${own.id}`, {
    headers,
  });
});

test("Nachfolge an einer besetzten Stelle: anlegen, Übergabe, absagen", async ({
  page,
}) => {
  await loginAs(page, EDITOR, "Bernd Bestand");
  const last = unique("Nachfolge");
  const title = `Einkauf ${last}`;
  const created = await page.request.post("/api/inventory/positions", {
    headers: { Origin: ORIGIN },
    data: {
      name: title,
      department_id: null,
      staff_group: "",
      person: null,
      person_text: `Udo ${last}`,
      note: "",
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const position = (await created.json()).id;

  await page.goto("/bestand/eintritte?neu=1");
  const form = page.getByRole("dialog", { name: "Eintritt anlegen" });
  await form.getByLabel(/^Vorname/).fill("Ina");
  await form.getByLabel(/^Nachname/).fill(last);
  await form.getByLabel(/^Erster Tag/).fill(dayFromNow(40));
  await form.getByRole("radio", { name: /Besetzte Stelle/ }).check();
  // Bis vier Stellen sind es Karten, darüber ein Suchfeld
  const card = form.getByRole("radio", { name: new RegExp(title) });
  const search = form.getByRole("combobox", { name: /^Besetzte Stelle/ });
  await expect(card.or(search)).toBeVisible();
  if ((await card.count()) > 0) {
    await card.check();
  } else {
    await search.fill(title);
    await page.getByRole("option", { name: new RegExp(title) }).click();
  }
  await form.getByLabel(/^Letzter Tag von Udo/).fill(dayFromNow(60));
  await expect(form.getByText(/Übergabe vom/)).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Anlegen" }).click();
  const sheet = page.getByRole("dialog", { name: `Eintritt: Ina ${last}` });
  await expect(sheet.getByText(/^Nachfolge für/)).toContainText(`Udo ${last}`);
  await expect(
    sheet.getByText("Stelle übergeben", { exact: true }),
  ).toBeVisible();
  const id = Number(new URL(page.url()).searchParams.get("auswahl"));

  await page.goto(`/bestand/stellen/${position}`);
  await expect(page.getByText(`Ina ${last}`).first()).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Eintritt öffnen" }),
  ).toBeVisible();
  await expect(page.getByText(`Udo ${last}`).first()).toBeVisible();
  await expectNoA11yViolations(page);

  // Die Tests haben keine Verbindung zu Entra: Nur die Anzeige tut so, als sei das Konto bestätigt
  const url = `**/api/inventory/entries/${id}`;
  await page.route(url, async (route) => {
    const answer = await route.fetch();
    const entry = await answer.json();
    entry.tasks = entry.tasks.map((task: { kind: string }) =>
      task.kind === "wechsel"
        ? { ...task, waiting: false, can_take_over: true }
        : task,
    );
    await route.fulfill({ json: entry });
  });
  await page.goto(`/bestand/eintritte?auswahl=${id}`);
  await sheet.getByRole("button", { name: "Stelle übergeben" }).click();
  const change = page.getByRole("dialog", { name: "Stelle übergeben" });
  await expect(change.getByText(/steht danach an der Stelle/)).toBeVisible();
  await expectNoA11yViolations(page);
  // Der Server prüft selbst, ob das Konto bestätigt ist
  await change.getByRole("button", { name: "Übergeben" }).click();
  await expect(change.getByRole("alert").first()).toContainText("Konto");
  await change.getByRole("button", { name: "Abbrechen" }).click();
  await page.unroute(url);

  await sheet.getByRole("button", { name: "Eintritt absagen" }).click();
  await confirmDialog(page, "Absagen", true);
  await expect(sheet.getByText("Abgesagt").first()).toBeVisible();
  const after = await page.request.get(`/api/inventory/positions/${position}`);
  expect((await after.json()).person_text).toBe(`Udo ${last}`);
});
