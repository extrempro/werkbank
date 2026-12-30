/** IT-Bestand › Statistik: Überblick über alles, Planung und die Filter in den Listen dahinter. */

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
  postDevice,
  postOwned,
  type Named,
} from "./raeume";
import { test } from "./shared";

// Legt einen Pflegebereich an: Sobald es einen gibt, ist er in Netz und Racks Pflicht
test.use({ shared: "netz-bereiche" });

const get = async <T>(page: Page, path: string) =>
  (await (await page.request.get(path)).json()) as T;
const tabs = (page: Page) =>
  page.getByRole("navigation", { name: "Bereiche der Statistik" });

const areaPick = (page: Page) =>
  page.getByRole("combobox", { name: "Pflegebereich" });

async function removeAll(page: Page, tag: string) {
  await cleanUp(page, tag);
  const { models } = await get<{ models: Named[] }>(page, "/api/racks/modelle");
  for (const model of models.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/racks/modelle/${model.id}`, { headers });
  }
  const { areas } = await get<{ areas: Named[] }>(page, "/api/netz/bereiche");
  for (const area of areas.filter((entry) => entry.name === tag)) {
    await page.request.delete(`/api/netz/bereiche/${area.id}`, { headers });
  }
}

/** Raum mit einem Rack und zwei Switches im Bereich, einer davon ohne Kabel; liefert den Standort. */
async function setUp(page: Page, tag: string, area: number) {
  const floor = await ownRoom(page, tag);
  const { rooms } = await get<{ rooms: Named[] }>(
    page,
    `/api/inventory/floors/${floor}`,
  );
  const kind = await page.request.put(`/api/inventory/rooms/${rooms[0].id}`, {
    headers,
    data: {
      name: rooms[0].name,
      x: 10,
      y: 10,
      w: 30,
      h: 30,
      kind: "verteiler",
    },
  });
  expect(kind.ok()).toBe(true);
  await postOwned(page, "/api/racks/rack", {
    room_id: rooms[0].id,
    name: `R ${tag}`,
    units: 24,
    area_id: area,
  });
  const { racks } = await get<{ racks: Named[] }>(page, "/api/racks");
  const rack = racks.find((entry) => entry.name === `R ${tag}`)!.id;
  const device = (name: string, unit: number, kindKey: string) =>
    postDevice(page, {
      name: `${name} ${tag}`,
      area_id: area,
      place: { rack_id: rack, unit, side: "vorn" },
      new_model: {
        name: `${name} ${tag}`,
        kind: kindKey,
        units: 1,
        ports: [{ kind: "kupfer", count: 4 }],
      },
    });
  const cabled = await device("sw-kabel", 1, "switch");
  await device("sw-leer", 2, "switch");
  const server = await device("srv", 3, "server");
  const port = async (id: number) =>
    (
      await get<{ ports: { ports: Named[] }[] }>(
        page,
        `/api/racks/geraete/${id}`,
      )
    ).ports[0].ports[0].id;
  const cable = await page.request.post("/api/racks/kabel", {
    headers,
    data: { port_id: await port(cabled.id), other_id: await port(server.id) },
  });
  expect(cable.ok(), await cable.text()).toBe(true);
}

test("Statistik: Überblick, Filter nach Standort und Pflegebereich, Planung", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `Statistik ${testInfo.project.name}`;
  await loginAs(
    page,
    [
      "Bestand.Reader",
      "Bestand.Editor",
      "Standorte.Admin",
      "Netz.Reader",
      "Netz.Admin",
      "Racks.Reader",
      "Racks.Editor",
      "Racks.Admin",
      "Software.Reader",
    ],
    "Stina Statistik",
  );
  await removeAll(page, tag);
  const made = await page.request.post("/api/netz/bereiche", {
    headers,
    data: { name: tag },
  });
  expect(made.ok(), await made.text()).toBe(true);
  try {
    const { areas } = await get<{ areas: Named[] }>(page, "/api/netz/bereiche");
    const area = areas.find((entry) => entry.name === tag)!.id;
    await setUp(page, tag, area);

    // Alles auf einen Blick, je Thema eine Karte
    await page.goto("/bestand/statistik");
    for (const name of [
      "Geräte",
      "Stellen & Arbeitsplätze",
      "Laufende Vorgänge",
      "Software",
      "Netz",
      "Racks",
      "Anschlüsse & Kabel",
      "Access Points",
      "Je Standort",
    ]) {
      await expect(
        page.getByRole("heading", { level: 2, name, exact: true }),
      ).toBeVisible();
    }
    await expectNoA11yViolations(page);
    await expectControlsApart(page);

    // Nur dieser Bereich: Karten ohne Pflegebereich entfallen, die Zahlen stimmen
    await areaPick(page).selectOption(String(area));
    await expect(page).toHaveURL(new RegExp(`bereich=${area}`));
    await expect(
      page.getByRole("heading", { level: 2, name: "Software", exact: true }),
    ).toHaveCount(0);
    const ports = page.getByRole("region", { name: "Anschlüsse & Kabel" });
    await expect(ports.getByText("8 Anschlüsse an Switches")).toBeVisible();
    await expect(ports.getByRole("link", { name: /^Frei/ })).toHaveText(
      /Frei\s*3$/,
    );
    await expectNoA11yViolations(page);
    await expectControlsApart(page);

    // Eine Zahl öffnet genau diese Einträge; „Zurück“ zeigt wieder dieselbe Auswahl
    await ports.getByRole("link", { name: /^An Switches ohne/ }).click();
    await expect(page).toHaveURL(/\/bestand\/racks\/geraete\?/);
    await expect(page.getByText(`sw-leer ${tag}`).first()).toBeVisible();
    await expect(page.getByText(`sw-kabel ${tag}`)).toHaveCount(0);
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
    await page.goBack();
    await expect(areaPick(page)).toHaveValue(String(area));

    // Planung: Der Raum hat drei freie Anschlüsse, vier sind verlangt
    await tabs(page).getByRole("button", { name: "Planung" }).click();
    for (const name of [
      "Welches Netz läuft voll?",
      "Wo passt es hin?",
      "Was fällt aus, wenn …?",
    ]) {
      await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expect(page.getByText("Passt in keinen Raum.")).toBeVisible();
    await page
      .getByRole("combobox", { name: "Freie Anschlüsse" })
      .selectOption("1");
    await expect(page.getByText(/Passt in\s*1 von 1 Raum/)).toBeVisible();
    await expectNoA11yViolations(page);
    await expectControlsApart(page);

    // Geräte im Bestand haben keinen Pflegebereich
    await tabs(page).getByRole("button", { name: "Geräte im Detail" }).click();
    await expect(
      page.getByRole("heading", { name: "Geräte je Art" }),
    ).toBeVisible();
    await expect(areaPick(page)).toHaveCount(0);
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
  } finally {
    await removeAll(page, tag);
  }
});

test("Statistik: nur, was man auch öffnen darf", async ({ page }) => {
  await loginAs(page, ["Bestand.Reader"], "Lena Leser");
  await page.goto("/bestand/statistik");
  await expect(
    page.getByRole("heading", { level: 2, name: "Geräte", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Racks", exact: true }),
  ).toHaveCount(0);
  await expect(tabs(page).getByRole("button", { name: "Planung" })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);
});
