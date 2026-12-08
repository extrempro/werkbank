import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, loginAs } from "./helpers";

// Tickets: Assistent „Neuen Bereich anlegen“ mit Befehlen für Exchange Online und
// „Verbindung prüfen“ (in der Testumgebung erreicht die Werkbank jedes Postfach).

const HEADERS = { Origin: new URL(BASE_URL).origin };

test("Tickets: neuen Bereich mit dem Assistenten anlegen", async ({
  page,
}, testInfo) => {
  // Viele Bereiche aus den übrigen Ticket-Tests machen die Seite „Bereiche verwalten“ lang;
  // die axe-Prüfung braucht dann länger als die üblichen 30 Sekunden
  test.slow();
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const group = randomUUID();
  const name = `Assistent ${stamp}`;
  const mailbox = `assistent-${stamp}@example.com`.toLowerCase();

  await loginAs(page, ["Tickets.Verwaltung"], `Vera ${stamp}`);
  // Gruppe für die Testquelle und Name der Gruppe der Ticket-Postfächer
  const member = await page.request.post("/api/tickets/test/membership", {
    data: {
      group_oid: group,
      oid: `test:mia-${stamp}`,
      name: "Mia",
      member: true,
    },
    headers: HEADERS,
  });
  expect(member.ok()).toBe(true);
  const saved = await page.request.put("/api/tickets/settings/mailbox-setup", {
    data: { group: "Ticket-Postfaecher" },
    headers: HEADERS,
  });
  expect(saved.ok()).toBe(true);

  await page.goto("/tickets/einstellungen/bereiche");
  await expect(
    page.getByRole("region", { name: "Postfächer für Tickets" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Neuen Bereich anlegen" }).click();
  const wizard = page.getByRole("region", { name: "Neuen Bereich anlegen" });
  await expect(
    wizard
      .getByRole("list", { name: "Schritte" })
      .locator('[aria-current="step"]'),
  ).toContainText("Bereich");
  await expectNoA11yViolations(page);

  await wizard.getByRole("textbox", { name: /Name/ }).fill(name);
  await wizard.getByRole("button", { name: "Weiter" }).click();

  await wizard.getByRole("textbox", { name: /Postfach/ }).fill(mailbox);
  await expect(
    wizard.getByText(/ließ sich gerade nicht prüfen|gibt es in Entra nicht/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await wizard.getByRole("button", { name: "Weiter" }).click();

  await wizard.getByRole("searchbox").first().fill(group.slice(0, 13));
  await wizard.getByRole("button", { name: group }).click();
  await wizard.getByRole("button", { name: "Weiter" }).click();

  const script = wizard.getByLabel("Befehle für Exchange Online");
  await expect(script).toContainText(
    `Add-DistributionGroupMember -Identity 'Ticket-Postfaecher' -Member '${mailbox}'`,
  );
  await expect(script).toContainText("Test-ServicePrincipalAuthorization");
  await expectNoA11yViolations(page);
  await wizard.getByRole("button", { name: "Weiter" }).click();

  await expect(wizard.getByText(mailbox)).toBeVisible();
  await wizard.getByRole("button", { name: "Bereich anlegen" }).click();
  await expect(
    page.getByText(`Der Bereich „${name}“ wurde angelegt.`),
  ).toBeVisible();
  await wizard.getByRole("button", { name: "Verbindung prüfen" }).click();
  await expect(
    wizard.getByText(/Bereit: Die Werkbank erreicht das Postfach/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await wizard.getByRole("button", { name: "Fertig" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: name }),
  ).toBeVisible();

  // Im Bereich unter „Allgemein“: Befehle erneut anzeigen
  const panel = page
    .getByRole("region")
    .filter({ has: page.getByRole("heading", { level: 2, name }) });
  await panel.getByRole("button", { name: "Befehle anzeigen" }).click();
  await expect(panel.getByLabel("Befehle für Exchange Online")).toContainText(
    mailbox,
  );
});
