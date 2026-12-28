/** Eigenes Recht „Standorte“: lesen und verwalten, ohne den IT-Bestand. */
import { expect, test } from "@playwright/test";
import { png } from "./bild";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
} from "./helpers";
import { headers, ownRoom } from "./raeume";

const MANAGE = ["Standorte.Reader", "Standorte.Admin"];

test("Standorte: verwalten ohne IT-Bestand, lesen nur mit Nummer", async ({
  page,
}, testInfo) => {
  const tag = `Recht ${testInfo.project.name}`;
  await loginAs(page, MANAGE, "Ole Ortspflege");
  const floor = await ownRoom(page, tag, ["0.07 Kasse"]);
  const plan = await page.request.put(`/api/inventory/floors/${floor}/plan`, {
    headers: { ...headers, "Content-Type": "image/png" },
    data: png(800, 500),
  });
  expect(plan.ok()).toBe(true);

  // Verwalten: voller Name, ändern erlaubt, kein Rack- und Hardware-Menü
  await page.goto("/");
  await openPage(page, "IT-Bestand", "Standorte");
  await page.goto(`/bestand/standorte/etage/${floor}`);
  const map = page.getByRole("group", { name: "Grundriss Erdgeschoss" });
  await map.getByRole("button", { name: "0.07 Kasse" }).click();
  const side = page.getByRole("region", { name: "Raum 0.07 Kasse" });
  await expect(
    side.getByText(/^Arbeitsplätze, Personen und Geräte sieht nur/),
  ).toBeVisible();
  await side.getByLabel(/Nutzung oder Beschreibung/).fill("Bargeld");
  await side.getByRole("button", { name: "Raum speichern" }).click();
  await expect(side.getByText("Bargeld", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Räume bearbeiten" }).click();
  await expect(page.getByRole("button", { name: "Fertig" })).toBeVisible();
  await expectNoA11yViolations(page);

  // Lesen: nur die Nummer, nichts zu ändern
  await loginAs(page, ["Standorte.Reader"], "Lena Leser");
  await page.goto(`/bestand/standorte/etage/${floor}`);
  await map.getByRole("button", { name: "0.07", exact: true }).click();
  await expect(page.getByText(/Kasse|Bargeld/)).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  for (const name of ["Räume bearbeiten", "Raum speichern"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
});
