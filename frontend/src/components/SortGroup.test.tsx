import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SortGroupFields, SortHeader, useSortGroup, type SortOption } from "./SortGroup";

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
