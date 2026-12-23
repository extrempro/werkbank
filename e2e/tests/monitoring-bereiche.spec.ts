import { expect, type Page } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, loginAs } from "./helpers";
import { test } from "./shared";

const ORIGIN = new URL(BASE_URL).origin;

test.use({ shared: "zabbix" });
const ADMIN_ROLES = ["Monitoring.Reader", "Monitoring.Admin"];

/* Monitoring-Bereiche: Ohne Bereiche gilt das alte Verhalten, das die übrigen Monitoring-Tests
   voraussetzen. Jeder Test räumt deshalb alle Bereiche wieder ab. */
async function removeAllAreas(page: Page) {
  await loginAs(page, ADMIN_ROLES, "Sven System");
  const list = await page.request.get("/api/monitoring/zabbix/areas");
  expect(list.status()).toBe(200);
  const { areas } = (await list.json()) as { areas: { id: number }[] };
  for (const area of areas) {
    const removed = await page.request.delete(
      `/api/monitoring/zabbix/areas/${area.id}`,
      { headers: { Origin: ORIGIN } },
    );
    expect(removed.status()).toBe(200);
  }
}

test.beforeEach(async ({ page }) => removeAllAreas(page));
test.afterEach(async ({ page }) => removeAllAreas(page));

test("Monitoring-Bereiche anlegen, freigeben und löschen", async ({ page }) => {
  // Die Person muss der Werkbank einmal bekannt sein, um eine Freigabe zu bekommen
  await loginAs(page, ["Monitoring.Reader"], "Mona Monitoring");
  await loginAs(page, ADMIN_ROLES, "Sven System");
  await page.goto("/monitoring/zabbix/bereiche");
  await expect(
    page.getByRole("heading", { level: 1, name: "Bereiche" }),
  ).toBeVisible();
  await expect(page.getByText(/Noch keine Bereiche/)).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "Bereich anlegen" }).click();
  const form = page.getByRole("region", { name: "Neuer Bereich" });
  await form.getByRole("textbox", { name: /Name/ }).fill("Team IT");
  await form.getByRole("checkbox", { name: /Alle Hostgruppen/ }).check();
  await form
    .getByRole("combobox", { name: "Person oder Profil hinzufügen" })
    .fill("Mona");
  await page.getByRole("option", { name: /Mona Monitoring/ }).click();
  await expect(
    form.getByRole("row", { name: /Mona Monitoring/ }),
  ).toBeVisible();
  // Am Handy liegt die angeheftete Knopfleiste über dem Kästchen: per Tastatur ankreuzen
  const notify = form.getByRole("checkbox", {
    name: /Bei neuen Warnungen benachrichtigen/,
  });
  await notify.focus();
  await page.keyboard.press("Space");
  await expect(notify).toBeChecked();
  await form
    .getByRole("combobox", { name: /Ab Schweregrad/ })
    .selectOption({ label: "Katastrophe" });
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Bereich anlegen" }).click();
  await expect(
    page.getByText("Der Bereich „Team IT“ ist angelegt."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Team IT" })).toBeVisible();
  await expect(page.getByText("ab Katastrophe")).toBeVisible();
  await expectNoA11yViolations(page);

  // Mit Freigabe: eigene Bereiche, keine Pflege
  await loginAs(page, ["Monitoring.Reader"], "Mona Monitoring");
  const me = await page.request.get("/api/monitoring/zabbix/areas/me");
  expect(await me.json()).toMatchObject({
    legacy: false,
    admin: false,
    areas: [{ name: "Team IT", role: "lesen", own: true }],
  });
  await page.goto("/monitoring/zabbix/hosts");
  await expect(
    page.getByRole("heading", { level: 1, name: "Hosts" }),
  ).toBeVisible();
  // Nur ein eigener Bereich: keine Auswahl
  await expect(page.getByRole("combobox", { name: /^Bereich/ })).toHaveCount(0);
  await page.goto("/monitoring/zabbix/bereiche");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  expect(
    (await page.request.get("/api/monitoring/zabbix/areas")).status(),
  ).toBe(403);

  // Ohne Freigabe: nichts aus Zabbix
  await loginAs(page, ["Monitoring.Reader"], "Otto Ohnebereich");
  expect(
    (await page.request.get("/api/monitoring/zabbix/hosts")).status(),
  ).toBe(403);

  // Löschen nur nach Bestätigung
  await loginAs(page, ADMIN_ROLES, "Sven System");
  await page.goto("/monitoring/zabbix/bereiche");
  await page.getByRole("button", { name: "Team IT" }).click();
  await page.getByRole("button", { name: "Löschen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("letzte Bereich");
  await dialog.getByRole("button", { name: "Löschen" }).click();
  await expect(
    page.getByText("Der Bereich „Team IT“ ist gelöscht."),
  ).toBeVisible();
  await expect(page.getByText(/Noch keine Bereiche/)).toBeVisible();
});

test("Auswahl des Bereichs mit einem fremden Bereich", async ({ page }) => {
  await loginAs(page, ["Monitoring.Reader"], "Mona Monitoring");
  await loginAs(page, ADMIN_ROLES, "Sven System");
  const admin = await page.request.get("/api/monitoring/zabbix/areas");
  const { people } = (await admin.json()) as {
    people: { id: string; name: string }[];
  };
  const mona = people.find((person) => person.name === "Mona Monitoring")!;
  for (const [name, grants] of [
    ["Team IT", [{ user_id: mona.id, role: "lesen", others: true }]],
    ["Team Haus", []],
  ] as const) {
    const created = await page.request.post("/api/monitoring/zabbix/areas", {
      headers: { Origin: ORIGIN },
      data: {
        name,
        all_groups: true,
        groups: [],
        notify: false,
        min_severity: 4,
        grants,
      },
    });
    expect(created.status()).toBe(201);
  }

  await loginAs(page, ["Monitoring.Reader"], "Mona Monitoring");
  await page.goto("/monitoring/zabbix/wartungen");
  const picker = page.getByRole("combobox", { name: /^Bereich/ });
  await expect(picker).toBeVisible();
  await picker.selectOption({ label: "Team Haus" });
  await expect(page.getByText(/eines anderen Teams, nur lesend/)).toBeVisible();
  await expect(page).toHaveURL(/bereich=\d+/);
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "Zurück zu meinen Bereichen" })
    .click();
  await expect(page.getByText(/eines anderen Teams/)).toHaveCount(0);
});

test("Bereich pflegen mit „Pflegen“, ohne fremde Präfixe", async ({ page }) => {
  await loginAs(page, ["Monitoring.Reader"], "Mona Monitoring");
  await loginAs(page, ADMIN_ROLES, "Sven System");
  const admin = await page.request.get("/api/monitoring/zabbix/areas");
  const { people } = (await admin.json()) as {
    people: { id: string; name: string }[];
  };
  const mona = people.find((person) => person.name === "Mona Monitoring")!;
  for (const [name, prefixes, grants] of [
    [
      "Team IT",
      ["IT-"],
      [{ user_id: mona.id, role: "pflegen", others: false }],
    ],
    ["Team Haus", ["Haus-"], []],
  ] as const) {
    const created = await page.request.post("/api/monitoring/zabbix/areas", {
      headers: { Origin: ORIGIN },
      data: {
        name,
        groups: [],
        prefixes,
        notify: false,
        min_severity: 4,
        grants,
      },
    });
    expect(created.status()).toBe(201);
  }

  await loginAs(page, ["Monitoring.Reader"], "Mona Monitoring");
  await page.goto("/monitoring/zabbix");
  await page.getByRole("link", { name: "Bereich „Team IT“ pflegen" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Bereich pflegen" }),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Gewählte Präfixe für Hostgruppen" }),
  ).toContainText("IT-");
  await expectNoA11yViolations(page);

  // Ein Präfix, das sich mit dem eines anderen Bereichs überschneidet, lehnt der Server ab
  const prefix = page.getByLabel(/^Präfix hinzufügen/);
  const add = page.getByRole("button", {
    name: "Hinzufügen – Präfix für Hostgruppen",
  });
  await prefix.fill("Haus");
  await add.click();
  await page.getByRole("button", { name: "Speichern" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Speichern" })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "überschneidet sich mit dem Präfix eines anderen Bereichs",
  );
  await page
    .getByRole("alert")
    .getByRole("button", { name: "Meldung schließen" })
    .click();
  await page.getByRole("button", { name: "Präfix Haus entfernen" }).click();

  await prefix.fill("Labor-");
  await add.click();
  await page.getByRole("button", { name: "Speichern" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Speichern" })
    .click();
  await expect(
    page.getByText("Der Bereich „Team IT“ wurde gespeichert."),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Gewählte Präfixe für Hostgruppen" }),
  ).toContainText("Labor-");
  await expectNoA11yViolations(page);
});
