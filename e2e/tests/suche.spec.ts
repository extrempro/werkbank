import { expect, test } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
  personId,
} from "./helpers";
import { postDevice } from "./raeume";

const ORIGIN = "http://localhost:8080";

test("Suche findet Evergreen-Einträge und beachtet, wer sie sehen darf", async ({
  page,
  browser,
}) => {
  const word = `Suchwort${Date.now()}`;
  await loginAs(page, ["Evergreen.Editor"], "Ina IT");
  const created = await page.request.post("/api/evergreen/entries", {
    data: { title: `${word} in Teams` },
    headers: { Origin: ORIGIN },
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).id as number;

  await page.goto("/");
  await openPage(page, "Start", "Suche");
  await expect(
    page.getByRole("heading", { level: 1, name: "Suche" }),
  ).toBeVisible();
  await page.getByLabel("Suchbegriff").fill(word);
  await page.getByRole("button", { name: "Suchen", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/suche\\?q=${word}$`));
  const hit = page.getByRole("link", { name: `${word} in Teams` });
  await expect(hit).toBeVisible();
  await expect(page.getByRole("status")).toHaveText(`1 Treffer für „${word}“`);
  await expectNoA11yViolations(page);
  await hit.click();
  await expect(page).toHaveURL(new RegExp(`/m365/neuerungen/${id}$`));

  // Ohne Evergreen-Rolle findet die Suche den Eintrag nicht.
  const context = await browser.newContext();
  const other = await context.newPage();
  await loginAs(other, ["Config.Reader"], "Lea Leser");
  await other.goto(`/suche?q=${word}`);
  await expect(other.getByText(/Keine Treffer für/)).toBeVisible();
  await context.close();
});

test("Suche findet Rack-Geräte und die Doku-Seiten, die sie einbinden, je nach Recht", async ({
  page,
  browser,
}) => {
  const word = `Zeppelin${Date.now()}`;
  const headers = { Origin: ORIGIN };
  const roles = ["Racks.Admin", "Doku.Nutzer", "Doku.Admin"];
  await loginAs(page, roles, "Rita Rack");
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { data, headers });
    expect(response.status(), await response.text()).toBeLessThan(300);
    return response.json();
  };
  const { models } = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: { id: number; name: string }[] };
  await postDevice(page, {
    name: `${word} Switch`,
    model_id: models.find((entry) => entry.name.startsWith("Switch"))!.id,
  });
  const { devices } = (await (
    await page.request.get("/api/racks/geraete")
  ).json()) as { devices: { id: number; name: string }[] };
  const device = devices.find((entry) => entry.name === `${word} Switch`)!.id;
  const person = (name: string, role: string) => ({
    oid: `test:${personId(name)}`,
    name,
    role,
  });
  const space = await post("/api/doku/admin/spaces", {
    name: word.replace("Zeppelin", "Bereich"),
    members: [person("Rita Rack", "manage"), person("Lea Leser", "read")],
  });
  const title = word.replace("Zeppelin", "Notfallplan");
  const created = await post("/api/doku/pages", {
    space_id: space.id,
    parent_id: null,
    title,
  });
  const saved = await page.request.put(`/api/doku/pages/${created.id}`, {
    data: {
      title,
      revision: created.revision,
      content: {
        type: "doc",
        content: [{ type: "liveBlock", attrs: { kind: "geraet", device } }],
      },
    },
    headers,
  });
  expect(saved.status()).toBe(200);

  // Die Reihenfolge der Wörter ist egal
  await page.goto(`/suche?q=${encodeURIComponent(`switch ${word}`)}`);
  const found = page.getByRole("region", { name: /Infrastruktur-Gerät/ });
  await expect(
    found.getByRole("link", { name: `${word} Switch` }),
  ).toBeVisible();
  const pages = page.getByRole("region", { name: /Seite/ });
  await expect(pages.getByText(`Eingebunden: ${word} Switch`)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await pages.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(new RegExp(`/doku/seite/${created.id}$`));

  // Wer die Seite sieht, aber keine Racks, findet sie nur über ihren Titel
  const context = await browser.newContext();
  const other = await context.newPage();
  await loginAs(other, ["Doku.Nutzer"], "Lea Leser");
  await other.goto(`/suche?q=${word}`);
  await expect(other.getByText(/Keine Treffer für/)).toBeVisible();
  await other.goto(`/suche?q=${title}`);
  await expect(other.getByRole("link", { name: title })).toBeVisible();
  await context.close();
  await page.request.delete(`/api/racks/geraete/${device}`, { headers });
});

test("Suche findet Partner und Verträge, je nach Recht", async ({
  page,
  browser,
}) => {
  const word = `Quitte${Date.now()}`;
  const headers = { Origin: ORIGIN };
  await loginAs(page, ["Budget.Manager"], "Berta Budget");
  const partner = await page.request.post("/api/budget/partners", {
    data: { name: `${word} GmbH`, customer_number: `KD-${word}` },
    headers,
  });
  expect(partner.status(), await partner.text()).toBe(201);
  const contract = await page.request.post("/api/budget/contracts", {
    data: {
      title: `Wartung ${word}`,
      partner_id: (await partner.json()).id,
      starts_on: "2026-01-01",
      net_cents: 10_000,
      interval: "jaehrlich",
    },
    headers,
  });
  expect(contract.status(), await contract.text()).toBe(201);

  await page.goto(`/suche?q=${encodeURIComponent(`${word} wartung`)}`);
  await expect(page.getByRole("region", { name: /Vertrag/ })).toBeVisible();
  await expect(page.getByRole("region", { name: /Partner/ })).toHaveCount(0);
  await page.goto(`/suche?q=${word}`);
  await expect(
    page.getByRole("link", { name: `${word} GmbH`, exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("link", { name: `Wartung ${word}` }).click();
  await expect(page).toHaveURL(/\/budget\/vertraege\/\d+$/);

  const context = await browser.newContext();
  const other = await context.newPage();
  await loginAs(other, ["Tickets.Nutzer"], "Lea Leser");
  await other.goto(`/suche?q=${word}`);
  await expect(other.getByText(/Keine Treffer für/)).toBeVisible();
  await context.close();
});

test("Schnellsuche zeigt Treffer aus den Inhalten, Enter öffnet sie", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "handy",
    "Strg+K gibt es nur mit Tastatur",
  );
  const word = `Mirabelle${Date.now()}`;
  await loginAs(page, ["Evergreen.Editor"], "Ina IT");
  const created = await page.request.post("/api/evergreen/entries", {
    data: { title: `${word} in Teams` },
    headers: { Origin: ORIGIN },
  });
  expect(created.status()).toBe(201);
  await page.goto("/");
  await page.getByRole("button", { name: "Werkbank durchsuchen" }).click();
  const dialog = page.getByRole("dialog", { name: "Schnellsuche" });
  // Tippen wie von Hand, auch über die Antwort zu einem früheren Stand hinweg
  await dialog.getByRole("combobox").pressSequentially(word, { delay: 40 });
  const content = dialog.getByRole("group", { name: "Inhalte" });
  const hit = content.getByRole("option", { name: `${word} in Teams` });
  await expect(hit).toHaveAttribute("aria-selected", "true");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: `${word} in Teams` }).first(),
  ).toBeVisible();
});

test("Suchfeld in der Kopfzeile führt über die Schnellsuche zur Suche", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop",
    "Das Feld steht nur auf breiten Bildschirmen",
  );
  await loginAs(page, ["Config.Reader"], "Lea Leser");
  await page.goto("/");
  await page.getByRole("button", { name: "Werkbank durchsuchen" }).click();
  const field = page.getByRole("combobox", { name: "Werkbank durchsuchen" });
  await field.fill("gibtesnicht");
  // Keine Seite heißt so: Enter sucht in allen Einträgen.
  await field.press("Enter");
  await expect(page).toHaveURL(/\/suche\?q=gibtesnicht$/);
  await expect(page.getByLabel("Suchbegriff")).toHaveValue("gibtesnicht");
  await expect(page.getByText(/Keine Treffer für/)).toBeVisible();
});
