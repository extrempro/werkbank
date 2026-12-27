import { expect, type Page } from "@playwright/test";
import {
  BASE_URL,
  expectNoA11yViolations,
  isPhone,
  loginAs,
  openPage,
} from "./helpers";
import { test } from "./shared";

const ORIGIN = new URL(BASE_URL).origin;

test.use({ shared: "fortigate" });

/** Erfundene Beispielgeräte laden (nur in der Test-Umgebung). */
async function loadSample(page: Page) {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  const response = await page.request.post(
    "/api/monitoring/fortigate/test/sample",
    {
      headers: { Origin: ORIGIN },
    },
  );
  expect(response.status()).toBe(204);
}

test("FortiGate: ohne eigenes Recht kein Zugriff, auch nicht für Admins", async ({
  page,
}) => {
  await loginAs(
    page,
    ["Monitoring.Reader", "Werkbank.Admin"],
    "Rico Ohnerecht",
  );
  await page.goto("/monitoring/fortigate/policies");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  const api = await page.request.get("/api/monitoring/fortigate/policies");
  expect(api.status()).toBe(403);
});

test("FortiGate: Übersicht, Policies mit IP-Suche und Adressen & Dienste", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["FortiGate.Reader"], "Fritz Firewall");
  await page.goto("/");
  await openPage(page, "IT-Monitoring", "Übersicht");
  await expect(page).toHaveURL(/\/monitoring\/fortigate$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: /fw-edge/ })).toContainText(
    "Aktiv-Passiv",
  );
  await expect(page.getByRole("button", { name: "Jetzt abrufen" })).toHaveCount(
    0,
  );
  await expectNoA11yViolations(page);

  await page.goto("/monitoring/fortigate/policies");
  await expect(
    page.getByRole("heading", { level: 1, name: "Policies" }),
  ).toBeVisible();
  await page.getByRole("searchbox", { name: "Suchen" }).fill("10.20.30.15");
  await expect(page.getByText(/^\d+ von \d+ Policies auf fw-/)).toBeVisible();
  // Reiter je Gerät mit der Zahl der Treffer
  await expect(
    page.getByRole("tab", { name: /^fw-edge \(\d+\)$/ }),
  ).toBeVisible();
  const table = page.getByRole("table", { name: "Policies" });
  const row = table.getByRole("row", { name: /LAN ins Internet/ });
  await expect(row).toContainText("10.20.30.15 in Quelle");
  await expect(row).toContainText("Erlaubt");
  // Nach Gruppe gegliedert; die Suche zeigt, wie viele Policies der Gruppe passen
  const group = table.getByRole("button", { name: /10_INTERNET/ });
  await expect(group).toContainText("1 von 3 Policies");
  await group.click();
  await expect(row).toHaveCount(0);
  await group.click();
  await page.getByRole("checkbox", { name: "IPs und Ports zeigen" }).check();
  await expect(row).toContainText("10.20.30.0/24");
  // Ganze Zeile klickbar: Klick in eine Zelle außerhalb des Titels öffnet das Detail
  await row.locator('td[data-label="Aktion"]').click();
  const detail = page.getByRole("dialog", { name: "Detail der Policy" });
  await expect(
    detail.getByRole("heading", { name: "LAN ins Internet" }),
  ).toBeVisible();
  await expect(detail).toContainText("SNAT");
  await expectNoA11yViolations(page);
  // Detail schließen
  await detail.getByRole("button", { name: "Detail schließen" }).click();
  await expect(detail).toHaveCount(0);
  await expect(page).not.toHaveURL(/auswahl=/);
  // Ansicht steht in der Adresse und bleibt gemerkt
  await page.getByRole("button", { name: "Nach Interface-Paar" }).click();
  await expect(page).toHaveURL(/gruppe=paare/);
  await expect(table.getByRole("button", { name: /lan → wan1/ })).toBeVisible();
  await page.getByRole("button", { name: "Nach Gruppe" }).click();
  await expect(page).not.toHaveURL(/gruppe=/);
  await page.getByRole("searchbox", { name: "Suchen" }).fill("");
  await expect(table.getByRole("row", { name: /Alles Übrige/ })).toContainText(
    "Gesperrt",
  );
  await expectNoA11yViolations(page);
  // Angehefteter Kopf: bleibt beim Scrollen im Rahmen der Tabelle stehen
  const wrap = page.getByRole("region", { name: "Liste der Policies" });
  const headPosition = await wrap
    .locator("thead th")
    .first()
    .evaluate((node) => getComputedStyle(node).position);
  expect(headPosition).toBe("sticky");
  // Kein eigener Scrollrahmen: die Seite scrollt, der Kopf haftet unter der Kopfzeile
  expect(await wrap.evaluate((node) => getComputedStyle(node).overflowY)).toBe(
    "visible",
  );

  await page.goto("/monitoring/fortigate/objekte?art=address_groups");
  const groups = page.getByRole("table", { name: "Adressgruppen" });
  await groups
    .getByRole("row", { name: /Grp-Server/ })
    .locator("td")
    .first()
    .click();
  const objectDetail = page.getByRole("complementary", {
    name: "Detail des Objekts",
  });
  await expect(
    objectDetail.getByRole("row", { name: /srv-druck/ }),
  ).toContainText("fehlt");
  await expectNoA11yViolations(page);
  // Esc schließt das Detail, die Tabelle nutzt wieder die ganze Breite
  await objectDetail.getByRole("link", { name: /Policy #31/ }).press("Escape");
  await expect(objectDetail).toHaveCount(0);
  await groups
    .getByRole("row", { name: /Grp-Server/ })
    .locator("td")
    .first()
    .click();
  await objectDetail.getByRole("link", { name: /Policy #31/ }).click();
  await expect(page).toHaveURL(/\/monitoring\/fortigate\/policies\?/);
  await expect(
    page
      .getByRole("dialog", { name: "Detail der Policy" })
      .getByRole("heading", { name: "Buero zu Servern" }),
  ).toBeVisible();
});

test("FortiGate: Verwaltung mit Geräten, Bearbeiten und Jetzt abrufen", async ({
  page,
}) => {
  await loadSample(page);
  await page.goto("/verwaltung/fortigate");
  await expect(
    page.getByRole("heading", { level: 1, name: "FortiGate" }),
  ).toBeVisible();
  const row = page.getByRole("row", { name: /fw-core/ });
  await expect(row).toBeVisible();
  // Ohne bestätigtes Zertifikat: übliche Prüfung; „Zertifikat prüfen“ zeigt es vor dem Bestätigen
  await expect(row.getByText("übliche Prüfung")).toBeVisible();
  await expect(
    row.getByRole("button", { name: "Zertifikat prüfen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await row.getByRole("button", { name: "Bearbeiten" }).click();
  const name = page.getByRole("textbox", { name: /Name/ });
  await name.fill("fw core");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText(/Nur Buchstaben, Ziffern/)).toBeVisible();
  await page.getByRole("button", { name: "Abbrechen" }).click();
  if (!isPhone(page)) {
    await expect(
      page.getByRole("combobox", { name: /Aufbewahrung/ }),
    ).toHaveValue("3");
  }

  await loginAs(
    page,
    ["FortiGate.Reader", "FortiGate.Editor"],
    "Bea Bearbeiter",
  );
  await page.goto("/monitoring/fortigate");
  await page.getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Der Abruf ist angestoßen" }),
  ).toBeVisible();
});

test("FortiGate: Fabric-Sync und unbenutzte Objekte mit Aufräumliste", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["FortiGate.Reader"], "Fritz Firewall");
  await page.goto("/monitoring/fortigate/objekte?art=address_groups");
  const sync = page.getByRole("region", { name: "Objekt-Synchronisierung" });
  await expect(sync).toContainText("fw-standort-b");
  await expect(sync).toContainText("nur lokal");
  await expect(
    page
      .getByRole("table", { name: "Adressgruppen" })
      .getByRole("row", { name: /Grp-Server/ }),
  ).toContainText("Sync abweichend");
  await page.getByRole("link", { name: /Nur unbenutzte anzeigen/ }).click();
  await expect(page).toHaveURL(/\/monitoring\/fortigate\/unbenutzt$/);
  const table = page.getByRole("table", { name: "Unbenutzte Objekte" });
  await expect(table.getByRole("row", { name: /Netz-Gast-alt/ })).toContainText(
    "Fabric-Objekt",
  );
  await expect(table.getByRole("row", { name: /test-host-1/ })).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("checkbox", { name: /Nur in deaktivierten Policies/ })
    .uncheck();
  await expect(table.getByRole("row", { name: /Drucker-Netz/ })).toBeVisible();
  await page
    .getByRole("checkbox", { name: "Drucker-Netz für die Aufräumliste wählen" })
    .check();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Auswahl als Aufräumliste (1)" })
    .click();
  expect((await download).suggestedFilename()).toBe(
    "fortigate-aufraeumliste.xlsx",
  );
  await expect(
    page.getByRole("status").filter({ hasText: "Gelöscht wurde nichts" }),
  ).toBeVisible();
});

test("FortiGate: Befunde mit Ausnahme und Verweis auf die Policy", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(
    page,
    ["FortiGate.Reader", "FortiGate.Editor"],
    "Fritz Firewall",
  );
  // Ausnahmen aus einem abgebrochenen früheren Lauf entfernen
  const old = await page.request.get(
    "/api/monitoring/fortigate/findings?excepted=true",
  );
  for (const item of (await old.json()).rows as {
    exception: { id: number };
  }[]) {
    await page.request.delete(
      `/api/monitoring/fortigate/exceptions/${item.exception.id}`,
      { headers: { Origin: ORIGIN } },
    );
  }
  await page.goto("/monitoring/fortigate");
  await page.getByRole("link", { name: /\d+ hoch/ }).click();
  await expect(page).toHaveURL(/\/monitoring\/fortigate\/befunde\?stufe=hoch/);
  const table = page.getByRole("table", { name: "Befunde" });
  const row = table.getByRole("row", { name: /Fernwartung Altsystem/ }).first();
  await expect(row).toContainText("Hoch");
  await expectNoA11yViolations(page);
  await row.getByRole("button", { name: /Aus dem Internet/ }).click();
  const detail = page.getByRole("dialog", { name: /^Befund: / });
  await expect(page).toHaveURL(/auswahl=/);
  await expect(detail.getByText(/^\d+ von \d+$/)).toBeVisible();
  await detail
    .getByRole("textbox", { name: /Grund/ })
    .fill("Fernwartung für Altsystem bewusst offen");
  await detail.getByRole("radio", { name: /6 Monate/ }).check();
  await detail.getByRole("button", { name: "So lassen" }).click();
  await page
    .getByRole("alertdialog", { name: "Bewusst so lassen?" })
    .getByRole("button", { name: "So lassen" })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Der Befund ist bewusst so gelassen." }),
  ).toBeVisible();
  // Das Blatt springt zum nächsten Befund; Esc schließt es
  if ((await page.getByRole("dialog").count()) > 0) {
    await page.keyboard.press("Escape");
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    table.getByRole("row", { name: /Aus dem Internet.*Fernwartung/ }),
  ).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: /Bewusst so gelassene zeigen/ })
    .check();
  const excepted = page
    .getByRole("table", { name: "Befunde" })
    .getByRole("row", { name: /Fernwartung Altsystem/ });
  await excepted.getByRole("button").first().click();
  await expect(detail).toContainText("Fernwartung für Altsystem bewusst offen");
  await detail.getByRole("button", { name: "Wieder öffnen" }).click();
  await page
    .getByRole("alertdialog", { name: "Wieder als offen führen?" })
    .getByRole("button", { name: "Wieder öffnen" })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Der Befund ist wieder offen." }),
  ).toBeVisible();

  // Policy mit Befund und Link zurück
  await page.goto(
    "/monitoring/fortigate/policies?geraet=fw-core&q=%2344&auswahl=fw-core%3A44",
  );
  const policyDetail = page.getByRole("dialog", {
    name: "Detail der Policy",
  });
  await policyDetail.getByRole("link", { name: "Verdeckte Policy" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Verdeckte Policy" }),
  ).toBeVisible();
});

test("FortiGate: Prüfregeln in der Verwaltung", async ({ page }) => {
  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/fortigate");
  const section = page.getByRole("region", { name: "Prüfregeln für Befunde" });
  await expect(
    section.getByRole("checkbox", { name: /Verdeckte Policy/ }),
  ).toBeChecked();
  await section
    .getByRole("textbox", { name: /Schützenswerte Zonen/ })
    .fill("dmz-server");
  await section.getByRole("button", { name: "Prüfregeln speichern" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Die Prüfregeln sind gespeichert." }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("FortiGate: Pfad-Analyse mit Gegenprüfung, Internet-Ausgang und Änderungen", async ({
  page,
}) => {
  await loadSample(page);
  await loginAs(page, ["FortiGate.Reader"], "Fritz Firewall");
  await page.goto("/monitoring/fortigate/pfad");
  await page.getByRole("textbox", { name: /Quelle/ }).fill("10.40.12.7");
  await page.getByRole("textbox", { name: /Ziel/ }).fill("203.0.113.10");
  await page.getByRole("textbox", { name: /Port/ }).fill("443");
  await page.getByRole("button", { name: "Pfad berechnen" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Ausgang ins Internet: fw-edge wan1" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 3, name: /fw-standort-b/ }),
  ).toBeVisible();
  await expect(
    page.getByText("#15 davor passt nicht (Dienst nur DNS)"),
  ).toBeVisible();
  await expect(page).toHaveURL(/quelle=10\.40\.12\.7/);
  await expectNoA11yViolations(page);

  // Keine passende Policy: „Warum keine“ und erwartete Policy erklären es
  await page.getByRole("textbox", { name: /Quelle/ }).fill("10.20.30.20");
  await page.getByRole("textbox", { name: /Port/ }).fill("22");
  await page.getByRole("textbox", { name: /Erwartete Policy/ }).fill("60");
  await page.getByRole("button", { name: "Pfad berechnen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "keine passende Policy" }),
  ).toBeVisible();
  await expect(page.locator(".fg-candidates li").first()).toContainText(
    /Dienst .* enthält TCP\/22 nicht/,
  );
  await expect(page.getByText("passt nicht", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/erwartet=60/);
  await expectNoA11yViolations(page);

  await page.goto("/monitoring/fortigate/internet");
  const table = page.getByRole("table", { name: "Internet-Ausgang je Netz" });
  const row = table.getByRole("row", { name: /10\.40\.0\.0\/16/ });
  await expect(row).toContainText("fw-standort-b #3 → fw-edge #18");
  const links = page.getByRole("list").filter({ hasText: "↔ Internet" });
  await expect(
    links.getByRole("listitem").filter({ hasText: "fw-edge ↔ fw-standort-b" }),
  ).toContainText("IPsec ipsec-standort-b");
  await expect(
    page.getByRole("list", { name: "Auf einen Blick" }),
  ).toContainText("Netze mit Internet");
  await expectNoA11yViolations(page);
  // Filter nach Gerät: nur dessen Netze
  await page.getByRole("combobox", { name: "Gerät" }).selectOption("fw-edge");
  await expect(row).toHaveCount(0);
  await page.getByRole("combobox", { name: "Gerät" }).selectOption("");
  await row.getByRole("link", { name: "Pfad im Detail" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Ausgang ins Internet" }),
  ).toBeVisible();

  await page.goto("/monitoring/fortigate/aenderungen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Änderungen" }),
  ).toBeVisible();
  const compare = page.getByRole("region", { name: /Zwei Abrufe vergleichen/ });
  await compare
    .getByRole("combobox", { name: "Gerät" })
    .selectOption("fw-edge");
  await expect(
    compare.getByRole("combobox", { name: "Neuerer Abruf" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

/** Erfundene Vorgaben für das Regelwerk, in der Form der Datei zum Einlesen */
const RULEBOOK = {
  format: "werkbank-fortigate-regelwerk",
  version: 1,
  naming: { sources: ["LAN", "WAN", "VPN"] },
  prefixes: { host: "H_", network: "N_", builtin_services_allowed: true },
  description: {
    required: ["Zweck", "Ticket", "Review"],
    review_field: "Review",
    profile_reason_field: "UTM",
  },
  templates: [
    {
      name: "Rand",
      groups: [
        { name: "10_INTERNET", kind: "fein", profiles: ["ips", "web"] },
        {
          name: "90_ABSCHLUSS",
          kind: "verbot",
          any_allowed: true,
          closing: true,
        },
      ],
      forbidden: [{ source: "wan1", target: "lan" }],
    },
  ],
};
const RULEBOOK_API = "/api/admin/settings/fortigate/rulebook";

const RULES_API = "/api/monitoring/fortigate/rules";

/** Zuständige und Ausnahmen bleiben am Gerät gemerkt: für einen frischen Lauf alle aufheben. */
async function clearDecisions(page: Page) {
  const headers = { Origin: ORIGIN };
  const { rows } = (await (await page.request.get(RULES_API)).json()) as {
    rows: { key: string; kept: unknown }[];
  };
  for (const { key, kept } of rows) {
    const url = `${RULES_API}/entries/${encodeURIComponent(key)}`;
    if (kept) {
      await page.request.delete(`${url}/keep`, { headers });
    }
    await page.request.put(url, {
      data: { owner_oid: "", due_on: null },
      headers,
    });
  }
}

/** Vorgaben und Zuordnung zurücksetzen. */
async function resetRulebook(page: Page) {
  const { version } = (await (await page.request.get(RULEBOOK_API)).json()) as {
    version: string;
  };
  const response = await page.request.put(RULEBOOK_API, {
    data: { book: {}, devices: {}, version },
    headers: { Origin: ORIGIN },
  });
  expect(response.status()).toBe(200);
}

test("FortiGate: Vorgaben einlesen, offene Punkte abarbeiten", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await loadSample(page);
  await resetRulebook(page);
  try {
    // Verwaltung: Datei einlesen, Gerät zuordnen, mit Vorschau speichern
    await page.goto("/verwaltung/fortigate-regelwerk");
    await page.getByLabel(/Vorgaben einlesen/).setInputFiles({
      name: "vorgaben.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(RULEBOOK)),
    });
    await expect(
      page.getByText("1 Vorlage mit 2 Gruppen gelesen"),
    ).toBeVisible();
    await page.getByLabel("fw-edge").selectOption("Rand");
    await expectNoA11yViolations(page);
    await page.getByRole("button", { name: "Gruppe eintragen" }).click();
    const group = page.getByRole("dialog", { name: "Gruppe eintragen" });
    await group.getByLabel(/^Name/).fill("20_STANDORTE");
    await expectNoA11yViolations(page);
    await group.getByRole("button", { name: "Übernehmen" }).click();
    await page.getByRole("button", { name: "Vorgaben speichern" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByText(/Policies offene Punkte/)).toBeVisible();
    await confirm.getByRole("button", { name: "Speichern" }).click();
    await expect(
      page.getByText("Die Vorgaben sind gespeichert."),
    ).toBeVisible();

    // Übersicht: frisch zugeordnet ist alles Altbestand
    await loginAs(
      page,
      ["FortiGate.Reader", "FortiGate.Editor"],
      "Ina Beispiel",
    );
    await clearDecisions(page);
    await page.goto("/monitoring/fortigate/regelwerk");
    await expect(
      page.getByRole("heading", { name: /^Regelwerk/ }),
    ).toBeVisible();
    await expect(page.getByText(/von 4 passen/)).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole("link", { name: /Namensschema, fw-edge/ }).click();
    await expect(page).toHaveURL(/vorgabe=name/);
    const table = page.getByRole("table", {
      name: "Policies mit offenen Punkten",
    });
    await expect(
      table.getByRole("row", { name: /Fernwartung Altsystem/ }),
    ).toBeVisible();
    await expectNoA11yViolations(page);

    // Fenster: Ist und Soll, Zuständigkeit
    await table.getByRole("button", { name: "Fernwartung Altsystem" }).click();
    const dialog = page.getByRole("dialog", { name: /^Offene Punkte: / });
    await expect(dialog.getByText("Verbotene Wege")).toBeVisible();
    await expect(dialog.getByLabel("Befehle für das Gerät")).toContainText(
      "edit 7",
    );
    await dialog.getByText("Am Gerät beheben").click();
    await dialog
      .getByLabel("Zuständig")
      .selectOption({ label: "Ina Beispiel" });
    await expectNoA11yViolations(page);
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(
      page.getByText("Zuständigkeit und Frist sind gespeichert."),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
      table.getByRole("row", { name: /Fernwartung Altsystem/ }),
    ).toContainText("Ina Beispiel");

    // Bewusst so lassen und wieder öffnen
    await table.getByRole("button", { name: "LAN ins Internet" }).click();
    await dialog.getByText("Bewusst so lassen").click();
    await dialog.getByLabel(/^Grund/).fill("CHG-0101, gewollt");
    await dialog.getByRole("button", { name: "So lassen" }).click();
    await expect(
      page.getByText("Die Policy ist bewusst so gelassen."),
    ).toBeVisible();
    await page.goto("/monitoring/fortigate/regelwerk/punkte?stand=gelassen");
    await table.getByRole("button", { name: "LAN ins Internet" }).click();
    await expect(dialog.getByText("CHG-0101, gewollt").first()).toBeVisible();
    await dialog.getByRole("button", { name: "Wieder öffnen" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Wieder öffnen" })
      .click();
    await expect(page.getByText("Die Policy ist wieder offen.")).toBeVisible();

    // Mehrere auf einmal
    if (testInfo.project.name === "desktop") {
      await page.goto("/monitoring/fortigate/regelwerk/punkte?stand=alle");
      await page.getByRole("button", { name: "Angezeigte wählen" }).click();
      await page
        .getByRole("region", { name: "Auswahl" })
        .getByRole("button", { name: "Bearbeiten" })
        .click();
      const bulk = page.getByRole("dialog", { name: /bearbeiten$/ });
      await bulk.getByLabel(/Was möchtest du ändern/).selectOption("due");
      await bulk.getByLabel("Frist").last().fill("2099-01-31");
      await expect(bulk.getByText(/nächsten fünf Jahren/)).toBeVisible();
      await expectNoA11yViolations(page);
    }

    // Nur mit dem Recht „FortiGate“
    await loginAs(page, ["Monitoring.Reader"], "Max Muster");
    const denied = await page.request.get("/api/monitoring/fortigate/rules");
    expect(denied.status()).toBe(403);
  } finally {
    await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
    await resetRulebook(page);
  }
});
