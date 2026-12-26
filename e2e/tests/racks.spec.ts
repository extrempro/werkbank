import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
} from "./helpers";

const headers = { Origin: new URL(BASE_URL).origin };

/** Stufe „Verwalten“: pflegt auch dann alles, wenn es schon Bereiche gibt */
const MANAGE = ["Racks.Reader", "Racks.Editor", "Racks.Admin"];
/** Dazu der Bestand, um Räume zu kennzeichnen */
const ALL = [...MANAGE, "Bestand.Reader", "Bestand.Editor"];

interface Named {
  id: number;
  name: string;
}
interface City extends Named {
  sites: (Named & {
    sections: (Named & { floors: Named[] })[];
  })[];
}

async function post(page: Page, path: string, data: unknown) {
  const response = await page.request.post(path, { headers, data });
  expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
}

/** Reste eines früheren Laufs entfernen: erst Geräte, dann Racks (je Profil eigene Namen). */
async function cleanUp(page: Page, tag: string) {
  const devices = (await (
    await page.request.get("/api/racks/geraete")
  ).json()) as { devices: Named[] };
  for (const device of devices.devices.filter((entry) =>
    entry.name.includes(tag),
  )) {
    await page.request.delete(`/api/racks/geraete/${device.id}`, { headers });
  }
  const racks = (await (await page.request.get("/api/racks")).json()) as {
    racks: Named[];
  };
  for (const rack of racks.racks.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/racks/rack/${rack.id}`, { headers });
  }
}

/** Eine Etage mit einem Raum, je Profil eine eigene Stadt; liefert die Etage. */
async function ownRoom(page: Page, tag: string): Promise<number> {
  const city = `Rackstadt ${tag}`;
  const find = async () => {
    const tree = (await (
      await page.request.get("/api/inventory/locations")
    ).json()) as { cities: City[] };
    return tree.cities.find((entry) => entry.name === city);
  };
  if (!(await find()))
    await post(page, "/api/inventory/cities", { name: city });
  if (!(await find())!.sites.length)
    await post(page, "/api/inventory/sites", {
      name: "Gebäude A",
      city_id: (await find())!.id,
    });
  if (!(await find())!.sites[0].sections.length)
    await post(page, "/api/inventory/sections", {
      name: "Haupthaus",
      site_id: (await find())!.sites[0].id,
    });
  if (!(await find())!.sites[0].sections[0].floors.length)
    await post(page, "/api/inventory/floors", {
      name: "Erdgeschoss",
      section_id: (await find())!.sites[0].sections[0].id,
      position: 0,
    });
  const floor = (await find())!.sites[0].sections[0].floors[0].id;
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: Named[] };
  for (const room of detail.rooms) {
    await page.request.delete(`/api/inventory/rooms/${room.id}`, { headers });
  }
  await post(page, `/api/inventory/floors/${floor}/rooms`, {
    name: `Technik ${tag}`,
    description: "",
    x: 10,
    y: 10,
    w: 30,
    h: 30,
  });
  return floor;
}

const tagOf = (testInfo: TestInfo) => testInfo.project.name;

test("Racks: Raum kennzeichnen, Rack und Gerät anlegen, von beiden Seiten ansehen", async ({
  page,
}, testInfo) => {
  const tag = tagOf(testInfo);
  const room = `Technik ${tag}`;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag);

  // Raum in Standorte als Serverraum kennzeichnen
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: Named[] };
  await page.goto(
    `/bestand/standorte/etage/${floor}/raum/${detail.rooms[0].id}`,
  );
  await page.getByRole("button", { name: "Serverraum" }).click();
  await page.getByRole("button", { name: "Raum speichern" }).click();
  await expect(
    page.getByRole("link", { name: "Racks in diesem Raum" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Rack anlegen
  await loginAs(page, MANAGE, "Rita Rack");
  await page.goto("/");
  await openPage(page, "IT-Bestand", "Racks");
  await expect(page).toHaveURL(/\/bestand\/racks$/);
  await page.getByRole("button", { name: "Rack anlegen" }).click();
  const rackForm = page.getByRole("dialog", { name: "Rack anlegen" });
  const roomChoice = rackForm.getByRole("radio", { name: new RegExp(room) });
  const roomSearch = rackForm.getByRole("combobox").first();
  await expect(roomChoice.or(roomSearch).first()).toBeVisible();
  if (await roomChoice.count()) {
    await roomChoice.check();
  } else {
    await roomSearch.fill(room);
    await rackForm.getByRole("option", { name: new RegExp(room) }).click();
  }
  await rackForm.getByLabel(/^Name/).fill(`R ${tag}`);
  await rackForm.getByLabel(/^Höheneinheiten/).fill("12");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await rackForm.getByRole("button", { name: "Rack anlegen" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: room }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Freien Platz antippen: Gerät halber Tiefe
  await page.getByRole("button", { name: /HE 1 bis 12 frei/ }).click();
  const form = page.getByRole("dialog", { name: "Gerät anlegen" });
  await form.getByRole("combobox").first().fill("Patchfeld, 24 Kupfer");
  await form.getByRole("option", { name: /Patchfeld, 24 Kupfer/ }).click();
  await form.getByLabel(/^Name/).fill(`feld-${tag}`);
  await form.getByLabel(/^Unterste Höheneinheit/).fill("12");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form
    .getByRole("button", { name: "Anlegen und nächstes eintragen" })
    .click();
  await expect(form.getByLabel(/^Name/)).toHaveValue("");
  await form.getByRole("combobox").first().fill("Server, 2 HE");
  await form.getByRole("option", { name: /Server, 2 HE/ }).click();
  await form.getByLabel(/^Name/).fill(`server-${tag}`);
  await form.getByRole("button", { name: "Gerät anlegen" }).click();
  await expect(form).toHaveCount(0);

  await page.getByRole("button", { name: "von hinten" }).click();
  const server = page.getByRole("link", { name: new RegExp(`server-${tag}`) });
  await expect(server).toContainText("Rückseite");
  await expect(
    page.getByRole("link", { name: new RegExp(`feld-${tag}`) }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Gerät: Anschluss beschriften, zurück ins Rack springen
  await server.click();
  await expect(
    page.getByRole("heading", { level: 1, name: `server-${tag}` }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /^Kupfer.* 1, beschriften$/ })
    .first()
    .click();
  const label = page.getByRole("dialog");
  await label.getByLabel(/Beschriftung/).fill("Uplink");
  await expectNoA11yViolations(page);
  await label.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page.getByText("Die Beschriftung ist gespeichert."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("link", { name: "Im Rack zeigen" }).click();
  await expect(
    page.getByRole("link", { name: new RegExp(`server-${tag}`) }),
  ).toBeFocused();

  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
});

test("Rack-Geräte und Modelle: suchen, ausbauen, löschen, nur lesen", async ({
  page,
}, testInfo) => {
  const tag = `lose-${tagOf(testInfo)}`;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  await post(page, "/api/racks/geraete", {
    name: `switch-${tag}`,
    model_id: models.models.find((entry) => entry.name.startsWith("Switch"))!
      .id,
  });
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await expect(
    page.locator("#inhalt td").getByText("nicht eingebaut"),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: `switch-${tag} auswählen` }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Nur lesen: keine Knöpfe zum Ändern, Bestand bleibt zu
  await loginAs(page, ["Racks.Reader"], "Lea Liest");
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-${tag}` }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `switch-${tag}` }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Bearbeiten" })).toHaveCount(0);
  await expectNoA11yViolations(page);
  expect((await page.request.get("/api/inventory/hardware")).status()).toBe(
    403,
  );
  await page.goto("/bestand/racks/modelle");
  await expect(page.getByText("Patchfeld, 24 Kupfer")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Modell anlegen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await loginAs(page, ALL, "Rita Rack");
  await page.goto("/bestand/racks/modelle");
  await page.getByRole("button", { name: "Modell anlegen" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-${tag}` }).click();
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  await page.getByRole("button", { name: "Gerät löschen" }).click();
  await confirmDialog(page, "Löschen");
  await expect(page).toHaveURL(/\/bestand\/racks\/geraete/);
  await expect(page.getByText(/ist gelöscht/)).toBeVisible();
});
