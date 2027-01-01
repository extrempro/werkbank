import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { areasFor } from "../../navigation";
import { StaffImportPage } from "./StaffImportPage";
import type { CostCenters, StaffPreview, StaffRow } from "./staffImportApi";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(routes: Record<string, unknown | ((body: unknown) => unknown)>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });
      const route = routes[`${method} ${url.split("?")[0]}`];
      if (route === undefined) {
        return new Response(JSON.stringify({ detail: "nicht gefunden" }), { status: 404 });
      }
      const value = typeof route === "function" ? (route as (b: unknown) => unknown)(body) : route;
      return new Response(JSON.stringify(value), { status: 200 });
    }),
  );
  return calls;
}

const sheet = {
  name: "Personalliste",
  columns: [
    { header: "Bezeichnung d.KST", role: "cost_center" },
    { header: "Vorname", role: "given_name" },
    { header: "Nachname", role: "surname" },
    { header: "Beschäftigungs-Gruppe", role: "staff_group" },
  ],
  rows: [["IT", "Max", "Muster", "Admin"]],
};

const centers: CostCenters = {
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
    {
      cost_center: "Verwaltung",
      rows: 4,
      status: "passt",
      department_id: 4,
      department_name: "Verwaltung",
      suggestion: null,
    },
  ],
  departments: [
    { id: 3, name: "EDV", positions: 2 },
    { id: 4, name: "Verwaltung", positions: 4 },
  ],
  people_error: "",
};

const anna: StaffRow = {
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
  person: { oid: "o-anna", name: "Anna Probe", upn: "anna@example.com", enabled: true },
  candidates: [],
  chosen: false,
  action: "wechsel",
  no_account: false,
  text: "",
  note: "",
  hints: [],
  position: null,
  current: [
    {
      id: 7,
      number: "ST-007",
      name: "Assistenz",
      department: "Verwaltung",
      person_name: "Anna Probe",
      hardware: 1,
    },
  ],
  free: [],
  move: null,
  move_position_id: null,
};

const max: StaffRow = {
  ...anna,
  id: "Personalliste:1",
  line: 1,
  name: "Max Muster",
  cost_center: "IT",
  title: "Admin",
  department: "IT",
  department_new: false,
  person: { oid: "o-max", name: "Max Muster", upn: "max@example.com", enabled: true },
  action: "unveraendert",
  hints: ["Bezeichnung in der Liste: „Admin“ (bleibt „Administration“)."],
  position: {
    id: 2,
    number: "ST-002",
    name: "Administration",
    department: "EDV",
    person_name: "Max Muster",
    hardware: 0,
  },
  current: [],
};

function preview(decided: boolean): StaffPreview {
  return {
    rows: [
      max,
      decided
        ? { ...anna, move: "anpassen", move_position_id: 7, position: anna.current[0]! }
        : anna,
    ],
    departments: [
      { cost_center: "IT", action: "umbenennen", department_id: 3, name: "IT", old_name: "EDV" },
      {
        cost_center: "Einkauf",
        action: "anlegen",
        department_id: null,
        name: "Einkauf",
        old_name: "",
      },
    ],
    extra: [
      {
        id: 21,
        number: "ST-021",
        name: "Praktikum",
        department: "Verwaltung",
        person_name: "Hans Früher",
        hardware: 0,
        kind: "name",
        workplaces: 0,
        packages: 0,
        blocker: "",
        duplicate_of: [],
      },
      {
        id: 22,
        number: "ST-022",
        name: "Admin",
        department: "EDV",
        person_name: "Gerd Gegangen",
        hardware: 1,
        kind: "konto",
        workplaces: 0,
        packages: 1,
        blocker: "Hardware, Lizenzpakete",
        duplicate_of: ["ST-002"],
      },
    ],
    expected: 1,
    reviews_open: 2,
    counts: decided
      ? { unveraendert: 1, wechsel: 1 }
      : { unveraendert: 1, wechsel: 1, wechsel_offen: 1 },
    people_error: "",
  };
}

describe("Abgleich Personalliste im IT-Bestand", () => {
  it("steht im Menü nur für Bearbeiter", () => {
    const paths = (roles: string[]) =>
      areasFor(roles)
        .flatMap((area) => area.groups)
        .flatMap((group) => group.items)
        .map((item) => item.path);
    expect(paths(["Bestand.Editor"])).toContain("/bestand/personalliste");
    expect(paths(["Bestand.Reader"])).not.toContain("/bestand/personalliste");
  });

  it("ordnet Kostenstellen zu, verlangt die Entscheidung beim Wechsel und übernimmt", async () => {
    const calls = stubFetch({
      "GET /api/licensing/name-links": [],
      "POST /api/inventory/staff-import/read": { sheets: [sheet] },
      "POST /api/inventory/staff-import/cost-centers": centers,
      "POST /api/inventory/staff-import/preview": (body: unknown) =>
        preview(((body as { moves: unknown[] }).moves ?? []).length > 0),
      "POST /api/inventory/staff-import/apply": {
        created: 0,
        filled: 0,
        adapted: 1,
        moved: 0,
        unchanged: 1,
        skipped: 0,
        departments_created: 1,
        departments_renamed: 1,
        hardware_left: 0,
        freed: 0,
        deleted: 1,
        marked: 0,
        duplicates: 2,
      },
    });
    render(<StaffImportPage />);
    expect(await screen.findByText("Noch keine Zuordnungen gemerkt.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    expect(await screen.findByText(/Blatt „Personalliste“ übernehmen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Weiter zu den Kostenstellen" }));

    // Vorschlag: EDV in IT umbenennen ist vorausgewählt
    const table = await screen.findByRole("table", { name: "Kostenstellen der Liste" });
    expect(within(table).getByText(/Alle 2 Personen sind heute in „EDV“/)).toBeTruthy();
    expect((screen.getByLabelText("Entscheidung für IT") as HTMLSelectElement).value).toBe(
      "umbenennen",
    );
    expect((screen.getByLabelText("Abteilung für IT") as HTMLSelectElement).value).toBe("3");
    fireEvent.click(screen.getByRole("button", { name: "Weiter zur Vorschau" }));

    const rows = await screen.findByRole("table", { name: "Zeilen der Personalliste" });
    expect(calls.find((call) => call.url.endsWith("/preview"))?.body).toMatchObject({
      departments: [{ cost_center: "IT", action: "umbenennen", department_id: 3 }],
      moves: [],
    });
    expect(screen.getByText("Abteilung „EDV“ wird in „IT“ umbenannt")).toBeTruthy();
    expect(within(rows).getByText(/bleibt „Administration“/)).toBeTruthy();
    expect(within(rows).getByText(/Heute: ST-007 Assistenz · Verwaltung \(1 Gerät\)/)).toBeTruthy();
    // Wechsel offen: nicht übernehmen
    expect(screen.getByText(/Noch 1 Wechsel offen/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abgleich übernehmen" })).toBeDisabled();
    const move = screen.getByLabelText("Wechsel für Anna Probe") as HTMLSelectElement;
    expect(move.value).toBe("");
    fireEvent.change(move, { target: { value: "anpassen:7" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Abgleich übernehmen" })).toBeEnabled(),
    );
    expect(calls.filter((call) => call.url.endsWith("/preview")).at(-1)?.body).toMatchObject({
      moves: [{ row_id: "Personalliste:2", action: "anpassen", position_id: 7 }],
    });

    // Stellen, die nicht in der Liste stehen: vollständig, mit Hinweisen und Entscheidung
    const extra = screen.getByRole("region", { name: /Nicht in der Personalliste \(2\)/ });
    expect(within(extra).getByText(/2 Vorgänge sind unter/)).toBeTruthy();
    expect(within(extra).getByText("Vermutlich doppelt zu ST-002")).toBeTruthy();
    expect(within(extra).getByText(/Löschen nicht möglich: Hardware, Lizenzpakete/)).toBeTruthy();
    const blocked = within(extra).getByLabelText("Entscheidung für ST-022") as HTMLSelectElement;
    expect([...blocked.options].map((option) => option.value)).toEqual([
      "lassen",
      "frei",
      "erwartet",
    ]);
    fireEvent.change(within(extra).getByLabelText("Entscheidung für ST-021"), {
      target: { value: "loeschen" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Abgleich übernehmen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/heißt danach überall im IT-Bestand „IT“/)).toBeTruthy();
    expect(within(dialog).getByText(/werden 1 gelöscht/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await screen.findByRole("heading", { name: "Abgleich übernommen" });
    expect(calls.find((call) => call.url.endsWith("/apply"))?.body).toMatchObject({
      moves: [{ action: "anpassen", position_id: 7 }],
      extras: [{ position_id: 21, action: "loeschen" }],
    });
    expect(screen.getByText(/2 vermutlich doppelte Stellen stehen/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Zu den Stellen" })).toBeTruthy();
  });

  it("schlägt zu einer langen Kostenstelle die gekürzte Abteilung vor", async () => {
    const long = `${"Technischer Dienst ".repeat(5)}Nord`;
    const short = long.slice(0, 80);
    stubFetch({
      "GET /api/licensing/name-links": [],
      "POST /api/inventory/staff-import/read": { sheets: [sheet] },
      "POST /api/inventory/staff-import/cost-centers": {
        ...centers,
        cost_centers: [
          {
            ...centers.cost_centers[0],
            cost_center: long,
            suggestion: {
              action: "entspricht",
              department_id: 3,
              department_name: short,
              count: 0,
              total: 0,
            },
          },
        ],
      },
    });
    render(<StaffImportPage />);
    fireEvent.change(await screen.findByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Weiter zu den Kostenstellen" }));
    const table = await screen.findByRole("table", { name: "Kostenstellen der Liste" });
    expect(within(table).getByText(/beginnt genauso/).textContent).toContain(short);
    expect(within(table).queryByText(/Personen sind heute/)).toBeNull();
    const choice = screen.getByLabelText(`Entscheidung für ${long}`) as HTMLSelectElement;
    expect(choice.value).toBe("entspricht");
  });

  it("lässt bei nicht eindeutigem Namen das Konto wählen", async () => {
    const kim: StaffRow = {
      ...anna,
      id: "Personalliste:3",
      name: "Kim Neu",
      person: null,
      match: "mehrdeutig",
      action: "auswahl",
      current: [],
      candidates: [
        { oid: "o-kim1", name: "Kim Neu", upn: "kim1@example.com", enabled: true },
        {
          oid: "o-kim2",
          name: "Kim Neu",
          upn: "kim2@example.com",
          enabled: true,
          reason: "über die Mailadresse",
        },
      ],
    };
    const calls = stubFetch({
      "GET /api/licensing/name-links": [],
      "POST /api/inventory/staff-import/read": { sheets: [sheet] },
      "POST /api/inventory/staff-import/cost-centers": { ...centers, cost_centers: [] },
      "POST /api/inventory/staff-import/preview": {
        rows: [kim],
        departments: [],
        extra: [],
        expected: 0,
        reviews_open: 0,
        counts: { auswahl: 1 },
        people_error: "",
      },
    });
    render(<StaffImportPage />);
    fireEvent.change(screen.getByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Weiter zu den Kostenstellen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Weiter zur Vorschau" }));
    const pick = (await screen.findByLabelText("Konto für Kim Neu")) as HTMLSelectElement;
    expect(
      within(pick).getByRole("option", {
        name: "Kim Neu · kim2@example.com · über die Mailadresse",
      }),
    ).toBeTruthy();
    fireEvent.change(pick, { target: { value: "o-kim2" } });
    await waitFor(() =>
      expect(calls.filter((call) => call.url.endsWith("/preview")).at(-1)?.body).toMatchObject({
        people: [{ row_id: "Personalliste:3", oid: "o-kim2" }],
      }),
    );
  });

  it("zeigt Zeilen ohne Konto als Name auf der Stelle, auch in der Lizenzverwaltung", async () => {
    const nora: StaffRow = {
      ...anna,
      id: "Personalliste:4",
      name: "Nora Nirgends",
      person: null,
      match: "nicht_gefunden",
      action: "anlegen",
      no_account: true,
      text: "Nora Nirgends",
      note: "Kein Konto in Entra gefunden: Name ohne Konto.",
      current: [],
    };
    const vacant: StaffRow = {
      ...nora,
      id: "Personalliste:5",
      name: "",
      match: "ohne_namen",
      text: "",
      note: "Ohne Namen (freie Stelle).",
    };
    stubFetch({
      "GET /api/licensing/name-links": [],
      "POST /api/inventory/staff-import/read": { sheets: [sheet] },
      "POST /api/inventory/staff-import/cost-centers": { ...centers, cost_centers: [] },
      "POST /api/inventory/staff-import/preview": {
        rows: [nora, vacant],
        departments: [],
        extra: [],
        expected: 0,
        reviews_open: 0,
        counts: { anlegen: 2 },
        people_error: "",
      },
    });
    render(<StaffImportPage area="Lizenzverwaltung" />);
    expect(screen.getByText("Lizenzverwaltung")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Excel-Datei/), {
      target: { files: [new File(["x"], "liste.xlsx")] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Weiter zu den Kostenstellen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Weiter zur Vorschau" }));
    expect(await screen.findByText("Nora Nirgends")).toBeTruthy();
    expect(screen.getByText("ohne Konto in Entra")).toBeTruthy();
    expect(screen.getByText("frei")).toBeTruthy();
  });
});
