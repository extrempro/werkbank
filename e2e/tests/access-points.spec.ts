import { expect, type Page, type TestInfo } from "@playwright/test";
import { png } from "./bild";
import {
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  pickChoice,
} from "./helpers";
import { cleanUp, headers, ownRoom, post, type Named } from "./raeume";
import { test } from "./shared";

// Legt Racks und Access Points ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

const ALL = [
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
  "Bestand.Reader",
  "Bestand.Editor",
  "Standorte.Admin",
];
const API = "/api/racks/access-points";
const tagOf = (testInfo: TestInfo) => testInfo.project.name;

async function clearPoints(page: Page, tag: string) {
  const { places } = (await (await page.request.get(API)).json()) as {
    places: Named[];
  };
  for (const place of places.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`${API}/${place.id}`, { headers });
  }
}

/** Etage mit Grundriss und einem Raum links oben */
async function floorWithPlan(page: Page, tag: string): Promise<number> {
  const floor = await ownRoom(page, tag, [`2.01 ${tag}`]);
  const plan = await page.request.put(`/api/inventory/floors/${floor}/plan`, {
    headers: { ...headers, "Content-Type": "image/png" },
    data: png(200, 100),
  });
  expect(plan.ok()).toBe(true);
  return floor;
}

test("Access Points: setzen, verschieben, tauschen, löschen", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = tagOf(testInfo);
  await loginAs(page, ALL, "Rita Rack");
  await clearPoints(page, tag);
  await cleanUp(page, tag);
  const floor = await floorWithPlan(page, tag);
  // Andere Tests binden eine nachgestellte FortiGate an. Hier geht es um den Weg ohne neue
  // Geräte, sonst hinge der Knopf von der Reihenfolge der Tests ab (mit neuen: letzter Test).
  await page.route(`**${API}`, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as object;
    return route.fulfill({ response, json: { ...body, new_devices: [] } });
  });
  await page.goto(`/bestand/standorte/etage/${floor}`);
  const plan = page.getByRole("group", { name: "Grundriss Erdgeschoss" });
  await expect(plan).toBeVisible();

  // Setzen: Tippen im Raum öffnet das Fenster, auch auf dem Raum selbst
  await page.getByRole("button", { name: "Access Point setzen" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  const box = (await plan.boundingBox())!;
  await plan.click({ position: { x: box.width * 0.15, y: box.height * 0.3 } });
  const form = page.getByRole("dialog", { name: "Access Point eintragen" });
  await expect(form.getByText(`Raum 2.01 ${tag}`)).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Von Hand" }).click();
  await form.getByLabel("Seriennummer").fill(`BSP-1-${tag}`);
  await form.getByLabel("Modell").fill("Modell A");
  await form.getByLabel("Name", { exact: false }).last().fill(`AP-1 ${tag}`);
  await form
    .getByRole("button", { name: "Eintragen und nächsten setzen" })
    .click();
  await expect(form).toHaveCount(0);

  // Der zweite kommt ohne Zeiger in die Mitte, also auf den Flur
  await page.getByRole("button", { name: "In die Mitte setzen" }).click();
  await expect(form.getByText("außerhalb der Räume")).toBeVisible();
  await form.getByRole("button", { name: "Noch keins" }).click();
  await form.getByLabel("Name", { exact: false }).last().fill(`AP-2 ${tag}`);
  await form.getByRole("button", { name: "Eintragen", exact: true }).click();
  const second = page.getByRole("region", { name: `AP-2 ${tag}` });
  await expect(
    second.getByText("An diesem Platz ist gerade kein Gerät."),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // „Anschluss wählen“ springt im Fenster zum Patchfeld oder sagt, warum keins da ist
  await second.getByRole("button", { name: "Anschluss wählen" }).click();
  const edit = page.getByRole("dialog", { name: `AP-2 ${tag} bearbeiten` });
  await expect(edit.locator("#ap-patchfeld")).toBeFocused();
  await expect(edit.locator("#ap-patchfeld")).toBeInViewport();
  await expectNoA11yViolations(page);
  await edit.getByRole("button", { name: "Abbrechen" }).click();
  await expect(edit).toHaveCount(0);

  // Verschieben mit den Pfeilen und durch Tippen
  await second.getByRole("button", { name: "Verschieben" }).click();
  const move = page.getByRole("region", { name: `AP-2 ${tag} verschieben` });
  await move.getByRole("button", { name: "Nach links" }).click();
  await expect(move.getByText("Jetzt: außerhalb der Räume")).toBeVisible();
  await plan.click({ position: { x: box.width * 0.35, y: box.height * 0.3 } });
  await expect(move.getByText(`Jetzt: Raum 2.01 ${tag}`)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await move.getByRole("button", { name: "Hier lassen" }).click();
  await expect(second.getByText(`Raum 2.01 ${tag}`)).toBeVisible();

  // Gerät vom anderen Platz holen
  await second.getByRole("button", { name: "Gerät einsetzen" }).click();
  const swap = page.getByRole("dialog", { name: /Gerät einsetzen/ });
  await swap.getByRole("button", { name: "Von anderem Platz" }).click();
  await pickChoice(swap, "Platz", `AP-1 ${tag}`);
  await expect(
    swap.getByText(`der Platz AP-1 ${tag} ist danach leer`),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await swap.getByRole("button", { name: "Einsetzen", exact: true }).click();
  await expect(second.getByText(`BSP-1-${tag}`).first()).toBeVisible();

  // Vergrößern: Die Etage passt danach nicht mehr in den Rahmen
  await page.getByRole("button", { name: "Grundriss vergrößern" }).click();
  await expect(
    page.getByRole("region", { name: "Vergrößerter Grundriss" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Ganzen Grundriss zeigen" }).click();

  // Suche findet die Seriennummer
  await page.goto(`/suche?q=${encodeURIComponent(`BSP-1-${tag}`)}`);
  await page
    .getByRole("main")
    .getByRole("link", { name: new RegExp(`AP-2 ${tag}`) })
    .first()
    .click();
  await expect(second).toBeVisible();

  await second.getByRole("button", { name: "Platz löschen" }).click();
  await confirmDialog(page, "Platz löschen");
  await expect(second).toHaveCount(0);
  await expect(
    plan.getByRole("button", { name: new RegExp(`AP-2 ${tag}`) }),
  ).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  await clearPoints(page, tag);
});

test("Access Points: andere Abteilung ohne Pflegerecht liest nur", async ({
  page,
}, testInfo) => {
  const tag = tagOf(testInfo);
  await loginAs(page, ALL, "Rita Rack");
  await clearPoints(page, tag);
  const floor = await floorWithPlan(page, tag);
  await post(page, API, {
    name: `AP-3 ${tag}`,
    area_id: null,
    port_id: null,
    needs_poe: true,
    note: "Nur für die IT",
    floor_id: floor,
    position: { x: 70, y: 60 },
    device: { source: "hand", model: "Modell A", serial: `BSP-3-${tag}` },
  });

  await loginAs(page, ["Racks.Reader"], "Tom Technik");
  await page.goto(`/bestand/standorte/etage/${floor}`);
  await page.getByRole("button", { name: `Access Point AP-3 ${tag}` }).click();
  const side = page.getByRole("region", { name: `AP-3 ${tag}` });
  await expect(side.getByText("Nur zum Lesen")).toBeVisible();
  await expect(side.getByText("Nur für die IT")).toHaveCount(0);
  await expect(side.getByRole("button", { name: "Verschieben" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Access Point setzen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await loginAs(page, ALL, "Rita Rack");
  await clearPoints(page, tag);
});

test("Access Points: Liste über alle Standorte, zum Grundriss und zurück", async ({
  page,
}, testInfo) => {
  const tag = tagOf(testInfo);
  await loginAs(page, ALL, "Rita Rack");
  await clearPoints(page, tag);
  await cleanUp(page, tag);
  const floor = await floorWithPlan(page, tag);
  const device = {
    source: "hand",
    model: "Modell A",
    serial: `BSP-7-${tag}`,
  };
  for (const [number, hung] of [
    [7, device],
    [8, { source: "ohne" }],
  ] as const) {
    await post(page, API, {
      name: `AP-${number} ${tag}`,
      floor_id: floor,
      position: { x: 10 * number, y: 60 },
      device: hung,
    });
  }

  await loginAs(page, ["Racks.Reader"], "Tom Technik");
  await page.goto("/bestand/racks/access-points");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { level: 1, name: /^Access Points/ }),
  ).toBeVisible();
  // Ohne das Recht „FortiGate“ gibt es keine Firewall, also auch keine Spalte
  await expect(main.getByText("Firewall", { exact: true })).toHaveCount(0);
  await main.getByLabel("Suchen").fill(tag);
  await expect(main.getByText(/^2 von \d+ Access Points$/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  const row = main.getByRole("row", { name: new RegExp(`AP-7 ${tag}`) });
  await expect(row).toContainText("kein Anschluss gewählt");
  await expect(row).toContainText("von Hand gepflegt");

  const download = page.waitForEvent("download");
  await main.getByRole("button", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("access-points.xlsx");

  // Die ganze Zeile öffnet das Blatt, dort wird geblättert; Esc gibt den Fokus zurück
  await row.getByText(`BSP-7-${tag}`).click();
  const sheet = page.getByRole("dialog", { name: `Access Point AP-7 ${tag}` });
  await expect(sheet.getByText(/außerhalb der Räume$/)).toBeVisible();
  await expect(sheet.getByText("Nur zum Lesen.")).toBeVisible();
  await expect(sheet.locator(".plan-cutout .ap-pin")).toBeVisible();
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("ArrowDown");
  const next = page.getByRole("dialog", { name: `Access Point AP-8 ${tag}` });
  await expect(
    next.getByText("An diesem Platz ist gerade kein Gerät."),
  ).toBeVisible();
  await expect(next.getByRole("button", { name: "Nächste" })).toBeDisabled();
  await next.getByRole("button", { name: "Vorige" }).click();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/access-points$/);

  // Zum Grundriss und zurück ins Blatt
  await row.getByText(`BSP-7-${tag}`).click();
  await sheet.getByRole("link", { name: "Im Grundriss zeigen" }).click();
  await expect(page.getByRole("region", { name: `AP-7 ${tag}` })).toBeVisible();
  await expectNoA11yViolations(page);
  await main.getByRole("link", { name: "Zurück: Access Points" }).click();
  await expect(sheet.getByText(`BSP-7-${tag}`)).toBeVisible();

  // Wer pflegt, bearbeitet und tauscht im Blatt
  await loginAs(page, ALL, "Rita Rack");
  await page.reload();
  await sheet.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: `AP-7 ${tag} bearbeiten` });
  await edit.getByLabel("Notiz", { exact: false }).fill("Hinter der Säule");
  await expectNoA11yViolations(page);
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(edit).toHaveCount(0);
  await expect(
    sheet.getByText("Hinter der Säule", { exact: true }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: "Gerät tauschen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await sheet.getByRole("button", { name: "Detail schließen" }).click();
  await main.getByLabel("Suchen").fill(tag);
  await row
    .getByRole("button", { name: `AP-7 ${tag} im Grundriss zeigen` })
    .click();
  await expect(page.getByRole("region", { name: `AP-7 ${tag}` })).toBeVisible();

  await clearPoints(page, tag);
});

test("Access Points: neue aus der FortiGate wählen und mit einem Tipp einzeichnen", async ({
  page,
}, testInfo) => {
  test.slow();
  const tag = tagOf(testInfo);
  await loginAs(page, ALL, "Rita Rack");
  await clearPoints(page, tag);
  await cleanUp(page, tag);
  const floor = await floorWithPlan(page, tag);
  const { site_id: site, site: siteName } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { site_id: number; site: string };
  // In der Testumgebung gibt es keine FortiGate: Die neuen Geräte kommen aus dem Test, beim
  // Speichern werden sie zu von Hand eingetragenen. Alles andere läuft über den Server.
  const fresh = Array.from({ length: 30 }, (_, index) => ({
    id: 900_001 + index,
    name: `neu-${index + 1} ${tag}`,
    model: "Modell A",
    serial: `BSP-N${index + 1}-${tag}`,
    firmware: "7.4",
    by_hand: false,
    state: "online",
    seen_at: null,
    firewall: index < 20 ? "fw-a" : "fw-b",
    swap_place_id: null,
    // fw-a gehört zu diesem Standort, fw-b noch zu keinem
    site_ids: index < 20 ? [site] : [],
  }));
  const placed = new Set<string>();
  const left = () => fresh.filter((device) => !placed.has(device.name));
  await page.route(`**${API}`, async (route) => {
    if (route.request().method() === "GET") {
      const response = await route.fetch();
      const body = (await response.json()) as object;
      return route.fulfill({
        response,
        json: { ...body, new_devices: left(), gate_sites: [site] },
      });
    }
    const body = route.request().postDataJSON() as {
      name: string;
      device: { device_id: number };
    };
    const device = fresh.find((one) => one.id === body.device.device_id)!;
    const { model, serial } = device;
    placed.add(device.name);
    return route.continue({
      postData: JSON.stringify({
        ...body,
        device: { source: "hand", model, serial },
      }),
    });
  });
  await page.route(`**${API}/liste`, async (route) => {
    const response = await route.fetch();
    // Neue Geräte einer nachgestellten FortiGate aus anderen Tests zählten sonst mit
    const rows = (
      (await response.json()) as { floor_id: number | null }[]
    ).filter((row) => row.floor_id !== null);
    const news = left().map((device) => ({
      id: -device.id,
      name: device.name,
      floor_id: null,
      floor: "",
      site: "",
      sites: device.site_ids.map((id) => ({
        id,
        name: siteName,
        color: "blau",
      })),
      section: "",
      room: null,
      area: null,
      needs_poe: true,
      device,
      can_place: true,
      port: null,
      uplink: null,
    }));
    return route.fulfill({ response, json: [...rows, ...news] });
  });

  // Die Firewalls und ihre Standorte kommen ebenfalls aus dem Test
  const chosen: unknown[] = [];
  await page.route(`**${API}/standorte`, async (route) => {
    if (route.request().method() === "PUT") {
      chosen.push(route.request().postDataJSON());
      return route.fulfill({ json: { changed: 1 } });
    }
    const none = { chosen: [], detected: [], at: null, by: "", by_oid: null };
    return route.fulfill({
      json: {
        gates: [
          { ...none, id: 1, name: "fw-a", detected: [site], open: 20 },
          { ...none, id: 2, name: "fw-b", open: 10 },
        ],
        sites: [{ id: site, name: siteName }],
      },
    });
  });

  // Aus der Liste über die Etage zum Grundriss
  const main = page.getByRole("main");
  await page.goto("/bestand/racks/access-points");
  const todo = main.getByRole("region", { name: /Access Points zu klären$/ });
  // Am Handy stehen nur die ersten Gründe da, je nach Bestand der Testumgebung
  await expect(todo).toBeVisible();
  const every = todo.getByRole("button", { name: /Gründe zeigen$/ });
  if (await every.isVisible()) await every.click();
  await expect(todo.getByText("ohne Standort 10")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await todo.getByRole("button", { name: /^30 zeigen, / }).click();
  await expect(main.getByText(/^30 von \d+ Access Points$/)).toBeVisible();
  await todo.getByRole("button", { name: /^Wieder alle zeigen, / }).click();
  await main.getByRole("button", { name: "Standorte der Firewalls" }).click();
  const gates = page.getByRole("dialog", { name: "Standorte der Firewalls" });
  await expect(
    gates.getByRole("button", { name: /^fw-b noch kein Standort/ }),
  ).toHaveAttribute("aria-expanded", "true");
  await gates.getByRole("checkbox", { name: siteName }).check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await gates.getByRole("button", { name: "Speichern" }).click();
  await expect(gates).toHaveCount(0);
  expect(chosen).toEqual([{ gates: [{ id: 2, site_ids: [site] }] }]);
  await page.getByRole("button", { name: "Meldung schließen" }).click();
  await main.getByLabel("Suchen").fill(`neu-2 ${tag}`);
  await expect(main.getByText(/^1 von \d+ Access Points$/)).toBeVisible();
  await expectNoA11yViolations(page);
  await main
    .getByRole("button", { name: `Platz wählen für neu-2 ${tag}` })
    .click();
  const dialog = page.getByRole("dialog", { name: `Wo hängt neu-2 ${tag}?` });
  await expect(dialog.getByRole("link").first()).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.locator(`a[href^="/bestand/standorte/etage/${floor}?"]`).click();
  const panel = page.getByRole("region", { name: "Access Points einzeichnen" });
  await expect(panel.getByText(`neu-2 ${tag} ist gewählt.`)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  const plan = page.getByRole("group", { name: "Grundriss Erdgeschoss" });
  const box = (await plan.boundingBox())!;
  await plan.click({ position: { x: box.width * 0.15, y: box.height * 0.3 } });
  await expect(
    page.getByText(`neu-2 ${tag} ist eingezeichnet: Raum 2.01 ${tag}`),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const pin = plan.getByRole("button", { name: new RegExp(`neu-2 ${tag}`) });
  await expect(pin).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(pin).toHaveCount(0);
  await expect(
    page.getByText(`neu-2 ${tag} ist wieder ohne Platz.`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Meldung schließen" }).click();
  await panel.getByRole("button", { name: "Fertig" }).click();

  // Auf der Etage und am Standort steht nur die Zahl, nicht die ganze Liste
  // und nur, was an einer Firewall dieses Standorts hängt
  await expect(main.getByText(/^\d+ Access Points ohne Platz/)).toHaveText(
    /^19 /,
  );
  await expect(main.getByText(/^10 Access Points hängen/)).toBeVisible();
  await expect(main.getByText(`BSP-N5-${tag}`)).toHaveCount(0);
  await expectNoA11yViolations(page);
  await main.getByRole("button", { name: "Access Points einzeichnen" }).click();
  await expect(panel.getByRole("button", { name: /^fw-b/ })).toHaveCount(0);
  await panel.getByRole("button", { name: "Weitere 13 zeigen" }).click();
  await expect(panel.getByText(`BSP-N20-${tag}`)).toBeVisible();
  await panel.getByRole("button", { name: "Alle 29 anzeigen" }).click();
  await expect(panel.getByRole("button", { name: /^fw-b/ })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await page.unrouteAll({ behavior: "wait" });
  await clearPoints(page, tag);
});

test("Access Points: SSIDs, VLANs am Anschluss und RADIUS-VLANs im Blatt", async ({
  page,
}, testInfo) => {
  const tag = tagOf(testInfo);
  await loginAs(page, ALL, "Rita Rack");
  await clearPoints(page, tag);
  await cleanUp(page, tag);
  const floor = await floorWithPlan(page, tag);
  await post(page, API, {
    name: `AP-9 ${tag}`,
    floor_id: floor,
    position: { x: 40, y: 60 },
    device: { source: "hand", model: "Modell A", serial: `BSP-9-${tag}` },
  });
  // In der Testumgebung gibt es weder FortiGate noch gelesene Switches: Was sie melden, kommt
  // aus dem Test. Die Berechnung selbst prüfen die Tests am Server.
  let stored: number[] | null = null;
  const label = (number: number) => ({ number, text: `${number} Projekt` });
  await page.route(`**${API}/liste`, async (route) => {
    const response = await route.fetch();
    const rows = (await response.json()) as (Named & { device: object })[];
    const json = rows.map((row) =>
      row.name === `AP-9 ${tag}`
        ? {
            ...row,
            device: { ...row.device, firewall: "fw-a", by_hand: false },
            port: { id: 1, title: "PP-1, Anschluss 1" },
            uplink: { id: 2, title: "SW-1, Anschluss 1" },
            vlans: { state: "fehlt", missing: ["30 Geräte"], reason: "" },
          }
        : row,
    );
    return route.fulfill({ response, json });
  });
  await page.route(`**${API}/wlan/*`, (route) => {
    const ssid = {
      name: "",
      bands: ["2,4 GHz", "5 GHz"],
      bridge: true,
      vlans: [{ number: 30, text: "30 Geräte" }],
      pool: false,
      schedule: "",
      radius: null,
    };
    const radius = {
      vlans: stored?.map(label) ?? null,
      at: stored && "2026-01-02T08:00:00Z",
      by: stored ? "Ina Beispiel" : "",
      by_oid: null,
    };
    const need = (
      vlan: number,
      text: string,
      why: string,
      present: string,
    ) => ({
      vlan,
      text,
      why: [why],
      present,
    });
    return route.fulfill({
      json: {
        online: true,
        ssids: [
          { ...ssid, id: 1, ssid: "geraete", schedule: "Betriebszeit" },
          { ...ssid, id: 2, ssid: "projekt", vlans: [label(40)], radius },
          { ...ssid, id: 3, ssid: "gaeste", bridge: false, vlans: [] },
        ],
        check: {
          state: "fehlt",
          reason: "",
          needs: [
            need(
              0,
              "10 Verwaltung",
              "Verwaltung des Access Points",
              "liegt_an",
            ),
            need(30, "30 Geräte", "SSID geraete", "fehlt"),
            need(40, "40 Projekt", "SSID projekt", "nur_untagged"),
          ],
          more: ["42 Projekt"],
          more_count: 1,
          unclear: stored ? [] : ["projekt"],
          read_at: "2026-01-02T06:40:00Z",
          port: "SW-1, Anschluss 1",
          device_id: 1,
        },
        run: {
          joined: "2026-01-01T05:00:00Z",
          restarted: "2026-01-01T04:59:00Z",
          failure: "",
          speed: 100,
          neighbour: "sw-1, port1",
          neighbour_state: "passt",
          radios: [{ band: "5 GHz", channel: 48, load: 9 }],
        },
        can_edit: true,
      },
    });
  });
  await page.route(`**${API}/ssids/2/radius`, (route) => {
    if (route.request().method() === "PUT") {
      stored = (route.request().postDataJSON() as { vlans: number[] }).vlans;
      return route.fulfill({ json: { id: 2 } });
    }
    const choices = Array.from({ length: 14 }, (_, index) => ({
      ...label(41 + index),
      hint: index === 0 ? "hat in der FortiGate einen Namen für RADIUS" : "",
    }));
    return route.fulfill({
      json: { ssid: "projekt", firewall: "fw-a", picked: [41], choices },
    });
  });

  await page.goto("/bestand/racks/access-points");
  const main = page.getByRole("main");
  await main.getByLabel("Suchen").fill(`AP-9 ${tag}`);
  const row = main.getByRole("row", { name: new RegExp(`AP-9 ${tag}`) });
  await expect(row).toContainText("VLAN 30 fehlt");
  await expectNoA11yViolations(page);
  await row.getByText(`BSP-9-${tag}`).click();
  const sheet = page.getByRole("dialog", { name: `Access Point AP-9 ${tag}` });
  await expect(
    sheet.getByText("VLAN 30 fehlt am Switch-Anschluss"),
  ).toBeVisible();
  const port = sheet.getByRole("region", { name: /^VLANs am Anschluss/ });
  await expect(port.getByText("teilweise nicht prüfbar")).toBeVisible();
  await expect(port.getByRole("listitem")).toHaveCount(3);
  await expect(
    port.getByRole("link", { name: "VLANs am Switch ansehen" }),
  ).toBeVisible();
  await expect(sheet.getByText("üblich sind 1000 Mbit/s")).toBeAttached();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await sheet
    .getByRole("button", { name: "RADIUS-VLANs hinterlegen für projekt" })
    .click();
  const form = page.getByRole("dialog", { name: "RADIUS-VLANs für projekt" });
  await form.getByLabel("Suchen").fill("42");
  await form.getByRole("checkbox", { name: "42 Projekt" }).check();
  await expect(form.getByText("Diese VLANs (2 gewählt)")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form).toHaveCount(0);
  await expect(
    page.getByText("Die RADIUS-VLANs für projekt sind gespeichert."),
  ).toBeVisible();
  await expect(
    sheet.getByText("Hinterlegt: 41 Projekt, 42 Projekt."),
  ).toBeVisible();
  await expect(sheet.getByText("teilweise nicht prüfbar")).toHaveCount(0);
  await expectNoA11yViolations(page);

  await page.unrouteAll({ behavior: "wait" });
  await clearPoints(page, tag);
});
