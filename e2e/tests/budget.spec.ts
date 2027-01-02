import { expect } from "@playwright/test";
import {
  BASE_URL,
  chooseFilter,
  confirmDialog,
  expectNoA11yViolations,
  loginAs,
  pickChoice,
  pickFromList,
  chooseView,
  expectSelectionBarBelowList,
} from "./helpers";
import { test } from "./shared";

// Das Schema der internen Rechnungsnummer gilt für alle Rechnungen dieser Datei.
test.use({ shared: "budget-rechnungen" });

const ORIGIN = new URL(BASE_URL).origin;

/** Eine lesbare PDF mit einer Seite und erfundenem Text, für die Vorschau. */
function samplePdf(): Buffer {
  const text = "BT /F1 24 Tf 60 760 Td (Beispielrechnung) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, "0");
  });
  const start = body.length;
  body += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${offset} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

test("Budgetverwalter legt ein Konto an und plant es", async ({ page }) => {
  // Ein langer Durchlauf durch alle Seiten des Budgets; die Vorgabe von 30 Sekunden reicht nicht.
  test.setTimeout(150_000);
  // Eigene Kontonummer je Lauf, damit eine Wiederholung nicht an einem vorhandenen Konto scheitert.
  const number = `T${Date.now() % 100_000_000}`;
  await loginAs(page, ["Budget.Manager"], "Bodo Budget");

  await page.goto("/budget/konten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Konten" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Konto anlegen" }).click();
  await page.getByLabel(/^Kontonummer( \*)?$/).fill(number);
  await page.getByLabel(/^Bezeichnung( \*)?$/).fill("Testkonto Wartung");
  await expectNoA11yViolations(page);
  await page
    .getByRole("dialog", { name: "Konto anlegen" })
    .getByRole("button", { name: "Konto anlegen" })
    .click();
  await expect(
    page.getByText(`Konto ${number} ist gespeichert.`),
  ).toBeVisible();
  // Rückmeldungen stehen immer im sichtbaren Bereich (docs/design.md › Rückmeldungen)
  await expect(
    page.getByRole("status").filter({ hasText: "ist gespeichert" }),
  ).toBeInViewport();
  await expect(
    page.getByRole("row", { name: new RegExp(number) }),
  ).toContainText("aktiv");
  await expectNoA11yViolations(page);
  // Ein Klick auf das Konto öffnet es als Blatt mit Beträgen und dem Weg zu seinen Posten.
  await page
    .getByRole("button", { name: `${number} Testkonto Wartung` })
    .click();
  const accountSheet = page.getByRole("dialog", {
    name: `Konto ${number} Testkonto Wartung`,
  });
  await expect(
    accountSheet.getByRole("link", { name: "Budgetposten zeigen" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/auswahl=\d+/);
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(accountSheet).toHaveCount(0);

  // Tags pflegt der Budgetverwalter in den Einstellungen.
  await page.goto("/budget/einstellungen");
  await page.getByLabel(/^Neuer Tag( \*)?$/).fill(`Tag ${number}`);
  await page.getByRole("button", { name: "Tag anlegen" }).click();
  await expect(
    page.getByText(`Der Tag „Tag ${number}“ ist angelegt.`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Meldung schließen" }).first().click();
  await expect(
    page.getByText(`Der Tag „Tag ${number}“ ist angelegt.`),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);

  await page.goto("/budget/partner");
  await expect(
    page.getByRole("heading", { level: 1, name: "Partner" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Partner anlegen" }).click();
  await page
    .getByLabel(/^Name der Firma( \*)?$/)
    .fill(`Beispiel Partner ${number}`);
  await page
    .getByRole("dialog", { name: "Partner anlegen" })
    .getByRole("button", { name: "Partner anlegen" })
    .click();
  await expect(
    page.getByText(`Beispiel Partner ${number} ist gespeichert.`),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  // Bearbeitet und gelöscht wird in der Ansicht der Firma, nicht in der Liste.
  const partnerRow = page.getByRole("row", {
    name: new RegExp(`Beispiel Partner ${number}`),
  });
  await expect(partnerRow.getByRole("button")).toHaveCount(0);
  await partnerRow
    .getByRole("link", { name: `Beispiel Partner ${number}` })
    .click();
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: `Beispiel Partner ${number}`,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  await page.getByLabel(/^Notiz/).fill("Wartungsfirma");
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText("Wartungsfirma")).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/budget/posten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Budgetposten" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Posten hinzufügen" }).click();
  // Die Maske öffnet sich als Dialog über der Liste.
  const itemForm = page.getByRole("dialog", { name: "Posten hinzufügen" });
  await itemForm
    .getByRole("textbox", { name: /^Bezeichnung/ })
    .fill(`Posten ${number}`);
  await pickChoice(itemForm, "Konto", `${number} Testkonto Wartung`);
  // Der Partner ist am Budgetposten Pflicht.
  await pickFromList(itemForm, /^Partner/, `Beispiel Partner ${number}`);
  // Der Betrag lässt sich netto oder brutto eintragen.
  const itemAmount = itemForm.getByRole("group", { name: /^Erwartete Kosten/ });
  await itemAmount.getByRole("button", { name: "Brutto", exact: true }).click();
  await itemAmount
    .getByRole("textbox", { name: /^Betrag brutto/ })
    .fill("1.500,00");
  await expect(itemAmount.getByText(/^Netto: 1\.260,50\s€/)).toBeVisible();
  await expect(itemForm.getByText(/^Plan: 1\.500,00\s€ nur für/)).toBeVisible();
  // Einmalig im laufenden Jahr schlägt die Werkbank „Ungeplant“ vor; dieser Posten ist eingeplant.
  await itemForm
    .getByRole("group", { name: /^Planart/ })
    .getByRole("button", { name: "Geplant zusätzlich" })
    .click();
  // Tags stehen sichtbar in der Maske.
  await itemForm
    .getByRole("group", { name: "Tags" })
    .getByRole("button", { name: `Tag ${number}`, exact: true })
    .click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  await itemForm.getByRole("button", { name: "Posten anlegen" }).click();
  await expect(
    page.getByText(
      new RegExp(
        `^Posten ${number} \\(BP-\\d{4}-\\d{3,}\\) ist gespeichert\\.$`,
      ),
    ),
  ).toBeVisible();
  // Nach dem Speichern steht der Posten in der Ansicht, mit fester Nummer.
  const itemPane = page.getByRole("dialog", { name: `Posten ${number}` });
  await expect(itemPane.getByText(/^BP-\d{4}-\d{3,}$/).first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  // Abhaken und wieder öffnen, ohne Rechnung
  await itemPane.getByRole("button", { name: "Abschließen" }).click();
  await confirmDialog(page, "Abschließen", true);
  await expect(
    page.getByText(new RegExp(`Posten ${number} ist im .* abgeschlossen\\.`)),
  ).toBeVisible();
  await itemPane.getByRole("button", { name: "Wieder öffnen" }).click();
  await confirmDialog(page, "Wieder öffnen");
  await expect(
    page.getByText(`Posten ${number} ist wieder offen.`),
  ).toBeVisible();

  await page.goto("/budget/vertraege");
  await expect(
    page.getByRole("heading", { level: 1, name: "Verträge" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Vertrag anlegen" }).click();
  const contractForm = page.getByRole("dialog", { name: "Vertrag anlegen" });
  await contractForm
    .getByRole("textbox", { name: /^Bezeichnung/ })
    .fill(`Wartung ${number}`);
  await pickFromList(
    contractForm,
    /^Vertragspartner/,
    `Beispiel Partner ${number}`,
  );
  // Turnus zuerst; das Betragsfeld heißt dann passend.
  await contractForm.getByRole("button", { name: "Monatlich" }).click();
  await contractForm
    .getByRole("group", { name: /^Monatsbetrag/ })
    .getByRole("textbox", { name: /^Betrag netto/ })
    .fill("100,00");
  await expect(
    contractForm.getByText(/^Brutto 119,00\s€ je Monat/),
  ).toBeVisible();
  // Ein Vertrag lässt sich mehreren Posten zuordnen; hier einem.
  await contractForm
    .getByRole("searchbox", { name: "Budgetposten suchen" })
    .fill(`Posten ${number}`);
  await contractForm
    .getByLabel(new RegExp(`· ${number} · Posten ${number}$`))
    .check();
  await contractForm
    .getByLabel(/^Beginn/)
    .fill(`${new Date().getFullYear()}-01-01`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  await contractForm.getByRole("button", { name: "Vertrag anlegen" }).click();
  await expect(
    page.getByText(`Wartung ${number} ist gespeichert.`),
  ).toBeVisible();
  // Nach dem Speichern steht der Vertrag in der Ansicht.
  const contractPane = page.getByRole("dialog", {
    name: `Vertrag Wartung ${number}`,
  });
  await expect(
    contractPane.getByText("Läuft unbefristet weiter."),
  ).toBeVisible();
  await expect(
    contractPane.getByText(`Posten ${number}`, { exact: false }),
  ).toBeVisible();
  // Zwölf Monatszahlungen im laufenden Jahr, brutto mit 19 %
  await expect(contractPane).toContainText("1.428,00");
  await expect(page).toHaveURL(/\/budget\/vertraege\/\d+$/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  // Monatlicher Vertrag: je Zahlung einen Posten anlegen, im Konto des zugeordneten Postens.
  // Vorgabe: das Konto der zugeordneten Posten (Karte oder Suchfeld, je nach Anzahl)
  await expect(
    contractPane
      .getByRole("radio", {
        name: `${number} Testkonto Wartung`,
        checked: true,
      })
      .or(
        contractPane.getByRole("button", {
          name: `Konto der Posten ändern: ${number} Testkonto Wartung`,
        }),
      ),
  ).toBeVisible();
  await contractPane
    .getByRole("button", { name: /^Monatsposten für .* anlegen/ })
    .click();
  await expect(
    page.getByText(/Monatsposten (ist|sind) angelegt\./),
  ).toBeVisible();

  await page.goto("/budget/rechnungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Rechnungen" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Rechnung erfassen" }).click();
  const invoiceForm = page.getByRole("dialog", { name: "Rechnung erfassen" });
  // Erst der Rechnungssteller; seine Posten stehen dann oben in der Auswahl.
  await pickFromList(
    invoiceForm,
    /^Rechnungssteller/,
    `Beispiel Partner ${number}`,
  );
  await invoiceForm
    .getByRole("textbox", { name: /^Interne Rechnungsnummer/ })
    .fill(`RE-${number}`);
  await invoiceForm
    .getByLabel(/^Rechnungsdatum/)
    .fill(`${new Date().getFullYear()}-01-01`);
  // Die Position hängt am Budgetposten; den Vertrag gibt der Posten vor.
  const first = invoiceForm.getByRole("group", {
    name: "Position",
    exact: true,
  });
  await pickFromList(first, /^Budgetposten/, `Posten ${number}`);
  await expect(
    invoiceForm.getByText(`Vertrag des Postens: Wartung ${number}`),
  ).toBeVisible();
  await first.getByRole("textbox", { name: /^Betrag netto/ }).fill("100,00");
  // Hat der Posten einen Vertrag, schließt die Position ihn nicht ab.
  await expect(
    first.getByLabel("Schließt den Budgetposten ab"),
  ).not.toBeChecked();
  // Zweite Position mit anderem Steuersatz auf denselben Budgetposten.
  await invoiceForm
    .getByRole("button", { name: "Position hinzufügen" })
    .click();
  const second = invoiceForm.getByRole("group", { name: "Position 2" });
  await pickFromList(second, /^Budgetposten/, `Posten ${number}`);
  await second.getByRole("textbox", { name: /^Betrag netto/ }).fill("50,00");
  await second.getByRole("textbox", { name: "Steuersatz (%)" }).fill("7");
  await expect(
    second.getByLabel("Schließt den Budgetposten ab"),
  ).not.toBeChecked();
  await invoiceForm
    .getByRole("textbox", { name: /^Rechnungsbetrag laut Beleg/ })
    .fill("170,00");
  await invoiceForm.getByRole("button", { name: "Rechnung erfassen" }).click();
  await expect(invoiceForm.getByRole("alert").first()).toContainText(
    "Die Positionen ergeben",
  );
  await invoiceForm
    .getByRole("textbox", { name: /^Rechnungsbetrag laut Beleg/ })
    .fill("172,50");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  await invoiceForm.getByRole("button", { name: "Rechnung erfassen" }).click();
  // Der Budgetverwalter bucht beim Erfassen sofort; die Rechnung steht dann in der Ansicht.
  await expect(
    page.getByText(`Rechnung RE-${number} ist gespeichert und gebucht.`),
  ).toBeVisible();
  const invoicePane = page.getByRole("dialog", {
    name: `Rechnung RE-${number}`,
  });
  await expect(invoicePane).toContainText("119,00");
  await expect(invoicePane).toContainText("53,50");
  await expect(invoicePane).toContainText("172,50");

  // Beleg hochladen: eine kleine PDF-Datei aus dem Speicher, dann wieder herunterladen.
  const pdf = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n",
  );
  await invoicePane
    .getByLabel(`Beleg zu Rechnung RE-${number} (PDF, bis 15 MB)`)
    .setInputFiles({
      name: "Rechnung Test.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
  await expect(
    page.getByText(`Der Beleg zu RE-${number} ist gespeichert.`),
  ).toBeVisible();
  const beleg = invoicePane.getByRole("link", { name: "Rechnung Test.pdf" });
  await expect(beleg).toBeVisible();
  const download = await page.request.get(
    (await beleg.getAttribute("href")) ?? "",
  );
  expect(download.status()).toBe(200);
  expect(download.headers()["content-disposition"]).toContain("attachment");
  expect((await download.body()).equals(pdf)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);

  // Eigener Link; von der Rechnung zum Budgetposten springen.
  await expect(page).toHaveURL(/\/budget\/rechnungen\/\d+\?jahr=\d{4}$/);
  await expect(
    invoicePane.getByRole("button", { name: "Link kopieren" }),
  ).toBeVisible();
  await invoicePane
    .getByRole("link", { name: `Posten ${number}`, exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/budget\/posten\/\d+\?jahr=\d{4}$/);
  const linkedItem = page.getByRole("dialog", { name: `Posten ${number}` });
  await expect(
    linkedItem.getByRole("link", { name: `RE-${number}`, exact: true }).first(),
  ).toBeVisible();
  await expect(
    linkedItem
      .getByRole("link", { name: `PDF von Rechnung RE-${number} öffnen` })
      .first(),
  ).toBeVisible();
  // Der Link funktioniert auch direkt geöffnet.
  await page.reload();
  await expect(
    page.getByRole("dialog", { name: `Posten ${number}` }),
  ).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);

  await page.goto("/budget/partner");
  await page.getByRole("link", { name: `Beispiel Partner ${number}` }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `Beispiel Partner ${number}` }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Verträge (1)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Rechnungen (1)" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Ansprechpartner: anlegen (erster ist Hauptkontakt), Dialog barrierefrei, Karte mit Links
  await page
    .getByRole("button", { name: "Ansprechpartner hinzufügen" })
    .click();
  const contactDialog = page.getByRole("dialog", {
    name: "Ansprechpartner hinzufügen",
  });
  await contactDialog
    .getByLabel(/Name oder Bezeichnung/)
    .fill(`Ina Beispiel ${number}`);
  await contactDialog.getByLabel(/E-Mail/).fill("ina.beispiel@example.com");
  await contactDialog.getByLabel("Telefon").fill("+49 123 456 780");
  await contactDialog.getByLabel("Erreichbar").fill("Mo bis Fr 8 bis 17 Uhr");
  await contactDialog.getByText("Vertrieb", { exact: true }).click();
  await expectNoA11yViolations(page);
  await contactDialog
    .getByRole("button", { name: "Ansprechpartner anlegen" })
    .click();
  const contactCard = page.getByRole("article", {
    name: `Ina Beispiel ${number}`,
  });
  await expect(contactCard).toContainText("Hauptkontakt");
  await expect(contactCard).toContainText("Mo bis Fr 8 bis 17 Uhr");
  await expect(
    contactCard.getByRole("link", { name: "ina.beispiel@example.com" }),
  ).toHaveAttribute("href", "mailto:ina.beispiel@example.com");
  await expectNoA11yViolations(page);
  await page.goto("/budget/partner");
  await expect(
    page.getByRole("row", { name: new RegExp(`Beispiel Partner ${number}`) }),
  ).toContainText(`Ina Beispiel ${number}`);

  await page.goto("/budget/posten");
  const itemRow = page.getByRole("row", {
    name: new RegExp(`Posten ${number}`),
  });
  // Rechnung da, aber nichts schließt ab: geplant 1.500,00, gebucht 172,50.
  await expect(itemRow).toContainText("Rechnung liegt vor");
  await expect(itemRow).toContainText("1.500,00");
  await expect(itemRow).toContainText("172,50");
  await expectNoA11yViolations(page);

  // Sortieren und Gruppieren neben der Suche, gemerkt in der Adresse
  await chooseView(page, "Gruppieren", "status");
  await expect(
    page
      .getByRole("table")
      .getByRole("button", { name: /^Rechnung liegt vor/ })
      .first(),
  ).toHaveAttribute("aria-expanded", "true");
  await chooseView(page, "Sortieren", "angelegt-ab");
  await expect(page).toHaveURL(/sortierung=angelegt-ab&gruppe=status/);
  await expectNoA11yViolations(page);
  await chooseView(page, "Gruppieren", "konto");
  await chooseView(page, "Sortieren", "nr-auf");
  // Auch mit Beleg und Betrag in der Statusspalte nicht breiter als der Bildschirm
  await expectNoA11yViolations(page);

  // Tags: in der Liste filtern, dann über fünf Jahre auswerten und die Auswahl speichern.
  await chooseFilter(page, "Tag", `Tag ${number} (1)`);
  await expect(page.getByText(/^1 von \d+ Budgetposten/)).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("link", { name: `Statistik zu „Tag ${number}“` })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Statistik" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Nach Tags" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Je Tag eine Gruppe; im laufenden Jahr „bis heute“: gebucht 172,50
  await expect(
    page.getByRole("button", { name: new RegExp(`^Tag ${number}: `) }),
  ).toHaveAttribute(
    "aria-label",
    new RegExp(`^Tag ${number}: ${new Date().getFullYear()} 172,50`),
  );
  await expect(
    page
      .getByRole("region", { name: "Budgetposten der Auswahl" })
      .getByRole("row", {
        name: new RegExp(`Posten ${number}`),
      }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByLabel(/^Auswahl speichern unter( \*)?$/)
    .fill(`Statistik ${number}`);
  await page.getByRole("button", { name: "Statistik speichern" }).click();
  await expect(
    page.getByText(`Die Statistik „Statistik ${number}“ ist gespeichert.`),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Statistik ${number}`, exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  // Nach dem Speichern steht die Seite unten; oben kommen die gespeicherten Statistiken dazu.
  // Ohne Zurückscrollen lägen deren Knöpfe teils unter der festen Kopfzeile, und axe meldet sie
  // als verdeckt. Geprüft wird daher von oben.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectNoA11yViolations(page);

  // Jahr und Jahresvergleich der Statistik
  await page.getByRole("tab", { name: "Jahr", exact: true }).click();
  await expect(
    page.getByRole("heading", {
      name: new RegExp(`^Verlauf ${new Date().getFullYear()}`),
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Weg zum Ende von/ }),
  ).toBeVisible();
  await expect(
    page.getByText("Hochrechnung", { exact: true }).first(),
  ).toBeVisible();
  // Gewählter Monat (auch per Maus) verdeckt die Linien nicht
  const march = page.getByRole("button", { name: "März anzeigen" });
  await march.hover();
  await expect(march).toHaveAttribute("aria-pressed", "true");
  const lines = await page
    .locator(".stat-lines")
    .first()
    .evaluate((svg) => {
      const style = getComputedStyle(svg);
      return { z: style.zIndex, events: style.pointerEvents };
    });
  expect(lines).toEqual({ z: "1", events: "none" });
  await expectNoA11yViolations(page);
  await page.getByRole("tab", { name: "Jahresvergleich" }).click();
  await expect(
    page.getByRole("group", { name: "Jahre im Vergleich" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Testkonto Wartung: / }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Nach Art" }).click();
  await expect(
    page.getByRole("button", { name: /^Laufende Kosten: / }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Überlappend" })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);

  await page.goto("/budget");
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Kündigungstermine" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("img", { name: /Testkonto Wartung: \d+ % ausgeschöpft/ })
      .first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/budget/planung");
  await expect(
    page.getByRole("heading", { level: 1, name: "Mehrjahresübersicht" }),
  ).toBeVisible();
  const planRow = page.getByRole("row", {
    name: new RegExp(`^Posten ${number}`),
  });
  await expect(planRow).toContainText("Rechnung liegt vor");
  await expect(planRow).toContainText("Ist 172,50");
  await expectNoA11yViolations(page);
  const excel = await page.request.get(
    (await page
      .getByRole("link", { name: "Als Excel-Datei herunterladen" })
      .getAttribute("href")) ?? "",
  );
  expect(excel.status()).toBe(200);
  expect(excel.headers()["content-type"]).toContain("spreadsheetml");
  // Eine xlsx-Datei ist ein ZIP-Archiv.
  expect((await excel.body()).subarray(0, 2).toString()).toBe("PK");

  await page.goto("/budget/einstellungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Einstellungen" }),
  ).toBeVisible();
  await expect(page.getByLabel("Beginn des Geschäftsjahrs")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Kosten eines Vertrags mit eigenen Anteilen auf die Posten verteilen", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await loginAs(page, ["Budget.Manager"], "Anton Anteil");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `A${suffix}`,
        name: `Anteile ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Anteil Partner ${suffix}`, is_contract_partner: true },
      headers,
    })
  ).json();
  for (const [name, cents] of [
    [`Lizenzen ${suffix}`, 30_000],
    [`Betrieb ${suffix}`, 10_000],
  ] as const) {
    const created = await page.request.post("/api/budget/items", {
      data: {
        account_id: account.id,
        partner_id: partner.id,
        name,
        amount_cents: cents,
      },
      headers,
    });
    expect(created.status()).toBe(201);
  }

  await page.goto("/budget/vertraege");
  await page.getByRole("button", { name: "Vertrag anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Vertrag anlegen" });
  await form
    .getByRole("textbox", { name: /^Bezeichnung/ })
    .fill(`Betreuung ${suffix}`);
  await pickFromList(form, /^Vertragspartner/, `Anteil Partner ${suffix}`);
  await form
    .getByRole("group", { name: /^Jahresbetrag/ })
    .getByRole("textbox", { name: /^Betrag netto/ })
    .fill("1.000,00");
  // Ganz unten angekommen, verdeckt die Knopfleiste das letzte Feld nicht (Handy)
  const lastItem = form.getByLabel(new RegExp(`· Lizenzen ${suffix}$`));
  await expect(lastItem).toBeVisible();
  const covered = await lastItem.evaluate((field) => {
    const body = field.closest(".form-dialog-body")!;
    body.scrollTo(0, body.scrollHeight);
    const bar = field.closest("form")!.querySelector(".form-dialog-foot")!;
    return (
      bar.getBoundingClientRect().top < field.getBoundingClientRect().bottom
    );
  });
  expect(covered, "Knopfleiste verdeckt das letzte Feld").toBe(false);
  await lastItem.check();
  await form.getByLabel(new RegExp(`· Betrieb ${suffix}$`)).check();
  const shares = form.getByRole("list", { name: "Anteile der Budgetposten" });
  // Nach den Beträgen: 300 zu 100
  await expect(shares).toContainText("75 %");
  await expect(shares).toContainText("25 %");
  await form.getByRole("button", { name: "Eigene Anteile" }).click();
  await shares.getByLabel(new RegExp(`Lizenzen ${suffix}`)).fill("60");
  await shares.getByLabel(new RegExp(`Betrieb ${suffix}`)).fill("40");
  await expect(form.getByText(/Zusammen 100 %/)).toBeVisible();
  await form.getByLabel(/^Beginn/).fill(`${new Date().getFullYear()}-01-01`);
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Vertrag anlegen" }).click();
  const pane = page.getByRole("dialog", {
    name: `Vertrag Betreuung ${suffix}`,
  });
  await expect(pane).toContainText("eigene Anteile");
  await expect(pane).toContainText("Anteil 60 %");
  await expect(pane).toContainText("Anteil 40 %");
  await expectNoA11yViolations(page);
});

test("Mehrere Budgetposten bearbeiten, exportieren und löschen", async ({
  page,
}) => {
  await loginAs(page, ["Budget.Manager"], "Bea Budget");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `M${suffix}`,
        name: `Mehrfach ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Partner ${suffix}` },
      headers,
    })
  ).json();
  await page.request.post("/api/budget/partners", {
    data: { name: `Neuer Partner ${suffix}` },
    headers,
  });
  for (const name of [`Alpha ${suffix}`, `Beta ${suffix}`]) {
    const created = await page.request.post("/api/budget/items", {
      data: {
        account_id: account.id,
        partner_id: partner.id,
        name,
        amount_cents: 10_000,
      },
      headers,
    });
    expect(created.status()).toBe(201);
  }
  await page.goto("/budget/posten");
  await page.getByLabel("Suchen").fill(suffix);
  await expect(page.getByText(/^2 von \d+ Budgetposten/)).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("budgetposten.xlsx");

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await expect(bar).toContainText("2 Budgetposten ausgewählt");
  await bar.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: "2 Budgetposten bearbeiten" });
  await edit.getByLabel("Feld").selectOption("partner_id");
  await edit
    .getByLabel("Neuer Wert")
    .selectOption({ label: `Neuer Partner ${suffix}` });
  await expect(edit).toContainText("2 werden geändert");
  await expectNoA11yViolations(page);
  await edit.getByRole("button", { name: "2 Budgetposten ändern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Budgetposten geändert" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await bar.getByRole("button", { name: "Löschen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("2 werden gelöscht");
  await dialog.getByRole("button", { name: "2 Budgetposten löschen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Budgetposten gelöscht" }),
  ).toBeVisible();
});

test("Fehlenden Rechnungssteller beim Erfassen anlegen", async ({ page }) => {
  await loginAs(page, ["Budget.Editor"], "Bea Budget");
  const firm = `Neue Firma ${test.info().project.name} ${Date.now()} GmbH`;
  await page.goto("/budget/rechnungen");
  await page.getByRole("button", { name: "Rechnung erfassen" }).click();
  const form = page.getByRole("dialog", { name: "Rechnung erfassen" });
  const number = form.getByRole("textbox", {
    name: /^Interne Rechnungsnummer/,
  });
  await number.fill("RE-neu");
  const box = form.getByRole("combobox", { name: /^Rechnungssteller/ });
  await box.fill(firm);
  await expect(
    form.getByRole("option", {
      name: `„${firm}“ als Rechnungssteller anlegen`,
    }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await box.press("ArrowDown");
  await box.press("Enter");
  const name = form.getByLabel(/^Name der Firma/);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue(firm);
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Anlegen und wählen" }).click();
  await expect(
    form.getByText(`„${firm}“ ist als Rechnungssteller angelegt.`),
  ).toBeVisible();
  // Das Fenster blieb offen, das schon Eingetragene steht noch da
  await expect(number).toHaveValue("RE-neu");
  await expect(
    form.getByRole("button", { name: /^Rechnungssteller ändern/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Rechnung aus einem Posten und aus der Auswahl erfassen", async ({
  page,
}) => {
  await loginAs(page, ["Budget.Editor"], "Ina Beispiel");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `R${suffix}`,
        name: `Aus Posten ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Rechnungspartner ${suffix}` },
      headers,
    })
  ).json();
  const items = [];
  for (const name of [`Wartung ${suffix}`, `Support ${suffix}`]) {
    const created = await page.request.post("/api/budget/items", {
      data: {
        account_id: account.id,
        partner_id: partner.id,
        name,
        amount_cents: 119_000,
      },
      headers,
    });
    expect(created.status()).toBe(201);
    items.push(await created.json());
  }

  // Am Posten: die Maske ist mit Partner, Posten und offenem Rest vorbelegt.
  await page.goto(`/budget/posten/${items[0].id}`);
  const pane = page.getByRole("dialog", { name: `Wartung ${suffix}` });
  await pane.getByRole("button", { name: "Rechnung erfassen" }).click();
  const form = page.getByRole("dialog", { name: "Rechnung erfassen" });
  await expect(
    form.getByText(`Aus dem Posten ${items[0].number} übernommen`),
  ).toBeVisible();
  await expect(form.getByLabel(/^Betrag netto/)).toHaveValue("1000,00");
  await expect(
    form.getByRole("button", { name: /^Rechnungssteller ändern/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  // Der Beleg liegt schon beim Erfassen daneben: Datei wählen, Vorschau ansehen.
  await form.getByLabel(/^Beleg \(PDF/).setInputFiles({
    name: "Beleg Test.pdf",
    mimeType: "application/pdf",
    buffer: samplePdf(),
  });
  const preview = form.getByRole("button", { name: "Vorschau", exact: true });
  if ((await preview.getAttribute("aria-expanded")) === "false") {
    // Am Handy ist sie anfangs eingeklappt.
    await preview.click();
  }
  await expect(
    form.getByRole("img", { name: "Beleg Test.pdf, Seite 1 von 1" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  // Mit Eingaben fragt der Dialog vor dem Schließen nach.
  await page.keyboard.press("Escape");
  const question = page.getByRole("alertdialog", {
    name: "Eingaben verwerfen?",
  });
  await expect(question).toBeVisible();
  await expectNoA11yViolations(page);
  await question.getByRole("button", { name: "Abbrechen" }).click();
  await form.getByLabel(/^Interne Rechnungsnummer/).fill(`RE-${suffix}`);
  await form
    .getByLabel(/^Rechnungsdatum/)
    .fill(new Date().toISOString().slice(0, 10));
  await form.getByRole("button", { name: "Rechnung erfassen" }).click();
  await expect(
    page.getByRole("status").filter({
      hasText: `RE-${suffix} ist gespeichert und wartet auf die Prüfung`,
    }),
  ).toBeVisible();

  // Der Dialog lag über der Liste; der Beleg hängt an der gespeicherten Rechnung.
  await expect(form).toBeHidden();
  await expect(page).toHaveURL(/\/budget\/posten/);
  await expect(
    page.getByRole("link", { name: /Beleg.*öffnen|PDF/ }).first(),
  ).toBeVisible();

  // Aus der Auswahl: eine Position je Posten.
  await page.goto("/budget/posten");
  await page.getByLabel("Suchen").fill(suffix);
  await expect(page.getByText(/^2 von \d+ Budgetposten/)).toBeVisible();
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await bar.getByRole("button", { name: "Sammelrechnung" }).click();
  await expect(form.getByText("Aus 2 Posten übernommen")).toBeVisible();
  await expect(form.getByRole("group", { name: "Position 2" })).toBeVisible();
  // Der erste Posten ist schon ganz erfasst: sein Betrag bleibt leer, mit Hinweis.
  await expect(form.getByText(/schon alles erfasst/)).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Rechnungen im Blatt prüfen und nacheinander buchen", async ({ page }) => {
  await loginAs(page, ["Budget.Editor"], "Ina Beispiel");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const create = async (path: string, data: object) => {
    const response = await page.request.post(`/api/budget/${path}`, {
      data,
      headers,
    });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const account = await create("accounts", {
    number: `B${suffix}`,
    name: `Buchen ${suffix}`,
    kind: "laufend",
  });
  const partner = await create("partners", { name: `Buchpartner ${suffix}` });
  const item = await create("items", {
    account_id: account.id,
    partner_id: partner.id,
    name: `Lizenzen ${suffix}`,
    amount_cents: 200_000,
  });
  for (const number of ["A", "B"]) {
    await create("invoices", {
      invoicer_id: partner.id,
      internal_number: `${number}-${suffix}`,
      invoice_date: new Date().toISOString().slice(0, 10),
      lines: [{ item_id: item.id, net_cents: 100_000, tax_rate_bp: 1900 }],
    });
  }

  await loginAs(page, ["Budget.Manager"], "Bodo Beispiel");
  await page.goto("/budget/rechnungen");
  await page.getByLabel("Suchen").fill(suffix);
  await page.getByRole("button", { name: `B-${suffix}`, exact: true }).click();
  const second = page.getByRole("dialog", { name: `Rechnung B-${suffix}` });
  // Beide zu prüfenden Rechnungen zählen schon gegen den Plan.
  await expect(second.getByText(/380,00.*über dem Plan/)).toBeVisible();
  await expect(second.getByText("1 von 2")).toBeVisible();
  await expectNoA11yViolations(page);
  await second.getByRole("button", { name: "Nächste" }).click();
  await expect(
    page.getByRole("dialog", { name: `Rechnung A-${suffix}` }),
  ).toBeVisible();
  // Beim Blättern geht der Fokus auf die Überschrift; von dort blättern die Pfeiltasten.
  await expect(
    page.getByRole("heading", { level: 2, name: `Rechnung A-${suffix}` }),
  ).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await second.getByRole("button", { name: "Buchen und weiter" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("über dem Plan");
  await confirmDialog(page, "Buchen");
  const first = page.getByRole("dialog", { name: `Rechnung A-${suffix}` });
  await expect(first).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: `Weiter mit A-${suffix}` }),
  ).toBeInViewport();
  await first.getByRole("button", { name: "Buchen", exact: true }).click();
  await confirmDialog(page, "Buchen");
  await expect(first.getByText("gebucht", { exact: true })).toBeVisible();

  await first.getByRole("link", { name: `Lizenzen ${suffix}` }).click();
  const sheet = page.getByRole("dialog", { name: `Lizenzen ${suffix}` });
  await expect(sheet.getByText("über dem Plan")).toBeVisible();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/\/budget\/posten(\?|$)/);
});

test("Liegengebliebene Belege: je Posten eine Rechnung erfassen", async ({
  page,
}) => {
  await loginAs(page, ["Budget.Editor"], "Ina Beispiel");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `S${suffix}`,
        name: `Schnell ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const items = [];
  for (const name of [`Druck ${suffix}`, `Hosting ${suffix}`]) {
    const partner = await (
      await page.request.post("/api/budget/partners", {
        data: { name: `Partner ${name}` },
        headers,
      })
    ).json();
    const created = await page.request.post("/api/budget/items", {
      data: {
        account_id: account.id,
        partner_id: partner.id,
        name,
        amount_cents: 119_000,
      },
      headers,
    });
    expect(created.status()).toBe(201);
    items.push(await created.json());
  }

  await page.goto("/budget/posten");
  await page.getByLabel("Suchen").fill(suffix);
  await expect(page.getByText(/^2 von \d+ Budgetposten/)).toBeVisible();
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  // Verschiedene Partner: keine Sammelrechnung, dafür je Posten eine Rechnung.
  await bar.getByRole("button", { name: "Sammelrechnung" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "desselben Partners" }),
  ).toBeVisible();
  await bar.getByRole("button", { name: "Rechnungen erfassen" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Rechnungen erfassen" }),
  ).toBeVisible();
  const first = page.getByRole("group", {
    name: `${items[0].number} · Druck ${suffix}`,
  });
  const second = page.getByRole("group", {
    name: `${items[1].number} · Hosting ${suffix}`,
  });
  await expect(first.getByLabel(/^Betrag brutto/)).toHaveValue("1190,00");
  await expectNoA11yViolations(page);

  await page
    .getByLabel("Rechnungsdatum für alle")
    .fill(new Date().toISOString().slice(0, 10));
  await page.getByRole("button", { name: "Für alle übernehmen" }).click();
  await first.getByLabel(/^Interne Rechnungsnummer/).fill(`D-${suffix}`);
  await second.getByLabel(/^Interne Rechnungsnummer/).fill(`H-${suffix}`);
  await page.getByRole("button", { name: "2 Rechnungen erfassen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("werden erfasst");
  await dialog.getByRole("button", { name: "2 erfassen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Rechnungen erfasst" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: `Rechnung D-${suffix}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Dieselbe Nummer noch einmal: die Zeile bleibt mit Grund stehen.
  await page.goto(`/budget/rechnungen/erfassen?posten=${items[0].id}`);
  await first.getByLabel(/^Interne Rechnungsnummer/).fill(`D-${suffix}`);
  await first
    .getByLabel(/^Rechnungsdatum/)
    .fill(new Date().toISOString().slice(0, 10));
  // Schon ganz erfasst: kein offener Rest, der Betrag kommt vom Beleg.
  await expect(first.getByLabel(/^Betrag brutto/)).toHaveValue("");
  await first.getByLabel(/^Betrag brutto/).fill("10");
  await page.getByRole("button", { name: "Rechnung erfassen" }).click();
  await expect(first.getByText(/ist schon vergeben/)).toBeVisible();
});

test("Mehrere Rechnungen buchen, exportieren und löschen", async ({
  page,
  browser,
}) => {
  await loginAs(page, ["Budget.Manager"], "Bea Budget");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `R${suffix}`,
        name: `Rechnung ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Steller ${suffix}` },
      headers,
    })
  ).json();
  const item = await (
    await page.request.post("/api/budget/items", {
      data: {
        account_id: account.id,
        partner_id: partner.id,
        name: `Posten ${suffix}`,
      },
      headers,
    })
  ).json();
  const settings = await (
    await page.request.get("/api/budget/settings")
  ).json();
  // Vorlegen als IT: Die Rechnungen warten auf die Prüfung
  const it = await browser.newContext({ baseURL: BASE_URL });
  const itPage = await it.newPage();
  await loginAs(itPage, ["Budget.Editor"], "Ida IT");
  for (const number of [`RE-A-${suffix}`, `RE-B-${suffix}`]) {
    const created = await itPage.request.post("/api/budget/invoices", {
      data: {
        invoicer_id: partner.id,
        internal_number: number,
        invoice_date: `${settings.current_year}-02-10`,
        lines: [{ item_id: item.id, net_cents: 10_000, tax_rate_bp: 1900 }],
      },
      headers,
    });
    expect(created.status(), await created.text()).toBe(201);
  }
  await it.close();

  await page.goto(`/budget/rechnungen?jahr=${settings.current_year}`);
  await page.getByLabel("Suchen").fill(suffix);
  await expect(page.getByText(/^2 von \d+ Rechnungen/)).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("rechnungen.xlsx");

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await expect(bar).toContainText("2 Rechnungen ausgewählt");
  await expectSelectionBarBelowList(page);
  await expectNoA11yViolations(page);
  await bar.getByRole("button", { name: "Buchen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("2 werden geändert");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "2 Rechnungen buchen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Rechnungen gebucht" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await bar.getByRole("button", { name: "Löschen" }).click();
  await expect(dialog).toContainText("2 werden gelöscht");
  await dialog.getByRole("button", { name: "2 Rechnungen löschen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Rechnungen gelöscht" }),
  ).toBeVisible();
});

test("Mehrere Verträge und Partner bearbeiten, exportieren und löschen", async ({
  page,
}) => {
  await loginAs(page, ["Budget.Manager"], "Bea Budget");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const partners = [];
  for (const name of [
    `Vertragsfirma A ${suffix}`,
    `Vertragsfirma B ${suffix}`,
  ]) {
    const created = await page.request.post("/api/budget/partners", {
      data: { name },
      headers,
    });
    expect(created.status()).toBe(201);
    partners.push(await created.json());
  }
  const settings = await (
    await page.request.get("/api/budget/settings")
  ).json();
  for (const title of [`Vertrag A ${suffix}`, `Vertrag B ${suffix}`]) {
    const created = await page.request.post("/api/budget/contracts", {
      data: {
        title,
        partner_id: partners[0].id,
        starts_on: `${settings.current_year}-01-01`,
        net_cents: 10_000,
        tax_rate_bp: 1900,
        interval: "monatlich",
        dpa_status: "fehlt",
      },
      headers,
    });
    expect(created.status(), await created.text()).toBe(201);
  }

  await page.goto("/budget/vertraege");
  await page.getByLabel("Suchen").fill(suffix);
  await expect(page.getByText(/^2 von \d+ Verträge/)).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("vertraege.xlsx");
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await expect(bar).toContainText("2 Verträge ausgewählt");
  await bar.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: "2 Verträge bearbeiten" });
  await edit.getByLabel("Feld").selectOption("dpa_status");
  await edit.getByLabel("Neuer Wert").selectOption("vorhanden");
  await expectNoA11yViolations(page);
  await expect(edit).toContainText("2 werden geändert");
  await edit.getByRole("button", { name: "2 Verträge ändern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Verträge geändert" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await bar.getByRole("button", { name: "Löschen" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "2 Verträge löschen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Verträge gelöscht" }),
  ).toBeVisible();

  // Partner: beide stilllegen
  await page.goto("/budget/partner");
  for (const partner of partners) {
    await page
      .getByRole("checkbox", { name: `${partner.name} auswählen` })
      .check();
  }
  await expect(bar).toContainText("2 Partner ausgewählt");
  await expectNoA11yViolations(page);
  await bar.getByRole("button", { name: "Bearbeiten" }).click();
  const partnerEdit = page.getByRole("dialog", {
    name: "2 Partner bearbeiten",
  });
  await partnerEdit.getByLabel("Feld").selectOption("active");
  await partnerEdit.getByLabel("Neuer Wert").selectOption("nein");
  await partnerEdit.getByRole("button", { name: "2 Partner ändern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Partner geändert" }),
  ).toBeVisible();
});

test("Lesende sehen das Budget, ändern aber nichts", async ({ page }) => {
  await loginAs(page, ["Budget.Reader"], "Lena Lesend");
  await page.goto("/budget");
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: /^Planung und Ist/ }),
  ).toBeVisible();
  await expect(page.getByText(/Nur Lesezugriff/)).toBeVisible();
  await page.goto("/budget/posten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Budgetposten" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Posten hinzufügen" }),
  ).toHaveCount(0);
  await page.goto("/budget/konten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Konten" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Konto anlegen" })).toHaveCount(
    0,
  );
  for (const [path, title] of [
    ["/budget/vertraege", "Verträge"],
    ["/budget/rechnungen", "Rechnungen"],
    ["/budget/planung", "Mehrjahresübersicht"],
    ["/budget/statistik", "Statistik"],
    ["/budget/partner", "Partner"],
  ] as const) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /(anlegen|erfassen)$/ }),
    ).toHaveCount(0);
  }
  await page.goto("/budget/einstellungen");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();

  const headers = { Origin: ORIGIN };
  const account = { number: "X1", name: "Unerlaubt", kind: "laufend" };
  expect(
    (
      await page.request.post("/api/budget/accounts", {
        data: account,
        headers,
      })
    ).status(),
  ).toBe(403);
  const item = { account_id: 1, name: "Unerlaubt", amount_cents: 1 };
  expect(
    (
      await page.request.post("/api/budget/items", { data: item, headers })
    ).status(),
  ).toBe(403);
  const statistic = { name: "Unerlaubt", tags: ["Cloud"], mode: "any" };
  expect(
    (
      await page.request.post("/api/budget/statistics", {
        data: statistic,
        headers,
      })
    ).status(),
  ).toBe(403);
});

test("Ohne Budget-Rolle gibt es den Bereich und die Daten nicht", async ({
  page,
}) => {
  await loginAs(page, ["Tools.User"], "Tina Tools");
  await page.goto("/budget");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  for (const path of [
    "/api/budget/overview",
    "/api/budget/accounts",
    "/api/budget/settings",
    "/api/budget/items",
    "/api/budget/partners",
    "/api/budget/invoices",
    "/api/budget/planning",
    "/api/budget/export",
    "/api/budget/tags",
    "/api/budget/statistics",
    "/api/budget/contracts",
  ]) {
    expect((await page.request.get(path)).status()).toBe(403);
  }
});

test("Spaltenbreiten ändern und in der Trefferzeile zurücksetzen", async ({
  page,
}, testInfo) => {
  // Griffe gibt es nur in der Tabellenansicht am PC; Tablet und Handy zeigen hier Karten
  test.skip(testInfo.project.name !== "desktop", "Kartenansicht ohne Griffe");
  await loginAs(page, ["Budget.Manager"], "Sina Spalte");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `S${suffix}`,
        name: `Spalten ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Spalten Partner ${suffix}` },
      headers,
    })
  ).json();
  const year = (await (await page.request.get("/api/budget/settings")).json())
    .current_year;
  await page.request.post("/api/budget/items", {
    data: {
      account_id: account.id,
      partner_id: partner.id,
      name: `Spaltenposten ${suffix}`,
      amount_cents: 10_000,
      start_year: year,
      end_year: year,
    },
    headers,
  });

  await page.goto("/budget/posten");
  const reset = page.getByRole("button", {
    name: "Spaltenbreiten zurücksetzen",
  });
  await expect(page.getByRole("table").first()).toBeVisible();
  await expect(reset).toHaveCount(0);
  const handle = page.locator(".col-resize").first();
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  // Der Knopf steht in der Zeile mit der Trefferzahl, nicht über der Tabelle
  const head = page.locator(".list-head").filter({ has: reset });
  await expect(head.getByRole("status")).toContainText("Budgetposten");
  await expectNoA11yViolations(page);
  await reset.click();
  await expect(reset).toHaveCount(0);
});

test("Interne Rechnungsnummer: Schema festlegen und beim Erfassen prüfen", async ({
  page,
}) => {
  await loginAs(page, ["Budget.Manager"], "Bea Budget");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Nummernpartner ${suffix}` },
      headers,
    })
  ).json();
  try {
    await page.goto("/budget/einstellungen");
    await page.getByLabel("Aufbau der Nummer prüfen").check();
    await page.getByLabel("Vorsatz").fill(`N${suffix}`);
    await page.getByLabel("Trennzeichen").selectOption("/");
    await expect(page.getByText(/^So sieht eine Nummer aus/)).toContainText(
      `N${suffix}/`,
    );
    await expectNoA11yViolations(page);
    await page.getByRole("button", { name: "Schema speichern" }).click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Das Schema ist gespeichert" }),
    ).toBeInViewport();

    await page.goto("/budget/rechnungen");
    await page.getByRole("button", { name: "Rechnung erfassen" }).click();
    const form = page.getByRole("dialog", { name: "Rechnung erfassen" });
    await pickFromList(form, /^Rechnungssteller/, partner.name);
    const internal = form.getByRole("textbox", {
      name: /^Interne Rechnungsnummer/,
    });
    await internal.fill(`n${suffix} 27 129`);
    await expect(form.getByText(/^Passt nicht zum Schema/)).toBeVisible();
    await expectNoA11yViolations(page);
    await form
      .getByRole("button", { name: `N${suffix}/27/00129 übernehmen` })
      .click();
    await expect(internal).toHaveValue(`N${suffix}/27/00129`);
    await expect(
      form.getByText("Passt zum Schema und ist noch frei."),
    ).toBeVisible();
  } finally {
    // Das Schema gilt für alle; andere Tests erfassen Rechnungen ohne eins.
    await page.request.put("/api/budget/settings/invoice-number", {
      data: { format: null },
      headers,
    });
  }
});
