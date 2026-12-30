import { expect } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import { cleanUp, headers, type Named } from "./raeume";
import { test } from "./shared";

// Legt ein Gerät ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

test("Anschlüsse ordnen: Pfeile, Ziehen, bleibt nach dem Neuladen", async ({
  page,
}, testInfo) => {
  const tag = `folge-${testInfo.project.name}`;
  await loginAs(
    page,
    ["Racks.Reader", "Racks.Editor", "Racks.Admin"],
    "Rita Rack",
  );
  await cleanUp(page, tag);
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const made = await page.request.post("/api/racks/geraete", {
    headers,
    data: {
      name: `switch-${tag}`,
      model_id: models.find((entry) => entry.name === "Switch, 48 Ports")!.id,
    },
  });
  expect(made.ok()).toBe(true);
  const { id } = (await made.json()) as { id: number };
  await page.goto(`/bestand/racks/geraete/${id}`);
  const ports = page.getByRole("dialog");
  const names = ports.getByLabel("Bezeichnung");
  await page.getByRole("button", { name: "Anschlüsse ändern" }).click();
  await expect(names.first()).toHaveValue("");
  await ports.getByRole("button", { name: "Anschlüsse 2 nach oben" }).focus();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Enter");
  await expect(names.first()).toHaveValue("SFP");
  await expect(
    ports.getByRole("button", { name: "Anschlüsse 1 nach unten" }),
  ).toBeFocused();
  await ports.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(ports).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Anschlüsse ändern" }).click();
  await expect(names.first()).toHaveValue("SFP");
  // Zurück: am PC durch Ziehen, sonst mit dem Pfeil
  if (testInfo.project.name === "desktop") {
    // hover wartet, bis das Fenster steht
    await ports.locator(".rack-grip").nth(0).hover();
    const from = (await ports.locator(".rack-grip").nth(0).boundingBox())!;
    const to = (await ports.locator(".port-row").nth(1).boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(from.x + 10, to.y + to.height * 0.7, { steps: 8 });
    await page.mouse.up();
  } else {
    await ports
      .getByRole("button", { name: "Anschlüsse 1 nach unten" })
      .click();
  }
  await expect(names.first()).toHaveValue("");
  await ports.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(ports).toHaveCount(0);
  await cleanUp(page, tag);
});
