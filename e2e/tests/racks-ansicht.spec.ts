import { expect, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import {
  cleanUp,
  headers,
  ownRoom,
  post,
  type Named,
  postOwned,
} from "./raeume";
import { test } from "./shared";

// Legt Racks ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

const ALL = [
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
  "Bestand.Reader",
  "Bestand.Editor",
  "Standorte.Admin",
];

/** Raum mit drei Racks (zwei hohe, ein niedriges); liefert seine Nummer */
async function roomWithRacks(page: Page, tag: string) {
  const floor = await ownRoom(page, tag);
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: (Named & Record<string, unknown>)[] };
  const room = detail.rooms[0];
  await page.request.put(`/api/inventory/rooms/${room.id}`, {
    data: { ...room, kind: "serverraum" },
    headers,
  });
  for (const [name, units] of [
    [`A ${tag}`, 42],
    [`B ${tag}`, 42],
    [`C ${tag}`, 12],
  ]) {
    await postOwned(page, "/api/racks/rack", { room_id: room.id, name, units });
  }
  return room.id;
}

const boxOf = async (page: Page, selector: string) =>
  (await page.locator(selector).boundingBox())!;

test("Kopf der Rack-Ansicht: beim Umschalten springt nichts, die Racks beginnen früh", async ({
  page,
}, testInfo) => {
  const tag = testInfo.project.name;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const room = await roomWithRacks(page, tag);
  await page.goto(`/bestand/racks/raum/${room}`);
  const bar = page.locator(".rack-bar");
  await expect(bar).toBeVisible();
  const before = await boxOf(page, ".rack-bar");
  const side = page.getByRole("group", { name: "Ansicht" });
  const sideBefore = (await side.boundingBox())!;
  const heading = (await page
    .getByRole("heading", { level: 1 })
    .boundingBox())!;
  // Kopf und Leiste zusammen: am PC zwei Zeilen; mit wenig Platz hat die Leiste selbst zwei
  expect(before.y + before.height - heading.y).toBeLessThan(
    tag === "desktop" ? 120 : 220,
  );

  await page.getByRole("button", { name: "Kabel", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Gerät" })).toBeVisible();
  expect(await boxOf(page, ".rack-bar")).toEqual(before);
  expect(await side.boundingBox()).toEqual(sideBefore);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(side).toHaveCount(0);
  expect(await boxOf(page, ".rack-bar")).toEqual(before);

  await page.getByRole("link", { name: "Zurück: Racks" }).click();
  await expect(page).toHaveURL(/\/bestand\/racks$/);
  await cleanUp(page, tag);
});

test("Größe der Racks: automatisch, groß, kompakt und Vollbild", async ({
  page,
}, testInfo) => {
  const tag = testInfo.project.name;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const room = await roomWithRacks(page, tag);
  const size = page.getByRole("combobox", { name: "Größe der Racks" });

  if (tag === "handy") {
    // Dort füllt ein Rack ohnehin die Breite
    await page.goto(`/bestand/racks/raum/${room}`);
    await expect(page.locator(".rack-frame").first()).toBeVisible();
    await expect(size).toBeHidden();
    await expect(page.getByRole("button", { name: "Vollbild" })).toBeHidden();
    await cleanUp(page, tag);
    return;
  }

  /** Höhe einer HE: Abstand zweier Zahlen am Rand */
  const line = () =>
    page
      .locator(".rack-units")
      .first()
      .evaluate((units) => {
        const top = (he: number) =>
          units.querySelector(`[data-he="${he}"]`)!.getBoundingClientRect().top;
        return top(1) - top(2);
      });
  if (tag === "desktop") {
    await page.setViewportSize({ width: 2560, height: 1600 });
  }
  await page.goto(`/bestand/racks/raum/${room}`);
  await expect(size).toHaveValue("auto");
  const auto = await line();
  if (tag === "desktop") {
    // Alle 42 HE sind ohne Scrollen zu sehen, und größer als bisher (24 Pixel)
    expect(auto).toBeGreaterThan(28);
    const row = page.locator(".rack-row");
    expect(
      await row.evaluate((item) => item.scrollHeight - item.clientHeight),
    ).toBeLessThanOrEqual(0);
    const bottoms = await page
      .locator(".rack-frame")
      .evaluateAll((frames) =>
        frames.map((frame) => Math.round(frame.getBoundingClientRect().bottom)),
      );
    expect(new Set(bottoms).size).toBe(1);
  }
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await size.selectOption("gross");
  await expect.poll(line).toBeGreaterThan(39);
  await expectNoA11yViolations(page);
  await page.reload();
  await expect(size).toHaveValue("gross");
  await expect.poll(line).toBeGreaterThan(39);

  // Im Vollbild ist alles darum verdeckt; Esc führt zurück zum Knopf
  const full = page.getByRole("button", { name: "Vollbild" });
  await full.click();
  const stage = page.getByRole("dialog", { name: /^Racks in / });
  await expect(stage).toBeVisible();
  await expect
    .poll(async () => (await stage.boundingBox())?.width)
    .toBe(page.viewportSize()!.width);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await expect(full).toBeFocused();

  await size.selectOption("kompakt");
  await expect.poll(line).toBeLessThan(auto + 1);
  await expectNoA11yViolations(page);
  await cleanUp(page, tag);
});
