import { expect } from "@playwright/test";
import {
  BASE_URL,
  expectNoA11yViolations,
  loginAs,
  pickChoice,
  pickFromList,
} from "./helpers";
import { test } from "./shared";

const ORIGIN = new URL(BASE_URL).origin;

// Die Rahmen je Geschäftsjahr gelten für alle; diese Tests setzen und löschen sie.
test.use({ shared: "budget-rahmen" });

test("Rahmen eintragen und Planart beim Anlegen vorschlagen", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await loginAs(page, ["Budget.Manager"], "Rita Rahmen");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const settings = await (
    await page.request.get("/api/budget/settings")
  ).json();
  const next: number = settings.current_year + 1;
  // Ein Rahmen aus einem früheren Lauf stört nicht: vorher entfernen.
  await page.request.delete(`/api/budget/frames/${next}`, { headers });
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: { number: `R${suffix}`, name: `Rahmen ${suffix}`, kind: "laufend" },
      headers,
    })
  ).json();
  await page.request.post("/api/budget/partners", {
    data: { name: `Planart Partner ${suffix}` },
    headers,
  });

  await page.goto("/budget/einstellungen");
  const frames = page.getByRole("list", { name: /^Rahmen je / });
  await expect(frames.getByRole("listitem")).toHaveCount(5);
  await frames
    // Gilt ein Rahmen aus dem laufenden Jahr weiter, heißt der Knopf „ändern“
    .getByRole("button", {
      name: new RegExp(`^Rahmen .*${next}.* (eintragen|ändern)$`),
    })
    .click();
  await frames.getByLabel(new RegExp(`^Rahmen .*${next}`)).fill("500.000");
  await frames.getByRole("button", { name: "Speichern" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: /ist 500\.000,00/ }),
  ).toBeInViewport();
  await expectNoA11yViolations(page);

  await page.goto("/budget/posten");
  await page.getByRole("button", { name: "Posten hinzufügen" }).click();
  const form = page.getByRole("dialog", { name: "Posten hinzufügen" });
  await form
    .getByRole("textbox", { name: /^Bezeichnung/ })
    .fill(`Ersatz ${suffix}`);
  await pickChoice(form, "Konto", `R${suffix} Rahmen ${suffix}`);
  await pickFromList(form, /^Partner/, `Planart Partner ${suffix}`);
  await form
    .getByRole("group", { name: /^Erwartete Kosten/ })
    .getByRole("textbox", { name: /^Betrag/ })
    .fill("800,00");
  // Einmalig im laufenden Jahr: Vorschlag „Ungeplant“
  const plan = form.getByRole("group", { name: /^Planart/ });
  await expect(plan.getByRole("button", { name: "Ungeplant" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    form.getByText(/Vorschlag der Werkbank: Ungeplant/),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Posten anlegen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "ist gespeichert" }),
  ).toBeInViewport();
  // Die Ansicht des neuen Postens nennt die Planart (Blatt von rechts).
  await expect(
    page.getByRole("dialog", { name: `Ersatz ${suffix}` }),
  ).toContainText("Ungeplant");
  await expectNoA11yViolations(page);
  await page.request.delete(`/api/budget/frames/${next}`, { headers });
  expect(account.id).toBeGreaterThan(0);
});

test("Übersicht zeigt Planung und Ist nach Planart", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, ["Budget.Manager"], "Petra Plan");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const settings = await (
    await page.request.get("/api/budget/settings")
  ).json();
  const year: number = settings.current_year;
  const before = (
    await (await page.request.get("/api/budget/frames")).json()
  ).find((entry: { year: number }) => entry.year === year);
  await page.request.put(`/api/budget/frames/${year}`, {
    data: { amount_cents: 999_999_900 },
    headers,
  });
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `U${suffix}`,
        name: `Ungeplant ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Plan Partner ${suffix}` },
      headers,
    })
  ).json();
  const created = await page.request.post("/api/budget/items", {
    data: {
      account_id: account.id,
      partner_id: partner.id,
      name: `Notfall ${suffix}`,
      amount_cents: 50_000,
      start_year: year,
      end_year: year,
    },
    headers,
  });
  expect((await created.json()).plan_type).toBe("ungeplant");

  await page.goto("/budget");
  const planning = page.getByRole("region", { name: /^Planung und Ist/ });
  // Ganzer Text: Ist sonst nichts geplant, steht der Betrag mit „+“ auch beim Puffer
  await expect(planning.getByText(/^9\.999\.999,00\s€$/)).toBeVisible();
  const table = planning.getByRole("table", { name: /je Planart/ });
  await expect(
    table.getByRole("rowheader", { name: /Puffer für Ungeplantes/ }),
  ).toBeVisible();
  await expect(
    planning.getByRole("link", { name: `Notfall ${suffix}` }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await table
    .getByRole("row", { name: /^Ungeplant/ })
    .getByRole("link", { name: /Posten$/ })
    .click();
  await expect(page).toHaveURL(/\/budget\/posten\?planart=ungeplant/);
  await page.getByLabel("Suchen").fill(suffix);
  await expect(page.getByText(/^1 von \d+ Budgetposten/)).toBeVisible();

  if (before) {
    await page.request.put(`/api/budget/frames/${year}`, {
      data: { amount_cents: before.amount_cents, note: before.note },
      headers,
    });
  } else {
    await page.request.delete(`/api/budget/frames/${year}`, { headers });
  }
});

test("Jahresplanung: abweichend planen, fester Rahmen", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAs(page, ["Budget.Manager"], "Jana Jahr");
  const headers = { Origin: ORIGIN };
  const suffix = `${Date.now()}`.slice(-6);
  const settings = await (
    await page.request.get("/api/budget/settings")
  ).json();
  // Ein künftiges Jahr, damit andere Tests den Rahmen nicht sehen
  const year: number = settings.current_year + 3;
  const account = await (
    await page.request.post("/api/budget/accounts", {
      data: {
        number: `J${suffix}`,
        name: `Planung ${suffix}`,
        kind: "laufend",
      },
      headers,
    })
  ).json();
  const partner = await (
    await page.request.post("/api/budget/partners", {
      data: { name: `Planung Partner ${suffix}` },
      headers,
    })
  ).json();
  await page.request.post("/api/budget/items", {
    data: {
      account_id: account.id,
      partner_id: partner.id,
      name: `Vorhaben ${suffix}`,
      amount_cents: 400_000,
      start_year: year,
      end_year: year,
      plan_type: "geplant",
    },
    headers,
  });
  // Bewusst zu klein: die Überschreitung steht sachlich beim Puffer
  await page.request.put(`/api/budget/frames/${year}`, {
    data: { amount_cents: 100 },
    headers,
  });

  await page.goto(`/budget/jahresplanung?jahr=${year}`);
  await expect(
    page.getByRole("heading", { level: 1, name: /^Jahresplanung/ }),
  ).toBeVisible();
  await page.getByLabel("Suchen").fill(suffix);
  const table = page.getByRole("region", { name: "Plan je Budgetposten" });
  const row = table.getByRole("row", {
    name: new RegExp(`Vorhaben ${suffix}`),
  });
  await expect(row).toContainText("Betrag am Posten");
  await expectNoA11yViolations(page);

  await row.getByRole("button", { name: `Vorhaben ${suffix}` }).click();
  const sheet = page.getByRole("dialog", {
    name: `Plan für Vorhaben ${suffix}`,
  });
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Abweichend planen" }).click();
  const form = page.getByRole("dialog", { name: "Abweichend planen" });
  await form.getByLabel(/^Plan /).fill("4.500");
  await form.getByLabel(/^Grund/).fill("Angebot liegt höher");
  await expectNoA11yViolations(page);
  await form.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText(/ist mit 4\.500,00\s€ geplant/)).toBeVisible();
  await expectNoA11yViolations(page);
  await sheet.getByRole("button", { name: "Detail schließen" }).click();
  await expect(row).toContainText("abweichend geplant");

  // Kein Bewilligen und Festschreiben: der Rahmen ist fest
  const sums = page.getByRole("region", { name: "Rahmen und Puffer" });
  await expect(sums).toContainText("fest");
  await expect(sums).toContainText(/mehr geplant als im Rahmen/);
  await expect(
    page.getByRole("button", { name: /festschreiben/i }),
  ).toHaveCount(0);

  await page.request.delete(`/api/budget/frames/${year}`, { headers });
});
