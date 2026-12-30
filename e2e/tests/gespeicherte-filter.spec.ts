import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations, isPhone, loginAs } from "./helpers";

const LISTS = [
  { path: "/bestand/hardware", roles: ["Bestand.Editor"] },
  { path: "/bestand/stellen", roles: ["Bestand.Editor"] },
  { path: "/bestand/arbeitsplaetze", roles: ["Bestand.Editor"] },
];

const button = (page: Page) =>
  page.getByRole("button", { name: /Gespeicherte Filter$/ });

/** Status „Frei“: am PC ein Chip, am Handy eine Auswahl */
async function onlyFree(page: Page) {
  if (isPhone(page)) {
    await page.getByLabel("Status", { exact: true }).selectOption("frei");
  } else {
    await page.getByRole("button", { name: /^Frei/ }).click();
  }
}

test("Filter speichern, wählen, ändern, umbenennen und löschen", async ({
  page,
  browser,
}, testInfo) => {
  // Eigene Person je Lauf: Das Konto behält die Filter
  const person = `Fritzi Filter ${testInfo.project.name} ${Date.now()}`;
  await loginAs(page, ["Bestand.Editor"], person);
  await page.goto("/bestand/hardware");
  await onlyFree(page);
  await page.getByLabel("Suchen").fill("Regal 7");
  await button(page).click();
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "Aktuellen Filter speichern" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Filter speichern" });
  await expect(dialog.getByText("Suche „Regal 7“")).toBeVisible();
  await dialog.getByLabel(/^Name/).fill("Freie im Regal");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page.getByText("„Freie im Regal“ ist gespeichert."),
  ).toBeVisible();
  await expect(button(page)).toContainText("Freie im Regal");

  // Am zweiten Gerät: nichts ist von selbst gefiltert, der Filter liegt bereit
  const device = await browser.newContext({ ...testInfo.project.use });
  const second = await device.newPage();
  await loginAs(second, ["Bestand.Editor"], person);
  await second.goto("/bestand/hardware");
  await expect(second.getByLabel("Suchen")).toHaveValue("");
  await button(second).click();
  await second.getByRole("button", { name: /^Freie im Regal/ }).click();
  await expect(second.getByLabel("Suchen")).toHaveValue("Regal 7");
  await expect(button(second)).toBeFocused();

  // Verändert: sichtbar, und erst nach Rückfrage gespeichert
  await second.getByLabel("Suchen").fill("Regal 8");
  await second.keyboard.press("Escape");
  await expect(button(second)).toContainText("geändert");
  await button(second).click();
  await expectNoA11yViolations(second);
  await second.getByRole("button", { name: "„Freie im Regal“ ändern" }).click();
  const confirm = second.getByRole("alertdialog");
  await expect(confirm).toContainText("Neu: Suche „Regal 8“");
  await confirm.getByRole("button", { name: "Ändern" }).click();
  await expect(button(second)).not.toContainText("geändert");
  await second.getByRole("button", { name: "Meldung schließen" }).click();

  await button(second).click();
  await second
    .getByRole("button", { name: "„Freie im Regal“ umbenennen" })
    .click();
  const rename = second.getByRole("dialog", { name: "Filter umbenennen" });
  await rename.getByLabel(/^Name/).fill("Regal");
  await rename.getByRole("button", { name: "Speichern" }).click();
  await expect(button(second)).toContainText("Regal");
  await second.getByRole("button", { name: "Meldung schließen" }).click();

  await button(second).click();
  await second.getByRole("button", { name: "„Regal“ löschen" }).click();
  await second
    .getByRole("alertdialog")
    .getByRole("button", { name: "Löschen" })
    .click();
  await expect(second.getByText("„Regal“ ist gelöscht.")).toBeVisible();
  await button(second).click();
  await expect(
    second.getByText("Du hast hier noch keine Filter gespeichert."),
  ).toBeVisible();
  await device.close();
});

for (const { path, roles } of LISTS) {
  test(`Gespeicherte Filter auf ${path}`, async ({ page }) => {
    await loginAs(page, roles, "Lena Liste");
    await page.goto(path);
    await button(page).click();
    await expect(
      page.getByText("Stell Suche und Filter ein", { exact: false }),
    ).toBeVisible();
    await expectNoA11yViolations(page);
  });
}
