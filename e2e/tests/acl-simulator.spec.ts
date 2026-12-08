import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";

test("ACL-Simulator: Beispiel prüfen, Plattform wechseln, Eintrag bearbeiten, Export und Import", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Tools.User"], "Tina Tools");
  await page.goto("/it-tools/acl-simulator");
  await expect(
    page.getByRole("heading", { level: 1, name: "ACL-Simulator" }),
  ).toBeVisible();
  // Nichts in der Adresse
  await expect(page).toHaveURL(/\/it-tools\/acl-simulator$/);
  await expect(page.getByText("Beispiel, nicht änderbar")).toBeVisible();

  // Prüfen: Ina darf in Angebote anlegen, Max nicht
  const check = page.getByRole("region", { name: "Prüfen" });
  await expect(
    check.getByText("Erlaubt", { exact: true }).first(),
  ).toBeVisible();
  await check.getByLabel("Person").selectOption({ label: "Max Muster" });
  await expect(
    check.getByText("Verweigert", { exact: true }).first(),
  ).toBeVisible();
  await expect(check.getByText(/geerbt von Einkauf/).first()).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Gleiches Szenario auf den anderen Plattformen",
    }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Plattform wechseln: Linux zeigt die ACL wie getfacl
  await page.getByRole("button", { name: "Linux", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "group:einkauf-lesen:r-x" }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(/erste passende Klasse entscheidet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Windows", exact: true }).click();

  // Kopie bearbeiten: neuer Eintrag mit Vorschau und icacls-Befehl
  await page.getByRole("button", { name: "Als Kopie bearbeiten" }).click();
  await expect(
    page.getByText("Du bearbeitest jetzt eine Kopie."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Einkauf", exact: true }).click();
  await page.getByRole("button", { name: "Eintrag", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Eintrag hinzufügen" });
  await sheet
    .getByLabel("Wer")
    .selectOption({ label: "Ben Beispiel (Person)" });
  await expect(
    sheet.getByRole("heading", { name: "Wo kommt der Eintrag an?" }),
  ).toBeVisible();
  await expect(sheet.getByText("Vererbung aus").first()).toBeVisible();
  await expect(
    sheet.getByText(
      /icacls ".*Einkauf" \/grant ".*Ben Beispiel:\(OI\)\(CI\)RX"/,
    ),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText("Der Eintrag ist übernommen.")).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Ben Beispiel" }).first(),
  ).toBeVisible();

  // Export und Import
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportieren" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(
    "Kopie-von-Ablage-mit-Schreibschutz.json",
  );
  const path = testInfo.outputPath("szenario.json");
  await file.saveAs(path);
  expect(JSON.parse(readFileSync(path, "utf8")).schema).toBe(1);

  await page.getByRole("button", { name: "Importieren" }).click();
  const importSheet = page.getByRole("dialog", {
    name: "Szenario importieren",
  });
  await importSheet.getByLabel(/Szenario als JSON-Datei/).setInputFiles({
    name: "kaputt.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ schema: 1, name: "x" })),
  });
  await expect(
    importSheet.getByText("Die Datei lässt sich nicht laden:"),
  ).toBeVisible();
  await importSheet.getByLabel(/Szenario als JSON-Datei/).setInputFiles(path);
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Verwerfen" })
    .click();
  await expect(
    page.getByText("„Kopie von Ablage mit Schreibschutz“ ist importiert."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Einkauf", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "Ben Beispiel" }).first(),
  ).toBeVisible();
});

test("ACL-Simulator: Matrix, Hinweise, Vorlage und Übertragen", async ({
  page,
}) => {
  await loginAs(page, ["Tools.User"], "Tina Tools");
  await page.goto("/it-tools/acl-simulator");

  // Matrix: Feld anklicken füllt die Prüfung
  await page.getByRole("tab", { name: "Matrix" }).click();
  await expect(
    page.getByRole("columnheader", { name: "Ina Beispiel" }),
  ).toBeVisible();
  // Der Kopf steht über der ersten Zeile und haftet oben am Kasten, auch beim Scrollen
  const wrap = page.locator(".acl-matrix-wrap");
  const head = page.getByRole("columnheader", { name: "Ordner" });
  const firstRow = page.locator(".acl-matrix tbody tr").first();
  const headBox = (await head.boundingBox())!;
  expect(headBox.y + headBox.height).toBeLessThanOrEqual(
    (await firstRow.boundingBox())!.y + 1,
  );
  await wrap.evaluate((el) => el.scrollTo(0, 120));
  await expect
    .poll(async () =>
      Math.round((await head.boundingBox())!.y - (await wrap.boundingBox())!.y),
    )
    .toBe(0);
  await wrap.evaluate((el) => el.scrollTo(0, 0));
  await expectNoA11yViolations(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("acl-matrix.xlsx");
  await page
    .getByRole("button", { name: "Max Muster in Angebote: Lesen, prüfen" })
    .click();
  const check = page.getByRole("region", { name: "Prüfen" });
  await expect(check.getByLabel("Person")).toHaveValue("u-max");
  await expect(
    check.getByText("Verweigert", { exact: true }).first(),
  ).toBeVisible();

  // Hinweise mit Sprung zur Stelle
  await page.getByRole("tab", { name: /Hinweise \(\d+\)/ }).click();
  await expect(page.getByText("Vererbung unterbrochen")).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Zur Stelle: Verträge" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: "Verträge" }),
  ).toBeVisible();

  // Kopie: Übertragen mit Vorschau und Bestätigung
  await page.getByRole("button", { name: "Als Kopie bearbeiten" }).click();
  await page.getByRole("button", { name: "Einkauf", exact: true }).click();
  await page
    .getByRole("button", { name: "Auf Untergeordnete übertragen" })
    .click();
  const sheet = page.getByRole("dialog", {
    name: "Auf Untergeordnete übertragen",
  });
  await expect(sheet.getByText(/Vorher und nachher \(2\)/)).toBeVisible();
  await expect(sheet.getByText(/icacls .* \/reset \/T \/C/)).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Übertragen", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Übertragen", exact: true })
    .click();
  await expect(page.getByText("Die Einträge sind übertragen.")).toBeVisible();

  // Vorlage AGDLP legt Ordner und Gruppen an
  await page.getByRole("button", { name: "Vorlage anwenden" }).click();
  const template = page.getByRole("dialog", { name: "Vorlage anwenden" });
  await template.getByText("Abteilungsordner nach AGDLP").click();
  await template.getByLabel("Name der Abteilung").fill("Personal");
  await expectNoA11yViolations(page);
  await template.getByRole("button", { name: "Anwenden", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Anwenden", exact: true })
    .click();
  await expect(page.getByText("Die Vorlage ist angewendet.")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 3, name: "Personal" }),
  ).toBeVisible();
  await expect(page.getByText("GG-Personal").first()).toBeVisible();
});

test("ACL-Simulator: speichern, Verlauf, zurückholen, Rückfrage beim Verlassen, löschen", async ({
  page,
}, testInfo) => {
  const name = `Testszenario ${testInfo.project.name}`;
  await loginAs(
    page,
    ["Tools.User"],
    `Sina Speichern ${testInfo.project.name}`,
  );
  await page.goto("/it-tools/acl-simulator");

  // Beispiel unter eigenem Namen speichern
  await page.getByRole("button", { name: "Speichern unter" }).click();
  const saveAs = page.getByRole("dialog", { name: "Speichern unter" });
  await expect(saveAs.getByText(/erfundene Namen/)).toBeVisible();
  await saveAs.getByLabel("Name").fill(name);
  await expectNoA11yViolations(page);
  await saveAs.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText(`„${name}“ ist gespeichert.`)).toBeVisible();
  await expect(page.getByText("gespeichert", { exact: true })).toBeVisible();

  // ändern: Marke und Rückfrage beim Verlassen
  await page.getByRole("button", { name: "Einkauf", exact: true }).click();
  await page.getByRole("button", { name: "Umbenennen" }).click();
  await page.getByLabel("Neuer Name").fill("Beschaffung");
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText("nicht gespeichert")).toBeVisible();
  await page.getByRole("link", { name: "Zurück: IT-Tools" }).click();
  const leave = page.getByRole("alertdialog", { name: "Seite verlassen?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page).toHaveURL(/acl-simulator$/);

  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Das Szenario ist gespeichert.")).toBeVisible();

  // Verlauf: Stand 1 zurückholen
  await page
    .getByRole("region", { name: "ACL-Simulator" })
    .getByRole("button", { name: "Verlauf", exact: true })
    .click();
  const versions = page.getByRole("dialog", { name: "Verlauf" });
  await expect(versions.getByText("Stand 2")).toBeVisible();
  await expectNoA11yViolations(page);
  await versions.getByRole("button", { name: "Stand 1 zurückholen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Zurückholen" })
    .click();
  await expect(page.getByText(/jetzt Stand 3/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Einkauf", exact: true }),
  ).toBeVisible();

  // Szenarien: öffnen und löschen
  await page.getByRole("button", { name: "Szenarien" }).click();
  const list = page.getByRole("dialog", { name: "Szenarien" });
  await expect(list.getByText(name, { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await list.getByRole("button", { name: `${name} löschen` }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Löschen" })
    .click();
  await expect(page.getByText(`„${name}“ ist gelöscht.`)).toBeVisible();
  await expect(
    list.getByText("Du hast noch keine Szenarien gespeichert."),
  ).toBeVisible();
});
