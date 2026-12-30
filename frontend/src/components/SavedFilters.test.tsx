import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilterBar } from "./FilterBar";
import { SavedFilters, type SavedFilter } from "./SavedFilters";
import { SortGroupFields, useSortGroup } from "./SortGroup";

const onMessage = vi.fn();
let stored: SavedFilter[] = [];
let requests: { method: string; url: string; body: Record<string, unknown> }[] = [];
let refuse: { status: number; detail: string } | null = null;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function server(url: string, init?: RequestInit): Response {
  const method = init?.method ?? "GET";
  const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<
    string,
    unknown
  >;
  requests.push({ method, url, body });
  if (refuse) {
    return json({ detail: refuse.detail }, refuse.status);
  }
  const id = Number(/\/(\d+)$/.exec(url)?.[1] ?? 0);
  if (method === "POST") {
    const created = { id: 90, name: body.name, werte: body.werte } as SavedFilter;
    stored = [...stored, created];
    return json(created, 201);
  }
  if (method === "PUT") {
    const next = { ...stored.find((item) => item.id === id), ...body } as SavedFilter;
    stored = stored.map((item) => (item.id === id ? next : item));
    return json(next);
  }
  if (method === "DELETE") {
    stored = stored.filter((item) => item.id !== id);
  }
  return json({ filter: stored });
}

const KINDS = [
  { value: "1", label: "Notebook" },
  { value: "2", label: "Monitor" },
];

let kindsLoaded = true;

function List() {
  const [ready, setReady] = useState(kindsLoaded);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const sortGroup = useSortGroup<"name" | "datum", "keine" | "ort">({
    storageKey: "werkbank-test-ansicht",
    sorts: [
      { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
      { key: "datum", label: "Datum", up: "älteste zuerst", down: "neueste zuerst" },
    ],
    groups: [
      { key: "keine", label: "nicht gruppieren" },
      { key: "ort", label: "nach Ort" },
    ],
    sort: { key: "name", up: true },
    group: "keine",
  });
  return (
    <FilterBar
      search={{ label: "Suchen", value: query, onChange: setQuery }}
      extra={<SortGroupFields state={sortGroup} />}
      saved={
        <SavedFilters
          list="test"
          sortGroup={sortGroup}
          onMessage={onMessage}
          fields={[
            {
              key: "suche",
              label: "Suche",
              value: query,
              standard: "",
              set: setQuery,
              text: (value) => `Suche „${value}“`,
            },
            {
              key: "art",
              label: "Art",
              value: kind,
              standard: "",
              set: setKind,
              text: (value) =>
                ready ? (KINDS.find((entry) => entry.value === value)?.label ?? null) : undefined,
            },
          ]}
        />
      }
      more={
        <>
          <button type="button" onClick={() => setReady(true)}>
            Arten laden
          </button>
          <label>
            Art
            <select value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="">Alle</option>
              {KINDS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
        </>
      }
    />
  );
}

const NOTEBOOKS: SavedFilter = {
  id: 1,
  name: "Notebooks nach Ort",
  werte: { suche: "", art: "1", sortierung: "datum-ab", gruppe: "ort" },
};

const trigger = () => screen.getByRole("button", { name: /Gespeicherte Filter$/ });
async function open() {
  fireEvent.click(trigger());
  await waitFor(() => expect(screen.queryByText("Wird geladen …")).toBeNull());
}
const pick = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  stored = [];
  requests = [];
  refuse = null;
  kindsLoaded = true;
  onMessage.mockReset();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/liste");
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => Promise.resolve(server(url, init))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SavedFilters", () => {
  it("lädt erst beim Öffnen und stellt von selbst nichts ein", async () => {
    stored = [NOTEBOOKS];
    render(<List />);
    expect(requests).toHaveLength(0);
    await open();
    expect(requests).toEqual([{ method: "GET", url: "/api/filter?liste=test", body: {} }]);
    expect(screen.getByLabelText("Art")).toHaveValue("");
    expect(
      screen.getByText("Notebook · nach Ort · sortiert: Datum, neueste zuerst"),
    ).toBeInTheDocument();
    // Ohne Filter gibt es nichts zu speichern
    expect(screen.queryByRole("button", { name: /speichern/ })).toBeNull();
  });

  it("wendet einen Filter ganz an und zeigt, dass er danach geändert ist", async () => {
    stored = [NOTEBOOKS];
    render(<List />);
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "alt" } });
    await open();
    pick(/^Notebooks nach Ort/);
    expect(screen.getByLabelText("Suchen")).toHaveValue("");
    expect(screen.getByLabelText("Art")).toHaveValue("1");
    expect(screen.getByLabelText("Gruppieren")).toHaveValue("ort");
    expect(window.location.search).toBe("?sortierung=datum-ab&gruppe=ort");
    expect(trigger()).toHaveAccessibleName("Notebooks nach Ort, Gespeicherte Filter");
    expect(trigger()).toHaveFocus();

    fireEvent.change(screen.getByLabelText("Art"), { target: { value: "2" } });
    expect(trigger()).toHaveAccessibleName("Notebooks nach Ort geändert, Gespeicherte Filter");
    await open();
    pick(/„Notebooks nach Ort“ ändern/);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Bisher: Notebook");
    expect(dialog).toHaveTextContent("Neu: Monitor");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ändern" }));
    await waitFor(() =>
      expect(trigger()).toHaveAccessibleName("Notebooks nach Ort, Gespeicherte Filter"),
    );
    expect(stored[0]?.werte.art).toBe("2");
  });

  it("speichert unter einem Namen, mit bereinigter Suche", async () => {
    render(<List />);
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: " Raum\u00a01\u200b " } });
    await open();
    expect(screen.getByText("Du hast hier noch keine Filter gespeichert.")).toBeInTheDocument();
    pick(/Aktuellen Filter speichern/);
    const dialog = screen.getByRole("dialog", { name: "Filter speichern" });
    expect(within(dialog).getByText("Suche „Raum 1“")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(within(dialog).getByText("Gib dem Filter einen Namen.")).toBeInTheDocument();

    const name = within(dialog).getByLabelText(/^Name/);
    fireEvent.change(name, { target: { value: "  Raum  eins " } });
    refuse = { status: 409, detail: "Einen Filter mit diesem Namen hast du hier schon." };
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    expect(await within(dialog).findByText(refuse.detail)).toBeInTheDocument();
    refuse = null;
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(requests.at(-1)?.body).toEqual({
      liste: "test",
      name: "Raum eins",
      werte: { suche: "Raum 1", art: "", sortierung: "name-auf", gruppe: "keine" },
    });
    expect(onMessage).toHaveBeenLastCalledWith({
      kind: "status",
      text: "„Raum eins“ ist gespeichert.",
    });
    expect(trigger()).toHaveAccessibleName("Raum eins, Gespeicherte Filter");
  });

  it("benennt um und löscht nach Rückfrage", async () => {
    stored = [NOTEBOOKS];
    render(<List />);
    await open();
    pick(/umbenennen/);
    const dialog = screen.getByRole("dialog", { name: "Filter umbenennen" });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Neu" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(stored[0]?.name).toBe("Neu"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Umbenennen lässt die Werte in Ruhe
    expect(requests.at(-1)?.body).toEqual({ name: "Neu" });

    await open();
    pick(/„Neu“ löschen/);
    expect(stored).toHaveLength(1);
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", { name: "Löschen" }),
      );
      await Promise.resolve();
    });
    await waitFor(() => expect(stored).toHaveLength(0));
  });

  it("lässt Werte weg, die es nicht mehr gibt, und sagt es", async () => {
    stored = [
      { id: 3, name: "Alt", werte: { suche: "Raum", art: "99", sortierung: "weg-auf", mehr: "x" } },
    ];
    render(<List />);
    await open();
    expect(screen.getByText("Suche „Raum“ · Art: nicht mehr vorhanden")).toBeInTheDocument();
    pick(/^Alt/);
    expect(screen.getByLabelText("Suchen")).toHaveValue("Raum");
    expect(screen.getByLabelText("Art")).toHaveValue("");
    expect(onMessage).toHaveBeenLastCalledWith({
      kind: "alert",
      text: expect.stringContaining("Den Wert für Art gibt es hier nicht") as string,
    });
  });

  it("vergisst den gewählten Filter, sobald nichts mehr gefiltert ist", async () => {
    stored = [{ id: 4, name: "Monitore", werte: { art: "2" } }];
    render(<List />);
    await open();
    pick(/^Monitore/);
    fireEvent.change(screen.getByLabelText("Art"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "neu" } });
    expect(trigger()).toHaveAccessibleName("Gespeicherte Filter");
  });

  it("prüft Werte nach, sobald sie geladen sind, und schließt die Warnung beim nächsten Filter", async () => {
    stored = [
      { id: 5, name: "Weg", werte: { suche: "a", art: "99" } },
      { id: 6, name: "Gut", werte: { art: "2" } },
    ];
    kindsLoaded = false;
    render(<List />);
    await open();
    pick(/^Weg/);
    expect(onMessage).not.toHaveBeenCalled();
    pick(/Arten laden/);
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Art")).toHaveValue("");
    expect(trigger()).toHaveAccessibleName("Weg geändert, Gespeicherte Filter");
    await open();
    pick(/^Gut/);
    const close = onMessage.mock.lastCall?.[0] as (shown: unknown) => unknown;
    expect(close(onMessage.mock.calls[0]?.[0])).toBeNull();
    // Andere Meldungen der Seite bleiben stehen
    const other = { kind: "alert", text: "Etwas anderes" };
    expect(close(other)).toBe(other);
  });

  it("behält Neues, wenn eine ältere Antwort des Servers später kommt", async () => {
    render(<List />);
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "x" } });
    await open();
    fireEvent.click(trigger());
    let answer: (value: Response) => void = () => undefined;
    vi.mocked(fetch).mockImplementationOnce(
      () => new Promise<Response>((resolve) => (answer = resolve)),
    );
    fireEvent.click(trigger());
    pick(/Aktuellen Filter speichern/);
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Neu" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(trigger()).toHaveAccessibleName("Neu, Gespeicherte Filter"));
    await act(async () => {
      answer(json({ filter: [] }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(trigger()).toHaveAccessibleName("Neu, Gespeicherte Filter");
  });

  it("sagt, wenn die Filter nicht geladen werden konnten", async () => {
    refuse = { status: 500, detail: "Gerade nicht erreichbar." };
    render(<List />);
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("Gerade nicht erreichbar.");
  });
});
