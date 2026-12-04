import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectNoA11yViolations,
  isPhone,
  loginAs,
} from "./helpers";

const ORIGIN = new URL(BASE_URL).origin;

// Die Testumgebung hat keinen Zugang zu Entra: Pakete lassen sich nicht anlegen. Geprüft
// werden Rechte, Organisationen, Stellen ohne Paket, Übersicht und Barrierefreiheit.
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
    page.getByRole("heading", { name: "Je Lizenzart" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/m365/lizenzverwaltung/pakete");
  await expect(
    page.getByRole("heading", { level: 1, name: "Pakete" }),
  ).toBeVisible();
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
  await expect(
    page.getByRole("button", { name: "Organisation anlegen" }),
  ).toHaveCount(0);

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
    page.getByRole("heading", { level: 1, name: "Vorgänge" }),
  ).toHaveCount(0);
});

test("Organisation und Stelle anlegen, finden, bearbeiten und löschen", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name.replace(/\W+/g, "-")}-${Date.now()}`;
  const org = `Organisation ${suffix}`;
  const title = `Sachbearbeitung ${suffix}`;
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");

  await page.goto("/m365/lizenzverwaltung/pakete");
  await page.getByRole("button", { name: "Organisation anlegen" }).click();
  await page.getByRole("button", { name: "Organisation speichern" }).click();
  await expect(page.getByText("1 Angabe fehlt noch.")).toBeVisible();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(org);
  await page.getByRole("button", { name: "Organisation speichern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `${org} ist gespeichert` }),
  ).toBeVisible();

  await page.goto("/m365/lizenzverwaltung/stellen");
  await page.getByRole("button", { name: "Stelle anlegen" }).click();
  const detail = page.getByRole("dialog", { name: "Neue Stelle" });
  await expect(detail).toBeVisible();
  await detail.getByLabel("Organisation").selectOption({ label: org });
  await detail
    .getByRole("textbox", { name: "Stelle", exact: true })
    .fill(title);
  await detail
    .getByRole("textbox", { name: "Kostenstelle", exact: true })
    .fill("KST 100");
  await detail
    .getByRole("textbox", { name: "Gruppe", exact: true })
    .fill("Gruppe 1");
  await detail.getByLabel("Name ohne Konto in Entra").fill("Max Muster");
  await expectNoA11yViolations(page);
  await detail.getByRole("button", { name: "Stelle speichern" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `Die Stelle ${title} ist angelegt` }),
  ).toBeVisible();
  await expect(
    page.getByText("Stelle angelegt, Lizenz geplant: keine Lizenz"),
  ).toBeVisible();

  // Suche und Gruppieren
  await page.getByRole("button", { name: "Detail schließen" }).click();
  await page.getByLabel("Suchen").fill(suffix);
  await expect(
    page.getByRole("rowheader", { name: new RegExp(title) }),
  ).toBeVisible();
  if (!isPhone(page)) {
    await page.getByLabel("Gruppieren").selectOption("kostenstelle");
    await expect(page.getByRole("button", { name: /KST 100/ })).toBeVisible();
    await expect(page).toHaveURL(/gruppe=kostenstelle/);
    await page.getByLabel("Gruppieren").selectOption("keine");
  }

  // Bearbeiten über die ganze Zeile, Verlauf ohne Namen
  await page
    .getByRole("rowheader", { name: new RegExp(title) })
    .getByRole("button")
    .click();
  const edit = page.getByRole("dialog", { name: "Detail der Stelle" });
  await edit.getByRole("textbox", { name: "Abteilung" }).fill("Fachgruppe A");
  await edit.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(edit.getByText("Abteilung geändert")).toBeVisible();

  await edit.getByRole("button", { name: "Stelle löschen" }).click();
  await confirmDialog(page, "Löschen", true);
  await expect(
    page.getByRole("status").filter({ hasText: `${title} ist gelöscht` }),
  ).toBeVisible();

  // Leere Organisation lässt sich löschen
  await page.goto("/m365/lizenzverwaltung/pakete");
  await page.getByRole("button", { name: `${org} löschen` }).click();
  await confirmDialog(page, "Löschen");
  await expect(
    page.getByRole("status").filter({ hasText: `${org} ist gelöscht` }),
  ).toBeVisible();
});

test("Mehrere Stellen bearbeiten, exportieren und löschen", async ({
  page,
}) => {
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  await page.goto("/m365/lizenzverwaltung/stellen");
  const origin = { Origin: new URL(page.url()).origin };
  const suffix = `M${Date.now()}`;
  const orgs = await (
    await page.request.post("/api/licensing/orgs", {
      data: { name: `Organisation ${suffix}` },
      headers: origin,
    })
  ).json();
  const org = (orgs as { id: number; name: string }[]).find(
    (entry) => entry.name === `Organisation ${suffix}`,
  );
  for (const title of [`Alpha ${suffix}`, `Beta ${suffix}`]) {
    await page.request.post("/api/licensing/positions", {
      data: { org_id: org?.id, title },
      headers: origin,
    });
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
  await page.getByLabel("Feld").selectOption("department");
  await page.getByLabel("Neuer Wert").fill("Fachgruppe Z");
  await page.getByRole("button", { name: "Vorschau und bestätigen" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("2 werden geändert");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "2 Stellen ändern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Stellen geändert" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await bar.getByRole("button", { name: "Löschen" }).click();
  await expect(dialog).toContainText("2 werden gelöscht");
  await dialog.getByRole("button", { name: "2 Stellen löschen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 Stellen gelöscht" }),
  ).toBeVisible();
  await page.request.delete(`/api/licensing/orgs/${org?.id}`, {
    headers: origin,
  });
});

test("Abgleich mit der Personalliste: Spalten, Vorschau, ohne Entra nicht übernehmen", async ({
  page,
}, testInfo) => {
  // Ein Blatt, eine Organisation: nur einmal je Lauf, nicht je Gerät
  test.skip(testInfo.project.name !== "desktop", "nur einmal ausführen");
  test.setTimeout(120_000);
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  const name = "Organisation Abgleich";
  await page.goto("/m365/lizenzverwaltung/import");
  const headers = { Origin: new URL(page.url()).origin };
  const orgs = (await (
    await page.request.get("/api/licensing/orgs")
  ).json()) as {
    id: number;
    name: string;
  }[];
  if (!orgs.some((entry) => entry.name === name)) {
    const created = await page.request.post("/api/licensing/orgs", {
      data: { name, mode: "stellen" },
      headers,
    });
    expect(created.ok(), await created.text()).toBe(true);
    await page.reload();
  }
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Abgleich mit der Personalliste",
    }),
  ).toBeVisible();
  await page
    .getByLabel(/Excel-Datei/)
    .setInputFiles("tests/fixtures/personalliste.xlsx");
  await expect(
    page.getByText(`Blatt „${name}“ übernehmen`, { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel(`Organisation für ${name}`)).toHaveValue(/\d+/);
  await expect(
    page.getByLabel("Spalte Vorsatzwort übernehmen als"),
  ).toHaveValue("name_prefix");
  await expect(
    page.getByLabel("Spalte Bezeichnung d.KST übernehmen als"),
  ).toHaveValue("cost_center");
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Weiter zur Vorschau" }).click();
  const table = page.getByRole("table", { name: "Zeilen der Personalliste" });
  await expect(table).toBeVisible();
  await expect(table.getByText("vorläufig")).toBeVisible();
  await expect(table.getByText("unbesetzt")).toBeVisible();
  // Ohne Verbindung zu Entra (Testumgebung) wird nicht übernommen
  await expect(
    page.getByText(/Ohne Entra lässt sich nicht abgleichen/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Abgleich übernehmen" }),
  ).toBeDisabled();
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
    page.getByRole("heading", { level: 1, name: "Vorgänge" }),
  ).toBeVisible();
  await expect(page.getByLabel("Stand")).toHaveValue("offen");
  // In der Testumgebung entstehen keine Vorgänge (kein Entra): Hinweis mit Weg zum Abgleich
  await expect(
    page.getByRole("link", { name: "Abgleich mit der Personalliste" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByLabel("Stand").selectOption("erledigt");
  await expect(page.getByText("Noch keine erledigten Vorgänge.")).toBeVisible();
});

test("Kontingent anlegen, bearbeiten und löschen", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  const org = `Organisation K ${suffix}`;
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  await page.goto("/m365/lizenzverwaltung/pakete");
  await page.getByRole("button", { name: "Organisation anlegen" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(org);
  await page
    .getByLabel("Zählweise", { exact: true })
    .selectOption("kontingente");
  await page.getByRole("button", { name: "Organisation speichern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `${org} ist gespeichert` }),
  ).toBeVisible();

  await page.goto("/m365/lizenzverwaltung/kontingente");
  await expect(
    page.getByRole("heading", { level: 1, name: "Kontingente" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Kontingent anlegen" }),
  ).toBeVisible();
  const choose = page.getByRole("combobox", {
    name: "Organisation",
    exact: true,
  });
  if (await choose.count()) {
    await choose.selectOption({ label: org });
    await expect(page).toHaveURL(/organisation=/);
  }
  await page.getByRole("button", { name: "Kontingent anlegen" }).click();
  await page.getByRole("textbox", { name: "Bereich" }).fill("Bereich A");
  await page.getByRole("textbox", { name: /Menge/ }).fill("5");
  await page.getByRole("button", { name: "Kontingent speichern" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Das Kontingent Bereich A ist angelegt" }),
  ).toBeVisible();
  await expect(page.getByText("0 von 5", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "Kontingent bearbeiten" }).click();
  await page.getByRole("textbox", { name: /Menge/ }).fill("7");
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText("0 von 7", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Kontingent löschen" }).click();
  await confirmDialog(page, "Löschen");
  await expect(
    page.getByRole("status").filter({ hasText: "Bereich A ist gelöscht" }),
  ).toBeVisible();

  await page.goto("/m365/lizenzverwaltung/pakete");
  await page.getByRole("button", { name: `${org} löschen` }).click();
  await confirmDialog(page, "Löschen");
  await expect(
    page.getByRole("status").filter({ hasText: `${org} ist gelöscht` }),
  ).toBeVisible();
});

test("IT-Bestand zeigt an der Stelle den Block Lizenz und verknüpft freie Stellen", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  const origin = { Origin: new URL("http://localhost:8080").origin };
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

  // In der Lizenzverwaltung eine freie Stelle von Hand verknüpfen
  const orgs = await page.request.post("/api/licensing/orgs", {
    data: { name: `Organisation V ${suffix}` },
    headers: origin,
  });
  const org = ((await orgs.json()) as { id: number; name: string }[]).find(
    (entry) => entry.name.endsWith(suffix),
  );
  expect(org).toBeTruthy();
  const lic = await page.request.post("/api/licensing/positions", {
    data: {
      org_id: org?.id,
      title: `Empfang ${suffix}`,
      inventory_position_id: inv.id,
    },
    headers: origin,
  });
  expect(lic.status()).toBe(201);
  const licId = ((await lic.json()) as { id: number }).id;

  await page.reload();
  await expect(page.getByText("von Hand verknüpft")).toBeVisible();
  await page
    .getByRole("link", { name: "In der Lizenzverwaltung öffnen" })
    .click();
  await expect(page).toHaveURL(new RegExp(`auswahl=${licId}`));
  await expect(
    page.getByRole("dialog", { name: "Detail der Stelle" }),
  ).toContainText(inv.number);

  await page.request.delete(`/api/licensing/positions/${licId}`, {
    headers: origin,
  });
  await page.request.delete(`/api/licensing/orgs/${org?.id}`, {
    headers: origin,
  });
});

test("Mehrere Personen eines Kontingents verschieben und exportieren", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  const org = `Organisation M ${suffix}`;
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  const api = async (path: string, data: unknown) => {
    const response = await page.request.post(`/api/licensing${path}`, {
      data,
      headers: { Origin: ORIGIN },
    });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const orgs = (await api("/orgs", { name: org, mode: "kontingente" })) as {
    id: number;
    name: string;
  }[];
  const orgId = orgs.find((row) => row.name === org)!.id;
  const first = await api("/quotas", {
    org_id: orgId,
    name: "Bereich A",
    amount: 5,
  });
  await api("/quotas", { org_id: orgId, name: "Bereich B", amount: 5 });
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

  await page.goto(`/m365/lizenzverwaltung/kontingente?organisation=${orgId}`);
  await expect(page.getByText("2 von 5", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Alle Personen wählen in Bereich A" })
    .click();
  await expect(page.getByText("2 Personen ausgewählt")).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByLabel("Verschieben nach")
    .selectOption({ label: "Bereich B" });
  await page.getByRole("button", { name: "Vorschau und verschieben" }).click();
  await confirmDialog(page, "2 Personen verschieben");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "2 Personen nach Bereich B verschoben" }),
  ).toBeVisible();
  await expect(page.getByText("0 von 5", { exact: true })).toBeVisible();
  await expect(page.getByText("2 von 5", { exact: true })).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("kontingente.xlsx");

  // Aufräumen
  const quotas = (await (
    await page.request.get(`/api/licensing/orgs/${orgId}/quotas`)
  ).json()) as { id: number }[];
  for (const quota of quotas) {
    await page.request.delete(`/api/licensing/quotas/${quota.id}`, {
      headers: { Origin: ORIGIN },
    });
  }
  await page.request.delete(`/api/licensing/orgs/${orgId}`, {
    headers: { Origin: ORIGIN },
  });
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
      org_name: "Organisation A",
      cost_center: "KST 100",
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
  await expect(
    sheet.getByRole("button", { name: "Plan an Entra anpassen" }),
  ).toBeVisible();
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  // Die Auswahl steht in der Adresse, Zurück blättert zurück
  await expect(page).toHaveURL(/auswahl=anderes_paket%3A1/);
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Nächste ↓" }).click();
  await expect(sheet.getByText("2 von 2")).toBeVisible();
  await expect(page).toHaveURL(/auswahl=anderes_paket%3A2/);
  await page.goBack();
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  // Nach einer Korrektur springt das Blatt zum nächsten Eintrag
  await page.route("**/api/licensing/deviations/fix", (route) =>
    route.fulfill({ json: entry }),
  );
  await sheet.getByRole("button", { name: "Plan an Entra anpassen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Anpassen" })
    .click();
  await expect(page.getByText("Plan angepasst.")).toBeVisible();
  await expect(page).toHaveURL(/auswahl=anderes_paket%3A2/);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page).not.toHaveURL(/auswahl=/);
  // Direkt aufgerufen öffnet die Adresse das Blatt
  await page.goto("/m365/lizenzverwaltung/abgleich?auswahl=anderes_paket%3A2");
  await expect(sheet.getByText("2 von 2")).toBeVisible();
});

test("Vorgänge: Prüfblatt mit Grund für „So lassen“ und weiter zum nächsten", async ({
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
    org_name: "Organisation A",
    title: "Sachbearbeitung",
    cost_center: "KST 100",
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
    sheet.getByRole("region", { name: "Was du tun kannst" }),
  ).toContainText("Person austragen");
  await expectNoA11yViolations(page);
  // „So lassen“ erst mit Grund
  const keep = sheet.getByRole("button", { name: "So lassen" });
  await expect(keep).toBeDisabled();
  await sheet.getByLabel("Grund").fill("Elternzeit");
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
