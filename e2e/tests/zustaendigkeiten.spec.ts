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

  // Neues Laufwerk im Fenster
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
    name: `Zuständigkeiten für ${name}`,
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
  const actions = sheet.getByRole("button", {
    name: "Aktionen für Ina Beispiel",
  });
  await actions.click();
  await sheet.getByRole("menuitem", { name: "Rolle ändern" }).click();
  const change = page.getByRole("dialog", { name: "Rolle von Ina Beispiel" });
  await change.getByLabel(/^Rolle/).selectOption({ label: "Vertretung" });
  await expectNoA11yViolations(page);
  await change.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page.getByText("Die Rolle von Ina Beispiel ist geändert."),
  ).toBeVisible();
  await expect(sheet.getByText(/fehlt: gibt Zugriffe frei/)).toBeVisible();

  // Austragen mit Bestätigung
  await actions.click();
  await sheet.getByRole("menuitem", { name: "Austragen" }).click();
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
  await expect(row).toHaveCount(0);
  // Ohne Einträge anderer Tests ist die Liste danach ganz leer
  await expect(
    page.getByText(
      /^(Kein Eintrag passt zu Suche und Filter\.|Es ist noch keine Software, )/,
    ),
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
    .getByRole("dialog", { name: "Rolle anlegen" })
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

test("Zuständigkeiten: Team aus Entra eintragen, Besitzer sehen, austragen", async ({
  page,
}, testInfo) => {
  const origin = { Origin: new URL(BASE_URL).origin };
  // Je Gerät ein anderes der nachgestellten Teams, damit parallele Läufe sich nicht stören
  const teams: Record<string, { name: string; owner: string; hint: boolean }> =
    {
      desktop: { name: "Team Projekt Neubau", owner: "Max Kurz", hint: false },
      tablet: { name: "Team Empfang", owner: "Kai Weber", hint: true },
      handy: { name: "Team Ausbildung", owner: "", hint: true },
    };
  const wanted = teams[testInfo.project.name] ?? teams.desktop!;
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  await page.goto("/bestand/zustaendigkeiten");
  // Reste eines früheren Laufs austragen
  const listing = (await (
    await page.request.get("/api/responsibilities")
  ).json()) as {
    items: { id: number; kind: string; title: string }[];
  };
  for (const item of listing.items) {
    if (item.kind === "team" && item.title === wanted.name) {
      await page.request.delete(`/api/responsibilities/subjects/${item.id}`, {
        headers: origin,
      });
    }
  }
  await page.reload();
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Team eintragen" }).click();
  const create = page.getByRole("dialog", { name: "Team eintragen" });
  await create
    .getByRole("combobox", { name: /Team/ })
    .fill(wanted.name.slice(5, 10));
  await create.getByRole("option", { name: new RegExp(wanted.name) }).click();
  await expectNoA11yViolations(page);
  await create.getByRole("button", { name: "Team eintragen" }).click();
  await expect(page.getByText(`${wanted.name} ist eingetragen.`)).toBeVisible();
  const sheet = page.getByRole("dialog", {
    name: `Zuständigkeiten für ${wanted.name}`,
  });
  await expect(
    sheet.getByRole("heading", { name: /Besitzer aus Entra/ }),
  ).toBeVisible();
  if (wanted.owner) {
    await expect(sheet.getByText(wanted.owner, { exact: true })).toBeVisible();
  }
  if (wanted.hint) {
    await expect(sheet.getByText(/kein aktiver Besitzer/)).toBeVisible();
  }
  await sheet.getByRole("button", { name: "Jetzt abgleichen" }).click();
  await expect(
    page.getByText(`Die Besitzer von ${wanted.name} sind abgeglichen.`),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // In der Liste mit Filter „Teams“
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox", { name: "Suchen" }).fill(wanted.name);
  const row = page.getByRole("row").filter({ hasText: wanted.name });
  await expect(row).toBeVisible();
  if (wanted.owner) {
    await expect(row.getByText("Besitzer · Entra").first()).toBeVisible();
  }

  // Austragen
  await row.getByRole("button", { name: wanted.name }).click();
  await sheet.getByRole("button", { name: "Team austragen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Austragen" })
    .click();
  await expect(page.getByText(`${wanted.name} ist ausgetragen.`)).toBeVisible();
});

test("Zuständigkeiten: Stelle eintragen, Person aus der Stelle, Stelle löschen gesperrt", async ({
  page,
}, testInfo) => {
  const origin = { Origin: new URL(BASE_URL).origin };
  const stamp = `${testInfo.project.name} ${Date.now().toString(36)}`;
  const name = `Ablage ${stamp}`;
  const job = `Sachgebiet ${stamp}`;
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  const position = await page.request.post("/api/inventory/positions", {
    data: { name: job, person_text: "Pia Beispiel" },
    headers: origin,
  });
  expect(position.status(), await position.text()).toBe(201);
  const stelle = (await position.json()) as { id: number; number: string };
  const created = await page.request.post("/api/responsibilities/drives", {
    data: { name, path: "" },
    headers: origin,
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: number }).id;

  await page.goto(`/bestand/zustaendigkeiten?auswahl=${id}`);
  const sheet = page.getByRole("dialog", {
    name: `Zuständigkeiten für ${name}`,
  });
  await expect(sheet.getByRole("heading", { name })).toBeVisible();
  // Vorgabe ist die Stelle
  await sheet.getByRole("button", { name: "Zuständige eintragen" }).click();
  const form = page.getByRole("dialog", { name: "Zuständige eintragen" });
  await expect(form.getByRole("radio", { name: /^Stelle/ })).toBeChecked();
  await form.getByRole("combobox", { name: /^Stelle/ }).fill(job);
  await form.getByRole("option", { name: new RegExp(job) }).click();
  await form.getByLabel(/^Rolle/).selectOption({ label: "gibt Zugriffe frei" });
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Eintragen" }).click();
  await expect(
    page.getByText(
      `Stelle ${stelle.number} ${job} ist als „gibt Zugriffe frei“ eingetragen.`,
    ),
  ).toBeVisible();
  await expect(sheet.getByText("Pia Beispiel", { exact: true })).toBeVisible();
  await expect(
    sheet.getByRole("link", { name: `Stelle ${stelle.number} ${job}` }),
  ).toBeVisible();
  await expect(sheet.getByText(/fehlt: gibt Zugriffe frei/)).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Auf der Seite der Stelle steht, wofür sie zuständig ist
  await page.goto(`/bestand/stellen/${stelle.id}`);
  const duties = page.getByRole("region", { name: /^Zuständig für/ });
  await expect(duties.getByText("gibt Zugriffe frei")).toBeVisible();
  await expectNoA11yViolations(page);
  await duties.getByRole("link", { name }).click();
  await expect(sheet.getByRole("heading", { name })).toBeVisible();

  // Wird die Stelle frei, steht der Hinweis da
  const freed = await page.request.put(
    `/api/inventory/positions/${stelle.id}`,
    {
      data: { name: job, person_text: "" },
      headers: origin,
    },
  );
  expect(freed.ok(), await freed.text()).toBe(true);
  await page.goto(`/bestand/zustaendigkeiten?auswahl=${id}`);
  await expect(sheet.getByText("Niemand auf der Stelle")).toBeVisible();
  await expect(
    sheet.getByText(`Stelle unbesetzt: ${stelle.number} ${job}`),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Die Stelle lässt sich nicht löschen, solange sie eingetragen ist
  const blocked = await page.request.delete(
    `/api/inventory/positions/${stelle.id}`,
    {
      headers: origin,
    },
  );
  expect(blocked.status()).toBe(409);

  // Aufräumen
  await page.request.delete(`/api/responsibilities/subjects/${id}`, {
    headers: origin,
  });
  await page.request.delete(`/api/inventory/positions/${stelle.id}`, {
    headers: origin,
  });
});
