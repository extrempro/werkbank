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
  type Named,
  postDevice,
  postOwned,
} from "./raeume";
import { test } from "./shared";

// Modelle bleiben nach dem Test stehen: „Server, 2 HE“ gibt es darum hier nicht (racks.spec.ts).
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

async function send(
  page: Page,
  method: "post" | "put",
  path: string,
  data: unknown,
): Promise<{ id: number }> {
  const response = await page.request[method](path, { headers, data });
  expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as { id: number };
}

/** Gerät mit Stromanschlüssen; Modelle sind je Name einmalig, beim Wiederholen bleibt es */
async function powered(
  page: Page,
  name: string,
  kind: string,
  units: number,
  groups: { prefix: string; count: number; side?: string; flow?: string }[],
  place: unknown,
) {
  const ports = groups.map((group) => ({ kind: "strom", ...group }));
  const model = `Modell ${name}`;
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: Named[] };
  const known = models.find((entry) => entry.name === model);
  const { id } = await postDevice(page, {
    name,
    ...(known
      ? { model_id: known.id }
      : { new_model: { name: model, kind, units, ports } }),
    place,
  });
  const detail = (await (
    await page.request.get(`/api/racks/geraete/${id}`)
  ).json()) as { ports: { ports: Named[] }[] };
  const all = detail.ports.flatMap((group) => group.ports);
  return {
    id,
    port: (wanted: string) => all.find((port) => port.name === wanted)!.id,
  };
}

test("Senkrechte Steckdosenleiste: einbauen, ansehen, Stromweg bis zur USV", async ({
  page,
}, testInfo) => {
  const tag = `Leiste ${testInfo.project.name}`;
  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag);
  const { rooms } = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: Named[] };
  const room = rooms[0];
  await send(page, "put", `/api/inventory/rooms/${room.id}`, {
    name: room.name,
    x: 10,
    y: 10,
    w: 30,
    h: 30,
    kind: "serverraum",
  });
  const rack = await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `R ${tag}`,
    units: 24,
  });
  const at = (unit: number) => ({ rack_id: rack.id, unit, side: "vorn" });
  const ups = await powered(
    page,
    `usv ${tag}`,
    "usv",
    2,
    [{ prefix: "Ausgang", count: 8, side: "hinten", flow: "ausgang" }],
    at(1),
  );
  const server = await powered(
    page,
    `srv ${tag}`,
    "server",
    3,
    [{ prefix: "Netzteil", count: 2, side: "hinten" }],
    at(12),
  );
  const strip = [
    { prefix: "Eingang", count: 1 },
    { prefix: "Dose", count: 20 },
  ];
  const a = await powered(page, `pdu-a ${tag}`, "leiste", 1, strip, null);
  const b = await powered(page, `pdu-b ${tag}`, "leiste", 1, strip, {
    rack_id: rack.id,
    side: "hinten",
    edge: "rechts",
  });

  // Einbauen: seitlich statt in einer Höheneinheit
  await page.goto(`/bestand/racks/geraete/${a.id}`);
  await page.getByRole("button", { name: "Einbauen" }).click();
  const form = page.getByRole("dialog", { name: `pdu-a ${tag}: Platz ändern` });
  const search = form.getByRole("combobox");
  const option = form.getByRole("radio", { name: new RegExp(`R ${tag}`) });
  await expect(option.or(search).first()).toBeVisible();
  if (await option.count()) {
    await option.check();
  } else {
    await search.fill(`R ${tag}`);
    await form.getByRole("option", { name: new RegExp(`R ${tag}`) }).click();
  }
  await expect(form.getByLabel(/Unterste Höheneinheit/)).toBeVisible();
  await form.getByRole("button", { name: "senkrecht links" }).click();
  await expect(form.getByLabel(/Unterste Höheneinheit/)).toHaveCount(0);
  await form.getByRole("button", { name: "hinten" }).click();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form).toHaveCount(0);
  await expect(
    page.getByText(/seitlich hinten links \(von hinten gesehen\)/).first(),
  ).toBeVisible();

  // „Im Rack zeigen“ wechselt nach hinten und hebt sie hervor
  await page.getByRole("link", { name: "Im Rack zeigen" }).click();
  const left = page.getByRole("list", { name: "Seitlich links, senkrecht" });
  const right = page.getByRole("list", { name: "Seitlich rechts, senkrecht" });
  await expect(left.getByRole("link")).toHaveAttribute("aria-current", "true");
  await expect(left).toContainText(`pdu-a ${tag}`);
  await expect(right).toContainText(`pdu-b ${tag}`);
  await expect(page.getByText("5 von 24 HE belegt")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Von vorn tauschen die Seiten
  await page.getByRole("button", { name: "Vorn", exact: true }).click();
  await expect(left).toContainText(`pdu-b ${tag}`);
  await expect(right).toContainText(`pdu-a ${tag}`);

  // USV → Leiste → Server
  for (const [one, two] of [
    [ups.port("Ausgang 1"), a.port("Eingang 1")],
    [ups.port("Ausgang 2"), b.port("Eingang 1")],
    [a.port("Dose 5"), server.port("Netzteil 1")],
    [b.port("Dose 5"), server.port("Netzteil 2")],
  ]) {
    await send(page, "post", "/api/racks/kabel", {
      port_id: one,
      other_id: two,
      label: "",
    });
  }
  await page.goto(
    `/bestand/racks/raum/${room.id}?ansicht=kabel&geraet=${a.id}`,
  );
  await page.getByRole("button", { name: "Hinten", exact: true }).click();
  const cables = page.getByRole("region", { name: "Kabel im Raum" });
  await expect(cables.getByText("2 von 21 Anschlüssen belegt")).toBeVisible();
  await expect(cables.locator("[data-weg]")).toHaveCount(2);
  await expect(
    cables.getByText(/seitlich hinten links \(von hinten gesehen\)/),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // In 3D hängt sie außen am Gestell, mit denselben Kabeln daneben
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.getByRole("img", { name: /^Racks in 3D/ })).toBeVisible();
  await page.getByRole("button", { name: "Zum Gerät" }).click();
  await expect(cables.getByText("2 von 21 Anschlüssen belegt")).toBeVisible();
  await expectNoA11yViolations(page);

  // Netzteil → Leiste → USV: in der Zeichnung und als Liste
  await page.goto(
    `/bestand/racks/geraete/${server.id}?anschluss=${server.port("Netzteil 1")}`,
  );
  await page.getByRole("button", { name: "Ganzer Weg" }).click();
  const way = page.getByRole("region", { name: /^Weg ab/ });
  await expect(
    way.getByText(`Von srv ${tag}, Netzteil 1 bis usv ${tag}, Ausgang 1.`),
  ).toBeVisible();
  await expect(way.getByRole("link", { name: /pdu-a/ })).toContainText(
    "Strom über Eingang 1",
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Geräteinfos" }).click();
  const supply = page.getByRole("region", { name: /Stromversorgung/ });
  await expect(supply.getByText(/hängt nur an einer USV/)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Was hängt an der USV?
  await page.goto(`/bestand/racks/geraete/${ups.id}`);
  const hanging = supply.getByRole("list", { name: `Geräte an usv ${tag}` });
  await expect(hanging.getByRole("listitem")).toHaveCount(1);
  await expect(hanging).toContainText(`über pdu-a ${tag} und pdu-b ${tag}`);
  await expect(hanging).toContainText("nur an dieser USV");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Eingang an der Leiste eintragen
  await page.goto(`/bestand/racks/geraete/${a.id}`);
  await page.getByRole("button", { name: "Anschlüsse ändern" }).click();
  const ports = page.getByRole("dialog", {
    name: `Anschlüsse von pdu-a ${tag}`,
  });
  await ports
    .getByRole("combobox", { name: "Stromrichtung" })
    .first()
    .selectOption({ label: "Eingang" });
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await ports.getByRole("button", { name: "Speichern" }).click();
  await expect(ports).toHaveCount(0);
  await expect(supply.getByText(`Strom von usv ${tag}.`)).toBeVisible();
  await cleanUp(page, tag);
});
