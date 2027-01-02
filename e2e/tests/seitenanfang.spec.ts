import { expect, type Page } from "@playwright/test";
import { loginAs } from "./helpers";
import { cleanUp, ownRoom, postDevice, type Named } from "./raeume";
import { test } from "./shared";

// Legt Geräte ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

const scrolled = (page: Page) =>
  page.evaluate(() => Math.round(window.scrollY));

test("Andere Seite beginnt oben, „Zurück“ führt an die alte Stelle", async ({
  page,
}, testInfo) => {
  const tag = `oben-${testInfo.project.name}`;
  await loginAs(
    page,
    [
      "Racks.Reader",
      "Racks.Editor",
      "Racks.Admin",
      "Bestand.Reader",
      "Bestand.Editor",
      "Standorte.Admin",
    ],
    "Rita Rack",
  );
  await cleanUp(page, tag);
  await ownRoom(page, tag);
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const model = models.find((entry) => entry.name.startsWith("Switch"))!.id;
  for (let number = 10; number < 22; number += 1) {
    await postDevice(page, { name: `sw-${number}-${tag}`, model_id: model });
  }

  // Niedriges Fenster: Liste und Gerät sind beide länger als der Bildschirm
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: 420,
  });
  const name = `sw-20-${tag}`;
  const link = page.getByRole("link", { name, exact: true });
  const title = page.getByRole("heading", { level: 1, name });
  await page.goto("/bestand/racks/geraete");
  await link.evaluate((row) => row.scrollIntoView({ block: "center" }));
  const place = await scrolled(page);
  expect(place).toBeGreaterThan(300);

  await link.click();
  await expect(title).toBeVisible();
  await expect(page.locator(".port-tile").first()).toBeAttached();
  expect(await scrolled(page)).toBe(0);

  await page.getByRole("link", { name: "Zurück: Infrastruktur" }).click();
  await expect(link).toBeInViewport();
  await expect.poll(() => scrolled(page)).toBe(place);

  await link.click();
  await expect(title).toBeVisible();
  await expect.poll(() => scrolled(page)).toBe(0);
  await page.goBack();
  await expect(link).toBeInViewport();
  await expect.poll(() => scrolled(page)).toBe(place);
  await cleanUp(page, tag);
});
