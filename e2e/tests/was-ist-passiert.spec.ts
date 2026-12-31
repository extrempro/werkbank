import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, isPhone, loginAs } from "./helpers";

test("Startseite: Braucht dich, Neuigkeiten und „Was ist passiert?“", async ({
  page,
}, testInfo) => {
  // Eigene Person je Gerät und Versuch: Zeitraum und letzter Besuch gelten für das Konto
  await loginAs(
    page,
    ["Budget.Manager"],
    `Paula Passiert ${testInfo.project.name} ${testInfo.retry}`,
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 2, name: /^Braucht dich/ }).first(),
  ).toBeVisible();
  const since = page.getByRole("region", { name: /^Neu seit/ });
  await expect(since.getByText(/Nichts Neues\.|zur Info/)).toBeVisible();
  // Der Weg zu „Was ist passiert?“ steht im Kasten; mit Einträgen nennt er ihre Zahl
  const all = since.getByRole("link", {
    name: /^(Was ist passiert\?|Alle \d+ ansehen)$/,
  });
  await expect(all).toHaveAttribute("href", "/was-ist-passiert");
  await expectNoA11yViolations(page);

  await all.click();
  await expect(page).toHaveURL(/\/was-ist-passiert$/);
  await expect(
    page.getByRole("heading", { level: 1, name: /Was ist passiert\?/ }),
  ).toBeVisible();
  for (const name of [/^Braucht dich/, /^Wichtig/, /^Zur Info/]) {
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
  }
  await expectNoA11yViolations(page);

  // Zeitraum wählen: bleibt nach dem Neuladen (gespeichert für das Konto)
  const saved = page.waitForResponse((r) =>
    r.url().includes("/api/catchup/period"),
  );
  if (isPhone(page)) {
    await page.getByRole("combobox", { name: "Zeitraum" }).selectOption("7d");
  } else {
    await page.getByRole("button", { name: "7 Tage" }).click();
    await expect(page.getByRole("button", { name: "7 Tage" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
  await expect(page.getByText(/^Seit .* · \d+ Neuigkeit/)).toBeVisible();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  if (isPhone(page)) {
    await expect(page.getByRole("combobox", { name: "Zeitraum" })).toHaveValue(
      "7d",
    );
  } else {
    await expect(page.getByRole("button", { name: "7 Tage" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }

  await page.getByRole("button", { name: "Alles gesehen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Alles gesehen." }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Startseite: Fristen einzeln, Stand der Systeme und Störung", async ({
  page,
}, testInfo) => {
  await loginAs(
    page,
    ["Budget.Manager"],
    `Stella Stand ${testInfo.project.name}`,
  );
  // Erfundene Antworten: Die Testumgebung hat keine angebundenen Systeme
  const day = (offset: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return date.toLocaleDateString("sv-SE");
  };
  const entries = [-1, 0, 3, 9, 20, 40].map((offset, index) => ({
    title: `Vertrag ${index + 1} verlängern oder kündigen`,
    link: `/budget/vertraege/${index + 1}`,
    due: day(offset),
    note: null,
    badge: null,
  }));
  await page.route("**/api/tasks", (route) =>
    route.fulfill({
      json: {
        tasks: [
          {
            module: "IT-Budget",
            area: "Verträge",
            title: "Kündigungstermine prüfen",
            subtitle: null,
            link: "/budget/vertraege",
            count: entries.length,
            group: "frist",
            entries,
          },
        ],
        total: entries.length,
      },
    }),
  );
  const system = {
    note: null,
    at: new Date().toISOString(),
    outages: [] as object[],
  };
  await page.route("**/api/start/systems", (route) =>
    route.fulfill({
      json: {
        incomplete: false,
        systems: [
          {
            ...system,
            name: "Microsoft-365-Dienste",
            link: "/m365/dienststatus",
            state: "bad",
            text: "1 Störung",
            outages: [
              {
                title: "Störung bei Exchange Online",
                link: "/m365/dienststatus#EX1",
                since: system.at,
              },
            ],
          },
          {
            ...system,
            name: "Zabbix",
            link: "/monitoring/zabbix",
            state: "ok",
            text: "in Ordnung",
          },
        ],
      },
    }),
  );
  await page.goto("/");
  await expect(page.getByText(/^1 Frist ist überfällig\./)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Störung bei Exchange Online" }),
  ).toHaveAttribute("href", "/m365/dienststatus#EX1");

  const rest = isPhone(page) ? "3 weitere Fristen" : "1 weitere Frist";
  const last = page.getByRole("link", { name: /^Vertrag 6 / });
  await expect(last).toHaveCount(0);
  await page.getByRole("button", { name: `${rest} anzeigen` }).click();
  await expect(last).toBeVisible();

  const status = page.getByRole("region", { name: /^Stand der Systeme/ });
  await expect(status.getByRole("link", { name: "Zabbix" })).toBeHidden();
  await status.getByText("1 weiteres ohne Befund").click();
  await expect(status.getByRole("link", { name: "Zabbix" })).toBeVisible();
  await expectNoA11yViolations(page);
});
