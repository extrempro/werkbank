import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Connection, FiberValues, Report, Run, RunTest } from "./api";
import { FiberField } from "./FiberField";
import {
  artLook,
  artOf,
  fiberHint,
  fiberPick,
  fibersOf,
  fibersText,
  isMixed,
  lookOf,
} from "./fiber";
import {
  assign,
  chosenResult,
  countText,
  listOf,
  oddOf,
  passedFor,
  worstText,
  wrongFiber,
} from "./readings";
import { RunTests, testedText, testOf } from "./RunTests";

const run = {
  id: 9,
  name: "S1",
  kind: "lwl",
  fiber: "",
  count: 12,
  tests: 0,
  tested: 0,
  faults: 0,
  tested_on: null,
  can_edit: true,
} as unknown as Run;
const test = (id: number, more: Partial<RunTest> = {}): RunTest => ({
  id,
  measured_on: "2026-05-04",
  measured_by: "Messfirma Beispiel",
  passed: true,
  numbers: [],
  faults: [],
  readings: null,
  note: "",
  filename: "messung.pdf",
  created_at: "2026-05-05T08:00:00Z",
  created_by: "Ina Beispiel",
  created_by_oid: null,
  ...more,
});

interface Call {
  path: string;
  method: string;
  body: BodyInit | null | undefined;
  headers: Headers;
}
/** `report`: was `/lesen` antwortet, ohne Angabe „nicht lesbar“; eine Funktion darf auch scheitern */
function serve(status = 200, report: () => Report | null | Error = () => null) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      calls.push({
        path,
        method: init?.method ?? "GET",
        body: init?.body,
        headers: new Headers(init?.headers),
      });
      if (path.endsWith("/lesen")) {
        const found = report();
        const failed = found instanceof Error;
        return Promise.resolve(
          new Response(JSON.stringify(failed ? { detail: found.message } : found), {
            status: failed ? 503 : 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify(status === 200 ? { id: 1 } : { detail: "Geht nicht." }), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}
function show(tests: RunTest[], more: Partial<Run> = {}) {
  const onChanged = vi.fn();
  const onMessage = vi.fn();
  render(
    <RunTests
      run={{ ...run, ...more }}
      tests={tests}
      onChanged={onChanged}
      onMessage={onMessage}
    />,
  );
  return { onChanged, onMessage };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Prüfprotokolle", () => {
  it("prüft die Angaben und lädt die Datei mit ihnen hoch", async () => {
    const calls = serve();
    const { onChanged } = show([]);
    expect(screen.getByText("Zu dieser Leitung gibt es noch kein Prüfprotokoll.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Prüfprotokoll hochladen" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Hochladen" }));
    expect(within(dialog).getAllByText(/Wähl das Prüfprotokoll als Datei/)[0]).toBeVisible();
    expect(within(dialog).getAllByText(/Trag das Datum der Messung ein/)[0]).toBeVisible();
    expect(within(dialog).getAllByText(/Wähl das Ergebnis/)[0]).toBeVisible();
    expect(calls).toEqual([]);
    const file = new File(["%PDF"], "Messung Süd.pdf");
    fireEvent.change(within(dialog).getByLabelText(/PDF, PNG oder JPG/), {
      target: { files: [file] },
    });
    expect(await within(dialog).findByText(/Aus dieser Datei liest die Werkbank/)).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText(/^Gemessen am/), {
      target: { value: "2026-05-04" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: /Mit Mängeln/ }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Einzelne Nummern/ }));
    fireEvent.change(within(dialog).getByLabelText(/^Nummern/), { target: { value: "13" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Hochladen" }));
    expect(within(dialog).getAllByText(/Trag Nummern von 1 bis 12 ein/)[0]).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText(/^Nummern/), { target: { value: "2-3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Hochladen" }));
    await waitFor(() =>
      expect(onChanged).toHaveBeenCalledWith("Das Prüfprotokoll ist hochgeladen."),
    );
    expect(calls[0]?.path).toBe("/api/racks/strecken/9/protokolle/lesen");
    expect(calls[1]).toMatchObject({
      path: "/api/racks/strecken/9/protokolle",
      method: "POST",
      body: file,
    });
    expect(
      JSON.parse(decodeURIComponent(calls[1]?.headers.get("X-Protokoll") ?? "")) as unknown,
    ).toEqual({
      measured_on: "2026-05-04",
      measured_by: "",
      passed: false,
      numbers: "2-3",
      note: "",
    });
  });

  it("nimmt keine zu große Datei an", async () => {
    show([]);
    fireEvent.click(screen.getByRole("button", { name: "Prüfprotokoll hochladen" }));
    const dialog = await screen.findByRole("dialog");
    const file = new File(["x"], "gross.pdf");
    Object.defineProperty(file, "size", { value: 21 * 1024 * 1024 });
    fireEvent.change(within(dialog).getByLabelText(/PDF, PNG oder JPG/), {
      target: { files: [file] },
    });
    expect(within(dialog).getByText("Die Datei ist größer als 20 MB.")).toBeVisible();
    expect(within(dialog).queryByText("gross.pdf")).toBeNull();
  });

  it("zeigt, ändert und löscht erst nach Rückfrage", async () => {
    const calls = serve();
    const { onChanged } = show([
      test(5, { passed: false, numbers: [2, 3, 7], note: "Nr. 7 neu" }),
      test(4),
    ]);
    expect(screen.getByText("mit Mängeln")).toBeVisible();
    expect(screen.getByText("Ganze Leitung")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /^Ansehen \(neuer Tab\).*Nr\. 2-3, 7/ }),
    ).toHaveAttribute("href", "/api/racks/strecken/9/protokolle/5/datei?view=true");
    fireEvent.click(screen.getByRole("button", { name: /^Bearbeiten.*Ganze Leitung/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/PDF, PNG oder JPG/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(onChanged).toHaveBeenCalledWith("Das Prüfprotokoll ist gespeichert."),
    );
    expect(calls[0]).toMatchObject({ method: "PUT", path: "/api/racks/strecken/9/protokolle/4" });
    fireEvent.click(screen.getByRole("button", { name: /^Löschen.*Nr\. 2-3, 7/ }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask).toHaveTextContent("messung.pdf");
    expect(calls).toHaveLength(1);
    fireEvent.click(within(ask).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Das Prüfprotokoll ist gelöscht."));
    expect(calls[1]).toMatchObject({
      method: "DELETE",
      path: "/api/racks/strecken/9/protokolle/5",
    });
  });

  it("bietet ohne Rechte nur das Ansehen an", () => {
    show([test(4)], { can_edit: false });
    expect(screen.getByRole("link", { name: /^Herunterladen/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /hochladen|Bearbeiten|Löschen/ })).toBeNull();
  });

  it("nennt den Stand der Prüfung in einem Satzteil", () => {
    expect(testedText(run)).toBe("ohne Prüfprotokoll");
    const some = { ...run, tests: 1, tested: 4, tested_on: "2026-05-04" };
    expect(testedText(some)).toMatch(/^4 von 12 geprüft, zuletzt am /);
    expect(testedText({ ...some, tested: 12 })).toMatch(/^geprüft am /);
    const list = [test(5, { numbers: [2] }), test(4)];
    expect([testOf(list, 2)?.id, testOf(list, 3)?.id]).toEqual([5, 4]);
  });
});

const values = (fiber: number, more: Partial<FiberValues> = {}): FiberValues => ({
  fiber,
  length: 120,
  loss: [0.3, 0.25],
  passed: true,
  hint: "",
  ...more,
});
const report = (count: number, more: Partial<Report> = {}): Report => ({
  device: "Messgerät",
  measured_on: "2026-05-04",
  measured_by: "Messfirma Beispiel",
  waves: [1310, 1550],
  fibers: Array.from({ length: count }, (_, at) => values(at + 1)),
  note: "",
  ...more,
});
/** Fenster öffnen und eine Datei wählen */
async function choose(name = "messung.pdf") {
  fireEvent.click(screen.getByRole("button", { name: "Prüfprotokoll hochladen" }));
  const dialog = within(await screen.findByRole("dialog"));
  const file = new File(["%PDF"], name);
  fireEvent.change(dialog.getByLabelText(/PDF, PNG oder JPG/), { target: { files: [file] } });
  return dialog;
}
const sent = (call: Call | undefined) =>
  JSON.parse(decodeURIComponent(call?.headers.get("X-Protokoll") ?? "")) as unknown;

describe("Messwerte aus dem Protokoll", () => {
  it("füllt aus, was gelesen ist, und schickt nur die Zuordnung", async () => {
    const fibers = [...report(23).fibers, values(24, { loss: [1.9, 0.3] })];
    const calls = serve(200, () => report(0, { fibers }));
    const { onChanged } = show([], { fiber: "om4" });
    const dialog = await choose();
    expect(await dialog.findByText("Messgerät: 24 Fasern gelesen.")).toBeVisible();
    expect(dialog.getByText(/das ist Singlemode\. S1 ist als OM4 eingetragen/)).toBeVisible();
    expect(dialog.getByLabelText(/^Gemessen am/)).toHaveValue("2026-05-04");
    expect(dialog.getByLabelText(/^Gemessen von/)).toHaveValue("Messfirma Beispiel");
    expect(dialog.getByText("24 Fasern gehören zu Nr. 1-12.")).toBeVisible();
    expect(dialog.queryByRole("radio", { name: /Bestanden/ })).toBeNull();
    // Zuerst nur die auffällige Faser, dann alle
    expect(dialog.getAllByRole("row")).toHaveLength(2);
    expect(dialog.getByText("Dämpfung viel höher als bei den übrigen")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Alle (24)" }));
    expect(dialog.getAllByRole("row")).toHaveLength(25);
    fireEvent.change(dialog.getByLabelText(/^Ab Nummer/), { target: { value: "2" } });
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    expect(dialog.getAllByText(/S1 hat die Nummern 1 bis 12/)[0]).toBeVisible();
    fireEvent.change(dialog.getByLabelText(/^Fasern im Protokoll/), { target: { value: "1-30" } });
    expect(dialog.getByText("Diese Angaben passen noch nicht zusammen.")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    expect(dialog.getAllByText(/es hat 1-24\./)[0]).toBeVisible();
    fireEvent.change(dialog.getByLabelText(/^Fasern im Protokoll/), { target: { value: "1-4" } });
    fireEvent.change(dialog.getByLabelText(/^Fasern je Nummer/), { target: { value: "1" } });
    expect(dialog.getByText("4 Fasern gehören zu Nr. 2-5.")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls).toHaveLength(2);
    expect(sent(calls[1])).toEqual({
      measured_on: "2026-05-04",
      measured_by: "Messfirma Beispiel",
      passed: true,
      numbers: "",
      note: "",
      assignment: { fibers: "1-4", first: 2, per_number: 1 },
    });
  });

  it("fragt nach dem Ergebnis, wenn das Protokoll keins nennt", async () => {
    const fibers = [1, 2].map((fiber) => values(fiber, { passed: null }));
    const calls = serve(200, () => report(0, { fibers, measured_by: "" }));
    show([]);
    const dialog = await choose();
    expect(await dialog.findByText(/lässt sich aus diesem Protokoll nicht lesen/)).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    expect(dialog.getAllByText(/Wähl das Ergebnis der Messung/)[0]).toBeVisible();
    expect(calls).toHaveLength(1);
    fireEvent.click(dialog.getByRole("radio", { name: /Mit Mängeln/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(sent(calls[1])).toMatchObject({ passed: false });
  });

  it("fragt auch nach, wenn schon eine Faser durchgefallen ist", async () => {
    const fibers = [values(1, { passed: false }), values(2), values(3, { passed: null })];
    const calls = serve(200, () => report(0, { fibers }));
    show([]);
    const dialog = await choose();
    expect(await dialog.findByText(/Bei einigen Fasern lässt sich nicht eindeutig/)).toBeVisible();
    expect(dialog.getByRole("group", { name: /^Ergebnis der übrigen Fasern/ })).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    expect(dialog.getAllByText(/Wähl das Ergebnis der Messung/)[0]).toBeVisible();
    fireEvent.click(dialog.getByRole("radio", { name: /Bestanden/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(sent(calls[1])).toMatchObject({ passed: true });
  });

  it("lädt auf Wunsch ohne Messwerte hoch", async () => {
    const fibers = [values(1, { passed: false }), values(2, { passed: null })];
    const calls = serve(200, () => report(0, { fibers }));
    show([]);
    const dialog = await choose();
    // Was für einzelne Fasern gewählt war, gilt nicht für die ganze Leitung
    fireEvent.click(await dialog.findByRole("radio", { name: /Bestanden/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Ohne Messwerte hochladen" }));
    expect(dialog.getByRole("radio", { name: /Bestanden/ })).not.toBeChecked();
    expect(dialog.getByLabelText(/^Gemessen am/)).toHaveValue("2026-05-04");
    expect(dialog.queryByRole("table")).toBeNull();
    fireEvent.click(dialog.getByRole("radio", { name: /Bestanden/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Hochladen" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(sent(calls[1])).not.toHaveProperty("assignment");
  });

  it("nimmt Gelesenes mit der Datei wieder weg, Eigenes bleibt", async () => {
    serve(200, () => report(0, { note: "Mehrere Kabel." }));
    show([]);
    const dialog = await choose();
    expect(await dialog.findByText(/Gelesen ist nur das Datum\. Mehrere Kabel\./)).toBeVisible();
    fireEvent.change(dialog.getByLabelText(/^Gemessen von/), { target: { value: "Ina Beispiel" } });
    fireEvent.click(dialog.getByRole("button", { name: /entfernen/i }));
    expect(dialog.getByLabelText(/^Gemessen am/)).toHaveValue("");
    expect(dialog.getByLabelText(/^Gemessen von/)).toHaveValue("Ina Beispiel");
  });

  it("liest nach einem Fehler noch einmal und schickt Bilder gar nicht erst zum Lesen", async () => {
    const answers: (Report | Error)[] = [new Error("Gerade besetzt."), report(2)];
    const calls = serve(200, () => answers.shift() ?? null);
    show([]);
    const dialog = await choose();
    expect(await dialog.findByText(/Gerade besetzt\./)).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Noch einmal lesen" }));
    expect(await dialog.findByText("Messgerät: 2 Fasern gelesen.")).toBeVisible();
    cleanup();
    show([]);
    const again = await choose("messung.png");
    expect(again.getByText(/Aus dieser Datei liest die Werkbank keine Werte/)).toBeVisible();
    expect(calls).toHaveLength(2);
  });

  it("zeigt die Messwerte am Protokoll; beim Bearbeiten stehen Nummern und Ergebnis fest", async () => {
    const fibers = [values(1), values(2, { passed: false, hint: "Bruch bei 40 m" })];
    const readings = {
      device: "Messgerät",
      waves: [1310, 1550],
      fibers: fibers.map((entry) => ({ ...entry, no: entry.fiber })),
    };
    show([test(4, { passed: false, numbers: [1, 2], faults: [2], readings })]);
    expect(
      screen.getByText("Messgerät, 2 Fasern: 1 bestanden, 1 durchgefallen"),
    ).toBeInTheDocument();
    expect(screen.getByText("Bruch bei 40 m")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Bearbeiten/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("radio")).toBeNull();
    expect(dialog.getByRole("heading", { name: "Messwerte" })).toBeVisible();
  });

  it("zeigt sehr viele Fasern in Schritten", async () => {
    serve(200, () => report(250));
    show([], { count: 96 });
    const dialog = await choose();
    expect(
      await dialog.findByText(/Das Protokoll hat 250 Fasern, S1 nur 96 Nummern/),
    ).toBeVisible();
    fireEvent.change(dialog.getByLabelText(/^Fasern im Protokoll/), {
      target: { value: "101-250" },
    });
    expect(dialog.getByText("150 Fasern gehören zu Nr. 1-75.")).toBeVisible();
  });
});

describe("Auswertung der Messwerte", () => {
  it("vergleicht erst ab vier Fasern", () => {
    const three = [values(1), values(2), values(3, { length: 300 })];
    expect(oddOf(three).size).toBe(0);
    const five = [...three, values(4), values(5, { loss: [null, 0.5] })];
    expect([...oddOf(five)]).toEqual([[3, "Länge weicht ab, üblich sind 120 m"]]);
    expect(countText(five)).toBe("5 bestanden, 1 auffällig");
    expect(countText([values(1, { passed: null })])).toBe("");
  });

  it("nennt den größten Wert und verträgt fehlende", () => {
    expect(worstText([values(1), values(2, { loss: [null, 0.42] })])).toBe(
      "120 m, höchstens 0,42 dB",
    );
    expect(worstText([values(1, { loss: [null, null] })])).toBe("120 m");
    expect(worstText([values(1, { length: null, loss: [null, null] })])).toBe("");
  });

  it("liest nur Fasern, die es im Protokoll gibt", () => {
    expect(listOf("13-15, 14", [13, 14, 15])).toEqual([13, 14, 15]);
    expect(["", "12-13", "15-13", "a", "13,"].map((text) => listOf(text, [13, 14, 15]))).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    const found = { ...report(0), fibers: [13, 14, 15].map((fiber) => values(fiber)) };
    const mapped = assign(found, run, { fibers: "13-15", first: "3", perNumber: 2 });
    expect("readings" in mapped && mapped.readings.fibers.map(({ no }) => no)).toEqual([3, 3, 4]);
    const second = { ...report(0), fibers: [2, 3, 4].map((fiber) => values(fiber)) };
    const paired = assign(second, run, { fibers: "2-4", first: "1", perNumber: 2 });
    expect("readings" in paired && paired.readings.fibers.map(({ no }) => no)).toEqual([1, 2, 2]);
    // Eine fehlende Faser behält ihren Platz
    const gap = { ...report(0), fibers: [1, 2, 4, 5].map((fiber) => values(fiber)) };
    const around = assign(gap, run, { fibers: "1-2, 4-5", first: "1", perNumber: 2 });
    expect("readings" in around && around.readings.fibers.map(({ no }) => no)).toEqual([
      1, 1, 2, 3,
    ]);
    expect(assign(found, run, { fibers: "13", first: "0", perNumber: 2 })).toEqual({
      wrong: "nummer",
    });
  });

  it("zählt je Nummer nur deren Mängel", () => {
    const some = test(1, { passed: false, faults: [2] });
    expect([passedFor(some, 1), passedFor(some, 2)]).toEqual([true, false]);
    expect(passedFor(test(1, { passed: false }), 1)).toBe(false);
  });

  it("merkt sich die Wahl für Fasern ohne eindeutiges Ergebnis", () => {
    const fibers = [
      { ...values(1, { passed: false }), no: 1 },
      { ...values(2, { passed: null }), no: 2 },
    ];
    const readings = { device: "Messgerät", waves: [1310], fibers };
    const saved = (faults: number[]) => test(1, { passed: false, faults, readings });
    expect([chosenResult(saved([1])), chosenResult(saved([1, 2]))]).toEqual([true, false]);
  });

  it("vergleicht die Wellenlänge mit dem Fasertyp", () => {
    const check = (waves: number[], fiber: string) =>
      wrongFiber(report(1, { waves }), { ...run, fiber });
    expect([check([850, 1300], "om4"), check([1310], "os2"), check([], "os2")]).toEqual([
      false,
      false,
      false,
    ]);
    expect([check([850], "os2"), check([1310], "om3"), check([1310], "")]).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe("Fasertyp", () => {
  it("warnt nur, wenn sich Single- und Multimode treffen", () => {
    expect(isMixed(["os2", "", "os1"])).toBe(false);
    expect(fiberHint(["om3", "om4"])).toBe("");
    expect(fiberHint(["om4", "os2", "om4"])).toMatch(
      /^Auf diesem Weg treffen sich Multimode OM4 und Singlemode OS2\./,
    );
    expect(fibersText(["om4", "om3", ""])).toBe("Multimode OM4, OM3");
    expect(fibersText(["om4", "os2"])).toBe("Singlemode OS2 und Multimode OM4");
  });

  it("filtert nach dem, was vorkommt, und nur bei LWL", () => {
    const via = (fiber: string) => ({ via: { type: "kabel", fiber } });
    const row = (kind: string, ...fibers: string[]) =>
      ({ kind, stops: [{ via: null }, ...fibers.map(via)] }) as unknown as Connection;
    const rows = [row("lwl", "os2", "om4"), row("lwl", ""), row("kupfer", "")];
    const pick = fiberPick(rows, fibersOf);
    expect(pick.options.map(({ value }) => value)).toEqual([
      "single",
      "multi",
      "gemischt",
      "offen",
    ]);
    expect(rows.map((entry) => pick.test(entry, "offen"))).toEqual([false, true, false]);
    expect(rows.map((entry) => pick.test(entry, "gemischt"))).toEqual([true, false, false]);
  });

  it("bestimmt bei LWL die Farbe, auf einem gemischten Weg keine von beiden", () => {
    expect(lookOf("lwl", "os2", "", "os1")).toEqual({ "data-art": "lwl", "data-faser": "single" });
    expect(lookOf("lwl", "om4")["data-faser"]).toBe("multi");
    expect(lookOf("lwl", "om4", "os2")["data-faser"]).toBeUndefined();
    expect(lookOf("kupfer", "om4")["data-faser"]).toBeUndefined();
    expect(["os2", "om3", ""].map((fiber) => artOf("lwl", fiber))).toEqual([
      "lwl-single",
      "lwl-multi",
      "lwl",
    ]);
    expect([artOf("strom"), artOf("antenne")]).toEqual(["strom", "eigene"]);
    expect(artLook("lwl-multi")).toEqual({ "data-art": "lwl", "data-faser": "multi" });
  });

  it("steht bei mehreren Leitungen auf „bitte wählen“", () => {
    const onChange = vi.fn();
    render(<FiberField value={null} onChange={onChange} />);
    const field = screen.getByLabelText(/^Fasertyp/);
    expect(field).toHaveDisplayValue("bitte wählen");
    fireEvent.change(field, { target: { value: "os2" } });
    expect(onChange).toHaveBeenCalledWith("os2");
  });
});
