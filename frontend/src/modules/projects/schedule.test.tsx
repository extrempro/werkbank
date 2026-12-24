import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, daysBetween, parseProjectPath, type Schedule, type ScheduleItem } from "./api";
import { isoWeek, itemLabel, ScheduleTab, scheduleRange, ticks } from "./ProjectSchedule";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = `${method} ${url}`;
      return key in routes
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

const base: Omit<ScheduleItem, "id" | "kind" | "title" | "starts_on" | "ends_on"> = {
  phase_id: null,
  position: 0,
  progress: 0,
  owner_oid: null,
  owner_name: "",
  depends_on_id: null,
  task_id: null,
  base_starts_on: null,
  base_ends_on: null,
  delay_days: null,
  overdue: false,
  conflict: false,
  suggest_starts_on: null,
  suggest_ends_on: null,
};

const phase: ScheduleItem = {
  ...base,
  id: 1,
  kind: "phase",
  title: "Planung",
  starts_on: "2026-03-01",
  ends_on: "2026-03-31",
};
const task: ScheduleItem = {
  ...base,
  id: 2,
  kind: "task",
  title: "Ausschreibung",
  starts_on: "2026-03-02",
  ends_on: "2026-03-11",
  phase_id: 1,
  progress: 50,
  owner_oid: "22222222-2222-2222-2222-222222222222",
  owner_name: "Tom Test",
  base_starts_on: "2026-03-02",
  base_ends_on: "2026-03-09",
  delay_days: 2,
};
const late: ScheduleItem = {
  ...base,
  id: 3,
  kind: "task",
  title: "Vergabe",
  starts_on: "2026-03-10",
  ends_on: "2026-03-14",
  depends_on_id: 2,
  conflict: true,
  suggest_starts_on: "2026-03-12",
  suggest_ends_on: "2026-03-16",
};
const milestone: ScheduleItem = {
  ...base,
  id: 4,
  kind: "milestone",
  title: "Zuschlag",
  starts_on: "2026-03-20",
  ends_on: "2026-03-20",
};

const schedule: Schedule = {
  items: [phase, task, late, milestone],
  summary: {
    progress: 33,
    next_milestone: milestone,
    overdue: 0,
    end: "2026-03-20",
    base_end: "2026-03-09",
    worst: task,
  },
  meetings: ["2026-03-05"],
  members: [
    { oid: "11111111-1111-1111-1111-111111111111", name: "Erika Beispiel" },
    { oid: "22222222-2222-2222-2222-222222222222", name: "Tom Test" },
  ],
  baseline_at: "2026-03-01T08:00:00Z",
  baseline_by: "Erika Beispiel",
  project_start: "2026-03-01",
  project_end: "2026-04-30",
  can_edit: true,
};

describe("Zeitplan: Rechnen", () => {
  it("liest den Reiter aus dem Pfad", () => {
    expect(parseProjectPath("/projekte/3/zeitplan")).toEqual({ id: 3, tab: "zeitplan" });
  });

  it("rechnet mit Tagen und Kalenderwochen", () => {
    expect(daysBetween("2026-03-01", "2026-03-31")).toBe(30);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(isoWeek("2026-01-01")).toBe(1);
    expect(isoWeek("2026-12-28")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
  });

  it("legt den Zeitraum auf ganze Monate und Wochen", () => {
    expect(scheduleRange(schedule, "monat", "2026-03-15")).toEqual({
      start: "2026-03-01",
      end: "2026-04-30",
    });
    const weeks = scheduleRange(schedule, "woche", "2026-03-15");
    expect(new Date(`${weeks.start}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(
      ticks({ start: "2026-01-01", end: "2026-12-31" }, "quartal").map((t) => t.label),
    ).toEqual(["Q1 2026", "Q2 2026", "Q3 2026", "Q4 2026"]);
  });

  it("beschreibt Einträge für Screenreader", () => {
    const titles = new Map(schedule.items.map((item) => [item.id, item.title]));
    expect(itemLabel(task, titles)).toContain("2 Tage später als im ursprünglichen Plan");
    expect(itemLabel(late, titles)).toContain("nach Ausschreibung");
    expect(itemLabel(late, titles)).toContain("beginnt vor dem Ende des Vorgängers");
  });
});

describe("Zeitplan: Seite", () => {
  it("zeigt Kennzahlen, Zeitachse und Exporte", async () => {
    stubFetch({ "GET /api/projects/3/schedule": schedule });
    render(<ScheduleTab projectId={3} projectName="WLAN-Erneuerung" />);
    expect(await screen.findByText("33 %")).toBeVisible();
    expect(screen.getAllByText("Zuschlag").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /^Vorgang Vergabe/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Excel-Export" })).toHaveAttribute(
      "href",
      "/api/projects/3/schedule/export.xlsx",
    );
    expect(screen.getByRole("link", { name: "Kalender (.ics): Meilensteine" })).toHaveAttribute(
      "href",
      "/api/projects/3/schedule/export.ics",
    );
  });

  it("warnt bei einer Abhängigkeit und verschiebt erst auf Wunsch", async () => {
    const calls = stubFetch({
      "GET /api/projects/3/schedule": schedule,
      "PUT /api/projects/3/schedule/3": schedule,
    });
    render(<ScheduleTab projectId={3} projectName="WLAN-Erneuerung" />);
    const [row] = await screen.findAllByRole("button", { name: /^Vorgang Vergabe/ });
    fireEvent.click(row!);
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText(/Beginnt vor dem Ende von „Ausschreibung“/)).toBeVisible();
    fireEvent.click(within(sheet).getByRole("button", { name: /Verschieben auf/ }));
    expect(within(sheet).queryByText(/Beginnt vor dem Ende/)).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("„Vergabe“ ist gespeichert.")).toBeVisible();
    expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({
      starts_on: "2026-03-12",
      ends_on: "2026-03-16",
      depends_on_id: 2,
    });
  });

  it("legt einen Meilenstein an, der auch unter Aufgaben steht", async () => {
    const calls = stubFetch({
      "GET /api/projects/3/schedule": schedule,
      "POST /api/projects/3/schedule": schedule,
    });
    render(<ScheduleTab projectId={3} projectName="WLAN-Erneuerung" />);
    fireEvent.click(await screen.findByRole("button", { name: "Eintrag hinzufügen" }));
    const sheet = screen.getByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Meilenstein" }));
    fireEvent.change(within(sheet).getByLabelText(/^Titel/), { target: { value: "Abnahme" } });
    fireEvent.change(within(sheet).getByLabelText(/^Datum/), { target: { value: "2026-04-15" } });
    fireEvent.click(within(sheet).getByLabelText("Auch unter „Aufgaben“ führen"));
    fireEvent.click(within(sheet).getByRole("button", { name: "Eintragen" }));
    expect(await screen.findByText("„Abnahme“ ist eingetragen.")).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      kind: "milestone",
      title: "Abnahme",
      starts_on: "2026-04-15",
      ends_on: "2026-04-15",
      phase_id: null,
      progress: 0,
      owner_oid: null,
      depends_on_id: null,
      with_task: true,
    });
  });

  it("hält den ursprünglichen Plan erst nach Bestätigung fest", async () => {
    const calls = stubFetch({
      "GET /api/projects/3/schedule": schedule,
      "POST /api/projects/3/schedule/baseline": schedule,
    });
    render(<ScheduleTab projectId={3} projectName="WLAN-Erneuerung" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Ursprünglichen Plan festhalten …" }),
    );
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Der bisher festgehaltene Plan wird ersetzt.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Plan festhalten" }));
    expect(await screen.findByText("Der ursprüngliche Plan ist festgehalten.")).toBeVisible();
  });

  it("zeigt Lesenden keine Knöpfe zum Ändern", async () => {
    stubFetch({ "GET /api/projects/3/schedule": { ...schedule, can_edit: false } });
    render(<ScheduleTab projectId={3} projectName="WLAN-Erneuerung" />);
    await screen.findByText("33 %");
    expect(screen.queryByRole("button", { name: "Eintrag hinzufügen" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Plan festhalten/ })).toBeNull();
    const [row] = screen.getAllByRole("button", { name: /^Vorgang Ausschreibung/ });
    fireEvent.click(row!);
    const sheet = screen.getByRole("dialog", { name: "Vorgang" });
    expect(within(sheet).getByLabelText(/^Titel/)).toBeDisabled();
    expect(within(sheet).queryByRole("button", { name: /speichern/i })).toBeNull();
  });

  it("trägt mehrere Vorgänge nacheinander ein und zeigt Fehler am Feld", async () => {
    const calls = stubFetch({
      "GET /api/projects/3/schedule": schedule,
      "POST /api/projects/3/schedule": schedule,
    });
    render(<ScheduleTab projectId={3} projectName="WLAN-Erneuerung" />);
    fireEvent.click(await screen.findByRole("button", { name: "Eintrag hinzufügen" }));
    const sheet = screen.getByRole("dialog", { name: "Vorgang hinzufügen" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Eintragen und nächsten erfassen" }));
    expect(within(sheet).getByRole("alert")).toHaveTextContent("Titel: Trag einen Titel ein.");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.change(within(sheet).getByLabelText(/^Titel/), { target: { value: "Aufbau" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Eintragen und nächsten erfassen" }));
    expect(await screen.findByText("„Aufbau“ ist eingetragen.")).toBeVisible();
    const again = screen.getByRole("dialog", { name: "Vorgang hinzufügen" });
    expect(within(again).getByLabelText(/^Titel/)).toHaveValue("");
  });
});
