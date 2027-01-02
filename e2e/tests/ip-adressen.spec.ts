import { expect, type Page, type TestInfo } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectControlsApart,
  expectNoA11yViolations,
  loginAs,
  openPage,
} from "./helpers";
import {
  addDepartment,
  chooseDepartment,
  post,
  postDevice,
  postOwned,
} from "./raeume";
import { test } from "./shared";

test.use({ shared: "netz-bereiche" });

const headers = { Origin: new URL(BASE_URL).origin };

/** Stufe „Verwalten“ der Rechteverwaltung */
const MANAGE = ["Netz.Reader", "Netz.Editor", "Netz.Admin"];

/** Je Profil eigene Netze, damit parallele Läufe sich nicht überschneiden. */
function second(testInfo: TestInfo): number {
  return (
    { desktop: 101, tablet: 102, handy: 103 }[testInfo.project.name] ?? 104
  );
}

/** Zuständig für alles, was hier über die Masken entsteht: Dort ist sie Pflicht */
const DEPARTMENT = "Technik (E2E)";

/** Mit „Verwalten“ anmelden; die Abteilung legt vorher eine Person mit dem Recht dafür an. */
async function loginWithDepartment(page: Page, name: string) {
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  await addDepartment(page, DEPARTMENT);
  await loginAs(page, MANAGE, name);
}

interface Listed {
  subnets: { id: number; cidr: string }[];
  parents: { id: number; cidr: string }[];
}

interface ListedVlans {
  vlans: { id: number; number: number; area: { name: string } | null }[];
}

/** VLANs mit diesen Nummern entfernen; ihre Netze bleiben ohne VLAN. */
async function cleanVlans(page: Page, numbers: number[]) {
  const { vlans } = (await (
    await page.request.get("/api/netz/vlans")
  ).json()) as ListedVlans;
  for (const old of vlans.filter((entry) => numbers.includes(entry.number))) {
    await page.request.delete(`/api/netz/vlans/${old.id}`, { headers });
  }
}

/** Reste eines früheren Laufs entfernen (Netze dieses Profils, danach der Bereich). */
async function cleanUp(page: Page, prefix: string, area: string) {
  const nets = (await (
    await page.request.get("/api/netz/netze")
  ).json()) as Listed;
  for (const net of nets.subnets.filter((entry) =>
    entry.cidr.startsWith(prefix),
  )) {
    await page.request.delete(`/api/netz/netze/${net.id}`, { headers });
  }
  for (const parent of nets.parents.filter((entry) =>
    entry.cidr.startsWith(prefix),
  )) {
    await page.request.delete(`/api/netz/uebergeordnet/${parent.id}`, {
      headers,
    });
  }
  // VLANs, die mit einer Liste entstanden sind: Mit ihnen lässt sich der Bereich nicht löschen
  const { vlans } = (await (
    await page.request.get("/api/netz/vlans")
  ).json()) as ListedVlans;
  for (const vlan of vlans.filter(
    (entry) => area && entry.area?.name === area,
  )) {
    await page.request.delete(`/api/netz/vlans/${vlan.id}`, { headers });
  }
  const areas = (await (
    await page.request.get("/api/netz/bereiche")
  ).json()) as {
    areas: { id: number; name: string }[];
  };
  for (const old of areas.areas.filter((entry) => entry.name === area)) {
    await page.request.delete(`/api/netz/bereiche/${old.id}`, { headers });
  }
}

test("IP-Adressen: Netz anlegen, Adresse vergeben, finden und freigeben", async ({
  page,
}, testInfo) => {
  const prefix = `10.${second(testInfo)}.`;
  const cidr = `${prefix}0.0/28`;
  await loginWithDepartment(page, "Nele Netz");
  await cleanUp(page, prefix, "");
  const number = 1000 + second(testInfo);
  await cleanVlans(page, [number]);

  await page.goto("/");
  await openPage(page, "IT-Bestand", "IP-Adressen");
  await expect(page).toHaveURL(/\/bestand\/netz\/netze$/);
  await page.getByRole("button", { name: "Netz anlegen", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Netz anlegen" });
  await form.getByLabel(/^Netz/).fill(cidr);
  await form.getByLabel(/^Name/).fill("Clients Etage 1");
  // Ohne Abteilung geht es nicht
  await form.getByRole("button", { name: "Netz anlegen" }).click();
  await expect(form.getByText("Wähl eine Abteilung.").first()).toBeVisible();
  await expectNoA11yViolations(page);
  await chooseDepartment(form, DEPARTMENT);
  // Das VLAN gibt es noch nicht: gleich hier anlegen, es ist danach gewählt
  await form.getByRole("button", { name: "Neues VLAN anlegen" }).click();
  const vlanForm = page.getByRole("dialog", { name: "VLAN anlegen" });
  await vlanForm.getByLabel(/^Nummer/).fill(String(number));
  await expect(vlanForm.getByLabel(/^Name/)).toHaveValue("Clients Etage 1");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await vlanForm.getByRole("button", { name: "VLAN anlegen" }).click();
  await expect(vlanForm).toBeHidden();
  await form.getByLabel(/^DHCP-Bereich von/).fill(`${prefix}0.10`);
  await form.getByLabel(/^bis/).fill(`${prefix}0.14`);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form.getByRole("button", { name: "Netz anlegen" }).click();

  // Das neue Netz ist offen; die erste freie Adresse ist vorgeschlagen
  await expect(
    page.getByRole("heading", { level: 1, name: cidr }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: `${number} Clients Etage 1` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Adresse vergeben" }).click();
  const assign = page.getByRole("dialog", { name: "Adresse vergeben" });
  await expect(assign.getByLabel(/^Adresse/)).toHaveValue(`${prefix}0.1`);
  await assign.getByLabel(/^Name/).fill("router-01");
  await assign.getByRole("button", { name: "Gateway" }).click();
  await expectNoA11yViolations(page);
  await assign
    .getByRole("button", { name: "Vergeben und nächste eintragen" })
    .click();
  await expect(assign.getByText(`${prefix}0.1 ist vergeben.`)).toBeVisible();
  await expect(assign.getByLabel(/^Adresse/)).toHaveValue(`${prefix}0.2`);
  await assign.getByLabel(/^Name/).fill("drucker-01");
  await assign.getByRole("button", { name: "Adresse vergeben" }).click();
  await expect(page.getByText(`${prefix}0.2 ist vergeben.`)).toBeVisible();

  // Kacheln: am Handy zugeklappt
  const tiles = page.getByRole("list", { name: `Adressen von ${cidr}` });
  if (!(await tiles.isVisible())) {
    await page.getByText("Alle Adressen auf einen Blick").click();
  }
  await expect(tiles.getByRole("listitem")).toHaveCount(16);
  await expect(
    tiles.getByRole("button", { name: `${prefix}0.10 DHCP-Bereich` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Über die Suche direkt zur Adresse, dann freigeben
  await page.goto("/bestand/netz/netze");
  // Belegung und nächste freie Adresse stehen in der Liste
  const row = page
    .getByRole("region", { name: "Netze", exact: true })
    .getByRole("row", { name: new RegExp(cidr.replaceAll(".", "\\.")) });
  await expect(row).toContainText("2 von 14");
  await expect(row).toContainText("7 frei");
  // „Vergeben“ weicht am PC der Abteilung, wenn die Tabelle schmaler als 1180 px ist
  const size = page.viewportSize()!;
  if (size.width >= 1000) {
    await page.setViewportSize({ ...size, width: 1680 });
  }
  await expect(
    row.getByRole("button", {
      name: `Adresse vergeben in ${cidr}, ${prefix}0.3`,
    }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.setViewportSize(size);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByLabel("Suchen").fill(`${prefix}0.2`);
  const hits = page.getByRole("region", { name: "Adressen zur Suche" });
  await expectNoA11yViolations(page);
  await hits.getByRole("link", { name: `${prefix}0.2`, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: `Adresse ${prefix}0.2` });
  await expect(sheet.getByRole("region", { name: "Verlauf" })).toContainText(
    "Nele Netz",
  );
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Adresse freigeben" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Freigeben" })
    .click();
  await expect(page.getByText(`${prefix}0.2 ist freigegeben.`)).toBeVisible();
  await cleanUp(page, prefix, "");
  await cleanVlans(page, [number]);
});

test("Übergeordnete Netze: anlegen, freie Stelle füllen, zuklappen und löschen", async ({
  page,
}, testInfo) => {
  const prefix = `10.${second(testInfo) + 60}.`;
  await loginWithDepartment(page, "Gerd Gliederung");
  await cleanUp(page, prefix, "");
  await postOwned(page, "/api/netz/netze", {
    cidr: `${prefix}4.0/24`,
    name: "Clients",
  });
  await postOwned(page, "/api/netz/uebergeordnet", {
    cidr: `${prefix}4.0/22`,
    name: "Etage 1",
  });

  await page.goto("/bestand/netz/netze");
  await page
    .getByRole("button", { name: "Weitere Wege, Netze anzulegen" })
    .click();
  await page
    .getByRole("menuitem", { name: "Übergeordnetes Netz anlegen" })
    .click();
  const form = page.getByRole("dialog", {
    name: "Übergeordnetes Netz anlegen",
  });
  await form.getByLabel(/^Netz/).fill(`${prefix}0.0/16`);
  await form.getByLabel(/^Name/).fill("Gebäude A");
  await chooseDepartment(form, DEPARTMENT);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form
    .getByRole("button", { name: "Übergeordnetes Netz anlegen" })
    .click();

  // Seine Seite: Etage 1 liegt von selbst darin, davor und danach ist frei
  await expect(
    page.getByRole("heading", { level: 1, name: `${prefix}0.0/16` }),
  ).toBeVisible();
  const parts = page.getByRole("region", { name: "Netze und freie Bereiche" });
  await expect(
    parts.getByRole("link", { name: `${prefix}4.0/22` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await parts
    .getByRole("button", { name: `Netz hier anlegen, ab ${prefix}0.0` })
    .click();
  const create = page.getByRole("dialog", { name: "Netz anlegen" });
  await expect(create.getByLabel(/^Netz/)).toHaveValue(`${prefix}0.0/24`);
  await create.getByLabel("Größe").selectOption(`${prefix}0.0/23`);
  // Die Abteilung kommt vom übergeordneten Netz
  await create.getByLabel(/^Name/).fill("Server");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await create.getByRole("button", { name: "Netz anlegen" }).click();
  await expect(
    page.getByText(`Das Netz ${prefix}0.0/23 ist angelegt.`),
  ).toBeVisible();
  await expect(
    parts.getByRole("link", { name: `${prefix}0.0/23` }),
  ).toBeVisible();

  // Liste: zugeklappt fehlt das Netz darin, die Suche findet es trotzdem
  await page.goto("/bestand/netz/netze");
  const list = page.getByRole("region", { name: "Netze", exact: true });
  const clients = list.getByRole("link", { name: `${prefix}4.0/24` });
  await expect(clients).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await list.getByRole("button", { name: `Netze in ${prefix}4.0/22` }).click();
  await expect(clients).toBeHidden();
  await page.getByLabel("Suchen").fill(`${prefix}4.0/24`);
  await clients.click();

  // Vom Netz über den Weg zurück; löschen lässt die Netze stehen
  await page.getByRole("link", { name: `${prefix}0.0/16 Gebäude A` }).click();
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await expectNoA11yViolations(page);
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Nur die Gliederung verschwindet.");
  await expectNoA11yViolations(page);
  await confirm.getByRole("button", { name: "Löschen" }).click();
  await expect(page).toHaveURL(/\/bestand\/netz\/netze$/);
  await expect(
    list.getByRole("link", { name: `${prefix}0.0/23` }),
  ).toBeVisible();
  await expect(list.getByRole("link", { name: `${prefix}0.0/16` })).toHaveCount(
    0,
  );
  await cleanUp(page, prefix, "");
});

test("VLANs: anlegen, am Netz wählen, mehrere ändern und löschen", async ({
  page,
}, testInfo) => {
  const prefix = `10.${second(testInfo) + 20}.`;
  const first = 2000 + second(testInfo) * 2;
  const numbers = [first, first + 1];
  await loginWithDepartment(page, "Vera Vlan");
  await cleanUp(page, prefix, "");
  await cleanVlans(page, numbers);

  await page.goto("/");
  await openPage(page, "IT-Bestand", "VLANs");
  await expect(page).toHaveURL(/\/bestand\/netz\/vlans$/);
  await page.getByRole("button", { name: "VLAN anlegen" }).click();
  const form = page.getByRole("dialog", { name: "VLAN anlegen" });
  await form.getByLabel(/^Nummer/).fill(String(first));
  await form.getByLabel(/^Name/).fill("Telefone");
  await chooseDepartment(form, DEPARTMENT);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await form
    .getByRole("button", { name: "Anlegen und nächstes eintragen" })
    .click();
  await expect(form.getByText(`${first} Telefone ist angelegt.`)).toBeVisible();
  // Die Abteilung ist noch gewählt. Dieselbe Nummer gibt es überall schon: Der Server sagt, wo
  await form.getByLabel(/^Nummer/).fill(String(first));
  await form.getByLabel(/^Name/).fill("Drucker");
  await form.getByRole("button", { name: "VLAN anlegen", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText(
    `Die Nummer ${first} gibt es schon: Telefone, überall.`,
  );
  await form.getByLabel(/^Nummer/).fill(String(first + 1));
  await form.getByRole("button", { name: "VLAN anlegen", exact: true }).click();

  // Ein VLAN ohne Netz ist erlaubt
  await expect(
    page.getByRole("heading", { level: 1, name: `${first + 1} Drucker` }),
  ).toBeVisible();
  await expect(page.getByText(/^Kein Netz\./)).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // An einem Netz steht es mit Nummer und Namen, und von dort führt es zurück
  const { vlans } = (await (
    await page.request.get("/api/netz/vlans")
  ).json()) as ListedVlans;
  const phones = vlans.find((entry) => entry.number === first)!;
  await postOwned(page, "/api/netz/netze", {
    cidr: `${prefix}0.0/24`,
    name: "Telefone",
    vlan_id: phones.id,
  });
  await page.goto("/bestand/netz/netze");
  await page.getByLabel("Suchen").fill(`vlan ${first}`);
  await expect(page.getByRole("region", { name: "Netze" })).toContainText(
    `${first} Telefone`,
  );

  await page.goto("/bestand/netz/vlans");
  await page.getByLabel("Suchen").fill(`${first}`);
  await page.getByRole("link", { name: `${first} Telefone` }).click();
  await expect(
    page.getByRole("link", { name: `${prefix}0.0/24` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Bearbeiten" }).click();
  const edit = page.getByRole("dialog", { name: `VLAN ${first} bearbeiten` });
  await edit.getByLabel(/^Notiz/).fill("Nur für Telefone");
  await edit.getByRole("button", { name: "Änderungen speichern" }).click();
  await expect(page.getByText("Das VLAN ist gespeichert.")).toBeVisible();
  await expect(page.getByText("Nur für Telefone")).toBeVisible();

  // Liste: eins suchen, wählen und löschen; das Netz bleibt ohne VLAN
  await page.goto("/bestand/netz/vlans");
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await page.getByLabel("Suchen").fill(`${first}`);
  await page
    .getByRole("checkbox", { name: `${first} Telefone, überall, auswählen` })
    .check();
  await page
    .getByRole("region", { name: /Auswahl/ })
    .getByRole("button", { name: "Löschen" })
    .click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Die Netze und Anschlüsse bleiben.");
  await expectNoA11yViolations(page);
  await confirm.getByRole("button", { name: /löschen/ }).click();
  await expect(page.getByText(/1 VLAN.* gelöscht/)).toBeVisible();
  await page.goto("/bestand/netz/netze");
  await page.getByLabel("Suchen").fill(`${prefix}0.0/24`);
  await expect(
    page.getByRole("link", { name: `${prefix}0.0/24` }),
  ).toBeVisible();
  await cleanUp(page, prefix, "");
  await cleanVlans(page, numbers);
});

test("IP-Adressen: Liste einfügen, Bereich zuordnen, eigener Bereich ist pflegbar", async ({
  page,
}, testInfo) => {
  const prefix = `10.${second(testInfo) + 10}.`;
  const area = `Haustechnik ${testInfo.project.name}`;
  const department = "Gebäudetechnik (E2E)";
  await loginAs(page, ["Bestand.Reader", "Bestand.Editor"], "Bea Bestand");
  const saved = await page.request.post("/api/inventory/departments", {
    headers,
    data: { name: department },
  });
  // 409: Gibt es aus einem früheren Lauf
  expect([201, 409]).toContain(saved.status());
  // Einmal anmelden, damit die Person beim Freigeben wählbar ist
  await loginAs(page, ["Netz.Reader"], "Tom Muster");
  await page.goto("/bestand/netz/netze");
  await expect(
    page.getByRole("heading", { name: "IP-Adressen" }),
  ).toBeVisible();

  await loginAs(page, MANAGE, "Nele Netz");
  await cleanUp(page, prefix, area);
  // Eingetragen, bevor es einen Bereich gibt
  await postOwned(page, "/api/netz/netze", {
    cidr: `${prefix}2.0/24`,
    name: "Vorher",
  });
  await page.goto("/bestand/netz/bereiche");
  await page.getByRole("button", { name: "Bereich anlegen" }).click();
  const areaForm = page.getByRole("dialog", { name: "Bereich anlegen" });
  await areaForm.getByLabel(/^Name/).fill(area);
  // Je nach Zahl der Abteilungen Karten oder ein Suchfeld
  const card = areaForm.getByRole("radio", { name: department });
  const search = areaForm.getByRole("combobox", {
    name: /^Zuständige Abteilung/,
  });
  await expect(card.or(search)).toBeVisible();
  if (await card.isVisible()) {
    await card.check();
  } else {
    await search.fill(department);
    await areaForm.getByRole("option", { name: department }).click();
  }
  const pick = areaForm.getByRole("combobox", { name: /^Person oder Profil/ });
  await pick.fill("Tom Muster");
  await areaForm
    .getByRole("option", { name: /Tom Muster/ })
    .first()
    .click();
  await expectNoA11yViolations(page);
  await areaForm.getByRole("button", { name: "Bereich anlegen" }).click();
  await expect(
    page.getByText(`Der Bereich „${area}“ ist angelegt.`),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Die Abteilung steht am Bereich
  const listed = (await (
    await page.request.get("/api/netz/bereiche")
  ).json()) as {
    areas: {
      id: number;
      name: string;
      department: { id: number; name: string } | null;
    }[];
  };
  const created = listed.areas.find((entry) => entry.name === area);
  expect(created?.department?.name).toBe(department);

  // Der Hinweis führt zur Liste mit dem, was noch keinen Bereich hat; ohne geht es nicht mehr
  await page.getByRole("link", { name: /^\d+ Netze?$/ }).click();
  await expect(page).toHaveURL(/\/netze\?ansicht=ohne-bereich$/);
  await page
    .getByRole("checkbox", { name: `${prefix}2.0/24 auswählen` })
    .check();
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const bulk = page.getByRole("dialog", { name: "1 Netz bearbeiten" });
  await bulk.getByLabel("Was ändern?").selectOption({ label: "Bereich" });
  await bulk.getByRole("radio", { name: area }).check();
  await expectNoA11yViolations(page);
  await bulk.getByRole("button", { name: /ändern$/ }).click();
  await expect(page.getByText(/1 Netz .*geändert/)).toBeVisible();
  const loose = await page.request.post("/api/netz/netze", {
    headers,
    data: {
      cidr: `${prefix}3.0/24`,
      name: "Ohne Bereich",
      department_id: created?.department?.id,
    },
  });
  expect(loose.status()).toBe(422);
  // Und auch nicht ohne Abteilung
  const nobody = await page.request.post("/api/netz/netze", {
    headers,
    data: {
      cidr: `${prefix}3.0/24`,
      name: "Ohne Abteilung",
      area_id: created?.id,
    },
  });
  expect(nobody.status()).toBe(422);

  await page.goto("/bestand/netz/netze?auswahl=liste");
  const list = page.getByRole("dialog", {
    name: "Netze aus einer Liste anlegen",
  });
  await list.getByRole("radio", { name: area }).check();
  await list
    .getByRole("textbox", { name: /^Liste/ })
    .fill(`${prefix}0.0/24;Drucker;30\n${prefix}1.0/24;Haustechnik;5000`);
  await expect(
    list.getByText(/1 von 2 Zeilen stimmen noch nicht/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await list
    .getByRole("textbox", { name: /^Liste/ })
    .fill(`${prefix}0.0/24;Drucker;30\n${prefix}1.0/24;Haustechnik;50`);
  await list.getByRole("button", { name: "2 Netze übernehmen" }).click();
  await expect(page.getByText("2 Netze sind angelegt.")).toBeVisible();
  await page.getByLabel("Suchen").fill(`${prefix}`);
  await page
    .getByRole("checkbox", { name: `${prefix}1.0/24 auswählen` })
    .check();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Mit „Lesen“ und Freigabe: im eigenen Bereich vergeben, Bereiche nicht sehen
  await loginAs(page, ["Netz.Reader"], "Tom Muster");
  await page.goto("/bestand/netz/netze");
  await expect(
    page.getByText(new RegExp(`Du pflegst: .*${area}`)),
  ).toBeVisible();
  // Eigener Bereich und seine Abteilung sind beim Anlegen schon gewählt
  await page.getByRole("button", { name: "Netz anlegen", exact: true }).click();
  const fresh = page.getByRole("dialog", { name: "Netz anlegen" });
  await expect(
    fresh.getByText(`am Bereich „${area}“ hinterlegt`),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(fresh).toHaveCount(0);
  await page.getByRole("link", { name: `${prefix}0.0/24` }).click();
  await expect(
    page.getByRole("button", { name: "Adresse vergeben" }),
  ).toBeVisible();
  expect((await page.request.get("/api/netz/bereiche")).status()).toBe(403);

  // Ohne Freigabe nur lesen
  await loginAs(page, ["Netz.Reader"], "Lea Liest");
  await page.goto("/bestand/netz/netze");
  await expect(page.getByText(/Du siehst alle Netze/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Netz anlegen" })).toHaveCount(
    0,
  );
  await page.getByRole("link", { name: `${prefix}0.0/24` }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `${prefix}0.0/24` }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Adresse vergeben" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);

  await loginAs(page, MANAGE, "Nele Netz");
  await cleanUp(page, prefix, area);
});

test("Netz: DNS-Einträge und Adressen zeigen ihr Gerät, ein Vorschlag wird verknüpft", async ({
  page,
}, testInfo) => {
  await loginAs(
    page,
    [
      "Netz.Reader",
      "Netz.Editor",
      "Netz.Admin",
      "Bestand.Reader",
      "Bestand.Editor",
      "Racks.Reader",
      "Racks.Editor",
      "Racks.Admin",
    ],
    "Gesa Geräte",
  );
  await page.goto("/");
  const net = `10.${second(testInfo)}.141`;
  const tag = `${Date.now()}`;
  await cleanUp(page, `${net}.`, "");
  await postOwned(page, "/api/netz/netze", { cidr: `${net}.0/28`, name: tag });
  const listed = (await (
    await page.request.get("/api/netz/netze")
  ).json()) as Listed;
  const subnet = listed.subnets.find((entry) =>
    entry.cidr.startsWith(`${net}.`),
  )!.id;
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: { id: number; name: string }[] };
  const model = models.models.find((entry) => entry.name.startsWith("Server"))!;
  for (const [index, name] of ["srv-a", "srv-b", "srv-c"].entries()) {
    await postDevice(page, { name: `${name}-${tag}`, model_id: model.id });
    await post(page, `/api/netz/netze/${subnet}/adressen`, {
      address: `${net}.${index + 5}`,
      name: `${name}-${tag}`,
    });
  }

  // Netz: gleicher Name ist nur ein Vorschlag, einzeln und zusammen zu verknüpfen
  await page.goto(`/bestand/netz/netze/${subnet}`);
  await expect(
    page.getByText("3 Adressen heißen genau wie ein Gerät"),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Ansehen" }).click();
  await page
    .getByRole("button", { name: `srv-a-${tag} mit ${net}.5 verknüpfen` })
    .click();
  await expect(
    page.getByText(`srv-a-${tag} ist mit ${net}.5 verknüpft.`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Alle 2 verknüpfen" }).click();
  await confirmDialog(page, "2 Adressen verknüpfen");
  await expect(
    page.getByRole("link", { name: `srv-c-${tag}`, exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Zone: Das Gerät kommt über den Verweis und die Adresse, das Blatt zeigt den Weg
  const name = `geraet-${tag}.example.org`;
  const zone = await postOwned(page, "/api/netz/zones", { name });
  for (const [record, type, value] of [
    ["srv", "A", `${net}.5`],
    ["www", "CNAME", "srv"],
    ["fremd", "A", "192.0.2.77"],
    ["@", "TXT", '"v=spf1 -all"'],
  ]) {
    await post(page, `/api/netz/zones/${zone.id}/records`, {
      name: record,
      type,
      value,
    });
  }
  await page.goto(`/bestand/netz/dns/${zone.id}`);
  const table = page.getByRole("region", { name: `Einträge von ${name}` });
  await expect(
    table.getByRole("link", { name: `srv-a-${tag}`, exact: true }),
  ).toHaveCount(2);
  await expect(table.getByText("nicht bei uns")).toBeVisible();
  await expect(table.getByText("SPF", { exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  const show = page.getByRole("combobox", { name: "Anzeigen" });
  await show.selectOption("ohne");
  await expect(page.getByText("1 von 4 Einträge")).toBeVisible();
  await page.getByRole("button", { name: "Filter einklappen" }).click();
  await expect(page.getByLabel("Suchen")).toHaveCount(0);
  await page.getByRole("button", { name: "Filter aufheben" }).click();
  await page.getByRole("button", { name: "Filter ausklappen" }).click();
  await page.getByRole("button", { name: "www", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: `Eintrag www.${name}` });
  await expect(
    sheet.getByRole("list", { name: "Weg zum Gerät" }).getByRole("listitem"),
  ).toHaveCount(3);
  await expect(sheet.getByRole("link", { name: `srv-a-${tag}` })).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
});

test("IP-Adressen: genutzte Adressen mit ihrem Gerät gesammelt übernehmen", async ({
  page,
}, testInfo) => {
  await loginAs(
    page,
    [...MANAGE, "Racks.Reader", "Racks.Editor", "Racks.Admin"],
    "Uta Übernahme",
  );
  await page.goto("/");
  const net = `10.${second(testInfo)}.142`;
  const tag = `${Date.now()}`;
  await cleanUp(page, `${net}.`, "");
  await postOwned(page, "/api/netz/netze", { cidr: `${net}.0/28`, name: tag });
  const listed = (await (
    await page.request.get("/api/netz/netze")
  ).json()) as Listed;
  const subnet = listed.subnets.find((entry) =>
    entry.cidr.startsWith(`${net}.`),
  )!.id;
  const models = (await (
    await page.request.get("/api/racks/modelle")
  ).json()) as { models: { id: number; name: string }[] };
  const model = models.models.find((entry) => entry.name.startsWith("Server"))!;
  await postDevice(page, { name: `srv-${tag}`, model_id: model.id });
  // Das DNS nennt drei Adressen: eine heißt wie ein Gerät, zwei nicht
  // Sonst zeigten Einträge eines früheren Laufs noch auf dieselben Adressen
  const zoneName = `genutzt-${second(testInfo)}.example.org`;
  const { zones } = (await (
    await page.request.get("/api/netz/zones")
  ).json()) as { zones: { id: number; name: string }[] };
  for (const old of zones.filter((entry) => entry.name === zoneName)) {
    await page.request.delete(`/api/netz/zones/${old.id}`, { headers });
  }
  const zone = await postOwned(page, "/api/netz/zones", { name: zoneName });
  for (const [name, last] of [
    [`srv-${tag}`, 5],
    ["vm-a", 6],
    ["vm-b", 7],
  ]) {
    await post(page, `/api/netz/zones/${zone.id}/records`, {
      name,
      type: "A",
      value: `${net}.${last}`,
    });
  }

  await page.goto(`/bestand/netz/netze/${subnet}`);
  const box = page.getByRole("region", { name: "Genutzte Adressen" });
  await expect(
    box.getByText("3 Adressen genutzt, aber nicht eingetragen"),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await box.getByRole("button", { name: "Ansehen und übernehmen" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Genutzte Adressen übernehmen",
  });
  // Nur gleiche Namen: nichts ist vorausgewählt
  await expect(dialog.getByText("Nichts ausgewählt")).toBeVisible();
  await expect(dialog.getByText("Gleicher Name im DNS")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByRole("checkbox", { name: `${net}.5 übernehmen` }).check();
  await dialog.getByRole("checkbox", { name: `${net}.6 übernehmen` }).check();
  await dialog.getByLabel(`Name für ${net}.6`).fill("vm-neu");
  await dialog.getByRole("button", { name: "2 Adressen übernehmen" }).click();
  await expect(
    page.getByText("2 Adressen übernommen, 1 mit Gerät."),
  ).toBeVisible();
  const table = page.getByRole("region", { name: "Vergebene Adressen" });
  await expect(
    table.getByRole("link", { name: `srv-${tag}`, exact: true }),
  ).toBeVisible();
  await expect(table.getByText("vm-neu")).toBeVisible();

  // Einzeln: Die Maske kennt den Namen schon
  await box.getByText("Adressen einzeln zeigen").click();
  await box.getByRole("button", { name: `${net}.7` }).click();
  const form = page.getByRole("dialog", { name: "Adresse vergeben" });
  await expect(form.getByText("Der Name ist vorausgefüllt.")).toBeVisible();
  await expect(form.getByRole("textbox", { name: /^Name/ })).toHaveValue(
    "vm-b",
  );
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Adresse vergeben" }).click();
  await expect(page.getByText(`${net}.7 ist vergeben.`)).toBeVisible();
  await expect(box).toHaveCount(0);
  await cleanUp(page, `${net}.`, "");
  await page.request.delete(`/api/netz/zones/${zone.id}`, { headers });
});
