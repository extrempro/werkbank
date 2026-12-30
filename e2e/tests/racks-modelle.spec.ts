import { expect, type Page } from "@playwright/test";
import {
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
  expectSelectionBarBelowList,
  loginAs,
} from "./helpers";
import { cleanUp, headers, type Named } from "./raeume";
import { test } from "./shared";

// Legt Geräte ohne Bereich an: Das geht nur, solange es keinen gibt
test.use({ shared: "netz-bereiche" });

const ROLES = ["Racks.Reader", "Racks.Editor", "Racks.Admin"];

interface Model extends Named {
  devices: number;
  former: Named[];
}

async function modelsOf(page: Page, tag: string): Promise<Model[]> {
  const response = await page.request.get("/api/racks/modelle");
  const { models } = (await response.json()) as { models: Model[] };
  return models.filter((entry) => entry.name.includes(tag));
}

test("Rack-Modelle: gleiche vergleichen, zusammenlegen, wieder trennen", async ({
  page,
}, testInfo) => {
  const tag = `gleich-${testInfo.project.name}`;
  const [first, second, other] = ["Feld", "Panel", "Glasfeld"].map(
    (name) => `${name} ${tag}`,
  );
  await loginAs(page, ROLES, "Rita Rack");
  await cleanUp(page, tag);
  for (const model of await modelsOf(page, tag)) {
    await page.request.delete(`/api/racks/modelle/${model.id}`, { headers });
  }
  const add = async (name: string, model: string, kind: string) => {
    const response = await page.request.post("/api/racks/geraete", {
      headers,
      data: {
        name: `${name}-${tag}`,
        new_model: {
          name: model,
          kind: "patchfeld",
          units: 1,
          ports: [{ kind, count: 6, rows: 1, prefix: "", side: "vorn" }],
        },
        place: null,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await add("pf-1", first, "kupfer");
  await add("pf-2", second, "kupfer");
  await add("pf-3", other, "lwl");

  // Auswahl in der Liste
  await page.goto("/bestand/racks/modelle");
  await page.getByRole("searchbox").first().fill(tag);
  for (const name of [first, second, other]) {
    await page.getByRole("checkbox", { name: new RegExp(name) }).check();
  }
  await expectSelectionBarBelowList(page);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page
    .getByRole("region", { name: "Auswahl" })
    .getByRole("button", { name: "Zusammenlegen" })
    .click();

  // Vergleich: Was abweicht, ist erst nicht dabei
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/2 Geräte haben danach/)).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: `${other} mit zusammenlegen` }),
  ).not.toBeChecked();
  await expect(dialog.getByText("weicht ab")).toBeVisible();
  await dialog.getByRole("radio", { name: `${second} bleibt` }).check();
  await dialog.getByText("2 Geräte ansehen").click();
  await expect(dialog.getByText(`pf-1-${tag}`)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: "2 Modelle zusammenlegen" }).click();
  await expect(
    page.getByText(`2 Modelle sind jetzt „${second}“`),
  ).toBeVisible();
  await expect(page.getByText("zusammengelegt aus 2 Modellen")).toBeVisible();
  expect(
    (await modelsOf(page, tag)).map(({ name, devices }) => [name, devices]),
  ).toEqual([
    [other, 1],
    [second, 2],
  ]);

  // Am Modell wieder trennen
  await page.getByRole("button", { name: second }).first().click();
  await expect(
    dialog.getByRole("heading", { name: /Zusammengelegt aus/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("button", { name: `${first} wieder trennen` }).click();
  await confirmDialog(page, "Trennen");
  await expect(
    page.getByText(`„${first}“ ist wieder ein eigenes Modell, mit 1 Gerät.`),
  ).toBeVisible();

  await cleanUp(page, tag);
  for (const model of await modelsOf(page, tag)) {
    await page.request.delete(`/api/racks/modelle/${model.id}`, { headers });
  }
});
