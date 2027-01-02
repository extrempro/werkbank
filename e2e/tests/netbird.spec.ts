import { expect, type Page } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, isPhone, loginAs } from "./helpers";
import { test } from "./shared";

const ORIGIN = new URL(BASE_URL).origin;

test.use({ shared: "netbird" });

/** Erfundene NetBird-Daten laden (nur in der Test-Umgebung). */
async function loadSample(page: Page) {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  const response = await page.request.post(
    "/api/monitoring/netbird/test/sample",
    {
      headers: { Origin: ORIGIN },
    },
  );
  expect(response.status()).toBe(204);
}

test("NetBird: ohne eigenes Recht kein Zugriff, auch nicht für Admins", async ({
  page,
}) => {
  await loginAs(
    page,
    ["Werkbank.Admin", "Monitoring.Reader"],
    "Rico Ohnerecht",
  );
  await page.goto("/monitoring/netbird/peers");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  const api = await page.request.get("/api/monitoring/netbird/peers");
  expect(api.status()).toBe(403);
});

test("NetBird: Übersicht mit Hinweisen und Peers mit Detail", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await page.goto("/monitoring/netbird");
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  await expect(page.getByText("3 / 6")).toBeVisible();
  const hints = page.getByRole("region", { name: "Hinweise" });
  await expect(hints).toContainText("Anmeldung von nb-peer-07");
  await expect(page.getByRole("button", { name: "Jetzt abrufen" })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);
  await hints
    .getByRole("listitem")
    .filter({ hasText: "Anmeldung von nb-peer-07" })
    .getByRole("link", { name: "Ansehen" })
    .click();
  await expect(page).toHaveURL(/\/monitoring\/netbird\/peers\?auswahl=p-07/);
  const detail = page.getByRole("dialog", { name: /^Peer / });
  await expect(
    detail.getByRole("heading", { name: "nb-peer-07" }),
  ).toBeVisible();
  await expect(detail).toContainText("grp-beispiel-it");
  await expect(page.getByRole("link", { name: "Excel-Export" })).toHaveCount(0);
  await detail.getByRole("button", { name: "Detail schließen" }).click();
  await page.getByRole("searchbox", { name: "Suchen" }).fill("Max");
  const peer = page
    .getByRole("table", { name: "Peers" })
    .getByRole("row", { name: /nb-peer-19/ });
  await expect(peer).toContainText("Anmeldung abgelaufen");
  // Ganze Zeile klickbar: Klick auf die Person öffnet das Detail
  await peer.locator("td").first().click();
  await expect(
    detail.getByRole("heading", { name: "nb-peer-19" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await detail.getByRole("button", { name: "Detail schließen" }).click();
  await expect(detail).toHaveCount(0);
  await expect(page).not.toHaveURL(/auswahl=/);
});

test("NetBird: Verwaltung mit Zugang und Abruf für Admins mit Recht", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["Werkbank.Admin", "NetBird.Reader"], "Ada Admin");
  await page.goto("/verwaltung/netbird");
  const url = page.getByRole("textbox", { name: /Management-URL/ });
  await expect(url).toHaveValue("https://netbird.example.com");
  await page
    .getByRole("region", { name: "Zugang zur Management-API" })
    .getByRole("button", { name: "Speichern" })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Einstellungen für NetBird sind gespeichert." }),
  ).toBeVisible();
  const crowdsec = page.getByRole("region", { name: /CrowdSec/ });
  await expect(
    crowdsec.getByRole("textbox", { name: /URL der Local API/ }),
  ).toHaveValue("http://crowdsec.example.com:8080");
  await crowdsec
    .getByRole("textbox", { name: /Bewusst ohne CrowdSec/ })
    .fill("files.example.com");
  await crowdsec.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Einstellungen für CrowdSec sind gespeichert." }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto("/monitoring/netbird");
  await page.getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Der Abruf ist angestoßen" }),
  ).toBeVisible();
  await page.goto("/monitoring/netbird/peers");
  await expect(page.getByRole("link", { name: "Excel-Export" })).toBeVisible();
});

test("NetBird: Netze & Dienste mit Ausfallweg und Dienstprüfung", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await page.goto("/monitoring/netbird");
  await page.getByRole("link", { name: /ohne Ausfallweg/ }).click();
  await expect(page).toHaveURL(/\/monitoring\/netbird\/netze$/);
  const nets = page.getByRole("table", { name: "Netze" });
  await expect(nets.getByRole("row", { name: /net-beispiel-b/ })).toContainText(
    "nicht erreichbar",
  );
  await expect(nets.getByRole("row", { name: /net-beispiel-a/ })).toContainText(
    "ohne Ausfallweg",
  );
  const services = page.getByRole("table", {
    name: "Dienste am Reverse Proxy",
  });
  await expect(
    services.getByRole("row").filter({ hasText: "wiki.example.com" }),
  ).toContainText("502");
  await expect(
    services.getByRole("row").filter({ hasText: "intern.example.com" }),
  ).toContainText("nicht geprüft");
  await expectNoA11yViolations(page);
});

test("NetBird: Richtlinien & Ereignisse mit Prüfung, Setup-Keys und Protokoll", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await page.goto("/monitoring/netbird");
  const recent = page.getByRole("table", { name: "Letzte Ereignisse" });
  await expect(
    recent.getByRole("row", { name: /Richtlinie geändert/ }).first(),
  ).toContainText("Ina Beispiel");
  await page.getByRole("link", { name: "Alle Ereignisse" }).click();
  await expect(page).toHaveURL(/\/monitoring\/netbird\/richtlinien$/);
  const check = page.getByRole("region", { name: /Prüfung der Richtlinien/ });
  await expect(
    check.getByText(/pol-beispiel-admin: Quelle und Ziel/),
  ).toBeVisible();
  const keys = page.getByRole("table", { name: "Gültige Setup-Keys" });
  await expect(
    keys.getByRole("row", { name: /key-beispiel-router/ }),
  ).toContainText("kein Ablauf");
  await expect(
    keys.getByRole("row", { name: /key-beispiel-messe/ }),
  ).toHaveCount(0);
  await page.getByText("Abgelaufen, widerrufen oder aufgebraucht").click();
  await expect(
    page
      .getByRole("table", { name: "Nicht mehr gültige Setup-Keys" })
      .getByRole("row", { name: /key-beispiel-messe/ }),
  ).toContainText("abgelaufen");
  const rules = page.getByRole("table", { name: "Richtlinien" });
  await expect(
    rules.getByRole("row", { name: /pol-beispiel-test/ }),
  ).toContainText("deaktiviert seit");
  await expectNoA11yViolations(page);
  // Gesamte Liste, sortiert nach Status
  if (isPhone(page)) {
    await page.getByRole("combobox", { name: "Ansicht" }).selectOption("liste");
  } else {
    await page.getByRole("button", { name: "Gesamte Liste" }).click();
  }
  await page
    .getByRole("combobox", { name: "Sortieren nach" })
    .selectOption("status");
  await expect(rules.getByRole("row").nth(1)).toBeVisible();
  const log = page.getByRole("table", { name: "Ereignisse" });
  await expect(
    log.getByRole("row", { name: /Richtlinie geändert/ }).first(),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "Art" }).selectOption("peer");
  await expect(
    log.getByRole("row", { name: /Peer freigegeben/ }),
  ).toBeVisible();
  await expect(
    log.getByRole("row", { name: /Richtlinie geändert/ }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test("NetBird: CrowdSec mit Sperren und Abweisungen je Dienst", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await page.goto("/monitoring/netbird/netze");
  await expect(page.getByText("14 aktive Sperren")).toBeVisible();
  const services = page.getByRole("table", {
    name: "Dienste am Reverse Proxy",
  });
  await expect(
    services.getByRole("row").filter({ hasText: "wiki.example.com" }),
  ).toContainText("sperren");
  await expect(
    services.getByRole("row").filter({ hasText: "git.example.com" }),
  ).toContainText(/\d+ wären/);
  await expect(
    services.getByRole("row").filter({ hasText: "files.example.com" }),
  ).toContainText("aus");
  await expectNoA11yViolations(page);
});

test("NetBird: Gruppen & Policies – Leser sehen, Bestätiger bestätigen", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["NetBird.Reader"], "Nora NetBird");
  await page.goto("/monitoring/netbird/gruppen");
  const table = page.getByRole("table", { name: "Änderungen" });
  const server = table
    .getByRole("row")
    .filter({ hasText: "pol-beispiel-server" });
  await expect(server).toContainText("fremde Gruppe");
  await expect(server).toContainText("Ina Beispiel");
  await expect(
    page.getByRole("button", { name: "Alle offenen bestätigen" }),
  ).toHaveCount(0);
  await server.getByRole("button", { name: "pol-beispiel-server" }).click();
  const detail = page.getByRole("dialog", {
    name: "Änderung: pol-beispiel-server",
  });
  await expect(page).toHaveURL(/auswahl=\d+/);
  await expect(
    detail.getByRole("table", { name: "Vorher und Nachher" }),
  ).toContainText("grp-beispiel-vertrieb");
  // Was NetBird im Zeitraum protokolliert hat, mit Auslöser
  await expect(
    detail.getByRole("region", { name: /Ereignisse im Zeitraum/ }),
  ).toContainText("Ina Beispiel");
  await expect(
    detail.getByRole("button", { name: "Änderung bestätigen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Lesemodus im Prüfblatt: Blatt über die ganze Breite, endet mit dem Blatt
  await detail.getByRole("button", { name: "Lesemodus", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-lesemodus", "an");
  await expect(
    detail.getByRole("table", { name: "Vorher und Nachher" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await detail
    .getByRole("button", { name: "Lesemodus beenden", exact: true })
    .click();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-lesemodus",
    "an",
  );

  await loginAs(page, ["NetBird.Reader", "NetBird.Approver"], "Bea Bestätigt");
  await page.goto("/monitoring/netbird/gruppen");
  await table
    .getByRole("row")
    .filter({ hasText: "pol-beispiel-server" })
    .getByRole("button", { name: "pol-beispiel-server" })
    .click();
  await detail.getByRole("textbox", { name: /Kommentar/ }).fill("Gewollt");
  await detail.getByRole("button", { name: "Änderung bestätigen" }).click();
  await page
    .getByRole("alertdialog", { name: "Änderung bestätigen?" })
    .getByRole("button", { name: "Bestätigen" })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Die Änderung ist bestätigt." }),
  ).toBeVisible();
  // Das Blatt springt zur nächsten offenen Änderung (oder schließt, wenn keine mehr da ist)
  await expect(detail).toHaveCount(0);
  if ((await page.getByRole("dialog").count()) > 0) {
    await page.keyboard.press("Escape");
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Alle offenen bestätigen" }).click();
  await page
    .getByRole("alertdialog", { name: /offene Änderungen bestätigen/ })
    .getByRole("button", { name: "Bestätigen" })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /offene Änderung(en)? (ist|sind) bestätigt/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});
