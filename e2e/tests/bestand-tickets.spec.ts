import { expect, test, type Browser } from "@playwright/test";
import {
  BASE_URL,
  chooseFilter,
  expectNoA11yViolations,
  loginAs,
  personId,
} from "./helpers";

// IT-Bestand: Tickets an Verleih, Ausgabe und Rückgabe. Ein Verleih braucht eine Person aus
// Entra und lässt sich hier nicht anlegen; geprüft werden Kasten im Ticket, Vorbelegung der
// Maske und Filter der Listen.

const HEADERS = { Origin: new URL(BASE_URL).origin };

/** Bereich mit der Person als Admin und ein Ticket darin; liefert die Ticketnummer. */
async function ticketFor(
  browser: Browser,
  name: string,
  stamp: string,
): Promise<number> {
  const manager = await browser.newContext({ baseURL: BASE_URL });
  const login = await manager.request.post("/auth/test-login", {
    data: {
      oid: personId(`Vera ${stamp}`),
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
      admin: {
        role: "admin",
        kind: "person",
        oid: `test:${personId(name)}`,
        name,
      },
    },
    headers: HEADERS,
  });
  expect(area.status()).toBe(201);
  const { id } = (await area.json()) as { id: number };
  await manager.close();

  const own = await browser.newContext({ baseURL: BASE_URL });
  const ownLogin = await own.request.post("/auth/test-login", {
    data: {
      oid: personId(name),
      name,
      roles: ["Tickets.Nutzer", "Bestand.Editor"],
    },
    headers: HEADERS,
    maxRedirects: 0,
  });
  expect(ownLogin.status()).toBe(303);
  const ticket = await own.request.post("/api/tickets", {
    data: {
      area_id: id,
      subject: `Laptop fürs Homeoffice ${stamp}`,
      reporter_name: "Pia Beispiel",
      reporter_mail: "pia@example.com",
      channel: "phone",
      body: "Ab Montag zwei Wochen.",
    },
    headers: HEADERS,
  });
  expect(ticket.status()).toBe(201);
  const { number } = (await ticket.json()) as { number: number };
  await own.close();
  return number;
}

test("Tickets im IT-Bestand: aus dem Ticket einen Verleih anlegen, Ticket vorbelegt", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name} ${Date.now() % 100_000_000}`;
  const name = `Ina ${stamp}`;
  const number = await ticketFor(browser, name, stamp);
  await loginAs(page, ["Tickets.Nutzer", "Bestand.Editor"], name);

  await page.goto(`/tickets/${number}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Laptop fürs Homeoffice",
  );
  const toggle = page.locator("details.ticket-facts-toggle");
  if (
    (await toggle.count()) > 0 &&
    !(await toggle.evaluate((el) => (el as HTMLDetailsElement).open))
  ) {
    await toggle.locator("summary").click();
  }
  const panel = page.getByRole("region", { name: /Vorgänge im IT-Bestand/ });
  await expect(panel.getByText("Noch kein Vorgang verknüpft.")).toBeVisible();
  await expectNoA11yViolations(page);
  await panel.getByRole("link", { name: "Verleih anlegen" }).click();

  await expect(page).toHaveURL(
    new RegExp(`/bestand/verleih/neu\\?ticket=${number}`),
  );
  await expect(
    page.getByRole("heading", { level: 2, name: "Neuer Verleih" }),
  ).toBeVisible();
  // Das Ticket ist gewählt
  await expect(
    page.getByText(`T-${number} Laptop fürs Homeoffice ${stamp}`),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Zurück geht es ins Ticket, nicht in die Liste
  await page
    .getByRole("link", { name: `Zurück: Ticket T-${number}` })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/tickets/${number}$`));
});

test("Tickets im IT-Bestand: aus dem Ticket einen Eintritt anlegen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name} ${Date.now() % 100_000_000}`;
  const name = `Eva ${stamp}`;
  const number = await ticketFor(browser, name, stamp);
  await loginAs(page, ["Tickets.Nutzer", "Bestand.Editor"], name);
  await page.goto(`/bestand/eintritte?neu=1&ticket=${number}`);
  const day = new Date();
  day.setDate(day.getDate() + 40);
  const firstDay = day.toISOString().slice(0, 10);
  const form = page.getByRole("dialog", { name: "Eintritt anlegen" });
  await expect(form.getByText(new RegExp(`T-${number} Laptop`))).toBeVisible();
  await form.getByLabel(/^Vorname/).fill("Udo");
  await form.getByLabel(/^Nachname/).fill(`Neu ${stamp}`);
  await form.getByLabel(/^Erster Tag/).fill(firstDay);
  await form.getByRole("radio", { name: /Neue Stelle/ }).check();
  await form.getByLabel(/^Bezeichnung der Stelle/).fill(`Empfang ${stamp}`);
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Anlegen" }).click();

  const sheet = page.getByRole("dialog", {
    name: `Eintritt: Udo Neu ${stamp}`,
  });
  await expect(sheet.getByRole("link", { name: `T-${number}` })).toBeVisible();
  await expectNoA11yViolations(page);

  // Am Ticket steht der Vorgang ohne den Namen der Person
  const answer = await page.request.get(
    `/api/inventory/tickets/${number}/processes`,
  );
  const text = await answer.text();
  expect(text).toContain(
    `erster Tag ${firstDay.split("-").reverse().join(".")}`,
  );
  expect(text).not.toContain("Udo");
});

test("Tickets im IT-Bestand: Filter „Ticket“ in Verleih, Ausgabe und Rückgabe", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor", "Tickets.Nutzer"], "Bernd Bestand");
  for (const [path, heading] of [
    ["/bestand/verleih", "Verleih"],
    ["/bestand/ausgaben", "Ausgabe"],
    ["/bestand/rueckgaben", "Rückgabe"],
  ] as const) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
    await chooseFilter(page, "Ticket", "mit Ticket");
    await expect(page.getByText(/in dieser Liste/)).toBeVisible();
    await expectNoA11yViolations(page);
  }
  // Rückgabe starten mit Feld „Ticket“
  await expect(
    page.getByRole("combobox", { name: /^Ticket zur Rückgabe/ }),
  ).toBeVisible();
});
