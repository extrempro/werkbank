import { expect, type Page } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, isPhone, loginAs } from "./helpers";
import { test } from "./shared";

const ORIGIN = new URL(BASE_URL).origin;

test.use({ shared: "netbird" });
const ADMIN_ROLES = ["NetBird.Reader", "NetBird.Approver", "NetBird.Admin"];

/* NetBird-Bereiche: Ohne Bereiche gilt das alte Verhalten, das die übrigen NetBird-Tests
   voraussetzen. Jeder Test räumt deshalb alle Bereiche wieder ab. */
async function removeAllAreas(page: Page) {
  await loginAs(page, ADMIN_ROLES, "Sven System");
  const list = await page.request.get("/api/monitoring/netbird/areas");
  expect(list.status()).toBe(200);
  const { areas } = (await list.json()) as { areas: { id: number }[] };
  for (const area of areas) {
    const removed = await page.request.delete(
      `/api/monitoring/netbird/areas/${area.id}`,
      { headers: { Origin: ORIGIN } },
    );
    expect(removed.status()).toBe(200);
  }
}

/** Erfundene NetBird-Daten laden (nur in der Test-Umgebung). */
async function loadSample(page: Page) {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  const response = await page.request.post(
    "/api/monitoring/netbird/test/sample",
    { headers: { Origin: ORIGIN } },
  );
  expect(response.status()).toBe(204);
}

test.beforeEach(async ({ page }) => removeAllAreas(page));
test.afterEach(async ({ page }) => removeAllAreas(page));

test("NetBird-Bereiche anlegen, freigeben und löschen", async ({ page }) => {
  await loadSample(page);
  // Die Person muss der Werkbank einmal bekannt sein, um eine Freigabe zu bekommen
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await loginAs(page, ADMIN_ROLES, "Sven System");
  await page.goto("/monitoring/netbird/bereiche");
  await expect(
    page.getByRole("heading", { level: 1, name: "Bereiche" }),
  ).toBeVisible();
  await expect(page.getByText(/Noch keine Bereiche/)).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "Bereich anlegen" }).click();
  const form = page.getByRole("region", { name: "Neuer Bereich" });
  await form.getByRole("textbox", { name: /Name/ }).fill("Team IT");
  await form
    .getByRole("combobox", { name: "Gruppe hinzufügen" })
    .fill("grp-beispiel-it");
  await page.getByRole("option", { name: /grp-beispiel-it/ }).click();
  await form
    .getByRole("combobox", { name: "Person oder Profil hinzufügen" })
    .fill("Nora");
  await page.getByRole("option", { name: /Nora NetBird/ }).click();
  await form
    .getByRole("combobox", { name: "Recht für Nora NetBird" })
    .selectOption("bestaetigen");
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Bereich anlegen" }).click();
  await expect(
    page.getByText("Der Bereich „Team IT“ ist angelegt."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Team IT" })).toBeVisible();
  await expectNoA11yViolations(page);

  // Mit Freigabe: nur die Peers des Bereichs, keine Server-Komponenten, keine Pflege
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  const peers = await page.request.get("/api/monitoring/netbird/peers");
  const data = (await peers.json()) as { rows: { name: string }[] };
  expect(data.rows.map((row) => row.name)).toEqual(["nb-peer-07"]);
  await page.goto("/monitoring/netbird/peers");
  await expect(
    page.getByRole("heading", { level: 1, name: "Peers" }),
  ).toBeVisible();
  await expect(page.getByText("1 von 1 Peers")).toBeVisible();
  await page.goto("/monitoring/netbird/netze");
  await expect(
    page.getByRole("heading", { level: 1, name: "Netze & Dienste" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Server-Komponenten/ }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  await page.goto("/monitoring/netbird/bereiche");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();

  // Löschen nur nach Bestätigung
  await loginAs(page, ADMIN_ROLES, "Sven System");
  await page.goto("/monitoring/netbird/bereiche");
  // Titel klickbarer Zeilen: halbfett, ohne Unterstrich (styles.css, „Klickbare Zeilen“)
  const title = page.getByRole("button", { name: "Team IT" });
  const look = await title.evaluate((node) => {
    const style = getComputedStyle(node);
    return { weight: style.fontWeight, line: style.textDecorationLine };
  });
  expect(look).toEqual({ weight: "600", line: "none" });
  if (!isPhone(page)) {
    await title.hover();
    await expect(title).toHaveCSS("text-decoration-line", "underline");
  }
  await title.click();
  await page.getByRole("button", { name: "Löschen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("letzte Bereich");
  await dialog.getByRole("button", { name: "Löschen" }).click();
  await expect(
    page.getByText("Der Bereich „Team IT“ ist gelöscht."),
  ).toBeVisible();
});

test("NetBird-Bereich über Präfixe: Vorschau, Überwachung und Peers", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await loginAs(page, ADMIN_ROLES, "Sven System");
  await page.goto("/monitoring/netbird/bereiche");
  await page.getByRole("button", { name: "Bereich anlegen" }).click();
  const form = page.getByRole("region", { name: "Neuer Bereich" });
  await form.getByRole("textbox", { name: /Name/ }).fill("Vertrieb");
  const prefix = form.getByRole("textbox", { name: /Präfix hinzufügen/ });
  await prefix.fill("GRP-Beispiel-Vert");
  await expect(form.getByText("Trifft heute 1 Gruppe.")).toBeVisible();
  await prefix.press("Enter");
  await expect(
    form.getByRole("list", { name: "Gruppen über Präfixe" }),
  ).toContainText("grp-beispiel-vertrieb");
  // Policies über den Namen
  const policies = form.getByRole("group", { name: "Policies" });
  await policies
    .getByRole("textbox", { name: /Präfix für Policies/ })
    .fill("POL-Beispiel-");
  await expect(policies.getByText(/^Trifft heute \d+ Polic/)).toBeVisible();
  await policies
    .getByRole("button", { name: "Hinzufügen – Präfix für Policies" })
    .click();
  await expect(
    policies.getByRole("list", { name: "Policies über Präfixe" }),
  ).toContainText("pol-beispiel-");
  await form
    .getByRole("combobox", { name: "Person oder Profil hinzufügen" })
    .fill("Nora");
  await page.getByRole("option", { name: /Nora NetBird/ }).click();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Bereich anlegen" }).click();
  await expect(
    page.getByText("Der Bereich „Vertrieb“ ist angelegt."),
  ).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "Vertrieb" }),
  ).toContainText("Präfix „GRP-Beispiel-Vert“ · 1 Gruppe");
  await expect(
    page.getByRole("row").filter({ hasText: "Vertrieb" }),
  ).toContainText("Policies „POL-Beispiel-“");

  // Nur die Peers der Gruppe über das Präfix
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  const peers = await page.request.get("/api/monitoring/netbird/peers");
  const data = (await peers.json()) as { rows: { name: string }[] };
  expect(data.rows.map((row) => row.name).sort()).toEqual([
    "nb-peer-19",
    "nb-peer-23",
  ]);
  // Die Gruppen des Bereichs sind überwacht
  await page.goto("/monitoring/netbird/gruppen");
  await expect(page.getByRole("region", { name: /^Überwacht/ })).toContainText(
    "aus den NetBird-Bereichen",
  );
  await expectNoA11yViolations(page);
});

test("Fremder NetBird-Bereich zeigt Peers nur mit Namen", async ({ page }) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await loginAs(page, ADMIN_ROLES, "Sven System");
  const admin = await page.request.get("/api/monitoring/netbird/areas");
  const { people } = (await admin.json()) as {
    people: { id: string; name: string }[];
  };
  const nora = people.find((person) => person.name === "Nora NetBird")!;
  for (const [name, group, grants] of [
    ["Team IT", "g-it", [{ user_id: nora.id, role: "lesen", others: true }]],
    ["Team Vertrieb", "g-vertrieb", []],
  ] as const) {
    const created = await page.request.post("/api/monitoring/netbird/areas", {
      headers: { Origin: ORIGIN },
      data: { name, all_groups: false, groups: [{ id: group }], grants },
    });
    expect(created.status()).toBe(201);
  }

  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await page.goto("/monitoring/netbird/peers");
  const picker = page.getByRole("combobox", { name: /^Bereich/ });
  await expect(picker).toBeVisible();
  await picker.selectOption({ label: "Team Vertrieb" });
  await expect(page.getByText(/eines anderen Teams, nur lesend/)).toBeVisible();
  const list = page.getByRole("region", { name: "Peers im Bereich" });
  await expect(list.getByRole("listitem")).toHaveText([
    "nb-peer-19",
    "nb-peer-23",
  ]);
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "Zurück zu meinen Bereichen" })
    .click();
  await expect(page.getByText("1 von 1 Peers")).toBeVisible();
});

test("NetBird-Bereich pflegen mit „Bestätigen“, ohne fremde Gruppen", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await loginAs(page, ADMIN_ROLES, "Sven System");
  const overview = (await (
    await page.request.get("/api/monitoring/netbird/areas")
  ).json()) as { people: { id: string; name: string }[] };
  const nora = overview.people.find((p) => p.name === "Nora NetBird")!;
  const create = (body: object) =>
    page.request.post("/api/monitoring/netbird/areas", {
      headers: { Origin: ORIGIN },
      data: body,
    });
  expect(
    (
      await create({
        name: "Team IT",
        groups: [{ id: "g-it" }],
        grants: [{ user_id: nora.id, role: "bestaetigen" }],
      })
    ).status(),
  ).toBe(201);
  expect(
    (
      await create({
        name: "Vertrieb",
        groups: [{ id: "g-vertrieb" }],
        grants: [],
      })
    ).status(),
  ).toBe(201);

  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await page.goto("/monitoring/netbird");
  await page.getByRole("link", { name: "Bereich „Team IT“ pflegen" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Bereich pflegen" }),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Gewählte Gruppen" }),
  ).toContainText("grp-beispiel-it");
  await expectNoA11yViolations(page);

  // Gruppe eines anderen Bereichs steht nicht zur Wahl
  const combo = page.getByRole("combobox", { name: "Gruppe hinzufügen" });
  await combo.fill("grp-beispiel-vertrieb");
  await expect(page.getByText("Keine freie Gruppe gefunden.")).toBeVisible();
  await combo.fill("grp-beispiel-router");
  await page.getByRole("option", { name: /grp-beispiel-router/ }).click();

  // Ein Präfix, das fremde Gruppen trifft, lehnt der Server mit Grund ab
  await page.getByLabel(/^Präfix hinzufügen/).fill("grp-beispiel-v");
  await page
    .getByRole("button", { name: "Hinzufügen – Präfix für Gruppen" })
    .click();
  await page.getByRole("button", { name: "Speichern" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Speichern" })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "trifft Gruppen anderer Bereiche",
  );

  await page
    .getByRole("alert")
    .getByRole("button", { name: "Meldung schließen" })
    .click();

  // Ohne das Präfix klappt es
  await page
    .getByRole("button", { name: "Präfix grp-beispiel-v entfernen" })
    .click();
  await page.getByRole("button", { name: "Speichern" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Speichern" })
    .click();
  await expect(
    page.getByText("Der Bereich „Team IT“ wurde gespeichert."),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Gewählte Gruppen" }),
  ).toContainText("grp-beispiel-router");
  await expectNoA11yViolations(page);
});
