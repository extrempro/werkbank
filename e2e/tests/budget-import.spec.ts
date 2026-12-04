import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs, confirmDialog } from "./helpers";

test("Budgetverwalter importiert eine Excel-Datei Zeile für Zeile", async ({
  page,
}, testInfo) => {
  // Eigene Person je Lauf: Entwürfe gehören der Person, die sie hochlädt.
  await loginAs(
    page,
    ["Budget.Manager"],
    `Ines Import ${testInfo.project.name} ${testInfo.retry}`,
  );
  await page.goto("/budget/import");
  await expect(
    page.getByRole("heading", { level: 1, name: "Import aus Excel" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page
    .getByLabel(/^Excel-Datei/)
    .setInputFiles("tests/fixtures/budget-import.xlsx");
  await expect(
    page.getByRole("heading", { name: /Erkanntes prüfen/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Konten und Budget" }),
  ).toContainText("Hardware");
  await expectNoA11yViolations(page);

  await page
    .getByRole("button", { name: "Vorgang anlegen und Zeilen abarbeiten" })
    .click();
  await expect(page).toHaveURL(/\/budget\/import\/\d+$/);
  // Zeilen als Liste, jede Zeile öffnet als Prüfblatt von rechts
  await expect(
    page.getByRole("region", { name: "Zeilen des Imports" }),
  ).toContainText("Zeile 5");
  await page.getByRole("button", { name: "Offene Zeilen prüfen" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: /^Zeile 5:/ })).toBeVisible();
  await expect(page).toHaveURL(/auswahl=\d+/);
  await expectNoA11yViolations(page);

  // Kein Budgetposten zum Auswählen: Übernehmen legt ihn aus der Zeile an.
  await expect(
    sheet.getByText(/Übernehmen legt den Budgetposten/),
  ).toBeVisible();

  await sheet.getByRole("button", { name: "Übernehmen und weiter" }).click();
  await expect(sheet.getByRole("heading", { name: /^Zeile 6:/ })).toBeVisible();
  await sheet.getByRole("button", { name: "Überspringen" }).click();
  await expect(sheet.getByRole("heading", { name: /^Zeile 7:/ })).toBeVisible();
  await expectNoA11yViolations(page);

  // Eine offene Zeile löschen, dann den Import abbrechen: Rest wird gelöscht.
  await sheet.getByRole("button", { name: /^Zeile \d+ löschen$/ }).click();
  await confirmDialog(page, "Löschen");
  await expect(sheet.getByRole("heading", { name: /^Zeile 8:/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(
    page.getByRole("heading", {
      name: /1 übernommen, 1 übersprungen, 1 offen/,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Import abbrechen" }).click();
  await confirmDialog(page, "Import abbrechen", true);
  await expect(page.getByText(/Der Import ist abgebrochen/)).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: /1 übernommen, 0 übersprungen, 0 offen/,
    }),
  ).toBeVisible();
});

test("ohne Budgetverwaltung gibt es den Import nicht", async ({ page }) => {
  await loginAs(page, ["Budget.Editor"], "Ede Editor");
  await page.goto("/budget/import");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  const api = await page.request.get("/api/budget/imports");
  expect(api.status()).toBe(403);
});
