import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";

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
