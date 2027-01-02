import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  expectNoA11yViolations,
  loginAs,
  expectSelectionBarBelowList,
} from "./helpers";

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

test("Software: Lizenz pro Gerät zeigt eine Zahl statt Personen", async ({
  page,
}) => {
  const headers = { Origin: new URL(BASE_URL).origin };
  await loginAs(page, ["Software.Reader", "Software.Manager"], "Sven Software");
  const created = await page.request.post("/api/software", {
    data: { name: `Virenschutz ${Date.now()}`, is_package: true },
    headers,
  });
  const { id } = await created.json();
  const added = await page.request.post(`/api/software/${id}/quotas`, {
    data: { name: "Endgeräte", model: "geraet", quantity: 40 },
    headers,
  });
  expect(added.ok()).toBeTruthy();

  await page.goto(`/bestand/software/${id}/nutzer`);
  const stand = page.getByRole("region", { name: "Stand des Kontingents" });
  await expect(page.getByText(/hängt nicht an Personen/)).toBeVisible();
  await stand.getByRole("button", { name: "Zahl eintragen" }).click();
  const dialog = page.getByRole("dialog", { name: /in Benutzung/ });
  await dialog.getByLabel(/^In Benutzung/).fill("42");
  await expect(dialog.getByText(/2 mehr/)).toBeVisible();
  await dialog.getByLabel(/^Notiz/).fill("laut Verwaltungskonsole");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(stand.getByText("42 von 40")).toBeVisible();
  await page.getByText("Verlauf", { exact: true }).click();
  await expect(page.getByText("In Benutzung: leer → 42")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Software: Reiter Nutzer & Lizenzen mit Personenliste, Prüfblatt und Mehrfachaktion", async ({
  page,
}) => {
  const name = `Grafikpaket ${Date.now()}`;
  const headers = { Origin: new URL(BASE_URL).origin };
  await loginAs(page, ["Software.Reader", "Software.Manager"], "Sven Software");
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`/api/software${path}`, {
      data,
      headers,
    });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const { id } = await post("", { name, is_package: true });
  await post(`/${id}/quotas`, { name: "Alle Apps", quantity: 3 });
  const { quotas } = await post(`/${id}/quotas`, {
    name: "Einzel",
    quantity: 1,
  });
  await post(`/${id}/quotas/${quotas[0].id}/persons`, {
    people: ["Ada Beispiel", "Ben Beispiel", "Cleo Beispiel"].map(
      (person, index) => ({
        oid: `66666666-6666-6666-6666-00000000000${index}`,
        name: person,
        upn: `${person.toLowerCase().replace(" ", ".")}@example.com`,
      }),
    ),
  });

  await page.goto(`/bestand/software/${id}/nutzer`);
  const stand = page.getByRole("region", { name: "Stand des Kontingents" });
  await expect(stand.getByText("3 von 3")).toBeVisible();
  // Ohne Lizenzgruppe ehrlich „nicht abgeglichen“, nicht „passt“
  await expect(stand.getByText("nicht abgeglichen")).toBeVisible();
  const list = page.getByRole("region", { name: "Personen des Kontingents" });
  await expect(
    list.getByRole("button", { name: "Ada Beispiel" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Einrichtung ist zugeklappt und zeigt Gruppen und Unternehmens-App
  await page.getByText("Einrichtung", { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Entra-Gruppen/ }),
  ).toBeVisible();
  // Ohne Lizenzgruppe lässt sich das Kontingent nicht der Gruppe folgen
  await expect(
    page.getByText(/geht, sobald eine Lizenzgruppe eingetragen/),
  ).toBeVisible();
  await page.getByText("Verlauf", { exact: true }).click();
  await expect(page.getByText("in die Liste aufgenommen")).toHaveCount(3);
  await expectNoA11yViolations(page);

  // Prüfblatt: Notiz ändern
  await list.getByRole("button", { name: "Ada Beispiel" }).click();
  const sheet = page.getByRole("dialog", { name: "Person: Ada Beispiel" });
  await expect(sheet.getByText("keine Lizenzgruppe eingetragen")).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByLabel("Notiz").fill("Schulung im März");
  await sheet.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Die Angaben sind gespeichert.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(list.getByText("Schulung im März")).toBeVisible();

  // Mehrere verschieben: Die Vorschau warnt, weil das Ziel nur eine Lizenz hat
  await list.getByRole("checkbox", { name: "Ada Beispiel wählen" }).check();
  await list.getByRole("checkbox", { name: "Ben Beispiel wählen" }).check();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await expect(bar.getByText("2 Personen ausgewählt")).toBeVisible();
  await expectSelectionBarBelowList(page);
  await expectNoA11yViolations(page);
  const choice = bar.getByLabel("Aktion");
  if (await choice.isVisible()) {
    await choice.selectOption({ label: "Verschieben" });
    await bar.getByRole("button", { name: "Weiter" }).click();
  } else {
    await bar.getByRole("button", { name: "Verschieben" }).click();
  }
  const confirm = page.getByRole("dialog", { name: "2 Personen verschieben" });
  await expect(
    confirm.getByText("Das sind 1 mehr, als das Kontingent hat."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await confirm.getByRole("button", { name: "2 Personen verschieben" }).click();
  await expect(page.getByText("2 Personen verschoben.")).toBeVisible();
  await expect(stand.getByText("1 von 3")).toBeVisible();
});

test("Software: im Projekt verknüpfen, Reiter Tickets & Projekte zeigt das Projekt", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const software = `Planungstool ${stamp}`;
  const project = `Einführung ${stamp}`;
  await loginAs(
    page,
    ["Software.Reader", "Software.Manager", "Projekte.Editor"],
    "Sven Software",
  );
  await page.goto("/bestand/software");
  await page.getByRole("button", { name: "Software hinzufügen" }).click();
  await page.getByLabel(/^Name/).fill(software);
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: software }),
  ).toBeVisible();

  await page.goto("/projekte");
  await page.getByRole("button", { name: "Neues Projekt" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(project);
  await page.getByRole("button", { name: "Projekt anlegen" }).click();
  await expect(page).toHaveURL(/\/projekte\/\d+\/einstellungen$/);
  await page.getByRole("switch", { name: /^Software/ }).check();
  await page
    .getByRole("button", { name: "Mitglieder und Module speichern" })
    .click();
  await expect(
    page.getByText("Mitglieder und Module sind gespeichert."),
  ).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Bereiche des Projekts" });
  await tabs.getByRole("link", { name: "Software", exact: true }).click();
  await expect(page.getByText("Noch keine Software verknüpft.")).toBeVisible();
  await page.getByRole("button", { name: "Software verknüpfen" }).click();
  const dialog = page.getByRole("dialog", { name: "Software verknüpfen" });
  await dialog
    .getByLabel(/^Software/)
    .selectOption({ label: `${software} (in Betrieb)` });
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Verknüpfen" }).click();
  await expect(page.getByText("Die Software ist verknüpft.")).toBeVisible();
  await expect(page.getByRole("link", { name: software })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("link", { name: software }).click();
  await page.getByRole("link", { name: "Tickets & Projekte" }).click();
  await expect(page.getByRole("link", { name: project })).toBeVisible();
  await expect(page.getByText(/Noch keine Tickets verknüpft/)).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Software: Nachweis hochladen, außer Betrieb nehmen, Löschen gesperrt bzw. erlaubt", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const name = `Altsystem ${stamp}`;
  await loginAs(page, ["Software.Reader", "Software.Manager"], "Sven Software");
  await page.goto("/bestand/software");
  await page.getByRole("button", { name: "Software hinzufügen" }).click();
  await page.getByLabel(/^Name/).fill(name);
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  await page.getByRole("link", { name: "Nachweise", exact: true }).click();
  await expect(page.getByText("Noch keine Nachweise.")).toBeVisible();
  await page
    .getByLabel(/^PDF, Mail/)
    .setInputFiles("tests/fixtures/drei-seiten.pdf");
  await expect(page.getByLabel(/^Titel/)).toHaveValue("drei-seiten");
  await page.getByLabel(/^Titel/).fill("Lizenzzertifikat");
  await page.getByRole("button", { name: "Hochladen" }).click();
  await expect(
    page.getByText("„Lizenzzertifikat“ ist hochgeladen."),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "Außer Betrieb nehmen" }).click();
  const dialog = page.getByRole("dialog", { name: /außer Betrieb nehmen\?/ });
  await expect(
    dialog.getByText(/Nutzerlisten bleiben 12 Monate/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Außer Betrieb nehmen" }).click();
  await expect(page.getByText(/Außer Betrieb seit/)).toBeVisible();
  await expectNoA11yViolations(page);

  // Ohne Verknüpfungen lässt sich die Software löschen
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Software löschen" }).click();
  const remove = page.getByRole("dialog", { name: `${name} löschen?` });
  await remove.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Software" }),
  ).toBeVisible();
});
