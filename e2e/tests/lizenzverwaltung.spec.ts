import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  chooseFilter,
  confirmDialog,
  expectNoA11yViolations,
  isPhone,
  loginAs,
  chooseView,
} from "./helpers";
import { chooseDepartment } from "./raeume";

const ORIGIN = new URL(BASE_URL).origin;

/** Abteilung über den IT-Bestand anlegen (braucht Bestand.Editor) und ihre ID liefern. */
async function department(
  page: import("@playwright/test").Page,
  name: string,
): Promise<number> {
  const response = await page.request.post("/api/inventory/departments", {
    data: { name },
    headers: { Origin: ORIGIN },
  });
  expect(response.status(), await response.text()).toBe(201);
  const data = (await response.json()) as {
    departments: { id: number; name: string }[];
  };
  return data.departments.find((entry) => entry.name === name)!.id;
}

// Die Testumgebung hat keinen Zugang zu Entra: Pakete lassen sich nicht anlegen. Geprüft
// werden Rechte, der gemeinsame Stellenplan mit dem IT-Bestand, Stellen ohne Paket,
// Kontingente je Abteilung, Übersicht und Barrierefreiheit.
// Pakete mit Gruppen aus Entra decken die Backend- und Komponententests ab.

test("Lizenz-Verwalter sieht Lizenzverwaltung und Tenant ohne Zertifikate", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  const zugangsdaten = await page.request.get("/api/tenant/credentials");
  expect(zugangsdaten.status()).toBe(403);
  expect((await page.request.get("/api/tenant/licenses")).status()).toBe(200);

  await page.goto("/m365/lizenzverwaltung");
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Je Lizenz", exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/m365/lizenzverwaltung/pakete");
  await expect(
    page.getByRole("heading", { level: 1, name: "Pakete" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // „Zu klären“: Reiter mit eigener Adresse, der Menüpunkt bleibt hervorgehoben
  await page.goto("/m365/lizenzverwaltung/abgleich");
  const tabs = page.getByRole("navigation", { name: "Zu klären" });
  await expect(
    tabs.getByRole("link", { name: /^Abgleich mit Entra/ }),
  ).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: /^Konten ohne Stelle/ }).click();
  await expect(page).toHaveURL(/\/konten$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Zu klären" }),
  ).toBeVisible();
  await expect(
    tabs.getByRole("link", { name: /^Konten ohne Stelle/ }),
  ).toHaveAttribute("aria-current", "page");
  if (!isPhone(page)) {
    await expect(
      page
        .getByRole("navigation", { name: "Seiten: Microsoft 365" })
        .getByRole("link", { name: /^Zu klären/ }),
    ).toHaveAttribute("aria-current", "page");
  }
  await expectNoA11yViolations(page);

  // Andere Rollen kommen nicht an die Lizenzverwaltung
  await loginAs(page, ["Tenant.Reader"], "Tom Tenant");
  expect((await page.request.get("/api/licensing/positions")).status()).toBe(
    403,
  );
});

test("Lizenz-Leser sieht die Lizenzverwaltung nur zum Lesen", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Leser"], "Lea Leser");
  expect((await page.request.get("/api/licensing/positions")).status()).toBe(
    200,
  );
  expect((await page.request.get("/api/tenant/licenses")).status()).toBe(200);
  expect((await page.request.get("/api/tenant/users")).status()).toBe(403);

  await page.goto("/m365/lizenzverwaltung/stellen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Stellen" }),
  ).toBeVisible();
  await expect(page.getByText("Nur Lesezugriff.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Stelle anlegen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);

  await page.goto("/m365/lizenzverwaltung/pakete");
  await expect(page.getByText("Nur Lesezugriff.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Paket anlegen" })).toHaveCount(
    0,
  );

  await page.goto("/m365/lizenzen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Gekaufte Lizenzen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Kein Abgleich und keine Vorgänge für Leser
  await page.goto("/m365/lizenzverwaltung/import");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Abgleich mit der Personalliste",
    }),
  ).toHaveCount(0);
  await page.goto("/m365/lizenzverwaltung/vorgaenge");
  await expect(
    page.getByRole("heading", { level: 2, name: "Vorgänge" }),
  ).toHaveCount(0);
  await page.goto("/m365/lizenzverwaltung/zusammenfuehrung");
  await expect(
    page.getByRole("heading", { level: 2, name: /Zusammenführung prüfen/ }),
  ).toHaveCount(0);
  expect((await page.request.get("/api/stellenplan/reviews")).status()).toBe(
    403,
  );
});

test("Stelle anlegen, finden, bearbeiten und löschen, auch im IT-Bestand", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name.replace(/\W+/g, "-")}-${Date.now()}`;
  const title = `Sachbearbeitung ${suffix}`;
  await loginAs(page, ["Lizenzen.Verwaltung", "Bestand.Editor"], "Lena Lizenz");
  const deptA = `Abt A ${suffix}`;
  const deptB = `Abt B ${suffix}`;
  await department(page, deptA);
  await department(page, deptB);

  await page.goto("/m365/lizenzverwaltung/stellen");
  await page.getByRole("button", { name: "Stelle anlegen" }).click();
  const detail = page.getByRole("dialog", { name: "Stelle anlegen" });
  await expect(detail).toBeVisible();
  await expect(detail.getByText(/Nummernkreis „Stellen“/)).toBeVisible();
  await detail
    .getByRole("textbox", { name: "Stelle", exact: true })
    .fill(title);
  await chooseDepartment(detail, deptA);
  await detail
    .getByRole("textbox", { name: "Gruppe", exact: true })
    .fill("Gruppe 1");
  await detail.getByLabel("Name ohne Konto in Entra").fill("Max Muster");
  await expectNoA11yViolations(page);
  await detail.getByRole("button", { name: "Stelle anlegen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `Die Stelle ${title} ist angelegt` }),
  ).toBeVisible();
  const edit = page.getByRole("dialog", { name: "Detail der Stelle" });
  await expect(
    edit.getByText("Stelle angelegt, Lizenz geplant: keine Lizenz"),
  ).toBeVisible();
  // Dieselbe Stelle gibt es im IT-Bestand (gemeinsamer Stellenplan)
  await expect(
    edit
      .getByRole("region", { name: /^Im IT-Bestand/ })
      .getByText(/0 Arbeitsplätze, 0 Geräte/),
  ).toBeVisible();
  const inventoryLink = edit.getByRole("link", { name: /im IT-Bestand$/ });
  const href = await inventoryLink.getAttribute("href");
  await expectNoA11yViolations(page);
  expect(href).toMatch(/^\/bestand\/stellen\/\d+$/);

  // Zurück im Browser öffnet nicht wieder die leere Maske
  await page.goBack();
  await expect(edit).toBeHidden();
  await expect(detail).toBeHidden();

  // Suche und Gruppieren nach Abteilung
  await page.getByLabel("Suchen").fill(suffix);
  await expect(
    page.getByRole("rowheader", { name: new RegExp(title) }),
  ).toBeVisible();
  if (!isPhone(page)) {
    await chooseView(page, "Gruppieren", "abteilung");
    await expect(
      page.getByRole("button", { name: new RegExp(deptA) }),
    ).toBeVisible();
    await expect(page).toHaveURL(/gruppe=abteilung/);
    await chooseView(page, "Gruppieren", "keine");
  }

  // Bearbeiten über die ganze Zeile
  await page
    .getByRole("rowheader", { name: new RegExp(title) })
    .getByRole("button")
    .click();
  await edit.getByRole("button", { name: "Stelle bearbeiten" }).click();
  const form = page.getByRole("dialog", { name: /bearbeiten$/ });
  await chooseDepartment(form, deptB);
  // Ungespeichertes geht nicht still verloren
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toContainText(
    "Eingaben verwerfen?",
  );
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Abbrechen" })
    .click();
  await form.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(form).toBeHidden();
  const change = `In der Lizenzverwaltung geändert: Abteilung: ${deptA} → ${deptB}`;
  await expect(edit.getByText(change)).toBeVisible();

  // Im IT-Bestand: dieselbe Stelle mit der neuen Abteilung und dem Namen ohne Konto
  await page.goto(href!);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
  await expect(page.getByText(deptB).first()).toBeVisible();
  await expect(page.getByText("Max Muster").first()).toBeVisible();
  // Der IT-Bestand sieht, was die Lizenzverwaltung geändert hat
  await page.getByRole("link", { name: "Verlauf", exact: true }).click();
  await expect(page.getByText(change)).toBeVisible();

  await page.goto("/m365/lizenzverwaltung/stellen");
  await page.getByLabel("Suchen").fill(suffix);
  await page
    .getByRole("rowheader", { name: new RegExp(title) })
    .getByRole("button")
    .click();
  await edit.getByRole("button", { name: "Stelle löschen" }).click();
  await confirmDialog(page, "Löschen", true);
  await expect(
    page.getByRole("status").filter({ hasText: `${title} ist gelöscht` }),
  ).toBeVisible();
  expect(
    (
      await page.request.get(
        `/api${href!.replace("/bestand", "/inventory").replace("stellen", "positions")}`,
      )
    ).status(),
  ).toBe(404);
});

test("Mehrere Stellen bearbeiten, exportieren und löschen", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung", "Bestand.Editor"], "Lena Lizenz");
  await page.goto("/m365/lizenzverwaltung/stellen");
  const origin = { Origin: new URL(page.url()).origin };
  const suffix = `M${Date.now()}`;
  const deptName = `Abt Z ${suffix}`;
  await department(page, deptName);
  for (const title of [`Alpha ${suffix}`, `Beta ${suffix}`]) {
    const created = await page.request.post("/api/licensing/positions", {
      data: { title },
      headers: origin,
    });
    expect(created.status()).toBe(201);
  }
  await page.goto("/m365/lizenzverwaltung/stellen");
  await page.getByLabel("Suchen").fill(suffix);
  await expect(page.getByText(/^2 von \d+ Stellen$/)).toBeVisible();
  // Excel-Export der Treffer
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("stellen.xlsx");

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await expect(bar).toContainText("2 Stellen ausgewählt");
  await bar.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: "2 Stellen bearbeiten" });
  await expect(edit).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByLabel("Feld").selectOption("department_id");
  await chooseDepartment(edit, deptName);
  await expect(edit).toContainText("2 werden geändert");
  await expectNoA11yViolations(page);
  await edit.getByRole("button", { name: "2 Stellen ändern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Stellen geändert" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await bar.getByRole("button", { name: "Löschen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("2 werden gelöscht");
  await dialog.getByRole("button", { name: "2 Stellen löschen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Stellen gelöscht" }),
  ).toBeVisible();
});

test("Abgleich mit der Personalliste: derselbe wie im IT-Bestand", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  await page.goto("/m365/lizenzverwaltung/import");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: /Abgleich mit der Personalliste/,
    }),
  ).toBeVisible();
  await expect(page.locator("main .module-label")).toHaveText(
    "Lizenzverwaltung",
  );
  await expect(
    page.getByText(/Ein Abgleich für den gemeinsamen Stellenplan/),
  ).toBeVisible();
  await page
    .getByLabel(/Excel-Datei/)
    .setInputFiles("tests/fixtures/personalliste.xlsx");
  await expect(
    page.getByRole("button", { name: "Weiter zu den Kostenstellen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Abgleich mit der Personalliste: gemerkte Zuordnungen ansehen und vergessen", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  let links = [
    {
      id: 4,
      list_name: "Anna Maria Probe",
      person_oid: "00000000-0000-0000-0000-0000000000a1",
      person_name: "Anna Probe",
      person_upn: "anna@example.com",
      created_at: "2026-12-03T08:00:00Z",
      created_by: "Lena Lizenz",
    },
  ];
  await page.route("**/api/licensing/name-links", (route) =>
    route.fulfill({ json: links }),
  );
  await page.route("**/api/licensing/name-links/4", (route) => {
    links = [];
    return route.fulfill({ json: { deleted: true } });
  });
  await page.goto("/m365/lizenzverwaltung/import");
  const region = page.getByRole("region", {
    name: /Gemerkte Zuordnungen \(1\)/,
  });
  await expect(region.getByText("Anna Maria Probe")).toBeVisible();
  await expectNoA11yViolations(page);
  await region.getByRole("button", { name: "Vergessen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Vergessen" })
    .click();
  await expect(page.getByText("Noch keine Zuordnungen gemerkt.")).toBeVisible();
  await expect(
    page.getByText("Zuordnung für „Anna Maria Probe“ vergessen."),
  ).toBeVisible();
});

test("Vorgänge: leere Liste mit Weg zum Abgleich", async ({ page }) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  await page.goto("/m365/lizenzverwaltung/vorgaenge");
  await expect(
    page.getByRole("heading", { level: 2, name: "Vorgänge" }),
  ).toBeVisible();
  await expect(page.getByLabel("Stand")).toHaveValue("offen");
  // Neue Vorgänge entstehen nicht mehr: Hinweis mit Weg zum gemeinsamen Abgleich
  await expect(
    page.getByRole("link", { name: "Abgleich mit der Personalliste" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByLabel("Stand").selectOption("erledigt");
  await expect(page.getByText("Noch keine erledigten Vorgänge.")).toBeVisible();
});

test("Kontingent je Abteilung anlegen, bearbeiten und löschen", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  const deptName = `Abt K ${suffix}`;
  await loginAs(page, ["Lizenzen.Verwaltung", "Bestand.Editor"], "Lena Lizenz");
  const deptId = await department(page, deptName);

  await page.goto(`/m365/lizenzverwaltung/kontingente?abteilung=${deptId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: /^Kontingente/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Kontingent anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Kontingent anlegen" });
  // Vorausgewählt aus dem Filter: wenige Abteilungen als Karten, viele im Suchfeld
  await expect(
    form
      .getByRole("radio", { name: deptName, exact: true, checked: true })
      .or(form.getByRole("button", { name: `Abteilung ändern: ${deptName}` })),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByRole("textbox", { name: "Bereich" }).fill("Bereich A");
  await form.getByRole("textbox", { name: /Menge/ }).fill("5");
  await form.getByRole("button", { name: "Kontingent anlegen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Das Kontingent Bereich A ist angelegt" }),
  ).toBeVisible();
  const table = page.getByRole("table", { name: "Kontingente" });
  await expect(table.getByText(deptName)).toBeVisible();
  await expectNoA11yViolations(page);

  // Personen und Bearbeiten im Blatt; die Adresse zeigt auf das Kontingent
  await table.getByRole("button", { name: "Bereich A" }).click();
  await expect(page).toHaveURL(/auswahl=\d+/);
  const sheet = page.getByRole("dialog", { name: "Kontingent Bereich A" });
  await expect(sheet.getByText("0 von 5", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Kontingent bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: "Bereich A bearbeiten" });
  await edit.getByRole("textbox", { name: /Menge/ }).fill("7");
  await expect(edit.getByText("7 frei")).toBeVisible();
  await edit.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(sheet.getByText("0 von 7", { exact: true })).toBeVisible();

  await sheet.getByRole("button", { name: "Kontingent löschen" }).click();
  await confirmDialog(page, "Löschen");
  await expect(
    page.getByRole("status").filter({ hasText: "Bereich A ist gelöscht" }),
  ).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

test("IT-Bestand zeigt an der Stelle den Block Lizenz der gemeinsamen Stelle", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  const origin = { Origin: ORIGIN };
  await loginAs(
    page,
    ["Bestand.Editor", "Bestand.Reader", "Lizenzen.Verwaltung"],
    "Bea Bestand",
  );
  const created = await page.request.post("/api/inventory/positions", {
    data: { name: `Empfang ${suffix}` },
    headers: origin,
  });
  expect(created.status()).toBe(201);
  const inv = (await created.json()) as { id: number; number: string };

  await page.goto(`/bestand/stellen/${inv.id}`);
  const block = page.getByRole("region", { name: /Lizenz/ }).or(
    page.locator("section", {
      has: page.getByRole("heading", { name: /^Lizenz/ }),
    }),
  );
  await expect(block.first()).toContainText(
    "in der Lizenzverwaltung nichts geplant",
  );
  await expectNoA11yViolations(page);

  // Die Stelle steht auch in der Lizenzverwaltung
  await page.goto("/m365/lizenzverwaltung/stellen");
  await page.getByLabel("Suchen").fill(inv.number);
  const row = page.getByRole("rowheader", {
    name: new RegExp(`Empfang ${suffix}`),
  });
  await expect(row).toBeVisible();
  await row.getByRole("button").click();
  const detail = page.getByRole("dialog", { name: "Detail der Stelle" });
  await expect(detail).toContainText(inv.number);
  await page.goto(`/bestand/stellen/${inv.id}`);
  await page
    .getByRole("link", { name: "In der Lizenzverwaltung öffnen" })
    .click();
  await expect(page).toHaveURL(/auswahl=\d+/);

  // Im IT-Bestand ist die freie Stelle ohne Geräte ausgeblendet
  await page.goto("/bestand/stellen");
  await page.getByRole("searchbox").first().fill(inv.number);
  await expect(
    page.getByText("Keine Stellen für diese Auswahl."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ausgeblendete zeigen" }).click();
  await expect(
    page.getByRole("link", { name: `Empfang ${suffix}` }),
  ).toBeVisible();
  await expect(page.getByText("ausgeblendet").first()).toBeVisible();

  await page.request.delete(`/api/inventory/positions/${inv.id}`, {
    headers: origin,
  });
});

test("Mehrere Personen eines Kontingents verschieben und exportieren", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  await loginAs(page, ["Lizenzen.Verwaltung", "Bestand.Editor"], "Lena Lizenz");
  const deptId = await department(page, `Abt M ${suffix}`);
  const api = async (path: string, data: unknown) => {
    const response = await page.request.post(`/api/licensing${path}`, {
      data,
      headers: { Origin: ORIGIN },
    });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const first = await api("/quotas", {
    department_id: deptId,
    name: "Bereich A",
    amount: 5,
  });
  await api("/quotas", { department_id: deptId, name: "Bereich B", amount: 5 });
  const people = [
    ["a1a1a1a1-0000-0000-0000-000000000001", "Ina Beispiel"],
    ["a1a1a1a1-0000-0000-0000-000000000002", "Max Muster"],
  ];
  for (const [oid, name] of people) {
    await api(`/quotas/${first.id}/members`, {
      oid,
      name,
      upn: `${oid}@example.com`,
    });
  }

  await page.goto(`/m365/lizenzverwaltung/kontingente?abteilung=${deptId}`);
  const table = page.getByRole("table", { name: "Kontingente" });
  await table.getByRole("button", { name: "Bereich A" }).click();
  await expect(
    page.getByRole("dialog").getByText("2 von 5", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Alle Personen wählen in Bereich A" })
    .click();
  await expect(page.getByText("2 Personen ausgewählt")).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByLabel("Verschieben nach")
    .selectOption({ label: `Abt M ${suffix} · Bereich B` });
  await page.getByRole("button", { name: "Vorschau und verschieben" }).click();
  await confirmDialog(page, "2 Personen verschieben");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "2 Personen nach Bereich B verschoben" }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").getByText("0 von 5", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    table.getByRole("row").filter({ hasText: "Bereich B" }),
  ).toContainText("2 von 5");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("kontingente.xlsx");

  // Aufräumen
  const quotas = (await (
    await page.request.get(`/api/licensing/quotas?department_id=${deptId}`)
  ).json()) as { id: number }[];
  for (const quota of quotas) {
    await page.request.delete(`/api/licensing/quotas/${quota.id}`, {
      headers: { Origin: ORIGIN },
    });
  }
});

test("Abgleich: Abweichung im Blatt mit Plan, Entra und Korrektur", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  // Ohne Entra gibt es in der Testumgebung keine Abweichungen: Antwort des Servers vorgeben
  const group = (id: number, name: string) => ({
    package_id: id,
    package_name: name,
    group_oid: `0000000${id}-0000-0000-0000-000000000000`,
    group_name: `LIC-${name.replace(" ", "-")}`,
  });
  const entry = {
    key: "anderes_paket:1",
    kind: "anderes_paket",
    level: "warnung",
    title: "In einer anderen Paketgruppe als geplant",
    subject: "Ina Beispiel",
    detail: "Geplant „E3 full“, in E3 limited",
    position_id: 1,
    package_id: 1,
    quota_id: null,
    person_oid: "44444444-4444-4444-4444-444444444444",
    person_upn: "ina@example.com",
    first_seen: "2026-12-01T08:00:00Z",
    new: true,
    planned: [group(1, "E3 full")],
    in_entra: [group(2, "E3 limited")],
    position: {
      id: 1,
      title: "Sachbearbeitung",
      number: "ST-001",
      department: "Verwaltung",
    },
    quota_name: "",
    fixes: [
      {
        action: "paket_tauschen",
        label: "Plan an Entra anpassen",
        after: "E3 limited",
      },
    ],
    accepted: false,
    accepted_at: null,
    accepted_by: "",
    accepted_reason: "",
  };
  await page.route("**/api/licensing/deviations", (route) =>
    route.fulfill({
      json: {
        entries: [
          entry,
          { ...entry, key: "anderes_paket:2", subject: "Max Muster" },
        ],
        kinds: { anderes_paket: entry.title },
        fetched_at: "2026-12-01T08:00:00Z",
      },
    }),
  );
  await page.goto("/m365/lizenzverwaltung/abgleich");
  const table = page.getByRole("table", { name: "Abweichungen" });
  await expect(table).toBeVisible();
  await table.getByRole("row").filter({ hasText: "Ina Beispiel" }).click();
  const sheet = page.getByRole("dialog", {
    name: `Abweichung: ${entry.title}`,
  });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("region", { name: "Geplant" })).toContainText(
    "E3 full",
  );
  await expect(sheet.getByRole("region", { name: "In Entra" })).toContainText(
    "E3 limited",
  );
  // Nichts ist vorgewählt, einen Lesemodus gibt es im Fenster nicht
  await expect(sheet.getByText("Wähl zuerst, was gelten soll.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Lesemodus/ })).toHaveCount(0);
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  // Die Auswahl steht in der Adresse, Zurück blättert zurück
  await expect(page).toHaveURL(/auswahl=anderes_paket%3A1/);
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Nächste" }).click();
  await expect(sheet.getByText("2 von 2")).toBeVisible();
  await expect(page).toHaveURL(/auswahl=anderes_paket%3A2/);
  await page.goBack();
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  // Nach einer Korrektur springt das Fenster zum nächsten Eintrag
  await page.route("**/api/licensing/deviations/fix", (route) =>
    route.fulfill({ json: entry }),
  );
  await sheet.getByRole("radio", { name: /Plan an Entra anpassen/ }).check();
  await expect(sheet).toContainText("Danach plant die Stelle „E3 limited“");
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Plan anpassen" }).click();
  await expect(page.getByText("Plan angepasst.")).toBeVisible();
  await expect(page).toHaveURL(/auswahl=anderes_paket%3A2/);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page).not.toHaveURL(/auswahl=/);
  // Direkt aufgerufen öffnet die Adresse das Fenster
  await page.goto("/m365/lizenzverwaltung/abgleich?auswahl=anderes_paket%3A2");
  await expect(sheet.getByText("2 von 2")).toBeVisible();
});

test("Abgleich: Nach dem Schließen bleibt die Seite stehen", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  // Lange Liste: Ohne Entra gibt es keine Abweichungen, Antwort des Servers vorgeben
  await page.route("**/api/licensing/deviations", (route) =>
    route.fulfill({
      json: {
        entries: Array.from({ length: 40 }, (_, index) => ({
          key: `ohne_plan:${index + 1}`,
          kind: "ohne_plan",
          level: "warnung",
          title: "In einer Paketgruppe, aber nicht geplant",
          subject: `Person ${index + 1}`,
          detail: "In E3 limited",
          position_id: index + 1,
          package_id: 2,
          quota_id: null,
          person_oid: null,
          person_upn: "",
          first_seen: "2026-12-01T08:00:00Z",
          new: false,
          planned: [],
          in_entra: [],
          position: null,
          quota_name: "",
          fixes: [],
          accepted: false,
          accepted_at: null,
          accepted_by: "",
          accepted_reason: "",
        })),
        kinds: { ohne_plan: "In einer Paketgruppe, aber nicht geplant" },
        fetched_at: "2026-12-01T08:00:00Z",
      },
    }),
  );
  await page.goto("/m365/lizenzverwaltung/abgleich");
  // Klick neben den Titel: Dann bekommt der Rahmen der Tabelle den Fokus, nicht die Zeile
  const cell = page.getByText("In E3 limited", { exact: true }).first();
  await cell.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const scroll = () => page.evaluate(() => Math.round(window.scrollY));
  const before = await scroll();
  await cell.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await scroll()).toBe(before);
});

test("Abgleich: Gruppen aus Entra für mehrere übernehmen", async ({ page }) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  // Ohne Entra gibt es keine Abweichungen: Antworten des Servers vorgeben
  const people = ["Ina Beispiel", "Max Muster", "Uwe Beispiel"];
  await page.route("**/api/licensing/deviations", (route) =>
    route.fulfill({
      json: {
        entries: people.map((subject, index) => ({
          key: `ohne_plan:${index + 1}`,
          kind: "ohne_plan",
          level: "warnung",
          title: "In einer Paketgruppe, aber nicht geplant",
          subject,
          detail: "In E3 limited",
          position_id: index + 1,
          package_id: 2,
          quota_id: null,
          person_oid: null,
          person_upn: "",
          first_seen: "2026-12-01T08:00:00Z",
          new: false,
          planned: [],
          in_entra: [],
          position: null,
          quota_name: "",
          fixes: [],
          accepted: false,
          accepted_at: null,
          accepted_by: "",
          accepted_reason: "",
        })),
        kinds: { ohne_plan: "In einer Paketgruppe, aber nicht geplant" },
        fetched_at: "2026-12-01T08:00:00Z",
      },
    }),
  );
  const line = (id: number, name: string) => ({
    position: {
      id,
      number: `ST-00${id}`,
      title: "Sachbearbeitung",
      department: "Verwaltung",
    },
    person_oid: `44444444-4444-4444-4444-44444444444${id}`,
    person_name: name,
    before: "keine Lizenz",
    after: "E3 limited",
    before_ids: [],
    after_ids: [2],
  });
  await page.route("**/api/licensing/deviations/adopt/preview", (route) => {
    const { skip } = route.request().postDataJSON() as { skip: number[] };
    return route.fulfill({
      json: {
        lines: [line(1, "Ina Beispiel"), line(2, "Max Muster")],
        blocked: [
          { subject: "Uwe Beispiel", reason: "Das Konto ist deaktiviert" },
        ],
        licenses: [
          {
            name: "Microsoft 365 E3",
            before: 9,
            after: 11 - skip.length,
            total: 10,
          },
        ],
        gone: 0,
      },
    });
  });
  let sent: { items: { position_id: number }[] } | null = null;
  await page.route("**/api/licensing/deviations/adopt", (route) => {
    sent = route.request().postDataJSON() as typeof sent;
    return route.fulfill({ json: { affected: 1, unchanged: 0, skipped: 0 } });
  });
  await page.goto("/m365/lizenzverwaltung/abgleich");
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await expect(page.getByText("3 Abweichungen ausgewählt")).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "Gruppen aus Entra übernehmen" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Gruppen aus Entra übernehmen",
  });
  await expect(
    dialog.getByRole("button", { name: "2 Stellen anpassen" }),
  ).toBeVisible();
  await expect(dialog.getByText("1 zu wenig")).toBeVisible();
  await expect(dialog.getByText(/Das Konto ist deaktiviert/)).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog
    .getByRole("checkbox", { name: "Max Muster übernehmen" })
    .uncheck();
  await expect(dialog.getByText("1 zu wenig")).toHaveCount(0);
  await dialog.getByRole("button", { name: "1 Stelle anpassen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 Stelle angepasst." }),
  ).toBeVisible();
  expect(sent).toMatchObject({ items: [{ position_id: 1 }] });
  await expect(dialog).toHaveCount(0);
});

test("Vorgänge: Fenster mit Grund für „So lassen“ und weiter zum nächsten", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  // Ohne Entra entstehen keine Vorgänge: Antwort des Servers vorgeben
  const item = {
    id: 1,
    kind: "nicht_in_liste",
    kind_label: "Nicht in der Personalliste",
    status: "offen",
    position_id: 1,
    number: "ST-001",
    department: "Verwaltung",
    title: "Sachbearbeitung",
    staff_group: "",
    person_oid: null,
    person_name: "",
    person_text: "Ina Beispiel",
    list_name: "",
    match: "",
    candidates: [],
    provisional_title: "",
    created_at: "2026-12-01T08:00:00Z",
    closed_at: null,
    closed_by: "",
    resolution: "",
  };
  let kept = "";
  await page.route(
    (url) =>
      url.pathname === "/api/licensing/cases" && url.search === "?status=offen",
    (route) =>
      route.fulfill({
        json: {
          cases: [
            item,
            { ...item, id: 2, title: "Empfang", person_text: "Max Muster" },
          ],
          open_counts: { nicht_in_liste: 2 },
        },
      }),
  );
  await page.route("**/api/licensing/cases/1/lassen", (route) => {
    kept = (route.request().postDataJSON() as { reason: string }).reason;
    return route.fulfill({ json: { ...item, status: "erledigt" } });
  });
  await page.goto("/m365/lizenzverwaltung/vorgaenge");
  await page
    .getByRole("table", { name: "Vorgänge" })
    .getByRole("row")
    .filter({ hasText: "Sachbearbeitung" })
    .click();
  const sheet = page.getByRole("dialog", { name: "Vorgang: Sachbearbeitung" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  await expect(
    sheet.getByText(/steht nicht in der Personalliste/),
  ).toBeVisible();
  await expect(
    sheet.getByRole("radio", { name: /Person austragen/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  // „So lassen“ erst mit Grund
  await sheet.getByRole("radio", { name: /Bewusst so lassen/ }).check();
  const keep = sheet.getByRole("button", { name: "So lassen" });
  await expect(keep).toBeDisabled();
  await sheet.getByLabel(/^Grund/).fill("Elternzeit");
  await keep.click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "So lassen" })
    .click();
  await expect(page.getByText("Vorgang erledigt.")).toBeVisible();
  expect(kept).toBe("Elternzeit");
  await expect(page).toHaveURL(/auswahl=2/);
  await expect(
    page.getByRole("dialog", { name: "Vorgang: Empfang" }),
  ).toBeVisible();
});

test("Zusammenführung prüfen: Vorgang im Fenster, zusammenführen und so lassen", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor"], "Bea Bestand");
  // Vorgänge entstehen nur beim Update (Migration): Antwort des Servers vorgeben
  const ref = (id: number, number: string, hardware: number) => ({
    id,
    number,
    name: "Sachbearbeitung",
    department: "Verwaltung",
    person_oid: "00000000-0000-0000-0000-0000000000a1",
    person_name: "Ina Beispiel",
    person_text: "",
    staff_group: "",
    hardware,
    workplaces: 0,
    license_id: id + 100,
    packages: [],
  });
  const item = {
    id: 1,
    kind: "gleiche_person",
    kind_label: "Gleiche Person auf mehreren Stellen",
    status: "offen",
    summary: "Ina Beispiel steht auf 2 Stellen. Meist ist es eine Stelle.",
    positions: [ref(11, "ST-011", 2), ref(12, "ST-012", 0)],
    department_id: null,
    department: "",
    detail: { person: "Ina Beispiel" },
    actions: [
      { action: "zusammenfuehren", label: "Zusammenführen" },
      { action: "lassen", label: "Bewusst so lassen" },
    ],
    created_at: "2026-12-09T08:00:00Z",
    closed_at: null,
    closed_by: "",
    resolution: "",
  };
  let open = true;
  await page.route("**/api/stellenplan/reviews?*", (route) =>
    route.fulfill({
      json: {
        items: open ? [item] : [],
        open_counts: open ? { gleiche_person: 1 } : {},
      },
    }),
  );
  await page.route("**/api/stellenplan/reviews/departments", (route) =>
    route.fulfill({ json: [{ id: 1, name: "Verwaltung" }] }),
  );
  await page.route("**/api/stellenplan/reviews/1/zusammenfuehren", (route) => {
    open = false;
    return route.fulfill({
      json: { ...item, status: "erledigt", actions: [] },
    });
  });

  await page.goto("/bestand/stellen/zusammenfuehrung");
  await expect(
    page.getByRole("heading", { level: 1, name: /Zusammenführung prüfen/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("table", { name: "Vorgänge" })
    .getByRole("button", {
      name: "Gleiche Person auf mehreren Stellen",
      exact: true,
    })
    .click();
  const sheet = page.getByRole("dialog", { name: /Vorgang/ });
  await expect(sheet).toContainText("ST-011");
  await expect(sheet).toContainText("ST-012");
  await expectNoA11yViolations(page);
  await sheet.getByRole("radio", { name: /^ST-011 behalten/ }).check();
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Zusammenführen" }).click();
  await confirmDialog(page, "Zusammenführen", true);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "ST-012 ist in ST-011 zusammengeführt." }),
  ).toBeVisible();
  await expect(page.getByText("Nichts mehr zu prüfen.")).toBeVisible();
  await page.route("**/api/stellenplan/reviews/doppelte", (route) =>
    route.fulfill({ json: { created: 0 } }),
  );
  await page.getByRole("button", { name: "Doppelte Stellen suchen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Keine neuen doppelten Stellen gefunden." }),
  ).toBeVisible();
});

test("Stelle absichtlich nicht in der Personalliste und danach filtern", async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name.replace(/\W+/g, "-")}-${Date.now()}`;
  const title = `Funktionskonto ${suffix}`;
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  await page.goto("/m365/lizenzverwaltung/stellen");
  await page.getByRole("button", { name: "Stelle anlegen" }).click();
  const detail = page.getByRole("dialog", { name: "Stelle anlegen" });
  await detail
    .getByRole("textbox", { name: "Stelle", exact: true })
    .fill(title);
  await detail.getByText("Weitere Angaben").click();
  await detail
    .getByRole("checkbox", {
      name: /Steht absichtlich nicht in der Personalliste/,
    })
    .check();
  await expectNoA11yViolations(page);
  await detail.getByRole("button", { name: "Stelle anlegen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `Die Stelle ${title} ist angelegt` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Detail schließen" }).click();
  await page.getByLabel("Suchen").fill(suffix);
  await chooseFilter(page, "Personalliste", "absichtlich nicht in der Liste");
  await expect(
    page.getByRole("rowheader", { name: new RegExp(title) }),
  ).toBeVisible();
  const created = (await (
    await page.request.get("/api/licensing/positions")
  ).json()) as { title: string; list_status: string }[];
  expect(created.find((row) => row.title === title)?.list_status).toBe(
    "ausserhalb",
  );
});

test("Paket ansehen, bearbeiten und beim Löschen lesen, was wegfällt", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  const pack = {
    id: 1,
    name: "E3 full",
    note: "",
    group_oid: "11111111-1111-1111-1111-111111111111",
    group_name: "LIC-E3-Full",
    sku_id: "sku-e3",
    sku_name: "Microsoft 365 E3",
    kind: "basis",
    services: [
      { name: "Exchange", on: true, group: "Kommunikation" },
      { name: "Intune", on: false, group: "Sicherheit" },
    ],
    members: 4,
    planned: 6,
    use: {
      positions: 2,
      free_positions: 1,
      quotas: 3,
      accounts: 1,
      other_packages: 1,
      quota_names: ["Aushilfen (Abteilung A)"],
    },
    sort: 0,
    fetched_at: "2026-12-01T08:00:00Z",
    fetch_error: "",
  };
  await page.route("**/api/licensing/packages", (route) =>
    route.fulfill({ json: [pack] }),
  );
  let saved: unknown = null;
  await page.route("**/api/licensing/packages/1", (route) => {
    saved = route.request().postDataJSON();
    return route.fulfill({ json: { ...pack, note: "Für alle" } });
  });
  await page.goto("/m365/lizenzverwaltung/pakete");
  await page
    .getByRole("table", { name: "Lizenzpakete" })
    .getByRole("button", { name: "E3 full" })
    .click();
  const sheet = page.getByRole("dialog", { name: "Paket E3 full" });
  await expect(
    sheet.getByRole("region", { name: "Geplant setzt sich zusammen aus" }),
  ).toContainText("Konten ohne Stelle");
  await expectNoA11yViolations(page);

  await sheet.getByRole("button", { name: "Paket bearbeiten" }).click();
  const form = page.getByRole("dialog", { name: "E3 full bearbeiten" });
  await expect(form.getByText(/nur die Anzeige und Planung/)).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByLabel("Notiz").fill("Für alle");
  // Verwerfen führt zurück auf den Knopf im Blatt, nicht ins Leere
  await page.keyboard.press("Escape");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Verwerfen" })
    .click();
  await expect(form).toBeHidden();
  const edit = sheet.getByRole("button", { name: "Paket bearbeiten" });
  await expect(edit).toBeFocused();
  await edit.click();
  await form.getByLabel("Notiz").fill("Für alle");
  await form.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(form).toBeHidden();
  expect(saved).toMatchObject({ name: "E3 full", note: "Für alle" });
  await expect(sheet.getByText("Für alle")).toBeVisible();

  await sheet.getByRole("button", { name: "Paket löschen" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("2 Stellen verlieren dieses Paket");
  await expect(confirm).toContainText("Aushilfen (Abteilung A)");
  await expect(confirm).toContainText("1 Konto ohne Stelle");
  await confirm.getByRole("button", { name: "Abbrechen" }).click();
  await expect(sheet).toBeVisible();
});
