import { describe, expect, it } from "vitest";
import { COLUMN_MAX, COLUMN_MIN, clampWidth, shownWidths, sortOrder } from "./tableData";

const sorted = (values: string[], direction: "auf" | "ab" = "auf") =>
  sortOrder(values, direction).map((index) => values[index]);

describe("Doku-Tabellen: Breiten", () => {
  it("bleibt zwischen Mindest- und Höchstbreite und nie schmaler als das längste Wort", () => {
    expect(clampWidth(10)).toBe(COLUMN_MIN);
    expect(clampWidth(9999)).toBe(COLUMN_MAX);
    expect(clampWidth(80, 131)).toBe(131);
    expect(clampWidth(200.4, 131)).toBe(200);
  });

  it("teilt den Platz ohne eigene Breiten gleichmäßig auf", () => {
    expect(shownWidths([null, null, null], [70, 80, 90], 900)).toEqual([300, 300, 300]);
  });

  it("gibt einem langen Wort mehr Platz und lässt die Tabelle dabei in den Rahmen passen", () => {
    const widths = shownWidths([null, null, null], [70, 70, 250], 540);
    expect(widths).toEqual([145, 145, 250]);
  });

  it("wird breiter als der Rahmen, wenn die Spalten nicht hineinpassen", () => {
    const widths = shownWidths(Array(6).fill(null), Array(6).fill(70), 360);
    expect(widths).toEqual(Array(6).fill(150));
  });

  it("behält gespeicherte Breiten, aber keine Spalte unter ihrem längsten Wort", () => {
    expect(shownWidths([100, 300, null], [120, 80, 80], 900)).toEqual([120, 300, 150]);
  });
});

describe("Doku-Tabellen: Reihenfolge", () => {
  it("sortiert Text nach dem Alphabet und Zahlen darin der Größe nach", () => {
    expect(sorted(["Switch 10", "Ärger", "switch 9", "Zange"])).toEqual([
      "Ärger",
      "switch 9",
      "Switch 10",
      "Zange",
    ]);
  });

  it("sortiert Datum nach dem Tag, nicht nach dem Text", () => {
    expect(sorted(["03.11.2026", "21.01.2026", "02.12.2025"])).toEqual([
      "02.12.2025",
      "21.01.2026",
      "03.11.2026",
    ]);
  });

  it("sortiert Zahlen, Beträge und Prozente nach dem Wert", () => {
    expect(sorted(["1.234,50 €", "99 €", "-3 €"])).toEqual(["-3 €", "99 €", "1.234,50 €"]);
    expect(sorted(["80 %", "9 %"], "ab")).toEqual(["80 %", "9 %"]);
  });

  it("sortiert Adressen je Abschnitt der Größe nach", () => {
    expect(sorted(["10.0.0.12", "10.0.0.2", "10.0.0.100"])).toEqual([
      "10.0.0.2",
      "10.0.0.12",
      "10.0.0.100",
    ]);
  });

  it("stellt leere Werte in beiden Richtungen ans Ende und lässt gleiche stehen", () => {
    expect(sortOrder(["", "b", "a", " ", "b"], "auf")).toEqual([2, 1, 4, 0, 3]);
    expect(sortOrder(["", "b", "a", " ", "b"], "ab")).toEqual([1, 4, 2, 0, 3]);
  });
});
