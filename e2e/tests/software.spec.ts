import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";

test("Software: Paket anlegen, Kontingent und Bestandteil eintragen, in der Liste sehen", async ({
  page,
}) => {
  const name = `Kreativ-Suite ${Date.now()}`;
  await loginAs(page, ["Software.Reader", "Software.Manager"], "Sven Software");
  await page.goto("/bestand/software");
  await expect(
    page.getByRole("heading", { level: 1, name: "Software" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "Software hinzufügen" }).click();
  await page.getByRole("radio", { name: /Paket/ }).check();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expectNoA11yViolations(page);

  // Kontingent
  await page.getByRole("button", { name: "Kontingent hinzufügen" }).click();
  const quota = page.getByRole("dialog", { name: "Kontingent hinzufügen" });
  await quota.getByLabel(/^Name/).fill("Alle Apps");
  await quota.getByLabel(/^Menge/).fill("10");
  await quota.getByLabel(/^Preis je Lizenz/).fill("1140,00");
  await expectNoA11yViolations(page);
  await quota.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Das Kontingent ist gespeichert.")).toBeVisible();
  const quotas = page.getByRole("region", { name: "Liste der Kontingente" });
  await expect(quotas.getByText("0 von 10")).toBeVisible();

  // Bestandteil
  await page.getByRole("button", { name: "Bestandteil hinzufügen" }).click();
  const part = page.getByRole("dialog", { name: "Bestandteil hinzufügen" });
  await part.getByLabel(/^Name/).fill("Layout");
  await part.getByLabel(/^Stichwörter/).fill("Satz, Druckvorlage");
  await part.getByRole("checkbox", { name: "Alle Apps" }).check();
  await part.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page.getByText("Der Bestandteil ist gespeichert."),
  ).toBeVisible();
  const parts = page.getByRole("region", { name: "Liste der Bestandteile" });
  await expect(parts.getByText("Druckvorlage")).toBeVisible();

  // Zurück zur Liste
  await page.getByRole("link", { name: "Alle Software" }).click();
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row.getByText("0 von 10")).toBeVisible();
  await expect(row.getByText("nicht verknüpft")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Software: Lesen ohne Hardware-Rechte zeigt nur die Software", async ({
  page,
}) => {
  await loginAs(page, ["Software.Reader"], "Lea Leser");
  await page.goto("/bestand/software");
  await expect(
    page.getByRole("heading", { level: 1, name: "Software" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Software hinzufügen" }),
  ).toHaveCount(0);
  await page.goto("/bestand/hardware");
  await expect(
    page.getByRole("heading", { level: 1, name: "Hardware" }),
  ).toHaveCount(0);
});

test("Software: Reiter Nutzer & Lizenzen mit Gruppen, Abgleich, Nutzerliste und Kosten", async ({
  page,
}) => {
  const name = `Zeiterfassung ${Date.now()}`;
  await loginAs(page, ["Software.Reader", "Software.Manager"], "Sven Software");
  await page.goto("/bestand/software");
  await page.getByRole("button", { name: "Software hinzufügen" }).click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Kosten je Abteilung/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Nutzer & Lizenzen" }).click();
  await expect(
    page.getByRole("heading", { name: /Entra-Gruppen/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Abgleich mit Entra/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Nutzerliste/ }),
  ).toBeVisible();
  await expect(page.getByText("Keine offenen Abweichungen.")).toBeVisible();
  await expectNoA11yViolations(page);
});
