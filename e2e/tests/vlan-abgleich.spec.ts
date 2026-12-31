import { expect, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import { cleanUp, headers, type Named, postDevice, postOwned } from "./raeume";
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

  await convertAndHold(page, device, name, async (index) => {
    const answer = await page.request.put(
      `/api/racks/geraete/${device}/vlans`,
      {
        headers,
        data: {
          port_ids: [detail.ports[0].ports[index].id],
          untagged: phones.id,
          tagged: [],
          everything: false,
        },
      },
    );
    return answer.status();
  });
  await cleanUp(page, tag);
});

/** Umstellen mit Vorschau; danach kommt alles vom Switch, außer an festgehaltenen Anschlüssen.
 *  `edit` trägt am Anschluss mit diesem Index von Hand etwas anderes ein. */
async function convertAndHold(
  page: Page,
  device: number,
  name: string,
  edit: (index: number) => Promise<number>,
) {
  expect(await edit(2)).toBe(200);
  await page.goto(`/bestand/racks/geraete/${device}`);
  await page.getByRole("link", { name: "Von selbst übernehmen" }).click();
  await expect(page.getByRole("checkbox", { name })).toBeChecked();
  const choice = (port: number) =>
    page
      .getByRole("group", { name: `${name}, Anschluss ${port}`, exact: true })
      .getByRole("button", { name: "Festhalten" });
  // Bewusst Gelassenes ist vorgewählt, das übrige nicht
  await expect(choice(2)).toHaveAttribute("aria-pressed", "true");
  await expect(choice(3)).toHaveAttribute("aria-pressed", "false");
  await page.getByLabel("Anschlüsse", { exact: true }).fill("5");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: `${name} umstellen` }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Umstellen" })
    .click();
  await expect(
    page.getByText(`${name} übernimmt gelesene VLANs jetzt von selbst.`),
  ).toBeVisible();
  const tile = (port: number) =>
    page.locator(".port-tile").filter({ hasText: new RegExp(`^${port}\\D`) });
  await expect(page.getByText("ohne Zeichen: kommt vom Switch")).toBeVisible();
  await expect(tile(2).first()).toHaveAccessibleName(/festgehalten/);
  await expect(tile(5).first()).toHaveAccessibleName(/VLAN vergibt RADIUS/);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Was vom Switch kommt, lässt sich nicht eintragen, bis der Anschluss festgehalten ist
  expect(await edit(2)).toBe(409);
  await tile(3).first().click();
  const bubble = page.getByRole("dialog", { name: `${name}, Anschluss 3` });
  await expect(bubble.getByText(/^Zuletzt geändert/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await bubble.getByRole("button", { name: "Festhalten" }).click();
  const form = page.getByRole("dialog", { name: "Anschluss 3 festhalten" });
  await form.getByRole("textbox", { name: /^Grund/ }).fill("Uplink");
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Festhalten" }).click();
  await expect(form).toBeHidden();
  expect(await edit(2)).toBe(200);
  await page.goto(`/bestand/racks/geraete/${device}`);
  await page
    .getByRole("region", { name: /^1 festgehaltener Anschluss ist/ })
    .getByRole("button", { name: "Klären, Anschluss 3" })
    .click();
  const dialog = page.getByRole("dialog", { name: /^Abweichung/ });
  await dialog
    .getByRole("radio", { name: /^Muss nicht festgehalten werden/ })
    .check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Nicht mehr festhalten" }).click();
  await expect(dialog).toBeHidden();

  // Im Verlauf steht, wer umgestellt hat; je Anschluss lässt er sich eingrenzen
  await tile(3).first().click();
  await bubble.getByRole("button", { name: "Verlauf" }).click();
  await expect(page.getByText("Nur Anschluss 3")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Alle Anschlüsse zeigen" }).click();
  await expect(page.getByText("Herkunft der VLANs").first()).toBeVisible();
}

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

const COMMANDS = {
  family: "aos-cx",
  model: "Aruba CX 6200F",
  vlan: "20 Clients",
  stack: false,
  read_at: "2026-01-05T11:00:00Z",
  check: ["show vlan 1", "show running-config interface lag 1"],
  timer: "checkpoint auto",
  change: [
    "configure terminal",
    `vlan ${CLIENTS}`,
    "    name Clients",
    "    exit",
    "interface 1/1/1-1/1/11,1/1/13-1/1/24,1/1/26-1/1/36,1/1/38-1/1/48",
    `    vlan access ${CLIENTS}`,
    "    exit",
    "interface lag 1",
    `    vlan trunk native ${CLIENTS}`,
    `    vlan trunk allowed ${CLIENTS},${PHONES},99`,
    "    end",
  ],
  keep: ["checkpoint auto confirm", "write memory"],
  back: ["checkpoint rollback vor-vlan-20", "write memory"],
  uplink: "lag 1",
  uplink_to: "switch-02, SFP 2",
  switches: ["1/1/5 zu switch-03, Anschluss 1"],
  was_tagged: ["1/1/33"],
  default_tagged: ["1/1/34"],
  bundle: "lag 1",
  bundle_ports: ["1/1/49", "1/1/50"],
  tagged: ["30 Telefone", "99"],
  count: 47,
  others: ["1/1/12 (VLAN 40)"],
};

/** Die Befehle in vier Schritten; die Werkbank zeigt sie nur */
async function commandsDialog(page: Page, name: string) {
  const button = page.getByRole("button", { name: "Befehle anzeigen" });
  await button.click();
  const dialog = page.getByRole("dialog", {
    name: `${name} auf VLAN 20 Clients umstellen`,
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Befehle zum Umstellen")).toBeHidden();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("checkbox", { name: /^Der Uplink stimmt/ }).check();
  const timer = dialog.getByLabel("Befehl für die Rücknahme");
  await expect(timer).toHaveText("checkpoint auto 10");
  await dialog.getByLabel("Rücknahme nach").selectOption("20");
  await expect(timer).toHaveText("checkpoint auto 20");
  await dialog.getByText("Später doch zurück zu VLAN 1").click();
  await expect(dialog.getByLabel("Befehle für den Rückweg")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
}

/** VLAN 1 am Switch, das wirkliche VLAN kommt über den Uplink. In den erfundenen FortiGates gibt es
 *  so einen Switch nicht, darum bekommt nur die Antwort des Servers den Zusatz. */
test("VLAN 1 über den Uplink: Hinweis am Switch, Kabel eintragen, Filter", async ({
  page,
}, testInfo) => {
  const tag = `uplink-${testInfo.project.name}`;
  const name = `switch-${tag}`;
  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, tag);
  if (!(await vlans(page)).some((entry) => entry.number === CLIENTS)) {
    await postOwned(page, "/api/netz/vlans", {
      number: CLIENTS,
      name: "Clients",
    });
  }
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const { id: device } = await postDevice(page, {
    name,
    model_id: models.find((entry) => entry.name.startsWith("Switch"))!.id,
  });
  const { ports: groups } = (await (
    await page.request.get(`/api/racks/geraete/${device}`)
  ).json()) as { ports: { ports: { id: number }[] }[] };
  const ports = groups[0].ports.slice(0, 6).map((port) => port.id);
  const work = (await vlans(page)).find((entry) => entry.number === CLIENTS)!;
  const saved = await page.request.put(`/api/racks/geraete/${device}/vlans`, {
    headers,
    data: {
      port_ids: ports,
      untagged: work.id,
      tagged: [],
      everything: false,
    },
  });
  expect(saved.ok()).toBe(true);

  const detail = `**/api/racks/vlan-abgleich/geraete/${device}`;
  const list = "**/api/racks/vlan-abgleich/uplinks";
  await page.route(
    `**/api/racks/vlan-abgleich/geraete/${device}/befehle`,
    (route) => route.fulfill({ json: { problem: "", commands: COMMANDS } }),
  );
  let clear = true;
  await page.route(detail, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as object;
    const ways = [
      { port: "SFP 1", to: "switch-darüber, SFP 2", vlan: "20 Clients" },
    ];
    const uplink = clear
      ? {
          state: "vlan1",
          reason: "",
          number: CLIENTS,
          vlan: "20 Clients",
          ways,
        }
      : { state: "unklar", reason: "kabel", number: null, vlan: "", ways: [] };
    await route.fulfill({
      response,
      json: {
        ...body,
        can_edit: true,
        stack_members: clear ? [1, 2] : [],
        uplink: { ...uplink, ports },
      },
    });
  });
  await page.route(list, (route) =>
    route.fulfill({ json: [{ device_id: device, state: "vlan1", ports: 6 }] }),
  );
  await page.goto(`/bestand/racks/geraete/${device}`);
  await expect(
    page.getByText("VLAN am Switch noch nicht eingestellt."),
  ).toBeVisible();
  await expect(
    page.getByText("gezeigt wird das VLAN hinter dem Uplink"),
  ).toBeVisible();
  const tile = page
    .locator(".port-tile")
    .and(page.getByRole("button", { name: /über Uplink/ }))
    .first();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await tile.click();
  await expect(
    page.getByText(/^Uplink SFP 1 steckt an switch-darüber/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await page.goto(`/bestand/racks/geraete/${device}`);
  await commandsDialog(page, name);

  await expect(page.getByText(/Sieht nach einem Stack aus/)).toBeVisible();
  await page.getByRole("button", { name: "Stack zuordnen" }).first().click();
  const stack = page.getByRole("dialog", { name: `Stack für ${name}` });
  await expect(stack.getByLabel("Name des Stacks")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(stack).toBeHidden();

  clear = false;
  await page.goto(`/bestand/racks/geraete/${device}`);
  const todo = page.getByRole("region", {
    name: "Uplink unklar: Es fehlt ein Kabel",
  });
  await expect(todo).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await todo.getByRole("button", { name: /^Kabel eintragen/ }).click();
  await expect(page.getByRole("dialog", { name: `${name}, ` })).toBeVisible();

  await page.goto("/bestand/racks/geraete?filter=vlan-uplink");
  await expect(page.getByText("VLAN 1 am Uplink: 6 Anschlüsse")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await cleanUp(page, tag);
});
