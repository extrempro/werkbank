import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, isPhone, loginAs } from "./helpers";

test("Startseite: Braucht dich, Neuigkeiten und „Was ist passiert?“", async ({
  page,
}, testInfo) => {
  // Eigene Person je Gerät und Versuch: Zeitraum und letzter Besuch gelten für das Konto
  await loginAs(
    page,
    ["Budget.Manager"],
    `Paula Passiert ${testInfo.project.name} ${testInfo.retry}`,
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 2, name: /^Braucht dich/ }).first(),
  ).toBeVisible();
  const since = page.getByRole("region", { name: /^Neu seit/ });
  await expect(since.getByText(/Nichts Neues\.|zur Info/)).toBeVisible();
  // Der Weg zu „Was ist passiert?“ steht im Kasten; mit Einträgen nennt er ihre Zahl
  const all = since.getByRole("link", {
    name: /^(Was ist passiert\?|Alle \d+ ansehen)$/,
  });
  await expect(all).toHaveAttribute("href", "/was-ist-passiert");
  await expectNoA11yViolations(page);

  await all.click();
  await expect(page).toHaveURL(/\/was-ist-passiert$/);
  await expect(
    page.getByRole("heading", { level: 1, name: /Was ist passiert\?/ }),
  ).toBeVisible();
  for (const name of [/^Braucht dich/, /^Wichtig/, /^Zur Info/]) {
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
  }
  await expectNoA11yViolations(page);

  // Zeitraum wählen: bleibt nach dem Neuladen (gespeichert für das Konto)
  const saved = page.waitForResponse((r) =>
    r.url().includes("/api/catchup/period"),
  );
  if (isPhone(page)) {
    await page.getByRole("combobox", { name: "Zeitraum" }).selectOption("7d");
  } else {
    await page.getByRole("button", { name: "7 Tage" }).click();
    await expect(page.getByRole("button", { name: "7 Tage" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
  await expect(page.getByText(/^Seit .* · \d+ Neuigkeit/)).toBeVisible();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  if (isPhone(page)) {
    await expect(page.getByRole("combobox", { name: "Zeitraum" })).toHaveValue(
      "7d",
    );
  } else {
    await expect(page.getByRole("button", { name: "7 Tage" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }

  await page.getByRole("button", { name: "Alles gesehen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Alles gesehen." }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});
