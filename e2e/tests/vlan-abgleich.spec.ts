import { expect, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import {
  cleanUp,
  headers,
  type Named,
  postDevice,
  postOwned,
} from "./raeume";
import { test } from "./shared";

// Legt einen Switch ohne Bereich an: Das geht nur, solange es keinen gibt. Damit verknüpft auch
// immer nur ein Profil den erfundenen FortiSwitch.
test.use({ shared: "netz-bereiche" });

const ROLES = [
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
  "Netz.Reader",
  "Netz.Editor",
  "Netz.Admin",
  "FortiGate.Reader",
];
const CLIENTS = 20;
const PHONES = 30;

type Vlan = Named & { number: number };

async function vlans(page: Page): Promise<Vlan[]> {
  const answer = await page.request.get("/api/netz/vlans");
  return ((await answer.json()) as { vlans: Vlan[] }).vlans;
}

test("VLAN-Abgleich: verknüpfen, übernehmen, Abweichung klären, bewusst so lassen", async ({
  page,
}, testInfo) => {
  const tag = `abg-${testInfo.project.name}`;
  const name = `switch-${tag}`;
  // Erfundene FortiGates samt einem verwalteten Switch
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  const sample = await page.request.post(
    "/api/monitoring/fortigate/test/sample",
    { headers },
  );
  expect(sample.status()).toBe(204);

  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, "switch-abg-");
  for (const [number, title] of [
    [CLIENTS, "Clients"],
    [PHONES, "Telefone"],
  ] as const) {
    if (!(await vlans(page)).some((entry) => entry.number === number)) {
      await postOwned(page, "/api/netz/vlans", { number, name: title });
    }
  }
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  await postDevice(page, {
    name,
    model_id: models.models.find((entry) => entry.name.startsWith("Switch"))!
      .id,
  });

  // Quelle wählen: Name und Seriennummer passen nicht, also von Hand
  await page.goto("/bestand/netz/vlans");
  await page.getByRole("link", { name: "Abgleich mit den Switches" }).click();
  await page.getByLabel("Suchen").fill(name);
  await page.getByRole("button", { name: `Quelle wählen: ${name}` }).click();
  const source = page.getByRole("dialog", { name: `VLANs lesen aus: ${name}` });
  await source.getByRole("radio", { name: /^switch-07 \(FortiGate\)/ }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await source.getByRole("button", { name: "Speichern" }).click();
  await expect(source).toBeHidden();

  // Noch steht nichts am Switch: Auf seiner Seite ist das Gelesene gestrichelt, einen Anschluss
  // übernimmt man beim Klick darauf
  const devices = (await (
    await page.request.get("/api/racks/geraete")
  ).json()) as { devices: Named[] };
  const device = devices.devices.find((entry) => entry.name === name)!.id;
  await page.goto(`/bestand/racks/geraete/${device}`);
  const hint = page.getByRole("button", { name: "Ansehen und übernehmen" });
  await expect(hint).toBeVisible();
  const tiles = page.locator(".port-tile:has(.port-tile-read)");
  await expect(tiles.first()).toBeVisible();
  const count = await tiles.count();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await tiles.first().click();
  await expect(page.getByText("Am Switch gelesen:")).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Übernehmen", exact: true }).click();
  await expect(page.getByText(/hat jetzt seine VLANs\.$/)).toBeVisible();
  await expect(tiles).toHaveCount(count - 1);

  // Den Rest auf einmal, aus dem Abgleich
  await page.goto(`/bestand/netz/vlans/abgleich?suche=${name}`);
  await page
    .getByRole("button", { name: `Ansehen und übernehmen: ${name}` })
    .click();
  const offer = page.getByRole("dialog", { name: "Gelesene VLANs übernehmen" });
  const take = offer.getByRole("button", { name: /Anschlüsse übernehmen$/ });
  await expect(take).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await take.click();
  await expect(
    page.getByText(/Anschlüsse haben jetzt ihre VLANs/),
  ).toBeVisible();
  await expect(offer).toBeHidden();

  // Zwei Anschlüsse von Hand umstellen: Sie weichen jetzt ab
  const detail = (await (
    await page.request.get(`/api/racks/geraete/${device}`)
  ).json()) as { ports: { ports: { id: number; number: number }[] }[] };
  const phones = (await vlans(page)).find((entry) => entry.number === PHONES)!;
  const changed = await page.request.put(`/api/racks/geraete/${device}/vlans`, {
    headers,
    data: {
      port_ids: detail.ports[0].ports.slice(0, 2).map((port) => port.id),
      untagged: phones.id,
      tagged: [],
      everything: false,
    },
  });
  expect(changed.ok()).toBe(true);

  // Über der Liste der VLANs stehen sie mit Eingetragen und Am Switch
  await page.goto("/bestand/netz/vlans");
  const todo = page.getByRole("region", { name: /zu klären$/ });
  await expect(todo).toBeVisible();
  const everything = todo.getByRole("button", { name: /^Alle \d+ zeigen$/ });
  if (await everything.isVisible()) {
    await everything.click();
  }
  await expect(
    todo.getByRole("button", { name: `Klären, ${name}, Anschluss 2` }),
  ).toBeVisible();
  await page.getByLabel("Suchen").fill(`vlan ${PHONES}`);
  await expect(page.getByRole("region", { name: "VLANs" })).toContainText(
    "zu klären",
  );
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await todo
    .getByRole("button", { name: `Klären, ${name}, Anschluss 2` })
    .click();
  await expect(
    page.getByRole("dialog", { name: `Abweichung: ${name}, Anschluss 2` }),
  ).toBeVisible();

  await page.goto(`/bestand/netz/vlans/abgleich?suche=${name}`);
  const table = page.getByRole("table", { name: "Abweichungen" });
  await expect(
    table.getByRole("button", { name: `${name}, Anschluss 2` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Die erste übernehmen, danach steht die zweite im Fenster
  await table.getByRole("button", { name: `${name}, Anschluss 1` }).click();
  const first = page.getByRole("dialog", {
    name: `Abweichung: ${name}, Anschluss 1`,
  });
  await first.getByRole("radio", { name: /^Das Gelesene/ }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await first.getByRole("button", { name: "Übernehmen" }).click();
  const second = page.getByRole("dialog", {
    name: `Abweichung: ${name}, Anschluss 2`,
  });
  await second.getByRole("radio", { name: /^Bewusst so lassen/ }).check();
  await second.getByRole("textbox", { name: "Grund" }).fill("Umbau");
  await second.getByRole("button", { name: "So lassen" }).click();
  await expect(second).toBeHidden();
  await expect(table).toBeHidden();

  // Auf der Seite des Switches: Bewusst Gelassenes zählt dort nicht, eine neue Abweichung schon
  await page.goto(`/bestand/racks/geraete/${device}`);
  const alert = page.getByRole("region", {
    name: /ist der Switch anders eingestellt/,
  });
  await expect(page.getByText("VLANs an diesem Switch")).toBeVisible();
  await expect(alert).toHaveCount(0);
  await page.request.put(`/api/racks/geraete/${device}/vlans`, {
    headers,
    data: {
      port_ids: [detail.ports[0].ports[2].id],
      untagged: phones.id,
      tagged: [],
      everything: false,
    },
  });
  await page.reload();
  await expect(alert).toContainText("An 1 Anschluss");
  await expect(page.locator(".port-tile[data-abweichung]")).toHaveCount(1);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await alert.getByRole("button", { name: "Klären, Anschluss 3" }).click();
  const third = page.getByRole("dialog", {
    name: `Abweichung: ${name}, Anschluss 3`,
  });
  await third.getByRole("radio", { name: /^Das Gelesene/ }).check();
  await third.getByRole("button", { name: "Übernehmen" }).click();
  await expect(third).toBeHidden();
  await expect(alert).toHaveCount(0);

  // Bei den Geräteinfos steht auch die Quelle
  await page.getByRole("tab", { name: "Geräteinfos" }).click();
  await expect(
    page.getByRole("heading", { name: /^VLANs lesen aus/ }),
  ).toBeVisible();
  await expect(page.getByText(/switch-07 \(FortiGate\)/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await cleanUp(page, tag);
});

test("Zurück nennt die Liste mit ihrem Suchtext, nach dem Abmelden ist er weg", async ({
  page,
}, testInfo) => {
  const tag = `rueck-${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  const number = { desktop: 3101, tablet: 3102, handy: 3103 }[
    testInfo.project.name
  ]!;
  if (!(await vlans(page)).some((entry) => entry.number === number)) {
    await postOwned(page, "/api/netz/vlans", { number, name: tag });
  }
  await page.goto("/bestand/netz/vlans");
  await page.getByLabel("Suchen").fill(tag);
  await page
    .getByRole("link", { name: new RegExp(tag) })
    .first()
    .click();
  await expect(page).toHaveURL(/\/vlans\/\d+$/);
  await page.getByRole("link", { name: "Zurück: VLANs" }).click();
  await expect(page.getByLabel("Suchen")).toHaveValue(tag);
  await expectNoA11yViolations(page);

  // Nächste Person im selben Tab
  await page.evaluate(() =>
    document.querySelector<HTMLFormElement>("#abmelden")?.submit(),
  );
  await page.waitForURL((url) => !url.pathname.startsWith("/bestand"));
  await loginAs(page, ROLES, "Paul Port");
  await page.goBack();
  await expect(page.getByLabel("Suchen")).toHaveValue("");
});
