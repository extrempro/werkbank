import { expect, test } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, loginAs } from "./helpers";

test("Zuständigkeiten: Laufwerk eintragen, Hinweis, Rolle ändern, austragen, löschen", async ({
  page,
}, testInfo) => {
  const origin = { Origin: new URL(BASE_URL).origin };
  const stamp = `${testInfo.project.name} ${Date.now().toString(36)}`;
  const name = `Planung ${stamp}`;
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  await page.goto("/bestand/zustaendigkeiten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Zuständigkeiten" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Neues Laufwerk im Blatt von rechts
  await page.getByRole("button", { name: "Laufwerk eintragen" }).click();
  const create = page.getByRole("dialog", { name: "Laufwerk eintragen" });
  await create.getByLabel(/^Name/).fill(name);
  await create.getByLabel(/^Pfad/).fill("\\\\nas-a\\Planung");
  await expectNoA11yViolations(page);
  await create.getByRole("button", { name: "Laufwerk eintragen" }).click();
  await expect(page.getByText(`${name} ist eingetragen.`)).toBeVisible();
  await expect(page).toHaveURL(/auswahl=\d+/);
  const id = Number(new URL(page.url()).searchParams.get("auswahl"));
  const sheet = page.getByRole("dialog", {
    name: "Zuständigkeiten des Eintrags",
  });
  await expect(sheet.getByRole("heading", { name })).toBeVisible();
  await expect(sheet.getByText(/fehlt: gibt Zugriffe frei/)).toBeVisible();
  await expectNoA11yViolations(page);

  // Eine Person eintragen (Entra gibt es in der Testumgebung nicht: über die Schnittstelle)
  const roles = (await (
    await page.request.get("/api/responsibilities/roles")
  ).json()) as { id: number; name: string }[];
  const role = (wanted: string) =>
    roles.find((entry) => entry.name === wanted)!.id;
  const added = await page.request.post(
    `/api/responsibilities/subjects/${id}/people`,
    {
      data: {
        role_id: role("gibt Zugriffe frei"),
        kind: "intern",
        oid: "test:ina-beispiel",
        name: "Ina Beispiel",
      },
      headers: origin,
    },
  );
  expect(added.ok(), await added.text()).toBe(true);
  await page.goto(`/bestand/zustaendigkeiten?auswahl=${id}`);
  await expect(sheet.getByText("Ina Beispiel", { exact: true })).toBeVisible();
  await expect(sheet.getByText(/fehlt:/)).toHaveCount(0);

  // Rolle ändern: der Hinweis kommt zurück
  await sheet
    .getByLabel("Rolle von Ina Beispiel")
    .selectOption({ label: "Vertretung" });
  await expect(
    page.getByText("Die Rolle von Ina Beispiel ist geändert."),
  ).toBeVisible();
  await expect(sheet.getByText(/fehlt: gibt Zugriffe frei/)).toBeVisible();

  // Austragen mit Bestätigung
  await sheet.getByRole("button", { name: "Austragen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Austragen" })
    .click();
  await expect(page.getByText("Ina Beispiel ist ausgetragen.")).toBeVisible();

  // In der Liste: mit Hinweis
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Suchen" });
  await search.fill(name);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row.getByText("fehlt: gibt Zugriffe frei")).toBeVisible();
  await expectNoA11yViolations(page);

  // Löschen
  await row.getByRole("button", { name }).click();
  await sheet.getByRole("button", { name: "Laufwerk löschen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Löschen" })
    .click();
  await expect(page.getByText(`${name} ist gelöscht.`)).toBeVisible();
  await expect(
    page.getByText("Kein Eintrag passt zu Suche und Filter."),
  ).toBeVisible();
});

test("Zuständigkeiten: Rollen anlegen und ungenutzte löschen", async ({
  page,
}, testInfo) => {
  const role = `Datenschutz ${testInfo.project.name} ${Date.now().toString(36)}`;
  await loginAs(page, ["Software.Reader", "Software.Manager"], "Sven Software");
  await page.goto("/bestand/zustaendigkeiten/rollen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Rollen für Zuständigkeiten" }),
  ).toBeVisible();
  await expect(
    page.getByRole("rowheader", { name: /^verantwortlich/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "Rolle anlegen" }).click();
  await page.getByLabel(/^Name/).fill(role);
  await expectNoA11yViolations(page);
  await page
    .getByRole("region", { name: "Rolle anlegen" })
    .getByRole("button", { name: "Rolle anlegen" })
    .click();
  await expect(page.getByText(`„${role}“ ist gespeichert.`)).toBeVisible();

  const row = page.getByRole("row").filter({ hasText: role });
  await row.getByRole("button", { name: "Löschen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Löschen" })
    .click();
  await expect(page.getByText(`„${role}“ ist gelöscht.`)).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: role })).toHaveCount(0);

  // Zurück zur Liste
  await page.locator("a.back-link").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Zuständigkeiten" }),
  ).toBeVisible();
});
