import { expect, test } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, loginAs } from "./helpers";

const ORIGIN = new URL(BASE_URL).origin;
const ROLES = ["Werkbank.Admin", "Config.Reviewer", "Tickets.Nutzer"];
const THEMES = [
  ["Petrol", "petrol"],
  ["Graphit", "graphit"],
  ["Aubergine", "aubergine"],
  ["Hoher Kontrast", "kontrast"],
] as const;

async function resetThemes(page: import("@playwright/test").Page) {
  const response = await page.request.put("/api/admin/branding/themes", {
    data: { default: "werkbank", choice: true },
    headers: { Origin: ORIGIN },
  });
  expect(response.status(), await response.text()).toBe(200);
  await page.request.put("/api/me/color-theme", {
    data: { color_theme: null },
    headers: { Origin: ORIGIN },
  });
}

test.describe.configure({ mode: "serial" });

test("Jedes Farbtheme ist hell und dunkel gut lesbar", async ({
  page,
}, testInfo) => {
  // Die Farben hängen nicht von der Bildschirmgröße ab: nur am PC, dafür jede Kombination
  test.skip(testInfo.project.name !== "desktop", "nur am PC");
  test.setTimeout(300_000);
  await loginAs(page, ROLES, "Fara Farben");
  await resetThemes(page);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [label, value] of THEMES) {
      await page.goto("/konto");
      await page.getByRole("radio", { name: new RegExp(`^${label}`) }).check();
      await expect(
        page.getByRole("status").filter({ hasText: "Gespeichert" }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-farben", value);
      await expectNoA11yViolations(page);
      for (const path of ["/m365", "/audit"]) {
        await page.goto(path);
        await expect(page.locator("html")).toHaveAttribute(
          "data-farben",
          value,
        );
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expectNoA11yViolations(page);
      }
    }
  }
  // Gilt für das Konto: nach dem Neuladen und ohne gemerkten Stand im Browser
  await page.evaluate(() => window.localStorage.removeItem("werkbank-farben"));
  await page.goto("/konto");
  await expect(page.locator("html")).toHaveAttribute("data-farben", "kontrast");
  await page.getByRole("radio", { name: /^Werkbank/ }).check();
  await expect(page.locator("html")).not.toHaveAttribute("data-farben", /.+/);
});

test("Die Verwaltung legt den Standard fest und kann die Wahl abschalten", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await loginAs(page, ROLES, "Fara Farben");
  await resetThemes(page);
  await page.goto("/verwaltung");
  const standard = page.getByLabel("Standard für alle");
  await standard.selectOption("graphit");
  await page
    .getByRole("checkbox", {
      name: "Jede Person darf ihr Farbtheme selbst wählen",
    })
    .uncheck();
  await page.getByRole("button", { name: "Farbthemes speichern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Farbthemes sind gespeichert" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-farben", "graphit");
  await expectNoA11yViolations(page);

  await page.goto("/konto");
  await expect(
    page.getByText(
      /Die Verwaltung hat die Auswahl der Farben für alle festgelegt/,
    ),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Petrol/ })).toHaveCount(0);
  const refused = await page.request.put("/api/me/color-theme", {
    data: { color_theme: "petrol" },
    headers: { Origin: ORIGIN },
  });
  expect(refused.status()).toBe(409);
  await resetThemes(page);
});
