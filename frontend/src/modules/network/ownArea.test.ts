import { describe, expect, it } from "vitest";
import { areaOptions, departmentNote, proposedArea, withDepartment, type OwnArea } from "./ownArea";
import { onlyDepartment, placeIn, placeOf, placeProblems, type PlaceOptions } from "./PlaceFields";

const area = (id: number, member: boolean, department_id: number | null = null): OwnArea => ({
  id,
  name: `Bereich ${id}`,
  member,
  department_id,
});
const departments = [
  { id: 5, name: "Technik" },
  { id: 6, name: "Verwaltung" },
];

describe("Vorauswahl des Bereichs", () => {
  it("nimmt den einzigen, in dem man Mitglied ist, auch wenn mehr zur Wahl stehen", () => {
    expect(proposedArea([area(1, false), area(2, true), area(3, false)])).toBe("2");
  });

  it("rät nicht bei mehreren eigenen und nicht ohne eigenen", () => {
    expect(proposedArea([area(1, true), area(2, true), area(3, false)])).toBe("");
    expect(proposedArea([area(1, false), area(2, false)])).toBe("");
    expect(proposedArea([])).toBe("");
  });

  it("nimmt den einzigen überhaupt", () => {
    expect(proposedArea([area(1, false)])).toBe("1");
  });

  it("stellt eigene nach oben und kennzeichnet sie nur neben fremden", () => {
    expect(areaOptions([area(1, false), area(2, true)])).toEqual([
      { id: 2, label: "Bereich 2", detail: "Du bist Mitglied" },
      { id: 1, label: "Bereich 1", detail: undefined },
    ]);
    expect(areaOptions([area(1, true), area(2, true)])[0]?.detail).toBeUndefined();
  });
});

describe("Vorauswahl der Abteilung", () => {
  const choices = { areas: [area(1, true, 5), area(2, true), area(3, true, 99)], departments };

  it("folgt dem Bereich, bis jemand selbst wählt", () => {
    const start = withDepartment({ area: "1", department: "" }, choices);
    expect(start.department).toBe("5");
    expect(departmentNote(start, choices)).toContain("„Bereich 1“");
    // Ohne hinterlegte oder mit einer, die es nicht mehr gibt: keine
    expect(withDepartment({ ...start, area: "2" }, choices).department).toBe("");
    expect(withDepartment({ ...start, area: "3" }, choices).department).toBe("");
    const own = { area: "1", department: "6", ownDepartment: true };
    expect(withDepartment(own, choices).department).toBe("6");
    // Bewusst keine bleibt auch keine
    expect(withDepartment({ ...own, department: "" }, choices).department).toBe("");
    expect(departmentNote(own, choices)).toBeNull();
  });

  it("nimmt bei vorgegebenem Bereich dessen Abteilung, nicht die des eigenen", () => {
    const options: PlaceOptions = {
      ownAreas: [area(1, true, 5), area(2, false, 6)],
      departments,
      sites: [],
      withoutArea: false,
    };
    const start = placeOf(null, options);
    expect(start).toMatchObject({ area: "1", department: "5" });
    expect(placeIn(start, "2", options)).toMatchObject({ area: "2", department: "6" });
  });

  it("schlägt vorhandenen ohne Abteilung die des Bereichs vor und lässt eine gewählte stehen", () => {
    const options: PlaceOptions = {
      ownAreas: choices.areas,
      departments,
      sites: [],
      withoutArea: false,
    };
    const entry = { area: { id: 1, name: "Bereich 1" }, site: null, responsible: null };
    expect(placeOf(entry, options).department).toBe("5");
    const chosen = placeOf({ ...entry, responsible: onlyDepartment(departments[1]!) }, options);
    expect(chosen.department).toBe(String(departments[1]!.id));
    expect(placeIn(chosen, "1", options).department).toBe(chosen.department);
    const missing = { ...placeOf(entry, options), department: "" };
    expect(placeProblems(missing, options).map((found) => found.id)).toEqual(["netz-abteilung"]);
    // Ohne Abteilungen in den Stammdaten gibt es nichts zu wählen
    expect(placeProblems(missing, { ...options, departments: [] })).toEqual([]);
    expect(placeOf(null, { ...options, ownAreas: [area(1, true, 5)] })).toMatchObject({
      area: "1",
      department: "5",
    });
  });
});
