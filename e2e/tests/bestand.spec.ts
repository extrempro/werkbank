import { expect, test } from "@playwright/test";
import { png } from "./bild";
import {
  BASE_URL,
  chooseFilter,
  chooseStatus,
  expectControlsApart,
  expectNoA11yViolations,
  isPhone,
  loginAs,
  openPage,
  confirmDialog,
  pickChoice,
  chooseView,
  expectSelectionBarBelowList,
} from "./helpers";
import { chooseDepartment } from "./raeume";

test("IT-Bestand: Gerät erfassen, Inventurnummer setzen, ausmustern", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const name = `Monitor ${stamp}`;
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/");
  await openPage(page, "IT-Bestand", "Hardware");
  await expect(page).toHaveURL(/\/bestand\/hardware$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Hardware" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Erfassen mit Inventurnummer, ohne weitere Rückfrage
  await page.getByRole("button", { name: "Gerät erfassen" }).click();
  const create = page.getByRole("dialog", { name: "Gerät erfassen" });
  await create
    .getByRole("textbox", { name: "Bezeichnung", exact: true })
    .fill(name);
  await pickChoice(create, "Art", "Monitor");
  await expectNoA11yViolations(page);
  await page
    .getByRole("textbox", { name: "Seriennummer", exact: true })
    .fill(`SN-${stamp}`);
  await page
    .getByRole("textbox", { name: "Inventurnummer", exact: true })
    .fill(`INV-${stamp}`);
  await page.getByRole("button", { name: "Gerät anlegen" }).click();
  await expect(page).toHaveURL(/\/bestand\/hardware\/\d+$/);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByText(`INV-${stamp}`)).toBeVisible();
  await expectNoA11yViolations(page);

  // Ausmustern
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Ausmustern" }).click();
  const retiring = page.getByRole("dialog", { name: `${name} ausmustern` });
  await pickChoice(retiring, "Grund", "defekt");
  await retiring.getByRole("button", { name: "entsorgt", exact: true }).click();
  await expectNoA11yViolations(page);
  await retiring.getByRole("button", { name: "Gerät ausmustern" }).click();
  await confirmDialog(page, "Ausmustern", true);
  await expect(
    page.getByRole("heading", { name: "Ausgemustert" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Verlauf
  await page.getByRole("link", { name: "Verlauf", exact: true }).click();
  await expect(page.getByText(/^Ausgemustert am/)).toBeVisible();
  await expect(page.getByText("Von Hand erfasst")).toBeVisible();
  await expectNoA11yViolations(page);

  // Liste: unter „Ausgemustert“ zu finden
  await page.goto("/bestand/hardware");
  await chooseStatus(page, "Status", "Ausgemustert");
  await page.getByLabel(/^Suchen( \*)?$/).fill(stamp);
  await expect(page.getByRole("link", { name })).toBeVisible();
  await expectNoA11yViolations(page);

  // Stammdaten
  await page.goto("/bestand/stammdaten");
  await expect(
    page.getByRole("heading", { level: 1, name: "Stammdaten" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Mehrere Geräte ändern, exportieren und ausmustern", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/bestand/hardware");
  const master = await (
    await page.request.get("/api/inventory/master-data")
  ).json();
  const kind = master.kinds.find(
    (entry: { name: string }) => entry.name === "Monitor",
  );
  for (const letter of ["A", "B"]) {
    const response = await page.request.post("/api/inventory/hardware", {
      data: { kind_id: kind.id, name: `Mehrfach ${letter} ${stamp}` },
      headers: { Origin: new URL(BASE_URL).origin },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  await page.getByLabel(/^Suchen( \*)?$/).fill(stamp);
  await expect(
    page.getByRole("link", { name: `Mehrfach B ${stamp}` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await expect(page.getByText("2 Geräte ausgewählt")).toBeVisible();
  await expectSelectionBarBelowList(page);
  await expectNoA11yViolations(page);

  // Anschaffungsdatum für beide setzen
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "2 Geräte bearbeiten" });
  await edit.getByLabel("Feld").selectOption("purchased_on");
  await edit.getByLabel("Neues Datum").fill("2024-05-01");
  const change = edit.getByRole("button", { name: "2 Geräte ändern" });
  await expect(change).toBeEnabled();
  await expectNoA11yViolations(page);
  await change.click();
  await expect(page.getByText("2 Geräte geändert.")).toBeVisible();

  // Export der Treffer
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Weitere Aktionen zur Liste" })
    .click();
  await page.getByRole("menuitem", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("hardware.xlsx");

  // Ausmustern
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await page.getByRole("button", { name: "Ausmustern", exact: true }).click();
  const retire = page.getByRole("dialog", { name: "2 Geräte ausmustern" });
  await retire.getByLabel("Grund").selectOption({ label: "defekt" });
  await retire.getByLabel("Verbleib").selectOption("entsorgt");
  await retire.getByRole("button", { name: "2 Geräte ausmustern" }).click();
  await expect(page.getByText("2 Geräte ausgemustert.")).toBeVisible();
  await expect(page.getByText("Keine Geräte für diese Auswahl.")).toBeVisible();
});

test("IT-Bestand: Gerät vom Gerät aus zuordnen, Liste zeigt bei wem es ist", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  const headers = { Origin: new URL(BASE_URL).origin };
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/inventory/${path}`, {
      data,
      headers,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const master = await (
    await page.request.get("/api/inventory/master-data")
  ).json();
  const kind = master.kinds.find(
    (entry: { name: string }) => entry.name === "Notebook",
  );
  await post("positions", {
    name: `Empfang ${stamp}`,
    person: { oid: crypto.randomUUID(), name: `Kim ${stamp}` },
  });
  const device = await post("hardware", {
    kind_id: kind.id,
    name: `Leihgerät ${stamp}`,
    hostname: `NB-${stamp}`,
  });

  // In der Liste unter „Frei“ zu finden, mit dem Hostnamen als Namen
  await page.goto("/bestand/hardware");
  await chooseStatus(page, "Status", "Frei");
  await page.getByLabel(/^Suchen( \*)?$/).fill(stamp);
  await page.getByRole("link", { name: `NB-${stamp}` }).click();
  await expect(page).toHaveURL(new RegExp(`/bestand/hardware/${device.id}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: `NB-${stamp}` }),
  ).toBeVisible();

  // Nur die Zuordnung ändern, ohne die ganze Maske
  const holder = page.getByRole("region", { name: "Bei wem" });
  await holder.getByRole("button", { name: "Zuordnen" }).click();
  const dialog = page.getByRole("dialog", { name: "Gerät zuordnen" });
  await dialog.getByRole("combobox", { name: /^Neue Stelle/ }).fill(stamp);
  await page
    .getByRole("option", { name: new RegExp(`Empfang ${stamp}`) })
    .click();
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Zuordnen", exact: true }).click();
  await expect(page.getByText("Die Zuordnung ist geändert.")).toBeVisible();
  await expect(
    holder.getByRole("link", { name: new RegExp(`Kim ${stamp}`) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Verlauf nach Tagen mit vorher und nachher
  await page.getByRole("link", { name: "Verlauf", exact: true }).click();
  await expect(
    page.getByRole("insertion").filter({ hasText: `Empfang ${stamp}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Die Liste nennt die Person, auch über die Suche nach ihr
  await page.goto("/bestand/hardware");
  await page.getByLabel(/^Suchen( \*)?$/).fill(`Kim ${stamp}`);
  await expect(
    page
      .getByRole("row", { name: new RegExp(`Leihgerät ${stamp}`) })
      .getByText(`Kim ${stamp}`),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Stellen sortieren, gruppieren, mehrfach ändern und löschen", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  const headers = { Origin: new URL(BASE_URL).origin };
  const master = await (
    await page.request.post("/api/inventory/departments", {
      data: { name: `Liste ${stamp}` },
      headers,
    })
  ).json();
  const department = master.departments.find(
    (entry: { name: string }) => entry.name === `Liste ${stamp}`,
  );
  // Mit Person: Stellen ohne Konto und ohne Geräte blendet die Liste aus
  for (const [index, letter] of ["A", "B"].entries()) {
    const response = await page.request.post("/api/inventory/positions", {
      data: {
        name: `Liste ${letter} ${stamp}`,
        person: {
          oid: `b1b1b1b1-0000-0000-0000-00000000000${index + 1}`,
          name: `Person ${letter}`,
        },
      },
      headers,
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  await page.goto("/bestand/stellen");
  await page.getByLabel("Stellen durchsuchen").fill(stamp);
  await expect(
    page.getByRole("link", { name: `Liste B ${stamp}` }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Liste der Stellen" }),
  ).toHaveClass(/table-sticky/);

  // Sortieren und Gruppieren über die Filterleiste
  await chooseView(page, "Sortieren", "stelle-ab");
  await expect(
    page.getByRole("link").filter({ hasText: stamp }).first(),
  ).toHaveText(`Liste B ${stamp}`);
  await chooseView(page, "Gruppieren", "abteilung");
  await expect(
    page.getByRole("button", { name: /ohne Abteilung/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await chooseView(page, "Gruppieren", "keine");

  // Abteilung für beide setzen
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await expect(page.getByText("2 Stellen ausgewählt")).toBeVisible();
  await expectSelectionBarBelowList(page);
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "2 Stellen bearbeiten" });
  await chooseDepartment(edit, department.name);
  await edit.getByRole("button", { name: "2 Stellen ändern" }).click();
  await expect(page.getByText("2 Stellen geändert.")).toBeVisible();

  // Export der Treffer
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Weitere Aktionen zur Liste" })
    .click();
  await page.getByRole("menuitem", { name: "Excel-Export" }).click();
  expect((await download).suggestedFilename()).toBe("stellen.xlsx");

  // Löschen
  await page.getByRole("button", { name: "Angezeigte wählen" }).click();
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await confirmDialog(page, "2 Stellen löschen", true);
  await expect(page.getByText("2 Stellen gelöscht.")).toBeVisible();
  await expect(
    page.getByText("Keine Stellen für diese Auswahl."),
  ).toBeVisible();
});

test("IT-Bestand: Lesende ändern nichts, ohne Rolle gibt es den Bereich nicht", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Reader"], "Lisa Lesen");
  await page.goto("/bestand/hardware");
  await expect(
    page.getByRole("heading", { level: 1, name: "Hardware" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Gerät erfassen" }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);

  await loginAs(page, ["Budget.Reader"], "Bea Budget");
  await page.goto("/bestand/hardware");
  await expect(
    page.getByRole("heading", { name: "Seite nicht gefunden" }),
  ).toBeVisible();
  const api = await page.request.get("/api/inventory/hardware");
  expect(api.status()).toBe(403);
});

test("IT-Bestand: Standorte anlegen und Etage öffnen", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  await loginAs(page, ["Bestand.Editor", "Standorte.Admin"], "Bernd Bestand");
  await page.goto("/bestand/standorte");
  await expect(
    page.getByRole("heading", { level: 1, name: "Standorte" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  const tree = page.getByRole("navigation", { name: "Standorte" });
  // Schmal steht der Baum hinter „Standort wechseln“.
  const openTree = async () => {
    const toggle = page.getByRole("button", { name: "Standort wechseln" });
    if (await toggle.isVisible()) {
      await toggle.click();
    }
  };

  // Neue Stadt: ohne Standorte im leeren Zustand, sonst unten im Baum
  const empty = page.getByRole("region", { name: "Noch keine Standorte" });
  const toggle = page.getByRole("button", { name: "Standort wechseln" });
  await expect(empty.or(tree).or(toggle).first()).toBeVisible();
  if (await empty.isVisible()) {
    await empty.getByLabel("Neue Stadt").fill(`Stadt ${stamp}`);
    await empty.getByRole("button", { name: "Anlegen" }).click();
  } else {
    await openTree();
    await tree.locator("summary", { hasText: "Neue Stadt" }).click();
    await tree.getByLabel("Neue Stadt").fill(`Stadt ${stamp}`);
    await tree.getByRole("button", { name: "Anlegen" }).click();
  }
  await tree.getByRole("link", { name: new RegExp(`^Stadt ${stamp}`) }).click();
  await expect(page).toHaveURL(/\/bestand\/standorte\/stadt\/\d+$/);
  // Wieder „Standorte“: öffnet beim zuletzt besuchten Standort
  const cityUrl = page.url();
  await page.goto("/bestand/standorte");
  await expect(page).toHaveURL(cityUrl);

  // Darunter jeweils dort anlegen, wo man gerade ist
  const steps: [string, string][] = [
    ["Neuer Standort", `Haus ${stamp}`],
    ["Neuer Gebäudeabschnitt", `Bauteil ${stamp}`],
  ];
  for (const [label, name] of steps) {
    const level = page.getByRole("main").getByRole("region").first();
    await level.getByLabel(label).fill(name);
    await level.getByRole("button", { name: "Anlegen" }).click();
    await level.getByRole("link", { name, exact: true }).click();
    await expect(
      page.getByRole("heading", { level: 2, name, exact: true }),
    ).toBeVisible();
  }
  await expectNoA11yViolations(page);
  const section = page.getByRole("main").getByRole("region").first();
  await section.getByLabel("Neue Etage").fill(`Etage ${stamp}`);
  await section.getByRole("button", { name: "Anlegen" }).click();
  await expect(page).toHaveURL(/\/bestand\/standorte\/etage\/\d+$/);
  await expect(
    page.getByRole("heading", { level: 2, name: `Etage ${stamp}` }),
  ).toBeVisible();
  await expect(page.getByText("Noch kein Grundriss")).toBeVisible();
  await expect(
    page.getByRole("link", { name: `Bauteil ${stamp}`, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Etage bearbeiten" }).click();
  await expect(
    page.getByText("Grundriss hochladen", { exact: true }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Grundriss quer hochladen und hochkant drehen: Räume drehen mit, gespeichert wird ungedreht
  const floorId = new URL(page.url()).pathname.split("/").pop();
  await page.getByLabel("Grundriss hochladen").setInputFiles({
    name: "grundriss.png",
    mimeType: "image/png",
    buffer: png(200, 100),
  });
  const plan = page.getByRole("group", { name: `Grundriss Etage ${stamp}` });
  await expect(plan).toHaveAttribute("style", /aspect-ratio: 200 \/ 100/);
  await page
    .getByRole("group", { name: "Ausrichtung des Grundrisses" })
    .getByRole("button", { name: "90° nach rechts gedreht" })
    .click();
  await expect(
    page.getByText("Die Ausrichtung des Grundrisses ist gespeichert."),
  ).toBeVisible();
  await expect(plan).toHaveAttribute("style", /aspect-ratio: 100 \/ 200/);
  await expect(plan.locator("img")).toHaveClass(/plan-image-turn-90/);
  const stored = await page.request.get(`/api/inventory/floors/${floorId}`);
  expect(
    ((await stored.json()) as { plan: { rotation: number } }).plan.rotation,
  ).toBe(90);
  await expectNoA11yViolations(page);

  // Breit lässt sich der Baum ausblenden; Ebenen klappen auf und zu.
  // (Schmal, auch am Tablet neben dem Menü, steht der Baum hinter „Standort wechseln“.)
  if (
    !(await page.getByRole("button", { name: "Standort wechseln" }).isVisible())
  ) {
    await tree
      .getByRole("button", { name: `Bauteil ${stamp} zuklappen` })
      .click();
    await expect(
      tree.getByRole("link", { name: new RegExp(`^Etage ${stamp}`) }),
    ).toHaveCount(0);
    // Ansicht: ausführlich mit Kennzahlen, kompakt in einer Zeile
    await expect(
      tree.getByRole("link", { name: new RegExp(`^Bauteil ${stamp}`) }),
    ).toContainText("1 Etage");
    await tree.getByRole("button", { name: "Kompakt" }).click();
    await expect(tree).toHaveAttribute("data-view", "kompakt");
    await expectNoA11yViolations(page);
    await tree.getByRole("button", { name: "Ausführlich" }).click();
    await tree.getByRole("button", { name: "Alles einklappen" }).click();
    await expect(
      tree.getByRole("link", { name: new RegExp(`^Bauteil ${stamp}`) }),
    ).toHaveCount(0);
    await tree.getByRole("button", { name: "Standortbaum ausblenden" }).click();
    await expect(tree).toBeHidden();
    await page.getByRole("button", { name: "Standortbaum einblenden" }).click();
    await expect(tree).toBeVisible();
  }
});

test("IT-Bestand: Grundriss mit Raumnummern und anklickbaren Arbeitsplätzen", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  await loginAs(page, ["Bestand.Editor", "Standorte.Admin"], "Bernd Bestand");
  const send = async <T>(
    method: "post" | "put",
    path: string,
    data: unknown,
  ) => {
    const answer = await page.request[method](`/api/inventory/${path}`, {
      data,
      headers: { Origin: BASE_URL },
    });
    expect(answer.ok(), `${path}: ${answer.status()}`).toBe(true);
    return (await answer.json()) as T;
  };
  interface Named {
    id: number;
    name: string;
  }
  interface Tree {
    cities: (Named & {
      sites: (Named & { sections: Named[] })[];
    })[];
  }
  const cityName = `Planstadt ${stamp}`;
  const cityOf = (tree: Tree) => {
    const city = tree.cities.find((entry) => entry.name === cityName);
    if (!city) {
      throw new Error("Stadt fehlt");
    }
    return city;
  };
  const city = cityOf(await send<Tree>("post", "cities", { name: cityName }));
  const [site] = cityOf(
    await send<Tree>("post", "sites", { name: "Haus", city_id: city.id }),
  ).sites;
  const [section] = cityOf(
    await send<Tree>("post", "sections", { name: "Teil", site_id: site.id }),
  ).sites[0].sections;
  const floor = await send<Named>("post", "floors", {
    name: `Plan ${stamp}`,
    section_id: section.id,
    position: 1,
  });
  let rooms: Named[] = [];
  for (const [name, x] of [
    ["2.01 - Werkstatt", 5],
    ["2.02 - Archiv", 55],
  ] as const) {
    ({ rooms } = await send<{ rooms: Named[] }>(
      "post",
      `floors/${floor.id}/rooms`,
      { name, x, y: 10, w: 40, h: 60 },
    ));
  }
  const workshop = rooms.find((room) => room.name.startsWith("2.01"));
  const place = await send<{ id: number; number: string }>(
    "post",
    "workplaces",
    {
      name: "",
      room_id: workshop?.id,
      position_ids: [],
      shared: false,
      spot_x: 50,
      spot_y: 60,
    },
  );

  await page.goto(`/bestand/standorte/etage/${floor.id}`);
  const plan = page.getByRole("group", { name: `Grundriss Plan ${stamp}` });
  const room = plan.getByRole("button", {
    name: "2.01 - Werkstatt",
    exact: true,
  });
  // Am Raum steht nur die Nummer, der ganze Name bleibt für Screenreader
  await expect(room).toHaveText("2.01");
  await expectNoA11yViolations(page);

  // Nummer und Nutzung trennen: erst ansehen, dann bestätigen
  await page.getByRole("button", { name: "Aufteilung ansehen" }).click();
  const preview = page.getByRole("alertdialog");
  await expect(preview).toContainText("2.01 - Werkstatt");
  await expectNoA11yViolations(page);
  await preview.getByRole("button", { name: "2 Räume ändern" }).click();
  await expect(preview).toBeHidden();
  await expect(
    plan.getByRole("button", { name: "2.01", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Aufteilung ansehen" }),
  ).toHaveCount(0);

  // Arbeitsplätze lassen sich ausblenden, die Wahl bleibt
  const spot = plan.getByRole("button", { name: new RegExp(place.number) });
  const toggle = page.getByRole("checkbox", { name: "Arbeitsplätze" });
  await page.getByRole("button", { name: "Anzeigen", exact: true }).click();
  await expectNoA11yViolations(page);
  await toggle.uncheck();
  await expect(spot).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Anzeigen, 1 aus" }).click();
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(spot).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveCount(0);

  // Raumliste unter dem Grundriss: Zeigen hebt den Raum hervor, ein Klick öffnet seine Angaben
  const list = page.getByRole("group", { name: "Räume dieser Etage" });
  const entry = list.getByRole("button", { name: /^2\.01/ });
  await expect(entry).toContainText("1 frei");
  await expectControlsApart(page);
  const planBox = (await plan.boundingBox())!;
  expect((await list.boundingBox())!.y).toBeGreaterThan(
    planBox.y + planBox.height,
  );
  if (testInfo.project.name === "desktop") {
    await entry.hover();
    await expect(plan.locator(".plan-room-on")).toHaveCount(1);
    await page.setViewportSize({ width: 1920, height: 900 });
  }
  await entry.click();
  const side = page.getByRole("region", { name: "Raum 2.01" });
  await expect(side).toBeInViewport();
  // Aufgeklappt, damit auch die Felder darin geprüft werden
  await side.getByText("Lage mit Zahlen ändern").click();
  await expectNoA11yViolations(page);
  if (testInfo.project.name === "desktop") {
    // Breit bleibt die Liste stehen, die Angaben stehen rechts daneben
    await expect(entry).toHaveAttribute("aria-current", "true");
    expect((await side.boundingBox())!.x).toBeGreaterThan(
      (await list.boundingBox())!.x + (await list.boundingBox())!.width,
    );
    await page.setViewportSize({ width: 1280, height: 720 });
  } else {
    await expect(list).toBeHidden();
  }
  await side.getByRole("button", { name: "Alle Räume" }).click();
  await expect(list).toBeVisible();

  // Mit dem Finger erst das Info-Fenster, mit der Maus direkt der Arbeitsplatz
  if (testInfo.project.name === "desktop") {
    await spot.hover();
    await expect(plan.getByText("Klick öffnet den Arbeitsplatz")).toBeVisible();
    await spot.click();
  } else {
    await spot.tap();
    const open = plan.getByRole("link", { name: "Arbeitsplatz öffnen" });
    await expect(open).toBeVisible();
    await expectNoA11yViolations(page);
    await open.tap();
  }
  await expect(page).toHaveURL(
    new RegExp(`/bestand/arbeitsplaetze/${place.id}$`),
  );

  // Räume einzeichnen: Ecken antippen, Nummer bestätigen, rückgängig, wiederholen
  await page.goto(`/bestand/standorte/etage/${floor.id}`);
  await page.getByRole("button", { name: "Räume bearbeiten" }).click();
  const editor = page.getByRole("dialog", { name: /^Räume bearbeiten/ });
  await expect(editor).toBeVisible();
  await expectNoA11yViolations(page);
  await editor.getByRole("button", { name: "Ecken", exact: true }).click();
  // Schräge Wände
  await editor.getByRole("checkbox", { name: "Rechtwinklig" }).uncheck();
  // Der Grundriss ist mit 12 px Rand eingepasst; ohne Bild gilt 4:3
  const stage = await editor.locator(".plan-stage").boundingBox();
  if (!stage) {
    throw new Error("Zeichenfläche fehlt");
  }
  const scale = Math.min((stage.width - 24) / 100, (stage.height - 24) / 75);
  const tapAt = async (x: number, y: number) => {
    const left = stage.x + stage.width / 2 + (x - 50) * scale;
    const top = stage.y + stage.height / 2 + (y * 0.75 - 37.5) * scale;
    if (testInfo.project.name === "desktop") {
      await page.mouse.click(left, top);
    } else {
      await page.touchscreen.tap(left, top);
    }
  };
  await tapAt(12, 77);
  await tapAt(44, 81);
  await tapAt(40, 97);
  await tapAt(8, 93);
  await editor.getByRole("button", { name: "Raum schließen" }).click();
  await expect(editor.getByLabel(/Nummer oder Name/)).toHaveValue("2.03");
  await expect(
    editor.getByRole("button", { name: "Raum anlegen" }),
  ).toBeInViewport({ ratio: 1 });
  await editor
    .getByRole("group", { name: "Art des Raums" })
    .getByRole("button", { name: "Etagenverteiler" })
    .click();
  // Schon vor dem Anlegen in der Farbe seiner Art
  await expect(editor.locator(".plan-outline-on")).toHaveClass(
    /plan-outline-tech/,
  );
  await expectNoA11yViolations(page);
  await editor.getByRole("button", { name: "Raum anlegen" }).click();
  await expect(editor.getByLabel("Raum", { exact: true })).toHaveValue(/\d+/);
  await expectNoA11yViolations(page);
  const cornersOf = async () => {
    const answer = await page.request.get(`/api/inventory/floors/${floor.id}`);
    const saved = (await answer.json()) as {
      rooms: { name: string; corners: number[][] | null }[];
    };
    return saved.rooms.find((entry) => entry.name === "2.03")?.corners?.length;
  };
  expect(await cornersOf()).toBe(4);
  await editor.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(cornersOf).toBeUndefined();
  await editor.getByRole("button", { name: "Wiederholen" }).click();
  await expect.poll(cornersOf).toBe(4);
  await editor.getByRole("button", { name: "Fertig" }).click();
  await expect(editor).toHaveCount(0);
  const slanted = plan.getByRole("button", {
    name: "2.03, Etagenverteiler",
    exact: true,
  });
  await slanted.click();
  await expect(page).toHaveURL(/\/raum\/\d+/);
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Stelle und Arbeitsplatz anlegen", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  await loginAs(page, ["Bestand.Editor", "Standorte.Admin"], "Bernd Bestand");

  // Abteilung in den Stammdaten
  await page.goto("/bestand/stammdaten");
  await page.getByRole("button", { name: "Abteilungen", exact: true }).click();
  await page.getByLabel("Neue Abteilung").fill(`Abteilung ${stamp}`);
  await page.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(page.getByText(`Abteilung ${stamp}`)).toBeVisible();
  await expectNoA11yViolations(page);

  // Stelle ohne Person
  await page.goto("/bestand/stellen");
  await expect(
    page.getByRole("heading", { level: 1, name: "Stellen" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stelle anlegen" }).click();
  const positionForm = page.getByRole("dialog", { name: "Stelle anlegen" });
  await positionForm
    .getByRole("textbox", { name: "Bezeichnung", exact: true })
    .fill(`Stelle ${stamp}`);
  await pickChoice(positionForm, "Abteilung", `Abteilung ${stamp}`);
  await expectNoA11yViolations(page);
  await positionForm.getByRole("button", { name: "Stelle anlegen" }).click();
  await expect(page).toHaveURL(/\/bestand\/stellen\/\d+$/);
  await expect(
    page.getByRole("heading", { level: 1, name: `Stelle ${stamp}` }),
  ).toBeVisible();
  const positionUrl = new URL(page.url()).pathname;
  await expect(
    page.getByText("Unbesetzt", { exact: false }).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Ein Raum für den Arbeitsplatz (der Raum ist beim Anlegen Pflicht)
  const headers = { Origin: new URL(BASE_URL).origin };
  const post = async (url: string, data: object) => {
    const response = await page.request.post(`/api/inventory/${url}`, {
      data,
      headers,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const cities = await post("cities", { name: `Ort ${stamp}` });
  const city = cities.cities.find(
    (entry: { name: string }) => entry.name === `Ort ${stamp}`,
  );
  const sites = await post("sites", {
    name: `Gebäude ${stamp}`,
    city_id: city.id,
  });
  const site = sites.cities.find(
    (entry: { id: number }) => entry.id === city.id,
  ).sites[0];
  const sections = await post("sections", {
    name: `Teil ${stamp}`,
    site_id: site.id,
  });
  const section = sections.cities.find(
    (entry: { id: number }) => entry.id === city.id,
  ).sites[0].sections[0];
  const floor = await post("floors", {
    name: "EG",
    section_id: section.id,
    position: 0,
  });
  await post(`floors/${floor.id}/rooms`, {
    name: `R ${stamp}`,
    x: 10,
    y: 10,
    w: 30,
    h: 30,
  });

  // Arbeitsplatz mit der Stelle
  await page.goto("/bestand/arbeitsplaetze");
  await expect(
    page.getByRole("heading", { level: 1, name: "Arbeitsplätze" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Arbeitsplatz anlegen" });
  // Ohne Raum geht es nicht
  await form.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  await expect(form.getByRole("alert").first()).toContainText(
    "Wähle einen Raum.",
  );
  await form.getByRole("combobox", { name: "Raum" }).fill(`R ${stamp}`);
  await form
    .getByRole("option", { name: new RegExp(`Raum R ${stamp}`) })
    .click();
  await expect(form.getByText(/keinen Grundriss/)).toBeVisible();
  await form
    .getByRole("combobox", { name: "Stelle hinzufügen" })
    .fill(`Stelle ${stamp}`);
  await form
    .getByRole("option", { name: new RegExp(`Stelle ${stamp}`) })
    .click();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  await expect(page).toHaveURL(/\/bestand\/arbeitsplaetze\/\d+$/);
  await expect(
    page.getByRole("link", { name: new RegExp(`Stelle ${stamp}`) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  await expect(
    page.getByText(/Dem Arbeitsplatz ist noch kein Gerät zugeordnet/),
  ).toBeVisible();

  // Ein freier Monitor lässt sich direkt zuordnen; er steht dann auch bei der Stelle
  const master = await (
    await page.request.get("/api/inventory/master-data")
  ).json();
  const kind = master.kinds.find(
    (entry: { name: string }) => entry.name === "Monitor",
  );
  await post("hardware", {
    kind_id: kind.id,
    name: `Monitor ${stamp}`,
  });
  await page.getByRole("button", { name: "Gerät zuordnen" }).click();
  const assign = page.getByRole("dialog", { name: "Gerät zuordnen" });
  await assign
    .getByRole("combobox", { name: "Freies Gerät" })
    .fill(`Monitor ${stamp}`);
  await assign
    .getByRole("option", { name: new RegExp(`Monitor ${stamp}`) })
    .click();
  await expectNoA11yViolations(page);
  await assign.getByRole("button", { name: "Zuordnen", exact: true }).click();
  await expect(page.getByText(/ist zugeordnet:/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: `Monitor ${stamp}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.goto(positionUrl);
  await expect(page.getByRole("heading", { name: "Geräte (1)" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Steht am Arbeitsplatz/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: `Monitor ${stamp}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Ein zweites Gerät gehört der Stelle selbst
  await post("hardware", { kind_id: kind.id, name: `Zweitgerät ${stamp}` });
  await page.getByRole("button", { name: "Gerät zuordnen" }).click();
  const own = page.getByRole("dialog", { name: "Gerät zuordnen" });
  await own
    .getByRole("combobox", { name: "Freies Gerät" })
    .fill(`Zweitgerät ${stamp}`);
  await own
    .getByRole("option", { name: new RegExp(`Zweitgerät ${stamp}`) })
    .click();
  await expectNoA11yViolations(page);
  await own.getByRole("button", { name: "Zuordnen", exact: true }).click();
  await expect(
    page
      .getByRole("list", { name: "Gehört zur Stelle" })
      .getByRole("link", { name: `Zweitgerät ${stamp}` }),
  ).toBeVisible();

  // Pool-Arbeitsplatz im selben Raum: Zweck Pflicht, keine Stellen
  await page.goto("/bestand/arbeitsplaetze");
  await page.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  const poolForm = page.getByRole("dialog", { name: "Arbeitsplatz anlegen" });
  await poolForm.getByRole("combobox", { name: "Raum" }).fill(`R ${stamp}`);
  await poolForm
    .getByRole("option", { name: new RegExp(`Raum R ${stamp}`) })
    .click();
  await poolForm
    .getByRole("button", { name: "Pool-Arbeitsplatz", exact: true })
    .click();
  await expect(
    poolForm.getByRole("combobox", { name: "Stelle hinzufügen" }),
  ).toHaveCount(0);
  await poolForm.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  await expect(poolForm.getByRole("alert").first()).toContainText(
    "Wähle den Zweck.",
  );
  await pickChoice(poolForm, "Zweck", "Desk-Sharing");
  await pickChoice(poolForm, "Verantwortliche Abteilung", `Abteilung ${stamp}`);
  await expectNoA11yViolations(page);
  await poolForm.getByRole("button", { name: "Arbeitsplatz anlegen" }).click();
  await expect(page).toHaveURL(/\/bestand\/arbeitsplaetze\/\d+$/);
  await expect(
    page.getByText("Pool-Arbeitsplatz", { exact: true }),
  ).toBeVisible();
  const seat = page.locator(".dept-line").filter({ hasText: /^Pool/ });
  await expect(seat).toContainText("Desk-Sharing");
  await expect(page.locator(".head-facts .dept-tag")).toContainText(
    `Abteilung ${stamp}`,
  );
  // Der Pool nennt die Stellen seiner Abteilung
  const users = page.getByRole("region", { name: /Wer ihn nutzen kann \(1\)/ });
  await expect(
    users.getByRole("link", { name: `Stelle ${stamp}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Die Stelle zeigt den Pool ihrer Abteilung als möglichen Arbeitsplatz
  await page.goto(positionUrl);
  const pool = page.getByRole("region", { name: /Pool der Abteilung \(1\)/ });
  await expect(pool.getByText("Desk-Sharing")).toBeVisible();
  await expect(page.getByText("möglich über den Pool")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Vorgänge und Technik ohne NinjaOne", async ({ page }) => {
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/bestand/vorgaenge");
  await expect(
    page.getByRole("heading", { level: 1, name: "Vorgänge" }),
  ).toBeVisible();
  await expect(
    page.getByText(/Der Abgleich mit NinjaOne ist ausgeschaltet/),
  ).toBeVisible();
  // Suche und Filter stehen über der Tabelle; am Handy der Status als Auswahl und die Art
  // unter „Weitere Filter“.
  await expect(
    page.getByRole("combobox", { name: "Suchen", exact: true }),
  ).toBeVisible();
  if (isPhone(page)) {
    await expect(page.getByRole("combobox", { name: "Status" })).toBeVisible();
  } else {
    await expect(page.getByRole("group", { name: "Status" })).toBeVisible();
  }
  await chooseFilter(page, "Art", "Rückgabe prüfen");
  await expect(
    page
      .getByRole("button", {
        name: /^(Weitere Filter 1 geändert|Filter aufheben)$/,
      })
      .first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Verleih ansehen und neuen Verleih öffnen", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/bestand/verleih");
  await expect(
    page.getByRole("heading", { level: 1, name: "Verleih" }),
  ).toBeVisible();
  const wide = (page.viewportSize()?.width ?? 1280) >= 1024;
  await expect(page.getByText("Wähle links einen Verleih.")).toBeVisible({
    visible: wide,
  });
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Neuer Verleih" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Neuer Verleih" }),
  ).toBeVisible();
  await expect(page.getByLabel("Rückgabe bis")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Ausgabe und Rückgabe ansehen, neue Ausgabe öffnen", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/bestand/ausgaben");
  await expect(
    page.getByRole("heading", { level: 1, name: "Ausgabe" }),
  ).toBeVisible();
  const wide = (page.viewportSize()?.width ?? 1280) >= 1024;
  await expect(page.getByText("Wähle links eine Ausgabe.")).toBeVisible({
    visible: wide,
  });
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Neue Ausgabe" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Neue Ausgabe" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Anlegen und Vorbereitung starten" })
    .click();
  await expect(page.getByRole("link", { name: "Person" })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/bestand/rueckgaben");
  await expect(
    page.getByRole("heading", { level: 1, name: "Rückgabe" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Rückgabe starten" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Präfix ändern fragt nach vorhandenen Arbeitsplätzen", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor", "Standorte.Admin"], "Bernd Bestand");
  await page.goto("/bestand/stammdaten");
  // Nur bis zur Vorschau: Umgestellt gälte es für die Arbeitsplätze aller Tests
  const preview = {
    total: 12,
    affected: 12,
    groups: [{ kind: "aendern", count: 12, reason: "" }],
    samples: [1, 2, 3, 4, 5].map((id) => ({
      id,
      title: `2.1${id} · Gebäude A, 2. OG`,
      before: `AP-00${id}`,
      after: `PLATZ-00${id}`,
    })),
    note: "",
    warning: "",
  };
  await page.route("**/arbeitsplatz/renumber/preview", (route) =>
    route.fulfill({ json: preview }),
  );
  await page.getByRole("button", { name: "Nummernkreise" }).click();
  await page.getByLabel("Präfix für Arbeitsplätze").fill("PLATZ-");
  await page
    .getByRole("button", { name: "Präfix speichern", disabled: false })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Präfix für Arbeitsplätze ändern",
  });
  await expect(
    dialog.getByRole("radio", { name: /Nur für neue/ }),
  ).toBeChecked();
  await expectNoA11yViolations(page);
  await dialog.getByText("Auch für vorhandene").click();
  await expect(dialog.getByText("PLATZ-001")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "12 Arbeitsplätze umstellen" }),
  ).toBeEnabled();
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
});

test("IT-Bestand: Stammdaten der Ausgabe pflegen", async ({ page }) => {
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/bestand/stammdaten");
  await page.getByRole("button", { name: "Ausgabe", exact: true }).click();
  const rules = page.getByRole("region", { name: "Nutzungsregeln" });
  const text = `Bitte pfleglich behandeln (${Date.now()}).`;
  await rules.getByLabel("Text").fill(text);
  await rules.getByRole("button", { name: "Nutzungsregeln speichern" }).click();
  await expect(
    page.getByText("Die Nutzungsregeln sind gespeichert."),
  ).toBeVisible();
  const templates = page.getByRole("region", {
    name: /Vorlagen der Checkliste/,
  });
  const label = `Konto anlegen ${Date.now()}`;
  await templates.getByLabel("Punkt").fill(label);
  await templates.getByRole("button", { name: "Punkt hinzufügen" }).click();
  await expect(templates.getByText(label)).toBeVisible();
  await expectNoA11yViolations(page);
  await templates
    .getByRole("listitem")
    .filter({ hasText: label })
    .getByRole("button", { name: "Entfernen" })
    .click();
  await confirmDialog(page, "Entfernen");
  await expect(templates.getByText(label)).toHaveCount(0);
});

test("IT-Bestand: Bestätigung per Link ohne Anmeldung", async ({ page }) => {
  await page.goto(`/bestaetigen/${"x".repeat(43)}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Empfang bestätigen" }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(
    "Wende dich bitte an die IT",
  );
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Vorgang im Prüfblatt entscheiden und weiter zum nächsten", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  // Ohne NinjaOne entstehen keine Vorgänge: Antworten des Servers vorgeben
  const entry = (id: number, title: string) => ({
    id,
    number: `V-00${id}`,
    kind: "neu",
    kind_label: "Neu in NinjaOne",
    status: "neu",
    title,
    created_at: "2026-12-01T08:00:00Z",
    assignee: null,
    assignee_oid: null,
  });
  const detail = (id: number, title: string) => ({
    ...entry(id, title),
    facts: { hostname: `NB-00${id}`, serial: `SN-${id}`, kind: "Notebook" },
    decision: "",
    decision_label: "",
    closed_at: null,
    hardware: null,
    hint: null,
    events: [],
    options: ["lager", "uebergehen"],
  });
  let decided = "";
  await page.route(
    (url) => url.pathname === "/api/inventory/cases",
    (route) =>
      route.fulfill({
        json: {
          cases: [entry(1, "Notebook NB-001"), entry(2, "Notebook NB-002")],
          open: 2,
          total: 2,
          ids: [1, 2],
        },
      }),
  );
  await page.route("**/api/inventory/cases/1", (route) =>
    route.fulfill({ json: detail(1, "Notebook NB-001") }),
  );
  await page.route("**/api/inventory/cases/2", (route) =>
    route.fulfill({ json: detail(2, "Notebook NB-002") }),
  );
  await page.route("**/api/inventory/cases/1/decide", (route) => {
    decided = (route.request().postDataJSON() as { decision: string }).decision;
    return route.fulfill({
      json: {
        ...detail(1, "Notebook NB-001"),
        status: "fertig",
        decision: decided,
        decision_label: "Nicht in den Bestand aufgenommen",
        options: [],
      },
    });
  });
  await page.goto("/bestand/vorgaenge");
  await page
    .getByRole("table", { name: "Vorgänge" })
    .getByRole("row")
    .filter({ hasText: "NB-001" })
    .click();
  const sheet = page.getByRole("dialog", { name: /^Vorgang V-001/ });
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/auswahl=1/);
  await expect(sheet.getByText("1 von 2")).toBeVisible();
  // Nur die Möglichkeiten, die der Server anbietet
  await expect(sheet.getByRole("radio", { name: /^Ins Lager/ })).toBeVisible();
  await expect(
    sheet.getByRole("radio", { name: /^Einer Stelle zuordnen/ }),
  ).toHaveCount(0);
  await expectNoA11yViolations(page);
  await sheet
    .getByRole("radio", { name: /^Nicht in den Bestand aufnehmen/ })
    .check();
  await sheet.getByRole("button", { name: "Nicht aufnehmen" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Nicht aufnehmen" })
    .click();
  await expect(
    page.getByText("V-001 abgeschlossen: Nicht in den Bestand aufgenommen."),
  ).toBeVisible();
  expect(decided).toBe("uebergehen");
  await expect(
    page.getByRole("dialog", { name: /^Vorgang V-002/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(/auswahl=2/);
  await page.goBack();
  await expect(
    page.getByRole("dialog", { name: /^Vorgang V-001/ }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("IT-Bestand: Garantie in der Liste und Lenovo in der Verwaltung", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/bestand/hardware");
  await expect(
    page.getByRole("heading", { level: 1, name: "Hardware" }),
  ).toBeVisible();
  // Ohne Abruf bei Lenovo hat kein Gerät eine Garantie, die bald endet.
  await chooseFilter(page, "Garantie", "endet in 90 Tagen");
  await expect(page.getByText("Keine Geräte für diese Auswahl.")).toBeVisible();
  await expectNoA11yViolations(page);

  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/verwaltung/verbindungen");
  const panel = page.getByRole("region", {
    name: "Lenovo Support-API (IT-Bestand)",
  });
  await expect(panel).toBeVisible();
  await expect(panel.getByText("nicht eingerichtet")).toBeVisible();
  await expect(panel.getByLabel("Client-ID")).toHaveAttribute(
    "type",
    "password",
  );
  await expect(
    panel.getByRole("button", { name: "Verbindung prüfen" }),
  ).toBeDisabled();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Reiter Technik mit Garantie und PSREF, ohne NinjaOne", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const origin = { Origin: new URL(BASE_URL).origin };
  await loginAs(page, ["Bestand.Editor"], "Bernd Bestand");
  await page.goto("/bestand/hardware");
  type Maker = {
    id: number;
    name: string;
    models: { id: number; name: string }[];
  };
  const read = async () =>
    (await (await page.request.get("/api/inventory/master-data")).json()) as {
      kinds: { id: number; name: string }[];
      makers: Maker[];
    };
  let master = await read();
  if (!master.makers.some((maker) => maker.name === "Lenovo")) {
    // Die Profile laufen nacheinander; legt ein anderes den Hersteller an, ist das auch gut.
    await page.request.post("/api/inventory/makers", {
      data: { name: "Lenovo" },
      headers: origin,
    });
    master = await read();
  }
  const lenovo = master.makers.find((maker) => maker.name === "Lenovo");
  expect(lenovo).toBeTruthy();
  const created = await page.request.post(
    `/api/inventory/makers/${lenovo!.id}/models`,
    { data: { name: `Technik ${stamp}` }, headers: origin },
  );
  expect(created.ok(), await created.text()).toBe(true);
  const model = (await created.json()).makers
    .find((maker: Maker) => maker.id === lenovo!.id)
    .models.find(
      (entry: { name: string }) => entry.name === `Technik ${stamp}`,
    );
  const kind = master.kinds.find((entry) => entry.name === "Monitor");
  const response = await page.request.post("/api/inventory/hardware", {
    data: {
      kind_id: kind!.id,
      model_id: model.id,
      name: `Technik ${stamp}`,
      serial: `SN-${stamp}`,
    },
    headers: origin,
  });
  expect(response.ok(), await response.text()).toBe(true);
  const device = await response.json();

  await page.goto(`/bestand/hardware/${device.id}/technik`);
  const garantie = page.getByRole("region", { name: /^Garantie/ });
  await expect(
    garantie.getByText(
      "Für dieses Gerät wurde die Garantie noch nicht abgefragt.",
    ),
  ).toBeVisible();
  await expect(
    garantie.getByRole("button", { name: "Jetzt bei Lenovo abfragen" }),
  ).toBeVisible();
  const technik = page.getByRole("region", { name: "Technik" });
  await expect(
    technik.getByText(/Es ist nicht mit NinjaOne verknüpft/),
  ).toBeVisible();
  // PSREF steht offen unter den technischen Daten, mit Abruf für Bearbeitende
  const psref = technik.getByRole("group", { name: /^Lenovo PSREF/ });
  await expect(psref.getByText(/noch keine Daten aus PSREF/)).toBeVisible();
  await expect(
    psref.getByRole("button", { name: "Bei PSREF abrufen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Personenwechsel verlangt je Gerät eine Entscheidung", async ({
  page,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const headers = { Origin: new URL(BASE_URL).origin };
  await loginAs(
    page,
    ["Bestand.Editor", "Lizenzen.Verwaltung"],
    "Bernd Bestand",
  );
  const person = { oid: crypto.randomUUID(), name: `Pia ${stamp}` };
  const master = await (
    await page.request.get("/api/inventory/master-data")
  ).json();
  const kind = master.kinds.find(
    (entry: { name: string }) => entry.name === "Notebook",
  );
  const places: { id: number; number: string }[] = [];
  for (const name of [`Technik ${stamp}`, `Empfang ${stamp}`]) {
    const response = await page.request.post("/api/inventory/positions", {
      data: { name, person },
      headers,
    });
    expect(response.ok(), await response.text()).toBe(true);
    places.push(await response.json());
  }
  const [place, second] = places;
  for (const name of ["Notebook", "Monitor", "Dock"]) {
    const response = await page.request.post("/api/inventory/hardware", {
      data: {
        kind_id: kind.id,
        name: `${name} ${stamp}`,
        position_id: place.id,
      },
      headers,
    });
    expect(response.ok(), await response.text()).toBe(true);
  }

  // Software-Zugänge brauchen Personen aus Entra, hier deshalb als Beispieldaten
  await page.route("**/api/inventory/exits/leaving/software", (route) =>
    route.fulfill({
      json: [
        {
          person_oid: person.oid,
          person_name: person.name,
          hidden: false,
          software: [
            {
              id: 1,
              name: "Zeiterfassung Plus",
              quota_id: 1,
              quota_name: "Standard",
              follows: false,
            },
          ],
        },
      ],
    }),
  );
  await page.goto(`/bestand/stellen/${place.id}`);
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(page.getByText(/^Geräte von/)).toHaveCount(0);
  await expect(page.getByText("Software-Zugänge prüfen")).toHaveCount(0);
  await page.getByRole("button", { name: /ändern: Pia/ }).click();
  await expect(
    page
      .getByRole("region", { name: "Software-Zugänge" })
      .getByRole("link", { name: /^Zeiterfassung Plus/ }),
  ).toBeVisible();
  const devices = page.getByRole("group", { name: /^Geräte von Pia/ });
  await expect(devices.getByRole("combobox")).toHaveCount(3);
  await expectNoA11yViolations(page);

  // Ohne Wahl lässt sich nicht speichern
  const save = page.getByRole("button", { name: "Änderungen speichern" });
  await save.click();
  await expect(page.getByText("3 Angaben fehlen noch.")).toBeVisible();
  await expect(
    devices.getByText("Wähle, was mit diesem Gerät passiert."),
  ).toHaveCount(3);
  await devices.getByLabel(/^Notebook/).selectOption("zurueck");
  await devices.getByLabel(/^Monitor/).selectOption("bleibt");
  await devices.getByLabel(/^Dock/).selectOption(`mit:${second.id}`);
  await expectNoA11yViolations(page);
  await save.click();
  await expect(save).toHaveCount(0);

  // Rückgabe für die bisherige Person, nur mit dem gewählten Gerät
  const returns = await (
    await page.request.get(
      `/api/inventory/returns?q=${encodeURIComponent(person.name)}`,
    )
  ).json();
  expect(returns.returns).toHaveLength(1);
  await page.goto(`/bestand/rueckgaben/${returns.returns[0].id}`);
  await expect(page.getByText(`Notebook ${stamp}`).first()).toBeVisible();
  await expect(page.getByText(`Monitor ${stamp}`)).toHaveCount(0);

  // Mehrfachbearbeitung in der Lizenzverwaltung fragt genauso
  await page.goto("/m365/lizenzverwaltung/stellen");
  await page.getByLabel("Suchen").fill(`Empfang ${stamp}`);
  await page
    .getByRole("checkbox", { name: `Empfang ${stamp} auswählen` })
    .check();
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const edit = page.getByRole("dialog", { name: /Stellen? bearbeiten$/ });
  await edit.getByLabel("Feld").selectOption("person_clear");
  await expect(edit.getByLabel(/^Dock/)).toBeVisible();
  // Ohne Entscheidung keine Vorschau und kein Speichern
  await expect(
    edit.getByRole("button", { name: "ändern", exact: true }),
  ).toBeDisabled();
  await edit.getByLabel(/^Dock/).selectOption("zurueck");
  await edit.getByRole("button", { name: "1 Stelle ändern" }).click();
  await expect(page.getByText("1 Stelle geändert.")).toBeVisible();
});
