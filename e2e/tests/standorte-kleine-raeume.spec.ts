import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";
import { ownRoom, post } from "./raeume";

test("Standorte: kleinen Technikraum über das Fähnchen öffnen und klein einzeichnen", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Bestand.Editor", "Standorte.Admin"], "Bernd Bestand");
  const floor = await ownRoom(page, `Klein ${testInfo.project.name}`, ["1.01"]);
  await post(page, `/api/inventory/floors/${floor}/rooms`, {
    name: "1.02",
    kind: "serverraum",
    x: 70,
    y: 60,
    w: 1.2,
    h: 1.6,
  });
  const desktop = testInfo.project.name === "desktop";

  // Die Nummer passt nicht in den Raum: Fähnchen daneben, ein Klick darauf öffnet und fährt heran
  await page.goto(`/bestand/standorte/etage/${floor}`);
  const plan = page.getByRole("group", { name: "Grundriss Erdgeschoss" });
  const room = plan.getByRole("button", { name: "1.02, Serverraum" });
  const flag = room.locator(".plan-flag");
  await expect(flag).toHaveText("1.02");
  await expect(flag).toBeVisible();
  await expect(plan.locator(".plan-flag")).toHaveCount(1);
  await expectNoA11yViolations(page);
  const before = await room.boundingBox();
  await flag.click();
  await expect(page).toHaveURL(/\/raum\/\d+/);
  const whole = page.getByRole("button", { name: "Ganzen Grundriss zeigen" });
  await expect(whole).toBeEnabled();
  await expect
    .poll(async () => (await room.boundingBox())?.width ?? 0)
    .toBeGreaterThan((before?.width ?? 0) * 3);
  await expectNoA11yViolations(page);
  // Raum schließen: zurück zum ganzen Grundriss
  await page.getByRole("button", { name: "Alle Räume" }).click();
  await expect(whole).toBeDisabled();
  await expect(flag).toBeVisible();

  // Räume bearbeiten: ein kleiner Raum dicht an der Kante eines Nachbarn bleibt, wie er gezeichnet ist
  await page.getByRole("button", { name: "Räume bearbeiten" }).click();
  const editor = page.getByRole("dialog", { name: /^Räume bearbeiten/ });
  await expect(editor.locator(".plan-flag-svg")).toHaveCount(1);
  await editor.getByRole("button", { name: "Rechteck" }).click();
  const stage = await editor.locator(".plan-stage").boundingBox();
  if (!stage) {
    throw new Error("Zeichenfläche fehlt");
  }
  // Der Grundriss ist mit 12 px Rand eingepasst; ohne Bild gilt 4:3. Der Nachbar endet bei 40 %.
  const scale = Math.min((stage.width - 24) / 100, (stage.height - 24) / 75);
  const left = stage.x + stage.width / 2 + (40.3 - 50) * scale;
  const top = stage.y + stage.height / 2 + (25 * 0.75 - 37.5) * scale;
  for (const [x, y] of [
    [left, top],
    [left + 14, top + 12],
  ]) {
    await (desktop ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
  }
  await expect(editor.getByLabel(/Nummer oder Name/)).toHaveValue("1.03");
  // Herangefahren: Der gezeichnete Raum ist jetzt groß genug zum Greifen
  const drawn = editor.locator(".plan-outline-on polygon").first();
  expect((await drawn.boundingBox())?.width ?? 0).toBeGreaterThan(60);
  await editor
    .getByRole("group", { name: "Art des Raums" })
    .getByRole("button", { name: "Etagenverteiler" })
    .click();
  await expectNoA11yViolations(page);
  await editor.getByRole("button", { name: "Raum anlegen" }).click();
  await expect(editor.getByLabel("Raum", { exact: true })).toHaveValue(/\d+/);
  const saved = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: { name: string; w: number; h: number }[] };
  const small = saved.rooms.find((entry) => entry.name === "1.03");
  expect(small?.w).toBeGreaterThan(0.3);
  expect((small?.w ?? 100) * scale).toBeLessThan(30);
  await editor.getByRole("button", { name: "Fertig" }).click();
  await expect(editor).toHaveCount(0);
});
