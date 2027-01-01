import { expect, type Page } from "@playwright/test";
import {
  chooseView,
  confirmDialog,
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

/** Gerät einer Art; Modelle sind je Name einmalig, beim Wiederholen bleibt es */
async function deviceOf(
  page: Page,
  name: string,
  kind: string,
  place: unknown,
) {
  const model = `Modell ${name}`;
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const known = models.find((entry) => entry.name === model);
  return postDevice(page, {
    name,
    ...(known
      ? { model_id: known.id }
      : { new_model: { name: model, kind, units: 1, ports: [] } }),
    place,
  });
}

test("Aktive und passive Geräte: im Rack, in der Liste, Art für mehrere setzen, Gerät", async ({
  page,
}, testInfo) => {
  const tag = `passiv-${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag);
  const { rooms } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: Named[] };
  await send(page, "put", `/api/inventory/rooms/${rooms[0].id}`, {
    name: rooms[0].name,
    x: 10,
    y: 10,
    w: 30,
    h: 30,
    kind: "serverraum",
  });
  const rack = await postOwned(page, "/api/racks/rack", {
    room_id: rooms[0].id,
    name: `R ${tag}`,
    units: 12,
  });
  const at = (unit: number) => ({ rack_id: rack.id, unit, side: "vorn" });
  await deviceOf(page, `server-${tag}`, "server", at(5));
  await deviceOf(page, `blende-${tag}`, "blende", at(4));
  await deviceOf(page, `boden-${tag}`, "sonstiges", at(2));

  // Im Rack steht die Art als Text dabei, die passiven treten zurück
  await page.goto(`/bestand/racks/raum/${rooms[0].id}`);
  const cover = page.getByRole("link", { name: new RegExp(`blende-${tag}`) });
  await expect(cover).toContainText("Blende");
  await expect(page.locator("[data-passiv]")).toHaveCount(1);
  await expectNoA11yViolations(page);

  // „Sonstiges“ in der Liste zum Fachboden machen, mit Vorschau
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("checkbox", { name: `boden-${tag} auswählen` }).check();
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Was ändern/).selectOption("art");
  await dialog
    .getByRole("combobox", { name: /^Neue Art/ })
    .selectOption("fachboden");
  await expect(dialog.getByRole("cell", { name: /Fachboden/ })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: /ändern$/ }).click();
  await expect(
    page.getByText(/^Fachboden · .* · passiv$/).first(),
  ).toBeVisible();

  // Nur passive zeigen, nach aktiv und passiv gruppieren
  await chooseView(page, "Gruppieren", "aktiv");
  await expect(
    page.getByRole("button", { name: /^Passiv/, expanded: true }),
  ).toBeVisible();
  if (isPhone(page)) {
    await page.getByRole("button", { name: /^Weitere Filter/ }).click();
  }
  await page.getByRole("button", { name: /^Passiv · \d+$/ }).click();
  if (isPhone(page)) {
    await page.getByRole("button", { name: "Fertig" }).click();
  }
  await expect(page.getByRole("link", { name: `server-${tag}` })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Das passive Gerät zeigt weder Firmware noch Wartung
  await page.getByRole("link", { name: `boden-${tag}` }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `boden-${tag}` }),
  ).toBeVisible();
  await expect(
    page.getByText(`Fachboden · Modell boden-${tag} · passiv`),
  ).toBeVisible();
  await expect(page.getByText("Firmware")).toHaveCount(0);
  await page.getByRole("button", { name: "Bearbeiten" }).first().click();
  const form = page.getByRole("dialog");
  await expect(form.getByText(/^Passiv: ohne Firmware/)).toBeVisible();
  await form.getByRole("combobox", { name: /^Art/ }).selectOption("sonstiges");
  await expect(
    form.getByRole("button", { name: "Passiv", exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Abbrechen" }).click();
  const discard = page.getByRole("alertdialog");
  if (await discard.count()) {
    await confirmDialog(page, "Verwerfen");
  }
  await cleanUp(page, tag);
});
