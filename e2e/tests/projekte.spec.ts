import { expect, test } from "@playwright/test";
import {
  expectNoA11yViolations,
  isPhone,
  loginAs,
  openMenu,
  openPage,
} from "./helpers";

test("IT-Projekte: Projekt anlegen, einstellen, Jour Fixe und Aufgaben", async ({
  page,
}, testInfo) => {
  const name = `Projekt ${testInfo.project.name} ${Date.now()}`;
  await loginAs(page, ["Projekte.Editor"], "Paula Projekt");
  await page.goto("/");
  await openPage(page, "IT-Projekte", "Übersicht");
  await expect(page).toHaveURL(/\/projekte$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Projekte" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Neues Projekt: danach öffnen sich die Einstellungen; wer anlegt, leitet es.
  await page.getByRole("button", { name: "Neues Projekt" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByRole("button", { name: "Projekt anlegen" }).click();
  await expect(page).toHaveURL(/\/projekte\/\d+\/einstellungen$/);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByText("Deine Rolle: Projektleitung")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Mitglieder und Rechte/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  const tabs = page.getByRole("navigation", { name: "Bereiche des Projekts" });

  // Das Projekt steht im Menü unter „Laufend“.
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: name }).first()).toBeVisible();
  if (isPhone(page)) {
    await page.keyboard.press("Escape");
  }

  await page.getByLabel(/^Betrag/).fill("10.000,00");
  await page.getByRole("button", { name: "Link hinzufügen" }).click();
  await page.getByLabel(/^Bezeichnung( \*)?$/).fill("Ablage");
  await page
    .getByLabel(/^Adresse( \*)?$/)
    .fill("https://ablage.example.com/projekt");
  await page.getByRole("button", { name: "Einstellungen speichern" }).click();
  await expect(
    page.getByText("Die Einstellungen sind gespeichert."),
  ).toBeVisible();

  // Ansprechpartner extern: neuer Partner mit neuem Ansprechpartner
  await tabs.getByRole("link", { name: "Übersicht", exact: true }).click();
  // Lesemodus auf der Übersicht; ein Reiter zum Arbeiten beendet ihn
  await page.getByRole("button", { name: "Lesemodus", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-lesemodus", "an");
  await expect(page.locator(".app-nav")).toBeHidden();
  await tabs.getByRole("link", { name: "Aufgaben", exact: true }).click();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-lesemodus",
    "an",
  );
  await expect(
    page.getByRole("button", { name: "Lesemodus", exact: true }),
  ).toHaveCount(0);
  await tabs.getByRole("link", { name: "Übersicht", exact: true }).click();
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Ansprechpartner hinzufügen",
  });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Partner", { exact: true }).selectOption("neu");
  await dialog
    .getByLabel(/^Name des neuen Partners/)
    .fill(`Firma ${testInfo.project.name} ${Date.now()}`);
  await dialog.getByLabel(/^Name( \*)?$/).fill("Jana Muster");
  await dialog.getByLabel(/^E-Mail/).fill("jana@example.com");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(
    page.getByText("Die Ansprechpartner sind hinzugefügt."),
  ).toBeVisible();
  await expect(page.getByText("Jana Muster")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "jana@example.com" }),
  ).toHaveAttribute("href", "mailto:jana@example.com");
  await expect(page.getByRole("link", { name: /Ablage/ })).toBeVisible();
  await expectNoA11yViolations(page);

  // Nachweise: PDF hochladen und ansehen
  await tabs.getByRole("link", { name: "Nachweise", exact: true }).click();
  await expect(page.getByText("Noch keine Nachweise.")).toBeVisible();
  await page
    .getByLabel(/^PDF, Mail/)
    .setInputFiles("tests/fixtures/drei-seiten.pdf");
  await expect(page.getByLabel(/^Titel/)).toHaveValue("drei-seiten");
  await page.getByLabel(/^Titel/).fill("Angebot Einführung");
  await page.getByRole("button", { name: "Hochladen" }).click();
  await expect(
    page.getByText("„Angebot Einführung“ ist hochgeladen."),
  ).toBeVisible();
  await expect(page.getByText("1 von 1")).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("region", { name: "Liste der Nachweise" })
    .getByRole("button", { name: "Angebot Einführung" })
    .click();
  const sheet = page.getByRole("dialog", {
    name: "Nachweis: Angebot Einführung",
  });
  await expect(sheet.getByRole("link", { name: /Ansehen/ })).toHaveAttribute(
    "href",
    /\/evidence\/\d+\/file\?view=true$/,
  );
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");

  // Jour Fixe mit Leiste und Vorschau
  await tabs.getByRole("link", { name: "Jour Fixe", exact: true }).click();
  await page.getByRole("button", { name: "Neuer Eintrag" }).click();
  await page
    .getByLabel(/^Protokoll( \*)?$/)
    .fill("## Stand\n- [ ] Termin festlegen");
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(page.getByRole("heading", { name: "Stand" })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Eintrag speichern" }).click();
  await expect(page.getByText(/ist gespeichert/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Stand" })).toBeVisible();
  await expectNoA11yViolations(page);

  // Aufgaben
  await tabs.getByRole("link", { name: "Aufgaben", exact: true }).click();
  await page.getByLabel("Neue Aufgabe").fill("Angebote vergleichen");
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Angebote vergleichen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Budget ohne zugeordnete Posten
  await tabs.getByRole("link", { name: "Budget", exact: true }).click();
  await expect(
    page.getByText(/noch kein Budgetposten zugeordnet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Modul ausschalten: der Reiter verschwindet
  await tabs.getByRole("link", { name: "Einstellungen", exact: true }).click();
  await page.getByRole("switch", { name: /Aufgaben/ }).uncheck();
  await page
    .getByRole("button", { name: "Mitglieder und Module speichern" })
    .click();
  await expect(
    page.getByText("Mitglieder und Module sind gespeichert."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Bereiche des Projekts" })
      .getByRole("link", { name: "Aufgaben" }),
  ).toHaveCount(0);
});

test("Lesende sehen keine Einstellungen, ohne Rolle gibt es den Bereich nicht", async ({
  page,
}) => {
  await loginAs(page, ["Projekte.Reader"], "Lena Lesen");
  await page.goto("/projekte");
  await expect(
    page.getByRole("heading", { level: 1, name: "Projekte" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Neues Projekt" })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);

  await loginAs(page, ["Budget.Reader"], "Bea Budget");
  await page.goto("/projekte");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  const api = await page.request.get("/api/projects");
  expect(api.status()).toBe(403);
});
