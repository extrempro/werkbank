import { expect, test } from "@playwright/test";
import {
  chooseStatus,
  confirmDialog,
  expectNoA11yViolations,
  expectStatus,
  loginAs,
  expectSelectionBarBelowList,
} from "./helpers";

// Die Testumgebung hat keinen Zugang zu einem Tenant: geprüft werden Aufbau, Rechte und
// Barrierefreiheit der Seiten im leeren Zustand. Inhalte decken die Backend- und
// Komponententests ab.

test("Übersicht zeigt den Stand und den Hinweis auf den fehlenden Abruf", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reader"], "Lea Leser");
  await page.goto("/m365");
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  await expect(page.getByText("noch nicht eingerichtet")).toBeVisible();
  await expect(page.getByText("Offene Änderungen")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Änderungen pro Tag" }),
  ).toBeVisible();
  await expect(page.getByText("Noch keine Änderungen erkannt.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Jetzt abrufen" })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);
});

test("Änderungen, Einstellungen und Snapshots sind erreichbar und leer", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reviewer"], "Rita Reviewer");

  await page.goto("/m365/aenderungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Änderungen" }),
  ).toBeVisible();
  // Ohne eigenen Filter (Vorgabe „Offen“) sagt die leere Liste, was fehlt
  await expect(page.getByText("Keine offenen Änderungen.")).toBeVisible();
  await expectStatus(page, "Änderungen filtern", "Offen");
  await chooseStatus(page, "Änderungen filtern", "Alle");
  await expectStatus(page, "Änderungen filtern", "Alle");
  await expectNoA11yViolations(page);

  await page.goto("/m365/einstellungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Einstellungen" }),
  ).toBeVisible();
  await page.getByLabel("Suche in Name und Pfad").fill("mfa");
  await page.getByLabel("Entfernte anzeigen").check();
  await page.getByRole("button", { name: "Anzeigen" }).click();
  await expect(
    page.getByText("Keine Einstellungen für diese Auswahl."),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/m365/snapshots");
  await expect(page.getByText("Noch kein Abruf vorhanden.")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Unbekannte Einstellung zeigt einen Hinweis und den Weg zurück", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reader"], "Lea Leser");
  await page.goto("/m365/einstellungen/999999");
  await expect(
    page.getByText("Diese Einstellung gibt es nicht."),
  ).toBeVisible();
  await page.getByRole("link", { name: "Zurück: Einstellungen" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Einstellungen" }),
  ).toBeVisible();
});

test("Ohne Rolle für die Konfiguration bleibt das Modul verschlossen", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Reader"], "Tom Team");
  await page.goto("/m365/einstellungen/1");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  for (const path of ["overview", "settings", "changes", "snapshots"]) {
    const response = await page.request.get(`/api/m365-config/${path}`);
    expect(response.status()).toBe(403);
  }
});

test("Empfehlungen: Seite erklärt, wenn der Abruf nicht eingeschaltet ist", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reader"], "Lea Leser");
  await page.goto("/m365/empfehlungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Empfehlungen" }),
  ).toBeVisible();
  await expect(
    page.getByText(/ist in dieser Installation nicht eingeschaltet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  const api = await page.request.get("/api/m365-config/recommendations");
  expect(api.status()).toBe(200);
  expect((await api.json()).enabled).toBe(false);
});

test("Tenant: Lizenzen und Benutzer erklären den leeren Zustand, nur mit der Rolle", async ({
  page,
}) => {
  // Gekaufte Lizenzen nur mit einer Lizenz-Rolle, nicht mehr mit Tenant.Reader allein
  await loginAs(page, ["Tenant.Reader", "Lizenzen.Leser"], "Tom Tenant");
  await page.goto("/m365/lizenzen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Gekaufte Lizenzen" }),
  ).toBeVisible();
  await expect(
    page.getByText(/ist in dieser Installation nicht eingeschaltet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto("/m365/benutzer");
  await expect(
    page.getByRole("heading", { level: 1, name: "Benutzer" }),
  ).toBeVisible();
  await expect(
    page.getByText(/ist in dieser Installation nicht eingeschaltet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto("/m365/zugangsdaten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Zertifikate und Secrets" }),
  ).toBeVisible();
  await expect(
    page.getByText(/ist in dieser Installation nicht eingeschaltet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto("/m365/dienststatus");
  await expect(
    page.getByRole("heading", { level: 1, name: "Dienststatus" }),
  ).toBeVisible();
  await expect(
    page.getByText(/ist in dieser Installation nicht eingeschaltet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto("/m365/nutzung");
  await expect(
    page.getByRole("heading", { level: 1, name: "Nutzung" }),
  ).toBeVisible();
  await expect(
    page.getByText(/ist in dieser Installation nicht eingeschaltet/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  // Die Konfiguration gehört nicht zu dieser Rolle.
  await page.goto("/m365/einstellungen");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
});

test("Tenant: ohne die Rolle gibt es die Seiten und die Daten nicht", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reader"], "Lea Leser");
  await page.goto("/m365/lizenzen");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  for (const path of [
    "/api/tenant/licenses",
    "/api/tenant/users",
    "/api/tenant/credentials",
    "/api/tenant/usage",
  ]) {
    expect((await page.request.get(path)).status()).toBe(403);
  }
});

test("Einstellungen: mehrere wählen und die Kritikalität mit Vorschau setzen", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reviewer"], "Rita Reviewer");
  // Kein Tenant in der Testumgebung: Baum, Eigenschaften und Vorschau vorgeben
  const setting = (id: number, property: string) => ({
    id,
    path: `entra/conditionalAccessPolicy/1/${property}`,
    workload: "entra",
    area: "conditionalAccessPolicy",
    object_id: "1",
    object_name: "MFA für alle",
    property,
    source: "utcm",
    active: true,
    value: "enabled",
    valid_from: "2026-11-01T08:00:00Z",
    criticality: null,
    deviates: false,
    open_changes: 0,
  });
  const counts = { settings: 2, open_changes: 0, deviating: 0 };
  await page.route("**/api/m365-config/settings/tree*", (route) =>
    route.fulfill({
      json: {
        ...counts,
        workloads: [
          {
            workload: "entra",
            ...counts,
            areas: [
              {
                area: "conditionalAccessPolicy",
                ...counts,
                objects: [
                  {
                    object_id: "1",
                    object_name: "MFA für alle",
                    active: true,
                    ...counts,
                  },
                ],
              },
            ],
          },
        ],
      },
    }),
  );
  await page.route(
    (url) => url.pathname === "/api/m365-config/settings",
    (route) =>
      route.fulfill({
        json: {
          entries: [setting(1, "State"), setting(2, "GrantControls")],
          has_more: false,
        },
      }),
  );
  await page.route("**/api/m365-config/setting-ids*", (route) =>
    route.fulfill({ json: { ids: [1, 2], total: 2 } }),
  );
  await page.route("**/api/m365-config/settings/bulk/preview", (route) =>
    route.fulfill({
      json: {
        total: 2,
        affected: 2,
        groups: [{ kind: "aendern", count: 2, reason: "" }],
        samples: [
          {
            id: 1,
            title: "entra/conditionalAccessPolicy/1/State",
            before: "leer",
            after: "hoch",
          },
        ],
      },
    }),
  );
  await page.goto("/m365/einstellungen");
  // Knoten aufklappen, falls er nicht schon offen ist
  const open = async (name: string) => {
    const summary = page.locator("summary").filter({ hasText: name }).first();
    await expect(summary).toBeVisible();
    const isOpen = await summary.evaluate(
      (element) => (element.parentElement as HTMLDetailsElement).open,
    );
    if (!isOpen) {
      await summary.click();
    }
  };
  await open("Entra");
  await open("Bedingter Zugriff");
  await open("MFA für alle");
  await expect(
    page.getByRole("checkbox", { name: "State wählen" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await expect(page.getByText("2 Einstellungen ausgewählt")).toBeVisible();
  await expectSelectionBarBelowList(page);
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", {
    name: "2 Einstellungen bearbeiten",
  });
  await edit
    .getByRole("combobox", { name: "Feld" })
    .selectOption("criticality");
  await edit.getByRole("combobox", { name: "Neuer Wert" }).selectOption("hoch");
  await expect(
    edit.getByRole("button", { name: "2 Einstellungen ändern" }),
  ).toBeEnabled();
  await expectNoA11yViolations(page);
  // Verantwortlich ist eine Stelle; ohne Auswahl ist nichts zu speichern
  await edit.getByRole("combobox", { name: "Feld" }).selectOption("owner");
  await expect(
    edit.getByRole("combobox", { name: /^Verantwortliche Stelle/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await edit.getByRole("checkbox", { name: "Eintrag entfernen" }).check();
  await expect(
    edit.getByRole("button", { name: "2 Einstellungen ändern" }),
  ).toBeEnabled();
  // Abbrechen fragt nach, weil etwas gewählt ist
  await edit.getByRole("button", { name: "Abbrechen" }).click();
  await confirmDialog(page, "Verwerfen");
  await expect(edit).toHaveCount(0);
});

test("Änderung im Prüfblatt bewerten und weiter zur nächsten", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reviewer"], "Rita Reviewer");
  // Ohne Tenant gibt es keine Änderungen: Antworten des Servers vorgeben
  const change = (id: number, name: string) => ({
    id,
    setting_id: id,
    path: `entra/conditionalAccessPolicy/${name}/state`,
    workload: "entra",
    area: "conditionalAccessPolicy",
    object_name: name,
    property: "state",
    criticality: null,
    description: "Zustand der Richtlinie",
    kind: "geaendert",
    status: "offen",
    detected_at: "2026-12-01T08:00:00Z",
    old_value: "enabled",
    new_value: "disabled",
    changed_by: "ada@example.com",
    reviewed_by: null,
    reviewed_at: null,
    comment: null,
  });
  let body: unknown = null;
  await page.route(
    (url) => url.pathname === "/api/m365-config/changes",
    (route) =>
      route.fulfill({
        json: {
          entries: [change(1, "Richtlinie A"), change(2, "Richtlinie B")],
          has_more: false,
          counts: { offen: 2, gewollt: 0, ungewollt: 0, alle: 2 },
          groups: [
            { workload: "entra", area: "conditionalAccessPolicy", count: 2 },
          ],
          total: 2,
          ids: [1, 2],
        },
      }),
  );
  await page.route("**/api/m365-config/changes/review", (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ json: { updated: 1 } });
  });
  await page.goto("/m365/aenderungen");
  await page.getByRole("button", { name: /^Richtlinie A/ }).click();
  const sheet = page.getByRole("dialog", { name: /^Änderung: Richtlinie A/ });
  await expect(sheet.getByRole("region", { name: "Vorher" })).toContainText(
    "enabled",
  );
  await expect(sheet.getByRole("region", { name: "Nachher" })).toContainText(
    "disabled",
  );
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  await expect(page).toHaveURL(/auswahl=1/);
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Als gewollt markieren" }).click();
  await page
    .getByRole("alertdialog", { name: "Als gewollt markieren?" })
    .getByRole("button", { name: "Gewollt" })
    .click();
  await expect(
    page.getByText("1 Änderung(en) als gewollt bewertet."),
  ).toBeVisible();
  expect(body).toEqual({ ids: [1], status: "gewollt", comment: null });
  await expect(
    page.getByRole("dialog", { name: /^Änderung: Richtlinie B/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(/auswahl=2/);
});
