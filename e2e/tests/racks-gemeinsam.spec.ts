import { expect, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import { cleanUp, headers, ownRoom, type Named, postOwned } from "./raeume";
import { test } from "./shared";

// Legt einen Pflegebereich an: Solange es ihn gibt, ist er überall Pflicht
test.use({ shared: "netz-bereiche" });

const ADMIN = [
  "Racks.Reader",
  "Racks.Editor",
  "Racks.Admin",
  "Netz.Reader",
  "Netz.Editor",
  "Netz.Admin",
  "Bestand.Reader",
  "Bestand.Editor",
  "Standorte.Admin",
];
const MEMBER = "Mara Bereich";

const read = async <T>(page: Page, path: string) =>
  (await (await page.request.get(path)).json()) as T;

async function removeAreas(page: Page, tag: string) {
  const { areas } = await read<{ areas: Named[] }>(page, "/api/netz/bereiche");
  for (const area of areas.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/netz/bereiche/${area.id}`, { headers });
  }
}

/** Rack mit Switch im Bereich der Verwaltung, der an einem gemeinsamen Patchfeld steckt */
async function setUp(page: Page, tag: string) {
  const floor = await ownRoom(page, tag);
  const { rooms } = await read<{ rooms: Named[] }>(
    page,
    `/api/inventory/floors/${floor}`,
  );
  const room = rooms[0];
  await page.request.put(`/api/inventory/rooms/${room.id}`, {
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
  const { people } = await read<{ people: { id: string; name: string }[] }>(
    page,
    "/api/netz/bereiche",
  );
  const member = people.find((entry) => entry.name === MEMBER)!;
  for (const [name, grants] of [
    [`Technik ${tag}`, []],
    [`Haustechnik ${tag}`, [{ user_id: member.id }]],
  ] as const) {
    const made = await page.request.post("/api/netz/bereiche", {
      headers,
      data: { name, grants },
    });
    expect(made.ok(), await made.text()).toBe(true);
  }
  const { areas } = await read<{ areas: Named[] }>(page, "/api/netz/bereiche");
  const area_id = areas.find((entry) => entry.name === `Technik ${tag}`)!.id;
  const rack = await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `R ${tag}`,
    units: 12,
    area_id,
  });
  const { models } = await read<{ models: Named[] }>(
    page,
    "/api/racks/modelle",
  );
  const device = async (
    name: string,
    kind: string,
    unit: number,
    owner: Record<string, unknown>,
  ) => {
    const model = `Modell ${name}`;
    const known = models.find((entry) => entry.name === model);
    const { id } = await postOwned(page, "/api/racks/geraete", {
      name,
      ...(known
        ? { model_id: known.id }
        : {
            new_model: {
              name: model,
              kind,
              units: 1,
              ports: [{ kind: "kupfer", count: 4, side: "vorn", rows: 1 }],
            },
          }),
      place: { rack_id: rack.id, unit, side: "vorn" },
      ...owner,
    });
    const detail = await read<{ ports: { ports: Named[] }[] }>(
      page,
      `/api/racks/geraete/${id}`,
    );
    return { id, port: detail.ports[0].ports[0].id };
  };
  const shared = { shared: true, area_id: null, department_id: null };
  const panel = await device(`feld-${tag}`, "patchfeld", 8, shared);
  const spare = await device(`frei-${tag}`, "patchfeld", 6, shared);
  const own = await device(`switch-${tag}`, "switch", 7, { area_id });
  const cable = await page.request.post("/api/racks/kabel", {
    headers,
    data: { port_id: panel.port, other_id: own.port },
  });
  expect(cable.ok(), await cable.text()).toBe(true);
  return { panel, spare };
}

test("Gemeinsam genutzte Geräte: anlegen, erkennen und nur ohne Kabel ausbauen", async ({
  page,
}, testInfo) => {
  const tag = `gem-${testInfo.project.name}`;
  // Einmal anmelden, damit es die Person für die Freigabe gibt
  await loginAs(page, ["Racks.Reader"], MEMBER);
  await loginAs(page, ADMIN, "Rita Rack");
  await cleanUp(page, tag);
  await removeAreas(page, tag);
  try {
    const { panel, spare } = await setUp(page, tag);

    await loginAs(page, ["Racks.Reader"], MEMBER);
    await page.goto("/bestand/racks/geraete");
    await expect(page.getByText(/und alle gemeinsamen Geräte\./)).toBeVisible();

    // Eine Blende ist von selbst gemeinsam, ein Switch kann es nicht sein
    await page.getByRole("button", { name: "Gerät anlegen" }).first().click();
    const form = page.getByRole("dialog", { name: "Gerät anlegen" });
    const fresh = form.getByRole("button", { name: /neues Modell/i });
    await fresh.click();
    const kind = form.getByRole("combobox", { name: /^Art/ });
    await kind.selectOption("switch");
    await expect(form.getByText("Wer pflegt das Gerät?")).toHaveCount(0);
    await kind.selectOption("blende");
    await expect(
      form.getByRole("button", { name: "gemeinsam genutzt", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(form.locator("#rack-abteilung")).toHaveCount(0);
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
    await form
      .locator("#modell-name")
      .fill(`Modell blende-${tag} ${Date.now()}`);
    await form.getByRole("button", { name: "Noch offen" }).click();
    await form.locator("#geraet-name").fill(`blende-${tag}`);
    await form.getByRole("button", { name: /^Gerät anlegen$/i }).click();
    await expect(form).toHaveCount(0);

    // In der Liste mit Marke und eigenem Filter
    await page.goto("/bestand/racks/geraete?ansicht=gemeinsam");
    await page.getByLabel("Suchen").fill(tag);
    await expect(
      page.getByRole("link", { name: `blende-${tag}` }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: `switch-${tag}` })).toHaveCount(
      0,
    );
    await expect(page.locator(".shared-tag")).toHaveCount(3);
    await expectNoA11yViolations(page);
    await expectControlsApart(page);

    // Steckt ein Kabel, bleibt Ausbauen und Löschen denen, die verwalten
    await page.goto(`/bestand/racks/geraete/${panel.id}`);
    await expect(page.locator(".shared-tag")).toBeVisible();
    await page.getByRole("button", { name: "Bearbeiten" }).first().click();
    const edit = page.getByRole("dialog");
    await expect(edit.getByText(/Hier steckt noch 1 Kabel/)).toBeVisible();
    await expect(
      edit.getByRole("button", { name: "Gerät löschen" }),
    ).toBeDisabled();
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
    const denied = await page.request.delete(`/api/racks/geraete/${panel.id}`, {
      headers,
    });
    expect(denied.status()).toBe(403);

    // Ohne Kabel darf es jede Person, die einen Bereich pflegt
    await page.goto(`/bestand/racks/geraete/${spare.id}`);
    await page.getByRole("button", { name: "Platz ändern" }).click();
    const move = page.getByRole("dialog");
    await move
      .getByRole("button", { name: /Nicht eingebaut|Noch offen/ })
      .click();
    await move.getByRole("button", { name: "Ausbauen", exact: true }).click();
    await expect(move).toHaveCount(0);
    await expect(
      page.getByText(`frei-${tag} ist ausgebaut`).first(),
    ).toBeVisible();
  } finally {
    await loginAs(page, ADMIN, "Rita Rack");
    await cleanUp(page, tag);
    await removeAreas(page, tag);
  }
});
