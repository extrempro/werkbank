import { expect, test, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import { cleanUp, headers, ownRoom, postDevice, postOwned } from "./raeume";

interface Named {
  id: number;
  name: string;
}

const get = async <T>(page: Page, path: string) =>
  (await (await page.request.get(path)).json()) as T;

/** Die Marke steht da, mit Name und in der Farbe des Standorts */
async function expectMark(page: Page, color: string, scope = "#inhalt") {
  const mark = page
    .locator(`${scope} .site-tag`)
    .filter({ hasText: "Gebäude A" })
    .first();
  await expect(mark).toBeVisible();
  await expect(mark).toHaveClass(new RegExp(`bereich-${color}`));
}

/** Gerät lösen, Arbeitsplatz und Racks weg; das freie Gerät bleibt wie in anderen Tests stehen */
async function clear(page: Page, tag: string) {
  type Items = { items: { id: number }[] };
  const list = async (kind: string) =>
    (await get<Items>(page, `/api/inventory/${kind}?q=${tag}`)).items;
  for (const row of await list("hardware")) {
    const path = `/api/inventory/hardware/${row.id}`;
    const { workplace_id } = await get<{ workplace_id: number | null }>(
      page,
      path,
    );
    await page.request.put(`${path}/holder`, {
      headers,
      data: { before_workplace_id: workplace_id },
    });
  }
  for (const row of await list("workplaces")) {
    await page.request.delete(`/api/inventory/workplaces/${row.id}`, {
      headers,
    });
  }
  await cleanUp(page, tag);
}

test("Standort-Marke: Hardware, Arbeitsplätze, Rack-Geräte und Baum zeigen dieselbe Farbe", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const tag = `marke-${testInfo.project.name}`;
  await loginAs(
    page,
    [
      "Bestand.Editor",
      "Racks.Editor",
      "Racks.Admin",
      "Standorte.Reader",
      "Standorte.Admin",
    ],
    "Bernd Bestand",
  );
  const add = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: number };
  };

  // Reste eines früheren Laufs hängen am Raum
  await clear(page, tag);
  const floor = await ownRoom(page, tag);
  const room = (
    await get<{ rooms: Named[] }>(page, `/api/inventory/floors/${floor}`)
  ).rooms[0];
  await page.request.put(`/api/inventory/rooms/${room.id}`, {
    headers,
    data: { name: room.name, x: 10, y: 10, w: 30, h: 30, kind: "verteiler" },
  });
  const { cities } = await get<{
    cities: (Named & { sites: (Named & { color: string })[] })[];
  }>(page, "/api/inventory/locations");
  const site = cities.find((city) => city.name === `Rackstadt ${tag}`)!
    .sites[0];
  const { kinds } = await get<{ kinds: Named[] }>(
    page,
    "/api/inventory/master-data",
  );
  const stamp = `${tag}-${Date.now()}`;
  const place = await add("/api/inventory/workplaces", {
    room_id: room.id,
    note: stamp,
  });
  // Steht nur über den Arbeitsplatz in einem Raum
  const hardware = await add("/api/inventory/hardware", {
    kind_id: kinds.find((kind) => kind.name === "Monitor")!.id,
    name: `Monitor ${stamp}`,
    workplace_id: place.id,
  });
  await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `R ${tag}`,
    units: 6,
  });
  const rack = (
    await get<{ racks: { rack: Named }[] }>(page, `/api/racks/raum/${room.id}`)
  ).racks[0].rack.id;
  const { models } = await get<{ models: Named[] }>(page, "/api/racks/modelle");
  const device = await postDevice(page, {
    name: `switch-${tag}`,
    model_id: models.find((model) => model.name.startsWith("Switch"))!.id,
    place: { rack_id: rack, unit: 2 },
  });

  // Listen
  for (const [path, search] of [
    ["/bestand/hardware", stamp],
    ["/bestand/arbeitsplaetze", `Technik ${tag}`],
    ["/bestand/racks/geraete", tag],
  ]) {
    await page.goto(path);
    await page.getByLabel("Suchen").fill(search);
    await expect(page.locator("#inhalt tbody tr")).toHaveCount(1);
    await expectMark(page, site.color, "#inhalt tbody");
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
  }

  // Einzelne Seiten
  for (const path of [
    `/bestand/hardware/${hardware.id}`,
    `/bestand/arbeitsplaetze/${place.id}`,
    `/bestand/racks/geraete/${device.id}`,
  ]) {
    await page.goto(path);
    await expectMark(page, site.color);
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
  }

  // Im Baum trägt das Gebäudesymbol die Farbe; auf Tablet und Handy liegt er hinter „Standort wechseln“
  await page.goto(`/bestand/standorte/etage/${floor}`);
  if (testInfo.project.name !== "desktop") {
    await page.getByRole("button", { name: "Standort wechseln" }).click();
  }
  await expect(
    page.locator(`.lt-color.bereich-${site.color}`).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await clear(page, tag);
});
