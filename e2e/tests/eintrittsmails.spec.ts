import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectNoA11yViolations,
  loginAs,
  personId,
  pickChoice,
} from "./helpers";

// Mails für Eintritte: Arbeitsbereich wählen, Doku-Seite freigeben, in die Vorlage aufnehmen,
// Vorschau im Eintritt. Verschickt wird hier nichts, der erste Tag liegt in der Zukunft.

const HEADERS = { Origin: new URL(BASE_URL).origin };
const NAME = "Mara Mailtext";
const ROLES = ["Bestand.Editor", "Doku.Nutzer", "Doku.Admin"];

async function post(page: Page, url: string, data: unknown) {
  const answer = await page.request.post(url, { data, headers: HEADERS });
  expect(answer.ok(), await answer.text()).toBeTruthy();
  return answer.json();
}

const text = (value: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
});

/** Arbeitsbereich mit einer Seite, noch nicht für Mails gewählt. */
async function writePage(page: Page, stamp: string, value: string) {
  const space = await post(page, "/api/doku/admin/spaces", {
    name: `Anleitungen ${stamp}`,
    description: "",
    archived: false,
    members: [{ oid: `test:${personId(NAME)}`, name: NAME, role: "manage" }],
  });
  const created = await post(page, "/api/doku/pages", {
    space_id: space.id,
    parent_id: null,
    title: `VPN ${stamp}`,
  });
  await change(page, created.id, `VPN ${stamp}`, value);
  return { space: space.name as string, id: created.id as string };
}

async function change(page: Page, id: string, title: string, value: string) {
  const now = await (await page.request.get(`/api/doku/pages/${id}`)).json();
  const saved = await page.request.put(`/api/doku/pages/${id}`, {
    data: { title, content: text(value), revision: now.revision },
    headers: HEADERS,
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
}

const frame = (page: Page) =>
  page.frameLocator('iframe[title^="Vorschau der Mail"]');

test("Seite freigeben, in die Vorlage aufnehmen und im Eintritt ansehen", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const stamp = `${info.project.name}-${Date.now()}`;
  const title = `VPN ${stamp}`;
  await loginAs(page, ROLES, NAME);
  const doc = await writePage(page, stamp, "Hallo {Vorname}, öffne das VPN.");

  // Quelle wählen
  await page.goto("/bestand/eintrittsmails");
  await expect(
    page.getByRole("heading", { level: 1, name: "Mails für Eintritte" }),
  ).toBeVisible();
  await pickChoice(
    page.locator("main"),
    "Arbeitsbereich der Dokumentation",
    doc.space,
  );
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Gespeichert.")).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Seiten für Mails" }),
  ).toContainText("nicht freigegeben");
  await expectNoA11yViolations(page);

  // Freigeben an der Seite: Das Fenster zeigt die Mail mit gefülltem Platzhalter
  await page.goto(`/doku/seite/${doc.id}`);
  await page.getByRole("button", { name: "Für Mails freigeben" }).click();
  const approve = page.getByRole("dialog", { name: "Für Mails freigeben" });
  await expect(approve).toContainText("noch nie freigegeben");
  await expect(
    frame(page).getByText("Hallo Mika, öffne das VPN."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await approve.getByRole("button", { name: "Freigeben" }).click();
  await expect(approve).toHaveCount(0);
  await expect(page.getByText(/Für Mails freigegeben am/)).toBeVisible();

  // Eigene Vorlage, damit die anderen Tests die mitgelieferten unverändert finden
  const { templates } = await (
    await page.request.get("/api/inventory/entry-templates")
  ).json();
  const name = `Mail ${stamp}`;
  const template = await post(page, "/api/inventory/entry-templates", {
    name,
    steps: templates[0].steps,
  });
  await page.goto("/bestand/eintrittsvorlagen");
  await page.getByRole("button", { name: `Mail einrichten: ${name}` }).click();
  const mail = page.getByRole("dialog", { name: /Mail am ersten Tag/ });
  await mail.getByRole("checkbox").check();
  await mail.getByRole("combobox", { name: /Seite aufnehmen/ }).fill("VPN");
  await page.getByRole("option", { name: title }).click();
  await expect(
    frame(page).getByText("Hallo Mika, öffne das VPN."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await mail
    .getByRole("listitem")
    .filter({ hasText: title })
    .getByRole("button", { name: "Als PDF im Anhang" })
    .click();
  await expect(mail.locator(".mail-head")).toContainText(".pdf");
  await mail.getByRole("button", { name: "Speichern" }).click();
  await expect(mail).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: `Mail bearbeiten: ${name}` }),
  ).toBeVisible();

  // Weiterschreiben ändert keine Mail, die Seite sagt es
  await change(page, doc.id, title, "Hallo {Vorname}, neuer Text.");
  await page.goto(`/doku/seite/${doc.id}`);
  await page.getByRole("button", { name: "Änderungen prüfen" }).click();
  await expect(approve.locator(".mail-changes")).toContainText("neuer Text");
  await approve.getByRole("button", { name: "Abbrechen" }).click();

  // Ein neuer Eintritt: Die Mail wartet auf das Konto, die Vorschau zeigt seinen Namen
  const day = new Date(Date.now() + 40 * 86_400_000);
  const entry = await post(page, "/api/inventory/entries", {
    first_name: "Ina",
    last_name: `Mail ${stamp}`,
    first_day: day.toISOString().slice(0, 10),
    lead: null,
    template_id: template.id,
    skip: [],
    position_id: null,
    new_position: { name: `Empfang ${stamp}`, department_id: null },
    confirm_duplicate: false,
  });
  await page.goto(`/bestand/eintritte?auswahl=${entry.id}`);
  const sheet = page.getByRole("dialog", { name: /Eintritt: Ina/ });
  await expect(
    sheet.getByText("wartet auf das Konto", { exact: true }),
  ).toBeVisible();
  await sheet.getByRole("button", { name: "Vorschau" }).click();
  await expect(frame(page).getByText("Hallo Ina,")).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Schließen", exact: true }).click();
  const early = await page.request.post(
    `/api/inventory/entry-mails/entries/${entry.id}/send`,
    { data: {}, headers: HEADERS },
  );
  expect(early.status()).toBe(409);

  // Zurückziehen: Danach fehlt die Seite
  await page.goto(`/doku/seite/${doc.id}`);
  await page.getByRole("button", { name: "Freigabe zurückziehen" }).click();
  await confirmDialog(page, "Zurückziehen");
  await expect(page.getByText(/Nicht für Mails freigegeben/)).toBeVisible();
});

test("Rechte: ohne Bestand.Editor weder Einstellungen noch Freigabe", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Reader", "Doku.Nutzer"], "Lea Lesend");
  for (const url of ["settings", "templates/1"]) {
    const answer = await page.request.get(`/api/inventory/entry-mails/${url}`);
    expect(answer.status(), url).toBe(403);
  }
});
