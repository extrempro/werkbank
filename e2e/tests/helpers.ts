import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

export const BASE_URL = process.env.BASE_URL ?? "http://localhost:8080";
export const WCAG_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
];

let personScope: string | null = null;

/** Setzt `shared.ts`: Tests mit gemeinsamer Sperre teilen sich ihre Personen. */
export function usePersonScope(scope: string | null) {
  personScope = scope;
}

/**
 * Kennung einer Testperson. Die Rechte hängen in der Werkbank an der Person, und jede Anmeldung
 * setzt sie neu. Melden sich zwei Worker gleichzeitig als dieselbe Person an, verliert eine
 * davon mitten im Test ihre Rechte. Deshalb hat jeder Worker eigene Personen; der erste (und
 * damit ein Lauf mit einem Worker) behält die Kennung ohne Zusatz.
 */
export function personId(name: string): string {
  const id = name.toLowerCase().replace(/\s+/g, "-");
  if (personScope) {
    return `${id}-${personScope}`;
  }
  const worker = test.info().parallelIndex;
  return worker === 0 ? id : `${id}-w${worker}`;
}

/** Gewählte Ansichten am Konto (Sortierung, Schalter der Racks und Grundrisse) */
export const VIEWS_API = "**/api/ansichten";

/**
 * Anmeldung über den Test-Login (nur in der Testumgebung aktiv).
 *
 * Viele Tests teilen sich eine Person. Damit die Sortierung aus dem einen nicht im nächsten gilt,
 * merkt sich hier nur der Browser die Ansichten; `ansichten.spec.ts` prüft sie mit dem Server.
 */
export async function loginAs(
  page: Page,
  roles: string[],
  name = "Erika Beispiel",
) {
  await page.context().unroute(VIEWS_API);
  await page
    .context()
    .route(VIEWS_API, (route) => route.fulfill({ json: { werte: {} } }));
  const response = await page.request.post("/auth/test-login", {
    data: { oid: personId(name), name, roles },
    headers: { Origin: new URL(BASE_URL).origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
}

/** Barrierefreiheit nach WCAG 2.2 AA mit axe-core: keine Verstöße. */
export async function expectNoA11yViolations(page: Page) {
  // Inhalt läuft absichtlich unter der festen Kopfzeile durch. Ist die Seite gerade gescrollt,
  // meldet axe Knöpfe darunter als „teilweise verdeckt“ (target-size); geprüft wird deshalb
  // immer im Zustand ganz oben.
  await page.evaluate(() => window.scrollTo(0, 0));
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations,
    JSON.stringify(results.violations, null, 2),
  ).toEqual([]);
  // Breite Tabellen (design.md): Nichts macht die Seite breiter als den Bildschirm
  const overflow = await page.evaluate(() => {
    const extra = document.documentElement.scrollWidth - window.innerWidth;
    if (extra <= 1) {
      return null;
    }
    const wide = [...document.querySelectorAll<HTMLElement>("main *")]
      .filter(
        (node) => node.getBoundingClientRect().right > window.innerWidth + 1,
      )
      .slice(0, 3)
      .map((node) => `${node.tagName.toLowerCase()}.${node.className}`);
    return `Seite ${extra}px breiter als der Bildschirm: ${wide.join(", ")}`;
  });
  expect(overflow, overflow ?? "").toBeNull();
  await expectControlsApart(page);
}

/**
 * Abstände (design.md „Abstände“): Sichtbare Bedienelemente berühren sich nicht und haben
 * mindestens 4 px Luft. Ausgenommen sind Elemente ineinander (z. B. „Suche leeren“ im Feld)
 * und Gruppen, die bewusst verbunden sind (`data-abstand="verbunden"` am Behälter).
 */
export async function expectControlsApart(page: Page) {
  const touching = await page.evaluate(() => {
    const MIN = 4;
    const selector =
      'button, a.button, [role="button"], input:not([type="hidden"]), select, textarea';
    const roots = [
      ...document.querySelectorAll<HTMLElement>(
        'main, [role="dialog"], [role="alertdialog"]',
      ),
    ];
    const clipped = (node: HTMLElement, box: DOMRect) => {
      let { left, right, top, bottom } = box;
      for (let at = node.parentElement; at; at = at.parentElement) {
        if (at === document.body || at === document.documentElement) break;
        if (/auto|scroll/.test(getComputedStyle(at).overflowY)) {
          const area = at.getBoundingClientRect();
          left = Math.max(left, area.left);
          right = Math.min(right, area.right);
          top = Math.max(top, area.top);
          bottom = Math.min(bottom, area.bottom);
        }
      }
      return new DOMRect(left, top, right - left, bottom - top);
    };
    const seen = new Set<HTMLElement>();
    const items: { node: HTMLElement; box: DOMRect }[] = [];
    for (const root of roots) {
      for (const node of root.querySelectorAll<HTMLElement>(selector)) {
        if (seen.has(node)) continue;
        seen.add(node);
        if (
          node.closest(
            '[data-abstand="verbunden"], .segmented, [aria-hidden="true"], [inert]',
          )
        )
          continue;
        const box = node.getBoundingClientRect();
        if (box.width < 6 || box.height < 6) continue;
        // Geprüft wird, was im Bildschirm steht (wie bei axe nach dem Scrollen nach oben)
        if (
          box.bottom < 0 ||
          box.top > window.innerHeight ||
          box.right < 0 ||
          box.left > window.innerWidth
        )
          continue;
        // Reiter und Einträge von Menüs, Listen und Bäumen liegen bewusst aneinander
        if (
          node.closest(
            '[role="tab"], [role="menuitem"], [role="option"], [role="treeitem"]',
          )
        )
          continue;
        // Nur, was man wirklich sieht: in der Mitte nicht verdeckt oder weggescrollt
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        if (!hit || !(node === hit || node.contains(hit) || hit.contains(node)))
          continue;
        const style = getComputedStyle(node);
        if (style.visibility === "hidden" || Number(style.opacity) === 0)
          continue;
        if (style.position === "absolute" && style.clip.startsWith("rect"))
          continue;
        // Info-Symbol: sichtbar ist der Kreis (16 px), die größere Tippfläche zählt nicht
        const shown = node.classList.contains("info-tip-button")
          ? (node.querySelector(".info-tip-i")?.getBoundingClientRect() ?? box)
          : box;
        // In einer Fläche, die in sich rollt, zählt nur, was darin zu sehen ist
        const visible = clipped(node, shown);
        if (visible.width <= 0 || visible.height <= 0) continue;
        items.push({ node, box: visible });
      }
    }
    // Ebene: nächster Vorfahr mit fester, haftender oder absoluter Lage. Leisten, Blätter
    // und Klapplisten liegen über dem Inhalt; dort zählt kein Abstand zum Inhalt darunter.
    const layers = new Map<Element, Element | null>();
    const layerOfAncestor = (start: Element | null): Element | null => {
      if (!start) return null;
      if (layers.has(start)) return layers.get(start) ?? null;
      const position = getComputedStyle(start).position;
      const found =
        position === "fixed" || position === "sticky" || position === "absolute"
          ? start
          : layerOfAncestor(start.parentElement);
      layers.set(start, found);
      return found;
    };
    // Ein haftender Knopf selbst (z. B. „×“ im Blatt) schwebt über dem gescrollten Inhalt
    const layer = (node: HTMLElement): Element | null => {
      const own = getComputedStyle(node).position;
      return own === "sticky" || own === "fixed"
        ? node
        : layerOfAncestor(node.parentElement);
    };
    const name = (node: HTMLElement) =>
      `${node.tagName.toLowerCase()} „${(node.getAttribute("aria-label") ?? node.textContent ?? node.getAttribute("name") ?? "").trim().slice(0, 30)}“`;
    const out: string[] = [];
    // Nach oben sortiert: nur Paare vergleichen, die sich in der Höhe nahekommen
    items.sort((x, y) => x.box.top - y.box.top);
    for (let i = 0; i < items.length && out.length < 5; i++) {
      for (let j = i + 1; j < items.length && out.length < 5; j++) {
        const a = items[i]!;
        const b = items[j]!;
        if (b.box.top >= a.box.bottom + MIN) break;
        if (a.node.contains(b.node) || b.node.contains(a.node)) continue;
        if (layer(a.node) !== layer(b.node)) continue;
        const inside = (x: DOMRect, y: DOMRect) =>
          x.left <= y.left &&
          x.right >= y.right &&
          x.top <= y.top &&
          x.bottom >= y.bottom;
        if (inside(a.box, b.box) || inside(b.box, a.box)) continue;
        // Zeilen einer Liste untereinander (Einträge, Baum) trennt der Rahmen der Zeile
        const rowA = a.node.closest("li");
        const rowB = b.node.closest("li");
        if (
          rowA &&
          rowB &&
          rowA !== rowB &&
          (rowA.parentElement === rowB.parentElement ||
            rowA.contains(rowB) ||
            rowB.contains(rowA))
        ) {
          const besides =
            Math.min(a.box.bottom, b.box.bottom) >
            Math.max(a.box.top, b.box.top);
          if (!besides) continue;
        }
        const dx =
          Math.max(a.box.left, b.box.left) - Math.min(a.box.right, b.box.right);
        const dy =
          Math.max(a.box.top, b.box.top) - Math.min(a.box.bottom, b.box.bottom);
        // dx < 0: nebeneinander in derselben Höhe überlappend; dy < 0 entsprechend
        const tooClose = (dy < 0 && dx < MIN) || (dx < 0 && dy < MIN);
        if (tooClose) {
          out.push(
            `${name(a.node)} und ${name(b.node)}: ${Math.round(Math.max(dx, dy))} px`,
          );
        }
      }
    }
    return out;
  });
  expect(
    touching,
    `Bedienelemente ohne Abstand:\n${touching.join("\n")}`,
  ).toEqual([]);
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Name eines Menüpunkts: am Anfang der Text, danach höchstens Zähler oder Bereich. */
export function itemName(label: string): RegExp {
  return new RegExp(`^${escape(label)}(\\s|$)`);
}

function areaName(label: string): RegExp {
  return new RegExp(`^${escape(label)}\\s*(,|$)`);
}

/** Handy-Ansicht (bis 760 px): Leiste unten statt Bereichsleiste und Seitenmenü. */
export function isPhone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) <= 760;
}

/** Wartet, bis die Oberfläche nach der Anmeldung geladen ist. */
async function ready(page: Page) {
  await page.getByRole("button", { name: /^Benachrichtigungen/ }).waitFor();
}

/**
 * Menü mit den Seiten des aktuellen Bereichs: am Computer das Seitenmenü links,
 * am Handy das Blatt „Menü“ (wird dafür geöffnet).
 */
export async function openMenu(page: Page): Promise<Locator> {
  await ready(page);
  if (!isPhone(page)) {
    const menu = page.getByRole("navigation", { name: /^Seiten:/ });
    if (!(await menu.isVisible())) {
      await page.getByRole("button", { name: "Menü ausklappen" }).click();
    }
    return menu;
  }
  const sheet = page
    .getByRole("dialog", { name: /.+/ })
    .filter({ has: page.locator(".sheet-body") });
  if (!(await sheet.isVisible())) {
    await page
      .getByRole("navigation", { name: "Schnellzugriff" })
      .getByRole("button", { name: "Menü" })
      .click();
  }
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Wechselt in einen Bereich (voller Name) und öffnet dort eine Seite. */
export async function openPage(page: Page, area: string, label: string) {
  await ready(page);
  if (area === "Verwaltung") {
    // Die Verwaltung steht im Kontomenü, ihre Seiten dann im Menü des Bereichs
    const account = await openAccountMenu(page);
    await account.getByRole("menuitem", { name: "Verwaltung" }).click();
    await expect(page).toHaveURL(/\/verwaltung$/);
    if (label === "Allgemein") {
      return;
    }
    const menu = await openMenu(page);
    await menu
      .getByRole("link", { name: itemName(label) })
      .first()
      .click();
    if (isPhone(page)) {
      await expect(menu).toBeHidden();
    }
    return;
  }
  if (!isPhone(page)) {
    await page
      .getByRole("navigation", { name: "Bereiche" })
      .getByRole("link", { name: areaName(area) })
      .click();
    const menu = await openMenu(page);
    const link = menu.getByRole("link", { name: itemName(label) }).first();
    if ((await link.getAttribute("aria-current")) !== "page") {
      await link.click();
    }
    return;
  }
  const sheet = await openMenu(page);
  const back = sheet.getByRole("button", { name: "Alle Bereiche" });
  if (await back.isVisible()) {
    await back.click();
  }
  await sheet.getByRole("button", { name: areaName(area) }).click();
  await sheet
    .getByRole("link", { name: itemName(label) })
    .first()
    .click();
  await expect(sheet).toBeHidden();
}

/** Öffnet das Kontomenü oben rechts und gibt es zurück. */
export async function openAccountMenu(page: Page): Promise<Locator> {
  await ready(page);
  await page.getByRole("button", { name: /^Konto und Einstellungen/ }).click();
  const menu = page.getByRole("menu", { name: "Konto" });
  await expect(menu).toBeVisible();
  return menu;
}

/** Volle Namen aller Bereiche in der Bereichsleiste bzw. im Menü (ohne Handbuch und Verwaltung). */
export async function areaNames(page: Page): Promise<string[]> {
  await ready(page);
  const strip = (name: string | null) =>
    (name ?? "").replace(/, offene Aufgaben$/, "").trim();
  if (!isPhone(page)) {
    // Sichtbar steht der Kurzname, der volle Name steht für Screenreader daneben.
    const labels = page
      .getByRole("navigation", { name: "Bereiche" })
      .locator("a.area-link .visually-hidden");
    return (await labels.allTextContents()).map(strip);
  }
  const sheet = await openMenu(page);
  const back = sheet.getByRole("button", { name: "Alle Bereiche" });
  if (await back.isVisible()) {
    await back.click();
  }
  const labels = sheet.locator(".sheet-area .nav-label");
  await expect(labels.first()).toBeVisible();
  const names = (await labels.allTextContents())
    .map(strip)
    .filter((name) => name !== "Handbuch");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  return names;
}

/** Öffnet das Handbuch über das Kontomenü oben rechts (auf allen Geräten). */
export async function openHandbook(page: Page) {
  const account = await openAccountMenu(page);
  await account.getByRole("menuitem", { name: "Handbuch" }).click();
}

/**
 * Status über einer Liste wählen (gemeinsame Filterzeile): am Computer und Tablet ein Chip
 * „Name · Anzahl“, am Handy und in Listen mit fester Breite eine Auswahl.
 */
export async function chooseStatus(page: Page, label: string, option: string) {
  const select = page.getByRole("combobox", { name: label, exact: true });
  // Am Handy und in Listen mit fester Breite (z. B. Evergreen) ist der Status eine Auswahl
  await expect(
    select.or(page.getByRole("group", { name: label, exact: true })).first(),
  ).toBeVisible();
  if (isPhone(page) || (await select.count()) > 0) {
    const value = await select
      .getByRole("option", { name: new RegExp(`^${escape(option)}( ·|$)`) })
      .getAttribute("value");
    await select.selectOption(value ?? "");
  } else {
    await page
      .getByRole("group", { name: label, exact: true })
      .getByRole("button", { name: new RegExp(`^${escape(option)}( ·|$)`) })
      .click();
  }
}

/** Prüft, welcher Status über einer Liste gewählt ist. */
export async function expectStatus(page: Page, label: string, option: string) {
  const name = new RegExp(`^${escape(option)}( ·|$)`);
  const select = page.getByRole("combobox", { name: label, exact: true });
  await expect(
    select.or(page.getByRole("group", { name: label, exact: true })).first(),
  ).toBeVisible();
  if (isPhone(page) || (await select.count()) > 0) {
    await expect(select.locator("option:checked")).toHaveText(name);
  } else {
    await expect(
      page
        .getByRole("group", { name: label, exact: true })
        .getByRole("button", { name }),
    ).toHaveAttribute("aria-pressed", "true");
  }
}

/**
 * Ein weiteres Filterfeld setzen: am Computer und Tablet in der Filterzeile, am Handy im Blatt
 * „Weitere Filter“, das danach mit „Fertig“ schließt.
 */
export async function chooseFilter(page: Page, label: string, option: string) {
  if (isPhone(page)) {
    await page.getByRole("button", { name: /^Weitere Filter/ }).click();
    const sheet = page.getByRole("dialog");
    await sheet
      .getByRole("combobox", { name: label, exact: true })
      .selectOption({ label: option });
    await sheet.getByRole("button", { name: "Fertig" }).click();
  } else {
    await page
      .getByRole("combobox", { name: label, exact: true })
      .selectOption({ label: option });
  }
}

/** Sortieren oder Gruppieren wählen; am Handy über den Knopf „Ansicht“ und sein Blatt. */
export async function chooseView(
  page: Page,
  label: "Sortieren" | "Gruppieren",
  value: string,
) {
  if (isPhone(page)) {
    await page.getByRole("button", { name: /^Ansicht/ }).click();
    const sheet = page.getByRole("dialog", { name: "Ansicht" });
    await sheet.getByLabel(label).selectOption(value);
    await sheet.getByRole("button", { name: "Fertig" }).click();
  } else {
    await page.getByLabel(label).selectOption(value);
  }
}

/** Bestätigungsdialog abwarten, optional auf Barrierefreiheit prüfen und mit `action` bestätigen. */
export async function confirmDialog(
  page: Page,
  action: string,
  checkA11y = false,
) {
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  if (checkA11y) {
    await expectNoA11yViolations(page);
  }
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Eintrag in einer Auswahl mit Suche wählen (Raum, Stelle, Partner …). */
export async function pickFromList(
  scope: Locator,
  label: RegExp,
  text: string,
) {
  const box = scope.getByRole("combobox", { name: label });
  await box.fill(text);
  // Nur im Fenster des Felds suchen (eine Filterauswahl daneben hat oft dieselben Werte)
  await scope
    .getByRole("listbox", { name: label })
    .getByRole("option", { name: new RegExp(escapeRegExp(text)) })
    .click();
}

/**
 * Wählt in einer Auswahl nach Anzahl (`ListChoice`, `FixedChoice`): bis vier Möglichkeiten
 * Auswahlkarten oder Knopfleiste, ab fünf ein Suchfeld mit schwebendem Fenster (ist schon
 * etwas gewählt, erst „Ändern“).
 */
export async function pickChoice(scope: Locator, label: string, text: string) {
  const group = scope.getByRole("group", { name: label, exact: true });
  const change = scope.getByRole("button", {
    name: new RegExp(`^${escapeRegExp(label)} ändern`),
  });
  const search = scope.getByRole("combobox", {
    name: new RegExp(`^${escapeRegExp(label)}`),
  });
  // Welche Form es wird, steht erst fest, wenn die Daten geladen sind
  await expect(group.or(change).or(search).first()).toBeVisible();
  if ((await group.count()) > 0) {
    const name = new RegExp(escapeRegExp(text));
    if ((await group.getByRole("radio").count()) > 0) {
      await group.getByRole("radio", { name }).check();
    } else {
      await group.getByRole("button", { name }).click();
    }
    return;
  }
  if ((await change.count()) > 0) {
    await change.click();
  }
  await pickFromList(scope, new RegExp(`^${escapeRegExp(label)}`), text);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Am Ende der Seite steht die Leiste der Mehrfachauswahl unter der Liste, nicht darüber. */
export async function expectSelectionBarBelowList(page: Page) {
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const covered = await page.locator(".selection-bar").evaluate((bar) => {
    const before = bar.previousElementSibling?.getBoundingClientRect();
    return before ? before.bottom - bar.getBoundingClientRect().top : 0;
  });
  expect(
    covered,
    "Leiste verdeckt das Ende der Liste (px)",
  ).toBeLessThanOrEqual(0);
}
