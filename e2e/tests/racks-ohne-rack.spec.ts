import { expect, type Locator, type Page } from "@playwright/test";
import {
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import {
  chooseDepartment,
  cleanUp,
  headers,
  ownRoom,
  post,
  postDevice,
  postOwned,
  type Named,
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

/** Wenige Einträge stehen als Karten da, viele (auch aus anderen Tests) hinter einer Suche */
async function choose(
  form: Locator,
  field: string,
  query: string,
  hit: RegExp,
) {
  const card = form.getByRole("radio", { name: hit });
  const search = form.getByRole("combobox", { name: new RegExp(`^${field}`) });
  await expect(card.or(search).first()).toBeVisible();
  if (await card.count()) {
    await card.first().check();
    return;
  }
  await search.fill(query);
  await form.getByRole("option", { name: hit }).first().click();
}

/** Verteiler mit Rack, darin ein Patchfeld und ein Switch; daneben zwei Büros */
async function building(page: Page, tag: string) {
  // Eigene Raumnummern je Profil, damit die Suche nur einen Raum findet
  const no = { desktop: "71", tablet: "72", handy: "73" }[tag.slice(5)]!;
  const floor = await ownRoom(page, tag, [`Verteiler ${tag}`, `${no}.17`]);
  await post(page, `/api/inventory/floors/${floor}/rooms`, {
    name: `${no}.14 Lager`,
    description: "",
    x: 10,
    y: 60,
    w: 30,
    h: 30,
  });
  const { rooms } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: (Named & Record<string, unknown>)[] };
  const closet = rooms.find((room) => room.name === `Verteiler ${tag}`)!;
  await page.request.put(`/api/inventory/rooms/${closet.id}`, {
    data: { ...closet, kind: "verteiler" },
    headers,
  });
  const rack = await postOwned(page, "/api/racks/rack", {
    room_id: closet.id,
    name: `R ${tag}`,
    units: 12,
  });
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: (Named & { kind: string })[] };
  const model = (kind: string) =>
    models.find((entry) => entry.kind === kind)!.id;
  const place = (unit: number) => ({ rack_id: rack.id, unit, side: "vorn" });
  const copper = { kind: "kupfer", count: 8 };
  for (const [name, kind, unit] of [
    [`pf ${tag}`, "patchfeld", 10],
    [`sw ${tag}`, "switch", 8],
  ] as const) {
    const device = await postDevice(page, {
      name,
      model_id: model(kind),
      place: place(unit),
    });
    await page.request.put(`/api/racks/geraete/${device.id}/anschluesse`, {
      data: { groups: [copper] },
      headers,
    });
  }
  return { closet: closet.id, no };
}

test("Switch im Büro: ohne Rack anlegen, verbinden, finden, umziehen", async ({
  page,
}, testInfo) => {
  const tag = `ohne-${testInfo.project.name}`;
  const name = `bs ${tag}`;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const { closet, no } = await building(page, tag);

  // Anlegen im Büro; die Leitung endet hinten am Patchfeld
  await page.goto("/bestand/racks/geraete");
  await page.getByRole("button", { name: "Gerät anlegen" }).click();
  const create = page.getByRole("dialog", { name: "Gerät anlegen" });
  await create.getByRole("button", { name: "Im Raum, ohne Rack" }).click();
  const models = create.getByRole("combobox", { name: /Modell/ });
  if (await models.count()) {
    await models.first().fill("Switch");
    await create
      .getByRole("option", { name: /Switch/ })
      .first()
      .click();
  } else {
    await create
      .getByRole("radio", { name: /^Switch/ })
      .first()
      .check();
  }
  await create.getByLabel(/^Name/).first().fill(name);
  await choose(create, "Raum", `${no}.14`, new RegExp(`^Raum ${no}\\.14`));
  await expect(create.getByText("Lager")).toHaveCount(0);
  await create.getByLabel(/^Wo im Raum/).fill("Regal links neben der Tür");
  // Ohne eigene Wahl bleibt der Uplink offen
  await expect(
    create.getByRole("button", { name: "Später eintragen" }),
  ).toHaveAttribute("aria-pressed", "true");
  await create.getByRole("button", { name: "Über ein Patchfeld" }).click();
  await choose(
    create,
    "Anschluss am Patchfeld",
    `pf ${tag}`,
    new RegExp(`^pf ${tag}, Anschluss 1\\b`),
  );
  await expect(create.getByText(/Danach:/)).toBeVisible();
  const { departments } = (await (
    await page.request.get("/api/racks")
  ).json()) as { departments: Named[] };
  if (departments.length) {
    await chooseDepartment(create, departments[0].name);
  }
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await create.getByRole("button", { name: "Gerät anlegen" }).click();
  await expect(create).toBeHidden();

  // In der Liste: Raum mit Nummer und der Hinweis, dass vorn noch ein Kabel fehlt
  await page.goto(`/bestand/racks/geraete?q=${encodeURIComponent(name)}`);
  const link = page.getByRole("link", { name, exact: true });
  await expect(link).toBeVisible();
  await expect(page.locator("#inhalt")).toContainText(`Raum ${no}.14`);
  await expect(
    page.getByText("Uplink endet am Patchfeld").first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await link.click();

  // Am Gerät: das fehlende Patchkabel nachtragen
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByText("Regal links neben der Tür")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Patchkabel eintragen" }).click();
  const patch = page.getByRole("dialog");
  await choose(patch, "Gerät", `sw ${tag}`, new RegExp(`sw ${tag}`));
  await patch.getByRole("button", { name: "Verbinden", exact: true }).click();
  await expect(patch).toBeHidden();
  await expect(page.getByText("Uplink endet am Patchfeld.")).toHaveCount(0);

  // Im Verteiler steht nur, was dort ist; der Netzplan zeigt das Büro als eigenen Raum
  await page.goto(`/bestand/racks/raum/${closet}?ansicht=kabel`);
  await expect(page.getByText(`Raum ${no}.14`).first()).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto("/bestand/racks/topologie");
  await expect(page.locator(".topo-loose").first()).toBeAttached();

  // Umzug ins andere Büro: Die Leitung bleibt am selben Standort liegen
  await page.goto(`/bestand/racks/geraete?q=${encodeURIComponent(name)}`);
  await link.click();
  await page.getByRole("button", { name: "Platz ändern" }).click();
  const move = page.getByRole("dialog", { name: `${name}: Platz ändern` });
  await expect(
    move.getByRole("button", { name: "Bleibt, wie es ist" }),
  ).toBeVisible();
  const again = move.getByRole("button", { name: "Ändern" });
  if (await again.count()) {
    await again.first().click();
  }
  await choose(move, "Raum", `${no}.17`, new RegExp(`^Raum ${no}\\.17`));
  await expectNoA11yViolations(page);
  await move.getByRole("button", { name: "Speichern" }).click();
  await expect(move).toBeHidden();
  await expect(page.locator(".head-facts")).toContainText(`Raum ${no}.17`);
  await expect(page.getByText("Uplink fehlt.")).toHaveCount(0);

  // Ohne Platz ist auch die Leitung weg, vorher fragt die Werkbank
  await page.getByRole("button", { name: "Platz ändern" }).click();
  await move.getByRole("button", { name: "Noch offen" }).click();
  await move.getByRole("button", { name: "Ausbauen" }).click();
  await confirmDialog(page, "Ausbauen");
  await expect(page.locator(".head-facts")).toContainText("nicht eingebaut");
  await cleanUp(page, tag);
});
