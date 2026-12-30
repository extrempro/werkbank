import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations, isPhone, loginAs, VIEWS_API } from "./helpers";

const KEY = "werkbank-audit-ansicht";
const API = "/api/ansichten";

/** Meldet sich an und nutzt die Ansichten am Konto statt nur im Browser */
async function signIn(page: Page, name: string) {
  await loginAs(page, ["Werkbank.Admin"], name);
  await page.context().unroute(VIEWS_API);
}

/** „Gruppieren“ im Audit-Log; am Handy hinter „Ansicht“ */
async function grouping(page: Page) {
  await page.goto("/audit");
  if (isPhone(page)) {
    await page.getByRole("button", { name: /^Ansicht/ }).click();
  }
  return page.getByLabel("Gruppieren");
}

const views = async (page: Page) =>
  (
    (await (await page.request.get(API)).json()) as {
      werte: Record<string, string>;
    }
  ).werte;

test("Ansichten gelten am zweiten Gerät, nicht für andere im selben Browser", async ({
  page,
  browser,
}, testInfo) => {
  // Eigene Personen je Lauf: Das Konto behält die Wahl
  const run = `${testInfo.project.name} ${Date.now()}`;
  await signIn(page, `Ansgar Ansicht ${run}`);
  const first = await grouping(page);
  await expect(first).toHaveValue("keine");
  await expectNoA11yViolations(page);
  const wanted = await first
    .locator("option:not([value=keine])")
    .first()
    .getAttribute("value");
  await first.selectOption(wanted);
  await expect
    .poll(async () => (await views(page))[KEY] ?? "")
    .toContain(`"group":"${wanted}"`);

  const device = await browser.newContext({
    ...testInfo.project.use,
  });
  const second = await device.newPage();
  await signIn(second, `Ansgar Ansicht ${run}`);
  await expect(await grouping(second)).toHaveValue(wanted!);

  // Andere Person im selben Browser: weder zu sehen noch übernommen
  await signIn(second, `Berta Browser ${run}`);
  await expect(await grouping(second)).toHaveValue("keine");
  expect(await views(second)).toEqual({});
  await device.close();
});

test("Die bisherige Wahl aus dem Browser kommt ans Konto", async ({
  page,
}, testInfo) => {
  const old = JSON.stringify({ sort: "zeitpunkt-auf", group: "keine" });
  await signIn(page, `Uta Umstieg ${testInfo.project.name} ${Date.now()}`);
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value);
      window.localStorage.setItem("werkbank-rack-groesse", "gross");
    },
    [KEY, old],
  );
  await page.goto("/audit");
  await expect.poll(() => views(page)).toEqual({ [KEY]: old });
});
