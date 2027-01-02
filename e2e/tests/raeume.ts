/** Etagen mit Räumen und Racks über die Schnittstelle, für Tests, die sie nur brauchen. */

import { expect, type Locator, type Page } from "@playwright/test";
import { BASE_URL } from "./helpers";

export const headers = { Origin: new URL(BASE_URL).origin };

export interface Named {
  id: number;
  name: string;
}
interface City extends Named {
  sites: (Named & {
    sections: (Named & { floors: Named[] })[];
  })[];
}

export async function post(page: Page, path: string, data: unknown) {
  const response = await page.request.post(path, { headers, data });
  expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
}

/**
 * Rack, Gerät, Netz, übergeordnetes Netz, VLAN, DNS-Zone oder öffentlichen Block anlegen, mit
 * einer zuständigen Abteilung, sobald es eine gibt. Andere Tests legen nebenher Abteilungen an: Kommt die erste genau
 * dazwischen, gilt der zweite Versuch.
 */
export async function postOwned(
  page: Pick<Page, "request">,
  path: string,
  data: Record<string, unknown>,
): Promise<{ id: number }> {
  // Die Abteilungen stehen in der Liste, die auch ohne Recht im IT-Bestand lesbar ist
  const list = path.startsWith("/api/netz/") ? "/api/netz/netze" : "/api/racks";
  const known = async () =>
    (
      (await (await page.request.get(list)).json()) as {
        departments: Named[];
      }
    ).departments;
  const send = async () => {
    let departments = await known();
    if (!departments.length) {
      // Ohne Recht im IT-Bestand bleibt es dabei, dann ist sie auch nicht nötig
      await page.request.post("/api/inventory/departments", {
        headers,
        data: { name: "Abteilung für Geräte" },
      });
      departments = await known();
    }
    return page.request.post(path, {
      headers,
      data: { department_id: departments[0]?.id ?? null, ...data },
    });
  };
  let response = await send();
  if (response.status() === 422) {
    response = await send();
  }
  expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as { id: number };
}

/** Rack-Gerät anlegen, siehe postOwned */
export const postDevice = (page: Page, data: Record<string, unknown>) =>
  postOwned(page, "/api/racks/geraete", data);

/** Abteilung mit diesem Namen in den Stammdaten; beim Wiederholen gibt es sie schon (409). */
export async function addDepartment(page: Page, name: string) {
  const response = await page.request.post("/api/inventory/departments", {
    headers,
    data: { name },
  });
  expect([201, 409]).toContain(response.status());
}

/** Zuständige Abteilung wählen: wenige als Karten, viele (auch aus anderen Tests) mit Suche. */
export async function chooseDepartment(dialog: Locator, name: string) {
  const change = dialog.getByRole("button", {
    name: /^(\S+ )?Abteilung ändern: /,
  });
  const card = dialog.getByRole("radio", { name, exact: true });
  const search = dialog.getByPlaceholder("Name der Abteilung …");
  await expect(card.or(search).or(change).first()).toBeVisible();
  if (await card.count()) {
    await card.check();
    return;
  }
  // Schon gewählt: das Suchfeld kommt erst mit „Ändern“
  if (await change.count()) {
    await change.click();
  }
  await search.fill(name);
  await dialog.getByRole("option", { name, exact: true }).click();
}

/** Reste eines früheren Laufs entfernen: feste Leitungen, Geräte, Racks (je Profil eigene Namen). */
export async function cleanUp(page: Page, tag: string) {
  const runs = (await (
    await page.request.get("/api/racks/strecken")
  ).json()) as { runs: Named[] };
  for (const run of runs.runs.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/racks/strecken/${run.id}`, { headers });
  }
  const devices = (await (
    await page.request.get("/api/racks/geraete")
  ).json()) as { devices: Named[] };
  for (const device of devices.devices.filter((entry) =>
    entry.name.includes(tag),
  )) {
    await page.request.delete(`/api/racks/geraete/${device.id}`, { headers });
  }
  const racks = (await (await page.request.get("/api/racks")).json()) as {
    racks: Named[];
  };
  for (const rack of racks.racks.filter((entry) => entry.name.includes(tag))) {
    await page.request.delete(`/api/racks/rack/${rack.id}`, { headers });
  }
}

/** Eine Etage mit Räumen, je Profil eine eigene Stadt; liefert die Etage. */
export async function ownRoom(
  page: Page,
  tag: string,
  names = [`Technik ${tag}`],
): Promise<number> {
  const city = `Rackstadt ${tag}`;
  const find = async () => {
    const tree = (await (
      await page.request.get("/api/inventory/locations")
    ).json()) as { cities: City[] };
    return tree.cities.find((entry) => entry.name === city);
  };
  if (!(await find()))
    await post(page, "/api/inventory/cities", { name: city });
  if (!(await find())!.sites.length)
    await post(page, "/api/inventory/sites", {
      name: "Gebäude A",
      city_id: (await find())!.id,
    });
  if (!(await find())!.sites[0].sections.length)
    await post(page, "/api/inventory/sections", {
      name: "Haupthaus",
      site_id: (await find())!.sites[0].id,
    });
  if (!(await find())!.sites[0].sections[0].floors.length)
    await post(page, "/api/inventory/floors", {
      name: "Erdgeschoss",
      section_id: (await find())!.sites[0].sections[0].id,
      position: 0,
    });
  const floor = (await find())!.sites[0].sections[0].floors[0].id;
  const detail = (await (
    await page.request.get(`/api/inventory/floors/${floor}`)
  ).json()) as { rooms: Named[] };
  for (const room of detail.rooms) {
    await page.request.delete(`/api/inventory/rooms/${room.id}`, { headers });
  }
  for (const [index, name] of names.entries()) {
    await post(page, `/api/inventory/floors/${floor}/rooms`, {
      name,
      description: "",
      x: 10 + 40 * index,
      y: 10,
      w: 30,
      h: 30,
    });
  }
  return floor;
}
