import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { isViewKey } from "../views";
import { DepartmentChoice } from "./DepartmentChoice";
import { RECENT_DEPARTMENTS, recentChoices, rememberChoice } from "./recentChoice";

const NAMES = ["Einkauf", "Empfang", "Lager", "Personal", "Technik", "Vertrieb"];
const departments = NAMES.map((name, index) => ({ id: index + 1, name }));

function Form({ count = NAMES.length, start = "" }: { count?: number; start?: string }) {
  const [value, setValue] = useState(start);
  return (
    <DepartmentChoice
      label="Abteilung"
      departments={departments.slice(0, count)}
      value={value}
      onChange={setValue}
    />
  );
}

const field = () => screen.getByRole("combobox", { name: "Abteilung" });
const namesIn = (element: HTMLElement) =>
  within(element)
    .getAllByRole("option")
    .map((option) => option.textContent);

async function choose(name: string) {
  fireEvent.focus(field());
  fireEvent.click(await screen.findByRole("option", { name }));
}
const reopen = () => fireEvent.click(screen.getByRole("button", { name: /^Abteilung ändern/ }));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Abteilung wählen", () => {
  it("zeigt ohne Gemerktes die gewohnte Liste ohne Gruppen", async () => {
    render(<Form />);
    fireEvent.focus(field());
    await screen.findByRole("option", { name: "Einkauf" });
    expect(namesIn(screen.getByRole("listbox"))).toEqual(NAMES);
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("zeigt die letzten drei oben, neueste zuerst, jede nur einmal", async () => {
    render(<Form />);
    for (const name of ["Lager", "Technik", "Personal", "Vertrieb", "Technik"]) {
      await choose(name);
      reopen();
      await waitFor(() => expect(screen.getAllByRole("option")[0]).toHaveTextContent(name));
    }
    const recent = screen.getByRole("group", { name: "Zuletzt verwendet" });
    expect(namesIn(recent)).toEqual(["Technik", "Vertrieb", "Personal"]);
    expect(namesIn(screen.getByRole("group", { name: "Weitere Abteilungen" }))).toEqual([
      "Einkauf",
      "Empfang",
      "Lager",
    ]);
    expect(screen.getByText("6 Abteilungen · tippe zum Eingrenzen")).toBeTruthy();
  });

  it("geht mit den Pfeiltasten über beide Gruppen", async () => {
    rememberChoice(RECENT_DEPARTMENTS, 5);
    render(<Form />);
    fireEvent.focus(field());
    await screen.findByRole("group", { name: "Zuletzt verwendet" });
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Einkauf");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(screen.getByRole("button", { name: "Abteilung ändern: Einkauf" })).toBeTruthy();
  });

  it("markiert nach „Ändern“ die zuletzt gewählte", async () => {
    render(<Form />);
    fireEvent.focus(field());
    const option = await screen.findByRole("option", { name: "Technik" });
    fireEvent.mouseEnter(option);
    fireEvent.click(option);
    reopen();
    await waitFor(() =>
      expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Technik"),
    );
  });

  it("sucht beim Tippen wie gewohnt in allen", async () => {
    rememberChoice(RECENT_DEPARTMENTS, 5);
    render(<Form />);
    fireEvent.change(field(), { target: { value: "e" } });
    await waitFor(() => expect(screen.queryByRole("group")).toBeNull());
    await waitFor(() =>
      expect(namesIn(screen.getByRole("listbox"))).toEqual([
        "Einkauf",
        "Empfang",
        "Lager",
        "Personal",
        "Technik",
        "Vertrieb",
      ]),
    );
  });

  it("merkt nur die Wahl von Hand, nicht die Vorauswahl und nicht das Leeren", () => {
    render(<Form start="2" />);
    expect(recentChoices(RECENT_DEPARTMENTS)).toEqual([]);
    reopen();
    expect(recentChoices(RECENT_DEPARTMENTS)).toEqual([]);
  });

  it("lässt Abteilungen weg, die es nicht mehr gibt, und übersteht Unlesbares", async () => {
    window.localStorage.setItem(RECENT_DEPARTMENTS, "99,x,-1,,4");
    render(<Form />);
    fireEvent.focus(field());
    const recent = await screen.findByRole("group", { name: "Zuletzt verwendet" });
    expect(namesIn(recent)).toEqual(["Personal"]);
  });

  it("bleibt bei wenigen Abteilungen bei den Karten", () => {
    rememberChoice(RECENT_DEPARTMENTS, 2);
    render(<Form count={4} />);
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    expect(screen.queryByText("Zuletzt verwendet")).toBeNull();
  });

  it("geht als Ansicht ans Konto", () => {
    expect(isViewKey(RECENT_DEPARTMENTS)).toBe(true);
  });
});
