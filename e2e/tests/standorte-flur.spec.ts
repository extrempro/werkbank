import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import { ownRoom, post } from "./raeume";

/** Stelle im Grundriss (Prozent) auf dem Bildschirm; eingepasst mit 12 px Rand, ohne Bild 4:3 */
async function spot(editor: Locator, x: number, y: number) {
  const stage = await editor.locator(".plan-stage").boundingBox();
  if (!stage) {
    throw new Error("Zeichenfläche fehlt");
  }
  const scale = Math.min((stage.width - 24) / 100, (stage.height - 24) / 75);
  return [
    stage.x + stage.width / 2 + (x - 50) * scale,
    stage.y + stage.height / 2 + (y * 0.75 - 37.5) * scale,
  ] as const;
}

test("Standorte: Flur zeichnen, zu einem T anbauen und im Grundriss sehen", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Bestand.Editor", "Standorte.Admin"], "Bernd Bestand");
  const floor = await ownRoom(page, `Flur ${testInfo.project.name}`, ["1.01"]);
  const desktop = testInfo.project.name === "desktop";
  const tap = async (target: Page, editor: Locator, x: number, y: number) => {
    const [left, top] = await spot(editor, x, y);
    await (desktop
      ? target.mouse.click(left, top)
      : target.touchscreen.tap(left, top));
  };
  const rooms = async () =>
    (
      (await (
        await page.request.get(`/api/inventory/floors/${floor}`)
      ).json()) as {
        rooms: {
          name: string;
          kind: string;
          corners: [number, number][] | null;
        }[];
      }
    ).rooms;

  await page.goto(`/bestand/standorte/etage/${floor}`);
  await page.getByRole("button", { name: "Räume bearbeiten" }).click();
  const editor = page.getByRole("dialog", { name: /^Räume bearbeiten/ });
  await expect(
    editor.getByRole("checkbox", { name: "Rechtwinklig" }),
  ).toBeChecked();
  await editor.getByRole("button", { name: "Rechteck" }).click();
  await tap(page, editor, 5, 50);
  await tap(page, editor, 95, 75);
  await editor
    .getByRole("group", { name: "Art des Raums" })
    .getByRole("button", { name: "Flur" })
    .click();
  await expect(editor.getByLabel(/Nummer oder Name/)).toHaveValue("Flur");
  await expectNoA11yViolations(page);
  await editor.getByRole("button", { name: "Raum anlegen" }).click();
  await expect(page.getByText("Flur ist angelegt.")).toBeVisible();

  // Anbauen ohne Ziehen: zwei Ecken antippen, aus dem geraden Flur wird ein T
  await editor.getByRole("button", { name: "Rechteck anbauen" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await tap(page, editor, 45, 70);
  await tap(page, editor, 55, 95);
  await expect
    .poll(
      async () =>
        (await rooms()).find((room) => room.name === "Flur")?.corners?.length,
    )
    .toBe(8);
  await expect(
    editor.getByRole("button", { name: "Rechteck ausschneiden" }),
  ).toBeVisible();
  await expectControlsApart(page);

  // Ein Loch geht nicht, der Grund steht da, und der Flur bleibt, wie er war
  await editor.getByRole("button", { name: "Rechteck ausschneiden" }).click();
  await tap(page, editor, 20, 58);
  await tap(page, editor, 30, 67);
  await expect(page.getByRole("alert")).toContainText("Loch mitten im Raum");
  expect(
    (await rooms()).find((room) => room.name === "Flur")?.corners,
  ).toHaveLength(8);
  await editor.getByRole("button", { name: "Abbrechen" }).click();
  await editor.getByRole("button", { name: "Fertig" }).click();
  await expect(editor).toHaveCount(0);

  // Ansicht: eigene Farbe, Legende und Abschnitt in der Liste
  const plan = page.getByRole("group", { name: "Grundriss Erdgeschoss" });
  await expect(plan.locator(".plan-room-flur")).toHaveCount(1);
  await expect(page.locator(".plan-kinds")).toContainText("Flur");
  const hallways = page.getByRole("region", { name: /^Flure/ });
  await expectNoA11yViolations(page);
  await hallways.getByRole("button", { name: /^Flur/ }).click();
  await expect(
    page.getByRole("heading", { name: "Flur", exact: true }),
  ).toBeVisible();
});

test("Standorte: Im Flur gibt es keine Racks, andere Abteilungen sehen nur „Flur“ und die Nummer", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Bestand.Editor", "Standorte.Admin"], "Bernd Bestand");
  const floor = await ownRoom(page, `Gang ${testInfo.project.name}`, ["1.01"]);
  await post(page, `/api/inventory/floors/${floor}/rooms`, {
    name: "Flur 2 - Nordseite",
    description: "Kopierer",
    kind: "flur",
    x: 5,
    y: 60,
    w: 90,
    h: 12,
  });

  await loginAs(page, ["Racks.Reader"], "Rita Racks");
  await page.goto(`/bestand/standorte/etage/${floor}`);
  // Ohne Bild gibt es für sie nur die Liste
  const hallways = page.getByRole("region", { name: /^Flure/ });
  await expect(hallways.getByRole("button", { name: /^Flur 2/ })).toBeVisible();
  await expect(page.locator("#inhalt")).not.toContainText("Nordseite");
  await expect(page.locator("#inhalt")).not.toContainText("Kopierer");
  await expectNoA11yViolations(page);
});
