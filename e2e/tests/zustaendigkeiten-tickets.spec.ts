import { expect, test, type Browser } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, loginAs } from "./helpers";

// Zuständigkeiten am Ticket: Vorschlag aus dem Pfad eines Laufwerks, verknüpfen, Zuständige
// sehen, Rücksprung in die Zuständigkeiten mit den verknüpften Tickets.

const HEADERS = { Origin: new URL(BASE_URL).origin };

function slug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "-");
}

/** Bereich mit der Person als Admin; liefert die Bereichs-ID. */
async function areaFor(
  browser: Browser,
  name: string,
  stamp: string,
): Promise<number> {
  const manager = await browser.newContext({ baseURL: BASE_URL });
  const login = await manager.request.post("/auth/test-login", {
    data: {
      oid: slug(`Vera ${stamp}`),
      name: `Vera ${stamp}`,
      roles: ["Tickets.Verwaltung"],
    },
    headers: HEADERS,
    maxRedirects: 0,
  });
  expect(login.status()).toBe(303);
  const area = await manager.request.post("/api/tickets/settings/areas", {
    data: {
      name: `Service ${stamp}`,
      admin: { role: "admin", kind: "person", oid: `test:${slug(name)}`, name },
    },
    headers: HEADERS,
  });
  expect(area.status()).toBe(201);
  const { id } = (await area.json()) as { id: number };
  await manager.close();
  return id;
}

test("Zuständigkeiten am Ticket: Vorschlag aus dem Pfad, verknüpfen, Tickets im Eintrag", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name} ${Date.now() % 100_000_000}`;
  const name = `Ina ${stamp}`;
  const share = `Planung${Date.now() % 100_000_000}${testInfo.project.name}`;
  const areaId = await areaFor(browser, name, stamp);
  await loginAs(
    page,
    ["Tickets.Nutzer", "Bestand.Reader", "Bestand.Editor"],
    name,
  );

  const drive = await page.request.post("/api/responsibilities/drives", {
    data: { name: `Laufwerk ${share}`, path: `\\\\nas-a\\${share}` },
    headers: HEADERS,
  });
  expect(drive.status()).toBe(201);
  const { id: driveId } = (await drive.json()) as { id: number };
  const ticket = await page.request.post("/api/tickets", {
    data: {
      area_id: areaId,
      subject: `Zugriff auf Ordner ${stamp}`,
      reporter_name: "Pia Beispiel",
      reporter_mail: "pia@example.com",
      channel: "phone",
      body: `Bitte Zugriff auf nas-a\\${share}\\Pläne für die neue Kollegin.`,
    },
    headers: HEADERS,
  });
  expect(ticket.status()).toBe(201);
  const { number } = (await ticket.json()) as { number: number };

  await page.goto(`/tickets/${number}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Zugriff auf Ordner",
  );
  const toggle = page.locator("details.ticket-facts-toggle");
  if (
    (await toggle.count()) > 0 &&
    !(await toggle.evaluate((el) => (el as HTMLDetailsElement).open))
  ) {
    await toggle.locator("summary").click();
  }
  const panel = page.getByRole("region", { name: /Laufwerke und Teams/ });
  await expect(
    panel.locator("strong", { hasText: `Laufwerk ${share}` }),
  ).toBeVisible();
  await expect(panel.getByText(/im Ticket \(Pfad\)/)).toBeVisible();
  await expectNoA11yViolations(page);
  await panel.getByRole("button", { name: "Verknüpfen" }).first().click();
  await expect(
    page.getByText("Die Zuständigkeit ist verknüpft."),
  ).toBeVisible();
  await expect(panel.getByText("Noch niemand zuständig")).toBeVisible();
  await expect(panel.getByText("Vorschlag")).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Im Eintrag stehen die verknüpften Tickets
  await panel.getByRole("link", { name: `Laufwerk ${share}` }).click();
  await expect(page).toHaveURL(
    new RegExp(`/bestand/zustaendigkeiten\\?auswahl=${driveId}`),
  );
  const sheet = page.getByRole("dialog", {
    name: "Zuständigkeiten des Eintrags",
  });
  await expect(
    sheet.getByRole("link", {
      name: new RegExp(`#${number} Zugriff auf Ordner`),
    }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Aufräumen
  const removed = await page.request.delete(
    `/api/responsibilities/subjects/${driveId}`,
    { headers: HEADERS },
  );
  expect(removed.status()).toBe(200);
});
