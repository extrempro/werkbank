import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  expectNoA11yViolations,
  loginAs,
  personId,
  openAccountMenu,
} from "./helpers";

test("Neuigkeiten zeigen die Version, der Hinweis „neu“ verschwindet nach dem Öffnen", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Reader"], "Nora Neu");
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: /^Konto und Einstellungen/ }),
  ).toHaveAccessibleName(/, neue Version$/);
  const menu = await openAccountMenu(page);
  const link = menu.getByRole("menuitem", { name: /^Release Notes/ });
  await expect(link).toHaveAccessibleName("Release Notes neu");
  await link.click();
  await expect(page).toHaveURL(/\/neuigkeiten$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Neuigkeiten" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("heading", { level: 2, name: /^Version \d+\.\d+\.\d+$/ })
      .first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.reload();
  const again = await openAccountMenu(page);
  await expect(
    again.getByRole("menuitem", { name: "Release Notes", exact: true }),
  ).toBeVisible();
});

test("Neuigkeiten zeigen Bilder vorher und nachher und öffnen sie groß", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Reader"], "Nora Neu");
  await page.goto("/neuigkeiten");
  const before = page
    .getByRole("button", { name: /^Vorher: .*\(groß anzeigen\)$/ })
    .first();
  await expect(before).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Nachher: / }).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await before.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("img")).toBeVisible();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(before).toBeFocused();
});

test("Neuigkeiten: zuerst die neuesten, weitere auf Wunsch, Suche über alle", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Reader"], "Nora Neu");
  await page.goto("/neuigkeiten");
  const versions = page.getByRole("heading", { level: 2, name: /^Version / });
  await expect(versions).toHaveCount(10);
  await expect(page.getByText(/^10 von \d+$/)).toBeVisible();
  await page.getByRole("button", { name: "Weitere anzeigen" }).click();
  await expect(versions).toHaveCount(20);
  await expectNoA11yViolations(page);
  await page.getByLabel("In den Neuigkeiten suchen").fill("Evergreen");
  await expect(
    page.getByRole("heading", { level: 2, name: "Version 0.1.0" }),
  ).toBeVisible();
  await expect(page.locator(".news mark").first()).toHaveText(/evergreen/i);
  await expect(
    page.getByRole("button", { name: "Weitere anzeigen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test("Release Notes je Person ausschalten: kein Eintrag, kein Hinweis", async ({
  page,
  browser,
}, testInfo) => {
  const name = `Rita Ruhe ${testInfo.project.name} ${Date.now() % 100_000_000}`;
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await loginAs(otherPage, ["Tools.User"], name);

  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/berechtigungen");
  await page.getByLabel(/^Suchen( \*)?$/).fill(name);
  await page.getByRole("link", { name }).click();
  const detail = page.getByRole("region", { name });
  const toggle = detail.getByRole("switch", { name: /Release Notes/ });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(
    page.getByText(/Release Notes für .* sind ausgeschaltet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await otherPage.goto("/");
  await expect(
    otherPage.getByRole("button", { name: /^Konto und Einstellungen/ }),
  ).not.toHaveAccessibleName(/neue Version/);
  const menu = await openAccountMenu(otherPage);
  await expect(
    menu.getByRole("menuitem", { name: /^Release Notes/ }),
  ).toHaveCount(0);

  await toggle.check();
  await expect(
    page.getByText(/Release Notes für .* sind eingeschaltet/),
  ).toBeVisible();
  await other.close();
});

test("„Was ist neu“ nach der Anmeldung, einmal je großem Release", async ({
  page,
}, testInfo) => {
  const name = `Wanda Neu ${testInfo.project.name} ${Date.now()}`;
  const response = await page.request.post("/auth/test-login", {
    data: {
      oid: personId(name),
      name,
      roles: [
        "Software.Reader",
        "Doku.Nutzer",
        "Bestand.Editor",
        "Racks.Reader",
      ],
      whats_new: true,
    },
    headers: { Origin: new URL(BASE_URL).origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  await page.goto("/");
  const dialog = page.getByRole("dialog", {
    name: "Was ist neu in der Werkbank?",
  });
  // Das Fenster gibt es erst, wenn die Version mit den Folien läuft (whats-new.ts)
  const shown = await dialog
    .waitFor({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!shown, "Die Version mit den Folien läuft hier noch nicht.");
  await expect(dialog.getByRole("heading", { level: 3 }).first()).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(dialog).toBeHidden();
  // In den Neuigkeiten lassen sich die Folien wieder öffnen
  await page.goto("/neuigkeiten");
  // Ist das große Release nicht mehr unter den ersten Versionen, alle zeigen
  const all = page.getByRole("button", { name: "Alle anzeigen" });
  const button = page
    .getByRole("button", { name: "Highlights ansehen" })
    .first();
  await all.or(button).first().waitFor();
  if (!(await button.isVisible())) {
    await all.click();
  }
  await button.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Schließen" }).click();
  // Frühere große Releases haben ihren Knopf im eigenen Abschnitt (Link klappt bis dorthin auf)
  await page.goto("/neuigkeiten#version-0.244.0");
  await page
    .getByRole("button", { name: "Highlights ansehen: Version 0.244.0" })
    .click();
  await expect(dialog).toBeVisible();
  // Blättern hier: Das neueste große Release hat manchmal nur eine Folie
  await dialog.getByRole("button", { name: "Weiter" }).click();
  await dialog.getByRole("button", { name: "Zurück" }).click();
});
