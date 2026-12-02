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

  // Kein Import für Leser
  await page.goto("/m365/lizenzverwaltung/import");
  await expect(
    page.getByRole("heading", { level: 1, name: "Import" }),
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

test("Excel-Import liest Blätter, prüft und übernimmt", async ({
  page,
}, testInfo) => {
  // Ein Blatt, eine Organisation: nur einmal je Lauf, nicht je Gerät
  test.skip(testInfo.project.name !== "desktop", "nur einmal ausführen");
  test.setTimeout(120_000);
  await loginAs(page, ["Lizenzen.Verwaltung"], "Lena Lizenz");
  const cleanup = async () => {
    const orgs = (await (
      await page.request.get("/api/licensing/orgs")
    ).json()) as {
      id: number;
      name: string;
    }[];
    const org = orgs.find((entry) => entry.name === "Organisation Import");
    if (!org) {
      return;
    }
    const rows = (await (
      await page.request.get(`/api/licensing/positions?org_id=${org.id}`)
    ).json()) as { id: number }[];
    const headers = {
      Origin: new URL(page.url() || "http://localhost:8080").origin,
    };
    for (const row of rows) {
      await page.request.delete(`/api/licensing/positions/${row.id}`, {
        headers,
      });
    }
    await page.request.delete(`/api/licensing/orgs/${org.id}`, { headers });
  };
  await page.goto("/m365/lizenzverwaltung/import");
  await cleanup();
  // Organisationen legt der Import nicht an: vorher unter „Pakete“
  const created = await page.request.post("/api/licensing/orgs", {
    data: { name: "Organisation Import", mode: "stellen" },
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "Import" }),
  ).toBeVisible();
  await page
    .getByLabel(/Excel-Datei/)
    .setInputFiles("tests/fixtures/lizenz-import.xlsx");
  await expect(
    page.getByText(/Blatt „Organisation Import“ übernehmen/),
  ).toBeVisible();
  // Gleichnamige Organisation ist vorgewählt
  await expect(
    page.getByLabel("Organisation für Organisation Import"),
  ).toHaveValue(/\d+/);
  await expect(page.getByLabel("Spalte Summe übernehmen als")).toHaveValue(
    "ignore",
  );
  await expect(page.getByLabel("Spalte Gruppe 1 übernehmen als")).toHaveValue(
    "group_mark",
  );
  // Blätter und Aktionen stehen untereinander in voller Breite, nicht als Spalten
  const sheetBox = await page
    .getByRole("region", { name: "Blatt Organisation Import" })
    .boundingBox();
  const checkButton = page.getByRole("button", { name: "Weiter zu Prüfen" });
  const buttonBox = await checkButton.boundingBox();
  expect(sheetBox && buttonBox).toBeTruthy();
  expect(buttonBox!.y).toBeGreaterThan(sheetBox!.y + sheetBox!.height - 1);
  expect(buttonBox!.height).toBeLessThan(80);
  expect(sheetBox!.width).toBeGreaterThan(600);
  await expectNoA11yViolations(page);
  await checkButton.click();
  const table = page.getByRole("table", { name: "Zeilen des Imports" });
  await expect(table).toBeVisible();
  // Lizenzwerte je Organisation den Paketen zuordnen
  await expect(
    page
      .getByRole("group", { name: "Organisation Import" })
      .getByLabel("Paket für „E3“ in Organisation Import"),
  ).toBeVisible();
  // Ohne Entra bleiben Namen Text; die doppelte Zeile wird weggelassen
  await expect(
    page.getByText(/4 Zeilen · 3 anlegen · 0 aktualisieren · 1 weglassen/),
  ).toBeVisible();
  await expect(
    table.getByText("gleiche Zeile schon weiter oben"),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await confirmDialog(page, "Übernehmen");
  await expect(
    page.getByRole("status").filter({ hasText: "Übernommen: 3 angelegt" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Zu den Stellen" }).click();
  await page.getByLabel("Suchen").fill("Fachgruppe A");
  await expect(
    page.getByRole("rowheader", { name: /Assistenz/ }),
  ).toBeVisible();
  await cleanup();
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
