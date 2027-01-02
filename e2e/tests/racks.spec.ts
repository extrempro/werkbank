import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { png } from "./bild";
import {
  chooseStatus,
  chooseView,
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
} from "./helpers";
import {
  chooseDepartment,
  cleanUp,
  headers,
  ownRoom,
  post,
  type Named,
  postDevice,
  postOwned,
} from "./raeume";
import { test } from "./shared";

// Legt Racks ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

/** Stufe „Verwalten“: pflegt auch dann alles, wenn es schon Bereiche gibt */
const MANAGE = ["Racks.Reader", "Racks.Editor", "Racks.Admin"];
/** Dazu der Bestand, um Räume zu kennzeichnen */
const ALL = [...MANAGE, "Bestand.Reader", "Bestand.Editor", "Standorte.Admin"];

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

  // Zuständige Abteilung aus den Stammdaten; beim Wiederholen gibt es sie schon (409)
  const department = `Abteilung ${tag}`;
  await page.request.post("/api/inventory/departments", {
    data: { name: department },
    headers,
  });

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
  // Vorschlag: Präfix und nächste freie Nummer, frei änderbar
  await expect(rackForm.getByLabel(/^Name/)).toHaveValue(/\d{3,}$/);
  await rackForm.getByLabel(/^Name/).fill(`R ${tag}`);
  await chooseDepartment(rackForm, department);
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
  const form = page.getByRole("dialog", { name: /^In Rack .+ einbauen$/ });
  const what = form.getByLabel("Was kommt hier rein?");
  await expect(
    form.getByRole("region", { name: "Vorhandenes Gerät einbauen" }),
  ).toBeVisible();
  const fresh = form.getByRole("region", { name: "Neues Gerät anlegen" });
  await expect(
    fresh.getByRole("button", { name: "Neues Modell" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await what.fill("Patchfeld, 24 Kupfer");
  await fresh.getByRole("button", { name: /^Patchfeld, 24 Kupfer/ }).click();
  await form.getByLabel(/^Name/).fill(`feld-${tag}`);
  await form.getByLabel(/^Unterste Höheneinheit/).fill("12");
  // Ohne Bereich ist keine Abteilung vorausgewählt: „Weitere Angaben“ ist dafür schon offen
  await expect(form.getByLabel(/^Seriennummer/)).toBeVisible();
  await chooseDepartment(form, department);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Einbauen, noch eins davon" }).click();
  await expect(form.getByText(`feld-${tag} ist eingebaut.`)).toBeVisible();
  await expect(form.getByLabel(/^Unterste Höheneinheit/)).toHaveValue("11");
  // Statt noch eines Patchfelds ein Server ganz unten
  await form.getByRole("button", { name: "Andere Wahl" }).click();
  await what.fill("Server, 2 HE");
  await fresh.getByRole("button", { name: /^Server, 2 HE/ }).click();
  await form.getByLabel(/^Name/).fill(`server-${tag}`);
  await form.getByLabel(/^Unterste Höheneinheit/).fill("1");
  await form.getByRole("button", { name: "Einbauen", exact: true }).click();
  await expect(form).toHaveCount(0);

  // Vorhandenes Gerät ohne Rack über einen freien Platz einbauen
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  await postDevice(page, {
    name: `frei-${tag}`,
    model_id: models.models.find((entry) => entry.name.startsWith("Switch"))!
      .id,
  });
  await page.getByRole("button", { name: /^HE 3 bis 11 frei/ }).click();
  const existing = form;
  await what.fill(`frei-${tag}`);
  await existing
    .getByRole("region", { name: "Vorhandenes Gerät einbauen" })
    .getByRole("button", { name: new RegExp(`^frei-${tag}`) })
    .click();
  const height = existing.getByLabel(/^Unterste Höheneinheit/);
  await expect(height).toHaveValue("3");
  // Das Rack steht daneben: anderen Platz anklicken und zurück
  await existing.locator('[data-platz="7"]').click();
  await expect(height).toHaveValue("7");
  await expect(existing.locator(".rack-target")).toContainText("HE 7");
  // Die Vorschau sitzt genau neben ihrer Zahl
  const middle = async (selector: string) => {
    const box = (await existing.locator(selector).boundingBox())!;
    return box.y + box.height / 2;
  };
  expect(
    Math.abs((await middle(".rack-target")) - (await middle('[data-he="7"]'))),
  ).toBeLessThan(3);
  await existing.locator('[data-platz="3"]').click();
  await expect(height).toHaveValue("3");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await existing.getByRole("button", { name: "Einbauen", exact: true }).click();
  await expect(existing).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: new RegExp(`frei-${tag}`) }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Hinten", exact: true }).click();
  const server = page.getByRole("link", { name: new RegExp(`server-${tag}`) });
  await expect(server).toContainText("Rückseite");
  await expect(
    page.getByRole("link", { name: new RegExp(`feld-${tag}`) }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Gerät: Anschluss wählen, beschriften, zurück ins Rack springen
  await server.click();
  await expect(
    page.getByRole("heading", { level: 1, name: `server-${tag}` }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /^Kupfer .*1, frei, Weg zeigen$/ })
    .first()
    .click();
  const bubble = page.getByRole("dialog", {
    name: `server-${tag}, NIC 1`,
  });
  await expect(bubble.getByText("Frei, hier steckt kein Kabel.")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await bubble.getByRole("button", { name: "Beschriften" }).click();
  const label = page.getByRole("dialog", { name: /^Kupfer .*1$/ });
  await label.getByLabel(/Beschriftung/).fill("Uplink");
  await label.getByLabel("PoE", { exact: true }).selectOption("braucht");
  await label.getByLabel(/Standard/).selectOption("at");
  await expectNoA11yViolations(page);
  await label.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Der Anschluss ist gespeichert.")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Escape");
  await expect(bubble).toHaveCount(0);
  await page.getByRole("link", { name: "Im Rack zeigen" }).click();
  await expect(
    page.getByRole("link", { name: new RegExp(`^server-${tag}`) }),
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
  await postDevice(page, {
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
  const fresh = page.getByRole("dialog");
  await expect(fresh.getByLabel(/^Art/)).toHaveValue("");
  await fresh.getByRole("button", { name: "Modell anlegen" }).click();
  await expect(fresh.getByText("Wähl die Art.").first()).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-${tag}` }).click();

  // Anderes Modell wählen: Vorschau nennt Größe und Anschlüsse, nach dem Speichern gelten sie
  const other = models.models.find((entry) =>
    entry.name.startsWith("Patchfeld, 24 Kupfer"),
  )!;
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog");
  await edit
    .locator(".field, .combo-field")
    .filter({ hasText: "Modell (freiwillig)" })
    .getByRole("button", { name: "Ändern" })
    .click();
  await edit.getByPlaceholder("Modell oder Art …").fill(other.name);
  await edit.getByRole("option", { name: other.name }).first().click();
  await expect(edit.getByText(/^Anschlüsse: .*danach/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await edit.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText("Das Gerät ist gespeichert.")).toBeVisible();
  await expect(
    page.getByText(new RegExp(`^${other.name}`)).first(),
  ).toBeVisible();

  await page.getByRole("button", { name: "Bearbeiten" }).click();
  await page.getByRole("button", { name: "Gerät löschen" }).click();
  await confirmDialog(page, "Löschen");
  await expect(page).toHaveURL(/\/bestand\/racks\/geraete/);
  await expect(page.getByText(/ist gelöscht/)).toBeVisible();
});

/** Rolle wählen: wenige als Karten, viele (auch aus anderen Tests) mit Suche. */
async function chooseRole(dialog: Locator, name: string) {
  const card = dialog.getByRole("radio", { name, exact: true });
  const search = dialog.getByPlaceholder("Name der Rolle …");
  await expect(card.or(search).first()).toBeVisible();
  if (await card.count()) {
    await card.check();
  } else {
    await search.fill(name);
    await dialog.getByRole("option", { name, exact: true }).click();
  }
}

test("Rolle für Rack-Geräte: in den Stammdaten pflegen, am Gerät und für mehrere wählen", async ({
  page,
}, testInfo) => {
  const tag = `rolle-${tagOf(testInfo)}`;
  const [core, access] = [`Core-Switch ${tag}`, `Access-Switch ${tag}`];
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  // Reste eines früheren Laufs; die Geräte dazu sind schon weg
  const master = (await (
    await page.request.get("/api/inventory/master-data")
  ).json()) as { rack_roles: Named[] };
  for (const role of master.rack_roles.filter((entry) =>
    entry.name.includes(tag),
  )) {
    await page.request.delete(`/api/inventory/rack-roles/${role.id}`, {
      headers,
    });
  }

  // Stammdaten: zwei Rollen anlegen
  await page.goto("/bestand/stammdaten");
  const openRoles = () =>
    page.getByRole("button", { name: "Rollen für Infrastruktur" }).click();
  await openRoles();
  const list = page.getByRole("region", { name: "Rollen für Infrastruktur" });
  for (const name of [core, access]) {
    await list.getByLabel("Neue Rolle").fill(name);
    await list.getByRole("button", { name: "Hinzufügen" }).click();
    await expect(list.getByText(name)).toBeVisible();
  }
  const row = (name: string) =>
    list.getByRole("listitem").filter({ hasText: name });
  await row(core).getByRole("button", { name: "Bearbeiten" }).click();
  await list.getByRole("radio", { name: "Violett" }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await list.getByRole("button", { name: "Speichern" }).click();
  await expect(list.getByText(core)).toHaveClass(/bereich-violett/);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Am Gerät wählen
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const model = models.find((entry) => entry.name.startsWith("Switch"))!.id;
  for (const letter of ["a", "b"]) {
    await postDevice(page, {
      name: `switch-${letter}-${tag}`,
      model_id: model,
    });
  }
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-a-${tag}` }).click();
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  const form = page.getByRole("dialog");
  await chooseRole(form, core);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText("Das Gerät ist gespeichert.")).toBeVisible();
  await expect(
    page.getByRole("definition").filter({ hasText: core }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // In der Liste nach der Rolle suchen, für mehrere ändern, gruppieren
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(core);
  await expect(
    page.getByRole("link", { name: `switch-a-${tag}` }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: `switch-b-${tag}` })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("cell").filter({ hasText: core }).locator(".role-tag"),
  ).toHaveClass(/bereich-violett/);
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const bulk = page.getByRole("dialog", { name: "2 Geräte bearbeiten" });
  await bulk.getByLabel("Was ändern?").selectOption({ label: "Rolle" });
  await chooseRole(bulk, access);
  await expectNoA11yViolations(page);
  await bulk.getByRole("button", { name: "2 Geräte ändern" }).click();
  await expect(bulk).toHaveCount(0);
  await chooseView(page, "Gruppieren", "rolle");
  await expect(
    page.getByRole("button", { name: new RegExp(access) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Verwendet: löschen gesperrt; unbenutzt: löschen geht
  await page.goto("/bestand/stammdaten");
  await openRoles();
  await expect(
    row(access).getByRole("button", { name: "Löschen" }),
  ).toBeDisabled();
  await row(core).getByRole("button", { name: "Löschen" }).click();
  await confirmDialog(page, "Löschen");
  await expect(row(core)).toHaveCount(0);

  // Gleich am Gerät eine neue anlegen; fast gleiche Namen fallen auf
  const fresh = `Router ${tag}`;
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-a-${tag}` }).click();
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  await form.getByRole("button", { name: "neue Rolle" }).click();
  const newName = form.getByRole("textbox", { name: /^Neue Rolle/ });
  await newName.fill(access.replace("-", " "));
  await expect(
    form.getByRole("button", { name: `„${access}“ nehmen` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await newName.fill(fresh);
  await form.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(
    page.getByRole("definition").filter({ hasText: fresh }),
  ).toBeVisible();

  // Rack-Modelle: anlegen mit Farbe, umbenennen mit Hinweis, löschen
  await page.goto("/bestand/racks/modelle");
  const roles = page.getByRole("region", { name: /^Rollen/ });
  await expect(
    roles.getByRole("button", { name: `Rolle ${fresh} löschen` }),
  ).toBeDisabled();
  await roles.getByRole("button", { name: "Rolle anlegen" }).click();
  await form.getByRole("textbox", { name: /^Name/ }).fill(core);
  await form.getByRole("radio", { name: "Pink" }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Rolle anlegen" }).click();
  await expect(
    page.getByText(`Die Rolle „${core}“ ist angelegt.`),
  ).toBeVisible();
  await roles
    .getByRole("button", { name: `Rolle ${fresh} bearbeiten` })
    .click();
  await form.getByRole("textbox", { name: /^Name/ }).fill(`Gateway ${tag}`);
  await expect(
    form.getByText(/NetBox kennt nur den alten Namen/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(roles.getByText(`Gateway ${tag}`)).toBeVisible();
  await roles.getByRole("button", { name: `Rolle ${core} löschen` }).click();
  await confirmDialog(page, "Löschen");
  await expect(roles.getByText(core)).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await cleanUp(page, tag);
});

test("Kabelnummern: Vorgabe je Art ändern", async ({ page }) => {
  await loginAs(page, MANAGE, "Rita Rack");
  await page.goto("/bestand/racks/modelle");
  const numbers = page.getByRole("region", { name: /^Kabelnummern/ });
  await expect(
    numbers.getByText(/^Das nächste Kabel heißt LWL-/),
  ).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Kabelnummern ändern" });
  const power = dialog
    .getByRole("group", { name: "Strom" })
    .getByRole("checkbox", { name: "Nummern vergeben" });
  const save = async () => {
    await dialog.getByRole("button", { name: "Änderungen speichern" }).click();
    await expect(dialog).toHaveCount(0);
  };
  const open = () =>
    numbers.getByRole("button", { name: "Kabelnummern ändern" }).click();
  await open();
  await power.check();
  const prefix = dialog.getByRole("textbox", { name: "Präfix von Strom" });
  await prefix.fill("cu-");
  await dialog.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(
    dialog.getByText(/Das Präfix hat schon/).first(),
  ).toBeInViewport();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await prefix.fill("ST-");
  await save();
  await expect(numbers.getByText(/^Das nächste Kabel heißt ST-/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await open();
  await power.uncheck();
  await save();
  await expect(numbers.getByText("Ohne Nummer")).toBeVisible();

  // Wer nicht verwaltet, sieht sie nur
  await loginAs(page, ["Racks.Reader"], "Lea Liest");
  await page.goto("/bestand/racks/modelle");
  await expect(numbers.getByText("Ohne Nummer")).toBeVisible();
  await expect(numbers.getByRole("button", { name: /ändern/ })).toHaveCount(0);
});

test("Fotos je Modell: hochladen, am Gerät und im Rack ansehen, entfernen", async ({
  page,
}, testInfo) => {
  const tag = `foto-${tagOf(testInfo)}`;
  const model = `Modell ${tag}`;
  const photo = (side: string) =>
    page.getByRole("img", {
      name: `Foto des Modells von switch-${tag}, ${side}`,
    });
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const readModels = async () =>
    (
      (await (await page.request.get("/api/racks/modelle")).json()) as {
        models: Named[];
      }
    ).models;
  for (const old of (await readModels()).filter((row) => row.name === model)) {
    await page.request.delete(`/api/racks/modelle/${old.id}`, { headers });
  }
  const body = {
    name: model,
    kind: "switch",
    units: 1,
    half_depth: false,
    ports: [],
  };
  await post(page, "/api/racks/modelle", body);
  const id = (await readModels()).find((row) => row.name === model)!.id;

  const photoUrl = `/api/racks/modelle/${id}/foto/vorn`;

  // Hochladen; der Browser verkleinert das Bild
  await page.goto(`/bestand/racks/modelle?auswahl=modell-${id}`);
  const edit = page
    .getByRole("dialog", { name: `Modell ${model}` })
    .getByRole("button", { name: "Bearbeiten" });
  await expect(edit).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await edit.click();
  const dialog = page.getByRole("dialog").first();
  await dialog
    .getByRole("region", { name: "Vorderseite" })
    .getByRole("button", { name: "Foto hinzufügen" })
    .click();
  const photoWindow = page.getByRole("dialog", { name: /^Vorderseite/ });
  await photoWindow.getByLabel(/^Foto wählen/).setInputFiles({
    name: "bild.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg/>"),
  });
  await expect(
    photoWindow.getByText("Das geht nur mit PNG, JPEG oder WebP."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await photoWindow
    .getByLabel(/^Foto wählen/)
    .setInputFiles("tests/fixtures/modell-vorn.png");
  await expect(
    photoWindow.getByRole("button", { name: "Anschlüsse", exact: true }),
  ).toBeEnabled();
  // Je nach Fund steht das Fenster beim Zuschnitt oder schon bei den Anschlüssen
  await photoWindow
    .getByRole("button", { name: "Anschlüsse", exact: true })
    .click();
  await photoWindow.getByRole("button", { name: "Übernehmen" }).click();
  await expect(photoWindow).toHaveCount(0);
  await expect(dialog.getByAltText("Vorderseite, Vorschau")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText(`„${model}“ ist gespeichert.`)).toBeVisible();

  // Am Gerät: nur die Seite mit Foto
  const floor = await ownRoom(page, tag, []);
  const detail = (await (
    await page.request.post(`/api/inventory/floors/${floor}/rooms`, {
      data: {
        name: `Technik ${tag}`,
        x: 10,
        y: 10,
        w: 30,
        h: 30,
        kind: "serverraum",
      },
      headers,
    })
  ).json()) as { rooms: Named[] };
  const room = detail.rooms[0].id;
  await postOwned(page, "/api/racks/rack", {
    room_id: room,
    name: `R ${tag}`,
    units: 6,
  });
  const rack = (
    (await (await page.request.get(`/api/racks/raum/${room}`)).json()) as {
      racks: { rack: Named }[];
    }
  ).racks[0].rack.id;
  await postDevice(page, {
    name: `switch-${tag}`,
    model_id: id,
    place: { rack_id: rack, unit: 2 },
  });
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-${tag}` }).click();
  await expect(photo("Vorderseite")).toBeVisible();
  await expect
    .poll(() =>
      photo("Vorderseite").evaluate(
        (image) => (image as HTMLImageElement).naturalWidth,
      ),
    )
    .toBeGreaterThan(100);
  await expect(photo("Rückseite")).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Im Rack: Foto auf dem Platz, ausblendbar
  await page.goto(`/bestand/racks/raum/${room}`);
  await expect(page.locator(".rack-photo")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Fotos", exact: true }).click();
  await expect(page.locator(".rack-photo")).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Entfernen wirkt erst beim Speichern
  await page.goto(`/bestand/racks/modelle?auswahl=modell-${id}`);
  await edit.click();
  await page
    .getByRole("button", { name: "Foto der Vorderseite entfernen" })
    .click();
  await expect(page.getByText("Wird beim Speichern entfernt.")).toBeVisible();
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText(`„${model}“ ist gespeichert.`)).toBeVisible();
  await expect(
    page.getByRole("row", { name: new RegExp(model) }).getByText(/mit Foto/),
  ).toHaveCount(0);
  expect((await page.request.get(photoUrl)).status()).toBe(404);

  await cleanUp(page, tag);
  await page.request.delete(`/api/racks/modelle/${id}`, { headers });
});

test("Produktfoto am Modell: zuschneiden, zeichnen, Anschlüsse zuweisen", async ({
  page,
}, testInfo) => {
  const model = `Modell zuschnitt-${tagOf(testInfo)}`;
  await loginAs(page, ALL, "Rita Rack");
  const readModels = async () =>
    (
      (await (await page.request.get("/api/racks/modelle")).json()) as {
        models: Named[];
      }
    ).models.filter((row) => row.name === model);
  for (const old of await readModels()) {
    await page.request.delete(`/api/racks/modelle/${old.id}`, { headers });
  }
  await post(page, "/api/racks/modelle", {
    name: model,
    kind: "switch",
    units: 1,
    half_depth: false,
    ports: [],
  });
  const id = (await readModels())[0].id;

  // Produktbild mit Rand: Die Werkbank schneidet es zu und findet die Anschlüsse
  const dialog = page.getByRole("dialog", { name: /bearbeiten$/ });
  const front = page.getByRole("dialog", { name: /^Vorderseite/ });
  const back = page.getByRole("dialog", { name: /^Rückseite/ });
  const reopen = async () => {
    await page.goto(`/bestand/racks/modelle?auswahl=modell-${id}`);
    await page
      .getByRole("dialog", { name: `Modell ${model}` })
      .getByRole("button", { name: "Bearbeiten" })
      .click();
  };
  const open = (side: string) =>
    dialog
      .getByRole("region", { name: side })
      .getByRole("button", { name: /^Foto (hinzufügen|und Anschlüsse)/ })
      .click();
  await reopen();
  await open("Vorderseite");
  await front
    .getByLabel(/^Foto wählen/)
    .setInputFiles("tests/fixtures/modell-produktfoto.png");
  await expect(front.getByText("24-mal Kupfer", { exact: true })).toBeVisible();
  await expect(front.getByText("Trägt am Modell ein:")).toBeVisible();
  await front.getByRole("button", { name: "Zuschnitt" }).click();
  const corner = front.getByRole("button", { name: /^Ecke links oben/ });
  await corner.press("Shift+ArrowLeft");
  await corner.press("Shift+ArrowRight");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await front.getByRole("button", { name: "Weiter", exact: true }).click();
  await front.getByRole("button", { name: "Gezeichnet" }).click();
  await front.getByRole("button", { name: /^24-mal Kupfer/ }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Einzeichnen nur mit der Tastatur; Esc beendet es, das Fenster bleibt
  await front.getByRole("button", { name: /^Weitere Anschlüsse/ }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await front.getByRole("button", { name: /^Schuko-Steckdose/ }).press("Enter");
  await front.getByRole("button", { name: "Rahmen mit Pfeiltasten" }).click();
  await front
    .getByRole("button", { name: /^Rahmen, zweite Ecke/ })
    .press("Shift+ArrowRight");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Escape");
  await expect(front.getByText("Anschlüsse im Bild")).toBeVisible();
  await front.getByRole("button", { name: "Übernehmen" }).click();
  await expect(front).toHaveCount(0);

  // Rückseite: Stromeingänge erkannt, die Art der übrigen ist zu bestätigen
  await open("Rückseite");
  await back
    .getByLabel(/^Foto wählen/)
    .setInputFiles("tests/fixtures/modell-rueckseite.png");
  await expect(
    back.getByRole("button", { name: /^2-mal Kaltgeräte-Eingang/ }),
  ).toBeVisible();
  await back.getByRole("button", { name: "Übernehmen" }).click();
  await expect(back.getByText(/^Sag zuerst bei/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await back.getByRole("button", { name: /^Stacking/ }).click();
  await back.getByRole("button", { name: "Übernehmen" }).click();
  await expect(back).toHaveCount(0);
  // LWL: Die Form rät das Foto nicht, sie lässt sich in der Zeile wählen
  const fiber = dialog.getByRole("button", { name: /^Steckerform (ohne|LC)/ });
  await expect(fiber).toContainText("ohne Angabe");
  await fiber.click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: /^LC klein/ }).click();
  await expect(fiber).toBeFocused();
  const plug = dialog.getByRole("button", { name: /^Steckerform Kaltgeräte/ });
  await plug.click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: /^Kaltgeräte-Eingang C14/ }).click();
  await expect(plug).toBeFocused();
  await dialog.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText(`„${model}“ ist gespeichert.`)).toBeVisible();
  // Lage und Anschlüsse sind gespeichert, auch zum Weiterbearbeiten
  await reopen();
  await expect(dialog.getByText("24-mal Kupfer")).toBeVisible();
  await expect(dialog.getByText("4-mal LC")).toBeVisible();
  await expect(dialog.getByText("4-mal Stacking")).toBeVisible();
  await open("Rückseite");
  await expect(
    back.getByRole("button", { name: /^4-mal Stacking/ }),
  ).toBeVisible();
  await back.getByRole("button", { name: "Fotofenster schließen" }).click();
  await dialog.getByRole("button", { name: "Abbrechen" }).last().click();
  await expect(
    page.getByRole("dialog", { name: `Modell ${model}` }),
  ).toBeVisible();

  // Am Gerät: Klick auf einen Anschluss im Foto öffnet die Blase, am Handy nur die Kacheln
  const name = `switch-zuschnitt-${tagOf(testInfo)}`;
  await cleanUp(page, name);
  await postDevice(page, { name, model_id: id });
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(name);
  await page.getByRole("link", { name }).click();
  await expect(
    page.getByRole("img", { name: /^Foto des Modells.*Vorderseite/ }),
  ).toBeVisible();
  const spots = page.locator("[data-port-bild]");
  if (tagOf(testInfo) === "handy") {
    await expect(spots).toHaveCount(0);
  } else {
    await expect(spots).toHaveCount(34);
    // Kachel und Foto heben sich gegenseitig hervor, auch mit dem Fokus
    const tile = page.locator(
      `[data-port="${await spots.nth(4).getAttribute("data-port-bild")}"]`,
    );
    // Der Mauszeiger steht noch, wo der Link war; dort liegt jetzt vielleicht ein Anschluss
    await page.mouse.move(0, 0);
    await tile.focus();
    await expect(spots.nth(4)).toHaveAttribute("data-gezeigt");
    if (tagOf(testInfo) === "desktop") {
      await spots.nth(5).hover();
      await expect(spots.nth(4)).not.toHaveAttribute("data-gezeigt");
      await tile.hover();
      await expect(spots.nth(4)).toHaveAttribute("data-gezeigt");
    }
    await spots.nth(2).click();
    await expect(
      page.getByRole("dialog", { name: `${name}, Anschluss 3` }),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Mit echter Klickdauer: Drücken darf den Fokus nicht wegnehmen, sonst öffnet sie neu
    await spots.nth(2).click({ delay: 120 });
    await expect(page.getByRole("dialog")).toBeVisible();
    await spots.nth(2).click({ delay: 120 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await cleanUp(page, name);
  await page.request.delete(`/api/racks/modelle/${id}`, { headers });
});

test("IP-Adressen am Gerät: vergeben mit Zweck, zuordnen, lösen", async ({
  page,
}, testInfo) => {
  const tag = `ip-${tagOf(testInfo)}`;
  const third = { desktop: 61, tablet: 62 }[tagOf(testInfo)] ?? 63;
  const net = `10.97.${third}`;
  await loginAs(
    page,
    [...ALL, "Netz.Reader", "Netz.Editor", "Netz.Admin"],
    "Rita Rack",
  );
  await cleanUp(page, tag);
  const nets = (await (await page.request.get("/api/netz/netze")).json()) as {
    subnets: { id: number; cidr: string }[];
  };
  for (const old of nets.subnets.filter((entry) =>
    entry.cidr.startsWith(net),
  )) {
    await page.request.delete(`/api/netz/netze/${old.id}`, { headers });
  }
  await postOwned(page, "/api/netz/netze", { cidr: `${net}.0/28`, name: tag });
  const created = (await (
    await page.request.get("/api/netz/netze")
  ).json()) as { subnets: { id: number; cidr: string }[] };
  const subnet = created.subnets.find((entry) => entry.cidr.startsWith(net))!;
  await post(page, `/api/netz/netze/${subnet.id}/adressen`, {
    address: `${net}.5`,
    name: `mgmt-${tag}`,
  });
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  await postDevice(page, {
    name: `switch-${tag}`,
    model_id: models.models.find((entry) => entry.name.startsWith("Switch"))!
      .id,
  });

  // Beim Vergeben gleich mit Zweck, Gerät und Anschluss
  await page.goto(`/bestand/netz/netze/${subnet.id}?auswahl=neu`);
  let dialog = page.getByRole("dialog", { name: "Adresse vergeben" });
  await dialog.getByRole("textbox", { name: /^Name/ }).fill(`backup-${tag}`);
  await dialog.getByRole("combobox", { name: /^Zweck/ }).fill(`Backup ${tag}`);
  await dialog
    .getByRole("combobox", { name: /^Infrastruktur-Gerät/ })
    .fill(tag);
  await page.getByRole("option", { name: new RegExp(`switch-${tag}`) }).click();
  await dialog
    .getByRole("combobox", { name: /^Anschluss/ })
    .selectOption({ index: 1 });
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog
    .getByRole("button", { name: "Adresse vergeben", exact: true })
    .click();
  await expect(page.getByText(`${net}.1 ist vergeben.`)).toBeVisible();

  // Am Gerät eine zweite zuordnen, als Verwaltungsadresse
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-${tag}` }).click();
  await page.getByRole("tab", { name: "Geräteinfos" }).click();
  const table = page.getByRole("table", { name: /^IP-Adressen von/ });
  await expect(table.getByText(`Backup ${tag}`)).toBeVisible();
  await page.getByRole("button", { name: "Adresse zuordnen" }).click();
  dialog = page.getByRole("dialog", { name: `Adresse zu switch-${tag}` });
  // Die nächste freie ist schon vorgeschlagen, gleich zum Vergeben
  await expect(dialog.getByLabel(/^Neue Adresse/)).toHaveValue(`${net}.2`);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Schon eingetragene" }).click();
  await dialog.getByRole("combobox", { name: /^Adresse/ }).fill(`${net}.5`);
  await page.getByRole("option", { name: new RegExp(`mgmt-${tag}`) }).click();
  await dialog.getByRole("checkbox", { name: /Verwaltungsadresse/ }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Zuordnen", exact: true }).click();
  await expect(page.getByText(`${net}.5 ist zugeordnet.`)).toBeVisible();
  await expect(
    table.getByText("Verwaltungsadresse", { exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await page.getByRole("button", { name: `${net}.1 lösen` }).click();
  await confirmDialog(page, "Lösen");
  await expect(page.getByText(`${net}.1 ist gelöst.`)).toBeVisible();
  await expect(table.getByText(`Backup ${tag}`)).toHaveCount(0);

  // Ohne „Netz“ steht am Gerät nichts davon
  await loginAs(page, MANAGE, "Rolf Regal");
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: `switch-${tag}` }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "IP-Adressen" })).toHaveCount(
    0,
  );
  await expect(page.getByText(`${net}.5`)).toHaveCount(0);

  await loginAs(page, [...ALL, "Netz.Reader", "Netz.Admin"], "Rita Rack");
  await page.request.delete(`/api/netz/netze/${subnet.id}`, { headers });
  await cleanUp(page, tag);
});

/** Zwei Serverräume, je mit einem Rack, darin ein Switch und ein Patchfeld */
async function twoRooms(page: Page, tag: string, rooms: string[]) {
  const floor = await ownRoom(page, tag, rooms);
  const { rooms: drawn } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as {
    rooms: (Named & Record<"x" | "y" | "w" | "h", number>)[];
  };
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const model = (start: string) =>
    models.find((entry) => entry.name.startsWith(start))!.id;

  // Je Raum ein Rack mit Switch und Patchfeld
  const devices: Record<string, number> = {};
  for (const [index, name] of rooms.entries()) {
    const { id, x, y, w, h } = drawn.find((entry) => entry.name === name)!;
    const changed = await page.request.put(`/api/inventory/rooms/${id}`, {
      headers,
      data: { name, x, y, w, h, kind: "serverraum" },
    });
    expect(changed.ok()).toBe(true);
    await postOwned(page, "/api/racks/rack", {
      room_id: id,
      name: `R${index} ${tag}`,
      units: 12,
    });
    const { racks } = (await (await page.request.get("/api/racks")).json()) as {
      racks: Named[];
    };
    const rack = racks.find((entry) => entry.name === `R${index} ${tag}`)!.id;
    for (const [unit, [kind, start]] of (
      [
        ["switch", "Switch"],
        ["feld", "Patchfeld, 24 Kupfer"],
      ] as const
    ).entries()) {
      const device = `${kind}${index}-${tag}`;
      await postDevice(page, {
        name: device,
        model_id: model(start),
        place: { rack_id: rack, unit: 11 + unit },
      });
      const list = (await (
        await page.request.get("/api/racks/geraete")
      ).json()) as { devices: Named[] };
      devices[`${kind}${index}`] = list.devices.find(
        (entry) => entry.name === device,
      )!.id;
    }
  }
  return { drawn, devices };
}

test("VLANs an Anschlüssen: für mehrere eintragen, hervorheben, vom VLAN zum Switch", async ({
  page,
}, testInfo) => {
  const tag = `vl-${tagOf(testInfo)}`;
  const first = { desktop: 3101, tablet: 3111 }[tagOf(testInfo)] ?? 3121;
  await loginAs(
    page,
    [...MANAGE, "Netz.Reader", "Netz.Editor", "Netz.Admin"],
    "Rita Rack",
  );
  await cleanUp(page, tag);
  const listed = async () =>
    (
      (await (await page.request.get("/api/netz/vlans")).json()) as {
        vlans: (Named & { number: number })[];
      }
    ).vlans.filter(
      (entry) => entry.number >= first && entry.number < first + 2,
    );
  for (const old of await listed()) {
    await page.request.delete(`/api/netz/vlans/${old.id}`, { headers });
  }
  await postOwned(page, "/api/netz/vlans", { number: first, name: "Clients" });
  await postOwned(page, "/api/netz/vlans", {
    number: first + 1,
    name: "Telefone",
  });
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  await postDevice(page, {
    name: `switch-${tag}`,
    model_id: models.models.find((entry) => entry.name.startsWith("Switch"))!
      .id,
  });

  // Zwei Anschlüsse auf einmal
  await page.goto("/bestand/racks/geraete");
  await page.getByLabel("Suchen").fill(tag);
  await page.getByRole("link", { name: `switch-${tag}` }).click();
  await expect(page.getByText("VLANs an diesem Switch")).toHaveCount(0);
  await page.getByRole("button", { name: "Mehrere wählen" }).click();
  await page
    .getByRole("button", { name: /^Kupfer \(RJ45\) 1\b.*wählen$/ })
    .click();
  await page
    .getByRole("button", { name: /^Kupfer \(RJ45\) 2\b.*wählen$/ })
    .click();
  const bar = page.getByRole("region", { name: "Auswahl" });
  await expect(bar).toContainText("2 Anschlüsse ausgewählt");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await bar.getByRole("button", { name: "VLANs eintragen" }).click();
  const dialog = page.getByRole("dialog", { name: "VLANs an 2 Anschlüssen" });
  await dialog
    .getByRole("combobox", { name: "Untagged" })
    .selectOption({ label: `${first} Clients` });
  await dialog.getByRole("radio", { name: /^diese VLANs/ }).check();
  await dialog.getByRole("checkbox", { name: `${first + 1} Telefone` }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page.getByText("Die VLANs an 2 Anschlüssen sind gespeichert."),
  ).toBeVisible();

  // Übersicht am Switch: am Handy gleiche zusammen, sonst je Anschluss
  const table = page.getByRole("table", { name: /^Liste der VLANs/ });
  await page.getByRole("button", { name: "Gleiche zusammen" }).click();
  await expect(table.getByRole("row", { name: /1-2/ })).toContainText(
    `${first} Clients`,
  );
  await page.getByRole("button", { name: "Je Anschluss" }).click();
  await expect(page).toHaveURL(/ansicht=anschluss/);
  await expect(table.getByRole("row", { name: /Clients/ })).toHaveCount(2);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Hervorheben: nur die Anschlüsse dieses VLANs
  await page
    .getByRole("list", { name: "VLAN hervorheben" })
    .getByRole("button", { name: `${first + 1} Telefone` })
    .click();
  await expect(page).toHaveURL(/[?&]vlan=\d+/);
  await expect(page.getByText("tagged (T) an 1-2")).toBeVisible();
  await expect(page.locator(".port-tile[data-vlan]")).toHaveCount(2);
  await page.getByRole("button", { name: "Je VLAN" }).click();
  await expect(table.getByRole("row", { name: /Telefone/ })).toContainText(
    "1-2",
  );
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Ein einzelner Anschluss gibt alle weiter
  await page
    .getByRole("button", { name: /^Kupfer \(RJ45\) 3\b.*Weg zeigen$/ })
    .click();
  await page.getByRole("button", { name: "VLANs eintragen" }).click();
  const single = page.getByRole("dialog", { name: "VLANs an Anschluss 3" });
  await single.getByRole("radio", { name: /^alle/ }).check();
  await single.getByRole("button", { name: "Speichern" }).click();
  await expect(single).toBeHidden();
  await expect(
    page.getByRole("dialog", { name: /Anschluss 3$/ }),
  ).toBeVisible();
  await expect(page.getByText("alle VLANs", { exact: true })).toBeVisible();

  // Farbe des VLANs ändern, sie gilt auch am Anschluss
  await page.goto(`/bestand/netz/vlans/${(await listed())[0].id}`);
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: `VLAN ${first} bearbeiten` });
  await edit.getByText("Violett", { exact: true }).click();
  await expect(edit.getByRole("radio", { name: "Violett" })).toBeChecked();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await edit.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.locator("h1 .bereich-violett")).toBeVisible();

  // Vom VLAN zum Switch
  await page.goto("/bestand/netz/vlans");
  await page.getByLabel("Suchen").fill(String(first + 1));
  await page.getByRole("link", { name: `${first + 1} Telefone` }).click();
  const ports = page.getByRole("table", { name: "Anschlüsse" });
  await expect(ports).toContainText("1-2");
  await expect(
    page.getByText(/Läuft außerdem über Anschlüsse, die alle/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await ports.getByRole("link", { name: `switch-${tag}` }).click();
  await expect(page).toHaveURL(/\/geraete\/\d+\?vlan=\d+$/);

  // Löschen nennt die Anschlüsse
  await page.goBack();
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "VLAN löschen" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("2 Anschlüssen");
  await confirmDialog(page, "Löschen");
  await expect(page).toHaveURL(/\/bestand\/netz\/vlans$/);
  await cleanUp(page, tag);
  for (const old of await listed()) {
    await page.request.delete(`/api/netz/vlans/${old.id}`, { headers });
  }
});

test("Feste Leitung: Prüfprotokoll hochladen und löschen, Fasertyp einzeln und gesammelt", async ({
  page,
}, testInfo) => {
  const tag = `pp-${tagOf(testInfo)}`;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const { devices } = await twoRooms(page, tag, [
    `Server ${tag}`,
    `Etage ${tag}`,
  ]);
  const ends: number[] = [];
  for (const device of [devices.feld0, devices.feld1]) {
    await page.request.put(`/api/racks/geraete/${device}/anschluesse`, {
      headers,
      data: { groups: [{ kind: "lwl", count: 12 }] },
    });
    const { ports } = (await (
      await page.request.get(`/api/racks/geraete/${device}`)
    ).json()) as { ports: { ports: Named[] }[] };
    ends.push(ports[0].ports[0].id);
  }
  await post(page, "/api/racks/strecken", {
    name: `S ${tag}`,
    a_port_id: ends[0],
    b_port_id: ends[1],
    count: 12,
  });
  const list = `/bestand/racks/kabel?reiter=fest&q=${encodeURIComponent(tag)}`;
  await page.goto(list);
  await page.getByRole("link", { name: `S ${tag}`, exact: true }).click();
  await page.getByRole("button", { name: "Prüfprotokoll hochladen" }).click();
  const upload = page.getByRole("dialog", { name: /^Prüfprotokoll zu/ });
  await upload.locator('input[type="file"]').setInputFiles({
    name: "messung.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"),
  });
  await upload.getByLabel(/^Gemessen am/).fill("2026-05-04");
  await upload.getByText("Mit Mängeln", { exact: true }).click();
  await upload.getByText("Einzelne Nummern", { exact: true }).click();
  await upload.getByLabel(/^Nummern/).fill("1-2");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await upload.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect(
    page.getByText("Das Prüfprotokoll ist hochgeladen."),
  ).toBeVisible();
  const report = page.getByRole("link", { name: /^Ansehen.*Nr\. 1-2/ });
  const file = await page.request.get(
    (await report.getAttribute("href")) ?? "",
  );
  expect(file.headers()["content-type"]).toBe("application/pdf");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: /^Löschen: Prüfprotokoll/ }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Löschen" })
    .click();
  await expect(
    page.getByText("Zu dieser Leitung gibt es noch kein Prüfprotokoll."),
  ).toBeVisible();

  // Ein lesbares Protokoll füllt die Maske aus; gespeichert wird erst beim Hochladen
  await page.getByRole("button", { name: "Prüfprotokoll hochladen" }).click();
  await upload
    .locator('input[type="file"]')
    .setInputFiles("tests/fixtures/pruefprotokoll.pdf");
  await expect(upload.getByText("EXFO: 24 Fasern gelesen.")).toBeVisible();
  await expect(upload.getByLabel(/^Gemessen am/)).toHaveValue("2026-05-12");
  await expect(
    upload.getByText("24 Fasern gehören zu Nr. 1-12."),
  ).toBeVisible();
  await expect(upload.getByText("24 bestanden, 1 auffällig")).toBeVisible();
  await expect(upload.getByRole("row")).toHaveCount(2);
  await upload.getByRole("button", { name: "Alle (24)" }).click();
  await expect(upload.getByRole("row")).toHaveCount(25);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await upload.getByRole("button", { name: "Hochladen", exact: true }).click();
  await expect(upload).toBeHidden();
  await expect(
    page.getByText("EXFO, 24 Fasern: 24 bestanden, 1 auffällig"),
  ).toBeVisible();
  await expect(page.getByText("142 m, höchstens 0,98 dB")).toBeVisible();
  await page.getByText("Messwerte je Faser", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Nur auffällige (1)" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Fasertyp an der Leitung, danach gesammelt ein anderer. Erst mit ihm lässt sich sagen, was
  // die Leitung schafft.
  const reach = page.getByRole("region", { name: "Was die Leitung schafft" });
  await reach.getByRole("button", { name: "Fasertyp eintragen" }).click();
  const edit = page.getByRole("dialog", { name: "Feste Leitung bearbeiten" });
  await edit.getByLabel(/^Fasertyp/).selectOption("os2");
  await expectNoA11yViolations(page);
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText(/LWL Singlemode OS2/)).toBeVisible();
  await expect(reach.getByText(/Dazu passen LR-Module/)).toBeVisible();
  await expect(reach.getByText("voraussichtlich", { exact: true })).toHaveCount(
    5,
  );
  await expect(reach.getByText("Nr. 1-12", { exact: false })).toBeVisible();
  await reach.getByText("So ist das gerechnet").click();
  await expect(reach.getByRole("cell", { name: "10GBASE-LR" })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.goto(`${list}&schafft=100`);
  await expect(page.getByText(/voraussichtlich bis 100 Gbit\/s/)).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto(list);
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const bulk = page.getByRole("dialog", {
    name: "1 feste Leitung bearbeiten",
  });
  await bulk.getByLabel(/^Fasertyp/).selectOption("om4");
  await expect(bulk.getByText(/Singlemode OS2/).last()).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await bulk.getByRole("button", { name: "1 feste Leitung ändern" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Multimode OM4").first()).toBeVisible();

  // In der Kabelansicht des Raums ist Multimode eine eigene Art zum Ausblenden
  const { racks } = (await (await page.request.get("/api/racks")).json()) as {
    racks: (Named & { room: Named })[];
  };
  const own = racks.find((rack) => rack.name.includes(tag))!;
  await page.goto(`/bestand/racks/raum/${own.room.id}?ansicht=kabel`);
  const lines = page.locator('.cable-pale path[data-faser="multi"]');
  await expect(lines).toHaveCount(12);
  await expectNoA11yViolations(page);
});

test("Kabel und feste Leitungen: zwei Räume verbinden, Weg ansehen, trennen", async ({
  page,
}, testInfo) => {
  // Viele Schritte in einem Ablauf: dauert in der CI schon ohne Fehler knapp 30 Sekunden
  test.setTimeout(90_000);
  const tag = `k-${tagOf(testInfo)}`;
  const rooms = [`Server ${tag}`, `Etage ${tag}`];
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const { drawn, devices } = await twoRooms(page, tag, rooms);

  // Feste Leitung zwischen den beiden Patchfeldern anlegen
  await loginAs(page, MANAGE, "Rita Rack");
  await page.goto("/");
  await openPage(page, "IT-Bestand", "Kabel");
  await expect(page).toHaveURL(/\/bestand\/racks\/kabel$/);
  await page.getByRole("tab", { name: /^Feste Leitungen/ }).click();
  await expect(page).toHaveURL(/\?reiter=fest$/);
  await page.getByRole("button", { name: "Feste Leitung anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Feste Leitung anlegen" });
  await form.getByLabel(/^Name/).fill(`S ${tag}`);
  const choose = async (label: string, name: string) => {
    const card = form
      .getByRole("group", { name: new RegExp(`^${label}`) })
      .getByRole("radio", { name: new RegExp(name) });
    const search = form.getByRole("combobox", {
      name: new RegExp(`^${label}(?!:)`),
    });
    await expect(card.or(search).first()).toBeVisible();
    if (await card.count()) {
      await card.check();
    } else {
      await search.fill(name);
      await form.getByRole("option", { name: new RegExp(name) }).click();
    }
  };
  await choose("Von Patchfeld", `feld0-${tag}`);
  await choose("Nach Patchfeld", `feld1-${tag}`);
  await expect(form.getByLabel(/^Anzahl/)).toHaveValue("24");
  await expect(form.getByText(/führt der Reihe nach zu/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Feste Leitung anlegen" }).click();
  await expect(page.getByText("Die feste Leitung ist angelegt.")).toBeVisible();
  await page.getByLabel("Suchen").fill(tag);
  await expect(page.getByText("0 von 24")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // PoE für die ersten Anschlüsse des zweiten Switches, falsche Nummern lehnt die Maske ab
  await page.goto(`/bestand/racks/geraete/${devices.switch1}`);
  await page.getByRole("button", { name: "Anschlüsse ändern" }).click();
  const ports = page.getByRole("dialog");
  await ports
    .getByLabel("PoE", { exact: true })
    .first()
    .selectOption("braucht");
  await ports.getByLabel("Nur Nummern").fill("1-99");
  await ports.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(
    ports.getByText(/Trag für PoE Nummern von 1 bis/),
  ).not.toHaveCount(0);
  await ports.getByLabel("Nur Nummern").fill("1-4");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await ports.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(
    page.getByText("braucht PoE an 1-4", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: /^Kupfer .*1, braucht PoE, frei/ })
      .first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Vom Switch ins Patchfeld, dann am offenen Ende im anderen Raum weiter
  await page.goto(`/bestand/racks/geraete/${devices.switch0}`);
  await page
    .getByRole("button", { name: /^Kupfer .*1, frei, Weg zeigen$/ })
    .first()
    .scrollIntoViewIfNeeded();
  const scrolled = () => page.evaluate(() => window.scrollY);
  const before = await scrolled();
  await page
    .getByRole("button", { name: /^Kupfer .*1, frei, Weg zeigen$/ })
    .first()
    .click();
  const bubble = page.getByRole("dialog", {
    name: `switch0-${tag}, Anschluss 1`,
    exact: true,
  });
  // Die Blase steht am Anschluss, die Seite bleibt stehen
  await expect(bubble.getByRole("button", { name: "Verbinden" })).toBeVisible();
  await expect(bubble).toBeInViewport({ ratio: 1 });
  expect(await scrolled()).toBe(before);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  const connect = async (target: string) => {
    const dialog = page.getByRole("dialog", { name: /verbinden$/ });
    await dialog.getByRole("radio", { name: new RegExp(target) }).check();
    // Das Gerät am anderen Ende steht mit seinen Anschlüssen da, der erste freie ist gewählt
    await expect(
      dialog.getByRole("button", { name: /^Kupfer .*1, frei/ }).first(),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByText(/^Gewählt: Anschluss 1/)).toBeVisible();
    const number = await dialog
      .getByText(/^Das Kabel bekommt die Nummer/)
      .locator("strong")
      .innerText();
    expect(number).toMatch(/^CU-\d{4,}$/);
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
    await dialog
      .getByRole("button", { name: /^Verbinden( und schließen)?$/ })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByText(`Das Kabel ${number} ist eingetragen.`),
    ).toBeVisible();
    return number;
  };
  await bubble.getByRole("button", { name: "Verbinden" }).click();
  const first = await connect(`feld0-${tag}`);
  await expect(bubble.getByText(`Kabel ${first}`)).toBeVisible();
  // Die Prüfung im Fenster hat nach oben gescrollt; dort bleibt die Seite
  expect(await scrolled()).toBe(0);
  const way = page.getByRole("region", { name: /^Weg ab/ });
  await bubble.getByRole("button", { name: "Ganzer Weg" }).click();
  await expect(way.getByRole("heading", { level: 3 })).toHaveCount(2);
  await way.getByRole("button", { name: "Hier weiter verbinden" }).click();
  // Der erste Switch liefert kein PoE: nur ein Hinweis, verbinden geht trotzdem
  const next = page.getByRole("dialog", { name: /verbinden$/ });
  await next.getByRole("radio", { name: new RegExp(`switch1-${tag}`) }).check();
  await expect(next.getByText(/liefert aber keins/)).toBeVisible();
  await connect(`switch1-${tag}`);
  await expect(way.getByText(/liefert aber keins/)).toBeVisible();
  await expect(way.getByRole("listitem").getByRole("link")).toContainText([
    `switch0-${tag}`,
    `feld0-${tag}`,
    `S ${tag}`,
    `feld1-${tag}`,
    `switch1-${tag}`,
  ]);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Die Adresse trägt den Anschluss: Nach dem Neuladen steht die Blase wieder da
  await page.reload();
  await expect(
    bubble.getByText(new RegExp(`bis switch1-${tag}`)),
  ).toBeVisible();
  await expect(bubble).toBeInViewport({ ratio: 1 });

  // Raumansicht mit Kabeln: derselbe Weg gezeichnet, das Ziel-Rack hinter dem Trenner
  const { id: firstRoom } = drawn.find((entry) => entry.name === rooms[0])!;
  await page.goto(`/bestand/racks/raum/${firstRoom}`);
  await page.getByRole("button", { name: "Kabel", exact: true }).click();
  const drawing = page.getByRole("img", { name: /Racks nebeneinander/ });
  await expect(drawing).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page
    .getByRole("combobox", { name: "Gerät" })
    .selectOption({ label: `switch0-${tag}` });
  await expect(page.getByText(/^1 von \d+ Anschlüssen belegt/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page
    .getByRole("button", { name: new RegExp(`feld0-${tag}, Anschluss 1`) })
    .click();
  const cables = page.getByRole("region", { name: "Kabel im Raum" });
  // Mit „Von“ am Anfang: Der Satz für Screenreader nennt denselben Weg und kommt mal früher, mal
  // später
  await expect(
    cables.getByText(new RegExp(`^Von .* bis switch1-${tag}`)),
  ).toBeVisible();
  await expect(
    drawing.getByText(new RegExp(`R1 ${tag}`)).last(),
  ).toBeInViewport();
  await expect(drawing.locator("[data-weg]")).toHaveCount(3);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Freie Fläche: hineinzoomen, dann alles zurückholen
  const all = page.getByRole("button", { name: "Alles zeigen" });
  await page.getByRole("button", { name: "Vergrößern" }).click();
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expectNoA11yViolations(page);
  // Vollbild: füllt das Fenster, Esc im Dialog hebt erst die Auswahl auf
  const full = page.getByRole("button", { name: "Vollbild" });
  await full.click();
  const dialog = page.getByRole("dialog", { name: "Kabel im Raum" });
  await expect(dialog).toBeVisible();
  const size = page.viewportSize()!;
  await expect
    .poll(async () => (await dialog.boundingBox())?.width)
    .toBeGreaterThanOrEqual(size.width);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await full.click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawing.locator("[data-weg]")).toHaveCount(0);
  if (testInfo.project.name === "desktop") {
    // Mit der Maus: Der Anschluss leuchtet beim Darüberfahren und bleibt nach dem Klick gewählt
    const port = drawing.locator(".cable-port[data-belegt]").first();
    await port.scrollIntoViewIfNeeded();
    const box = (await port.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(drawing.locator("[data-weg]")).not.toHaveCount(0);
    // Der Weg führt in einen anderen Raum: Dessen Racks kommen nach und ändern die Zeichnung
    const otherRoom = page.waitForResponse((response) =>
      /\/api\/racks\/raum\/\d+\/kabel$/.test(response.url()),
    );
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(/anschluss=\d+/);
    await (await otherRoom).finished();
    // Mit der rechten Maustaste verschieben, auch über den Rand hinaus; ein Klick ist das nicht
    const frame = page.getByRole("region", {
      name: "Zeichnung der Racks mit Kabeln",
    });
    const url = page.url();
    // Ohne Fahrt und Nachlauf, sonst misst der Test mitten in der Bewegung
    await page.emulateMedia({ reducedMotion: "reduce" });
    await all.click();
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await frame.scrollIntoViewIfNeeded();
    let last = "";
    await expect
      .poll(
        async () => {
          const now = JSON.stringify(await drawing.boundingBox());
          const still = now === last;
          last = now;
          return still;
        },
        { intervals: [150] },
      )
      .toBe(true);
    const area = (await frame.boundingBox())!;
    const before = (await drawing.boundingBox())!;
    await page.mouse.move(area.x + 100, area.y + 200);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(area.x + 220, area.y + 260, { steps: 4 });
    const after = (await drawing.boundingBox())!;
    await page.mouse.up({ button: "right" });
    expect(after.x - before.x).toBeCloseTo(120, 0);
    expect(after.y - before.y).toBeCloseTo(60, 0);
    expect(page.url()).toBe(url);
  }
  await page.goto(`/bestand/racks/geraete/${devices.switch0}`);
  await page
    .getByRole("button", { name: /verbunden mit .*, Weg zeigen$/ })
    .click();
  await bubble.getByRole("button", { name: "Ganzer Weg" }).click();

  // Belegung der festen Leitung
  await way.getByRole("link", { name: `S ${tag}` }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `S ${tag}` }),
  ).toBeVisible();
  await expect(page.getByText(/1 von 24 belegt/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Verbindungen: ein Weg durch beide Patchfelder ist eine Zeile, an beiden Enden gezeigt
  await page.goto("/bestand/racks/kabel");
  await page.getByLabel("Suchen").fill(tag);
  await expect(
    page.getByRole("tab", { name: "Verbindungen (1)" }),
  ).toBeVisible();
  const lines = page.getByRole("button", { name: /^Anschluss 1/ });
  await expect(lines).toHaveCount(2);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await lines.first().click();
  const whole = page.getByRole("dialog", {
    name: `Verbindung switch0-${tag} nach switch1-${tag}`,
  });
  await expect(
    whole.getByRole("button", { name: /^Kabel bearbeiten/ }),
  ).toHaveCount(2);
  await expect(
    whole.getByRole("link", { name: new RegExp(`^feld1-${tag}`) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Escape");

  // Feste Leitungen: die belegte Nummer führt zu derselben Verbindung, die Suche bleibt
  await page.getByRole("tab", { name: "Feste Leitungen (1)" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: /^1, belegt: / }).click();
  await expect(whole).toBeVisible();
  await page.keyboard.press("Escape");

  // Kabelliste: jedes Patchkabel für sich, das Blatt zeigt den ganzen Weg
  await page.getByRole("tab", { name: "Kabelliste (2)" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: new RegExp(`^${first}`) }).click();
  const sheet = page.getByRole("dialog", { name: `Patchkabel ${first}` });
  await expect(
    sheet.getByRole("link", { name: new RegExp(`^switch1-${tag}`) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await sheet.getByRole("button", { name: "Kabel bearbeiten" }).click();
  const naming = page.getByRole("dialog", { name: "Kabel bearbeiten" });
  await naming.getByLabel(/^Bezeichnung/).fill(`K ${tag}`);
  await naming.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Das Kabel ist gespeichert.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(`K ${tag}`, { exact: true })).toBeVisible();

  // Nur lesen: Weg ja, ändern nein
  await loginAs(page, ["Racks.Reader"], "Lea Liest");
  await page.goto(`/bestand/racks/geraete/${devices.switch1}`);
  await page
    .getByRole("button", { name: /verbunden mit .*, Weg zeigen$/ })
    .click();
  await page.getByRole("button", { name: "Ganzer Weg" }).click();
  await expect(way.getByRole("heading", { level: 3 })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Kabel trennen" })).toHaveCount(
    0,
  );

  // Trennen: der Rest des Weges bleibt
  await loginAs(page, MANAGE, "Rita Rack");
  await page.goto(`/bestand/racks/geraete/${devices.switch0}`);
  await page
    .getByRole("button", { name: /verbunden mit .*, Weg zeigen$/ })
    .click();
  await bubble.getByRole("button", { name: "Kabel trennen" }).click();
  await confirmDialog(page, "Kabel trennen");
  await expect(page.getByText("Das Kabel ist getrennt.")).toBeVisible();
  await expect(bubble.getByText("Frei, hier steckt kein Kabel.")).toBeVisible();

  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
});

test("Viele Räume: auf der Seite „Racks“ finden, über den Titel wechseln, verbundene dazu", async ({
  page,
}, testInfo) => {
  const phone = tagOf(testInfo) === "handy";
  const tag = `w-${tagOf(testInfo)}`;
  const rooms = [`Server ${tag}`, `Etage ${tag}`] as const;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const { devices } = await twoRooms(page, tag, [...rooms]);
  const firstPort = async (device: number) => {
    const { ports } = (await (
      await page.request.get(`/api/racks/geraete/${device}`)
    ).json()) as { ports: { ports: { id: number }[] }[] };
    return ports[0].ports[0].id;
  };
  await post(page, "/api/racks/strecken", {
    name: `S ${tag}`,
    a_port_id: await firstPort(devices.feld0),
    b_port_id: await firstPort(devices.feld1),
    count: 24,
  });

  // Die Seite beginnt mit den Räumen und ihren Racks; „Tabelle“ ist die zweite Ansicht
  await loginAs(page, ["Racks.Reader"], "Lea Liest");
  await page.goto("/bestand/racks");
  await page.getByLabel("Suchen").fill(tag);
  const cards = page.locator(".room-tile");
  await expect(cards).toHaveCount(2);
  await expect(cards.first().locator(".mini-rack")).toHaveCount(1);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Suche und „Platz für“ gelten auch in der Tabelle
  if (phone) await page.getByRole("button", { name: /Filter/ }).click();
  await page.getByLabel("Platz für").selectOption("2");
  if (phone) await page.keyboard.press("Escape");
  await expect(cards.first()).toContainText(/bis \d+(,5)? HE/);
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Tabelle" }).click();
  await expect(page.getByText(/^2 von \d+ Racks$/)).toBeVisible();
  // Nach Standort gruppiert: ein Kopf für beide Räume, der Raum steht am Rack
  await expect(page.locator("tr.group-head")).toHaveCount(1);
  await expect(
    page.locator(".when-narrow:visible, td[data-label='Raum']:visible", {
      hasText: rooms[0],
    }),
  ).toHaveCount(1);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Übersicht", exact: true }).click();
  await cards
    .filter({ hasText: rooms[0] })
    .getByRole("link", { name: rooms[0] })
    .first()
    .click();

  // Der Titel öffnet die Auswahl, verbundene Räume stehen oben
  const title = (name: string) =>
    page.getByRole("button", { name: `Serverraum ${name}, Raum wechseln` });
  await page.getByRole("button", { name: "Kabel", exact: true }).click();
  await title(rooms[0]).click();
  const picker = phone
    ? page.getByRole("dialog", { name: "Raum wechseln" })
    : page.getByRole("group", { name: /Raum wechseln$/ });
  const linked = picker.getByRole("region", { name: "Verbundene Räume" });
  await expect(linked.getByRole("link")).toHaveCount(1);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(title(rooms[0])).toBeFocused();
  await title(rooms[0]).click();
  await linked.getByRole("link", { name: new RegExp(rooms[1]) }).click();
  await expect(title(rooms[1])).toBeVisible();
  await expect(picker).toHaveCount(0);
  // Die Darstellung bleibt
  await expect(page).toHaveURL(/ansicht=kabel/);

  // Alle verbundenen Räume auf einmal daneben stellen
  await page.getByRole("button", { name: "Räume auswählen" }).click();
  const others = page.getByRole(phone ? "dialog" : "group", {
    name: "Räume auswählen",
  });
  await others.getByRole("button", { name: "Alle dazu" }).click();
  await expect(others.getByText("2 von höchstens 20 Räumen")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await others.getByRole("button", { name: "Fertig" }).click();
  await expect(page.getByRole("heading", { name: "2 Räume" })).toBeVisible();

  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
});

test("Kabel in 3D: Räume daneben stellen, Gerät wählen", async ({
  page,
}, testInfo) => {
  const tag = `d-${tagOf(testInfo)}`;
  const rooms = [`Server ${tag}`, `Etage ${tag}`] as const;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const { drawn } = await twoRooms(page, tag, [...rooms]);
  const { id: firstRoom } = drawn.find((entry) => entry.name === rooms[0])!;
  await page.goto(`/bestand/racks/raum/${firstRoom}?ansicht=kabel`);
  const drawing = page.getByRole("img", { name: /Racks nebeneinander/ });
  // Den zweiten Raum ganz daneben zeigen, dann beide in 3D
  await page.getByRole("button", { name: "Räume auswählen" }).click();
  // Am Handy ein Blatt von unten statt einer Fläche am Knopf
  const others = page.getByRole(
    testInfo.project.name === "handy" ? "dialog" : "group",
    { name: "Räume auswählen" },
  );
  await others.getByRole("checkbox", { name: new RegExp(rooms[1]) }).check();
  await expect(page.getByRole("heading", { name: "2 Räume" })).toBeVisible();
  // Klein gezeichnet steht der Name noch einmal größer über dem Rack
  await expect(drawing.getByText(new RegExp(`R1 ${tag}`)).last()).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await others.getByRole("button", { name: "Fertig" }).click();
  await page.getByRole("button", { name: "3D", exact: true }).click();
  const solid = page.getByRole("img", { name: /^Racks in 3D/ });
  await expect(solid).toBeVisible();
  await expect(page.getByRole("heading", { name: "2 Räume" })).toBeVisible();
  await page
    .getByRole("combobox", { name: "Gerät" })
    .selectOption({ label: `switch1-${tag}` });
  await page.getByRole("button", { name: "Zum Gerät" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.reload();
  await expect(solid).toBeVisible();
  await expect(
    page.getByRole("heading", { name: `switch1-${tag}` }),
  ).toBeVisible();

  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
});

test("Halbe Höheneinheiten eintragen und Geräte im Rack ziehen", async ({
  page,
}, testInfo) => {
  const tag = tagOf(testInfo);
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag);
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: (Named & Record<string, unknown>)[] };
  const room = detail.rooms[0];
  const marked = await page.request.put(`/api/inventory/rooms/${room.id}`, {
    headers,
    data: {
      name: room.name,
      x: 10,
      y: 10,
      w: 30,
      h: 30,
      kind: "serverraum",
    },
  });
  expect(marked.ok()).toBe(true);
  const racks: number[] = [];
  for (const name of [`Z1 ${tag}`, `Z2 ${tag}`]) {
    const rack = await postOwned(page, "/api/racks/rack", {
      room_id: room.id,
      name,
      units: 12,
    });
    racks.push(rack.id);
  }
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: (Named & { units: number; kind: string })[] };
  const model = models.find((entry) => entry.units === 1)!;
  const names = [`oben ${tag}`, `unten ${tag}`];
  for (const [index, name] of names.entries()) {
    await postDevice(page, {
      name,
      model_id: model.id,
      place: { rack_id: racks[0], unit: index === 0 ? 12 : 3 },
    });
  }

  await page.goto(`/bestand/racks/raum/${room.id}`);
  const view = (rack: number) => page.locator(`[data-rack-rahmen="${rack}"]`);
  const below = view(racks[0]).getByRole("link", { name: names[1] });
  await expect(below).toBeVisible();

  // Umsetzen im Fenster: auch auf eine halbe Höheneinheit
  await below.click();
  await page.getByRole("button", { name: "Platz ändern" }).click();
  const form = page.getByRole("dialog", { name: `${names[1]}: Platz ändern` });
  const unit = form.getByLabel(/Unterste Höheneinheit/);
  await expect(form.getByText("Frei für diese Größe: 1 bis 11.")).toBeVisible();
  await expect(form.locator(".rack-pick-old")).toHaveText("bisher hier");
  await expectNoA11yViolations(page);
  await unit.fill("4,3");
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(unit).toHaveAttribute("aria-invalid", "true");
  await unit.fill("4,5");
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form).toBeHidden();
  await page.getByRole("link", { name: "Im Rack zeigen" }).click();
  await expect(below).toContainText("HE 4,5 bis 5 (1 HE)");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Ziehen: am PC in das Rack daneben, sonst mit dem Finger am Griff im selben Rack
  const touch = testInfo.project.name !== "desktop";
  const target = view(touch ? racks[0] : racks[1]);
  const goal = target.locator('[data-he="7"]');
  await goal.evaluate((mark) => mark.scrollIntoView({ block: "center" }));
  const grip = await below.locator(".rack-grip").boundingBox();
  const mark = await goal.boundingBox();
  const from = { x: grip!.x + grip!.width / 2, y: grip!.y + grip!.height / 2 };
  const to = { x: from.x + mark!.x - grip!.x + 60, y: mark!.y + 12 };
  if (touch) {
    const client = await page.context().newCDPSession(page);
    const send = (
      type: "touchStart" | "touchMove" | "touchEnd",
      at?: typeof to,
    ) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at ? [at] : [],
      });
    await send("touchStart", from);
    for (const part of [0.3, 0.6, 1]) {
      await send("touchMove", {
        x: from.x + (to.x - from.x) * part,
        y: from.y + (to.y - from.y) * part,
      });
    }
    await expect(page.locator(".rack-ghost")).toContainText("HE 7");
    await send("touchEnd");
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await expect(page.locator(".rack-ghost")).toContainText("HE 7");
    await page.mouse.up();
  }
  await expect(target.getByRole("link", { name: names[1] })).toContainText(
    "HE 7",
  );
  // Loslassen öffnet das Gerät nicht
  await expect(page).toHaveURL(new RegExp(`/raum/${room.id}`));
  const undo = page.getByRole("button", { name: "Rückgängig" });
  await expect(undo).toBeVisible();
  await expectNoA11yViolations(page);
  await undo.click();
  await expect(below).toContainText("HE 4,5 bis 5 (1 HE)");
  await expect(below).toBeFocused();
  await cleanUp(page, tag);
});

test("Switch-Stack: anlegen über zwei Räume, im Rack und in der Liste sehen, auflösen", async ({
  page,
}, testInfo) => {
  const tag = `st-${tagOf(testInfo)}`;
  const rooms = [`Server ${tag}`, `Etage ${tag}`];
  const stack = `Stack ${tag}`;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag, rooms);
  const { rooms: drawn } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as {
    rooms: (Named & Record<"x" | "y" | "w" | "h", number>)[];
  };
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const model = models.find((entry) => entry.name.startsWith("Switch"))!.id;
  for (const [index, name] of rooms.entries()) {
    const { id, x, y, w, h } = drawn.find((entry) => entry.name === name)!;
    const changed = await page.request.put(`/api/inventory/rooms/${id}`, {
      headers,
      data: { name, x, y, w, h, kind: "serverraum" },
    });
    expect(changed.ok()).toBe(true);
    await postOwned(page, "/api/racks/rack", {
      room_id: id,
      name: `R${index} ${tag}`,
      units: 8,
    });
  }
  const { racks } = (await (await page.request.get("/api/racks")).json()) as {
    racks: Named[];
  };
  // Zwei im ersten Rack mit Lücke dazwischen, einer im anderen Raum
  for (const [number, rack, unit] of [
    [1, 0, 7],
    [2, 0, 3],
    [3, 1, 5],
  ]) {
    await postDevice(page, {
      name: `sw-${number}-${tag}`,
      model_id: model,
      place: {
        rack_id: racks.find((entry) => entry.name === `R${rack} ${tag}`)!.id,
        unit,
      },
    });
  }

  await page.goto("/bestand/racks/geraete");
  await page.getByRole("searchbox").fill(`sw-1-${tag}`);
  await page.getByRole("link", { name: `sw-1-${tag}` }).click();
  await page.getByRole("tab", { name: "Geräteinfos" }).click();
  await expect(page.getByText("gehört zu keinem Stack")).toBeVisible();
  await page.getByRole("button", { name: "Stack zuordnen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name des Stacks").fill(stack);
  for (const number of [2, 3]) {
    await dialog
      .getByRole("combobox", { name: "Switch dazunehmen" })
      .fill(`sw-${number}-${tag}`);
    await page.getByRole("option", { name: `sw-${number}-${tag}` }).click();
  }
  await dialog.getByRole("radio", { name: `Master: sw-2-${tag}` }).check();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Stack anlegen" }).click();
  await expect(page.getByText(`${stack} ist angelegt.`)).toBeVisible();

  const members = page.getByRole("list", { name: `Mitglieder von ${stack}` });
  await expect(members.getByRole("listitem")).toHaveCount(3);
  await expect(members.getByRole("listitem").nth(1)).toContainText("Master");
  await expect(members.getByRole("listitem").nth(2)).toContainText(
    `Raum ${rooms[1]}`,
  );
  // Der Streifen führt zu den anderen Mitgliedern
  await expect(page.getByRole("link", { name: /^Mitglied / })).toHaveCount(3);
  await expectControlsApart(page);
  await expectNoA11yViolations(page);

  // Verlauf nach Tagen, gefiltert
  await page.getByRole("tab", { name: "Verlauf" }).click();
  await expect(page).toHaveURL(/reiter=verlauf/);
  const history = page.getByRole("tabpanel", { name: "Verlauf" });
  await expect(history.getByText("Gerät angelegt")).toBeVisible();
  await expect(history.getByText(new RegExp(`${stack}.*1`))).toBeVisible();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);

  // Im Rack trägt jeder seine Nummer
  await page.getByRole("link", { name: "Im Rack zeigen" }).click();
  await expect(page.getByText(`${stack} · 1`)).toBeVisible();
  await expect(page.getByText(`${stack} · 2`)).toBeVisible();
  await expectNoA11yViolations(page);

  // In der Liste stehen sie als Block zusammen, einzeln mit Marke; nach Stack gruppiert
  await page.goto("/bestand/racks/geraete");
  await chooseStatus(page, "Anzeigen", "Im Stack");
  await page.getByRole("searchbox").fill(stack);
  await expect(
    page.getByRole("button", { name: new RegExp(`${stack}.*3 Switches`) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("searchbox").fill(`sw-3-${tag}`);
  await page
    .getByRole("button", { name: `Ganzen Stack zeigen: ${stack}` })
    .click();
  await expect(page.getByRole("link", { name: /^sw-/ })).toHaveCount(3);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("searchbox").fill(stack);
  await page.getByLabel("Stacks zusammen zeigen").uncheck();
  await expect(
    page.getByText(`${stack}, Mitglied 2 von 3 (Master)`),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByLabel("Stacks zusammen zeigen").check();
  await chooseView(page, "Gruppieren", "stack");
  await expect(
    page.getByRole("button", { name: new RegExp(stack) }).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("link", { name: `sw-3-${tag}` }).click();
  await page.getByRole("tab", { name: "Geräteinfos" }).click();
  await page.getByRole("button", { name: "Stack bearbeiten" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Stack auflösen" })
    .click();
  await confirmDialog(page, "Auflösen");
  await expect(page.getByText(`${stack} ist aufgelöst.`)).toBeVisible();
  await expect(page.getByText("gehört zu keinem Stack")).toBeVisible();
  await cleanUp(page, tag);
});

test("Standorte: andere Abteilung sieht Räume nach Art und Racks, sonst nichts", async ({
  page,
}, testInfo) => {
  const tag = tagOf(testInfo);
  const tech = `0.04 ${tag}`;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  // Beim zweiten Raum steht die Nutzung noch im Namen
  const floor = await ownRoom(page, tag, [tech, "0.07 - Kasse"]);
  const plan = await page.request.put(`/api/inventory/floors/${floor}/plan`, {
    headers: { ...headers, "Content-Type": "image/png" },
    data: png(200, 100),
  });
  expect(plan.ok()).toBe(true);
  const { rooms } = (await plan.json()) as { rooms: Named[] };
  const room = rooms.find((entry) => entry.name === tech)!;
  const box = { x: 10, y: 10, w: 30, h: 30 };
  const marked = await page.request.put(`/api/inventory/rooms/${room.id}`, {
    headers,
    data: { name: tech, kind: "serverraum", ...box },
  });
  expect(marked.ok()).toBe(true);
  await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `S ${tag}`,
    units: 12,
    area_id: null,
    note: "",
  });

  await loginAs(page, ["Racks.Reader"], "Tom Technik");
  await page.goto("/");
  await openPage(page, "IT-Bestand", "Standorte");
  await expect(
    page.getByRole("heading", { level: 1, name: "Standorte" }),
  ).toBeVisible();
  await page.goto(`/bestand/standorte/etage/${floor}`);
  const map = page.getByRole("group", { name: "Grundriss Erdgeschoss" });
  await expect(
    map.getByRole("button", { name: `${tech}, Serverraum` }),
  ).toBeVisible();
  await expect(page.getByText("Kasse")).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Büro: nur Nummer und Art
  await map.getByRole("button", { name: "0.07" }).click();
  const side = page.getByRole("region", { name: "Raum 0.07" });
  await expect(side.getByText(/wer „IT-Bestand“ lesen darf/)).toBeVisible();
  await expectNoA11yViolations(page);

  // Nur Technik: der gewählte Raum fällt weg
  await page.getByRole("button", { name: "Technik", exact: true }).click();
  await expect(side).toHaveCount(0);
  await expect(map.getByRole("button", { name: "0.07" })).toHaveCount(0);

  // Technikraum: Rack öffnen und zurück zum Grundriss
  await map.getByRole("button", { name: `${tech}, Serverraum` }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("link", { name: `S ${tag}` }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: tech }),
  ).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Standorte" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/bestand/standorte/etage/${floor}/raum/${room.id}$`),
  );

  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
});

test("Racks ordnen: mit Pfeilen und Ziehen, gilt im Raum, in der Übersicht und für alle", async ({
  page,
}, testInfo) => {
  const tag = tagOf(testInfo);
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag);
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: (Named & Record<string, unknown>)[] };
  const room = detail.rooms[0];
  await page.request.put(`/api/inventory/rooms/${room.id}`, {
    data: { ...room, kind: "serverraum" },
    headers,
  });
  const [a, b, c] = ["A", "B", "C"].map((name) => `${name} ${tag}`);
  for (const name of [a, b, c]) {
    await postOwned(page, "/api/racks/rack", {
      room_id: room.id,
      name,
      units: 12,
    });
  }
  const heads = page.getByRole("heading", { level: 2, name: /^Rack / });
  await page.goto(`/bestand/racks/raum/${room.id}`);
  await expect(heads).toHaveText([`Rack ${a}`, `Rack ${b}`, `Rack ${c}`]);

  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Racks ordnen" }).click();
  const dialog = page.getByRole("dialog", { name: "Racks ordnen" });
  const tiles = dialog.getByRole("listitem");
  await expect(tiles).toHaveCount(3);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Mit der Tastatur: C nach links, der Fokus bleibt am Knopf
  const left = dialog.getByRole("button", { name: `Rack ${c} nach links` });
  await left.focus();
  await page.keyboard.press("Enter");
  await expect(left).toBeFocused();
  await expect(dialog.getByRole("status")).toHaveText(
    `Rack ${c} steht jetzt auf Platz 2 von 3.`,
  );
  await expect(tiles).toContainText([a, c, b]);
  if (testInfo.project.name === "desktop") {
    await tiles
      .filter({ hasText: b })
      .getByText(b)
      .dragTo(tiles.filter({ hasText: a }).getByText(a), { steps: 8 });
    await expect(tiles).toContainText([b, a, c]);
    // Esc beim Ziehen bricht nur das Ziehen ab
    const from = (await tiles.nth(0).boundingBox())!;
    const to = (await tiles.nth(2).boundingBox())!;
    await page.mouse.move(from.x + 60, from.y + 50);
    await page.mouse.down();
    await page.mouse.move(to.x + 60, to.y + 50, { steps: 5 });
    await expect(tiles).toContainText([a, c, b]);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(tiles).toContainText([b, a, c]);
  } else {
    const up = dialog.getByRole("button", { name: `Rack ${b} nach links` });
    await up.click();
    await up.click();
    await expect(tiles).toContainText([b, a, c]);
  }
  await dialog.getByRole("button", { name: "Reihenfolge speichern" }).click();
  await expect(
    page.getByText("Die Reihenfolge der Racks ist gespeichert."),
  ).toBeVisible();
  const ordered = [`Rack ${b}`, `Rack ${a}`, `Rack ${c}`];
  await expect(heads).toHaveText(ordered);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Inzwischen hat jemand anderes geordnet: Nach der Meldung hilft erneutes Öffnen
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Racks ordnen" }).click();
  const seen = (await (
    await page.request.get(`/api/racks/raum/${room.id}`)
  ).json()) as { racks: { rack: Named }[] };
  const before = seen.racks.map((entry) => entry.rack.id);
  await page.request.put(`/api/racks/raum/${room.id}/reihenfolge`, {
    data: { rack_ids: [before[2], before[1], before[0]], before },
    headers,
  });
  await dialog.getByRole("button", { name: `Rack ${b} nach rechts` }).click();
  await dialog.getByRole("button", { name: "Reihenfolge speichern" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "inzwischen geändert. Öffne „Racks ordnen“ noch einmal.",
  );
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await confirmDialog(page, "Verwerfen");
  await expect(heads).toHaveText([`Rack ${c}`, `Rack ${a}`, `Rack ${b}`]);
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Racks ordnen" }).click();
  await expect(tiles).toContainText([c, a, b]);
  for (const name of [b, b, a]) {
    await dialog
      .getByRole("button", { name: `Rack ${name} nach links` })
      .click();
  }
  await dialog.getByRole("button", { name: "Reihenfolge speichern" }).click();
  await expect(heads).toHaveText(ordered);

  // Andere Person, nur lesen: dieselbe Reihenfolge, auch in der Übersicht, aber kein Ordnen
  await loginAs(page, ["Racks.Reader"], "Lea Liest");
  await page.goto(`/bestand/racks/raum/${room.id}`);
  await expect(heads).toHaveText(ordered);
  await expect(
    page.getByRole("button", { name: "Weitere Aktionen" }),
  ).toHaveCount(0);
  await page.goto("/bestand/racks?liste=racks");
  await page.getByLabel("Suchen").fill(tag);
  await expect(
    page.getByRole("link", { name: /^[ABC] (desktop|tablet|handy)$/ }),
  ).toHaveText([b, a, c]);
  await expectNoA11yViolations(page);

  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
});
