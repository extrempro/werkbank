import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs, openPage } from "./helpers";

test("IT-Projekte: Zeitplan mit Phase, Vorgang, Meilenstein und Plan", async ({
  page,
}, testInfo) => {
  const name = `Zeitplan ${testInfo.project.name} ${Date.now()}`;
  await loginAs(page, ["Projekte.Editor"], "Paula Projekt");
  await page.goto("/");
  await openPage(page, "IT-Projekte", "Übersicht");
  await page.getByRole("button", { name: "Neues Projekt" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByRole("button", { name: "Projekt anlegen" }).click();
  await expect(page).toHaveURL(/\/projekte\/\d+\/einstellungen$/);

  const tabs = page.getByRole("navigation", { name: "Bereiche des Projekts" });
  await tabs.getByRole("link", { name: "Zeitplan", exact: true }).click();
  await expect(page).toHaveURL(/\/projekte\/\d+\/zeitplan$/);
  await expect(page.getByText("Noch keine Einträge.")).toBeVisible();
  await expectNoA11yViolations(page);

  const add = async (
    kind: "Vorgang" | "Meilenstein" | "Phase",
    title: string,
    start: string,
    end?: string,
  ) => {
    await page.getByRole("button", { name: "Eintrag hinzufügen" }).click();
    const sheet = page.getByRole("dialog", { name: /hinzufügen$/ });
    await sheet.getByRole("button", { name: kind, exact: true }).click();
    await sheet.getByLabel(/^Titel/).fill(title);
    await sheet.getByLabel(/^(Beginn|Datum)( \*)?$/).fill(start);
    if (end) {
      await sheet.getByLabel(/^Ende( \*)?$/).fill(end);
    }
    return sheet;
  };

  let sheet = await add("Phase", "Planung", "2026-03-01", "2026-03-31");
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Eintragen", exact: true }).click();
  await expect(page.getByText("„Planung“ ist eingetragen.")).toBeVisible();

  sheet = await add("Vorgang", "Ausschreibung", "2026-03-02", "2026-03-11");
  await sheet.getByLabel("Phase").selectOption({ label: "Planung" });
  await sheet.getByLabel(/^Fortschritt/).fill("50");
  await sheet.getByLabel("Auch unter „Aufgaben“ führen").check();
  await sheet.getByRole("button", { name: "Eintragen", exact: true }).click();
  await expect(
    page.getByText("„Ausschreibung“ ist eingetragen."),
  ).toBeVisible();

  // Abhängigkeit: Warnung, verschoben wird erst auf Wunsch
  sheet = await add("Meilenstein", "Zuschlag", "2026-03-10");
  await sheet.getByLabel(/^Beginnt nach/).selectOption({ index: 1 });
  await expect(sheet.getByText(/Beginnt vor dem Ende von/)).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: /Verschieben auf/ }).click();
  await expect(sheet.getByLabel(/^Datum( \*)?$/)).toHaveValue("2026-03-12");
  await sheet.getByRole("button", { name: "Eintragen", exact: true }).click();
  await expect(page.getByText("„Zuschlag“ ist eingetragen.")).toBeVisible();

  await expect(page.getByText("Nächster Meilenstein")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Meilenstein Zuschlag/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Ursprünglichen Plan festhalten, mit Bestätigung
  await page
    .getByRole("button", { name: "Ursprünglichen Plan festhalten …" })
    .click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("3 Einträge");
  await confirm.getByRole("button", { name: "Plan festhalten" }).click();
  await expect(
    page.getByText("Der ursprüngliche Plan ist festgehalten."),
  ).toBeVisible();

  // Exporte als Dateien
  await page.getByText("Exportieren", { exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Excel-Export" }),
  ).toHaveAttribute("href", /\/schedule\/export\.xlsx$/);
  const download = page.waitForEvent("download");
  await page
    .getByRole("link", { name: "Kalender (.ics): Meilensteine" })
    .click();
  expect((await download).suggestedFilename()).toBe("zeitplan.ics");
  await page.getByRole("button", { name: "PDF zum Drucken …" }).click();
  const print = page.getByRole("dialog", {
    name: "Drucken oder als PDF speichern",
  });
  await expect(print.getByRole("button", { name: "A3 quer" })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");

  // Der Vorgang steht auch unter „Aufgaben“
  await tabs.getByRole("link", { name: "Aufgaben", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Ausschreibung" }),
  ).toBeVisible();
});
