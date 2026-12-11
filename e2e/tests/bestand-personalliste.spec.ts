import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";

const position = {
  id: 7,
  number: "ST-907",
  name: "Assistenz",
  department: "Verwaltung",
  person_name: "Anna Probe",
  hardware: 1,
};

const wechsel = {
  id: "Personalliste:2",
  sheet: "Personalliste",
  line: 2,
  name: "Anna Probe",
  cost_center: "Einkauf",
  staff_group: "Einkauf",
  title: "Einkauf",
  department: "Einkauf",
  department_new: true,
  match: "eindeutig",
  person: {
    oid: "00000000-0000-0000-0000-0000000000b1",
    name: "Anna Probe",
    upn: "anna@example.com",
    enabled: true,
    reason: "",
  },
  candidates: [],
  chosen: false,
  action: "wechsel",
  note: "",
  hints: [],
  position: null,
  current: [position],
  free: [],
  move: null,
  move_position_id: null,
};

test("IT-Bestand: Abgleich mit der Personalliste mit Kostenstellen und Wechsel", async ({
  page,
}) => {
  await loginAs(page, ["Bestand.Editor"], "Bea Bestand");
  // Ohne Entra in der Testumgebung: Kostenstellen und Vorschau aus der Attrappe
  await page.route("**/api/inventory/staff-import/cost-centers", (route) =>
    route.fulfill({
      json: {
        cost_centers: [
          {
            cost_center: "IT",
            rows: 2,
            status: "neu",
            department_id: null,
            department_name: "",
            suggestion: {
              action: "umbenennen",
              department_id: 3,
              department_name: "EDV",
              count: 2,
              total: 2,
            },
          },
        ],
        departments: [{ id: 3, name: "EDV", positions: 2 }],
        people_error: "",
      },
    }),
  );
  await page.route("**/api/inventory/staff-import/preview", (route) => {
    const body = route.request().postDataJSON() as { moves: unknown[] };
    const decided = body.moves.length > 0;
    return route.fulfill({
      json: {
        rows: [
          decided
            ? { ...wechsel, move: "anpassen", move_position_id: 7, position }
            : wechsel,
        ],
        departments: [
          {
            cost_center: "IT",
            action: "umbenennen",
            department_id: 3,
            name: "IT",
            old_name: "EDV",
          },
        ],
        extra: [
          {
            id: 21,
            number: "ST-921",
            name: "Praktikum",
            department: "Verwaltung",
            person_name: "Hans Früher",
            hardware: 0,
            kind: "name",
            workplaces: 0,
            packages: 0,
            blocker: "",
            duplicate_of: ["ST-907"],
          },
        ],
        expected: 0,
        reviews_open: 1,
        counts: decided ? { wechsel: 1 } : { wechsel: 1, wechsel_offen: 1 },
        people_error: "",
      },
    });
  });
  await page.goto("/bestand/personalliste");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Abgleich mit der Personalliste",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: /Gemerkte Zuordnungen/ }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByLabel(/Excel-Datei/)
    .setInputFiles("tests/fixtures/personalliste.xlsx");
  await expect(
    page.getByText(/übernehmen \(\d+ Zeilen\)/).first(),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page
    .getByRole("button", { name: "Weiter zu den Kostenstellen" })
    .click();
  await expect(page.getByLabel("Entscheidung für IT")).toHaveValue(
    "umbenennen",
  );
  await expect(page.getByLabel("Abteilung für IT")).toHaveValue("3");
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Weiter zur Vorschau" }).click();
  await expect(
    page.getByText("Abteilung „EDV“ wird in „IT“ umbenannt"),
  ).toBeVisible();
  const apply = page.getByRole("button", { name: "Abgleich übernehmen" });
  await expect(apply).toBeDisabled();
  await expect(page.getByText(/Noch 1 Wechsel offen/)).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByLabel("Wechsel für Anna Probe").selectOption("anpassen:7");
  await expect(apply).toBeEnabled();
  await expect(page.getByText(/Noch 1 Wechsel offen/)).toBeHidden();
  // Stellen, die nicht in der Liste stehen: mit Hinweis auf Dubletten und Entscheidung
  const extra = page.getByRole("region", {
    name: /Nicht in der Personalliste \(1\)/,
  });
  await expect(extra.getByText("Vermutlich doppelt zu ST-907")).toBeVisible();
  await expect(
    extra.getByRole("link", { name: "Zusammenführung prüfen" }),
  ).toBeVisible();
  await extra.getByLabel("Entscheidung für ST-921").selectOption("erwartet");
  await expectNoA11yViolations(page);
});

test("IT-Bestand: Abgleich Personalliste ohne Entra nicht übernehmen", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "nur einmal ausführen");
  await loginAs(page, ["Bestand.Editor"], "Bea Bestand");
  await page.goto("/bestand/personalliste");
  await page
    .getByLabel(/Excel-Datei/)
    .setInputFiles("tests/fixtures/personalliste.xlsx");
  await page
    .getByRole("button", { name: "Weiter zu den Kostenstellen" })
    .click();
  await expect(
    page.getByText(/Ohne Entra lässt sich nicht abgleichen/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Weiter zur Vorschau" }).click();
  await expect(
    page.getByRole("button", { name: "Abgleich übernehmen" }),
  ).toBeDisabled();
});

test("IT-Bestand: Leser sehen den Abgleich nicht", async ({ page }) => {
  await loginAs(page, ["Bestand.Reader"], "Lou Leser");
  await page.goto("/bestand/hardware");
  const response = await page.request.post(
    "/api/inventory/staff-import/preview",
    {
      data: {},
      headers: { Origin: new URL(page.url()).origin },
    },
  );
  expect(response.status()).toBe(403);
});
