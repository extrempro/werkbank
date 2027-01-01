import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";

const ORIGIN = new URL(BASE_URL).origin;

// Die Testumgebung hat keinen Zugang zu Entra, liest also keine Konten. Die Liste kommt deshalb
// aus einer abgefangenen Antwort; Arten, Rechte und der leere Zustand laufen gegen den Server.

const KINDS = [
  { id: 1, name: "Person ohne Stelle", patterns: [], sort: 10, used: 0 },
  { id: 2, name: "Testkonto", patterns: ["test*"], sort: 20, used: 1 },
  { id: 3, name: "Dienstkonto", patterns: ["svc*"], sort: 30, used: 0 },
];

function account(id: number, extra: Record<string, unknown>) {
  return {
    id,
    oid: `0000000${id}-0000-0000-0000-000000000000`,
    name: `Konto ${id}`,
    upn: `konto${id}@example.com`,
    mail: "",
    enabled: true,
    first_seen: "2026-12-01T08:00:00Z",
    status: "offen",
    packages: [],
    kind_id: null,
    kind_name: "",
    reason: "",
    responsible: null,
    responsible_oid: null,
    responsible_name: "",
    recheck_on: null,
    license_wanted: false,
    license_package_id: null,
    license_package_name: "",
    license_issue: "",
    classified_at: null,
    classified_by: "",
    classified_by_oid: null,
    suggestion: null,
    ...extra,
  };
}

const LIST = {
  fetched_at: "2026-12-09T08:00:00Z",
  can_edit: true,
  counts: { offen: 2, faellig: 0, lizenz: 0, eingeordnet: 1 },
  kinds: KINDS,
  packages: [{ id: 7, name: "E3 full" }],
  items: [
    account(1, {
      name: "Scanner Flur",
      upn: "svc-scan@example.com",
      packages: ["E3 full"],
      suggestion: { kind_id: 3, kind_name: "Dienstkonto" },
    }),
    account(2, {
      name: "Test Konto",
      upn: "test.konto@example.com",
      status: "eingeordnet",
      kind_id: 2,
      kind_name: "Testkonto",
      reason: "Für Updates der Clients",
      responsible_oid: "00000009-0000-0000-0000-000000000000",
      responsible_name: "Ina Beispiel",
    }),
    account(3, {
      name: "Raum A 101",
      upn: "raum-a101@example.com",
      enabled: false,
    }),
  ],
};

test("Rechte und leerer Zustand ohne Abgleich", async ({ page }) => {
  await loginAs(page, ["Tenant.Reader"], "Tom Tenant");
  expect((await page.request.get("/api/licensing/accounts")).status()).toBe(
    403,
  );

  await loginAs(page, ["Lizenzen.Leser"], "Lea Leser");
  const leser = await page.request.get("/api/licensing/accounts");
  expect(leser.status()).toBe(200);
  expect(((await leser.json()) as { can_edit: boolean }).can_edit).toBe(false);
  const kind = await page.request.post("/api/licensing/accounts/kinds", {
    data: { name: "Nicht erlaubt" },
    headers: { Origin: ORIGIN },
  });
  expect(kind.status()).toBe(403);

  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/m365/lizenzverwaltung/konten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Zu klären" }),
  ).toBeVisible();
  // IT-Admins sehen nur diesen Teil, ohne Reiter
  await expect(
    page.getByRole("heading", { level: 2, name: /Konten ohne Stelle/ }),
  ).toBeVisible();
  await expect(page.getByText(/nur die Konten ohne Stelle/)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Zu klären" })).toHaveCount(
    0,
  );
  await expect(page.getByText(/noch nicht aus Entra gelesen/)).toBeVisible();
  // Ohne Verbindung zu Entra: verständlicher Fehler
  await page.getByRole("button", { name: "Aus Entra neu lesen" }).click();
  await expect(page.getByRole("alert")).toContainText("Entra");
  await expectNoA11yViolations(page);
});

test("Liste, Fenster und Einordnen, auch für mehrere", async ({
  page,
}, testInfo) => {
  // Die zuständige Stelle kommt vom Server
  const job = `Betrieb ${testInfo.project.name} ${Date.now().toString(36)}`;
  await loginAs(page, ["Bestand.Editor"], "Bea Bestand");
  const position = await page.request.post("/api/inventory/positions", {
    data: { name: job, person_text: "Pia Beispiel" },
    headers: { Origin: ORIGIN },
  });
  expect(position.status(), await position.text()).toBe(201);
  const stelle = (await position.json()) as { id: number };
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  let saved: unknown = null;
  await page.route("**/api/licensing/accounts", (route) =>
    route.fulfill({ json: LIST }),
  );
  await page.route("**/api/licensing/accounts/*/events", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/licensing/accounts/1", (route) => {
    saved = route.request().postDataJSON();
    return route.fulfill({ json: LIST.items[0] });
  });
  await page.goto("/m365/lizenzverwaltung/konten");
  const table = page.getByRole("table", { name: "Konten ohne Stelle" });
  await expect(table).toBeVisible();
  await expect(page.getByText("3 Konten", { exact: true })).toBeVisible();
  await expect(table.getByText("Vorschlag: Dienstkonto")).toBeVisible();
  await expectNoA11yViolations(page);

  // Die ganze Zeile öffnet das Fenster
  await table.getByText("svc-scan@example.com").click();
  const sheet = page.getByRole("dialog", {
    name: "Konto ohne Stelle: Scanner Flur",
  });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel(/^Art/)).toHaveValue("3");
  await expect(sheet.getByText("2 von 3")).toBeVisible();
  await sheet.getByLabel(/^Grund/).fill("Scanner im Flur");
  await sheet.getByLabel(/^Gewollte Lizenz/).selectOption("7");
  await expectNoA11yViolations(page);
  await expect(sheet.getByText(/zählt als geplant für/)).toBeVisible();
  await sheet.getByText("Weitere Angaben").click();
  const place = sheet.getByRole("combobox", { name: /^Zuständige Stelle/ });
  await place.fill(job);
  const option = sheet.getByRole("option", { name: new RegExp(job) });
  await expect(option).toContainText("Pia Beispiel");
  await expectNoA11yViolations(page);
  await option.click();
  // Mit Eingaben fragt das Fenster vor dem Schließen und Blättern nach
  for (const leave of ["Fenster schließen", "Nächste"]) {
    await sheet.getByRole("button", { name: leave }).click();
    const ask = page.getByRole("alertdialog", { name: "Eingaben verwerfen?" });
    await expect(ask).toBeVisible();
    await expectNoA11yViolations(page);
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(sheet.getByLabel(/^Grund/)).toHaveValue("Scanner im Flur");
  }
  await sheet.getByRole("button", { name: "Einordnen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "eingeordnet" }),
  ).toBeVisible();
  expect(saved).toMatchObject({
    kind_id: 3,
    reason: "Scanner im Flur",
    license_package_id: 7,
    responsible_position_id: stelle.id,
    responsible_oid: null,
    seen: null,
  });

  // Weiter zum nächsten Konto, ohne Rückfrage zu den gespeicherten Eingaben
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(
    page.getByRole("dialog", { name: /^Konto ohne Stelle/ }),
  ).toBeVisible();

  // Esc schließt, Filter nach Stand
  await page.keyboard.press("Escape");
  await page.getByLabel("Stand", { exact: true }).selectOption("eingeordnet");
  await expect(page.getByText("1 von 3 Konten")).toBeVisible();

  // Eingeordnete zeigen zuerst das Ergebnis
  await table.getByText("test.konto@example.com").click();
  const done = page.getByRole("dialog", {
    name: "Konto ohne Stelle: Test Konto",
  });
  await expect(done.getByRole("region", { name: "Einordnung" })).toContainText(
    "Für Updates der Clients",
  );
  await expectNoA11yViolations(page);
  await done.getByRole("button", { name: "Einordnung ändern" }).click();
  await expect(done.getByLabel(/^Grund/)).toHaveValue(
    "Für Updates der Clients",
  );
  // Früher eingetragene Person bleibt, bis jemand eine Stelle wählt
  await expect(
    done.getByText(/Bisher eingetragen: Ina Beispiel/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(done).toHaveCount(0);

  // Mehrere: Fenster mit den Feldern, danach die Vorschau
  await page.route("**/api/licensing/accounts/bulk/preview", (route) =>
    route.fulfill({
      json: {
        total: 1,
        affected: 1,
        groups: [{ kind: "aendern", count: 1, reason: "" }],
        samples: [],
      },
    }),
  );
  await page.route("**/api/licensing/accounts/bulk/apply", (route) =>
    route.fulfill({ json: { affected: 1, unchanged: 0, skipped: 0 } }),
  );
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await page
    .getByRole("region", { name: "Auswahl" })
    .getByRole("button", { name: "Einordnen" })
    .click();
  const bulk = page.getByRole("dialog", { name: "1 Konto einordnen" });
  // Vorschau im selben Fenster; der Knopf braucht noch den Grund
  const run = bulk.getByRole("button", { name: "1 Konto einordnen" });
  await expect(run).toBeDisabled();
  await bulk.getByLabel(/^Grund/).fill("Nach Namensmuster");
  await expectNoA11yViolations(page);
  await run.click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 Konto eingeordnet." }),
  ).toBeVisible();

  // Aufräumen
  await loginAs(page, ["Bestand.Editor"], "Bea Bestand");
  const removed = await page.request.delete(
    `/api/inventory/positions/${stelle.id}`,
    { headers: { Origin: ORIGIN } },
  );
  expect(removed.ok(), await removed.text()).toBe(true);
});

test("Arten in den Einstellungen pflegen", async ({ page }) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  const name = `E2E-Art ${Date.now()}`;
  await page.goto("/m365/lizenzverwaltung/einstellungen");
  const table = page.getByRole("table", {
    name: "Arten für Konten ohne Stelle",
  });
  await expect(table.getByText("Raum-/Gerätepostfach")).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Konten ohne Stelle/ }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Art anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Art anlegen" });
  await expectNoA11yViolations(page);
  await form.getByLabel(/^Name(?!nsmuster)/).fill(name);
  await form.getByLabel(/^Namensmuster/).fill("e2e-*, *-e2e");
  await form.getByRole("button", { name: "Art anlegen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "angelegt" }),
  ).toBeVisible();
  await expect(
    table.getByRole("row").filter({ hasText: name }).getByText("e2e-*, *-e2e"),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await table.getByRole("button", { name: `Art ${name} löschen` }).click();
  await confirmDialog(page, "Löschen", true);
  await expect(table.getByText(name)).toBeHidden();
});
