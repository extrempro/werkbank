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
  post,
  postDevice,
  type Named,
  postOwned,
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

interface Ports {
  ports: { kind: string; ports: { id: number }[] }[];
}

/** Hohes Rack mit Server und Switch, beide mit einem Kabel verbunden; liefert den Raum */
async function wiredRack(page: Page, tag: string) {
  const floor = await ownRoom(page, tag);
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: (Named & Record<string, unknown>)[] };
  const room = detail.rooms[0];
  await page.request.put(`/api/inventory/rooms/${room.id}`, {
    data: { ...room, kind: "serverraum" },
    headers,
  });
  await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `R ${tag}`,
    units: 42,
  });
  const read = async <T>(path: string) =>
    (await (await page.request.get(path)).json()) as T;
  const { racks } = await read<{ racks: Named[] }>("/api/racks");
  const rack = racks.find((entry) => entry.name === `R ${tag}`)!.id;
  const { models } = await read<{ models: Named[] }>("/api/racks/modelle");
  const place = (unit: number) => ({ rack_id: rack, unit, side: "vorn" });
  for (const [name, model, unit] of [
    [`server-${tag}`, "Server, 2 HE", 1],
    [`switch-${tag}`, "Switch", 40],
  ] as const) {
    await postDevice(page, {
      name,
      model_id: models.find((entry) => entry.name.startsWith(model))!.id,
      place: place(unit),
    });
  }
  const { devices } = await read<{ devices: Named[] }>("/api/racks/geraete");
  const portOf = async (name: string) => {
    const { id } = devices.find((entry) => entry.name === name)!;
    const { ports } = await read<Ports>(`/api/racks/geraete/${id}`);
    return ports.find((group) => group.kind === "kupfer")!.ports[0].id;
  };
  await post(page, "/api/racks/kabel", {
    port_id: await portOf(`server-${tag}`),
    other_id: await portOf(`switch-${tag}`),
  });
  return room.id;
}

test("Ausbauen: zurück zum Rack, freier Platz hervorgehoben, wieder einbauen", async ({
  page,
}, testInfo) => {
  const tag = `aus-${testInfo.project.name}`;
  const name = `server-${tag}`;
  await loginAs(page, ALL, "Rita Rack");
  await cleanUp(page, tag);
  const room = await wiredRack(page, tag);
  await page.goto(`/bestand/racks/raum/${room}`);
  const inRack = page.getByRole("link", { name: new RegExp(name) });

  // „Zurück“ führt zum Rack, solange man von dort kommt
  await inRack.click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.getByRole("link", { name: `Zurück: Rack R ${tag}` }).click();
  await expect(inRack).toBeFocused();

  // Mit Kabel fragt „Ausbauen“ nach
  await inRack.click();
  await page.getByRole("button", { name: "Platz ändern" }).click();
  const form = page.getByRole("dialog", { name: `${name}: Platz ändern` });
  await form.getByRole("button", { name: "Noch offen" }).click();
  await form.getByRole("button", { name: "Ausbauen" }).click();
  await expect(
    page.getByRole("alertdialog").getByText(/hängt noch 1 Kabel/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await confirmDialog(page, "Ausbauen");

  // Im Raum: Platz ohne Scrollen zu sehen, Meldung mit beiden Wegen
  await expect(page).toHaveURL(new RegExp(`/raum/${room}\\?rack=`));
  const toast = page.locator(".feedback");
  await expect(toast).toContainText("HE 1 bis 2");
  await expect(toast).toContainText("1 Kabel ist getrennt");
  // Auch ganz unten im Rack liegt die Meldung nicht über dem Platz
  await expect
    .poll(async () => {
      const place = (await page.locator(".rack-freed").boundingBox())!;
      const over = (await toast.boundingBox())!;
      return place.y > 0 && place.y + place.height <= over.y;
    })
    .toBe(true);
  await expect(inRack).toHaveCount(0);
  await expect(toast.getByRole("link", { name: "Gerät öffnen" })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await toast.getByRole("button", { name: "Wieder einbauen" }).click();
  await expect(toast).toContainText(`${name} sitzt wieder in Rack R ${tag}`);
  await expect(page.locator(".rack-freed")).toHaveCount(0);
  await expect(inRack).toBeFocused();

  // Ohne Kabel sofort; „Gerät öffnen“ führt zum ausgebauten Gerät
  await inRack.click();
  await page.getByRole("button", { name: "Platz ändern" }).click();
  await form.getByRole("button", { name: "Noch offen" }).click();
  await form.getByRole("button", { name: "Ausbauen" }).click();
  await toast.getByRole("link", { name: "Gerät öffnen" }).click();
  await expect(page.getByText("nicht eingebaut")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Zurück: Infrastruktur" }),
  ).toBeVisible();
  await cleanUp(page, tag);
});
