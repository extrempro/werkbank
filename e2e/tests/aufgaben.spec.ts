import { expect, test, type Locator, type Page } from "@playwright/test";
import { BASE_URL, expectNoA11yViolations, isPhone, loginAs } from "./helpers";

test("Aufgaben: Fenster in der Kopfzeile bzw. Blatt am Handy, gefilterter Link", async ({
  page,
}, testInfo) => {
  const origin = { Origin: new URL(BASE_URL).origin };
  // Eine neue Rückmeldung ergibt für Admins die Aufgabe „Neue Rückmeldung sichten“
  const person = `Aufgabe ${testInfo.project.name} ${Date.now().toString(36)}`;
  await loginAs(page, ["Bestand.Reader"], person);
  await page.goto("/");
  const created = await page.request.post("/api/feedback", {
    data: {
      kind: "idee",
      text: `Idee für die Aufgaben ${Date.now()}`,
      page: "/",
    },
    headers: origin,
  });
  expect(created.ok(), await created.text()).toBe(true);

  await loginAs(page, ["Werkbank.Admin"], "Ada Admin");
  await page.goto("/bestand");
  const phone = isPhone(page);
  const opener = phone
    ? page
        .getByRole("navigation", { name: "Schnellzugriff" })
        .getByRole("button", { name: /^Aufgaben/ })
    : page.getByRole("button", { name: /^Meine Aufgaben/ });
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await opener.click();
  const panel = phone
    ? page.getByRole("dialog", { name: "Meine Aufgaben" })
    : page.getByRole("region", { name: "Meine Aufgaben" });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("heading", { name: "Zum Abarbeiten" }),
  ).toBeVisible();
  await expect(panel.getByText(/^Rückmeldungen · /).first()).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Alle Aufgaben auf der Startseite" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Esc schließt, der Fokus kehrt zum Knopf zurück (am PC und Tablet)
  if (!phone) {
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
  }
  const reviewLink = panel.getByRole("link", {
    name: /^Neue Rückmeldungen? sichten$/,
  });
  try {
    await reviewLink.click({ timeout: 10_000 });
  } catch (error) {
    // Vorübergehende Diagnose: Der Klick scheitert in der CI beim ersten Versuch, obwohl der Link
    // sichtbar ist. Zustand ins Log schreiben, danach wie bisher scheitern.
    await logDiagnosis(page, panel);
    throw error;
  }
  await expect(page).toHaveURL(/\/verwaltung\/rueckmeldungen\?ansicht=neu$/);
  await expect(panel).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 1, name: "Rückmeldungen" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
});

async function logDiagnosis(page: Page, panel: Locator) {
  const lines: string[] = [];
  const add = (label: string, value: unknown) =>
    lines.push(`DIAG ${label}: ${JSON.stringify(value)}`);
  const safe = async <T>(work: () => Promise<T>) =>
    work().catch(
      (failure: unknown) => `Fehler: ${String(failure).slice(0, 200)}`,
    );
  add("url", page.url());
  add("seiten", page.context().pages().length);
  add("frames", page.frames().length);
  add(
    "dokument",
    await safe(() =>
      page.evaluate(() => ({
        visibility: document.visibilityState,
        focus: document.hasFocus(),
        active: document.activeElement?.outerHTML.slice(0, 160),
      })),
    ),
  );
  add(
    "frame laeuft",
    await safe(() =>
      page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            let done = false;
            requestAnimationFrame(() => {
              done = true;
              resolve("ja");
            });
            setTimeout(() => {
              if (!done) resolve("nein, requestAnimationFrame steht");
            }, 1000);
          }),
      ),
    ),
  );
  add(
    "region rolle",
    await safe(() =>
      page.getByRole("region", { name: "Meine Aufgaben" }).count(),
    ),
  );
  add(
    "region rolle inkl. verborgen",
    await safe(() =>
      page
        .getByRole("region", { name: "Meine Aufgaben", includeHidden: true })
        .count(),
    ),
  );
  add("panel", await safe(() => panel.count()));
  add(
    "links im panel (rolle)",
    await safe(() => panel.getByRole("link").allInnerTexts()),
  );
  const variants: Record<string, Locator> = {
    "panel regex": panel.getByRole("link", {
      name: /^Neue Rückmeldungen? sichten$/,
    }),
    "panel regex ohne anker": panel.getByRole("link", { name: /Rückmeldung/ }),
    "panel text": panel.getByRole("link", { name: "Neue Rückmeldung sichten" }),
    "panel text exakt": panel.getByRole("link", {
      name: "Neue Rückmeldung sichten",
      exact: true,
    }),
    "seite regex": page.getByRole("link", {
      name: /^Neue Rückmeldungen? sichten$/,
    }),
    "panel a hasText": panel.locator("a").filter({ hasText: /Rückmeldung/ }),
    "panel gettext": panel.getByText("Neue Rückmeldung sichten"),
  };
  for (const [label, locator] of Object.entries(variants)) {
    add(`zahl ${label}`, await safe(() => locator.count()));
  }
  add(
    "aria name",
    await safe(() => panel.getByRole("link").first().ariaSnapshot()),
  );
  // Gleiches noch einmal nach kurzer Pause: Ändert sich das Ergebnis mit der Zeit?
  await page.waitForTimeout(2000);
  add(
    "zahl panel regex nach 2 s",
    await safe(() => variants["panel regex"]!.count()),
  );
  add(
    "links seitenweit (rolle)",
    await safe(() =>
      page.getByRole("link", { name: /Rückmeldung/ }).allInnerTexts(),
    ),
  );
  add(
    "dom",
    await safe(() =>
      page.evaluate(() => {
        const panels = [
          ...document.querySelectorAll<HTMLElement>(".tasks-panel"),
        ];
        return panels.map((node) => {
          const label = node.getAttribute("aria-labelledby") ?? "";
          const links = [...node.querySelectorAll<HTMLAnchorElement>("a")].map(
            (a) => {
              const style = getComputedStyle(a);
              const text = a.textContent ?? "";
              return {
                text,
                nfc: text === text.normalize("NFC"),
                codes: [...text]
                  .filter((c) => c.charCodeAt(0) > 126)
                  .map((c) => c.charCodeAt(0)),
                display: style.display,
                visibility: style.visibility,
                box: a.getBoundingClientRect().toJSON(),
                inert: Boolean(a.closest("[inert]")),
                hidden: Boolean(a.closest("[aria-hidden='true'], [hidden]")),
              };
            },
          );
          return {
            hidden: node.hidden,
            role: node.getAttribute("role"),
            label,
            labelCount: label
              ? document.querySelectorAll(`[id="${label}"]`).length
              : 0,
            labelText: label
              ? document.getElementById(label)?.textContent
              : null,
            inert: Boolean(node.closest("[inert]")),
            ariaHidden: Boolean(node.closest("[aria-hidden='true']")),
            links,
          };
        });
      }),
    ),
  );
  add(
    "klick ueber css",
    await safe(async () => {
      await page
        .locator(".tasks-panel a[href*='rueckmeldungen']")
        .click({ timeout: 3000, trial: true });
      return "ginge";
    }),
  );
  console.log(lines.join("\n"));
}
