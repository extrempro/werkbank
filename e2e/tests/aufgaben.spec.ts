import { expect, test } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, isPhone, loginAs } from "./helpers";

test("Aufgaben: Fenster in der Kopfzeile bzw. Blatt am Handy, gefilterter Link", async ({
  page,
}, testInfo) => {
  const origin = { Origin: new URL(BASE_URL).origin };
  // Eine neue Rückmeldung ergibt für Admins die Aufgabe „Neue Rückmeldung sichten“
  const person = `Aufgabe ${testInfo.project.name} ${Date.now().toString(36)}`;
  await loginAs(page, ["Bestand.Reader"], person);
  await page.goto("/");
  const created = await page.request.post("/api/feedback", {
    data: {
      kind: "idee",
      text: `Idee für die Aufgaben ${Date.now()}`,
      page: "/",
    },
    headers: origin,
  });
  expect(created.ok(), await created.text()).toBe(true);

  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/bestand");
  const phone = isPhone(page);
  const opener = phone
    ? page
        .getByRole("navigation", { name: "Schnellzugriff" })
        .getByRole("button", { name: /^Aufgaben/ })
    : page.getByRole("button", { name: /^Meine Aufgaben/ });
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await opener.click();
  const panel = phone
    ? page.getByRole("dialog", { name: "Meine Aufgaben" })
    : page.getByRole("region", { name: "Meine Aufgaben" });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("heading", { name: "Zum Abarbeiten" }),
  ).toBeVisible();
  await expect(panel.getByText(/^Rückmeldungen · /).first()).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Alle Aufgaben auf der Startseite" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Esc schließt, der Fokus kehrt zum Knopf zurück (am PC und Tablet)
  if (!phone) {
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
  }
  await panel
    // Einzahl („Neue Rückmeldung sichten“) bei genau einer, sonst Mehrzahl
    .getByRole("link", { name: /^Neue Rückmeldung(en)? sichten$/ })
    .click();
  await expect(page).toHaveURL(/\/verwaltung\/rueckmeldungen\?ansicht=neu$/);
  await expect(panel).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 1, name: "Rückmeldungen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});
