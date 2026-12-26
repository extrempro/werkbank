import { readFileSync } from "node:fs";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";
import { NEXT_VERSION, ReleaseServer } from "./neue-version";

// Alle Teile der Werkbank tragen dieselbe Version
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf-8"),
) as { version: string };

let server: ReleaseServer;

test.beforeEach(async () => {
  server = new ReleaseServer(version);
  await server.start();
});

test.afterEach(async () => {
  await server.stop();
});

/** Fenster öffnen und warten, bis der Service Worker es betreut */
async function openWindow(context: BrowserContext, path = "/"): Promise<Page> {
  const page = await context.newPage();
  await page.goto(server.url + path);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect(page.locator("#inhalt h1").first()).toBeVisible();
  return page;
}

/** Nachfragen, ohne auf die nächste Minute zu warten */
async function checkForUpdate(page: Page) {
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });
}

const card = (page: Page) => page.getByRole("status", { name: "Neue Version" });
const reloadButton = (page: Page) =>
  card(page).getByRole("button", { name: "Neu laden" });
const updated = (page: Page) =>
  page.getByRole("status", { name: "Aktualisiert" });
/** Beim Einblenden ist die Karte noch durchscheinend, die Farben gelten erst danach. */
const shown = (cardLocator: Locator) =>
  cardLocator.evaluate(async (node) => {
    await Promise.all(
      node.getAnimations().map((animation) => animation.finished),
    );
  });
const isNew = (page: Page) =>
  page.evaluate(
    () => document.querySelector('script[src*="/assets/neu."]') !== null,
  );

test("„Neu laden“ wechselt die Version, „Was ist neu?“ kommt erst danach", async ({
  page,
  context,
}) => {
  await loginAs(page, ["Tools.User"], "Nele Neuladen");
  const tab = await openWindow(context);
  server.release();
  await checkForUpdate(tab);
  await expect(card(tab)).toBeVisible();
  await expect(tab.getByRole("button", { name: "Was ist neu?" })).toHaveCount(
    0,
  );
  await shown(card(tab));
  await expectNoA11yViolations(tab);

  await reloadButton(tab).click();
  await expect(updated(tab)).toContainText(NEXT_VERSION);
  expect(await isNew(tab)).toBe(true);
  await expect(card(tab)).toHaveCount(0);
  await shown(updated(tab));
  await expectNoA11yViolations(tab);

  await updated(tab).getByRole("button", { name: "Was ist neu?" }).click();
  await expect(tab).toHaveURL(/\/neuigkeiten$/);
  await expect(updated(tab)).toHaveCount(0);
});

test.describe("mehrere Fenster und alte Seiten", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "nur Desktop");
  });

  test("der Knopf wirkt in jedem Fenster, keines lädt von selbst neu", async ({
    page,
    context,
  }) => {
    await loginAs(page, ["Tools.User"], "Nele Neuladen");
    const first = await openWindow(context);
    const second = await openWindow(context);
    server.release();
    await checkForUpdate(first);
    await expect(card(second)).toBeVisible();
    await reloadButton(first).click();
    await expect(updated(first)).toBeVisible();

    expect(await isNew(second)).toBe(false);
    await reloadButton(second).click();
    await expect(updated(second)).toBeVisible();
    expect(await isNew(second)).toBe(true);
  });

  test("nach F5 läuft die neue Version, die Karte kommt nicht wieder", async ({
    page,
    context,
  }) => {
    await loginAs(page, ["Tools.User"], "Nele Neuladen");
    const tab = await openWindow(context);
    server.release();
    await checkForUpdate(tab);
    await expect(card(tab)).toBeVisible();
    for (let round = 0; round < 3; round += 1) {
      // Die Seite vergleicht sich mit dem Server; erst danach steht fest, ob die Karte kommt
      const compared = tab.waitForResponse(
        (response) =>
          response.url() === `${server.url}/` &&
          response.request().resourceType() === "fetch",
      );
      await tab.reload();
      await compared;
      await expect(tab.locator("#inhalt h1").first()).toBeVisible();
      expect(await isNew(tab)).toBe(true);
      await tab.waitForTimeout(300);
      await expect(card(tab)).toHaveCount(0);
    }
  });

  test("fehlt eine alte Datei, bleibt die Werkbank stehen und bietet „Neu laden“ an", async ({
    page,
    context,
  }) => {
    await loginAs(page, ["Tools.User"], "Nele Neuladen");
    const tab = await openWindow(context, "/it-tools");
    server.release();
    await tab.locator('#inhalt a[href="/it-tools/chmod"]').first().click();
    const problem = tab.getByRole("alert").filter({
      has: tab.getByRole("heading", {
        name: "Diese Seite ließ sich nicht laden",
      }),
    });
    await expect(problem).toBeVisible();
    await expect(card(tab)).toBeVisible();
    await shown(card(tab));
    await expectNoA11yViolations(tab);

    await problem.getByRole("button", { name: "Neu laden" }).click();
    await expect(
      tab.getByRole("heading", { name: "chmod-Rechner" }),
    ).toBeVisible();
    await expect(problem).toHaveCount(0);
    expect(await isNew(tab)).toBe(true);
  });
});
