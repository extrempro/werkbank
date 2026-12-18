import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SortGroupFields, SortHeader, useSortGroup, type SortOption } from "./SortGroup";
import { groupedBy, sortedBy } from "./SortGroup";

const SORTS: readonly SortOption<"name" | "datum">[] = [
  { key: "name", label: "Name", up: "A–Z", down: "Z–A" },
  { key: "datum", label: "Datum", up: "älteste zuerst", down: "neueste zuerst" },
];

function Demo() {
  const state = useSortGroup({
    storageKey: "test-ansicht",
    sorts: SORTS,
    groups: [
      { key: "keine", label: "nicht gruppieren" },
      { key: "monat", label: "nach Monat" },
    ],
    sort: { key: "datum", up: false },
    group: "keine",
  });
  return (
    <>
      <SortGroupFields state={state} />
      <table>
        <thead>
          <tr>
            <SortHeader state={state} sortKey="name">
              Name
            </SortHeader>
          </tr>
        </thead>
      </table>
      <output>{`${state.sort.key}-${state.sort.up ? "auf" : "ab"}-${state.group}`}</output>
      {state.changed && (
        <button type="button" onClick={state.reset}>
          Zurück
        </button>
      )}
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem("test-ansicht");
  window.history.replaceState(null, "", "/");
});

describe("SortGroup", () => {
  it("beginnt mit der Vorgabe, merkt sich die Wahl und setzt sie zurück", () => {
    const { unmount } = render(<Demo />);
    expect(screen.getByRole("status")).toHaveTextContent("datum-ab-keine");
    expect(screen.getByLabelText("Sortieren")).toHaveValue("datum-ab");
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(screen.getByRole("status")).toHaveTextContent("name-auf-keine");
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    // Richtung als Symbol aus Icon.tsx, kein Schriftzeichen (design.md, „Symbole auf Knöpfen“)
    const sortButton = screen.getByRole("button", { name: "Name" });
    expect(sortButton.querySelector("svg.icon")).toBeTruthy();
    expect(sortButton.textContent).toBe("Name");
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "monat" } });
    expect(window.location.search).toBe("?sortierung=name-auf&gruppe=monat");
    unmount();

    // Ohne Adresse gilt die gemerkte Wahl
    window.history.replaceState(null, "", "/");
    render(<Demo />);
    expect(screen.getByRole("status")).toHaveTextContent("name-auf-monat");
    fireEvent.click(screen.getByRole("button", { name: "Zurück" }));
    expect(screen.getByRole("status")).toHaveTextContent("datum-ab-keine");
    expect(window.location.search).toBe("");
  });

  it("nimmt eine teilbare Adresse und ignoriert Unbekanntes", () => {
    window.history.replaceState(null, "", "/?sortierung=name-ab&gruppe=unsinn");
    render(<Demo />);
    expect(screen.getByRole("status")).toHaveTextContent("name-ab-keine");
    window.history.replaceState(null, "", "/?sortierung=kaputt");
  });
});

describe("sortedBy und groupedBy", () => {
  const rows = [
    { id: 1, name: "b2", day: null as string | null },
    { id: 2, name: "B10", day: "2026-01-02" },
    { id: 3, name: "a", day: "2026-01-01" },
  ];
  const values = {
    name: (row: (typeof rows)[0]) => row.name,
    tag: (row: (typeof rows)[0]) => row.day,
  };
  const tie = (left: (typeof rows)[0], right: (typeof rows)[0]) => left.id - right.id;

  it("sortiert natürlich und ohne Rücksicht auf Groß- und Kleinschreibung", () => {
    expect(sortedBy(rows, { key: "name", up: true }, values, tie).map((row) => row.id)).toEqual([
      3, 1, 2,
    ]);
  });

  it("lässt leere Werte in beiden Richtungen am Ende", () => {
    expect(sortedBy(rows, { key: "tag", up: false }, values, tie).map((row) => row.id)).toEqual([
      2, 3, 1,
    ]);
  });

  it("legt gleiche Gruppen zusammen, ohne Gruppe zuletzt", () => {
    const groups = groupedBy(rows, (row) => (row.day ? row.day.slice(0, 4) : ""));
    expect(groups.map((group) => [group.key, group.rows.length])).toEqual([
      ["2026", 2],
      ["", 1],
    ]);
  });
});

describe("Ansicht am Handy", () => {
  it("bündelt Sortieren und Gruppieren hinter einem Knopf mit der aktuellen Wahl", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 760px"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(<Demo />);
    expect(screen.queryByLabelText("Sortieren")).toBeNull();
    const button = screen.getByRole("button", { name: /Ansicht/ });
    expect(button).toHaveTextContent("Datum, neueste zuerst · nicht gruppieren");
    fireEvent.click(button);
    const sheet = screen.getByRole("dialog", { name: "Ansicht" });
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "monat" } });
    expect(screen.getByRole("status")).toHaveTextContent("datum-ab-monat");
    expect(sheet).toBeVisible();
  });
});
