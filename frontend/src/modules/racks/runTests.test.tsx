import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Connection, Run, RunTest } from "./api";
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
import { RunTests, testedText, testOf } from "./RunTests";

const run = {
  id: 9,
  name: "S1",
  kind: "lwl",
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
function serve(status = 200) {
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
    expect(calls[0]).toMatchObject({
      path: "/api/racks/strecken/9/protokolle",
      method: "POST",
      body: file,
    });
    expect(
      JSON.parse(decodeURIComponent(calls[0]?.headers.get("X-Protokoll") ?? "")) as unknown,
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
