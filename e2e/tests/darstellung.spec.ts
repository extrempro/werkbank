import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";

const ROLES = ["Werkbank.Admin", "Config.Reviewer", "Evergreen.Editor"];

test("Automatisch folgt der Einstellung des Geräts", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await loginAs(page, ROLES, "Dana Dunkel");
  await page.goto("/konto");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dunkel");
  await expect(page.getByRole("radio", { name: "Automatisch" })).toBeChecked();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "hell");
});

test("Dunkel bleibt nach dem Neuladen und ist auf allen Seiten gut lesbar", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await loginAs(page, ROLES, "Dana Dunkel");
  await page.goto("/konto");
  await page.getByRole("radio", { name: "Dunkel" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dunkel");
  await expectNoA11yViolations(page);

  for (const path of [
    "/m365",
    "/m365/aenderungen",
    "/m365/einstellungen",
    "/m365/neuerungen",
    "/audit",
  ]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dunkel");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoA11yViolations(page);
  }

  await page.goto("/konto");
  await page.getByRole("radio", { name: "Hell" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "hell");
});

test("Breiter: mehr Platz für Inhalte, bleibt nach dem Neuladen, über das Kontomenü umschaltbar", async ({
  page,
}, testInfo) => {
  await loginAs(page, ROLES, "Bea Breit");
  await page.goto("/konto");
  await page.getByRole("radio", { name: "Breiter" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-breite", "breiter");
  await expectNoA11yViolations(page);
  await page.goto("/audit");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-breite", "breiter");
  if (testInfo.project.name === "desktop") {
    // Auf großen Bildschirmen bekommt die Seite mehr Breite
    await page.setViewportSize({ width: 1920, height: 1000 });
    const wide = (await page.locator("#inhalt > *").first().boundingBox())!
      .width;
    expect(wide).toBeGreaterThan(1200);
  }
  await expectNoA11yViolations(page);

  // Schnellschalter im Kontomenü
  await page.getByRole("button", { name: /Konto und Einstellungen/ }).click();
  const toggle = page.getByRole("menuitemcheckbox", { name: "Breiter" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-breite",
    "breiter",
  );
});

test("Lesemodus auf Leseseiten: ohne Menü, Esc beendet ihn", async ({
  page,
}) => {
  await loginAs(page, ROLES, "Lea Lese");
  await page.goto("/neuigkeiten");
  await page.getByRole("button", { name: "Lesemodus", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-lesemodus", "an");
  await expect(page.locator(".app-nav")).toBeHidden();
  await expect(page.locator(".mobile-bar")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Lesemodus beenden", exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-lesemodus",
    "an",
  );

  // Im Handbuch genauso; verlässt man die Seite, endet er
  await page.goto("/handbuch/grundlagen/benachrichtigungen");
  await page.getByRole("button", { name: "Lesemodus", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-lesemodus", "an");
  await page.goto("/konto");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-lesemodus",
    "an",
  );
  await expect(
    page.getByRole("button", { name: "Lesemodus", exact: true }),
  ).toHaveCount(0);
});
