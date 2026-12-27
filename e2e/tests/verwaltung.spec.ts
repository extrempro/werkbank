import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  expectNoA11yViolations,
  isPhone,
  itemName,
  loginAs,
  openMenu,
  openPage,
  confirmDialog,
  chooseView,
} from "./helpers";

test("Admin sieht das Audit-Log mit der eigenen Anmeldung", async ({
  page,
}) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/audit");
  await expect(
    page.getByRole("heading", { level: 1, name: "Audit-Log" }),
  ).toBeVisible();
  await expect(page.getByText("anmeldung.erfolgreich").first()).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Audit-Einträge" }),
  ).toHaveClass(/table-sticky/);
  await expect(page.getByRole("link", { name: "Excel-Export" })).toBeVisible();
  await expectNoA11yViolations(page);
  // Gruppieren über alle Treffer, Gruppenkopf mit Zahl
  await chooseView(page, "Gruppieren", "modul");
  await expect(page).toHaveURL(/gruppe=modul/);
  await expect(
    page.getByRole("button", { name: /\d+ Einträge?$/ }).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await chooseView(page, "Gruppieren", "keine");
  await expect(page).not.toHaveURL(/gruppe=/);
});

test("Audit-Log lässt sich nach Modul filtern", async ({ page }) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/audit");
  await page.getByLabel("Modul").first().selectOption("kern");
  // Filter wirken sofort, ohne Knopf
  await page.getByLabel("Aktion enthält").fill("anmeldung");
  await expect(page.getByText("anmeldung.erfolgreich").first()).toBeVisible();

  await page.getByLabel("Aktion enthält").fill("gibt-es-nicht");
  await expect(
    page.getByText("Keine Einträge für diese Auswahl."),
  ).toBeVisible();
});

test("Admin vergibt Rechte je Bereich, sie wirken sofort", async ({
  page,
  browser,
}, testInfo) => {
  const name = `Paul Person ${testInfo.project.name} ${Date.now() % 100_000_000}`;
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await loginAs(otherPage, ["Tools.User"], name);
  expect((await otherPage.request.get("/api/budget/accounts")).status()).toBe(
    403,
  );

  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/berechtigungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Berechtigungen" }),
  ).toBeVisible();
  await page.getByLabel(/^Suchen( \*)?$/).fill(name);
  await page.getByRole("link", { name }).click();
  const detail = page.getByRole("region", { name });
  await expect(detail).toBeVisible();
  await expectNoA11yViolations(page);

  await detail
    .getByRole("combobox", { name: "Stufe IT-Budget" })
    .selectOption({ label: "Lesen" });
  // Unter dem Bereich steht, was die gewählte Stufe darf; alle Stufen zum Aufklappen
  const finance = detail.getByRole("group", { name: "Finanzen" });
  await expect(finance.getByText(/^Lesen:/)).toBeVisible();
  await finance.getByText("Stufen im Überblick").click();
  await expect(finance.getByText(/buchst du Rechnungen/)).toBeVisible();
  await expectNoA11yViolations(page);
  // Gilt eine Stufe nur für einen Teil, steht das dabei; den Weg zur Freigabe gibt es hier nur
  // als Text, weil die Admin-Gruppe allein NetBird nicht öffnet
  const netbird = detail.getByRole("combobox", { name: "Stufe NetBird" });
  await netbird.selectOption({ label: "Nutzen" });
  const limit = detail.getByText(/Sieht nur freigegebene Bereiche/);
  await expect(limit).toBeVisible();
  await expect(
    detail.getByRole("link", { name: "NetBird › Bereiche" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  await netbird.selectOption({ label: "Verwalten" });
  await expect(limit).toBeHidden();
  await netbird.selectOption({ label: "Kein Zugriff" });
  // Ohne Profil ist jede Stufe eine Abweichung, mit optionaler Begründung
  await detail
    .getByRole("textbox", { name: "Begründung IT-Budget" })
    .fill("Vertretung");
  await detail.getByRole("button", { name: "Rechte speichern" }).click();
  await expect(page.getByText(/sind gespeichert/)).toBeVisible();
  // Die offene Sitzung der Person hat das Recht ohne neue Anmeldung
  expect((await otherPage.request.get("/api/budget/accounts")).status()).toBe(
    200,
  );

  await detail.getByRole("button", { name: "Alle Rechte entziehen" }).click();
  await confirmDialog(page, "Rechte entziehen");
  await expect(page.getByText(/keine Rechte mehr/)).toBeVisible();
  expect((await otherPage.request.get("/api/budget/accounts")).status()).toBe(
    403,
  );

  await page.getByRole("button", { name: "Wer darf was?" }).click();
  await expect(page).toHaveURL(/ansicht=wer/);
  await page
    .getByRole("combobox", { name: /^Bereich/ })
    .selectOption({ label: "IT-Budget" });
  await expect(
    page.getByRole("button", { name: "Excel-Export" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await other.close();
});

test("Vorschau: zeigt Menü und Hinweise eines Profils, ohne etwas zu speichern", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/berechtigungen?ansicht=profile");
  await page.getByRole("button", { name: "Profil anlegen" }).click();
  const editor = page.getByRole("region", { name: "Neues Profil" });
  await editor
    .getByRole("combobox", { name: "Stufe IT-Budget" })
    .selectOption({ label: "Lesen" });
  await editor
    .getByRole("combobox", { name: "Stufe Tickets" })
    .selectOption({ label: "Nutzen" });
  await editor.getByRole("button", { name: "Vorschau" }).first().click();

  const preview = page.getByRole("dialog", { name: "Vorschau: Neues Profil" });
  await expect(preview.getByText(/Zu sehen sind 2 Bereiche/)).toBeVisible();
  // Tickets brauchen zusätzlich eine Rolle in einem Ticket-Bereich
  await expect(
    preview.getByText("Hier reicht das Profil allein nicht"),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Am Handy ersetzt eine Auswahl die Bereichsleiste
  if (testInfo.project.name === "handy") {
    await preview
      .getByRole("combobox", { name: "Bereich", exact: true })
      .selectOption({ label: "IT-Budget" });
  } else {
    await preview.getByRole("button", { name: /^IT-Budget/ }).click();
  }
  await preview.getByRole("button", { name: /^Rechnungen/ }).click();
  await expect(
    preview.getByText(/„Rechnungen“ ist zu sehen durch IT-Budget \(Lesen\)/),
  ).toBeInViewport();
  await expect(preview.getByText(/^Erst mit „/)).toBeVisible();
  await expectNoA11yViolations(page);

  // Eine Stufe aus der Vorschau steht danach im Profil, gespeichert ist noch nichts
  await preview
    .getByRole("combobox", { name: "Stufe IT-Budget" })
    .selectOption({ index: 2 });
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(
    editor.getByRole("combobox", { name: "Stufe IT-Budget" }),
  ).toHaveValue("2");
  await expect(page.getByText(/ist angelegt/)).toBeHidden();
});

test("Profile: anlegen, zuweisen, mit Vorschau ändern, Abweichung und löschen", async ({
  page,
  browser,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${Date.now() % 100_000_000}`;
  const name = `Lea Leser ${suffix}`;
  const profile = `Team ${suffix}`;
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await loginAs(otherPage, ["Tools.User"], name);

  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/berechtigungen?ansicht=profile");
  await page.getByRole("button", { name: "Profil anlegen" }).click();
  const editor = page.getByRole("region", { name: "Neues Profil" });
  await editor.getByLabel(/^Name/).fill(profile);
  await editor
    .getByRole("combobox", { name: "Stufe IT-Tools" })
    .selectOption({ label: "Nutzen" });
  await expectNoA11yViolations(page);
  await editor.getByRole("button", { name: "Profil anlegen" }).click();
  await expect(page.getByText(/ist angelegt/)).toBeVisible();
  await expect(page.getByRole("button", { name: profile })).toBeVisible();
  await expectNoA11yViolations(page);

  // Zuweisen: die alte Stufe aus der App-Rolle gleicht dem Profil und ist keine Abweichung mehr
  await page.getByRole("button", { name: /^Personen/ }).click();
  await page.getByLabel(/^Suchen( \*)?$/).fill(name);
  await page.getByRole("link", { name }).click();
  const detail = page.getByRole("region", { name });
  await detail.getByLabel("Profil hinzufügen").selectOption({ label: profile });
  await detail.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await expect(page.getByText(/hat jetzt das Profil/)).toBeVisible();
  const operations = detail.getByRole("group", { name: "Betrieb" });
  await expect(operations.getByText(profile, { exact: true })).toBeVisible();
  await expect(detail.getByText("Abweichung (0)")).toBeVisible();
  await expectNoA11yViolations(page);

  // Profil ändern: Vorschau nennt die Person, danach hat sie Lesen im Budget
  await page.getByRole("button", { name: /^Profile/ }).click();
  await page.getByRole("button", { name: profile }).click();
  const edit = page.getByRole("region", { name: `Profil „${profile}“` });
  await edit
    .getByRole("combobox", { name: "Stufe IT-Budget" })
    .selectOption({ label: "Lesen" });
  await edit.getByRole("button", { name: "Profil speichern" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText(name)).toBeVisible();
  await confirmDialog(page, "Profil speichern", true);
  await expect(page.getByText(/ist gespeichert/)).toBeVisible();
  expect((await otherPage.request.get("/api/budget/accounts")).status()).toBe(
    200,
  );

  // Löschen: die Stufen bleiben bei der Person als Abweichung
  await page.getByRole("button", { name: profile }).click();
  await page
    .getByRole("region", { name: `Profil „${profile}“` })
    .getByRole("button", { name: "Profil löschen" })
    .click();
  await confirmDialog(page, "Profil löschen");
  await expect(page.getByText(/ist gelöscht/)).toBeVisible();
  expect((await otherPage.request.get("/api/budget/accounts")).status()).toBe(
    200,
  );
  await other.close();
});

test("Admin pflegt SMTP-Server und Aufbewahrungsfrist, das Passwort bleibt verborgen", async ({
  page,
}) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/mail-teams");
  await expect(
    page.getByRole("heading", { level: 1, name: "Mail & Teams" }),
  ).toBeVisible();
  await page.getByLabel(/^Server( \*)?$/).fill("smtp.example.com");
  await page.getByLabel(/^Port( \*)?$/).fill("587");
  await page.getByLabel(/^Absenderadresse( \*)?$/).fill("werkbank@example.com");
  await page
    .getByLabel("Benutzername (freiwillig)")
    .fill("werkbank@example.com");
  // Beim ersten Durchlauf heißt das Feld „Passwort (freiwillig)“, danach „Neues Passwort“.
  await page
    .getByLabel(/^(Neues Passwort|Passwort \(freiwillig\))$/)
    .fill("e2e-geheim-4711");
  await page.getByRole("button", { name: "SMTP-Server speichern" }).click();
  await expect(
    page.getByText("Der SMTP-Server ist gespeichert."),
  ).toBeVisible();
  await expect(page.getByLabel("Neues Passwort")).toHaveValue("");
  await expectNoA11yViolations(page);

  const stored = await page.request.get("/api/admin/settings");
  expect(stored.status()).toBe(200);
  const text = await stored.text();
  expect(text).not.toContain("e2e-geheim-4711");
  expect(JSON.parse(text).smtp.password_set).toBe(true);

  await page.reload();
  await expect(page.getByLabel(/^Server( \*)?$/)).toHaveValue(
    "smtp.example.com",
  );

  // Die Aufbewahrung steht unter „Allgemein“.
  await page.goto("/verwaltung");
  await expect(
    page.getByRole("heading", { level: 1, name: "Allgemein" }),
  ).toBeVisible();
  await page.getByLabel("Einträge löschen nach (Tage)").fill("120");
  await page.getByRole("button", { name: "Aufbewahrung speichern" }).click();
  await expect(
    page.getByText("Die Aufbewahrungsfrist ist gespeichert."),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Einträge löschen nach (Tage)")).toHaveValue(
    "120",
  );
});

test("Admin stellt Logo und Akzentfarbe ein und nimmt beides wieder zurück", async ({
  page,
}) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung");
  await expect(
    page.getByRole("heading", { level: 3, name: "Branding" }),
  ).toBeVisible();
  const headerLogo = page.locator(".app-header img.brand-logo");

  await page
    .getByLabel(/^Bild (hochladen|ersetzen) – Logo für dunklen Hintergrund$/)
    .setInputFiles("tests/fixtures/logo.png");
  await expect(
    page.getByText("Logo für dunklen Hintergrund: gespeichert."),
  ).toBeVisible();
  await expect(headerLogo).toBeVisible();

  await page.getByLabel("Eigene Akzentfarbe verwenden").check();
  await page.getByLabel(/^Akzentfarbe( \*)?$/).fill("#0a7d5a");
  await page.getByRole("button", { name: "Name und Farbe speichern" }).click();
  await expect(
    page.getByText("Name und Farbe sind gespeichert."),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.style.getPropertyValue("--farbe-primaer"),
      ),
    )
    .not.toBe("");
  await expectNoA11yViolations(page);

  // Name, Farbe und Bilder sind ohne Anmeldung abrufbar (Anmeldeseite), ändern aber nicht.
  const open = await page.request.get("/api/branding");
  const branding = await open.json();
  expect(branding.accent).toBe("#0a7d5a");
  expect(branding.logo_dark_url).toContain(
    "/api/branding/assets/logo-dunkel?v=",
  );

  // Zurück auf den Standard, damit die übrigen Tests das gewohnte Aussehen vorfinden.
  await page.getByLabel("Eigene Akzentfarbe verwenden").uncheck();
  await page.getByRole("button", { name: "Name und Farbe speichern" }).click();
  await expect(
    page.getByText("Name und Farbe sind gespeichert."),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Entfernen – Logo für dunklen Hintergrund" })
    .click();
  await confirmDialog(page, "Entfernen");
  await expect(
    page.getByText("Logo für dunklen Hintergrund: entfernt."),
  ).toBeVisible();
  await expect(headerLogo).toHaveCount(0);
});

test("Admin legt Fußzeile, Datenschutz-Link und Logo für Mails fest", async ({
  page,
}) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung");
  await page
    .getByLabel("Fußzeile (freiwillig)")
    .fill("Firma A · Beispielweg 1");
  await page
    .getByLabel("Link zur Datenschutzerklärung (freiwillig)")
    .fill("https://example.com/datenschutz");
  await page
    .getByRole("button", { name: "Fußzeile und Link speichern" })
    .click();
  await expect(
    page.getByText("Fußzeile und Datenschutz-Link sind gespeichert."),
  ).toBeVisible();
  await page
    .getByLabel(/^Bild (hochladen|ersetzen) – Logo für Mails$/)
    .setInputFiles("tests/fixtures/logo.png");
  await expect(page.getByText("Logo für Mails: gespeichert.")).toBeVisible();
  await expectNoA11yViolations(page);
  const branding = await (await page.request.get("/api/branding")).json();
  expect(branding.privacy_url).toBe("https://example.com/datenschutz");
  expect(branding.logo_mail_url).toContain("/api/branding/assets/logo-mail?v=");

  // Zurück auf den Standard
  await page.getByLabel("Fußzeile (freiwillig)").fill("");
  await page.getByLabel("Link zur Datenschutzerklärung (freiwillig)").fill("");
  await page
    .getByRole("button", { name: "Fußzeile und Link speichern" })
    .click();
  await expect(
    page.getByText("Fußzeile und Datenschutz-Link sind gespeichert."),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Entfernen – Logo für Mails" })
    .click();
  await confirmDialog(page, "Entfernen");
  await expect(page.getByText("Logo für Mails: entfernt.")).toBeVisible();
});

test("Admin trägt einen KI-Anbieter ein, der Schlüssel bleibt verborgen", async ({
  page,
}) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/verbindungen");
  await expect(
    page.getByRole("heading", { level: 3, name: "KI-Texte" }),
  ).toBeVisible();
  // Ausgeschaltet lassen: Der Test soll keinen Anbieter ansprechen, außer beim Verbindungstest.
  await page.getByLabel("KI-Texte einschalten").uncheck();
  await page
    .getByLabel("Adresse der Schnittstelle")
    .fill("https://ki.example.com/v1");
  await page.getByLabel(/^Modell( \*)?$/).fill("beispiel-modell");
  await page
    .getByLabel(/^(Neuer Schlüssel|Schlüssel \(freiwillig\))$/)
    .fill("e2e-schluessel-4711");
  await page.getByLabel("Neue Texte je Stunde (höchstens)").fill("5");
  await page
    .getByRole("button", { name: "KI-Einstellungen speichern" })
    .click();
  await expect(
    page.getByText("Die KI-Einstellungen sind gespeichert."),
  ).toBeVisible();
  await expect(page.getByLabel("Neuer Schlüssel")).toHaveValue("");
  // Oben prüfen: Beim Scrollen läge sonst die Kopfzeile über den Knöpfen.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);

  const stored = await page.request.get("/api/admin/settings");
  const text = await stored.text();
  expect(text).not.toContain("e2e-schluessel-4711");
  expect(JSON.parse(text).ai.api_key_set).toBe(true);

  // Ohne Schlüssel an eine Adresse, an der nichts lauscht: Die Meldung nennt den Grund.
  await page.getByLabel("Gespeicherten Schlüssel löschen").check();
  await page
    .getByLabel("Adresse der Schnittstelle")
    .fill("http://localhost:9/v1");
  await page
    .getByRole("button", { name: "KI-Einstellungen speichern" })
    .click();
  await expect(
    page.getByText("Die KI-Einstellungen sind gespeichert."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Verbindung testen" }).click();
  await expect(
    page.getByText(/Die Verbindung funktioniert nicht:/),
  ).toBeVisible();
});

test("Zu große Bilder passt die Werkbank beim Hochladen selbst an", async ({
  page,
}) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung");
  await expect(
    page.getByRole("button", { name: "Automatisch anpassen (empfohlen)" }),
  ).toHaveAttribute("aria-pressed", "true");

  await page
    .getByLabel(/^Bild (hochladen|ersetzen) – Logo für hellen Hintergrund$/)
    .setInputFiles("tests/fixtures/logo-gross.png");
  await expect(
    page.getByText(/von 2400 × 600 Pixel auf 800 × 200 Pixel angepasst/),
  ).toBeVisible();

  // Ein breites Bild wird als Favicon mittig in ein Quadrat gesetzt.
  await page
    .getByLabel(/^Bild (hochladen|ersetzen) – Favicon$/)
    .setInputFiles("tests/fixtures/favicon-breit.png");
  await expect(
    page.getByText(/von 300 × 120 Pixel auf 256 × 256 Pixel angepasst/),
  ).toBeVisible();
  await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute(
    "href",
    /\/api\/branding\/assets\/favicon\?v=/,
  );

  // Im Original bleibt das große Bild zu groß; die Meldung nennt den Ausweg.
  await page.getByRole("button", { name: "Original behalten" }).click();
  await page
    .getByLabel(/^Bild (hochladen|ersetzen) – Logo für dunklen Hintergrund$/)
    .setInputFiles("tests/fixtures/logo-gross.png");
  await expect(
    page.getByText(/Im Original ist das Bild zu groß/),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Aufräumen, damit die übrigen Tests das gewohnte Aussehen vorfinden.
  await page
    .getByRole("button", { name: "Entfernen – Logo für hellen Hintergrund" })
    .click();
  await confirmDialog(page, "Entfernen");
  await expect(
    page.getByText("Logo für hellen Hintergrund: entfernt."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Entfernen – Favicon" }).click();
  await confirmDialog(page, "Entfernen");
  await expect(page.getByText("Favicon: entfernt.")).toBeVisible();
});

test("Admin schaltet Push ein, die Benachrichtigungen zeigen Geräte und Push", async ({
  page,
}) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/mail-teams");
  await expect(
    page.getByRole("heading", { level: 3, name: "Push aufs Handy" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Push einschalten" }).click();
  await expect(page.getByText(/Push ist eingeschaltet/)).toBeVisible();
  await expectNoA11yViolations(page);

  const stored = await (await page.request.get("/api/admin/settings")).text();
  expect(stored).not.toContain("PRIVATE KEY");

  await page.goto("/konto/benachrichtigungen");
  await expect(
    page.getByRole("heading", { name: "Push auf deinen Geräten" }),
  ).toBeVisible();
  if (isPhone(page)) {
    // Am Handy klappt je Art eine Zeile mit den Schaltern auf
    await page
      .getByRole("button", { expanded: false })
      .filter({ hasText: "Glocke" })
      .first()
      .click();
    await expect(
      page.getByRole("checkbox", { name: /: Push$/ }).first(),
    ).toBeVisible();
  } else {
    await expect(
      page.getByRole("columnheader", { name: "Push" }),
    ).toBeVisible();
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);

  // Wieder aus, damit die übrigen Tests den gewohnten Stand vorfinden.
  await page.goto("/verwaltung/mail-teams");
  await page.getByRole("button", { name: "Push ausschalten" }).click();
  await expect(page.getByText(/Push ist ausgeschaltet/)).toBeVisible();
});

test("Verwaltung ist ein eigener Bereich mit Unterseiten", async ({ page }) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/");
  await openPage(page, "Verwaltung", "Allgemein");
  await expect(page).toHaveURL(/\/verwaltung$/);
  const menu = await openMenu(page);
  for (const label of [
    "Allgemein",
    "Berechtigungen",
    "Mail & Teams",
    "Verbindungen",
    "Datensicherung",
    "Audit-Log",
  ]) {
    await expect(
      menu.getByRole("link", { name: itemName(label) }),
    ).toBeVisible();
  }
  await menu.getByRole("link", { name: itemName("Audit-Log") }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Audit-Log" }),
  ).toBeVisible();
});

test("Ohne Admin-Rolle gibt es Audit-Log und Verwaltung nicht in der Oberfläche", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reviewer"], "Rita Reviewer");
  for (const path of ["/audit", "/verwaltung", "/verwaltung/berechtigungen"]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Seite nicht gefunden" }),
    ).toBeVisible();
  }
});

test("Betriebsrat kommt nicht an Audit-Log und Verwaltung", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Reader"], "Karl Rat");
  await page.goto("/audit");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  const api = await page.request.get("/api/audit");
  expect(api.status()).toBe(403);
  expect((await page.request.get("/api/admin/settings")).status()).toBe(403);
  const branding = await page.request.put("/api/admin/branding", {
    data: { app_name: "Fremd" },
    headers: { Origin: new URL(BASE_URL).origin },
  });
  expect(branding.status()).toBe(403);
  const rights = await page.request.get("/api/admin/permissions");
  expect(rights.status()).toBe(403);
});

test("Verbindungen: Berechtigungen für den Abruf prüfen", async ({ page }) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/verbindungen");
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: /Berechtigungen für den Abruf/,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Berechtigungen prüfen" }).click();
  // In der Testumgebung ist keine Collector-App eingerichtet
  await expect(
    page.getByText("Die Verbindung zur Collector-App ist nicht eingerichtet."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Datensicherung: Zeitplan einstellen und jetzt sichern", async ({
  page,
}) => {
  // Die Sicherung darf bis zu 60 Sekunden brauchen (siehe unten), der Test also länger als 30.
  test.setTimeout(90_000);
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/datensicherung");
  await expect(
    page.getByRole("heading", { level: 1, name: "Datensicherung" }),
  ).toBeVisible();
  await expect(
    page.getByText("Schlüssel „backup_key“: vorhanden", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Zielordner: beschreibbar", { exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByLabel("Täglich sichern").check();
  await page.getByLabel("Uhrzeit").selectOption("3");
  await page.getByLabel(/^Aufbewahren( \*)?$/).fill("10");
  await page.getByRole("button", { name: "Datensicherung speichern" }).click();
  await expect(
    page.getByText("Die Einstellungen der Datensicherung sind gespeichert."),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/^Aufbewahren( \*)?$/)).toHaveValue("10");
  await expect(page.getByLabel("Täglich sichern")).toBeChecked();

  // Die Profile laufen parallel: Läuft schon eine Sicherung, wartet die Seite auf sie.
  const start = page.getByRole("button", { name: "Jetzt sichern" });
  if ((await start.count()) > 0 && (await start.isEnabled())) {
    await start.click();
    await expect(
      page.getByText(
        /Die Sicherung ist gestartet|Eine Sicherung läuft bereits/,
      ),
    ).toBeVisible();
  }
  const runs = page.getByRole("table", {
    name: "Letzte Läufe, neueste zuerst",
  });
  await expect(runs.getByText("erfolgreich").first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    page
      .getByRole("table", { name: "Sicherungen im Zielordner, neueste zuerst" })
      .getByText(/^werkbank-\d{4}-\d{2}-\d{2}-\d{6}$/)
      .first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Zu alte Anmeldung: Beim Laden erscheint „Erneut anmelden“ mit Rückweg", async ({
  page,
}) => {
  const response = await page.request.post("/auth/test-login", {
    data: {
      oid: "ada-admin-alt",
      name: "Ada Admin",
      roles: ["Werkbank.Admin"],
      login_minutes_ago: 30,
    },
    headers: { Origin: new URL(BASE_URL).origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  for (const path of ["/verwaltung/fortigate", "/verwaltung/netbird"]) {
    await page.goto(path);
    const banner = page
      .getByRole("alert")
      .filter({ hasText: "Bitte melde dich erneut an." });
    await expect(banner).toBeVisible();
    await expect(
      banner.getByRole("link", { name: "Erneut anmelden" }),
    ).toHaveAttribute(
      "href",
      `/auth/login?step_up=true&return_to=${encodeURIComponent(path)}`,
    );
  }
  await expectNoA11yViolations(page);
});
