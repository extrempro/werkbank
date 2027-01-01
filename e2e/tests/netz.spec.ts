import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  chooseView,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
} from "./helpers";
import { addDepartment, chooseDepartment, postOwned } from "./raeume";

const ORIGIN = new URL(BASE_URL).origin;
/** Zuständig für alles, was hier über die Masken entsteht: Dort ist sie Pflicht */
const DEPARTMENT = "Technik (E2E)";

const ZONEFILE = `$ORIGIN example.org.
$TTL 3600
@     IN SOA ns1.example.net. hostmaster.example.org. 1 7200 3600 1209600 3600
@     IN NS  ns1.example.net.
@     IN A   192.0.2.10
www   IN CNAME @
mail  IN A   192.0.2.20
@     IN MX  10 mail
@     IN TXT "v=spf1 -all"
`;

test("Netz: Zone anlegen, Zonendatei einlesen und Eintrag ändern", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  await addDepartment(page, DEPARTMENT);
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  await page.goto("/");
  await openPage(page, "IT-Bestand", "DNS-Zonen");
  await expect(page).toHaveURL(/\/bestand\/netz\/dns$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "DNS-Zonen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Eine Zone anlegen (Name einmalig je Lauf)
  const name = `e2e-${Date.now()}.example.org`;
  await page.getByRole("button", { name: "Zone anlegen" }).click();
  const create = page.getByRole("dialog", { name: "Zone anlegen" });
  await create.getByLabel(/Name der Zone/).fill(name);
  await chooseDepartment(create, DEPARTMENT);
  await expectNoA11yViolations(page);
  await create.getByRole("button", { name: "Zone anlegen" }).click();
  await expect(page).toHaveURL(/\/bestand\/netz\/dns\/\d+$/);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(
    page.getByText("Die Zone hat noch keine Einträge."),
  ).toBeVisible();

  // Zonendatei einlesen: Vorschau, dann bestätigen
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Zonendatei herunterladen" }),
  ).toHaveAttribute("href", /\/zonefile$/);
  await page.getByRole("menuitem", { name: "Zonendatei einlesen" }).click();
  const sheet = page.getByRole("dialog", { name: "Zonendatei einlesen" });
  await sheet.locator('input[type="file"]').setInputFiles({
    name: "zone.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(ZONEFILE.replaceAll("example.org", name)),
  });
  await expect(sheet.getByText(/7 gelesen · 7 neu/)).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Übernehmen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Übernehmen" })
    .click();
  await expect(page.getByText(/Zonendatei übernommen: 7 neu/)).toBeVisible();
  await expect(page.getByText("7 Einträge", { exact: true })).toBeVisible();

  // Sortieren und gruppieren, dann einen Eintrag öffnen und ändern
  await chooseView(page, "Gruppieren", "typ");
  await expect(page.getByRole("button", { name: /^CNAME/ })).toBeVisible();
  await chooseView(page, "Gruppieren", "keine");
  await page.getByRole("button", { name: "mail", exact: true }).click();
  const record = page.getByRole("dialog", { name: `Eintrag mail.${name}` });
  await expect(record.getByText("noch nicht geprüft")).toBeVisible();
  await record.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: "Eintrag mail A bearbeiten" });
  await edit.getByLabel(/^Wert/).fill("192.0.2.21");
  await expectNoA11yViolations(page);
  await edit.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText("Der Eintrag ist gespeichert.")).toBeVisible();
  await expect(record.getByText("192.0.2.21").first()).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Detail schließen" }).click();

  // Zwei Einträge nacheinander anlegen, das Fenster bleibt dazwischen offen
  await page.getByRole("button", { name: "Eintrag anlegen" }).click();
  const add = page.getByRole("dialog", { name: "Eintrag anlegen" });
  await add.getByLabel(/^Name/).fill("eins");
  await add.getByLabel(/^Wert/).fill("192.0.2.31");
  await add
    .getByRole("button", { name: "Anlegen und nächsten eintragen" })
    .click();
  await expect(
    add.getByText(`Der Eintrag eins.${name} (A) ist angelegt.`),
  ).toBeVisible();
  await expect(add.getByLabel(/^Name/)).toHaveValue("");
  await add.getByLabel(/^Name/).fill("zwei");
  await add.getByLabel(/^Wert/).fill("192.0.2.32");
  await add
    .getByRole("button", { name: "Eintrag anlegen", exact: true })
    .click();
  await expect(add).toHaveCount(0);
  await expect(page.getByText("9 Einträge", { exact: true })).toBeVisible();

  // Die Suche in der Liste der Zonen findet auch einzelne Einträge
  await page.goto("/bestand/netz/dns");
  await page.getByLabel("Suchen").fill(`zwei.${name}`);
  const hits = page.getByRole("region", { name: "Einträge zur Suche" });
  await expect(hits.getByRole("link", { name: `zwei.${name}` })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await hits.getByRole("link", { name: `zwei.${name}` }).click();
  await expect(
    page.getByRole("dialog", { name: `Eintrag zwei.${name}` }),
  ).toBeVisible();
});

test("Netz: Ein Eintrag zeigt, was er bewirkt, SPF in Teilen", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  await page.goto("/bestand/netz/dns");
  const headers = { Origin: ORIGIN };
  const name = `spf-${Date.now()}.example.org`;
  const { id } = await postOwned(page, "/api/netz/zones", { name });
  const ids: Record<string, number> = {};
  for (const [type, value] of [
    ["TXT", '"v=spf1 mx ip4:192.0.2.0/27 include:mail.example.net ~all"'],
    ["MX", "10 mail"],
    ["MX", "20 reserve.example.net."],
  ] as const) {
    const answer = await page.request.post(`/api/netz/zones/${id}/records`, {
      headers,
      data: { name: "@", type, value },
    });
    expect(answer.ok()).toBe(true);
    ids[value] = ((await answer.json()) as { id: number }).id;
  }
  // Fremde SPF-Einträge kommen im Test nie aus dem echten DNS
  await page.route("**/api/netz/records/*/spf", (route) =>
    route.fulfill({
      json: {
        available: true,
        texts: { "mail.example.net": ["v=spf1 a a:b.example.net -all"] },
      },
    }),
  );
  await page.goto(`/bestand/netz/dns/${id}?auswahl=${Object.values(ids)[0]}`);
  const sheet = page.getByRole("dialog", { name: `Eintrag ${name}` });
  await expect(
    sheet.getByRole("heading", { name: "Wer Mails senden darf" }),
  ).toBeVisible();
  await expect(
    sheet.getByText(/4 von 10 erlaubten DNS-Abfragen/),
  ).toBeVisible();
  await expect(sheet.getByText("3 Abfragen")).toBeVisible();
  await expect(sheet.getByText(/192\.0\.2\.0 bis 192\.0\.2\.31/)).toBeVisible();
  await sheet.getByText("2 Bestandteile darin ansehen").click();
  await expect(sheet.getByText("a:b.example.net")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await page.goto(`/bestand/netz/dns/${id}?auswahl=${ids["10 mail"]}`);
  await expect(
    sheet.getByRole("heading", { name: "Mailserver, in dieser Reihenfolge" }),
  ).toBeVisible();
  await sheet
    .getByRole("button", { name: "reserve.example.net öffnen" })
    .click();
  await expect(sheet.locator('[aria-current="true"]')).toContainText(
    "reserve.example.net",
  );
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
});

test("Netz: Lesende sehen Zonen, ändern aber nichts", async ({ page }) => {
  await loginAs(page, ["Netz.Reader"], "Lea Lesen");
  await page.goto("/bestand/netz/dns");
  await expect(
    page.getByRole("heading", { level: 1, name: "DNS-Zonen" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Zone anlegen" })).toHaveCount(
    0,
  );
  const headers = { Origin: ORIGIN };
  const post = await page.request.post("/api/netz/zones", {
    headers,
    data: { name: "verboten.example.org" },
  });
  expect(post.status()).toBe(403);
  await expectNoA11yViolations(page);
});

test("Netz: ohne Rolle gibt es den Bereich nicht", async ({ page }) => {
  await loginAs(page, ["Budget.Reader"], "Bea Budget");
  await page.goto("/bestand/netz/dns");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  for (const url of ["/api/netz/zones", "/api/netz/abgleich"]) {
    const api = await page.request.get(url);
    expect(api.status()).toBe(403);
  }
});

const checkRun = {
  id: 1,
  started_at: "2026-12-01T08:00:00Z",
  finished_at: "2026-12-01T08:01:00Z",
  status: "ok",
  error: null,
  zones: 1,
  records: 2,
  queries: 2,
  counts: { abweichend: 2 },
  delegations: [],
  skipped_types: {},
};

/** Abweichender Eintrag des DNS-Abgleichs, wie ihn der Server liefert */
const checkRow = (
  fqdn: string,
  extra: Record<string, unknown> = {},
  type = "A",
) => ({
  key: `${fqdn}|${type}`,
  fqdn,
  type,
  zone: "example.com",
  status: "abweichend",
  new: false,
  expected: ["192.0.2.5"],
  inactive: [],
  public: ["192.0.2.6"],
  missing: ["192.0.2.5"],
  extra: ["192.0.2.6"],
  notes: [],
  can_adopt: true,
  stamp: "stand",
  link: "/bestand/netz/dns/1?auswahl=1",
  ...extra,
});

/** Antwortet auf den Stand des Abgleichs mit den Zeilen von `rows()` */
const mockCheck = (
  page: Page,
  rows: () => unknown[],
  extra: () => object = () => ({}),
) =>
  page.route("**/api/netz/abgleich", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        interval_hours: 4,
        last_run: checkRun,
        result_run: checkRun,
        next_run_at: null,
        rows: rows(),
        decided: [],
        history: [],
        ...extra(),
      },
    }),
  );

test("DNS-Abgleich: alte Adresse führt zu Netz, im Fenster bewusst so lassen", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  await mockCheck(page, () => [
    checkRow("mail.example.com"),
    checkRow("www.example.com"),
  ]);
  let reason = "";
  await page.route("**/api/netz/abgleich/accept", (route) => {
    reason = (route.request().postDataJSON() as { reason: string }).reason;
    return route.fulfill({ json: { accepted: true } });
  });
  await page.goto("/monitoring/dns");
  await expect(page).toHaveURL(/\/bestand\/netz\/abgleich$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "DNS-Zonen" }),
  ).toBeVisible();
  // Reiter der DNS-Zonen mit der Zahl der offenen Einträge
  await expect(
    page.getByRole("link", { name: "Abgleich 2 offen" }),
  ).toHaveAttribute("aria-current", "page");
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "mail.example.com", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "DNS-Eintrag: mail.example.com (A)",
  });
  const table = dialog.getByRole("table", { name: "Vergleich" });
  await expect(table).toContainText("192.0.2.5");
  await expect(table).toContainText("fällt weg");
  await expect(
    dialog.getByRole("link", { name: "example.com" }),
  ).toHaveAttribute("href", "/bestand/netz/dns/1?auswahl=1");
  await dialog.getByText("Bewusst so lassen", { exact: true }).click();
  await dialog.getByRole("textbox", { name: /Grund/ }).fill("Umzug geplant");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "So lassen", exact: true }).click();
  await expect(
    page.getByText("Bewusst so gelassen: Umzug geplant"),
  ).toBeVisible();
  expect(reason).toBe("Umzug geplant");
  // Weiter zum nächsten erst auf Knopfdruck
  await dialog
    .getByRole("button", { name: "Weiter zu www.example.com A" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "DNS-Eintrag: www.example.com (A)" }),
  ).toBeVisible();
});

test("DNS-Abgleich: in der Zone nur ihre Abweichungen, vom Eintrag direkt zur Entscheidung", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  const headers = { Origin: ORIGIN };
  const zone = `e2e-reiter-${Date.now()}.example.org`;
  const { id } = await postOwned(page, "/api/netz/zones", {
    name: zone,
    kind: "oeffentlich",
    check: "oeffentlich",
  });
  await mockCheck(page, () => [
    checkRow(`www.${zone}`, { zone }),
    checkRow("www.example.com"),
  ]);

  await page.goto(`/bestand/netz/dns/${id}`);
  const tabs = page.getByRole("navigation", { name: `Zone ${zone}` });
  await expect(tabs.getByRole("link", { name: "Einträge" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await tabs.getByRole("link", { name: "Abgleich" }).click();
  await expect(page).toHaveURL(/\?reiter=abgleich$/);
  await expect(
    page.getByRole("button", { name: `www.${zone}`, exact: true }),
  ).toBeVisible();
  await expect(page.getByText("www.example.com")).toHaveCount(0);
  await expect(
    tabs.getByRole("link", { name: "Abgleich 1 offen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  await page.getByRole("button", { name: `www.${zone}`, exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: `DNS-Eintrag: www.${zone} (A)`,
  });
  await expect(dialog.getByRole("table", { name: "Vergleich" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("link", { name: "Abgleich aller Zonen" }).click();
  await expect(page).toHaveURL(/\/bestand\/netz\/abgleich$/);
  await expect(page.getByText("www.example.com")).toBeVisible();
});

test("DNS-Abgleich: Nameserver mit TTL übernehmen, das Fenster zeigt das Ergebnis der Prüfung", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  let state: "abweichend" | "uebernommen" | "ok" = "abweichend";
  let sent: unknown = null;
  await mockCheck(page, () => {
    const open = state === "abweichend";
    return [
      checkRow(
        "example.com",
        {
          status: state,
          expected: [open ? "ns1.alt.example." : "ns1.example.net."],
          public: ["ns1.example.net."],
          missing: open ? ["ns1.alt.example."] : [],
          extra: open ? ["ns1.example.net."] : [],
          public_ttl: open ? 85012 : null,
          zone_ttl: open ? 3600 : null,
          suggested_ttl: open ? 86400 : null,
          can_adopt: open,
        },
        "NS",
      ),
    ];
  });
  await page.route("**/api/netz/abgleich/adopt", (route) => {
    sent = route.request().postDataJSON();
    state = "uebernommen";
    return route.fulfill({
      json: {
        added: 1,
        removed: 1,
        deactivated: 0,
        rechecked: 0,
        ttl: 86400,
        cname: null,
        recheck: true,
      },
    });
  });
  await page.goto("/bestand/netz/abgleich");
  await page.getByRole("button", { name: "example.com", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "DNS-Eintrag: example.com (NS)",
  });
  await dialog.getByText("Der öffentliche Stand gilt", { exact: true }).click();
  await expect(dialog.getByLabel(/Neue TTL in Sekunden/)).toHaveValue("86400");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "In die Zone übernehmen" }).click();
  await expect(
    dialog.getByText(
      "Übernommen: 1 Wert neu, 1 Wert entfernt, TTL jetzt 86400 s.",
    ),
  ).toBeVisible();
  expect(sent).toEqual({ key: "example.com|NS", stamp: "stand", ttl: 86400 });
  await expect(dialog.getByText("übernommen, wird geprüft")).toBeVisible();
  await expectNoA11yViolations(page);
  state = "ok";
  await expect(dialog.getByText("geprüft, stimmt")).toBeVisible({
    timeout: 15_000,
  });
  await dialog.getByRole("button", { name: "Fenster schließen" }).click();
  await expect(page.getByText(/^Nichts zu klären/)).toBeVisible();
});

test("DNS-Abgleich: mehrere übernehmen, lange Werte passen auf den Bildschirm", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  const dkim = (end: string) => `v=DKIM1; k=rsa; p=${"A1b2".repeat(80)}${end}`;
  let done = false;
  let sent: { items: { key: string; ttl: number | null }[] } | null = null;
  const exact = {
    public_ttl: 300,
    zone_ttl: 3600,
    suggested_ttl: 300,
    ttl_server: "ns1.example.net",
  };
  await mockCheck(
    page,
    () =>
      done
        ? []
        : [
            checkRow("www.example.com", {
              public: ["192.0.2.5"],
              missing: [],
              extra: [],
              ...exact,
            }),
            checkRow(
              "sel1._domainkey.example.com",
              {
                expected: [dkim("alt")],
                public: [dkim("neu")],
                missing: [dkim("alt")],
                extra: [dkim("neu")],
                ...exact,
              },
              "TXT",
            ),
            checkRow("aus.example.com", { status: "fehler", can_adopt: false }),
          ],
    () => ({
      decided: done
        ? [
            {
              key: "www.example.com|A",
              fqdn: "www.example.com",
              type: "A",
              kind: "uebernommen",
              state: "stimmt",
              result: {
                added: 0,
                removed: 0,
                deactivated: 0,
                rechecked: 0,
                ttl: 300,
                cname: null,
                recheck: false,
              },
              reason: "",
              by: "Nele Netz",
              by_oid: null,
              at: "2026-12-01T08:30:00Z",
            },
          ]
        : [],
    }),
  );
  await page.route("**/api/netz/abgleich/adopt/bulk", (route) => {
    sent = route.request().postDataJSON() as typeof sent;
    done = true;
    return route.fulfill({
      json: {
        done: ["www.example.com|A", "sel1._domainkey.example.com|TXT"],
        skipped: [],
        recheck: true,
      },
    });
  });
  await page.goto("/bestand/netz/abgleich");
  await expect(
    page.getByRole("button", { name: "Ganz zeigen" }).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Alle 3 wählen" }).click();
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "Stand aus dem DNS übernehmen" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Stand aus dem DNS übernehmen",
  });
  await expect(dialog.getByText("1 Eintrag bleibt, wie er ist:")).toBeVisible();
  await dialog.getByRole("button", { name: "Ganz zeigen" }).click();
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "2 Einträge übernehmen" }).click();
  await expect(page.getByText("2 Einträge übernommen.")).toBeVisible();
  expect(sent!.items.map((item) => item.ttl)).toEqual([300, 300]);
  await page.getByText(/1 Eintrag in den letzten 24 Stunden/).click();
  await expect(
    page.getByText("geprüft, stimmt", { exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("DNS-Abgleich: interner Eintrag zeigt die DNS-Server und den zweiten Server", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  await mockCheck(page, () => [
    checkRow("drucker.intern.example", {
      zone: "intern.example",
      new: true,
      expected: ["10.0.2.30"],
      public: ["10.0.2.31"],
      missing: ["10.0.2.30"],
      extra: ["10.0.2.31"],
      notes: [
        "Die DNS-Server antworten unterschiedlich: 10.0.0.10 und 10.0.0.11.",
      ],
      source: "intern",
      second: [],
    }),
  ]);
  await page.goto("/bestand/netz/abgleich");
  await expect(page.getByText("interne DNS-Server").first()).toBeVisible();
  await page
    .getByRole("button", { name: "drucker.intern.example", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "DNS-Eintrag: drucker.intern.example (A)",
  });
  const table = dialog.getByRole("table", { name: "Vergleich" });
  await expect(table).toContainText("10.0.2.31");
  await expect(table).toContainText("Zweiter Server kein Eintrag");
  await expect(
    dialog.getByText("Der Stand der DNS-Server gilt", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText(/Die DNS-Server antworten unterschiedlich/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Öffentliche IPs: Block, freie Bereiche, Adresse eintragen und freigeben", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  await addDepartment(page, DEPARTMENT);
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  // Je Profil ein eigener Block, damit parallele Läufe sich nicht überschneiden
  const base =
    { desktop: 0, tablet: 8, handy: 16 }[testInfo.project.name] ?? 24;
  const cidr = `198.51.100.${base}/29`;
  const used = `198.51.100.${base + 2}`;
  const headers = { Origin: ORIGIN };
  const before = (await (await page.request.get("/api/netz/ips")).json()) as {
    blocks: { id: number; cidr: string }[];
  };
  for (const old of before.blocks.filter((block) => block.cidr === cidr)) {
    await page.request.delete(`/api/netz/ip-blocks/${old.id}`, { headers });
  }

  await page.goto("/");
  await openPage(page, "IT-Bestand", "Öffentliche IPs");
  await expect(page).toHaveURL(/\/bestand\/netz\/ips$/);
  // Gibt es schon einen Block, steht „Block anlegen“ im Menü
  await expect(
    page.getByRole("button", { name: /^(Block anlegen|Adresse eintragen)$/ }),
  ).toBeVisible();
  const menu = page.getByRole("button", { name: "Weitere Aktionen" });
  if (await menu.isVisible()) {
    await menu.click();
    await page.getByRole("menuitem", { name: "Block anlegen" }).click();
  } else {
    await page.getByRole("button", { name: "Block anlegen" }).click();
  }
  const create = page.getByRole("dialog", { name: "Block anlegen" });
  await create.getByLabel(/^Netz/).fill(cidr);
  await create.getByLabel(/Bezeichnung/).fill("Leitung Test");
  await chooseDepartment(create, DEPARTMENT);
  await expectNoA11yViolations(page);
  await create.getByRole("button", { name: "Block anlegen" }).click();
  await expect(page.getByText("Der Block ist angelegt.")).toBeVisible();

  // Alles frei: eine Zeile, sie beginnt mit der ersten freien Adresse
  const table = page.getByRole("region", { name: `Adressen in ${cidr}` });
  const first = `198.51.100.${base + 1}`;
  await expect(table.getByText("6 Adressen frei")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await table.getByRole("button", { name: `Eintragen, ${first}` }).click();
  const sheet = page.getByRole("dialog", {
    name: `Adresse ${first} eintragen`,
  });
  await sheet.getByLabel(/^Adresse/).fill(used);
  await sheet.getByLabel(/Zweck/).selectOption("vpn");
  await sheet.getByLabel(/Dienst/).fill("VPN-Zugang");
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Adresse eintragen" }).click();
  await expect(
    page.getByText(`Die Adresse ${used} ist eingetragen.`),
  ).toBeVisible();
  await expect(table.getByText("4 Adressen frei")).toBeVisible();
  await table.getByRole("button", { name: used, exact: true }).click();
  const verlauf = page
    .getByRole("dialog", { name: `Adresse ${used}` })
    .getByRole("region", { name: "Verlauf" });
  await expect(verlauf.getByText("Eingetragen", { exact: true })).toBeVisible();
  await expect(verlauf).toContainText("Nele Netz");
  const weg = page.getByRole("region", { name: "Weg nach innen" });
  await expect(weg).toContainText("Kein Name zeigt hierher");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByRole("button", { name: "Detail schließen" }).click();
  await expect(
    table.getByRole("button", { name: used, exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Fremde Adressen haben einen eigenen Reiter
  await page.getByRole("tab", { name: /^Fremde Adressen/ }).click();
  await expect(
    page.getByRole("heading", { name: /^Außerhalb eurer Blöcke/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("tab", { name: "Blöcke und Adressen" }).click();

  // In der Liste wiederfinden, öffnen und freigeben
  await page.getByLabel("Suchen").fill(used);
  await expect(page.getByText(/^1 von \d+ Adressen$/)).toBeVisible();
  await table.getByRole("button", { name: used, exact: true }).click();
  const detail = page.getByRole("dialog", {
    name: `Adresse ${used}`,
    exact: true,
  });
  await detail.getByRole("button", { name: "Adresse freigeben" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Freigeben" })
    .click();
  await expect(page.getByText("Die Adresse ist freigegeben.")).toBeVisible();

  // Aufräumen
  const after = (await (await page.request.get("/api/netz/ips")).json()) as {
    blocks: { id: number; cidr: string }[];
  };
  for (const old of after.blocks.filter((block) => block.cidr === cidr)) {
    await page.request.delete(`/api/netz/ip-blocks/${old.id}`, { headers });
  }
});

test("Standorte: Leiste filtert VLANs, Netze und Blöcke, Block bekommt einen Standort", async ({
  page,
}, testInfo) => {
  await loginAs(
    page,
    [
      "Netz.Reader",
      "Netz.Editor",
      "Netz.Admin",
      "Standorte.Reader",
      "Standorte.Admin",
    ],
    // Eigenes Konto: Die Rechte unterscheiden sich von denen der anderen Tests
    "Nele Standort",
  );
  const headers = { Origin: ORIGIN };
  const index = ["desktop", "tablet", "handy"].indexOf(testInfo.project.name);
  const stamp = `${Date.now()}`.slice(-6);
  const names = [`Gebäude A ${stamp}`, `Gebäude B ${stamp}`] as const;
  const cidr = `198.51.100.${64 + index * 8}/29`;
  type Tree = {
    cities: {
      id: number;
      name: string;
      sites: { id: number; name: string }[];
    }[];
  };
  const add = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { headers, data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as Tree;
  };
  const city = `Musterstadt ${stamp}`;
  const own = (tree: Tree) => tree.cities.find((row) => row.name === city)!;
  let tree = await add("/api/inventory/cities", { name: city });
  for (const name of names) {
    tree = await add("/api/inventory/sites", { name, city_id: own(tree).id });
  }
  const [first, second] = names.map(
    (name) => own(tree).sites.find((site) => site.name === name)!.id,
  );
  const blocks = async () =>
    (
      (await (await page.request.get("/api/netz/ips")).json()) as {
        blocks: { id: number; cidr: string }[];
      }
    ).blocks.filter((block) => block.cidr === cidr);
  const clear = async () => {
    for (const block of await blocks()) {
      await page.request.delete(`/api/netz/ip-blocks/${block.id}`, { headers });
    }
  };
  await clear();
  await postOwned(page, "/api/netz/ip-blocks", {
    cidr,
    label: `Leitung ${stamp}`,
  });

  // Der Standort fehlt noch: Der Knopf am Block führt ins Fenster
  await page.goto("/bestand/netz/ips");
  await page.getByLabel("Suchen").fill(stamp);
  await page.getByRole("button", { name: `Standort wählen, ${cidr}` }).click();
  const dialog = page.getByRole("dialog", { name: `Block ${cidr} bearbeiten` });
  const site = dialog.getByRole("group", { name: /^Standort/ });
  await expectNoA11yViolations(page);
  const choice = `${names[0]}, ${city}`;
  if (await site.getByRole("radio", { name: choice }).count()) {
    await site.getByRole("radio", { name: choice }).check();
  } else {
    const search = dialog.getByRole("combobox", { name: /^Standort/ });
    await search.fill(names[0]);
    await page.getByRole("option", { name: new RegExp(names[0]) }).click();
  }
  await dialog.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText("Der Block ist gespeichert.")).toBeVisible();
  const section = page.getByRole("region", { name: cidr, exact: true });
  await expect(section.getByText(names[0], { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Die Wahl steht in der Adresse und gilt auf allen drei Seiten gleich
  await page.goto(`/bestand/netz/ips?standort=${first}`);
  await expect(section).toBeVisible();
  await page.goto(`/bestand/netz/ips?standort=${second}`);
  await expect(
    page.getByText("Keine Adresse passt zu Suche und Filter."),
  ).toBeVisible();
  await page.goto(`/bestand/netz/netze?standort=${first}`);
  const nets = page.getByRole("region", { name: "Netze" });
  await expect(nets.getByRole("link", { name: cidr })).toBeVisible();
  await expect(nets.getByText(names[0], { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Farbe am Standort ändern
  await page.goto(`/bestand/standorte/standort/${first}`);
  await page.getByRole("button", { name: "Name und Farbe ändern" }).click();
  await page.getByRole("radio", { name: "Pink" }).check();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(
    page.getByRole("button", { name: "Name und Farbe ändern" }),
  ).toBeVisible();
  const colors = (await (await page.request.get("/api/netz/ips")).json()) as {
    sites: { id: number; color: string }[];
  };
  expect(colors.sites.find((row) => row.id === first)?.color).toBe("pink");

  // Aufräumen
  await clear();
  for (const id of [first, second]) {
    await page.request.delete(`/api/inventory/sites/${id}`, { headers });
  }
  await page.request.delete(`/api/inventory/cities/${own(tree).id}`, {
    headers,
  });
});

test("Zuständige Abteilung: an mehreren Zonen und Blöcken auf einmal", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  const other = `Abteilung B ${testInfo.project.name}`;
  await addDepartment(page, DEPARTMENT);
  await addDepartment(page, other);
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  const { departments } = (await (
    await page.request.get("/api/netz/zones")
  ).json()) as { departments: { id: number; name: string }[] };
  const department_id = departments.find((row) => row.name === DEPARTMENT)!.id;
  const stamp = `${Date.now()}`;
  const names = [`a-${stamp}.example.org`, `b-${stamp}.example.org`];
  for (const name of names) {
    await postOwned(page, "/api/netz/zones", { name, department_id });
  }
  await page.goto("/bestand/netz/dns");
  await page.getByLabel("Suchen").fill(stamp);
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "2 Zonen bearbeiten" });
  await chooseDepartment(dialog, other);
  const save = dialog.getByRole("button", { name: "2 Zonen ändern" });
  await expect(save).toBeEnabled();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await save.click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole("row", { name: new RegExp(names[0]!) });
  await expect(row.getByText(other, { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Gruppiert steht die Abteilung nur noch im Kopf der Gruppe
  await chooseView(page, "Gruppieren", "zustaendig");
  await expect(row.getByText(other, { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: new RegExp(other) }),
  ).toBeVisible();

  const block = `198.51.100.${128 + ["desktop", "tablet", "handy"].indexOf(testInfo.project.name) * 16}`;
  const before = (await (await page.request.get("/api/netz/ips")).json()) as {
    blocks: { id: number; cidr: string }[];
  };
  const cidrs = [
    `${block}/29`,
    `${block.replace(/\d+$/, (last) => `${Number(last) + 8}`)}/29`,
  ];
  for (const old of before.blocks.filter((entry) =>
    cidrs.includes(entry.cidr),
  )) {
    await page.request.delete(`/api/netz/ip-blocks/${old.id}`, {
      headers: { Origin: ORIGIN },
    });
  }
  for (const cidr of cidrs) {
    await postOwned(page, "/api/netz/ip-blocks", {
      cidr,
      label: `Leitung ${stamp}`,
      department_id,
    });
  }
  await page.goto("/bestand/netz/ips");
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page
    .getByRole("menuitem", { name: "Abteilung für mehrere Blöcke" })
    .click();
  const many = page.getByRole("dialog", {
    name: "Abteilung für mehrere Blöcke",
  });
  // Nur die eigenen: Andere Tests können Blöcke ohne Abteilung angelegt haben
  for (const pick of await many.getByRole("checkbox").all()) {
    await pick.uncheck();
  }
  for (const cidr of cidrs) {
    await many.getByRole("checkbox", { name: new RegExp(cidr) }).check();
  }
  await chooseDepartment(many, other);
  const change = many.getByRole("button", { name: "2 Blöcke ändern" });
  await expect(change).toBeEnabled();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await change.click();
  await expect(many).toBeHidden();
  const section = page.getByRole("region", { name: cidrs[0]!, exact: true });
  await expect(section.getByText(other, { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  // Aufräumen
  const zones = (await (await page.request.get("/api/netz/zones")).json()) as {
    zones: { id: number; name: string }[];
  };
  for (const zone of zones.zones.filter((entry) =>
    names.includes(entry.name),
  )) {
    await page.request.delete(`/api/netz/zones/${zone.id}`, {
      headers: { Origin: ORIGIN },
    });
  }
  const after = (await (
    await page.request.get("/api/netz/ips")
  ).json()) as typeof before;
  for (const made of after.blocks.filter((entry) =>
    cidrs.includes(entry.cidr),
  )) {
    await page.request.delete(`/api/netz/ip-blocks/${made.id}`, {
      headers: { Origin: ORIGIN },
    });
  }
});
