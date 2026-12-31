import { expect, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import {
  addDepartment,
  chooseDepartment,
  cleanUp,
  headers,
  ownRoom,
  post,
  type Named,
  postOwned,
} from "./raeume";
import { test } from "./shared";

// Legt Geräte ohne Bereich an: Das geht nur, solange es keinen gibt. Damit legt auch immer nur
// ein Profil die erfundenen FortiSwitches an.
test.use({ shared: "netz-bereiche" });

const ROLES = [
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
  "Bestand.Reader",
  "Bestand.Editor",
  "Standorte.Admin",
  "FortiGate.Reader",
];

async function rackIn(page: Page, tag: string) {
  const floor = await ownRoom(page, tag);
  const { rooms } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: Named[] };
  const [room] = rooms;
  const kind = await page.request.put(`/api/inventory/rooms/${room.id}`, {
    headers,
    data: { name: room.name, x: 10, y: 10, w: 30, h: 30, kind: "verteiler" },
  });
  expect(kind.ok()).toBe(true);
  await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `R ${tag}`,
    units: 24,
  });
}

test("Gefundene Geräte: Switches und FortiGate gesammelt anlegen", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `fund-${testInfo.project.name}`;
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  const sample = await page.request.post(
    "/api/monitoring/fortigate/test/sample",
    { headers },
  );
  expect(sample.status()).toBe(204);

  await loginAs(page, ROLES, "Rita Rack");
  // Auch die Reste der anderen Profile: Die erfundenen Switches gibt es nur einmal
  await cleanUp(page, "fund-");
  await rackIn(page, tag);
  const department = `Abteilung ${tag}`;
  await addDepartment(page, department);

  // Der Netzplan weist auf fehlende hin
  await page.goto("/bestand/racks/topologie");
  await expect(
    page.getByText(/aus dem IT-Monitoring (fehlt|fehlen) im Plan/),
  ).toBeVisible();
  await page.getByRole("link", { name: "Gefundene Geräte ansehen" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: /^Gefundene Geräte/ }),
  ).toBeVisible();
  await expect(page.getByText("S148FP0000000011")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Zwei Switches in ein Rack, mit neuem Modell aus den gelesenen Anschlüssen
  const pick = (name: string) =>
    page.getByRole("checkbox", { name: `${name} auswählen` }).check();
  const open = async () => {
    await page
      .getByRole("region", { name: "Auswahl" })
      .getByRole("button", { name: "Anlegen" })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Gefundene Geräte anlegen",
    });
    await expect(dialog.getByText("Modell für")).not.toHaveCount(0);
    return dialog;
  };
  const freshModel = async (
    dialog: Awaited<ReturnType<typeof open>>,
    name: string,
  ) => {
    const fresh = dialog.getByRole("button", { name: "neues Modell" });
    if (await fresh.isVisible()) {
      await fresh.click();
    }
    await dialog.getByLabel(/^Name des Modells/).fill(name);
  };
  await pick("switch-11");
  await pick("switch-12");
  let dialog = await open();
  await freshModel(dialog, `Modell 48 ${tag} ${Date.now()}`);
  await expect(dialog.getByLabel(/^Davon LWL-Anschlüsse/)).toHaveValue("4");
  const place = (name: string) =>
    dialog
      .getByRole("group", { name: "Platz" })
      .getByRole("button", { name, exact: true })
      .click();
  await place("Noch offen");
  await expect(dialog.getByText(/leg die Geräte trotzdem an/)).toBeVisible();
  await place("Im Rack");
  const card = dialog.getByRole("radio", {
    name: new RegExp(`^Rack R ${tag}`),
  });
  const search = dialog.getByRole("combobox", { name: /^Rack/ });
  await expect(card.or(search).first()).toBeAttached();
  if (await search.count()) {
    await search.fill(`R ${tag}`);
    await page
      .getByRole("option", { name: new RegExp(`Rack R ${tag}`) })
      .click();
  } else {
    await card.check();
  }
  const unit = (name: string) =>
    dialog.getByLabel(`Unterste Höheneinheit von ${name}`);
  await expect(unit("switch-11")).toHaveValue("1");
  await expect(unit("switch-12")).toHaveValue("2");
  await dialog.getByLabel("Name von switch-11").fill(`sw-1 ${tag}`);
  await dialog.getByLabel("Name von switch-12").fill(`sw-2 ${tag}`);
  await chooseDepartment(dialog, department);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "2 Geräte anlegen" }).click();
  await expect(page.getByText("2 Geräte sind angelegt.")).toBeVisible();
  await expect(page.getByText("S148FP0000000011")).toHaveCount(0);

  // Eine FortiGate ohne Rack: So geht es auch, wo es noch keinen Technikraum gibt
  await pick("fw-standort-b");
  dialog = await open();
  await freshModel(dialog, `Modell FW ${tag} ${Date.now()}`);
  await dialog.getByLabel("Name von fw-standort-b").fill(`fw ${tag}`);
  await place("Noch offen");
  await chooseDepartment(dialog, department);
  await dialog.getByRole("button", { name: "Gerät anlegen" }).click();
  await expect(page.getByText("1 Gerät ist angelegt.")).toBeVisible();

  // Alle drei stehen jetzt im Netzplan
  await page.goto("/bestand/racks/topologie?darstellung=liste");
  for (const name of [`sw-1 ${tag}`, `sw-2 ${tag}`, `fw ${tag}`]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await cleanUp(page, "fund-");
});
