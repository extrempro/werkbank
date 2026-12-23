import { expect, test } from "@playwright/test";
import {
  BASE_URL,
  confirmDialog,
  expectNoA11yViolations,
  loginAs,
} from "./helpers";

const ORIGIN = new URL(BASE_URL).origin;
const OID = "aaaaaaaa-2222-3333-4444-555555555555";
const KINDS = ["stelle", "geraete", "lizenz", "kontingent", "software"];

/** Austritte entstehen nur aus Entra; die Tests haben keine Verbindung, deshalb Beispieldaten. */
function exit(done: string[]) {
  const parts = KINDS.map((kind) => ({ kind, done: done.includes(kind) }));
  return {
    id: 5,
    person_oid: OID,
    person_name: "Pia Beispiel",
    person_upn: "pia@example.com",
    reason: "deaktiviert",
    since: "2026-12-01T08:00:00Z",
    state: "offen",
    note: "",
    parts,
    mine: true,
    closed_at: null,
    closed_by: "",
    can_decide: true,
    details: parts.map((part) => ({
      ...part,
      visible: part.kind !== "software",
      can_edit: part.kind !== "software",
      done_at: part.done ? "2026-12-02T08:00:00Z" : null,
      done_by: part.done ? "Bernd Bestand" : "",
    })),
    positions: done.includes("stelle")
      ? []
      : [
          {
            id: 4,
            number: "ST-004",
            name: "Sachbearbeitung Einkauf",
            department: "Einkauf",
            license_id: null,
            kept: false,
          },
        ],
    returns: [
      {
        id: 3,
        number: "R-003",
        person_oid: OID,
        person_name: "Pia Beispiel",
        reason: "austritt",
        state: "offen",
        entries: [
          {
            id: 9,
            hardware_id: 8,
            name: "Notebook 14 Zoll",
            kind: "Notebook",
            state: "offen",
            condition: "",
            room_id: null,
            accessories_ok: null,
            wiped: null,
          },
        ],
      },
    ],
    packages: ["E3 eingeschränkt"],
    quotas: [{ id: 2, name: "Aushilfen" }],
    software: [],
  };
}

test("Rechte und leerer Zustand", async ({ page }) => {
  await loginAs(page, ["Tenant.Reader"], "Tom Tenant");
  expect((await page.request.get("/api/inventory/exits")).status()).toBe(403);

  await loginAs(page, ["Software.Reader"], "Sina Software");
  expect((await page.request.get("/api/inventory/exits")).status()).toBe(200);
  const none = await page.request.post("/api/inventory/exits/1/none", {
    data: { reason: "kommt zurück" },
    headers: { Origin: ORIGIN },
  });
  expect(none.status()).toBe(403);
  await page.route("**/api/inventory/exits", (route) =>
    route.fulfill({ json: { exits: [] } }),
  );
  await page.goto("/bestand/austritte");
  await expect(
    page.getByRole("heading", { level: 1, name: /Austritte/ }),
  ).toBeVisible();
  await expect(page.getByText("Bisher gibt es keinen Austritt.")).toBeVisible();
  await expectNoA11yViolations(page);
});

test("Liste, Blatt und Stelle frei machen", async ({ page }) => {
  await loginAs(
    page,
    ["Bestand.Editor", "Lizenzen.Verwaltung"],
    "Bernd Bestand",
  );
  let done: string[] = [];
  let sent: unknown = null;
  await page.route("**/api/inventory/exits", (route) =>
    route.fulfill({ json: { exits: [exit(done)] } }),
  );
  await page.route("**/api/inventory/exits/5", (route) =>
    route.fulfill({ json: exit(done) }),
  );
  await page.route("**/api/inventory/exits/5/position/free", (route) => {
    sent = route.request().postDataJSON();
    done = ["stelle"];
    return route.fulfill({ json: exit(done) });
  });
  await page.goto("/bestand/austritte");
  await expect(page.getByRole("table", { name: "Austritte" })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "Pia Beispiel" }).click();
  const sheet = page.getByRole("dialog", { name: "Austritt: Pia Beispiel" });
  await expect(sheet.getByText(/Noch 5 Teile offen/)).toBeVisible();
  await expect(sheet.getByText(/Einzelheiten sieht nur/)).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: "Notebook 14 Zoll: Zurück" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);

  // Ohne Grund lässt sich „Kein Austritt“ nicht schließen
  await sheet.getByText(/^Kein Austritt, z\. B\./).click();
  const none = sheet.getByRole("button", {
    name: "Als kein Austritt schließen",
  });
  await expect(none).toBeDisabled();
  await sheet.getByLabel("Grund").fill("kommt zurück");
  await expect(none).toBeEnabled();
  await expectNoA11yViolations(page);

  await sheet
    .getByRole("button", { name: /^Stelle frei machen: ST-004/ })
    .click();
  await confirmDialog(page, "Frei machen", true);
  await expect(sheet.getByText(/Noch 4 Teile offen/)).toBeVisible();
  await expect(sheet.getByText(/Erledigt von Bernd Bestand/)).toBeVisible();
  expect(sent).toEqual({ position_id: 4 });
});
