import { expect, test } from "@playwright/test";
import { png } from "./bild";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import { headers, ownRoom, postDevice, type Named } from "./raeume";

const ALL = [
  "Bestand.Editor",
  "Standorte.Admin",
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
];

test("Standorte: Geräte auf dem Grundriss setzen, verschieben und wegnehmen", async ({
  page,
}, testInfo) => {
  // Viele Schritte, dazu axe in jedem Zustand
  test.slow();
  // Ohne den Namen des Profils: Andere Tests räumen alles weg, was ihn im Namen trägt
  const tag = `Geräte ${testInfo.project.name.charAt(0)}${Date.now() % 100000}`;
  await loginAs(page, ALL, "Bernd Bestand");
  const floor = await ownRoom(page, tag, ["1.01", "1.02"]);
  const plan = await page.request.put(`/api/inventory/floors/${floor}/plan`, {
    headers: { ...headers, "Content-Type": "image/png" },
    data: png(200, 100),
  });
  expect(plan.ok()).toBe(true);
  const { rooms } = (await plan.json()) as { rooms: Named[] };
  const [one, two] = ["1.01", "1.02"].map(
    (name) => rooms.find((room) => room.name === name)!.id,
  );
  const kinds = (await (
    await page.request.get("/api/inventory/master-data")
  ).json()) as { kinds: Named[] };
  const added = await page.request.post("/api/inventory/hardware", {
    headers,
    data: {
      kind_id: kinds.kinds.find((kind) => kind.name === "Monitor")!.id,
      name: `Display ${tag}`,
      room_id: one,
    },
  });
  expect(added.ok()).toBe(true);
  const hardware = ((await added.json()) as Named).id;
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const device = await postDevice(page, {
    name: `sw ${tag}`,
    model_id: models.models.find((entry) => entry.name.startsWith("Switch"))!
      .id,
    place: { room_id: two, spot: "Fensterbank" },
  });
  const places = async () =>
    (await (
      await page.request.get(`/api/racks/grundriss/etagen/${floor}`)
    ).json()) as { name: string; room_id: number; x: number | null }[];
  const display = async () =>
    (await places()).find((entry) => entry.name.startsWith("Display"))!;

  await page.goto(`/bestand/standorte/etage/${floor}`);
  await page.getByRole("button", { name: "Geräte setzen (2)" }).click();
  await page.getByRole("button", { name: new RegExp(`^Display`) }).click();
  await expect(page.getByText("Eingetragen ist Raum 1.01")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Antippen: mitten im ersten Raum (10 bis 40 Prozent)
  const layer = page.locator(".dev-layer");
  const tap = async (x: number, y: number) => {
    await layer.scrollIntoViewIfNeeded();
    const box = (await layer.boundingBox())!;
    await layer
      .locator(".ap-catch")
      .click({ position: { x: box.width * x, y: box.height * y } });
  };
  await tap(0.25, 0.25);
  await expect(page.getByText(/^Display.* ist eingezeichnet/)).toBeVisible();
  // Das zweite ohne Zeiger
  await page.getByRole("button", { name: /^sw / }).click();
  await page.getByRole("button", { name: "In den Raum setzen" }).click();
  await expect(page.getByText(/Alle Geräte auf der Etage/)).toBeVisible();
  await page.getByRole("button", { name: "Fertig" }).click();
  await expect(page.locator(".plan-kinds")).toContainText("Gerät im Raum");

  // Verschieben in den anderen Raum: Er ändert sich am Gerät mit, „Rückgängig“ stellt zurück
  await page.getByRole("button", { name: /^Gerät Display/ }).click();
  const side = page.locator(".room-side");
  await expect(side.getByRole("link", { name: "Gerät öffnen" })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await side.getByRole("button", { name: "Verschieben" }).click();
  await tap(0.7, 0.3);
  await expect(side.getByText(/Neuer Raum: Raum 1\.02/)).toBeVisible();
  await side.getByRole("button", { name: "Nach links" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await side.getByRole("button", { name: "Hier lassen" }).click();
  await expect(page.getByText(/Vorher war Raum 1\.01/)).toBeVisible();
  expect((await display()).room_id).toBe(two);
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(async () => (await display()).room_id).toBe(one);
  await expect(side.getByRole("link", { name: "Raum 1.01" })).toBeVisible();

  // Am Handy liegt die Meldung sonst über den Knöpfen
  await page.getByRole("button", { name: "Meldung schließen" }).click();
  // Im Raum stehen alle Geräte; wegnehmen lässt das Gerät im Raum
  await side.getByRole("link", { name: "Raum 1.01" }).click();
  await expect(
    side.getByRole("heading", { name: /^Geräte im Raum/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await side.getByRole("button", { name: /^Display/ }).click();
  await side.getByRole("button", { name: "Vom Grundriss nehmen" }).click();
  await expect(side.getByText("Noch nicht eingezeichnet.")).toBeVisible();
  expect(await display()).toMatchObject({ room_id: one, x: null });

  // Nur „Racks & Kabel“ lesen: nichts aus dem IT-Bestand, nichts zu ändern
  await loginAs(page, ["Racks.Reader"], "Lea Liest");
  await page.goto(`/bestand/standorte/etage/${floor}`);
  await page.getByRole("button", { name: /^Gerät sw / }).click();
  await expect(side.getByText("Fensterbank")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Verschieben|Geräte setzen/ }),
  ).toHaveCount(0);
  expect(await places()).toHaveLength(1);
  await expectNoA11yViolations(page);

  await loginAs(page, ALL, "Bernd Bestand");
  for (const path of [
    `/api/racks/geraete/${device.id}`,
    `/api/inventory/hardware/${hardware}`,
  ]) {
    await page.request.delete(path, { headers });
  }
});
