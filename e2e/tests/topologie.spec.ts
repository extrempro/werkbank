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
  post,
  type Named,
  postDevice,
  postOwned,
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
const PORTS = 4;

/** Gerät mit vier Anschlüssen; Modelle bleiben stehen, beim Wiederholen gilt das vorhandene */
async function device(
  page: Page,
  name: string,
  kind: string,
  place: unknown,
): Promise<number[]> {
  const model = `Netzplan ${kind}`;
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const known = models.find((entry) => entry.name === model);
  const ports = [{ kind: "kupfer", count: PORTS }];
  const { id } = await postDevice(page, {
    name,
    place,
    ...(known
      ? { model_id: known.id }
      : { new_model: { name: model, kind, units: 1, ports } }),
  });
  const detail = (await (
    await page.request.get(`/api/racks/geraete/${id}`)
  ).json()) as { ports: { ports: Named[] }[] };
  return detail.ports.flatMap((group) => group.ports).map((port) => port.id);
}

/** Firewall, daran ein Switch, dahinter ein zweiter */
async function smallNet(page: Page, tag: string): Promise<string> {
  await cleanUp(page, tag);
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
  const { racks } = (await (await page.request.get("/api/racks")).json()) as {
    racks: Named[];
  };
  const rack = racks.find((entry) => entry.name === `R ${tag}`)!.id;
  const at = (unit: number) => ({ rack_id: rack, unit, side: "vorn" });
  const wall = await device(page, `fw ${tag}`, "firewall", at(10));
  const first = await device(page, `sw-1 ${tag}`, "switch", at(1));
  const second = await device(page, `sw-2 ${tag}`, "switch", at(2));
  for (const [one, two] of [
    [wall[0], first[0]],
    [first[1], second[0]],
  ]) {
    await post(page, "/api/racks/kabel", {
      port_id: one,
      other_id: two,
      label: "",
    });
  }
  return room.name;
}

test("Topologie: Netzplan und Liste", async ({ page }, testInfo) => {
  test.slow();
  const tag = `Netz ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await smallNet(page, tag);

  // Netzplan: Gerät suchen, die Karte sagt, woran es hängt und was mit ihm ausfällt
  await page.goto("/bestand/racks/topologie");
  const plan = page.getByRole("region", { name: "Netzplan", exact: true });
  const node = (name: string) =>
    plan.getByRole("button", { name: `${name} ${tag}, ` });
  await expect(node("sw-1")).toBeAttached();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByLabel("Gerät oder Raum suchen").fill(`sw-1 ${tag}`);
  await page.getByRole("option", { name: new RegExp(`^sw-1 ${tag}`) }).click();
  const card = page.getByRole("region", { name: `sw-1 ${tag}` });
  await expect(card).toContainText("Anschluss 1, dort 1");
  await expect(card).toContainText("1 Gerät ohne Netz");
  await expect(node("sw-1")).toHaveAttribute("aria-pressed", "true");
  await expect(node("sw-1")).toBeInViewport();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Reiter der Karte: jeder ohne Verstoß, der Nachbar ist ein Klick entfernt
  await card.getByRole("tab", { name: "Gerät" }).click();
  await expect(card.getByRole("tabpanel")).toContainText("Netzplan switch");
  await expect(card.getByRole("tabpanel")).toContainText("von 4 belegt");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await card.getByRole("tab", { name: "Leitungen (2)" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await card.getByRole("button", { name: `sw-2 ${tag}` }).click();
  await expect(
    page.getByRole("tab", { name: "Leitungen (1)" }),
  ).toHaveAttribute("aria-selected", "true");
  await page
    .getByRole("region", { name: `sw-2 ${tag}` })
    .getByRole("button", { name: `sw-1 ${tag}` })
    .click();
  await card.getByRole("tab", { name: "Überblick" }).click();

  // Mit der Tastatur verschieben; der Platz gilt für alle, also auch nach dem Leeren des Browsers
  const place = () => node("sw-1").getAttribute("transform");
  const before = await place();
  // Gesperrt, bis man „Anordnung ändern“ wählt
  await node("sw-1").focus();
  await page.keyboard.press("Shift+ArrowRight");
  expect(await place()).toBe(before);
  await page.getByRole("button", { name: "Anordnung ändern" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await node("sw-1").focus();
  const saved = page.waitForResponse((answer) =>
    answer.url().endsWith("/api/racks/topologie/lage"),
  );
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(place).not.toBe(before);
  expect((await saved).ok()).toBe(true);
  const after = await place();
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(card).toBeVisible();
  expect(await place()).toBe(after);
  await expect(
    page.getByRole("button", { name: "Automatisch anordnen" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Anordnung ändern" }).click();
  await page.getByRole("button", { name: "Automatisch anordnen" }).click();
  const ask = page.getByRole("alertdialog", { name: "Automatisch anordnen?" });
  await expect(ask).toContainText("gilt für alle");
  await ask.getByRole("button", { name: "Automatisch anordnen" }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(place).toBe(before);
  await page.getByRole("button", { name: "Fertig" }).click();

  // Ein Klick auf ein anderes Gerät wechselt die Karte, Esc schließt sie
  await node("fw").focus();
  await page.keyboard.press("Enter");
  const wall = page.getByRole("region", { name: `fw ${tag}` });
  await expect(wall).toContainText(
    "Angenommen, die Werkbank erkennt es hier nicht.",
  );
  await page.keyboard.press("Escape");
  await expect(wall).toHaveCount(0);

  // 3D: gewähltes Gerät mit derselben Karte, dreht mit der Tastatur
  await page.getByRole("button", { name: "3D", exact: true }).click();
  const space = page.getByRole("region", { name: /^3D-Ansicht der Räume/ });
  await expect(space.locator("canvas")).toBeVisible();
  await page.getByLabel("Gerät oder Raum suchen").fill(`sw-1 ${tag}`);
  await page.getByRole("option", { name: new RegExp(`^sw-1 ${tag}`) }).click();
  await expect(card).toContainText("1 Gerät ohne Netz");
  const sign = page.locator('.topo-sign[data-ton="wahl"]');
  await expect(sign).toBeVisible();
  const [still, turned] = [
    await sign.getAttribute("style"),
    async () => sign.getAttribute("style"),
  ];
  await space.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(turned).not.toBe(still);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // Liste: dieselben Angaben, mit Blatt und Export
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  await page.getByLabel("Suchen", { exact: true }).fill(tag);
  const second = page.getByRole("row", { name: new RegExp(`sw-2 ${tag}`) });
  await expect(second).toContainText(`sw-1 ${tag}`);
  await expect(second).toContainText("Anschluss 1, dort 2");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await page.getByRole("button", { name: `sw-2 ${tag}`, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: `sw-2 ${tag}` });
  await expect(sheet).toContainText("Kein zweiter Weg");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await sheet.getByRole("button", { name: "Im Netzplan zeigen" }).click();
  await expect(page.getByRole("region", { name: `sw-2 ${tag}` })).toBeVisible();

  await cleanUp(page, tag);
});

test("Topologie in 3D: Gebäude und Abschnitt hervorheben", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `Ort ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await smallNet(page, tag);
  // Drei Orte aus einem Raum: beide Switches stehen in anderen Abschnitten bzw. Gebäuden
  await page.route("**/api/racks/topologie", async (route) => {
    const answer = await route.fetch();
    const data = (await answer.json()) as {
      units: { name: string; room: Record<string, unknown> | null }[];
    };
    const other: Record<string, Record<string, unknown>> = {
      [`fw ${tag}`]: { site: "Hauptgebäude", site_id: 987001, section: "A" },
      [`sw-1 ${tag}`]: {
        site: "Hauptgebäude",
        site_id: 987001,
        section: "B",
        id: 987002,
        floor_id: 987002,
      },
      [`sw-2 ${tag}`]: {
        site: "Werkstatt",
        site_id: 987003,
        section: "Halle",
        id: 987003,
        floor_id: 987003,
      },
    };
    const units = data.units
      .filter(({ name }) => name in other)
      .map((unit) => ({
        ...unit,
        room: { ...unit.room, ...other[unit.name] },
      }));
    await route.fulfill({ json: { ...data, units } });
  });
  await page.goto("/bestand/racks/topologie?darstellung=3d");
  const space = page.getByRole("region", { name: /^3D-Ansicht der Räume/ });
  await expect(space.locator("canvas")).toBeVisible();
  const signs = page.locator('.topo-sign[data-art="gebaeude"]');
  await expect(signs.filter({ hasText: "Hauptgebäude" })).toBeVisible();
  await expect(signs.filter({ hasText: "Werkstatt" })).toBeVisible();
  // In der Übersicht verdecken keine Raumnamen die Geräte
  const rooms = page.locator('.topo-sign[data-art="raum"]');
  const seen = rooms.filter({ visible: true });
  await expect(rooms).toHaveCount(3);
  await expect(seen).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Nach Gebäuden geordnet; das andere Gebäude bleibt mit Namen stehen, aber blass
  const spot = page.getByRole("combobox", { name: "Ort", exact: true });
  await expect(
    spot.locator('optgroup[label="Hauptgebäude"] option'),
  ).toHaveCount(3);
  await spot.selectOption({ label: "Hauptgebäude, ganz" });
  const faint = signs.filter({ hasText: "Werkstatt" });
  await expect(faint).toHaveAttribute("data-ton", "blass");
  await expect(signs.filter({ hasText: "Hauptgebäude" })).not.toHaveAttribute(
    "data-ton",
    "blass",
  );
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await spot.selectOption({ label: "B" });
  await expect(seen).toHaveCount(1);
  await page.getByRole("button", { name: "Alles zeigen" }).click();
  await expect(spot).toHaveValue("");
  await expect(seen).toHaveCount(0);
  await expect(faint).not.toHaveAttribute("data-ton", "blass");

  await cleanUp(page, tag);
});

test("Topologie: Gerät mit der Maus ziehen, dunkel lesbar", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Ziehen geht mit der Maus");
  const tag = `Zug ${testInfo.project.name}`;
  await page.emulateMedia({ colorScheme: "dark" });
  await loginAs(page, ROLES, "Rita Rack");
  await smallNet(page, tag);
  await page.goto("/bestand/racks/topologie");
  await page.getByLabel("Gerät oder Raum suchen").fill(`sw-2 ${tag}`);
  await page.getByRole("option", { name: new RegExp(`^sw-2 ${tag}`) }).click();
  const card = page.getByRole("region", { name: `sw-2 ${tag}` });
  await expect(card).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Anordnung ändern" }).click();
  const node = page.getByRole("button", { name: `sw-2 ${tag}, ` });
  const middle = async () => {
    const box = (await node.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  // Erst wenn die Fahrt zum Gerät zu Ende ist
  let last = "";
  await expect
    .poll(async () => {
      const now = String(await middle());
      const still = now === last;
      last = now;
      return still;
    })
    .toBe(true);
  const [x, y] = await middle();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 60, { steps: 5 });
  await page.mouse.up();
  await expect(
    page.getByRole("button", { name: "Automatisch anordnen" }),
  ).toBeVisible();
  const [newX, newY] = await middle();
  expect(Math.abs(newX - x + 40)).toBeLessThan(12);
  expect(Math.abs(newY - y + 60)).toBeLessThan(12);
  await cleanUp(page, tag);
});

test("Topologie: Punkt klären und Verbindungen als Kabel übernehmen", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `Klar ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await smallNet(page, tag);
  // Was Switches melden, kommt aus Zabbix oder einer FortiGate; hier ist es erfunden
  const key = "c".repeat(32);
  let kept: unknown = null;
  let namesake: unknown = null;
  const sent: unknown[] = [];
  await page.route("**/api/racks/topologie", async (route) => {
    const answer = await route.fetch();
    const data = (await answer.json()) as {
      units: { id: number; device_id: number; name: string }[];
    };
    const unit = data.units.find(({ name }) => name === `sw-1 ${tag}`)!;
    const issue = {
      key,
      kind: "unbekannt",
      unit_id: unit.id,
      device_id: unit.device_id,
      port: "3",
      entered: "",
      found: `neu ${tag}`,
      found_id: null,
      namesake,
      source: "zabbix",
      read_at: "2026-12-01T08:00:00Z",
      kept,
      can_edit: true,
    };
    await route.fulfill({
      json: { ...data, issues: [issue], without_cable: 2 },
    });
  });
  await page.route(`**/api/racks/topologie/klaeren/${key}`, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { reason: string };
      sent.push(body);
      kept = {
        reason: body.reason,
        by: "Rita Rack",
        by_oid: null,
        at: "2026-12-01T09:00:00Z",
      };
      await route.fulfill({ json: { ok: true } });
      return;
    }
    await route.fulfill({
      json: {
        can_take: false,
        problem: "",
        cable: "",
        removes: [],
        ends: [],
        history: [],
      },
    });
  });
  const link = (id: number) => ({
    device_id: id,
    port_id: id,
    title: `Switch ${id}, Anschluss 1`,
  });
  const offer = (a: number, state: string, rooms: string[]) => ({
    a: link(a).title,
    b: link(a + 1).title,
    a_link: link(a),
    b_link: link(a + 1),
    state,
    problem: "",
    rooms,
  });
  await page.route("**/api/racks/topologie/kabel", async (route) => {
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { affected: 1, skipped: 0 } });
      return;
    }
    await route.fulfill({
      json: [
        offer(1, "geht", ["Raum 1"]),
        offer(3, "raum", ["Raum 1", "Raum 2"]),
      ],
    });
  });

  await page.goto("/bestand/racks/topologie");
  await page.getByRole("button", { name: "1 Punkt zu klären" }).click();
  const list = page.getByRole("region", { name: "Zu klären" });
  await list.getByRole("button", { name: `sw-1 ${tag}` }).click();
  const point = page.getByRole("dialog", { name: /^Zu klären: sw-1/ });
  await expect(point).toContainText(`neu ${tag}`);
  await point.getByRole("radio", { name: /^Gerät anlegen/ }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await point.getByRole("button", { name: "Gerät anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Gerät anlegen" });
  await expect(form.getByLabel(/^Name/).first()).toHaveValue(`neu ${tag}`);
  await form.getByRole("button", { name: "Abbrechen" }).first().click();

  // Dasselbe Gerät gibt es, aber als Server: Der Punkt sagt es und führt hin
  namesake = {
    device_id: 4711,
    name: `neu ${tag}`,
    kind_text: "Server",
    can_edit: true,
  };
  await page.goto(`/bestand/racks/topologie?klaeren=${key}`);
  await expect(point).toContainText("gibt es, aber als „Server“");
  await point.getByRole("radio", { name: /^Art am Gerät ändern/ }).check();
  await expect(
    point.getByRole("link", { name: "Gerät öffnen" }),
  ).toHaveAttribute("href", "/bestand/racks/geraete/4711");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  namesake = null;

  // Bewusst so lassen: Der Punkt ist weg, die Ausnahme bleibt zu sehen
  await page.goto(`/bestand/racks/topologie?klaeren=${key}`);
  await point.getByRole("radio", { name: /^Bewusst so lassen/ }).check();
  await point.getByLabel(/^Grund/).fill("Gerät des Anbieters");
  await expectNoA11yViolations(page);
  await point.getByRole("button", { name: "So lassen" }).click();
  await expect(page.getByText(/ist bewusst so gelassen\.$/)).toBeVisible();
  await expect(point).toHaveCount(0);
  expect(sent[0]).toMatchObject({
    action: "lassen",
    reason: "Gerät des Anbieters",
    removes: [],
  });
  await expect(
    page.getByRole("button", { name: "Bewusst so gelassen", exact: true }),
  ).toBeVisible();

  // Kabel übernehmen: gewählt ist nur, was im selben Raum liegt
  await page.getByRole("button", { name: "Als Kabel übernehmen" }).click();
  const cables = page.getByRole("dialog", { name: "Als Kabel übernehmen" });
  await expect(cables.getByRole("checkbox")).toHaveCount(1);
  await expect(cables).toContainText("Raum 1 und Raum 2");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await cables.getByRole("button", { name: "1 Kabel eintragen" }).click();
  await expect(page.getByText("1 Kabel eingetragen.")).toBeVisible();
  expect(sent[1]).toEqual({ pairs: [[1, 2]] });
  await cleanUp(page, tag);
});

test("Topologie: Nachbar an einem anderen Standort klären", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `Fern ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await smallNet(page, tag);
  // Nachbarn liefert das IT-Monitoring; hier ist die Meldung erfunden
  const key = "b".repeat(32);
  const sent: unknown[] = [];
  await page.route("**/api/racks/topologie", async (route) => {
    const answer = await route.fetch();
    const data = (await answer.json()) as {
      units: { id: number; name: string; device_id: number }[];
    };
    const own = data.units.find(({ name }) => name === `sw-1 ${tag}`)!;
    const issue = {
      key,
      kind: "entfernt",
      unit_id: own.id,
      device_id: own.device_id,
      port: "4",
      entered: "",
      found: `fern ${tag}, 1`,
      found_id: null,
      namesake: null,
      source: "zabbix",
      read_at: null,
      kept: null,
      can_edit: true,
    };
    await route.fulfill({
      json: { ...data, issues: sent.length > 0 ? [] : [issue] },
    });
  });
  await page.route(`**/api/racks/topologie/klaeren/${key}`, async (route) => {
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
      return;
    }
    await route.fulfill({
      json: {
        can_take: false,
        problem: "",
        cable: "",
        removes: [],
        ends: [],
        gates: [{ port_id: 11, title: `fw ${tag}, Anschluss 3` }],
        gate_problem: "",
        direct_problem: "",
        history: [],
      },
    });
  });

  await page.goto(`/bestand/racks/topologie?klaeren=${key}`);
  const point = page.getByRole("dialog", { name: /^Zu klären: sw-1/ });
  await expect(point).toContainText("von einem anderen Standort");
  await point.getByRole("radio", { name: /^Direkte Leitung/ }).check();
  await expectNoA11yViolations(page);
  await point.getByRole("radio", { name: /^Geht über die Firewall/ }).check();
  await point
    .getByLabel(/^Anschluss an der Firewall/)
    .selectOption({ label: `fw ${tag}, Anschluss 3` });
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await point.getByRole("button", { name: "Kabel eintragen" }).click();
  await expect(
    page.getByText(/Das Kabel zur Firewall ist eingetragen\.$/),
  ).toBeInViewport();
  expect(sent[0]).toMatchObject({ action: "firewall", gate_port_id: 11 });
  await cleanUp(page, tag);
});

test("Topologie: VPN-Tunnel ansehen und Gegenseite zuordnen", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `Vpn ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await smallNet(page, tag);
  // Tunnel kommen aus der Konfiguration der FortiGates; hier sind sie erfunden
  const sent: unknown[] = [];
  let wall = 0;
  await page.route("**/api/racks/topologie", async (route) => {
    const answer = await route.fetch();
    const data = (await answer.json()) as {
      units: { id: number; name: string; kind: string; tunnels: number }[];
    };
    const own = data.units.find(({ name }) => name === `fw ${tag}`)!;
    wall = own.id;
    const units = [
      ...data.units.map((unit) =>
        unit.id === wall ? { ...unit, tunnels: 2 } : unit,
      ),
      {
        ...own,
        id: 987654,
        name: `fw-b ${tag}`,
        tunnels: 1,
        room: null,
        up: [],
        lost: [],
      },
    ];
    const tunnels = [
      ...(["eigen", "internet"] as const).map((way) => ({
        a: wall,
        b: 987654,
        names_a: [way === "eigen" ? "metro-b" : "vpn-b"],
        names_b: ["vpn-a"],
        way,
        way_name: way === "eigen" ? "Metro" : "",
      })),
    ];
    await route.fulfill({
      json: { ...data, units, tunnels, tunnels_open: sent.length ? 0 : 1 },
    });
  });
  await page.route("**/api/racks/topologie/tunnel{,/weg}", async (route) => {
    if (route.request().method() === "PUT") {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
      return;
    }
    const row = {
      gate_id: 1,
      unit_id: wall,
      interface: "wan1",
      remote: "",
      peer_id: null,
      peer: "",
      by: "",
      by_oid: null,
      at: null,
      can_edit: true,
      way: "internet",
      way_name: "",
      seen_way: "internet",
      way_by: "",
      way_by_oid: null,
      way_at: null,
    };
    await route.fulfill({
      json: [
        {
          ...row,
          name: "vpn-b",
          state: "erkannt",
          peer_id: 987654,
          peer: `fw-b ${tag}`,
        },
        { ...row, name: "einwahl", state: "offen" },
      ],
    });
  });

  await page.goto("/bestand/racks/topologie");
  await page.getByLabel("Gerät oder Raum suchen").fill(`fw ${tag}`);
  await page.getByRole("option", { name: new RegExp(`^fw ${tag}`) }).click();
  const card = page.getByRole("region", { name: `fw ${tag}`, exact: true });
  await card.getByRole("tab", { name: "VPN (2)" }).click();
  await expect(card).toContainText("über Metro, Tunnel metro-b, dort vpn-a");
  await expect(card).toContainText("über Internet, Tunnel vpn-b, dort vpn-a");
  // Beide Wege mit eigener Linie, in der Legende benannt
  await expect(page.getByText("VPN über Metro", { exact: true })).toBeVisible();
  await expect(
    page.getByText("VPN über Internet", { exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await page.getByRole("button", { name: "VPN zuordnen" }).click();
  const dialog = page.getByRole("dialog", { name: "VPN-Tunnel" });
  await dialog
    .getByLabel(`fw ${tag}, einwahl`)
    .selectOption({ label: "Gehört nicht zu uns" });
  await dialog
    .getByLabel(`fw ${tag}, vpn-b: läuft über`)
    .selectOption({ label: "Eigene Leitung" });
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page.getByText("Die Angaben zu den Tunneln sind gespeichert."),
  ).toBeInViewport();
  expect(sent).toEqual([
    { gate_id: 1, tunnel: "einwahl", state: "fremd", peer_id: null },
    { gate_id: 1, tunnel: "vpn-b", way: "eigen" },
  ]);
  await expect(page.getByRole("button", { name: "VPN zuordnen" })).toHaveCount(
    0,
  );
});

test("Topologie: HA-Verbund und Ausfall eines Raums", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = `Ha ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  const room = await smallNet(page, tag);
  let together = false;
  // Ob FortiGates ein Verbund sind, sagt das IT-Monitoring; hier ist es erfunden
  await page.route("**/api/racks/topologie", async (route) => {
    const answer = await route.fetch();
    const data = (await answer.json()) as {
      units: { id: number; name: string; room: { name: string } | null }[];
    };
    const wall = data.units.find(({ name }) => name === `fw ${tag}`)!;
    const first = data.units.find(({ name }) => name === `sw-1 ${tag}`)!;
    const far = 987654;
    const member = (id: number, name: string, place: string) => ({
      device_id: id,
      unit_id: together ? wall.id : id,
      name,
      room: place,
      active: id === wall.id,
      linked: id === wall.id,
      lost: id === wall.id ? [first.id] : [],
    });
    const ha = {
      unit_id: wall.id,
      name: `fw ${tag} / fw-b ${tag}`,
      members: [
        member(wall.id, `fw ${tag}`, room),
        member(far, `fw-b ${tag}`, "Technik B"),
      ],
      lost: [first.id],
    };
    const units = [
      ...data.units.map((unit) => (unit === wall ? { ...unit, ha } : unit)),
      {
        ...wall,
        id: far,
        name: `fw-b ${tag}`,
        ha,
        lost: [],
        room: { ...wall.room, id: far, name: "Technik B" },
      },
    ];
    await route.fulfill({
      json: { ...data, units: together ? units.slice(0, -1) : units },
    });
  });

  await page.goto("/bestand/racks/topologie");
  const search = page.getByLabel("Gerät oder Raum suchen");
  await search.fill(`fw-b ${tag}`);
  await page.getByRole("option", { name: new RegExp(`^fw-b ${tag}`) }).click();
  const card = page.getByRole("region", { name: `fw-b ${tag}`, exact: true });
  await expect(card).toContainText("Firewall im HA-Verbund");
  await expect(card).toContainText(`Nur fw-b ${tag}`);
  await expect(card).toContainText(`fw ${tag} übernimmt`);
  await expect(card).toContainText("ist keine Leitung bekannt");
  await expect(page.locator(".topo-ha-sign")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Vom Gerät zu seinem Raum, dort steht, wer weiterläuft
  await card
    .getByRole("button", { name: "Ausfall von Technik B zeigen" })
    .click();
  const outage = page.getByRole("region", { name: "Technik B" });
  await expect(outage).toContainText("aus dem HA-Verbund steht in");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Der andere Raum über die Suche; dieser Ausfall ist gerechnet, nicht erfunden
  await search.fill(room);
  await page
    .getByRole("option", { name: new RegExp(`^${room}.*Raum`) })
    .click();
  const own = page.getByRole("region", { name: room, exact: true });
  await expect(own).toContainText("Fällt der ganze Raum aus, fehlen seine 3");
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: room });
  await expect(sheet).toContainText("Geräte in diesem Raum (3)");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await sheet.getByRole("button", { name: "Im Netzplan zeigen" }).click();
  await expect(own).toBeVisible();

  // Im selben Raum ein Gerät mit beiden Mitgliedern
  together = true;
  await page.goto("/bestand/racks/topologie");
  await search.fill(`fw ${tag}`);
  await page.getByRole("option", { name: new RegExp(`^fw ${tag}`) }).click();
  await expect(
    page.getByRole("link", { name: `fw-b ${tag} öffnen` }),
  ).toBeVisible();
  await expect(page.locator(".topo-ha-sign")).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await cleanUp(page, tag);
});

test("Infrastruktur: Firewalls eines Clusters stehen in der Liste zusammen", async ({
  page,
}, testInfo) => {
  const tag = `Cl ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await smallNet(page, tag);
  // Was die FortiGate meldet, ist hier erfunden; die Geräte gibt es
  const names = [`fw ${tag}`, `sw-2 ${tag}`];
  const name = names.join(" / ");
  let known: { device_id: number; name: string }[] = [];
  await page.route(/\/api\/racks\/geraete(\/\d+)?$/, async (route) => {
    if (route.request().method() !== "GET") {
      return route.continue();
    }
    const answer = await route.fetch();
    const data = (await answer.json()) as {
      devices?: { id: number; name: string }[];
      device?: { id: number; name: string };
    };
    const nodes = (data.devices ?? [])
      .filter((row) => names.includes(row.name))
      .map((row) => ({ device_id: row.id, name: row.name }));
    known = nodes.length > 0 ? nodes : known;
    const cluster = (own: string) =>
      names.includes(own)
        ? { id: 1, name, number: names.indexOf(own) + 1, count: 2 }
        : null;
    await route.fulfill({
      json: data.devices
        ? {
            ...data,
            devices: data.devices.map((row) => ({
              ...row,
              cluster: cluster(row.name),
            })),
          }
        : { ...data, cluster: { name, nodes: known } },
    });
  });

  await page.goto("/bestand/racks/geraete");
  await page.getByRole("searchbox").fill(tag);
  const block = page.getByRole("button", { name: new RegExp(`^${name}`) });
  await expect(block).toContainText("2 Firewalls");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  const together = page.getByLabel(/Cluster zusammen zeigen$/);
  await together.uncheck();
  await expect(page.getByText(`Cluster ${name}, Knoten 2 von 2`)).toBeVisible();
  await expectNoA11yViolations(page);
  await together.check();

  // Am Gerät führt der Kopf zum anderen Knoten
  await page.getByRole("link", { name: names[1], exact: true }).click();
  const other = page.getByRole("link", { name: names[0], exact: true });
  await expect(other).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await other.click();
  await expect(
    page.getByRole("heading", { level: 1, name: names[0] }),
  ).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
