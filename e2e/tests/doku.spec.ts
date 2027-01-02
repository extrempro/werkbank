import { readFile } from "node:fs/promises";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type WebSocketRoute,
  type Page,
} from "@playwright/test";
import {
  BASE_URL,
  expectControlsApart,
  expectNoA11yViolations,
  isPhone,
  loginAs,
  personId,
  pickChoice,
} from "./helpers";
import { cleanUp, ownRoom, postDevice, postOwned } from "./raeume";

// Dokumentation (Phase D1): Arbeitsbereich, Seite anlegen und schreiben (automatisch gespeichert),
// Bausteine, Versionen, eigene Rechte, Sperren, Papierkorb und Verwaltung.

const HEADERS = { Origin: new URL(BASE_URL).origin };

async function apiAs(
  browser: Browser,
  roles: string[],
  name: string,
): Promise<APIRequestContext> {
  const context = await browser.newContext({ baseURL: BASE_URL });
  const response = await context.request.post("/auth/test-login", {
    data: { oid: personId(name), name, roles },
    headers: HEADERS,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  return context.request;
}

interface Setup {
  space: string;
  spaceId: number;
  editor: string;
  reader: string;
  admin: string;
}

async function setup(browser: Browser, stamp: string): Promise<Setup> {
  const s = {
    space: `Doku ${stamp}`,
    editor: `Ina ${stamp}`,
    reader: `Lea ${stamp}`,
    admin: `Ada ${stamp}`,
  };
  const admin = await apiAs(browser, ["Doku.Admin"], s.admin);
  const created = await admin.post("/api/doku/admin/spaces", {
    data: {
      name: s.space,
      description: "Testbereich",
      archived: false,
      members: [
        { oid: `test:${personId(s.editor)}`, name: s.editor, role: "manage" },
        { oid: `test:${personId(s.reader)}`, name: s.reader, role: "read" },
      ],
    },
    headers: HEADERS,
  });
  expect(created.status()).toBe(201);
  return { ...s, spaceId: ((await created.json()) as { id: number }).id };
}

/** Am Handy steht der Seitenbaum hinter „Seiten“. */
async function tree(page: Page) {
  const phone = page.getByRole("button", { name: "Seiten", exact: true });
  if (await phone.isVisible()) {
    await phone.click();
    return page.getByRole("dialog", { name: "Seiten" });
  }
  return page.getByRole("navigation", { name: "Seiten: Dokumentation" });
}

/** „Seite und Versionen“ aufklappen (Versionen, Verschieben, Papierkorb). */
async function openPageMore(page: Page) {
  const more = page.locator("details.doku-page-more");
  if ((await more.getAttribute("open")) === null) {
    await more.locator("summary").click();
  }
}

/**
 * Nach der Wahl eines Bausteins setzt der Editor die Schreibmarke erst mit dem nächsten Bild
 * (requestAnimationFrame). Bis dahin Getipptes ginge verloren; so schnell tippt nur der Test.
 */
async function writing(page: Page) {
  await expect(
    page.getByRole("textbox", { name: "Inhalt der Seite" }),
  ).toBeFocused();
}

test("Doku: Seite anlegen, schreiben, Versionen, Rechte, Sperren und Papierkorb", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);

  // Die Live-Verbindung läuft über eine Weiche, damit der Test sie trennen kann
  const live: { socket: WebSocketRoute | null; blocked: boolean } = {
    socket: null,
    blocked: false,
  };
  await page.routeWebSocket(/\/api\/doku\/live/, (ws) => {
    if (live.blocked) {
      void ws.close({ code: 4000, reason: "Test: Verbindung weg" });
      return;
    }
    ws.connectToServer();
    live.socket = ws;
  });

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto("/doku");
  await expect(
    page.getByRole("heading", { level: 3, name: s.space }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Neue Seite
  await page
    .getByRole("main")
    .getByRole("button", { name: "Neue Seite" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await dialog.getByLabel("Titel").fill(`Drucker ${stamp}`);
  await pickChoice(dialog, "Arbeitsbereich", s.space);
  await dialog.getByRole("button", { name: "Seite anlegen" }).click();
  await expect(page).toHaveURL(/\/doku\/seite\/[0-9a-f-]{36}$/);
  const pageUrl = page.url();
  const pageId = pageUrl.split("/").pop() ?? "";

  // Schreiben: live verbunden, wird automatisch gespeichert
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible({
    timeout: 10_000,
  });
  const content = page.getByRole("textbox", { name: "Inhalt der Seite" });
  await content.click();
  await content.pressSequentially("Toner liegt im Lager.");
  // Baustein über „/“
  await content.press("End");
  await content.press("Enter");
  await content.press("/");
  const blocks = page.getByRole("combobox", { name: "Baustein suchen" });
  await blocks.fill("Aufgaben");
  await blocks.press("Enter");
  await content.pressSequentially("Toner bestellen");
  await expect(content.getByRole("checkbox")).toHaveCount(1);

  // Reißt die Verbindung ab, bleibt der Editor stehen (kein Neuaufbau, die Seite springt nicht);
  // was du dabei schreibst, wird nach dem Wiederverbinden nachgereicht
  const editorBefore = await content.elementHandle();
  live.blocked = true;
  await live.socket?.close({ code: 4000, reason: "Test: Verbindung weg" });
  await expect(
    page.getByText("Verbindung unterbrochen – Änderungen werden nachgereicht"),
  ).toBeVisible({ timeout: 10_000 });
  await expect(content).toBeVisible();
  await content.press("End");
  await content.pressSequentially(" offline");
  live.blocked = false;
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible({ timeout: 15_000 });
  // Derselbe Editor wie vorher, nicht neu aufgebaut
  expect(
    await page.evaluate(
      (before) =>
        before === document.querySelector('[aria-label="Inhalt der Seite"]'),
      editorBefore,
    ),
  ).toBe(true);
  await expect(content).toContainText("Toner bestellen offline");
  // Der Server speichert kurz nach der letzten Änderung
  await expect
    .poll(
      async () =>
        JSON.stringify(
          (
            (await (
              await page.request.get(`/api/doku/pages/${pageId}`)
            ).json()) as {
              content: unknown;
            }
          ).content,
        ),
      { timeout: 10_000 },
    )
    .toContain("Toner bestellen");
  await expectNoA11yViolations(page);

  // Im Seitenbaum
  const menu = await tree(page);
  await expect(
    menu.getByRole("link", { name: `Drucker ${stamp}` }),
  ).toBeVisible();
  if ((await menu.getAttribute("role")) === "dialog") {
    await menu.getByRole("button", { name: "Schließen" }).click();
  }

  // Version benennen und ansehen
  await openPageMore(page);
  await page.getByRole("button", { name: "Aktuellen Stand benennen" }).click();
  await page.getByLabel("Name der Version").fill("Freigegeben");
  await page.getByRole("button", { name: "Benennen" }).click();
  await expect(
    page.getByText("Der Stand wurde als Version gespeichert."),
  ).toBeVisible();
  await page.getByRole("button", { name: /Freigegeben/ }).click();
  await expect(page.getByText("Du siehst eine ältere Version:")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Inhalt der Seite" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Zur aktuellen Fassung" }).click();

  // Eigene Rechte: Lea bekommt keinen Zugriff
  const reader = await apiAs(browser, ["Doku.Nutzer"], s.reader);
  expect((await reader.get(`/api/doku/pages/${pageId}`)).status()).toBe(200);
  await page.getByRole("button", { name: "Rechte und Teilen" }).click();
  const rights = page.getByRole("dialog", { name: "Rechte und Teilen" });
  await rights.getByRole("radio", { name: /Eigene Rechte/ }).check();
  await rights
    .getByLabel(`Recht für ${s.reader}`)
    .selectOption({ label: "Kein Zugriff" });
  await expectNoA11yViolations(page);
  await rights.getByRole("button", { name: "Rechte speichern" }).click();
  await expect(page.getByText("Die Rechte wurden gespeichert.")).toBeVisible();
  expect((await reader.get(`/api/doku/pages/${pageId}`)).status()).toBe(404);

  // Sperren und entsperren
  await page.getByRole("button", { name: "Sperren" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Sperren" })
    .click();
  await expect(page.getByText(/Gesperrt von/)).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Inhalt der Seite" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Entsperren" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Entsperren" })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Inhalt der Seite" }),
  ).toBeVisible();

  // Papierkorb (am Handy liegt der Knopf ganz unten: in die Mitte holen)
  // Die Rückmeldung pausiert, solange die Maus darüber steht
  await page.mouse.move(5, 5);
  await expect(page.getByText("Die Seite ist entsperrt.")).toBeHidden({
    timeout: 15_000,
  });
  await openPageMore(page);
  const trash = page.getByRole("button", { name: "In den Papierkorb" });
  await trash.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  await trash.click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "In den Papierkorb" })
    .click();
  await expect(page).toHaveURL(/\/doku$/);

  // Verwaltung: Papierkorb und eigene Rechte
  await loginAs(page, ["Doku.Admin"], s.admin);
  await page.goto("/doku/verwaltung/papierkorb");
  const row = page.getByRole("row", { name: new RegExp(`Drucker ${stamp}`) });
  await expect(row).toBeVisible();
  await expectNoA11yViolations(page);
  await row.getByRole("button", { name: /Wiederherstellen/ }).click();
  await expect(
    page.getByText("Die Seite wurde wiederhergestellt."),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Seiten mit eigenen Rechten" }).click();
  await expect(
    page.getByRole("row", { name: new RegExp(`Drucker ${stamp}`) }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Arbeitsbereiche" }).click();
  await expect(
    page.getByRole("row", { name: new RegExp(s.space) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Doku: ohne Rolle kein Zugriff, Lesen ohne Bearbeiten", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, parent_id: null, title: `Anleitung ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;

  const nobody = await apiAs(browser, ["Tools.User"], `Nora ${stamp}`);
  expect((await nobody.get("/api/doku/tree")).status()).toBe(403);

  await loginAs(page, ["Doku.Nutzer"], s.reader);
  await page.goto(`/doku/seite/${id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Anleitung ${stamp}` }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Inhalt der Seite" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sperren" })).toHaveCount(0);
  await expectNoA11yViolations(page);
});

test("Doku: zwei Personen schreiben gleichzeitig, Lesen sieht live mit", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, parent_id: null, title: `Gemeinsam ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;
  const admin = await apiAs(browser, ["Doku.Admin"], s.admin);
  const second = `Max ${stamp}`;
  await admin.put(`/api/doku/admin/spaces/${s.spaceId}`, {
    data: {
      name: s.space,
      description: "",
      archived: false,
      members: [
        { oid: `test:${personId(s.editor)}`, name: s.editor, role: "manage" },
        { oid: `test:${personId(second)}`, name: second, role: "edit" },
        { oid: `test:${personId(s.reader)}`, name: s.reader, role: "read" },
      ],
    },
    headers: HEADERS,
  });

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const otherContext = await browser.newContext({ baseURL: BASE_URL });
  const other = await otherContext.newPage();
  await loginAs(other, ["Doku.Nutzer"], second);
  await other.goto(`/doku/seite/${id}`);
  const readerContext = await browser.newContext({ baseURL: BASE_URL });
  const reader = await readerContext.newPage();
  await loginAs(reader, ["Doku.Nutzer"], s.reader);
  await reader.goto(`/doku/seite/${id}`);

  const mine = page.getByRole("textbox", { name: "Inhalt der Seite" });
  const theirs = other.getByRole("textbox", { name: "Inhalt der Seite" });
  await mine.click();
  await mine.pressSequentially("Von Ina.");
  await expect(theirs).toContainText("Von Ina.");
  await theirs.click();
  await theirs.press("End");
  await theirs.pressSequentially(" Von Max.");
  await expect(mine).toContainText("Von Max.");
  // Lesen: sieht beides, ohne Eingabefeld
  const view = reader.getByRole("document", { name: "Inhalt der Seite" });
  await expect(view).toContainText("Von Ina.");
  await expect(view).toContainText("Von Max.");
  // Anwesenheit
  await expect(
    page.getByRole("list", { name: "Gerade auf der Seite" }).getByText(second),
  ).toBeAttached();
  await expectNoA11yViolations(page);
  await otherContext.close();
  await readerContext.close();
});

test("Doku D3: Verweis, Live-Baustein, Kommentar mit Erwähnung und Rückverweis", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  // Erwähnen lassen sich Personen, die die Werkbank kennt (schon einmal angemeldet)
  await apiAs(browser, ["Doku.Nutzer"], s.reader);
  const projects = await apiAs(browser, ["Projekte.Editor"], `Pia ${stamp}`);
  const projectName = `Druckerumstellung ${stamp}`;
  const created = await projects.post("/api/projects", {
    data: { name: projectName },
    headers: HEADERS,
  });
  expect(created.status()).toBe(201);
  const projectId = ((await created.json()) as { id: number }).id;
  // Neue Projekte sehen nur Mitglieder: für alle mit Recht auf IT-Projekte öffnen
  const opened = await projects.put(`/api/projects/${projectId}/team`, {
    data: {
      members_only: false,
      modules: ["budget", "jour_fixe", "aufgaben", "nachweise", "links"],
      members: [],
    },
    headers: HEADERS,
  });
  expect(opened.status()).toBe(200);

  const editor = await apiAs(
    browser,
    ["Doku.Nutzer", "Projekte.Reader"],
    s.editor,
  );
  const made = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Umstellung ${stamp}` },
    headers: HEADERS,
  });
  const pageId = ((await made.json()) as { id: string }).id;

  await loginAs(page, ["Doku.Nutzer", "Projekte.Reader"], s.editor);
  await page.goto(`/doku/seite/${pageId}`);
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible({ timeout: 10_000 });
  const content = page.getByRole("textbox", { name: "Inhalt der Seite" });
  await content.click();
  await content.pressSequentially("Toner bis Freitag bestellen.");
  await content.press("Enter");
  await content.pressSequentially("Projekt: ");

  // Verweis auf das Projekt
  await page
    .getByRole("button", { name: "Verweis auf Ticket, Gerät, Projekt …" })
    .click();
  const picker = page.getByRole("dialog", { name: "Verweis einfügen" });
  await pickChoice(picker, "Art", "IT-Projekt");
  await picker.getByRole("combobox", { name: "Suchen" }).fill(projectName);
  await picker.getByRole("option", { name: new RegExp(projectName) }).click();
  await expect(
    content.getByRole("link", { name: new RegExp(projectName) }),
  ).toBeVisible();

  // Live-Baustein „Projektstand“ über „/“ in einer neuen Zeile
  await content.press("End");
  await content.press("Enter");
  await content.press("/");
  const blocks = page.getByRole("combobox", { name: "Baustein suchen" });
  await blocks.fill("Live");
  await blocks.press("Enter");
  const form = page.getByRole("form", { name: "Live-Baustein einfügen" });
  await form.getByRole("radio", { name: "Projektstand" }).check();
  await pickChoice(form, "Projekt", projectName);
  await form.getByRole("button", { name: "Einfügen" }).click();
  await expect(
    page.getByRole("region", { name: "Live-Baustein: Projektstand" }),
  ).toContainText("0 von 0 Aufgaben erledigt");

  // Kommentar an einer Textstelle mit Erwähnung
  await page.getByText("Toner bis Freitag bestellen.").click();
  await content.press("Home");
  await content.press("Shift+End");
  const narrow = await page
    .getByRole("button", { name: /^Inhalt und Kommentare · / })
    .isVisible();
  if (narrow) {
    await page
      .getByRole("button", { name: /^Inhalt und Kommentare · / })
      .click();
  }
  const panel = page.getByRole("region", { name: /^Kommentare/ });
  await panel.getByRole("button", { name: "Kommentieren" }).click();
  const field = panel.getByLabel("Neuer Kommentar");
  await field.fill(`Bitte prüfen @${s.reader.slice(0, 3)}`);
  await panel.getByRole("button", { name: s.reader }).click();
  await expect(field).toHaveValue(`Bitte prüfen @${s.reader} `);
  await panel.getByRole("button", { name: "Kommentar speichern" }).click();
  await expect(page.getByText("Der Kommentar ist gespeichert.")).toBeVisible();
  await expect(panel.getByText("Offen · 1")).toBeVisible();
  await expectNoA11yViolations(page);
  const threads = (await (
    await page.request.get(`/api/doku/pages/${pageId}/threads`)
  ).json()) as { comments: { mentions: string[] }[] }[];
  expect(threads[0]?.comments[0]?.mentions).toEqual([
    `test:${personId(s.reader)}`,
  ]);

  // Umgekehrt: Das Projekt zeigt die Seite unter „In der Dokumentation“
  await page.goto(`/projekte/${projectId}`);
  const backlinks = page.getByRole("region", { name: /In der Dokumentation/ });
  await expect(
    backlinks.getByRole("link", { name: `Umstellung ${stamp}` }),
  ).toBeVisible();

  // Wer lesen darf, antwortet; ohne Projektrechte steht beim Verweis „Kein Zugriff“
  await loginAs(page, ["Doku.Nutzer"], s.reader);
  await page.goto(`/doku/seite/${pageId}`);
  await expect(page.getByText("Kein Zugriff").first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByRole("region", { name: "Live-Baustein: Projektstand" }),
  ).toContainText("keine Rechte");
  if (narrow) {
    await page
      .getByRole("button", { name: /^Inhalt und Kommentare · / })
      .click();
  }
  const readerPanel = page.getByRole("region", { name: /^Kommentare/ });
  await readerPanel.getByRole("button", { name: "Antworten" }).click();
  await readerPanel.getByLabel("Antwort").fill("Erledigt, danke.");
  await readerPanel
    .getByRole("button", { name: "Antworten", exact: true })
    .click();
  await expect(readerPanel.getByText("Erledigt, danke.")).toBeVisible();
  await readerPanel
    .getByRole("button", { name: "Erledigt", exact: true })
    .click();
  await expect(readerPanel.getByText("Offen · 0")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Doku: Seite verschieben, Unterseiten wandern mit", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const make = async (title: string, parent: string | null = null) => {
    const response = await editor.post("/api/doku/pages", {
      data: { space_id: s.spaceId, title, parent_id: parent },
      headers: HEADERS,
    });
    expect(response.status()).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };
  await make(`Netzwerk ${stamp}`);
  const printer = await make(`Drucker ${stamp}`);
  await make(`Toner ${stamp}`, printer);

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${printer}`);
  await openPageMore(page);
  await page.getByRole("button", { name: "Verschieben" }).click();
  const dialog = page.getByRole("dialog", { name: /verschieben$/ });
  const place = dialog.getByRole("combobox", { name: /Neuer Platz/ });
  // Die Seite selbst und ihre Unterseite stehen nicht zur Wahl
  await expect(place.getByRole("option", { name: /Toner/ })).toHaveCount(0);
  await place.selectOption({ label: `Unter: Netzwerk ${stamp}` });
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Verschieben" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: `„Drucker ${stamp}“ verschoben.` }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: `Netzwerk ${stamp}` }).first(),
  ).toBeVisible();
  // Die Unterseite hängt weiter unter „Drucker“
  const child = await editor.get(`/api/doku/pages/${printer}`);
  expect(
    ((await child.json()) as { parent_id: string | null }).parent_id,
  ).not.toBeNull();
});

test("Doku: Seiten ordnen, ziehen und Rückgängig, Rückfrage bei anderen Rechten", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const make = async (title: string, parent: string | null = null) => {
    const response = await editor.post("/api/doku/pages", {
      data: { space_id: s.spaceId, title, parent_id: parent },
      headers: HEADERS,
    });
    expect(response.status()).toBe(201);
    return ((await response.json()) as { id: string }).id;
  };
  const network = await make("Netzwerk");
  const printer = await make("Drucker");
  const toner = await make("Toner", printer);
  const closed = await make("Notfall");
  const rights = await editor.put(`/api/doku/pages/${closed}/rights`, {
    data: {
      own_rights: true,
      entries: [
        {
          oid: `test:${personId(s.reader)}`,
          name: s.reader,
          role: "none",
        },
      ],
    },
    headers: HEADERS,
  });
  expect(rights.status()).toBe(200);
  const parentOf = async (id: string) =>
    (
      (await (await editor.get(`/api/doku/pages/${id}`)).json()) as {
        parent_id: string | null;
      }
    ).parent_id;

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${printer}`);
  await expect(page.locator(".doku-content")).toBeVisible();
  const menu = await tree(page);
  await expect(menu.getByRole("button", { name: /verschieben$/ })).toHaveCount(
    0,
  );
  await menu.getByRole("button", { name: "Seiten ordnen" }).click();
  await expect(menu.getByRole("button", { name: "Fertig" })).toBeFocused();
  await expectNoA11yViolations(page);

  // Ziehen: am PC an der Zeile, sonst mit dem Finger am Griff
  const touch = testInfo.project.name !== "desktop";
  const row = (id: string) => menu.locator(`[data-doku-zeile="${id}"]`);
  const label = page.locator(".doku-drag-label");
  const drag = async (id: string, onto: string, text: string) => {
    const start = touch
      ? row(id).getByRole("button", { name: /verschieben$/ })
      : row(id).locator(".doku-tree-title");
    const a = (await start.boundingBox())!;
    const b = (await row(onto).boundingBox())!;
    const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
    const to = { x: from.x, y: b.y + b.height / 2 };
    if (!touch) {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 5 });
      await expect(label).toContainText(text);
      return () => page.mouse.up();
    }
    const client = await page.context().newCDPSession(page);
    const send = (
      type: "touchStart" | "touchMove" | "touchEnd",
      at?: typeof to,
    ) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at ? [at] : [],
      });
    await send("touchStart", from);
    for (const part of [0.3, 0.6, 1]) {
      await send("touchMove", {
        x: to.x,
        y: from.y + (to.y - from.y) * part,
      });
    }
    await expect(label).toContainText(text);
    return () => send("touchEnd");
  };

  let drop = await drag(printer, network, "Unter „Netzwerk“, am Ende");
  await drop();
  const done = page
    .getByRole("status")
    .filter({ hasText: "„Drucker“ verschoben. Unter „Netzwerk“, am Ende." });
  await expect(done).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/doku/seite/${printer}`));
  expect(await parentOf(printer)).toBe(network);
  expect(await parentOf(toner)).toBe(printer);
  // Die offene Seite zeigt den neuen Weg
  await expect(
    page.locator('nav[aria-label="Pfad"]').getByText("Netzwerk"),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  // In der Meldung; die Werkzeugleiste des Editors hat einen eigenen Knopf dieses Namens
  await done.getByRole("button", { name: "Rückgängig" }).click();
  const back = page
    .getByRole("status")
    .filter({ hasText: "wieder am alten Platz" });
  await expect(back).toBeVisible();
  expect(await parentOf(printer)).toBeNull();
  // Am Handy kann die Meldung über dem Griff stehen
  await back.getByRole("button", { name: "Meldung schließen" }).click();

  // Andere Rechte am neuen Platz: Rückfrage mit den Personen, bisherige Rechte behalten
  drop = await drag(printer, closed, "Unter „Notfall“, am Ende");
  await drop();
  const ask = page.getByRole("dialog", {
    name: "Am neuen Platz gelten andere Rechte",
  });
  await expect(ask.getByText("Sehen die Seite nicht mehr")).toBeVisible();
  await expect(ask.getByText(s.reader)).toBeVisible();
  await expect(ask.getByText("und 1 Unterseite")).toBeVisible();
  await expectNoA11yViolations(page);
  await ask.getByRole("radio", { name: /Bisherige Rechte behalten/ }).check();
  await ask.getByRole("button", { name: "Verschieben" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Unter „Notfall“" }),
  ).toBeVisible();
  const reader = await apiAs(browser, ["Doku.Nutzer"], s.reader);
  expect((await reader.get(`/api/doku/pages/${toner}`)).status()).toBe(200);
  expect((await reader.get(`/api/doku/pages/${closed}`)).status()).toBe(404);

  // Mit Esc abbrechen, danach das Ordnen beenden
  if (!touch) {
    drop = await drag(network, closed, "Unter „Notfall“, am Ende");
    await page.keyboard.press("Escape");
    await drop();
    await expect(label).toHaveCount(0);
    expect(await parentOf(network)).toBeNull();
  }
  await menu.getByRole("button", { name: "Fertig" }).click();
  await expect(
    menu.getByRole("button", { name: "Seiten ordnen" }),
  ).toBeFocused();
  await expect(menu.getByRole("link", { name: "Netzwerk" })).toBeVisible();
});

test("Doku: Baustein-Menü erscheint an der Schreibmarke, die Seite springt nicht", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Lang ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;
  const paragraphs = Array.from({ length: 40 }, (_, index) => ({
    type: "paragraph",
    content: [{ type: "text", text: `Absatz ${index + 1}` }],
  }));
  const saved = await editor.put(`/api/doku/pages/${id}`, {
    data: {
      title: `Lang ${stamp}`,
      revision: 1,
      content: { type: "doc", content: [...paragraphs, { type: "paragraph" }] },
    },
    headers: HEADERS,
  });
  expect(saved.status()).toBe(200);

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await expect(content.getByText("Absatz 40")).toBeVisible();
  const last = content.locator("p").last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(200);

  await page.keyboard.press("/");
  const search = page.getByRole("combobox", { name: "Baustein suchen" });
  await expect(search).toBeFocused();
  // Das Menü steht an der Zeile (darunter oder, wenn unten kein Platz ist, darüber), nicht
  // oben über dem Text, und die Seite bleibt stehen.
  const menu = page.locator(".doku-popover");
  await expect(menu).toBeInViewport({ ratio: 0.95 });
  await expect(last).toBeInViewport();
  const lineBox = (await last.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  const gapBelow = menuBox.y - (lineBox.y + lineBox.height);
  const gapAbove = lineBox.y - (menuBox.y + menuBox.height);
  expect(Math.min(Math.abs(gapBelow), Math.abs(gapAbove))).toBeLessThan(20);
  expect(
    Math.abs((await page.evaluate(() => window.scrollY)) - before),
  ).toBeLessThan(5);
  await expectNoA11yViolations(page);

  await search.fill("Überschrift 2");
  await page.keyboard.press("Enter");
  await writing(page);
  await page.keyboard.type(`Neu ${stamp}`);
  const heading = content.getByRole("heading", {
    level: 2,
    name: `Neu ${stamp}`,
  });
  await expect(heading).toBeVisible();
  // Die Überschrift steht hinter „Absatz 40“, nicht oben auf der Seite
  const after = await content.evaluate((node, title) => {
    const blocks = [...node.querySelectorAll("p, h2")];
    const last = blocks.findIndex((el) => el.textContent === "Absatz 40");
    const added = blocks.findIndex((el) => el.textContent === title);
    return added > last;
  }, `Neu ${stamp}`);
  expect(after).toBe(true);
  await expect(heading).toBeInViewport();
});

test("Doku: Tabelle in gewählter Größe einfügen und bearbeiten", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Tabelle ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: "Baustein suchen" }).fill("Tabelle");
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Tabelle einfügen" });
  await expect(picker).toBeVisible();
  await expectNoA11yViolations(page);
  await picker.getByRole("button", { name: "2 Zeilen × 3 Spalten" }).click();
  await expect(content.locator("tr")).toHaveCount(2);
  await expect(content.locator("tr").first().locator("th")).toHaveCount(3);
  await page.keyboard.type("Name");

  const tools = page.getByRole("toolbar", { name: "Tabelle" });
  await expect(tools).toBeVisible();
  if (isPhone(page)) {
    await tools.getByRole("button", { name: "Zeile +" }).click();
    await expect(content.locator("tr")).toHaveCount(3);
    await tools.getByRole("button", { name: "Mehr …" }).click();
    const sheet = page.getByRole("dialog", { name: /Tabelle bearbeiten/ });
    await expect(sheet).toBeVisible();
    await expectNoA11yViolations(page);
    await sheet.getByRole("button", { name: "Spalte rechts einfügen" }).click();
    await expect(sheet).toBeHidden();
    await expect(content.locator("tr").first().locator("th")).toHaveCount(4);
  } else {
    await tools.getByRole("button", { name: "Zeile", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "Zeile darunter einfügen" })
      .click();
    await expect(content.locator("tr")).toHaveCount(3);
    await page.getByRole("button", { name: "Zeile hinzufügen" }).click();
    await expect(content.locator("tr")).toHaveCount(4);
    await page
      .getByRole("button", { name: "Spalte am Ende hinzufügen" })
      .click();
    await expect(content.locator("tr").first().locator("th")).toHaveCount(4);
    await expect(content.locator(".doku-cell-active")).toHaveCount(1);
    await expectNoA11yViolations(page);
  }
  await expect(content.getByText("Name")).toBeVisible();
});

/** Tabelle für Sortieren und Breite, erste Zeile ist Kopfzeile */
const DEVICES = [
  ["Gerät", "Ports", "Geprüft am"],
  ["Switch 10", "24", "03.11.2026"],
  ["Switch 9", "48", "21.01.2026"],
  ["Drucker", "2", "02.12.2025"],
];

test("Doku: Tabelle sortieren, Spaltenbreite ziehen und lesen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Geräte ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: "Baustein suchen" }).fill("Tabelle");
  await page.keyboard.press("Enter");
  await page
    .getByRole("dialog", { name: "Tabelle einfügen" })
    .getByRole("button", { name: "4 Zeilen × 3 Spalten" })
    .click();
  await writing(page);
  const cells = DEVICES.flat();
  for (const [index, text] of cells.entries()) {
    await page.keyboard.type(text);
    if (index < cells.length - 1) await page.keyboard.press("Tab");
  }
  const names = content.locator("tr > :first-child");
  await expect(names).toHaveText(["Gerät", "Switch 10", "Switch 9", "Drucker"]);

  // Die untere Linie liegt am Rahmen und wird nicht mehr abgeschnitten
  const frame = content.locator(".tableWrapper");
  await expect(frame).toHaveCSS("border-bottom-style", "solid");

  // Sortieren ordnet die Zeilen für alle um
  await content
    .getByRole("button", { name: /Spalte „Geprüft am“: sortieren/ })
    .click();
  await expect(
    page.getByRole("menuitem", { name: "Aufsteigend sortieren" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("menuitem", { name: "Aufsteigend sortieren" }).click();
  await expect(names).toHaveText(["Gerät", "Drucker", "Switch 9", "Switch 10"]);

  // Breite: mit den Pfeiltasten, am Computer auch durch Ziehen
  const handle = content.getByRole("separator", {
    name: "Breite der Spalte „Gerät“",
  });
  const width = async () => Number(await handle.getAttribute("aria-valuenow"));
  const start = await width();
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBe(start + 10);
  if (!isPhone(page)) {
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    if (!box) throw new Error("Griff nicht sichtbar");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(width).toBe(start + 50);
    // Weiter als das längste Wort lässt sich eine Spalte nicht zusammenschieben
    const line = await content.getByText("Drucker").boundingBox();
    await page.mouse.move(x + 40, y);
    await page.mouse.down();
    await page.mouse.move(x - 400, y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(width).toBeLessThan(start);
    const word = await content.getByText("Drucker").boundingBox();
    expect(word?.height).toBe(line?.height);
  }
  await expectNoA11yViolations(page);
  const saved = await width();
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible();
  await page.reload();
  await expect.poll(width).toBe(saved);

  // Lesen: sortiert nur die eigene Ansicht
  await editor.post(`/api/doku/pages/${id}/lock`, { headers: HEADERS });
  await page.reload();
  await content
    .getByRole("button", { name: "Spalte „Ports“ aufsteigend sortieren" })
    .click();
  await expect(names).toHaveText(["Gerät", "Drucker", "Switch 10", "Switch 9"]);
  await expect(
    content.getByRole("columnheader", { name: "Ports" }),
  ).toHaveAttribute("aria-sort", "ascending");
  await expectNoA11yViolations(page);
  await content.getByRole("button", { name: "Reihenfolge der Seite" }).click();
  await expect(names).toHaveText(["Gerät", "Drucker", "Switch 9", "Switch 10"]);
});

test("Doku: Leiste und Kopfzeile bleiben auf langen Seiten bei der Tabelle", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Lange Tabelle ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;
  const row = (type: string, texts: string[]) => ({
    type: "tableRow",
    content: texts.map((text) => ({
      type,
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    })),
  });
  const text = Array.from({ length: 20 }, (_, index) => ({
    type: "paragraph",
    content: [{ type: "text", text: `Absatz ${index + 1}` }],
  }));
  const devices = Array.from({ length: 40 }, (_, index) =>
    row("tableCell", [`Switch ${index + 1}`, `${index + 8}`]),
  );
  const saved = await editor.put(`/api/doku/pages/${id}`, {
    data: {
      title: `Lange Tabelle ${stamp}`,
      revision: 1,
      content: {
        type: "doc",
        content: [
          ...text,
          {
            type: "heading",
            attrs: { level: 1 },
            content: [{ type: "text", text: "Geräteliste" }],
          },
          {
            type: "table",
            content: [row("tableHeader", ["Gerät", "Ports"]), ...devices],
          },
          { type: "paragraph" },
        ],
      },
    },
    headers: HEADERS,
  });
  expect(saved.status()).toBe(200);

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible();
  await content.getByText("Switch 30", { exact: true }).click();
  await writing(page);
  const tools = page.getByRole("toolbar", { name: "Tabelle" });
  await expect(tools).toBeInViewport({ ratio: 1 });

  if (isPhone(page)) {
    // „Nach oben“ liegt über der Leiste und verdeckt keinen ihrer Knöpfe
    const up = await page
      .getByRole("button", { name: "Nach oben" })
      .boundingBox();
    const bar = await tools.boundingBox();
    if (!up || !bar) throw new Error("Leiste oder Knopf nicht sichtbar");
    expect(up.y + up.height).toBeLessThanOrEqual(bar.y);
    await tools.getByRole("button", { name: "Mehr …" }).click();
    await expect(
      page.getByRole("dialog", { name: /Tabelle bearbeiten/ }),
    ).toBeVisible();
    return;
  }

  // Formatieren, Tabelle und Kopfzeile stehen untereinander, nichts überdeckt sich
  const head = content.getByRole("columnheader", { name: "Gerät" });
  await expect(head).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: /Baustein/ })).toBeInViewport();
  const bar = await tools.boundingBox();
  const title = await head.boundingBox();
  if (!bar || !title) throw new Error("Leiste oder Kopfzeile nicht sichtbar");
  expect(title.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);

  // Beim Hochlaufen verschwindet die Zelle mit der Schreibmarke nicht unter der Kopfzeile
  for (let step = 0; step < 24; step += 1) await page.keyboard.press("ArrowUp");
  const active = content.locator(".doku-cell-active");
  await expect(active).toHaveText("Switch 6");
  await expect
    .poll(async () => {
      const cell = await active.boundingBox();
      const top = await head.boundingBox();
      return cell && top ? cell.y - (top.y + top.height) : -1;
    })
    .toBeGreaterThanOrEqual(-1);
  await expectNoA11yViolations(page);

  // Menü direkt an der Zeile
  await content.getByText("Switch 6", { exact: true }).click();
  await page
    .getByRole("button", { name: /^Zeile .*einfügen und löschen$/ })
    .click();
  await expectNoA11yViolations(page);
  await page.getByRole("menuitem", { name: "Zeile löschen" }).click();
  await expect(content.getByText("Switch 6", { exact: true })).toHaveCount(0);

  // Der Sprung zu einer Überschrift landet unter der Leiste, nicht dahinter
  const jump = page
    .getByRole("navigation", { name: "Inhalt der Seite" })
    .getByRole("link", { name: "Geräteliste" });
  if (await jump.isVisible()) {
    await jump.click();
    await expect(jump).toHaveAttribute("aria-current", "location");
    const formats = page.locator(".doku-toolbar-wrap");
    await expect
      .poll(async () => {
        const target = await content
          .getByRole("heading", { name: "Geräteliste" })
          .boundingBox();
        const over = await formats.boundingBox();
        return target && over ? target.y - (over.y + over.height) : -1;
      })
      .toBeGreaterThanOrEqual(0);
    await content.getByText("Switch 5", { exact: true }).click();
  }

  // Kopfzeile und Löschen stehen im Menü „Tabelle“
  await tools.getByRole("button", { name: "Tabelle", exact: true }).click();
  const header = page.getByRole("menuitemcheckbox", {
    name: "Erste Zeile ist Kopfzeile",
  });
  await expect(header).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitem", { name: "Tabelle löschen …" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Löschen" })
    .click();
  await expect(content.locator("table")).toHaveCount(0);
});

test("Doku: Codeblock mit Sprache und Hervorhebung", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Code ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: "Baustein suchen" }).fill("Code");
  await page.keyboard.press("Enter");
  await writing(page);
  await page.keyboard.type('Get-Service -Name "W3SVC" # Dienst');

  const block = content.locator(".doku-code");
  const language = block.getByRole("combobox", { name: "Sprache" });
  await expect(language).toHaveValue("");
  // Ohne Sprache: einfarbig
  await expect(block.locator("[class^='hljs-']")).toHaveCount(0);
  await language.selectOption({ label: "PowerShell" });
  await expect(block.locator(".hljs-string")).toHaveText('"W3SVC"');
  await expect(block.locator(".hljs-comment")).toHaveText("# Dienst");
  await expect(
    block.getByRole("button", { name: "Code kopieren (PowerShell)" }),
  ).toBeVisible();

  await expectNoA11yViolations(page);

  // PHP ohne „<?php“; Text und Wahl bleiben nach dem Neuladen
  const second = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `PHP ${stamp}` },
    headers: HEADERS,
  });
  const phpId = ((await second.json()) as { id: string }).id;
  const php = "$name = 'Ina'; // Dienst <b>";
  await page.goto(`/doku/seite/${phpId}`);
  await content.click();
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: "Baustein suchen" }).fill("Code");
  await page.keyboard.press("Enter");
  await writing(page);
  await page.keyboard.type(php);
  await language.selectOption({ label: "PHP" });
  await expect(block.locator(".hljs-variable")).toHaveText("$name");
  await expect(block.locator(".hljs-comment")).toHaveText("// Dienst <b>");
  await expect
    .poll(async () => {
      const saved = await editor.get(`/api/doku/pages/${phpId}`);
      const text = await saved.text();
      return text.includes(php) && text.includes('"language":"php"');
    })
    .toBe(true);
  await page.reload();
  await expect(language).toHaveValue("php");
  await expect(block.locator("code")).toHaveText(php);
  await expect(block.locator(".hljs-variable")).toHaveText("$name");
});

test("Doku: Datum im Text einfügen, ändern und lesen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Datum ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await writing(page);
  await page.keyboard.type("Wartung am ");
  await page.getByRole("button", { name: "Datum einfügen" }).click();
  let dialog = page.getByRole("dialog", { name: "Datum einfügen" });
  await dialog.getByLabel("Tag", { exact: true }).fill("2028-02-29");
  await expectNoA11yViolations(page);
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(dialog).toHaveCount(0);
  // Die Schreibmarke steht hinter dem Datum
  await writing(page);
  await page.keyboard.type("ab 18 Uhr");
  await expect(content).toContainText(/Wartung am\s*29\.02\.2028\s*ab 18 Uhr/);

  await content
    .getByRole("button", { name: "Datum ändern: 29.02.2028" })
    .click();
  dialog = page.getByRole("dialog", { name: "Datum ändern" });
  await dialog.getByLabel("Tag", { exact: true }).fill("2028-03-01");
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(
    content.getByRole("button", { name: "Datum ändern: 01.03.2028" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Gespeichert: nur der Tag, und die Suche findet ihn wie geschrieben
  await expect
    .poll(async () => {
      const found = await editor.get("/api/doku/search?q=01.03.2028");
      return ((await found.json()) as { id: string }[]).some(
        (hit) => hit.id === id,
      );
    })
    .toBe(true);
  await page.reload();
  await expect(content.locator("time")).toHaveAttribute(
    "datetime",
    "2028-03-01",
  );
});

test("Doku: Diagramm mit Mermaid zeichnen, lesen und drucken", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Diagramm ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (
      /Content Security Policy/i.test(message.text()) &&
      !/style/i.test(message.text())
    ) {
      blocked.push(message.text());
    }
  });

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await page.keyboard.press("/");
  await page
    .getByRole("combobox", { name: "Baustein suchen" })
    .fill("Diagramm");
  await page.keyboard.press("Enter");

  const block = content.locator(".doku-code");
  await expect(block.getByRole("combobox", { name: "Sprache" })).toHaveValue(
    "mermaid",
  );
  // Beispiel ist gezeichnet, der Titel aus „accTitle“ ist die Beschreibung des Bilds
  const image = block.getByRole("img", { name: /^Ablauf/ });
  await expect(image).toBeVisible();
  expect(
    await image.evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(100);
  await expect(image).toHaveAttribute("src", /^data:image\/svg\+xml/);
  await expectNoA11yViolations(page);

  // Fehler im Code: Meldung statt Bild
  await block.locator("code").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" --> --> ]]");
  await expect(
    block.getByText("Das Diagramm kann nicht gezeichnet werden."),
  ).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(block.getByRole("img", { name: /^Ablauf/ })).toBeVisible();
  // Schreibmarke im Code: „Code ausblenden“ blendet trotzdem aus
  await expect(block.locator("pre code")).toBeVisible();
  await block.getByRole("button", { name: "Code ausblenden" }).click();
  await expect(block.locator("pre code")).toBeHidden();
  // Schreibmarke außerhalb: nur die Grafik; „Code anzeigen“ blendet den Code für mich ein
  await page.getByRole("textbox", { name: "Titel der Seite" }).click();
  await expect(block.locator("pre code")).toBeHidden();
  await block.getByRole("button", { name: "Code anzeigen" }).click();
  await expect(block.locator("pre code")).toBeVisible();
  await block.getByRole("button", { name: "Code ausblenden" }).click();
  await expect(block.locator("pre code")).toBeHidden();
  // gespeichert ist nur Text im Codeblock
  await expect
    .poll(async () => {
      const saved = await editor.get(`/api/doku/pages/${id}`);
      const node = (
        (await saved.json()) as {
          content: {
            content: { type: string; attrs?: { language?: string } }[];
          };
        }
      ).content.content[0];
      return `${node?.type}:${node?.attrs?.language}`;
    })
    .toBe("codeBlock:mermaid");

  // Lesen: Bild, der Code erst auf Wunsch; beim Drucken nur das Bild
  await loginAs(page, ["Doku.Nutzer"], s.reader);
  await page.goto(`/doku/seite/${id}`);
  const read = page.locator(".doku-content .doku-code");
  await expect(read.getByRole("img", { name: /^Ablauf/ })).toBeVisible();
  await expect(read.locator("pre code")).toBeHidden();
  await read.getByRole("button", { name: "Code anzeigen" }).click();
  await expect(read.locator("pre code")).toContainText("flowchart LR");
  await expectNoA11yViolations(page);
  await page.emulateMedia({ media: "print" });
  await expect(read.locator("pre code")).toBeHidden();
  await expect(read.getByRole("img", { name: /^Ablauf/ })).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await testInfo.attach("diagramm", {
    body: await read.screenshot(),
    contentType: "image/png",
  });
  expect(blocked).toEqual([]);
});

test("Doku: Seite und Unterseite über das Plus im Baum, mit Emoji", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto("/doku");
  await expect(
    page.getByRole("heading", { level: 3, name: s.space }),
  ).toBeVisible();

  // Seite oben im Arbeitsbereich
  let menu = await tree(page);
  await menu
    .getByRole("button", { name: `Neue Seite in ${s.space} anlegen` })
    .click();
  const title = menu.getByRole("textbox", { name: `Neue Seite in ${s.space}` });
  await expect(title).toBeFocused();
  await menu.getByRole("button", { name: "Emoji wählen" }).click();
  const picker = page.getByRole("dialog", { name: "Emoji wählen" });
  await expect(picker).toBeVisible();
  await expectNoA11yViolations(page);
  await picker.getByRole("searchbox", { name: "Emoji suchen" }).fill("server");
  await picker.getByRole("button", { name: "Server" }).first().click();
  await title.fill(`Server ${stamp}`);
  await title.press("Enter");
  await expect(page).toHaveURL(/\/doku\/seite\//);
  await expect(
    page.getByRole("textbox", { name: "Titel der Seite" }),
  ).toHaveValue(`Server ${stamp}`);
  const trigger = page.getByRole("button", {
    name: /^Emoji der Seite ändern \(jetzt/,
  });
  await expect(trigger).toContainText("🗄️");

  // Emoji im Seitenkopf ändern
  await trigger.click();
  await page
    .getByRole("dialog", { name: "Emoji wählen" })
    .getByRole("button", { name: "Schloss" })
    .first()
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Das Emoji wurde gespeichert." }),
  ).toBeVisible();
  await expect(trigger).toContainText("🔒");

  // Unterseite über das Plus an der Seite; Esc bricht ab, Enter legt an
  menu = await tree(page);
  const add = menu.getByRole("button", {
    name: `Unterseite zu Server ${stamp} anlegen`,
  });
  await add.click();
  const child = menu.getByRole("textbox", {
    name: `Unterseite zu „Server ${stamp}“`,
  });
  await child.press("Escape");
  await expect(child).toHaveCount(0);
  await add.click();
  await child.fill(`Dienste ${stamp}`);
  await child.press("Enter");
  await expect(
    page.getByRole("textbox", { name: "Titel der Seite" }),
  ).toHaveValue(`Dienste ${stamp}`);
  await expect(
    page.getByRole("navigation", { name: "Pfad" }).getByRole("link", {
      name: `Server ${stamp}`,
    }),
  ).toContainText("🔒");
  if (!isPhone(page)) {
    await expect(
      page
        .getByRole("navigation", { name: "Seiten: Dokumentation" })
        .getByRole("link", { name: `Dienste ${stamp}` }),
    ).toBeVisible();
  }
});

test("Doku: Baustein „Bitwarden-Einträge“ mit Link in den Tresor", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const admin = await apiAs(browser, ["Doku.Admin"], s.admin);
  const settings = await admin.put("/api/doku/admin/settings", {
    data: {
      version_minutes: 10,
      keep_auto: "1y",
      vault_url: "https://vault.example.com",
    },
    headers: HEADERS,
  });
  expect(settings.status()).toBe(200);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Firewall ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await page.keyboard.press("/");
  await page
    .getByRole("combobox", { name: "Baustein suchen" })
    .fill("Bitwarden");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Bitwarden-Eintrag hinzufügen",
  });
  await dialog
    .getByRole("textbox", { name: /Link zum Eintrag/ })
    .fill("https://fremd.example.com/x");
  await dialog.getByRole("textbox", { name: /Anzeigename/ }).fill("Firewall");
  await dialog.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(dialog.getByText(/führt nicht zu eurem Tresor/)).toBeVisible();
  await expectNoA11yViolations(page);
  await dialog
    .getByRole("textbox", { name: /Link zum Eintrag/ })
    .fill("https://vault.example.com/#/vault?itemId=abc");
  await dialog
    .getByRole("textbox", { name: /Hinweis/ })
    .fill("Admin-Konto, nur im Notfall");
  await dialog.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(dialog).toBeHidden();
  const block = page.getByRole("region", { name: "Zugänge in Bitwarden" });
  const open = block.getByRole("link", {
    name: "Firewall in Bitwarden öffnen (neues Fenster)",
  });
  await expect(open).toHaveAttribute(
    "href",
    "https://vault.example.com/#/vault?itemId=abc",
  );
  await expect(block.getByText("Admin-Konto, nur im Notfall")).toBeVisible();
  // Der Server speichert den Baustein mit
  await expect
    .poll(
      async () =>
        JSON.stringify(
          (
            (await (await editor.get(`/api/doku/pages/${id}`)).json()) as {
              content: unknown;
            }
          ).content,
        ),
      { timeout: 10_000 },
    )
    .toContain("bitwarden");
  await expectNoA11yViolations(page);

  // Lesen sieht den Link ebenfalls, ohne Knöpfe zum Bearbeiten
  await loginAs(page, ["Doku.Nutzer"], s.reader);
  await page.goto(`/doku/seite/${id}`);
  const readerBlock = page.getByRole("region", {
    name: "Zugänge in Bitwarden",
  });
  await expect(
    readerBlock.getByRole("link", { name: /Firewall in Bitwarden öffnen/ }),
  ).toBeVisible();
  await expect(
    readerBlock.getByRole("button", { name: "Firewall bearbeiten" }),
  ).toHaveCount(0);
});

test("Doku: Übersicht, alles auf- und zuklappen, Seitenmenü verstellen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const ina = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const parent = await ina.post("/api/doku/pages", {
    data: { space_id: s.spaceId, parent_id: null, title: `Netzwerk ${stamp}` },
    headers: HEADERS,
  });
  expect(parent.status()).toBe(201);
  const parentId = ((await parent.json()) as { id: string }).id;
  const child = await ina.post("/api/doku/pages", {
    data: { space_id: s.spaceId, parent_id: parentId, title: `VLAN ${stamp}` },
    headers: HEADERS,
  });
  expect(child.status()).toBe(201);

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto("/doku");
  await expect(
    page.getByRole("heading", { level: 1, name: "Übersicht" }),
  ).toBeVisible();
  const recent = page.getByRole("region", { name: "Zuletzt geändert" });
  await expect(
    recent.getByRole("link", { name: `VLAN ${stamp}` }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: /Für dich/ })).toBeVisible();
  const spaces = page.getByRole("region", { name: "Arbeitsbereiche" });
  await expect(
    spaces.getByRole("heading", { level: 3, name: s.space }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  const menu = await tree(page);
  await menu.getByRole("button", { name: "Alle aufklappen" }).click();
  await expect(menu.getByRole("link", { name: `VLAN ${stamp}` })).toBeVisible();
  await menu.getByRole("button", { name: "Alle zuklappen" }).click();
  await expect(menu.getByRole("link", { name: `VLAN ${stamp}` })).toBeHidden();

  if (!isPhone(page)) {
    const nav = page.getByRole("navigation", { name: "Seiten: Dokumentation" });
    const grip = page.getByRole("button", {
      name: /Breite des Seitenmenüs ändern/,
    });
    await grip.focus();
    await page.keyboard.press("End");
    await expect
      .poll(async () => Math.round((await nav.boundingBox())?.width ?? 0))
      .toBe(480);
    await page.reload();
    await expect
      .poll(async () => Math.round((await nav.boundingBox())?.width ?? 0))
      .toBe(480);
    await grip.dblclick();
    await expect
      .poll(async () => Math.round((await nav.boundingBox())?.width ?? 0))
      .toBeLessThan(480);
  }
});

test("Doku: „Auf dieser Seite“ und Baustein „Inhaltsverzeichnis“", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Sicherung ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: "Baustein suchen" }).fill("inh");
  await page.keyboard.press("Enter");
  const block = page.getByRole("navigation", { name: "Inhaltsverzeichnis" });
  await expect(block.getByText("Noch keine Überschriften.")).toBeVisible();
  await content.press("ArrowDown");
  // Überschriften über die Markdown-Kürzel „# “ und „## “: Tippen ohne Fokuswechsel
  for (const [mark, text] of [
    ["#", "Überblick"],
    ["##", "Zeitplan"],
    ["#", "Wiederherstellung"],
  ] as const) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(`${mark} ${text}`);
    await expect(
      content.getByRole("heading", { name: text, exact: true }),
    ).toBeVisible();
  }
  await expect(block.getByRole("link")).toHaveText([
    "Überblick",
    "Zeitplan",
    "Wiederherstellung",
  ]);
  await page
    .locator(".doku-tocblock")
    .getByRole("button", { name: "Inhaltsverzeichnis einstellen" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Inhaltsverzeichnis einstellen",
  });
  await dialog.getByLabel("Überschriften bis Ebene").selectOption("1");
  await dialog.getByRole("checkbox", { name: "Nummeriert" }).check();
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(block.getByRole("link")).toHaveText([
    "1 Überblick",
    "2 Wiederherstellung",
  ]);

  const sheetButton = page.getByRole("button", {
    name: /^Inhalt und Kommentare · /,
  });
  if (await sheetButton.isVisible()) {
    await sheetButton.click();
  }
  const side = page.getByRole("navigation", { name: "Inhalt der Seite" });
  await expect(side.getByRole("link")).toHaveText([
    "Überblick",
    "Zeitplan",
    "Wiederherstellung",
  ]);
  await expectNoA11yViolations(page);
  await side.getByRole("link", { name: "Wiederherstellung" }).click();
  await expect(
    page.getByRole("heading", { name: "Wiederherstellung" }),
  ).toBeInViewport();

  // Neben dem Text: Kästen einzeln zuklappen, die Wahl bleibt nach dem Neuladen
  if (!(await sheetButton.isVisible())) {
    const toggle = page.getByRole("button", {
      name: "Auf dieser Seite",
      exact: true,
    });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(side).toBeHidden();
    const comments = page.getByRole("button", { name: /^Kommentare/ });
    await comments.click();
    await expect(comments).toHaveAccessibleName("Kommentare · 0");
    await expectNoA11yViolations(page);
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Auf dieser Seite", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await page
      .getByRole("button", { name: "Auf dieser Seite", exact: true })
      .click();
    await expect(side).toBeVisible();
    await page.getByRole("button", { name: /^Kommentare/ }).click();
    // Die Leiste hat keinen eigenen Scrollbalken, auch nicht in den Kästen
    const scrolling = await page.locator(".doku-aside-side").evaluate((aside) =>
      [aside, ...aside.querySelectorAll("*")]
        .filter((node) => !["TEXTAREA", "SELECT"].includes(node.tagName))
        .filter((node) =>
          ["auto", "scroll"].includes(getComputedStyle(node).overflowY),
        )
        .map((node) => node.className),
    );
    expect(scrolling).toEqual([]);
  }
});

test("Doku: Beschriftungen im Diagramm sitzen mittig (auch unter der CSP)", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Zylinder ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;
  const code = "flowchart TD\n  A[Frontend] --> B[(db.js<br/>node:sqlite)]";
  const saved = await editor.put(`/api/doku/pages/${id}`, {
    data: {
      title: `Zylinder ${stamp}`,
      revision: 1,
      content: {
        type: "doc",
        content: [
          {
            type: "codeBlock",
            attrs: { language: "mermaid" },
            content: [{ type: "text", text: code }],
          },
        ],
      },
    },
    headers: HEADERS,
  });
  expect(saved.ok()).toBe(true);

  await loginAs(page, ["Doku.Nutzer"], s.reader);
  await page.goto(`/doku/seite/${id}`);
  const image = page.locator(".doku-content .doku-diagram img");
  await expect(image).toBeVisible();
  // Das Bild als Text prüfen (ohne es im Browser als Markup zu lesen)
  const src = (await image.getAttribute("src")) ?? "";
  const svg = decodeURIComponent(src.split(",")[1] ?? "");
  const offsets = [
    ...svg.matchAll(/<g class="label"[^>]*transform="translate\((-?[\d.]+)/g),
  ].map((match) => Math.round(Math.abs(Number(match[1]))));
  // Mittig: die Beschriftung ist nicht seitlich verschoben (mit text-anchor: middle gemessen)
  expect(offsets).toEqual([0, 0]);
});

test("Doku: Links im Text mit feiner Linie und Zeichen, in Listen ohne Linie", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const created = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Links ${stamp}` },
    headers: HEADERS,
  });
  const id = ((await created.json()) as { id: string }).id;
  const link = (href: string, text: string) => ({
    type: "text",
    text,
    marks: [{ type: "link", attrs: { href } }],
  });
  const saved = await editor.put(`/api/doku/pages/${id}`, {
    data: {
      title: `Links ${stamp}`,
      revision: 1,
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              link(`/doku/seite/${id}`, "Diese Seite"),
              { type: "text", text: ", " },
              link("https://example.com/hilfe", "Hilfe"),
              { type: "text", text: " und " },
              link("mailto:it@example.com", "Mail"),
            ],
          },
        ],
      },
    },
    headers: HEADERS,
  });
  expect(saved.ok()).toBe(true);

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  const style = (name: string) =>
    content.getByRole("link", { name, exact: true }).evaluate((a) => {
      const own = getComputedStyle(a);
      const mark = getComputedStyle(a, "::after");
      return {
        line: own.textDecorationLine,
        thickness: own.textDecorationThickness,
        mark: mark.content !== "none" && mark.content !== "normal",
      };
    });
  // Feine Linie für alle; Zeichen nur nach außen und für Mail
  expect(await style("Diese Seite")).toEqual({
    line: "underline",
    thickness: "1px",
    mark: false,
  });
  expect(await style("Hilfe")).toEqual({
    line: "underline",
    thickness: "1px",
    mark: true,
  });
  expect(await style("Mail")).toEqual({
    line: "underline",
    thickness: "1px",
    mark: true,
  });

  // Übersicht: Titel ohne Linie, erst beim Darüberfahren
  await page.goto("/doku");
  const title = page
    .getByRole("region", { name: "Zuletzt geändert" })
    .getByRole("link", { name: `Links ${stamp}` });
  await expect(title).toBeVisible();
  const line = () =>
    title.evaluate((a) => getComputedStyle(a).textDecorationLine);
  expect(await line()).toBe("none");
  if (testInfo.project.name === "desktop") {
    await title.hover();
    await expect.poll(line).toBe("underline");
  }
});

test("Doku: Live-Baustein „Ansprechpartner“, Verweis auf ein Laufwerk und Rückverweis im Eintrag", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const roles = ["Doku.Nutzer", "Bestand.Reader", "Bestand.Editor"];
  const editor = await apiAs(browser, roles, s.editor);
  const driveName = `Planung ${stamp}`;
  const drive = await editor.post("/api/responsibilities/drives", {
    data: {
      name: driveName,
      path: `\\\\nas-a\\${driveName.toLowerCase().replace(/\s+/g, "-")}`,
    },
    headers: HEADERS,
  });
  expect(drive.status()).toBe(201);
  const driveId = ((await drive.json()) as { id: number }).id;
  const roleList = (await (
    await editor.get("/api/responsibilities/roles")
  ).json()) as { id: number; name: string }[];
  const owner = roleList.find((role) => role.name === "verantwortlich")!;
  const added = await editor.post(
    `/api/responsibilities/subjects/${driveId}/people`,
    {
      data: {
        role_id: owner.id,
        kind: "intern",
        oid: "test:tom-muster",
        name: "Tom Muster",
      },
      headers: HEADERS,
    },
  );
  expect(added.status()).toBe(201);
  const made = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Freigaben ${stamp}` },
    headers: HEADERS,
  });
  const pageId = ((await made.json()) as { id: string }).id;

  await loginAs(page, roles, s.editor);
  await page.goto(`/doku/seite/${pageId}`);
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible({ timeout: 10_000 });
  const content = page.getByRole("textbox", { name: "Inhalt der Seite" });
  await content.click();
  await content.pressSequentially("Laufwerk: ");
  await page
    .getByRole("button", { name: "Verweis auf Ticket, Gerät, Projekt …" })
    .click();
  const picker = page.getByRole("dialog", { name: "Verweis einfügen" });
  await pickChoice(picker, "Art", "Laufwerk");
  await picker.getByRole("combobox", { name: "Suchen" }).fill(driveName);
  await picker.getByRole("option", { name: new RegExp(driveName) }).click();
  await expect(
    content.getByRole("link", { name: new RegExp(driveName) }),
  ).toBeVisible();

  await content.press("End");
  await content.press("Enter");
  await content.press("/");
  const blocks = page.getByRole("combobox", { name: "Baustein suchen" });
  await blocks.fill("Live");
  await blocks.press("Enter");
  const form = page.getByRole("form", { name: "Live-Baustein einfügen" });
  await form.getByRole("radio", { name: "Ansprechpartner" }).check();
  await pickChoice(form, "Eintrag", `Laufwerk: ${driveName}`);
  await expect(form.getByText("Tom Muster")).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Einfügen" }).click();
  const live = page.getByRole("region", {
    name: "Live-Baustein: Ansprechpartner",
  });
  const inside = live.getByRole("list", { name: "Intern" });
  await expect(inside).toContainText("verantwortlich");
  await expect(inside).toContainText("Tom Muster");
  await expect(live.getByText(/^Live · Stand \d\d:\d\d$/)).toBeVisible();
  await live
    .getByRole("button", { name: "Ansprechpartner jetzt aktualisieren" })
    .click();
  // Entfernen fragt nach; hier abbrechen
  await live.getByRole("button", { name: "Ansprechpartner entfernen" }).click();
  const confirm = page.getByRole("alertdialog", {
    name: "„Ansprechpartner“ entfernen?",
  });
  await confirm.getByRole("button", { name: "Abbrechen" }).click();
  await expect(live).toBeVisible();
  await expectNoA11yViolations(page);

  // Rückverweis im Eintrag der Zuständigkeiten (Speichern abwarten)
  await expect
    .poll(
      async () =>
        (
          (await (
            await editor.get(`/api/doku/backlinks?kind=laufwerk&id=${driveId}`)
          ).json()) as unknown[]
        ).length,
      { timeout: 15_000 },
    )
    .toBe(1);
  await page.goto(`/bestand/zustaendigkeiten?auswahl=${driveId}`);
  const sheet = page.getByRole("dialog", {
    name: `Zuständigkeiten für ${driveName}`,
  });
  await expect(
    sheet.getByRole("link", { name: `Freigaben ${stamp}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await editor.delete(`/api/responsibilities/subjects/${driveId}`, {
    headers: HEADERS,
  });
});

test("Doku: Verweis auf einen DNS-Eintrag, Live-Baustein „DNS-Zone“ und Rückverweis an der Zone", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const roles = ["Doku.Nutzer", "Netz.Reader", "Netz.Editor"];
  const editor = await apiAs(browser, roles, s.editor);
  const zoneName = `doku-${stamp}.example.org`.toLowerCase();
  const { id: zoneId } = await postOwned(
    { request: editor },
    "/api/netz/zones",
    { name: zoneName, check: "keine" },
  );
  for (const record of [
    { name: "mail-gw", type: "A", value: "192.0.2.13" },
    { name: "@", type: "TXT", value: '"v=spf1 -all"' },
  ]) {
    const made = await editor.post(`/api/netz/zones/${zoneId}/records`, {
      data: record,
      headers: HEADERS,
    });
    expect(made.status()).toBe(200);
  }
  const made = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Mail-Ablauf ${stamp}` },
    headers: HEADERS,
  });
  const pageId = ((await made.json()) as { id: string }).id;

  await loginAs(page, roles, s.editor);
  await page.goto(`/doku/seite/${pageId}`);
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible({ timeout: 10_000 });
  const content = page.getByRole("textbox", { name: "Inhalt der Seite" });
  await content.click();
  await content.pressSequentially("Gateway: ");
  await page
    .getByRole("button", { name: "Verweis auf Ticket, Gerät, Projekt …" })
    .click();
  const picker = page.getByRole("dialog", { name: "Verweis einfügen" });
  await pickChoice(picker, "Art", "DNS-Eintrag");
  await picker
    .getByRole("combobox", { name: "Suchen" })
    .fill(`mail-gw.${zoneName}`);
  await picker
    .getByRole("option", { name: new RegExp(`mail-gw\\.${zoneName}`) })
    .click();
  await expect(
    content.getByRole("link", { name: new RegExp(`mail-gw\\.${zoneName}`) }),
  ).toBeVisible();

  await content.press("End");
  await content.press("Enter");
  await content.press("/");
  const blocks = page.getByRole("combobox", { name: "Baustein suchen" });
  await blocks.fill("Live");
  await blocks.press("Enter");
  const form = page.getByRole("form", { name: "Live-Baustein einfügen" });
  await form.getByRole("radio", { name: "DNS-Zone" }).check();
  await pickChoice(form, "Zone", zoneName);
  await form.getByLabel("Typ").selectOption("TXT");
  await expect(form.getByText('"v=spf1 -all"')).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Einfügen" }).click();
  const live = page.getByRole("region", { name: "Live-Baustein: DNS-Zone" });
  await expect(live).toContainText('"v=spf1 -all"');
  await expect(live).not.toContainText("mail-gw");
  await expectNoA11yViolations(page);

  // Rückverweis an der Zone (Speichern abwarten)
  await expect
    .poll(
      async () =>
        (
          (await (
            await editor.get(`/api/doku/backlinks?kind=zone&id=${zoneId}`)
          ).json()) as unknown[]
        ).length,
      { timeout: 15_000 },
    )
    .toBe(1);
  await page.goto(`/bestand/netz/dns/${zoneId}`);
  await expect(
    page.getByRole("link", { name: `Mail-Ablauf ${stamp}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await editor.delete(`/api/netz/zones/${zoneId}`, { headers: HEADERS });
});

test("Doku: Live-Bausteine „Gerätekarte“, „Rackansicht“, „Netz“ und „Softwarekarte“", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  // Eigene Namen: racks.spec.ts räumt alles mit dem vollen Namen des Profils weg
  const tag = `Doku-${testInfo.project.name.slice(0, 3)}`;
  const s = await setup(browser, stamp);
  const roles = [
    "Doku.Nutzer",
    ...["Racks", "Netz"].flatMap((area) =>
      ["Reader", "Editor", "Admin"].map((level) => `${area}.${level}`),
    ),
  ];
  roles.push("Software.Reader", "Software.Manager");
  await loginAs(
    page,
    [...roles, "Bestand.Reader", "Bestand.Editor", "Standorte.Admin"],
    s.editor,
  );
  await cleanUp(page, tag);
  const floor = await ownRoom(page, tag);
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: { id: number; name: string }[] };
  const room = detail.rooms[0];
  await page.request.put(`/api/inventory/rooms/${room.id}`, {
    data: { name: room.name, x: 10, y: 10, w: 30, h: 30, kind: "serverraum" },
    headers: HEADERS,
  });
  const create = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { data, headers: HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return ((await response.json()) as { id: number }).id;
  };
  const { id: rack } = await postOwned(page, "/api/racks/rack", {
    room_id: room.id,
    name: `Rack ${tag}`,
    units: 24,
  });
  const models = (
    (await (await page.request.get("/api/racks/modelle")).json()) as {
      models: { id: number; kind: string }[];
    }
  ).models;
  const { id: device } = await postDevice(page, {
    name: `Switch ${tag}`,
    model_id: models.find((model) => model.kind === "switch")!.id,
    place: { rack_id: rack, unit: 20 },
  });
  // Je Profil ein eigenes Netz; Reste eines früheren Laufs vorher weg
  const third = { des: 1, tab: 2 }[testInfo.project.name.slice(0, 3)] ?? 3;
  const cidr = `10.99.${third}.0/28`;
  const nets = (await (await page.request.get("/api/netz/netze")).json()) as {
    subnets: { id: number; cidr: string }[];
  };
  for (const old of nets.subnets.filter((entry) => entry.cidr === cidr)) {
    await page.request.delete(`/api/netz/netze/${old.id}`, {
      headers: HEADERS,
    });
  }
  const number = 2500 + third;
  const known = (await (await page.request.get("/api/netz/vlans")).json()) as {
    vlans: { id: number; number: number }[];
  };
  for (const old of known.vlans.filter((entry) => entry.number === number)) {
    await page.request.delete(`/api/netz/vlans/${old.id}`, {
      headers: HEADERS,
    });
  }
  const { id: vlan } = await postOwned(page, "/api/netz/vlans", {
    number,
    name: "Server",
  });
  const { id: subnet } = await postOwned(page, "/api/netz/netze", {
    cidr,
    name: `Netz ${tag}`,
    vlan_id: vlan,
  });
  for (const [last, name, purpose] of [
    [1, "gateway", ""],
    [2, "backup", "Backup"],
  ] as const) {
    await create(`/api/netz/netze/${subnet}/adressen`, {
      address: `10.99.${third}.${last}`,
      name,
      purpose,
      kind: name === "gateway" ? "gateway" : "vergeben",
    });
  }
  const program = `Programm ${stamp}`;
  const software = await create("/api/software", { name: program });
  const pageId = (
    (await (
      await page.request.post("/api/doku/pages", {
        data: { space_id: s.spaceId, title: `Technikraum ${stamp}` },
        headers: HEADERS,
      })
    ).json()) as { id: string }
  ).id;

  await page.goto(`/doku/seite/${pageId}`);
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible({ timeout: 10_000 });
  const content = page.getByRole("textbox", { name: "Inhalt der Seite" });
  const insert = async (
    kind: string,
    fill: (form: Locator) => Promise<void>,
  ) => {
    await content.locator("> p").last().click();
    await content.press("/");
    const blocks = page.getByRole("combobox", { name: "Baustein suchen" });
    await blocks.fill("Live");
    await blocks.press("Enter");
    const form = page.getByRole("form", { name: "Live-Baustein einfügen" });
    await form.getByRole("radio", { name: kind, exact: true }).check();
    await fill(form);
    await expect(
      form.getByRole("region", { name: `Live-Baustein: ${kind}` }),
    ).toContainText("Live · Stand");
    await expectNoA11yViolations(page);
    await form.getByRole("button", { name: "Einfügen" }).click();
    return page.getByRole("region", { name: `Live-Baustein: ${kind}` });
  };

  const card = await insert("Gerätekarte", (form) =>
    pickChoice(form, "Gerät", `Switch ${tag}`),
  );
  await expect(card).toContainText(`Rack ${tag}, HE 20`);
  await expect(
    card.getByRole("link", { name: "Gerät öffnen" }),
  ).toHaveAttribute("href", `/bestand/racks/geraete/${device}`);

  const drawing = await insert("Rackansicht", async (form) => {
    await pickChoice(form, "Rack", `Rack ${tag}`);
    await form
      .getByRole("group", { name: "Zuerst zu sehen" })
      .getByRole("button", { name: "Hinten" })
      .click();
  });
  await expect(drawing).toContainText("24 HE, davon 23 frei");
  await expect(
    drawing.getByRole("list", { name: `Rack ${tag} von hinten` }),
  ).toBeVisible();
  await drawing.getByRole("button", { name: "Vorn" }).click();
  await expect(
    drawing.getByRole("list", { name: `Rack ${tag} von vorn` }),
  ).toContainText("HE 1 bis 19 frei");

  const net = await insert("Netz", async (form) => {
    await pickChoice(form, "Netz", `Netz ${tag}`);
    await form.getByLabel("Zweck").selectOption("Backup");
  });
  await expect(net).toContainText("12 frei");
  await expect(net.getByRole("link", { name: "backup" })).toBeVisible();
  await expect(net.getByRole("link", { name: "gateway" })).toHaveCount(0);

  const programCard = await insert("Softwarekarte", (form) =>
    pickChoice(form, "Software", program),
  );
  await expect(programCard).toContainText(program);
  await expect(programCard).toContainText("in Betrieb");
  await expect(
    programCard.getByRole("link", { name: "Software öffnen" }),
  ).toHaveAttribute("href", `/bestand/software/${software}`);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Ohne Rechte in „Racks & Kabel“, „Netz“ und „Software“ bleibt nur der Hinweis
  await expect
    .poll(
      async () =>
        (
          await (await page.request.get(`/api/doku/pages/${pageId}`)).text()
        ).split('"liveBlock"').length - 1,
      { timeout: 15_000 },
    )
    .toBe(4);
  await loginAs(page, ["Doku.Nutzer"], s.editor);
  await page.goto(`/doku/seite/${pageId}`);
  await expect(
    page.getByText("Du hast keine Rechte für diesen Bereich."),
  ).toHaveCount(4);
  await expect(page.getByText(program)).toHaveCount(0);
  await expect(page.getByText("backup", { exact: true })).toHaveCount(0);

  await loginAs(page, roles, s.editor);
  await page.request.delete(`/api/netz/netze/${subnet}`, { headers: HEADERS });
  await page.request.delete(`/api/software/${software}`, { headers: HEADERS });
  await cleanUp(page, tag);
});

test("Doku: Bild einfügen, ändern, auf eine andere Seite kopieren und lesen", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const newPage = async (title: string) => {
    const created = await editor.post("/api/doku/pages", {
      data: { space_id: s.spaceId, title: `${title} ${stamp}` },
      headers: HEADERS,
    });
    return ((await created.json()) as { id: string }).id;
  };
  const id = await newPage("Anleitung");
  const second = await newPage("Zweite Anleitung");
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) {
      blocked.push(message.text());
    }
  });
  const savedImage = async (pageId: string) => {
    const saved = await editor.get(`/api/doku/pages/${pageId}`);
    const body = (await saved.json()) as {
      content: { content: { type: string; attrs?: { id?: string } }[] };
    };
    return (
      body.content.content.find((node) => node.type === "image")?.attrs?.id ??
      ""
    );
  };

  await loginAs(page, ["Doku.Nutzer"], s.editor);
  // Ein echtes, breites Bildschirmfoto
  const picture = await page.screenshot({
    clip: { x: 0, y: 0, width: 360, height: 240 },
  });
  await page.goto(`/doku/seite/${id}`);
  const content = page.locator(".doku-content");
  await content.click();
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: "Baustein suchen" }).fill("Bild");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Bild einfügen" });
  await dialog.getByLabel(/^Bild \(PNG/).setInputFiles({
    name: "start.png",
    mimeType: "image/png",
    buffer: picture,
  });
  const preview = dialog.getByAltText("Vorschau des Bilds");
  await expect(preview).toBeVisible();
  // Nicht verzerrt: Seitenverhältnis wie im Bild
  const stretch = await preview.evaluate(
    (img: HTMLImageElement) =>
      img.clientWidth /
      img.clientHeight /
      (img.naturalWidth / img.naturalHeight),
  );
  expect(stretch).toBeCloseTo(1, 1);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await dialog.getByLabel("Beschreibung").fill("Startfenster mit dem Menü");
  await dialog.getByLabel("Bildunterschrift").fill("Schritt 1: Menü öffnen");
  await dialog.getByRole("button", { name: "Einfügen", exact: true }).click();
  await expect(dialog).toBeHidden();

  const image = content.getByAltText("Startfenster mit dem Menü");
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(100);
  await expectNoA11yViolations(page);
  await expectControlsApart(page);

  // Größe ändern: Das Bild wird schmaler, gespeichert wird von selbst
  const before = (await image.boundingBox())?.width ?? 0;
  const bar = content.getByRole("toolbar", { name: "Bild" });
  const handle = content.getByRole("slider", { name: "Breite des Bilds" });
  // Solange man am Text schreibt, liegt nichts auf dem Bild
  await content.getByText("Schritt 1: Menü öffnen").waitFor();
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(handle).toBeHidden();
  await image.click();
  await expect(bar).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await bar.getByRole("button", { name: "Ändern" }).click();
  const change = page.getByRole("dialog", { name: "Bild ändern" });
  await change.getByRole("radio", { name: "Klein" }).check();
  await change.getByRole("button", { name: "Übernehmen" }).click();
  await expect
    .poll(async () => (await image.boundingBox())?.width ?? 0)
    .toBeLessThan(before);
  await expect(bar.getByRole("button", { name: "Klein" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // An der Ecke ziehen: Das Bild wird breiter und behält sein Seitenverhältnis
  await handle.scrollIntoViewIfNeeded();
  const grip = await handle.boundingBox();
  const small = (await image.boundingBox())?.width ?? 0;
  if (!grip) {
    throw new Error("Griff nicht sichtbar");
  }
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + small / 4, y, { steps: 5 });
  await page.mouse.move(x + small / 2, y, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => (await image.boundingBox())?.width ?? 0)
    .toBeGreaterThan(small * 1.3);
  const wide = await image.boundingBox();
  const shape = await image.evaluate(
    (img: HTMLImageElement) => img.naturalWidth / img.naturalHeight,
  );
  expect((wide?.width ?? 0) / (wide?.height ?? 1)).toBeCloseTo(shape, 1);
  const dragged = Number(await handle.getAttribute("aria-valuenow"));
  await handle.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", String(dragged + 5));
  await expectNoA11yViolations(page);
  // Größe in der Leiste wählen, Esc gibt das Bild wieder frei
  await bar.getByRole("button", { name: "Mittel" }).click();
  await expect(handle).toHaveAttribute("aria-valuenow", "60");
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await image.click();
  await expect(bar).toBeVisible();
  await expect.poll(() => savedImage(id)).not.toBe("");
  await testInfo.attach("bild-bearbeiten", {
    body: await page.screenshot(),
    contentType: "image/png",
  });

  // Auf eine andere Seite kopieren: Dort entsteht ein eigenes Bild mit den Rechten dieser Seite
  const html = await content.locator(".doku-image").evaluate((figure) => {
    const img = figure.querySelector("img") as HTMLImageElement;
    const source = document.createElement("figure");
    source.setAttribute("data-doku-image", img.src.split("/").pop() ?? "");
    source.setAttribute("data-page", img.src.split("/").at(-3) ?? "");
    source.setAttribute("data-alt", img.alt);
    return source.outerHTML;
  });
  await page.goto(`/doku/seite/${second}`);
  await content.click();
  await content.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData("text/html", value);
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, html);
  await expect(content.getByAltText("Startfenster mit dem Menü")).toBeVisible();
  const original = await savedImage(id);
  await expect
    .poll(async () => {
      const copy = await savedImage(second);
      return copy !== "" && copy !== original;
    })
    .toBe(true);

  // Lesen: ansehen und größer ansehen, Suche nach der Beschreibung
  await loginAs(page, ["Doku.Nutzer"], s.reader);
  await page.goto(`/doku/seite/${id}`);
  await expect(content.getByText("Schritt 1: Menü öffnen")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect(handle).toHaveCount(0);
  await expectNoA11yViolations(page);
  await content.getByRole("button", { name: /größer ansehen/ }).click();
  const large = page.getByRole("dialog", {
    name: "Bild: Startfenster mit dem Menü",
  });
  await expect(large.getByRole("img")).toBeVisible();
  await expectNoA11yViolations(page);
  await testInfo.attach("bild-gross", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await large.getByRole("button", { name: "Schließen" }).click();
  await expect(large).toBeHidden();
  const reader = await apiAs(browser, ["Doku.Nutzer"], s.reader);
  const found = await reader.get("/api/doku/search?q=dem Menü");
  expect(await found.text()).toContain(id);
  expect(blocked).toEqual([]);
});

test("Doku: Seite mit Vorschau als PDF und Word exportieren", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const editor = await apiAs(browser, ["Doku.Nutzer"], s.editor);
  const text = (value: string) => ({
    type: "paragraph",
    content: [{ type: "text", text: value }],
  });
  const newPage = async (title: string, parent: string | null) => {
    const created = await editor.post("/api/doku/pages", {
      data: { space_id: s.spaceId, title, parent_id: parent },
      headers: HEADERS,
    });
    return (await created.json()) as { id: string; revision: number };
  };
  const main = await newPage(`VPN einrichten ${stamp}`, null);
  await newPage(`Unterseite ${stamp}`, main.id);
  const saved = await editor.put(`/api/doku/pages/${main.id}`, {
    data: {
      title: `VPN einrichten ${stamp}`,
      revision: main.revision,
      content: {
        type: "doc",
        content: [
          text("Hallo {Vorname}, so richtest du das VPN ein."),
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Verbinden" }],
          },
          text("Öffne das Programm und melde dich mit deinem Konto an."),
          {
            type: "codeBlock",
            attrs: { language: "mermaid" },
            content: [
              { type: "text", text: "flowchart LR\n  A[Start] --> B[Fertig]" },
            ],
          },
          { type: "liveBlock", attrs: { kind: "tickets" } },
        ],
      },
    },
    headers: HEADERS,
  });
  expect(saved.ok()).toBe(true);
  const blocked: string[] = [];
  page.on("console", (message) => {
    // Eingebettete Styles von Mermaid blockt die CSP mit Absicht (mermaid.ts)
    if (
      /Content Security Policy.*(img|script|connect)-src/i.test(message.text())
    ) {
      blocked.push(message.text());
    }
  });

  // Lesen genügt zum Exportieren
  await loginAs(page, ["Doku.Nutzer"], s.reader);
  await page.goto(`/doku/seite/${main.id}`);
  await page.getByRole("button", { name: "Exportieren" }).click();
  const dialog = page.getByRole("dialog", { name: /exportieren$/ });
  await expect(dialog.getByAltText("Blatt 1 von 1")).toBeVisible();
  await expect(dialog.getByText("Vorschau: ein Blatt")).toBeVisible();
  // Das Diagramm hat der Browser gezeichnet; draußen bleibt nur der Live-Baustein
  await expect(dialog.getByRole("listitem")).toHaveText([
    "Live-Baustein „Tickets“",
  ]);
  // Nach der Eingabe entsteht die Vorschau neu, mit dem Wert
  const again = page.waitForResponse(
    (response) =>
      response.url().endsWith("/export/vorschau") &&
      (response.request().postData() ?? "").includes('"Ina"'),
  );
  await dialog.getByLabel("Vorname").fill("Ina");
  expect((await again).ok()).toBe(true);
  await expect(dialog.getByText("Vorschau: ein Blatt")).toBeVisible();
  await expectNoA11yViolations(page);
  await expectControlsApart(page);
  await testInfo.attach("export", {
    body: await page.screenshot(),
    contentType: "image/png",
  });

  const save = async (name: string) => {
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Herunterladen" }).click(),
    ]);
    expect(file.suggestedFilename()).toBe(name);
    await expect(
      page.getByText("Die Datei wurde heruntergeladen."),
    ).toBeVisible();
    return readFile(await file.path());
  };
  const pdf = await save(`VPN einrichten ${stamp}.pdf`);
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");

  await page.getByRole("button", { name: "Exportieren" }).click();
  await dialog.getByRole("button", { name: "Word" }).click();
  await dialog.getByRole("button", { name: "Mit Unterseiten" }).click();
  await expect(dialog.getByText("2 Seiten, nur solche")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Herunterladen" }),
  ).toBeEnabled();
  const word = await save(`VPN einrichten ${stamp}.docx`);
  expect(word.subarray(0, 2).toString()).toBe("PK");

  // Wer die Seite nicht sieht, kann sie auch nicht exportieren
  const stranger = await apiAs(browser, ["Doku.Nutzer"], `Fremd ${stamp}`);
  const denied = await stranger.post(
    `/api/doku/pages/${main.id}/export/vorschau`,
    { data: {}, headers: HEADERS },
  );
  expect(denied.status()).toBe(404);
  expect(blocked).toEqual([]);
});

test("Doku: Verweis auf eine Abteilung und Rückverweis auf ihrer Seite", async ({
  page,
  browser,
}, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}`.replace(/\s+/g, "-");
  const s = await setup(browser, stamp);
  const roles = ["Doku.Nutzer", "Bestand.Reader", "Bestand.Editor"];
  const editor = await apiAs(browser, roles, s.editor);
  const name = `Werkstatt ${stamp}`;
  const added = await editor.post("/api/inventory/departments", {
    data: { name },
    headers: HEADERS,
  });
  expect(added.status()).toBe(201);
  const { departments } = (await (
    await editor.get("/api/inventory/master-data")
  ).json()) as { departments: { id: number; name: string }[] };
  const departmentId = departments.find((entry) => entry.name === name)!.id;
  const made = await editor.post("/api/doku/pages", {
    data: { space_id: s.spaceId, title: `Abläufe ${stamp}` },
    headers: HEADERS,
  });
  const pageId = ((await made.json()) as { id: string }).id;

  await loginAs(page, roles, s.editor);
  await page.goto(`/doku/seite/${pageId}`);
  await expect(
    page.getByText("Live · wird automatisch gespeichert"),
  ).toBeVisible({ timeout: 10_000 });
  const content = page.getByRole("textbox", { name: "Inhalt der Seite" });
  await content.click();
  await content.pressSequentially("Gilt für: ");
  await page
    .getByRole("button", { name: "Verweis auf Ticket, Gerät, Projekt …" })
    .click();
  const picker = page.getByRole("dialog", { name: "Verweis einfügen" });
  await pickChoice(picker, "Art", "Abteilung");
  await picker.getByRole("combobox", { name: "Suchen" }).fill(name);
  await picker.getByRole("option", { name: new RegExp(name) }).click();
  await expect(
    content.getByRole("link", { name: new RegExp(name) }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Rückverweis auf der Seite der Abteilung (Speichern abwarten)
  await expect
    .poll(
      async () =>
        (
          (await (
            await editor.get(
              `/api/doku/backlinks?kind=abteilung&id=${departmentId}`,
            )
          ).json()) as unknown[]
        ).length,
      { timeout: 15_000 },
    )
    .toBe(1);
  await page.goto(`/bestand/abteilungen/${departmentId}`);
  await page
    .getByRole("navigation", { name: "Bereiche der Abteilung" })
    .getByRole("link", { name: "Doku (1)" })
    .click();
  await expect(
    page.getByRole("link", { name: `Abläufe ${stamp}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await editor.delete(`/api/inventory/departments/${departmentId}`, {
    headers: HEADERS,
  });
});
