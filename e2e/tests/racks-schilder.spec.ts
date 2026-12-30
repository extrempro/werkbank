import { expect, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  isPhone,
  loginAs,
} from "./helpers";
import {
  cleanUp,
  headers,
  ownRoom,
  type Named,
  postDevice,
  postOwned,
} from "./raeume";
import { test } from "./shared";

// Legt Racks und Geräte ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

const ROLES = [
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
  "Bestand.Reader",
  "Bestand.Editor",
  "Standorte.Admin",
];

async function send(
  page: Page,
  method: "post" | "put",
  path: string,
  data: unknown,
): Promise<{ id: number }> {
  const response = await page.request[method](path, { headers, data });
  expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as { id: number };
}

/** Eigene Modelle wieder entfernen, damit sie anderen Tests nicht als gleich gebaut auffallen */
async function removeModels(page: Page, tag: string) {
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  for (const model of models.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/racks/modelle/${model.id}`, { headers });
  }
}

/** Serverraum mit einem Rack und Patchfeldern aus Kupfer, LWL, beidem und ohne Anschlüsse */
async function roomWithPanels(page: Page, tag: string) {
  const floor = await ownRoom(page, tag);
  const { rooms } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: (Named & Record<string, unknown>)[] };
  await send(page, "put", `/api/inventory/rooms/${rooms[0].id}`, {
    ...rooms[0],
    kind: "serverraum",
  });
  const rack = await postOwned(page, "/api/racks/rack", {
    room_id: rooms[0].id,
    name: `R ${tag}`,
    units: 12,
  });
  const ports = (kind: string, count: number) => ({
    kind,
    prefix: kind === "lwl" ? "F" : "",
    count,
    side: "vorn",
    rows: 1,
  });
  const panels: [string, unknown[]][] = [
    ["leer", []],
    ["beides", [ports("kupfer", 12), ports("lwl", 6)]],
    ["lwl", [ports("lwl", 12)]],
    ["kupfer", [ports("kupfer", 24)]],
  ];
  for (const [at, [name, groups]] of panels.entries()) {
    await postDevice(page, {
      name: `haus-a-raum-01-${tag}-${name}`,
      new_model: {
        name: `Modell ${tag} ${name}`,
        kind: "patchfeld",
        units: 1,
        ports: groups,
      },
      place: { rack_id: rack.id, unit: at + 4, side: "vorn" },
    });
  }
  return rooms[0].id;
}

test("Patchfelder zeigen Kupfer oder LWL, lange Namen behalten ihr Ende, „Namen“ blendet sie aus", async ({
  page,
}, testInfo) => {
  const tag = `schild-${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, tag);
  await removeModels(page, tag);
  const room = await roomWithPanels(page, tag);
  await page.goto(`/bestand/racks/raum/${room}`);

  const panel = (name: string) =>
    page.getByRole("link", {
      name: new RegExp(`haus-a-raum-01-${tag}-${name}`),
    });
  const tags = (name: string) => panel(name).locator(".rack-medium");
  await expect(tags("lwl")).toHaveCount(1);
  await expect(tags("lwl")).toContainText("LWL");
  await expect(tags("kupfer")).toContainText("Kupfer");
  await expect(tags("beides")).toHaveCount(2);
  await expect(tags("leer")).toHaveCount(0);

  // Schild und Ende des Namens sind ganz im Rack zu sehen, auch am Handy
  for (const name of ["lwl", "kupfer", "beides"]) {
    const place = (await panel(name).boundingBox())!;
    const end = (await panel(name)
      .locator(".rack-name-long > :last-child")
      .boundingBox())!;
    const last = (await tags(name).last().boundingBox())!;
    expect(end.width).toBeGreaterThan(20);
    expect(end.x + end.width).toBeLessThanOrEqual(last.x);
    expect(last.x + last.width).toBeLessThanOrEqual(place.x + place.width);
  }
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Ohne Namen bleibt das Schild; vorgelesen wird der Name weiter
  const names = page.getByRole("button", { name: "Namen", exact: true });
  await names.click();
  await expect(names).toHaveAttribute("aria-pressed", "false");
  const label = panel("lwl").locator(".rack-device-name");
  await page.mouse.move(0, 0);
  await expect
    .poll(async () => (await label.boundingBox())!.width)
    .toBeLessThan(2);
  await expect(tags("lwl")).toBeVisible();
  await panel("lwl").focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(panel("lwl")).toBeFocused();
  expect((await label.boundingBox())!.width).toBeGreaterThan(50);
  await expectNoA11yViolations(page);

  // Dieselbe Wahl gilt für „Kabel“ und „3D“ und nach dem Neuladen
  await page.getByRole("button", { name: "Kabel", exact: true }).click();
  await expect(names).toHaveAttribute("aria-pressed", "false");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  if (!isPhone(page)) {
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await expect(names).toHaveAttribute("aria-pressed", "false");
  }
  await page.goto(`/bestand/racks/raum/${room}`);
  await expect(names).toHaveAttribute("aria-pressed", "false");
  await names.click();
  await expect(names).toHaveAttribute("aria-pressed", "true");

  await cleanUp(page, tag);
  await removeModels(page, tag);
});
