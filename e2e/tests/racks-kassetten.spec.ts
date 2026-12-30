import { expect, type Page } from "@playwright/test";
import {
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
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

async function send<T = { id: number }>(
  page: Page,
  method: "get" | "post" | "put",
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await page.request[method](path, { headers, data });
  expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** Gerät einer Art; Modelle sind je Name einmalig, beim Wiederholen bleibt es */
async function deviceOf(
  page: Page,
  name: string,
  kind: string,
  ports: number,
  place: unknown,
) {
  const model = `Modell ${name}`;
  const { models } = await send<{ models: Named[] }>(
    page,
    "get",
    "/api/racks/modelle",
  );
  const known = models.find((entry) => entry.name === model);
  const groups = ports
    ? [{ kind: "kupfer", count: ports, rows: 1, prefix: "", side: "vorn" }]
    : [];
  return postDevice(page, {
    name,
    ...(known
      ? { model_id: known.id }
      : { new_model: { name: model, kind, units: 1, ports: groups } }),
    place,
  });
}

async function portsOf(page: Page, device: number) {
  const { ports } = await send<{ ports: { ports: { id: number }[] }[] }>(
    page,
    "get",
    `/api/racks/geraete/${device}`,
  );
  return ports.flatMap((group) => group.ports.map((port) => port.id));
}

test("Kassettenrahmen: einsetzen, zuordnen, verbinden, im Rack sehen, trennen", async ({
  page,
}, testInfo) => {
  const tag = `rahmen-${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag);
  const { rooms } = await send<{ rooms: Named[] }>(
    page,
    "get",
    `/api/inventory/floors/${floor}`,
  );
  const room = rooms[0];
  await send(page, "put", `/api/inventory/rooms/${room.id}`, {
    name: room.name,
    x: 10,
    y: 10,
    w: 30,
    h: 30,
    kind: "verteiler",
  });
  const rack = await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `R ${tag}`,
    units: 12,
  });
  const at = (unit: number) => ({ rack_id: rack.id, unit, side: "vorn" });
  const panel = await deviceOf(page, `pf-${tag}`, "patchfeld", 24, at(10));
  const frame = await deviceOf(page, `kr-${tag}`, "kassettenrahmen", 0, at(9));
  const swit = await deviceOf(page, `sw-${tag}`, "switch", 24, at(8));
  const [pf, sw] = [
    await portsOf(page, panel.id),
    await portsOf(page, swit.id),
  ];
  // Ein Kabel, das es schon vor dem Rahmen gab
  await send(page, "post", "/api/racks/kabel", {
    port_id: pf[0],
    other_id: sw[0],
    label: `alt-${tag}`,
  });

  // Kassetten einsetzen
  await page.goto(`/bestand/racks/geraete/${frame.id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `kr-${tag}` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Kassetten einsetzen" }).click();
  const insert = page.getByRole("dialog", { name: "Kassetten einsetzen" });
  await insert.getByLabel(/^Plätze/).fill("1-3");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await insert.getByRole("button", { name: "Einsetzen" }).click();
  await expect(page.getByText("3 Kassetten sind eingesetzt.")).toBeVisible();
  const front = page.getByRole("group", {
    name: `Vorderseite von kr-${tag}`,
  });
  await expect(
    front.getByRole("button", { name: /^Kassette 1, .*frei$/ }),
  ).toBeVisible();

  // Das vorhandene Kabel gehört zu Kassette 1
  await page.getByRole("button", { name: "Vorhandene Kabel zuordnen" }).click();
  const assign = page.getByRole("dialog", {
    name: "Vorhandene Kabel zuordnen",
  });
  await expect(
    assign.getByRole("combobox", { name: `Kassette für alt-${tag}` }),
  ).not.toHaveValue("");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await assign.getByRole("button", { name: "Zuordnen" }).click();
  await expect(page.getByText("1 Kabel ist zugeordnet.")).toBeVisible();
  await expect(
    front.getByRole("button", { name: /^Kassette 1, .*gesteckt/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Am Switch verbinden: Die Kassette zum Anschluss ist vorgeschlagen
  await page.goto(`/bestand/racks/geraete/${swit.id}?anschluss=${sw[1]}`);
  await page.getByRole("button", { name: "Verbinden" }).first().click();
  const connect = page.getByRole("dialog", { name: /Anschluss 2 verbinden$/ });
  await connect.getByRole("radio", { name: new RegExp(`pf-${tag}`) }).check();
  await expect(connect.getByText("Kassette 2", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await connect
    .getByRole("button", { name: /^Verbinden( und schließen)?$/ })
    .click();
  await expect(
    page.getByText(/^Das Kabel .*aus Kassette 2 ist eingetragen\.$/),
  ).toBeVisible();

  // Im Rack: Der Rahmen nennt seine Kassetten, ein Klick zeigt den Weg
  await page.goto(
    `/bestand/racks/raum/${room.id}?ansicht=kabel&geraet=${frame.id}`,
  );
  await expect(
    page.getByRole("heading", { name: "2 von 3 Kassetten gesteckt" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: /^Kassette 2/ }).click();
  await expect(
    page.getByText(new RegExp(`kr-${tag}, Kassette 2`)).first(),
  ).toBeVisible();

  // Trennen am Rahmen: Die Kassette ist wieder frei und behält ihre Nummer
  await page.goto(`/bestand/racks/geraete/${frame.id}?kassette=2`);
  const bubble = page.getByRole("dialog", { name: "Kassette 2" });
  await expect(bubble).toContainText(`sw-${tag}, Anschluss 2`);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await bubble.getByRole("button", { name: "Kabel trennen" }).click();
  await confirmDialog(page, "Kabel trennen");
  await expect(
    page.getByRole("button", { name: /^Kassette 2, .*frei$/ }),
  ).toBeVisible();
  await cleanUp(page, tag);
});
