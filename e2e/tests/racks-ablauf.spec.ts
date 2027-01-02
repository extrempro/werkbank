/** Kabel hintereinander verbinden und Geräte an ein geändertes Modell anpassen. */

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

// Legt Racks ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

const ROLES = [
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
  "Bestand.Reader",
  "Bestand.Editor",
  "Standorte.Admin",
];
const get = async <T>(page: Page, path: string) =>
  (await (await page.request.get(path)).json()) as T;

test("Kabel hintereinander verbinden, Geräte an das Modell anpassen", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `Ablauf ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, tag);
  const { models } = await get<{ models: Named[] }>(page, "/api/racks/modelle");
  for (const old of models.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/racks/modelle/${old.id}`, { headers });
  }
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
  });
  const { racks } = await get<{ racks: Named[] }>(page, "/api/racks");
  const rack = racks.find((entry) => entry.name === `R ${tag}`)!.id;
  const at = (unit: number) => ({ rack_id: rack, unit, side: "vorn" });
  const ports = [{ kind: "kupfer", count: 4 }];
  const first = await postDevice(page, {
    name: `sw-1 ${tag}`,
    place: at(1),
    new_model: { name: `Modell ${tag}`, kind: "switch", units: 1, ports },
  });
  const model = (
    await get<{ models: Named[] }>(page, "/api/racks/modelle")
  ).models.find((entry) => entry.name === `Modell ${tag}`)!.id;
  await postDevice(page, {
    name: `sw-2 ${tag}`,
    place: at(2),
    model_id: model,
  });

  // Zwei Kabel, ohne das Fenster zu verlassen: Gerät und nächster Anschluss sind gewählt
  await page.goto(`/bestand/racks/geraete/${first.id}`);
  await page
    .getByRole("button", { name: /^Kupfer .*1, frei, Weg zeigen$/ })
    .click();
  await page
    .getByRole("dialog", { name: `sw-1 ${tag}, Anschluss 1` })
    .getByRole("button", { name: "Verbinden" })
    .click();
  const dialog = page.getByRole("dialog", { name: /verbinden$/ });
  await dialog.getByRole("radio", { name: new RegExp(`sw-2 ${tag}`) }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Verbinden und nächstes" }).click();
  await expect(
    dialog.getByRole("heading", { name: `sw-1 ${tag}, Anschluss 2 verbinden` }),
  ).toBeVisible();
  await expect(
    dialog.getByText(/ist eingetragen: .*Anschluss 1/),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /^Kupfer .*2, frei/ }).first(),
  ).toHaveAttribute("aria-pressed", "true");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Verbinden und schließen" }).click();
  await expect(page.getByText("2 Kabel sind eingetragen.")).toBeVisible();

  // Modell bekommt mehr Anschlüsse: gleich fragen, welche Geräte sie übernehmen
  await page.goto(`/bestand/racks/modelle?auswahl=modell-${model}`);
  await page
    .getByRole("dialog", { name: `Modell ${tag}` })
    .getByRole("button", { name: "Bearbeiten" })
    .click();
  const form = page.getByRole("dialog", { name: `Modell ${tag} bearbeiten` });
  await form
    .getByLabel(/^Anzahl/)
    .first()
    .fill("6");
  await form.getByRole("button", { name: "Änderungen speichern" }).click();
  const adapt = page.getByRole("dialog", {
    name: "2 Geräte haben noch die alten Anschlüsse",
  });
  await expect(adapt).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await adapt
    .getByRole("checkbox", { name: new RegExp(`sw-1 ${tag}`) })
    .uncheck();
  await adapt.getByRole("button", { name: "1 Gerät anpassen" }).click();
  await expect(page.getByText("1 Gerät ist angepasst.")).toBeVisible();

  // Am anderen Gerät steht der Hinweis, bis jemand entscheidet
  await page.goto(`/bestand/racks/geraete/${first.id}`);
  await expect(
    page.getByText("Das Modell hat inzwischen andere Anschlüsse."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Anschlüsse anpassen" }).click();
  const single = page.getByRole("dialog", { name: "Anschlüsse anpassen" });
  await single.getByRole("button", { name: "1 Gerät anpassen" }).click();
  await expect(page.getByText("Die Anschlüsse sind angepasst.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Kupfer .*6, frei, Weg zeigen$/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Kupfer .*2, verbunden mit/ }),
  ).toBeVisible();

  await cleanUp(page, tag);
  await page.request.delete(`/api/racks/modelle/${model}`, { headers });
});
