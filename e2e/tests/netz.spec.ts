import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  chooseView,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
} from "./helpers";

const ORIGIN = new URL(BASE_URL).origin;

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
  await expectNoA11yViolations(page);
  await create.getByRole("button", { name: "Zone anlegen" }).click();
  await expect(page).toHaveURL(/\/bestand\/netz\/dns\/\d+$/);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(
    page.getByText("Die Zone hat noch keine Einträge."),
  ).toBeVisible();

  // Zonendatei einlesen: Vorschau, dann bestätigen
  await page.getByRole("button", { name: "Zonendatei einlesen" }).click();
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
  await expect(record.getByText("192.0.2.21")).toBeVisible();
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
  const zone = await page.request.post("/api/netz/zones", {
    headers,
    data: { name },
  });
  const { id } = (await zone.json()) as { id: number };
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

test("DNS-Abgleich: alte Adresse führt zu Netz, Prüfblatt mit Soll", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  const run = {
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
  const row = (fqdn: string) => ({
    key: `${fqdn}|A`,
    fqdn,
    type: "A",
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
    link: "/bestand/netz/dns/1?auswahl=1",
  });
  let reason = "";
  await page.route("**/api/netz/abgleich", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        interval_hours: 4,
        last_run: run,
        result_run: run,
        next_run_at: null,
        rows: [row("mail.example.com"), row("www.example.com")],
        history: [],
      },
    }),
  );
  await page.route("**/api/netz/abgleich/accept", (route) => {
    reason = (route.request().postDataJSON() as { reason: string }).reason;
    return route.fulfill({ json: { accepted: true } });
  });
  await page.goto("/monitoring/dns");
  await expect(page).toHaveURL(/\/bestand\/netz\/abgleich$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "DNS-Abgleich" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "mail.example.com" }).click();
  const sheet = page.getByRole("dialog", {
    name: "DNS-Eintrag: mail.example.com (A)",
  });
  await expect(
    sheet.getByRole("region", { name: "Soll (Werkbank)" }),
  ).toContainText("192.0.2.5");
  await expect(
    sheet.getByRole("button", { name: "Öffentlichen Stand übernehmen" }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("link", { name: "Zum Eintrag in der Zone" }),
  ).toHaveAttribute("href", "/bestand/netz/dns/1?auswahl=1");
  await expectNoA11yViolations(page);
  await sheet.getByLabel(/Grund/).fill("Umzug geplant");
  await sheet.getByRole("button", { name: "So lassen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "So lassen" })
    .click();
  await expect(
    page.getByText("Der Eintrag ist bewusst so gelassen."),
  ).toBeVisible();
  expect(reason).toBe("Umzug geplant");
});

test("DNS-Abgleich: Nameserver mit TTL übernehmen, das neue Ergebnis erscheint von selbst", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  let state: "abweichend" | "uebernommen" | "ok" = "abweichend";
  let sent: unknown = null;
  const run = {
    id: 3,
    started_at: "2026-12-01T08:00:00Z",
    finished_at: "2026-12-01T08:01:00Z",
    status: "ok",
    error: null,
    zones: 1,
    records: 1,
    queries: 1,
    counts: { abweichend: 1 },
    delegations: [],
    skipped_types: {},
  };
  await page.route("**/api/netz/abgleich", (route) => {
    const open = state === "abweichend";
    return route.fulfill({
      json: {
        enabled: true,
        interval_hours: 4,
        last_run: run,
        result_run: run,
        next_run_at: null,
        rows: [
          {
            key: "example.com|NS",
            fqdn: "example.com",
            type: "NS",
            zone: "example.com",
            status: state,
            new: false,
            expected: [open ? "ns1.alt.example." : "ns1.example.net."],
            inactive: [],
            public: ["ns1.example.net."],
            missing: open ? ["ns1.alt.example."] : [],
            extra: open ? ["ns1.example.net."] : [],
            notes: open ? ["TTL öffentlich 85012 s, in der Zone 3600 s."] : [],
            public_ttl: open ? 85012 : null,
            zone_ttl: open ? 3600 : null,
            suggested_ttl: open ? 86400 : null,
            can_adopt: open,
            link: "/bestand/netz/dns/1?auswahl=1",
          },
        ],
        history: [],
      },
    });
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
  const sheet = page.getByRole("dialog", {
    name: "DNS-Eintrag: example.com (NS)",
  });
  await expect(sheet.getByLabel(/Neue TTL in Sekunden/)).toHaveValue("86400");
  await expectNoA11yViolations(page);
  await sheet
    .getByRole("button", { name: "Öffentlichen Stand übernehmen" })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Übernehmen" })
    .click();
  await expect(
    page.getByText(/^Übernommen: 1 Wert neu, 1 Wert entfernt, TTL jetzt 86400/),
  ).toBeVisible();
  expect(sent).toEqual({ key: "example.com|NS", ttl: 86400 });
  // Kacheln statt Filterknöpfe: Am Handy sind die Filter eine Auswahl
  await page.getByRole("button", { name: /^Geprüft 1/ }).click();
  await expect(
    page.getByText("wird neu geprüft", { exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  state = "ok";
  await expect(page.getByText(/noch nicht neu geprüft/)).toHaveCount(0, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("button", { name: /^In Ordnung 1$/ }),
  ).toBeVisible();
});

test("DNS-Abgleich: interner Eintrag zeigt die DNS-Server und den zweiten Server", async ({
  page,
}) => {
  await loginAs(page, ["Netz.Reader", "Netz.Editor"], "Nele Netz");
  const run = {
    id: 2,
    started_at: "2026-12-01T08:00:00Z",
    finished_at: "2026-12-01T08:01:00Z",
    status: "ok",
    error: null,
    zones: 1,
    records: 1,
    queries: 2,
    counts: { abweichend: 1 },
    delegations: [],
    skipped_types: {},
  };
  await page.route("**/api/netz/abgleich", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        interval_hours: 4,
        last_run: run,
        result_run: run,
        next_run_at: null,
        rows: [
          {
            key: "drucker.intern.example|A",
            fqdn: "drucker.intern.example",
            type: "A",
            zone: "intern.example",
            status: "abweichend",
            new: true,
            expected: ["10.0.2.30"],
            inactive: [],
            public: ["10.0.2.31"],
            missing: ["10.0.2.30"],
            extra: ["10.0.2.31"],
            notes: [
              "Die DNS-Server antworten unterschiedlich: 10.0.0.10 und 10.0.0.11.",
            ],
            source: "intern",
            second: [],
            can_adopt: true,
            link: "/bestand/netz/dns/3?auswahl=7",
          },
        ],
        history: [],
      },
    }),
  );
  await page.goto("/bestand/netz/abgleich");
  await expect(page.getByText("interne DNS-Server").first()).toBeVisible();
  await page.getByRole("button", { name: "drucker.intern.example" }).click();
  const sheet = page.getByRole("dialog", {
    name: "DNS-Eintrag: drucker.intern.example (A)",
  });
  const right = sheet.getByRole("region", { name: "DNS-Server (intern)" });
  await expect(right).toContainText("10.0.2.31");
  await expect(right).toContainText("Zweiter Server: kein Eintrag");
  await expect(
    sheet.getByRole("button", { name: "Stand der DNS-Server übernehmen" }),
  ).toBeVisible();
  // Beide Seiten der Gegenüberstellung stehen oben bündig
  const left = sheet.getByRole("region", { name: "Soll (Werkbank)" });
  const [a, b] = [await left.boundingBox(), await right.boundingBox()];
  if (a && b && Math.abs(a.x - b.x) > 10)
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  await expectNoA11yViolations(page);
});

test("Öffentliche IPs: Block, freie Bereiche, Adresse eintragen und freigeben", async ({
  page,
}, testInfo) => {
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
  await expect(verlauf.getByText("eingetragen", { exact: true })).toBeVisible();
  await expect(verlauf).toContainText("Nele Netz");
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
