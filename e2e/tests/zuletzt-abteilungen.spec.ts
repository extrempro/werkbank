import { expect, test } from "@playwright/test";
import { expectNoA11yViolations, loginAs } from "./helpers";
import { addDepartment, chooseDepartment, headers } from "./raeume";

test("Zuletzt verwendete Abteilungen stehen in jeder Maske oben", async ({
  page,
}, testInfo) => {
  await loginAs(page, ["Bestand.Editor", "Lizenzen.Verwaltung"], "Lena Lizenz");
  // Ab fünf Abteilungen gibt es das Suchfeld
  const run = `${testInfo.project.name} ${Date.now()}`;
  const names = ["A", "B", "C", "D", "E"].map(
    (letter) => `Zuletzt ${letter} ${run}`,
  );
  for (const name of names) {
    await addDepartment(page, name);
  }

  await page.goto("/bestand/stellen");
  await page.getByRole("button", { name: "Stelle anlegen" }).click();
  const form = page.getByRole("dialog", { name: "Stelle anlegen" });
  const recent = form.getByRole("group", { name: "Zuletzt verwendet" });
  await form.getByRole("combobox", { name: "Abteilung" }).click();
  await expect(form.getByRole("option").first()).toBeVisible();
  await expect(recent).toHaveCount(0);
  await chooseDepartment(form, names[3]!);
  await chooseDepartment(form, names[1]!);
  await form.getByRole("button", { name: /^Abteilung ändern/ }).click();
  await expect(recent.getByRole("option")).toHaveText([names[1]!, names[3]!]);
  await expectNoA11yViolations(page);

  // Andere Maske, dieselbe Liste
  await page.goto("about:blank");
  await page.goto("/m365/lizenzverwaltung/kontingente");
  await page.getByRole("button", { name: "Kontingent anlegen" }).click();
  const quota = page.getByRole("dialog", { name: "Kontingent anlegen" });
  await quota.getByRole("combobox", { name: /^Abteilung/ }).click();
  const first = quota
    .getByRole("group", { name: "Zuletzt verwendet" })
    .getByRole("option")
    .first();
  await expect(first).toHaveText(names[1]!);
  await first.click();
  await expect(
    quota.getByRole("button", { name: `Abteilung ändern: ${names[1]}` }),
  ).toBeVisible();

  // Andere Tests rechnen mit wenigen Abteilungen
  const { departments } = (await (
    await page.request.get("/api/inventory/master-data")
  ).json()) as { departments: { id: number; name: string }[] };
  for (const entry of departments.filter(({ name }) => names.includes(name))) {
    const response = await page.request.delete(
      `/api/inventory/departments/${entry.id}`,
      { headers },
    );
    expect(response.ok()).toBe(true);
  }
});
