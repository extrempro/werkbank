import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exchange, ImportFile, ImportResult, ImportRow } from "./api";
import { ExchangePage } from "./ExchangePage";
import { chosenRows, countText, errorCsv, missingNeed } from "./rows";

const row = (key: string, extra: Partial<ImportRow> = {}): ImportRow => ({
  key,
  table: "racks",
  file: 0,
  line: 2,
  status: "neu",
  ident: "",
  title: `Rack ${key}`,
  changes: [{ field: "Name", before: "", after: `Rack ${key}` }],
  reason: "",
  hints: [],
  needs: [],
  digest: `d-${key}`,
  cells: [],
  ...extra,
});
const file: ImportFile = {
  name: "racks.csv",
  table: "racks",
  header: ["Kennung", "Name"],
  ignored: ["Farbe"],
  rows: 5,
  unchanged: 1,
  error: "",
};
const data: Exchange = {
  tables: [
    {
      key: "racks",
      title: "Racks",
      file: "racks.csv",
      columns: [{ name: "Name", help: "So heißt es", required: true, info: false }],
      scoped: true,
      can_import: true,
    },
    {
      key: "zonen",
      title: "DNS-Zonen",
      file: "dns-zonen.csv",
      columns: [{ name: "Zone", help: "", required: true, info: false }],
      scoped: false,
      can_import: true,
    },
  ],
  areas: [{ id: 1, name: "Haustechnik" }],
  sites: [{ id: 7, name: "Standort A" }],
  own_areas: [{ id: 1, name: "Haustechnik" }],
};
const preview: ImportResult = {
  files: [file],
  rows: [
    row("a"),
    row("b", { needs: ["a"], title: "Gerät b" }),
    row("c", {
      status: "geaendert",
      ident: "R-3",
      changes: [{ field: "Name", before: "Alt", after: "Neu" }],
    }),
    row("d", { hints: ["Sieht aus wie ein Datum."] }),
    row("e", { status: "fehler", reason: "Den Raum gibt es nicht.", cells: ["", "=1+1"] }),
  ],
};

describe("chosenRows", () => {
  it("lässt weg, was abgewählt ist, und alles, was darauf aufbaut", () => {
    const rows = [row("a"), row("b", { needs: ["a"] }), row("c", { needs: ["b"] }), row("d")];
    expect([...chosenRows(rows, new Set())]).toEqual(["a", "b", "c", "d"]);
    const chosen = chosenRows(rows, new Set(["a"]));
    expect([...chosen]).toEqual(["d"]);
    expect(missingNeed(rows[2]!, rows, chosen)?.key).toBe("b");
  });

  it("kommt mit Zeilen zurecht, die sich gegenseitig brauchen", () => {
    const rows = [row("a", { needs: ["b"] }), row("b", { needs: ["a"] })];
    expect(chosenRows(rows, new Set()).size).toBe(2);
  });

  it("nimmt nie Zeilen mit Fehlern", () => {
    const rows = [row("a", { status: "fehler" }), row("b", { needs: ["a"] })];
    expect(chosenRows(rows, new Set()).size).toBe(0);
  });
});

describe("errorCsv", () => {
  it("schreibt die Zeilen mit Grund und ohne Formeln", () => {
    const text = errorCsv(file, [
      row("a", { cells: ["R-1", '=A1;"x"'], reason: "Geht nicht." }),
      row("b", { cells: [], reason: "-1" }),
    ]);
    expect(text).toBe('Kennung;Name;Grund\r\nR-1;"\'=A1;""x""";Geht nicht.\r\n;;\'-1');
  });
});

it("zählt neu und geändert", () => {
  expect(countText(preview.rows)).toBe("3 neu, 1 geändert");
});

describe("ExchangePage", () => {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  let answer: Exchange = data;

  beforeEach(() => {
    requests.length = 0;
    answer = data;
    window.history.replaceState({}, "", "/bestand/import-export");
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (init?.body) {
          requests.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        }
        const reply = url.endsWith("/preview")
          ? preview
          : url.endsWith("/apply")
            ? { files: [file], rows: preview.rows.slice(2, 3) }
            : answer;
        return Promise.resolve(new Response(JSON.stringify(reply), { status: 200 }));
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("exportiert die gewählten Listen und sagt, was die Eingrenzung nicht betrifft", async () => {
    render(<ExchangePage />);
    fireEvent.click(await screen.findByRole("radio", { name: "Haustechnik" }));
    expect(screen.getByText(/kommen ganz mit: DNS-Zonen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "DNS-Zonen" }));
    expect(screen.queryByText(/kommen ganz mit/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exportieren" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({
      url: "/api/austausch/export",
      body: { tables: ["racks"], area_id: 1, site_id: null, template: false },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Racks" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Exportieren" }).disabled).toBe(
      true,
    );
  });

  it("zeigt die Vorschau und übernimmt nur gewählte Zeilen", async () => {
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    const { container } = render(<ExchangePage />);
    await screen.findByRole("tab", { name: "Importieren" });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["Name\nA"], "racks.csv")] } });
    await screen.findByRole("heading", { name: "Vorschau" });
    expect(requests[0]?.body).toEqual({
      files: [{ name: "racks.csv", data: btoa("Name\nA") }],
      area_id: 1,
    });
    expect(screen.getByText(/liest die Werkbank nicht: Farbe/)).toBeTruthy();
    const line = (name: string) => screen.getByRole("row", { name: new RegExp(name) });
    // Fehler ohne Kästchen, Hinweis nicht vorausgewählt
    expect(within(line("Rack e")).queryByRole("checkbox")).toBeNull();
    expect(within(line("Rack d")).getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
    expect(screen.getByRole("button", { name: "3 Zeilen übernehmen" })).toBeTruthy();
    fireEvent.click(within(line("Rack a")).getByRole("checkbox"));
    expect(
      within(line("Gerät b")).getByText(/Kommt nur mit, wenn du „Rack a“ wählst/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "1 Zeile übernehmen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Übernehmen" }));
    await screen.findByRole("heading", { name: "Ergebnis" });
    expect(requests.at(-1)?.body).toMatchObject({ rows: { c: "d-c" }, area_id: 1 });
    expect(screen.getByText("Übernommen: 1 geändert.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /übernehmen$/ })).toBeNull();
  });

  it("erklärt, warum das Importieren mit Leserecht nicht geht", async () => {
    answer = { ...data, tables: data.tables.map((table) => ({ ...table, can_import: false })) };
    window.history.replaceState({}, "", "/bestand/import-export?reiter=import");
    render(<ExchangePage />);
    expect(await screen.findByText(/Importieren kann, wer hier etwas pflegt/)).toBeTruthy();
  });
});
