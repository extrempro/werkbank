import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  chooseStatus,
  expectNoA11yViolations,
  expectStatus,
  loginAs,
  confirmDialog,
  chooseView,
  expectSelectionBarBelowList,
} from "./helpers";

const ORIGIN = new URL(BASE_URL).origin;

test("Bearbeiter legen einen Eintrag an, bewerten ihn, fügen Notizen an und schließen ab", async ({
  page,
}, testInfo) => {
  const title = `Neue Funktion ${testInfo.project.name} ${Date.now()}`;

  await loginAs(page, ["Evergreen.Editor"], "Ina Beispiel");
  await page.goto("/m365/neuerungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Nachrichtencenter" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Neuer Eintrag" }).click();
  await page.getByRole("textbox", { name: "Titel" }).fill(title);
  await page.getByLabel("Dienst (optional)").fill("Microsoft Teams");
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Anlegen" }).click();

  await expect(
    page.getByRole("heading", { level: 2, name: title }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/m365\/neuerungen\/\d+$/);
  // Kategorie automatisch aus dem Dienst, im Pfad und im Steckbrief
  await expect(page.getByRole("navigation", { name: "Pfad" })).toContainText(
    "Microsoft 365 › Neuerungen › Teams",
  );
  await expect(page.locator(".ev-topic")).toContainText("Teams (automatisch)");
  const entryUrl = new URL(page.url()).pathname;
  await expect(page.getByText("Noch kein Zeitplan eingetragen.")).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Unsere Bewertung" }),
  ).toHaveAttribute("aria-selected", "true");
  await expectNoA11yViolations(page);

  // Bewertung mit Steckbrief und einer Rollout-Phase
  await page
    .getByLabel("Kurzfassung")
    .fill("Teams fasst Besprechungen zusammen.");
  await page.getByRole("radio", { name: "Noch prüfen" }).check();
  await page
    .getByLabel("Standard nach dem Rollout")
    .selectOption({ label: "Eingeschaltet" });
  await page.getByRole("button", { name: "Phase hinzufügen" }).click();
  await page.getByLabel(/^Phase 1( \*)?$/).fill("Allgemein verfügbar");
  await page
    .getByLabel(/^Beginn( \*)?$/)
    .first()
    .fill("2027-01");
  await page
    .getByLabel(/^Ende( \*)?$/)
    .first()
    .fill("2027-02");
  await page.getByRole("button", { name: "Bewertung speichern" }).click();
  await expect(page.getByText("Gespeichert.")).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Rollout-Phasen" }),
  ).toContainText("Allgemein verfügbar: Jan 2027 bis Feb 2027");
  await expect(
    page.locator(".ev-fact-warn").filter({ hasText: "Eingeschaltet" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Reiter mit der Tastatur wechseln
  await page.getByRole("tab", { name: "Unsere Bewertung" }).focus();
  await page.keyboard.press("End");
  await expect(
    page.getByRole("tab", { name: "Notizen und Verlauf" }),
  ).toBeFocused();
  await expect(page.getByText("Bewertung geändert")).toBeVisible();

  await page.getByLabel(/^Notiz( \*)?$/).fill("Mit der Fachabteilung klären");
  await page.getByRole("button", { name: "Notiz anfügen" }).click();
  await expect(page.getByText("Mit der Fachabteilung klären")).toBeVisible();

  // Kategorie von Hand ändern: steht im Verlauf und im Pfad
  await page.getByRole("button", { name: "Kategorie ändern" }).click();
  // „Ändern“ steht mittig im gewählten Feld, nicht oben angeklebt
  const change = page.getByRole("button", {
    name: "Kategorie ändern: Automatisch",
  });
  const offset = await change.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const field = button.closest(".combo-chosen")!.getBoundingClientRect();
    return Math.abs(box.top + box.height / 2 - (field.top + field.height / 2));
  });
  expect(offset).toBeLessThanOrEqual(1);
  await change.click();
  await page.getByRole("combobox", { name: "Kategorie" }).fill("Copilot");
  await page.getByRole("option", { name: /Copilot & KI/ }).click();
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText("Kategorie gespeichert.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Pfad" })).toContainText(
    "Neuerungen › Copilot & KI",
  );
  await expect(page.getByText("Kategorie geändert")).toBeVisible();
  await expectNoA11yViolations(page);

  // Zurück zur Liste über den Pfad, der Eintrag steht in seiner Kategorie
  await page
    .getByRole("navigation", { name: "Pfad" })
    .getByRole("link", { name: "Neuerungen" })
    .click();
  const copilot = page
    .locator(".ev-topic-group")
    .filter({ has: page.getByRole("heading", { name: /Copilot & KI/ }) });
  await expect(
    copilot.getByRole("link", { name: new RegExp(title) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await copilot.getByRole("link", { name: new RegExp(title) }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: title }),
  ).toBeVisible();

  // Ein zweiter Bearbeiter ergänzt und schließt ab
  await loginAs(page, ["Evergreen.Editor"], "Ole Beispiel");
  await page.goto(entryUrl);
  await page.getByRole("tab", { name: "Notizen und Verlauf" }).click();
  await page.getByLabel(/^Notiz( \*)?$/).fill("Betrifft uns nicht");
  await page.getByRole("button", { name: "Abschließen" }).click();
  await confirmDialog(page, "Abschließen");
  await expect(
    page.getByRole("button", { name: "Wieder öffnen" }),
  ).toBeVisible();
  await expect(page.getByText("Betrifft uns nicht")).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Wieder öffnen" }).click();
  await confirmDialog(page, "Wieder öffnen");
  await expect(
    page.getByRole("button", { name: "Notiz anfügen" }),
  ).toBeVisible();
});

test("Liste: Status wählen und Info-Meldungen ausblenden (gemerkt)", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Reader"], "Lea Beispiel");
  await page.goto("/m365/neuerungen");
  const toggle = page.getByRole("checkbox", {
    name: "Reine Info-Meldungen ausblenden",
  });
  await expect(toggle).toBeChecked();
  await chooseStatus(page, "Status", "Mit Frist");
  await expectStatus(page, "Status", "Mit Frist");
  await toggle.uncheck();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await expectNoA11yViolations(page);
});

test("Leser sehen Einträge ohne Bearbeitung und haben keine Aufgaben", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Editor"], "Ina Beispiel");
  const created = await page.request.post("/api/evergreen/entries", {
    data: { title: `Nur lesen ${Date.now()}` },
    headers: { Origin: ORIGIN },
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).id as number;

  await loginAs(page, ["Evergreen.Reader"], "Lea Beispiel");
  // Alte Adressen führen auf die neue Seite
  await page.goto(`/evergreen/m365/${id}`);
  await expect(page).toHaveURL(new RegExp(`/m365/neuerungen/${id}$`));
  await expect(page.getByText("Noch nicht bewertet.").first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Kategorie ändern" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Bewertung speichern" }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Notizen und Verlauf" }).click();
  await expect(page.getByText("Noch keine Notizen.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Notiz anfügen" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Neuer Eintrag" })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);
  const note = await page.request.post(`/api/evergreen/entries/${id}/notes`, {
    data: { text: "Versuch" },
    headers: { Origin: ORIGIN },
  });
  expect(note.status()).toBe(403);
  const assessed = await page.request.put(
    `/api/evergreen/entries/${id}/assessment`,
    { data: { summary: "Versuch" }, headers: { Origin: ORIGIN } },
  );
  expect(assessed.status()).toBe(403);
  const tasks = (await (await page.request.get("/api/tasks")).json()).tasks as {
    module: string;
  }[];
  expect(tasks.filter((task) => task.module === "Evergreen")).toEqual([]);
});

test("Vorschlag der KI für die Bewertung: nur von Hand übernehmen", async ({
  page,
}) => {
  await loginAs(page, ["Evergreen.Editor"], "Ina Beispiel");
  const created = await page.request.post("/api/evergreen/entries", {
    data: { title: `KI-Bewertung ${Date.now()}` },
    headers: { Origin: ORIGIN },
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).id as number;
  // Ohne KI-Anbieter in der Testumgebung: der Vorschlag kommt aus einer abgefangenen Antwort
  const suggestion = {
    summary: "Teams fasst Besprechungen zusammen.",
    staff_change: "Nach Besprechungen erscheint eine Zusammenfassung.",
    training: "Kurze Info im Intranet genügt.",
    codetermination_hint: "ja",
    codetermination_reason: "Wertet Inhalte von Besprechungen aus.",
    at: "2026-12-01T10:00:00Z",
  };
  await page.route(`**/api/evergreen/entries/${id}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, ai_assessment: suggestion },
    });
  });
  await page.goto(`/m365/neuerungen/${id}`);
  await expect(
    page.getByRole("heading", { name: "Vorschlag der KI" }),
  ).toBeVisible();
  await expect(page.getByLabel(/^Kurzfassung( \*)?$/)).toHaveValue("");
  await expect(page.getByText("Eher mitbestimmungsrelevant")).toBeVisible();
  await expectNoA11yViolations(page);

  await page
    .getByRole("button", { name: "Alle leeren Felder übernehmen" })
    .click();
  await expect(page.getByLabel(/^Kurzfassung( \*)?$/)).toHaveValue(
    suggestion.summary,
  );
  await expect(page.getByLabel(/^Begründung( \*)?$/)).toHaveValue(
    suggestion.codetermination_reason,
  );
  await page.getByRole("button", { name: "Bewertung speichern" }).click();
  await expect(page.getByText("Gespeichert.")).toBeVisible();
  const saved = await (
    await page.request.get(`/api/evergreen/entries/${id}`)
  ).json();
  expect(saved.summary).toBe(suggestion.summary);
  // Die KI setzt die Mitbestimmung nie
  expect(saved.codetermination).toBeNull();
});

test("Ohne Evergreen-Rolle bleibt der Bereich verschlossen", async ({
  page,
}) => {
  await loginAs(page, ["Config.Reader"], "Lea Leser");
  await page.goto("/m365/neuerungen");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  expect((await page.request.get("/api/evergreen/entries")).status()).toBe(403);
});

test("Mehrere Einträge abschließen und exportieren", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  await loginAs(page, ["Evergreen.Editor"], "Ina Beispiel");
  for (const letter of ["A", "B"]) {
    const response = await page.request.post("/api/evergreen/entries", {
      data: { title: `Mehrfach ${letter} ${stamp}` },
      headers: { Origin: ORIGIN },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  await page.goto("/m365/neuerungen");
  await page.getByLabel(/^Suchen( \*)?$/).fill(stamp);
  await expect(
    page.locator(".ev-card", { hasText: `Mehrfach B ${stamp}` }),
  ).toBeVisible();
  await chooseView(page, "Gruppieren", "keine");
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await expect(page.getByText("2 Einträge ausgewählt")).toBeVisible();
  await expectSelectionBarBelowList(page);
  await expectNoA11yViolations(page);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Auswahl exportieren" }).click();
  expect((await download).suggestedFilename()).toBe("evergreen.xlsx");

  await page.getByRole("button", { name: "Abschließen", exact: true }).click();
  await confirmDialog(page, "2 Einträge abschließen", true);
  await expect(page.getByText("2 Einträge abgeschlossen.")).toBeVisible();
  await expect(
    page.locator(".ev-card", { hasText: `Mehrfach B ${stamp}` }),
  ).toHaveCount(0);
});
