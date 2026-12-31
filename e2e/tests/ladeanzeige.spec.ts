import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";

const ROLES = ["Racks.Reader", "Netz.Reader"];

test("Eine Seite zeigt beim Laden die gemeinsame Ladeanzeige", async ({
  page,
}) => {
  await loginAs(page, ROLES);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Die Antwort zurückhalten, damit das Laden zu sehen bleibt
  await page.route("**/api/racks/geraete", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/bestand/racks/geraete");
  const loading = page.locator("main .loading-page");
  await expect(loading).toHaveRole("status");
  await expect(loading).toHaveText("Wird geladen …");
  // Erst nach einem Moment sichtbar, dann ganz
  await expect(loading).toHaveCSS("opacity", "1");
  await expectNoA11yViolations(page);

  release();
  await expect(loading).toHaveCount(0);
});

test("Bei „Bewegung reduzieren“ steht die Ladeanzeige still", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await loginAs(page, ROLES);
  await page.route("**/api/racks/geraete", () => {});
  await page.goto("/bestand/racks/geraete");
  const loading = page.locator("main .loading-page");
  await expect(loading).toBeVisible();
  const running = await loading.evaluate(
    (node) => node.getAnimations({ subtree: true }).length,
  );
  expect(running).toBe(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
