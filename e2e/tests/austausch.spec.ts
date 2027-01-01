import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
} from "./helpers";

const headers = { Origin: new URL(BASE_URL).origin };
const NETZ = ["Netz.Reader", "Netz.Editor", "Netz.Admin"];

interface Zone {
  id: number;
  name: string;
}

/** Zonen eines früheren Laufs entfernen (je Profil eigene Namen) */
async function cleanUp(page: Page, tag: string) {
  const answer = (await (await page.request.get("/api/netz/zones")).json()) as {
    zones: Zone[];
  };
  for (const zone of answer.zones.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/netz/zones/${zone.id}`, { headers });
  }
}

/** Andere Tests legen Abteilungen an: Eine genügt und ist dann vorbelegt, ohne geht es auch so */
const oneDepartment = (body: Record<string, unknown>) => ({
  ...body,
  departments: (body.departments as unknown[]).slice(0, 1),
});

const csv = (name: string, ...lines: string[]) => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(lines.join("\r\n")),
});

test("Listen als CSV exportieren, einlesen, Vorschau, übernehmen", async ({
  page,
}, info) => {
  const tag = `e2e-austausch-${info.project.name}`;
  const zone = `${tag}.example.com`;
  await loginAs(page, NETZ, "Nora Netz");
  await cleanUp(page, tag);
  await page.route("**/api/austausch", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      json: oneDepartment((await answer.json()) as Record<string, unknown>),
    });
  });
  await page.goto("/");
  await openPage(page, "IT-Bestand", "Import und Export");
  await expect(
    page.getByRole("heading", { name: /^Import und Export/, level: 1 }),
  ).toBeVisible();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);

  await test.step("Vorschau zeigt Neues und Fehler", async () => {
    await page.getByRole("tab", { name: "Importieren" }).click();
    await expect(page).toHaveURL(/reiter=import/);
    await page
      .locator('input[type="file"]')
      .setInputFiles([
        csv("zonen.csv", "Zone;Notiz;Farbe", `${zone};Alt;rot`, "kein name;;"),
        csv(
          "eintraege.csv",
          "Zone;Name;Typ;Wert",
          `${zone};www;A;192.0.2.10`,
          `${zone};mail;A;keine Adresse`,
        ),
      ]);
    await expect(page.getByRole("heading", { name: "Vorschau" })).toBeVisible();
    await expect(
      page.getByText("Diese Spalten liest die Werkbank nicht: Farbe."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "2 Zeilen übernehmen" }),
    ).toBeVisible();
    await expectControlsApart(page);
    await expectNoA11yViolations(page);
  });

  await test.step("Ohne die Zone kommt auch ihr Eintrag nicht mit", async () => {
    const pick = page.getByRole("checkbox", {
      name: `${zone} übernehmen`,
      exact: true,
    });
    await pick.uncheck();
    await expect(
      page.getByText(`Kommt nur mit, wenn du „${zone}“ wählst.`),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "0 Zeilen übernehmen" }),
    ).toBeDisabled();
    await pick.check();
  });

  await test.step("Übernehmen", async () => {
    await page.getByRole("button", { name: "2 Zeilen übernehmen" }).click();
    await confirmDialog(page, "Übernehmen");
    await expect(page.getByText(/^Übernommen: 2 neu\./)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ergebnis" })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  await test.step("Export enthält beides und lässt sich wieder einlesen", async () => {
    await page.goto("/bestand/import-export");
    await page.getByRole("button", { name: "Alle abwählen" }).click();
    await page.getByRole("checkbox", { name: "DNS-Zonen" }).check();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Exportieren", exact: true })
      .click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.csv$/);
    const text = await readFile(await file.path(), "utf8");
    expect(text).toContain(`;${zone};`);

    // Nur die eigene Zeile: Andere Profile arbeiten gleichzeitig
    const [head, ...lines] = text.split("\r\n");
    const own = lines.find((entry) => entry.includes(`;${zone};`)) ?? "";
    await page.getByRole("tab", { name: "Importieren" }).click();
    await page
      .locator('input[type="file"]')
      .setInputFiles([
        csv("dns-zonen.csv", head ?? "", own.replace(";Alt", ";Neu")),
      ]);
    await expect(page.locator("del")).toHaveText("Alt");
    await expect(page.locator("ins")).toHaveText("Neu");
    await expect(
      page.getByRole("button", { name: "1 Zeile übernehmen" }),
    ).toBeVisible();
  });
  await cleanUp(page, tag);
});

test("Dateien aus NetBox: Listen erkennen, Orte zuordnen", async ({
  page,
}, info) => {
  await loginAs(
    page,
    [...NETZ, "Racks.Reader", "Racks.Editor", "Racks.Admin"],
    "Nele Netzbox",
  );
  await page.route("**/api/austausch", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      json: oneDepartment((await answer.json()) as Record<string, unknown>),
    });
  });
  // Räume anlegen darf nur der IT-Bestand; hier genügt eine Antwort des Servers mit zwei Räumen
  await page.route("**/api/austausch/import/preview", async (route) => {
    const answer = await route.fetch();
    const body = (await answer.json()) as {
      places: { key: string; room_id: number | null }[];
      rooms: { id: number; name: string }[];
    };
    body.rooms = [
      { id: 900001, name: "Gebäude A > Server" },
      { id: 900002, name: "Gebäude A > Verteiler" },
    ];
    await route.fulfill({ response: answer, json: body });
  });
  await page.goto("/bestand/import-export?reiter=import");
  const tag = info.project.name;
  await page
    .locator('input[type="file"]')
    .setInputFiles([
      csv(
        "netbox_racks.csv",
        "Name,Site,Location,Status,Height",
        `R1-${tag},Standort A,Server-${tag},Active,42U`,
      ),
      csv(
        "netbox_prefixes.csv",
        "Prefix,Status,VLAN,Description",
        "10.250.0.0/16,Container,,Alles",
        "10.250.1.0/24,Active,Server (10),Server",
      ),
      csv("netbox_sites.csv", "Name,Slug", "Standort A,a"),
    ]);
  await expect(
    page.getByRole("heading", { name: "Orte aus NetBox" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Aus NetBox \(Racks\): Racks, 1 Zeile/),
  ).toBeVisible();
  // „Container“ mit einem Netz darin: kommt als übergeordnetes Netz mit
  await expect(
    page.getByText(/Aus NetBox \(.+\): Übergeordnete Netze, 1 Zeile/),
  ).toBeVisible();
  await expect(page.getByText(/übernimmt die Werkbank nicht/)).toBeVisible();
  await expect(page.getByText(/1 Ort hat noch keinen Raum/)).toBeVisible();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);
  const sent = page.waitForRequest("**/api/austausch/import/preview");
  await page
    .getByRole("group", { name: `Standort A / Server-${tag}` })
    .getByRole("radio", { name: "Gebäude A > Server" })
    .check();
  expect(((await sent).postDataJSON() as { rooms: unknown }).rooms).toEqual({
    [`Standort A / Server-${tag}`]: 900001,
  });
  await expect(page.getByText(/noch keinen Raum/)).toBeHidden();
  await expect(page.getByText("Wird gerechnet …")).toBeHidden();
});

test("Aus NetBox holen: auswählen, dann dieselbe Vorschau", async ({
  page,
}, info) => {
  const tag = info.project.name;
  await loginAs(
    page,
    [...NETZ, "Racks.Reader", "Racks.Editor", "Racks.Admin"],
    "Nele Netzbox",
  );
  // Eine NetBox gibt es in der Testumgebung nicht: Der Browser bekommt ihre Antworten von hier
  await page.route("**/api/austausch", async (route) => {
    const answer = await route.fetch();
    const body = (await answer.json()) as Record<string, unknown>;
    await route.fulfill({
      response: answer,
      json: {
        ...oneDepartment(body),
        netbox: true,
        netbox_racks: true,
        netbox_nets: true,
        netbox_missing: "",
      },
    });
  });
  await page.route("**/api/austausch/netbox/suche?*", (route) => {
    const known = {
      id: 1,
      label: "sw-1",
      detail: "Standort A · R1",
      taken: true,
    };
    const fresh = {
      id: 2,
      label: "sw-2",
      detail: "Standort A · R1",
      taken: false,
      stack: { id: 7, name: "Stack A", count: 2 },
    };
    const onlyNew = route.request().url().includes("nur_neue=true");
    return route.fulfill({
      json: {
        items: onlyNew ? [fresh] : [known, fresh],
        total: onlyNew ? 1 : 2,
        hidden: onlyNew ? 1 : 0,
        complete: true,
      },
    });
  });
  const racks = `ID;Name;Site;Location;Height\r\n1;R1-${tag};Standort A;Server-${tag};42`;
  await page.route("**/api/austausch/netbox/holen", (route) =>
    route.fulfill({
      json: {
        files: [
          {
            name: "netbox_racks.csv",
            data: Buffer.from(racks).toString("base64"),
            size: racks.length,
            rows: 1,
          },
        ],
        notes: ["1 Kabel fehlt, weil ein Gerät am Ende nicht dabei ist: pf-2."],
      },
    }),
  );
  await page.goto("/bestand/import-export?reiter=import");
  await page.getByRole("button", { name: "Aus NetBox holen" }).click();
  const dialog = page.getByRole("dialog", { name: "Aus NetBox holen" });
  // Schon Übernommenes ist ausgeblendet, bis man es einblendet
  await dialog.getByRole("combobox", { name: /Gerät hinzufügen/ }).click();
  await expect(page.getByRole("option", { name: /sw-2/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /sw-1/ })).toHaveCount(0);
  await expect(
    dialog.getByText("1 Treffer, 1 schon übernommenes ausgeblendet"),
  ).toBeVisible();
  await dialog
    .getByRole("checkbox", { name: "Schon übernommene Geräte anzeigen" })
    .check();
  await dialog.getByRole("combobox", { name: /Gerät hinzufügen/ }).click();
  await expect(page.getByRole("option", { name: /sw-1/ })).toContainText(
    "schon übernommen",
  );
  await expect(page.getByRole("option", { name: /sw-2/ })).not.toContainText(
    "schon übernommen",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  // Bei Racks, Standorten und allem lässt sich Übernommenes weglassen
  const fresh = dialog.getByRole("checkbox", { name: /noch nicht übernommen/ });
  await expect(fresh).toHaveCount(0);
  await dialog
    .getByRole("radio", { name: /^Alle Racks und Geräte/ })
    .check({ force: true });
  await expect(fresh).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog
    .getByRole("radio", { name: /Einzelne Geräte/ })
    .check({ force: true });
  for (const name of ["sw-1", "sw-2"]) {
    await dialog.getByRole("combobox", { name: /Gerät hinzufügen/ }).click();
    await page.getByRole("option", { name: new RegExp(name) }).click();
  }
  await expect(
    dialog.getByRole("list", { name: "Gewählte Geräte" }).getByRole("listitem"),
  ).toHaveCount(2);
  // Von „Stack A“ fehlt noch ein Gerät: Es kommt mit, wenn man nichts ändert
  await expect(
    dialog.getByRole("checkbox", { name: /Ganzen Stack holen, 1 weiteres/ }),
  ).toBeChecked();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);
  const sent = page.waitForRequest("**/api/austausch/netbox/holen");
  await dialog.getByRole("button", { name: "Holen", exact: true }).click();
  expect((await sent).postDataJSON()).toEqual({
    art: "geraete",
    ids: [1, 2],
    only_new: false,
    whole_stacks: true,
    tenants: [],
    no_tenant: false,
  });
  await expect(page.getByRole("heading", { name: "Vorschau" })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Aus NetBox geholt")).toBeVisible();
  await expect(page.getByText(/1 Kabel fehlt/)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Orte aus NetBox" }),
  ).toBeVisible();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);
});

test("Netze und DNS-Zonen aus NetBox holen, nur ein Tenant", async ({
  page,
}, info) => {
  // Je Profil ein eigenes Netz, damit die Läufe sich nicht treffen
  const third = { desktop: 41, tablet: 42 }[info.project.name] ?? 43;
  await loginAs(page, NETZ, "Nora Netzplan");
  await page.route("**/api/austausch", async (route) => {
    const answer = await route.fetch();
    const body = (await answer.json()) as Record<string, unknown>;
    expect(body.netbox_racks).toBe(false);
    await route.fulfill({
      response: answer,
      json: { ...oneDepartment(body), netbox: true, netbox_missing: "" },
    });
  });
  await page.route("**/api/austausch/netbox/suche?*", (route) =>
    route.fulfill({
      json: {
        items: [{ id: 3, label: "Abteilung A", detail: "", taken: false }],
        total: 1,
      },
    }),
  );
  const file = (name: string, text: string) => ({
    name,
    data: Buffer.from(text).toString("base64"),
    size: text.length,
    rows: 1,
  });
  await page.route("**/api/austausch/netbox/holen", (route) =>
    route.fulfill({
      json: {
        files: [
          file(
            "netbox_prefixes.csv",
            `ID,Prefix,Status,Description\r\n1,10.77.${third}.0/24,Active,Testnetz ${third}`,
          ),
          file(
            "netbox_ip_addresses.csv",
            `ID,IP Address,Status,DNS Name\r\n1,10.77.${third}.5/24,Active,app-${third}.example.com`,
          ),
          file(
            "netbox_dns-zonen.csv",
            `ID,Name,View,Status\r\n1,z${third}.example.org,intern,active`,
          ),
          file(
            "netbox_dns-eintraege.csv",
            `ID,Zone,Type,Name,Value\r\n1,z${third}.example.org,A,www,192.0.2.${third}`,
          ),
        ],
        notes: [],
      },
    }),
  );
  await page.goto("/bestand/import-export?reiter=import");
  await page.getByRole("button", { name: "Aus NetBox holen" }).click();
  const dialog = page.getByRole("dialog", { name: "Aus NetBox holen" });
  // Nur die Arten zählen: Gibt es Abteilungen (auch aus anderen Tests), stehen sie auch zur Wahl
  await expect(
    dialog.getByRole("group", { name: "Was soll kommen?" }).getByRole("radio"),
  ).toHaveCount(3);
  await dialog
    .getByRole("radio", { name: /Alle Netze/ })
    .check({ force: true });
  await expect(dialog.getByRole("checkbox", { name: "VLANs" })).toBeChecked();
  await dialog.getByRole("checkbox", { name: "VLANs" }).uncheck();
  await expect(
    dialog.getByRole("checkbox", { name: "DNS-Zonen" }),
  ).toBeChecked();
  await dialog.getByRole("combobox", { name: /Nur bestimmte Tenants/ }).click();
  await page.getByRole("option", { name: /Abteilung A/ }).click();
  await dialog
    .getByRole("checkbox", { name: "Dazu alles ohne Tenant" })
    .check();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);
  const sent = page.waitForRequest("**/api/austausch/netbox/holen");
  await dialog.getByRole("button", { name: "Holen", exact: true }).click();
  expect((await sent).postDataJSON()).toEqual({
    art: "alle_netze",
    ids: [],
    only_new: false,
    whole_stacks: false,
    tenants: [3],
    no_tenant: true,
    parts: ["netze", "ip_adressen", "dns_zonen"],
  });
  await expect(page.getByRole("heading", { name: "Vorschau" })).toBeVisible();
  await expect(page.getByText(`10.77.${third}.0/24`).first()).toBeVisible();
  await expect(page.getByText(`10.77.${third}.5`).first()).toBeVisible();
  await expect(
    page.getByText(`A www (z${third}.example.org)`).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Ohne Verbindung zu NetBox steht der Grund statt des Knopfs", async ({
  page,
}) => {
  await loginAs(page, ["Racks.Reader", "Racks.Editor", "Racks.Admin"], "Nele");
  await page.route("**/api/austausch", async (route) => {
    const answer = await route.fetch();
    const body = (await answer.json()) as Record<string, unknown>;
    await route.fulfill({
      response: answer,
      json: { ...body, netbox: false, netbox_missing: "verbindung" },
    });
  });
  await page.goto("/bestand/import-export?reiter=import");
  await expect(
    page.getByText(/Verbindung zu NetBox ist nicht eingerichtet/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Aus NetBox holen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test("Mit Leserecht nur exportieren", async ({ page }) => {
  await loginAs(page, ["Racks.Reader"], "Lia Lesen");
  await page.goto("/bestand/import-export?reiter=import");
  await expect(
    page.getByText(/Importieren kann, wer hier etwas pflegt/),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Exportieren" }).click();
  await expect(
    page.getByRole("button", { name: "Exportieren", exact: true }),
  ).toBeVisible();
});

test("Vor dem Holen Bereich und zuständige Abteilung wählen", async ({
  page,
}) => {
  await loginAs(page, NETZ, "Nora Netzplan");
  await page.route("**/api/austausch", async (route) => {
    const answer = await route.fetch();
    const body = (await answer.json()) as Record<string, unknown>;
    await route.fulfill({
      response: answer,
      json: {
        ...body,
        netbox: true,
        netbox_nets: true,
        netbox_missing: "",
        own_areas: [
          { id: 1, name: "Bereich A" },
          { id: 2, name: "Bereich B" },
        ],
        departments: [
          { id: 1, name: "Technik" },
          { id: 2, name: "Verwaltung" },
        ],
      },
    });
  });
  await page.goto("/bestand/import-export?reiter=import");
  await page.getByRole("button", { name: "Aus NetBox holen" }).click();
  const dialog = page.getByRole("dialog", { name: "Aus NetBox holen" });
  await dialog
    .getByRole("radio", { name: /Alle Netze/ })
    .check({ force: true });
  await dialog.getByRole("button", { name: "Holen", exact: true }).click();
  await expect(
    dialog.getByText(
      "Wähl noch den Bereich für neue Einträge und die zuständige Abteilung.",
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "Wähl die Abteilung, die für neue Einträge zuständig ist.",
    ),
  ).toBeVisible();
  await expectControlsApart(page);
  await expectNoA11yViolations(page);
  // DNS-Zonen allein haben keinen Bereich, aber eine Abteilung
  for (const name of ["Netze (Präfixe)", "VLANs", "IP-Adressen"]) {
    await dialog.getByRole("checkbox", { name, exact: true }).uncheck();
  }
  await expect(dialog.getByRole("radio", { name: "Bereich A" })).toHaveCount(0);
  await expect(dialog.getByRole("radio", { name: "Technik" })).toBeVisible();
});
