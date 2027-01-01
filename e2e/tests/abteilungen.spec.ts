import { expect, test, type Page } from "@playwright/test";
import {
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";
import { cleanUp, headers, ownRoom, postDevice, postOwned } from "./raeume";

interface Department {
  id: number;
  name: string;
  color: string;
  short: string;
}

const get = async <T>(page: Page, path: string) =>
  (await (await page.request.get(path)).json()) as T;

const department = async (page: Page, name: string) =>
  (
    await get<{ departments: Department[] }>(page, "/api/inventory/master-data")
  ).departments.find((entry) => entry.name === name);

/** Was ein früherer Lauf übrig ließ: Netz, VLAN, Stellen und die Abteilung selbst */
async function clear(page: Page, tag: string, name: string) {
  const { subnets } = await get<{ subnets: { id: number; name: string }[] }>(
    page,
    "/api/netz/netze",
  );
  for (const row of subnets.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/netz/netze/${row.id}`, { headers });
  }
  const { vlans } = await get<{ vlans: { id: number; name: string }[] }>(
    page,
    "/api/netz/vlans",
  );
  for (const row of vlans.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/netz/vlans/${row.id}`, { headers });
  }
  const { zones } = await get<{ zones: { id: number; name: string }[] }>(
    page,
    "/api/netz/zones",
  );
  for (const row of zones.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/netz/zones/${row.id}`, { headers });
  }
  // Hardware lässt sich nicht löschen: von der Stelle nehmen, damit die Stelle gehen kann
  const hardware = await get<{
    items: { id: number; holder: string | null }[];
  }>(page, `/api/inventory/hardware?state=alle&q=${tag}`);
  for (const row of hardware.items.filter((entry) => entry.holder)) {
    const { position_id } = await get<{ position_id: number | null }>(
      page,
      `/api/inventory/hardware/${row.id}`,
    );
    await page.request.put(`/api/inventory/hardware/${row.id}/holder`, {
      headers,
      data: { before_position_id: position_id },
    });
  }
  const { items } = await get<{ items: { id: number }[] }>(
    page,
    `/api/inventory/positions?q=${tag}&hidden=true`,
  );
  for (const row of items) {
    await page.request.delete(`/api/inventory/positions/${row.id}`, {
      headers,
    });
  }
  await cleanUp(page, tag);
  const left = await department(page, name);
  if (left) {
    await page.request.delete(`/api/inventory/departments/${left.id}`, {
      headers,
    });
  }
}

test("Abteilungen: Farbe und Kürzel einstellen und überall wiederfinden", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const at = ["desktop", "tablet", "handy"].indexOf(testInfo.project.name);
  const tag = `marke-${testInfo.project.name}`;
  const name = `Werkstatt ${tag}`;
  await loginAs(
    page,
    [
      "Bestand.Editor",
      "Netz.Editor",
      "Netz.Admin",
      "Racks.Editor",
      "Racks.Admin",
      "Standorte.Admin",
    ],
    "Bernd Bestand",
  );
  await clear(page, tag, name);

  // Stammdaten: Die Werkbank schlägt beides vor, hier wird es geändert
  await page.goto("/bestand/stammdaten");
  await page.getByRole("button", { name: "Abteilungen", exact: true }).click();
  await page.getByLabel("Neue Abteilung").fill(name);
  await page.getByRole("button", { name: "Hinzufügen" }).click();
  const entry = page.locator(".master-row").filter({ hasText: name });
  await expect(entry.locator(".dept-avatar")).not.toBeEmpty();
  await entry.getByRole("button", { name: "Bearbeiten" }).click();
  const short = `W${at + 7}`;
  const form = page.locator(".master-edit");
  await form.getByLabel("Kürzel").fill(short);
  await form.getByText("Violett", { exact: true }).click();
  await expect(form.locator(".role-preview .dept-tag")).toHaveClass(
    /bereich-violett/,
  );
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(entry.locator(".dept-avatar")).toHaveText(short);

  const department_id = (await department(page, name))!.id;
  // Andere Tests legen Bereiche an, dann ist einer Pflicht
  const { areas } = await get<{ areas: { id: number }[] }>(
    page,
    "/api/netz/netze",
  );
  const area_id = areas[0]?.id ?? null;
  await postOwned(page, "/api/netz/vlans", {
    number: 3100 + at,
    name: `VLAN ${tag}`,
    note: "",
    site_id: null,
    area_id,
    color: null,
    department_id,
  });
  await postOwned(page, "/api/netz/netze", {
    cidr: `10.222.${at}.0/24`,
    name: `Netz ${tag}`,
    note: "",
    site_id: null,
    area_id,
    vlan_id: null,
    dhcp_from: "",
    dhcp_to: "",
    department_id,
  });
  const zone = await postOwned(page, "/api/netz/zones", {
    name: `${tag}.example.com`,
    department_id,
  });
  const position = (await (
    await page.request.post("/api/inventory/positions", {
      headers,
      data: { name: `Montage ${tag}`, department_id },
    })
  ).json()) as { id: number };
  // Gerät an der Stelle: Die Abteilung kommt von dort
  const { kinds } = await get<{ kinds: { id: number; name: string }[] }>(
    page,
    "/api/inventory/master-data",
  );
  const created = await page.request.post("/api/inventory/hardware", {
    headers,
    data: {
      kind_id: kinds.find((kind) => kind.name === "Monitor")!.id,
      name: `Monitor ${tag}`,
      position_id: position.id,
    },
  });
  expect(created.status()).toBe(201);
  await ownRoom(page, tag);
  const { models } = await get<{ models: { id: number; name: string }[] }>(
    page,
    "/api/racks/modelle",
  );
  const device = await postDevice(page, {
    name: `server-${tag}`,
    model_id: models.find((model) => model.name.startsWith("Server"))!.id,
    area_id,
    department_id,
  });

  // Listen: eigene Spalte gleich hinter dem Namen, nie darunter; gruppiert nur im Kopf
  for (const [path, group] of [
    [`/bestand/netz/netze`, "zustaendig"],
    [`/bestand/netz/vlans`, "zustaendig"],
    [`/bestand/netz/dns`, "zustaendig"],
    [`/bestand/racks/geraete`, "zustaendig"],
    [`/bestand/stellen`, "abteilung"],
    [`/bestand/hardware`, "abteilung"],
  ]) {
    await page.goto(path);
    const search = page.getByLabel(/^(Suchen|Stellen durchsuchen)$/);
    await search.fill(tag);
    const hidden = page.getByRole("button", { name: "Ausgeblendete zeigen" });
    const mark = page.locator("#inhalt tbody td .dept-tag.bereich-violett");
    await expect(mark.or(hidden).first()).toBeVisible();
    if (await hidden.isVisible()) {
      await hidden.click();
    }
    await expect(mark.first()).toBeVisible();
    await expect(mark.first()).toContainText(name);
    await expect(
      page.locator("#inhalt tbody th[scope=row] .dept-tag"),
    ).toHaveCount(0);
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
    if (testInfo.project.name === "desktop") {
      await page.getByLabel("Gruppieren").selectOption(group);
      await expect(page.locator(".group-head .dept-tag").first()).toBeVisible();
      await expect(page.locator("#inhalt tbody td .dept-tag")).toHaveCount(0);
      await expectNoA11yViolations(page);
      await page.getByRole("button", { name: "Filter aufheben" }).click();
    }
  }

  // Einzelne Seiten
  for (const path of [
    `/bestand/stellen/${position.id}`,
    `/bestand/racks/geraete/${device.id}`,
    `/bestand/netz/dns/${zone.id}`,
  ]) {
    await page.goto(path);
    await expect(
      page.locator("#inhalt .dept-tag.bereich-violett").first(),
    ).toBeVisible();
    await expectNoA11yViolations(page);
  }

  // Liste der Abteilungen: Die ganze Zeile führt zur Seite
  await page.goto("/bestand/abteilungen");
  const row = page.locator("#inhalt tbody tr").filter({ hasText: name });
  await expect(row).toContainText("Monitor");
  await expect(row).toContainText("1 Netz");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await row.getByText("1 Netz").click();
  await expect(page).toHaveURL(
    new RegExp(`/bestand/abteilungen/${department_id}$`),
  );
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Jeder Reiter zeigt seinen Teil
  for (const [tab, text] of [
    ["Stellen & Plätze", `Montage ${tag}`],
    ["Geräte", `Monitor ${tag}`],
    ["Zuständig für", `Netz ${tag}`],
  ]) {
    await page
      .getByRole("navigation", { name: "Bereiche der Abteilung" })
      .getByRole("link", { name: new RegExp(`^${tab}`) })
      .click();
    await expect(page.locator("#inhalt").getByText(text).first()).toBeVisible();
    await expectNoA11yViolations(page);
    await expectControlsApart(page);
  }

  // Von dort in die ganze Liste, schon gefiltert
  await page.getByRole("link", { name: "In „IP-Adressen“ öffnen" }).click();
  await expect(page).toHaveURL(new RegExp(`abteilung=${department_id}`));
  await expect(page.locator("#inhalt tbody tr")).toHaveCount(1);
  await expect(page.locator("#inhalt tbody")).toContainText(`Netz ${tag}`);
  await page.goto(`/bestand/abteilungen/${department_id}/zustaendig`);
  await page.getByRole("link", { name: "In „DNS-Zonen“ öffnen" }).click();
  await expect(page.locator("#inhalt tbody tr .dept-tag")).toHaveCount(1);
  await expect(page.locator("#inhalt tbody")).toContainText(
    `${tag}.example.com`,
  );
  await expectNoA11yViolations(page);

  await clear(page, tag, name);
});
