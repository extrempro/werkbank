import { afterEach, describe, expect, it, vi } from "vitest";
import { storedSize, storeSize, unitFor } from "./rackSize";

const screenOf = (width: number, height: number) => ({ width, height, lines: 42, racks: 3 });

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("Größe der Racks", () => {
  it("füllt bei „Automatisch“ die Höhe, nie kleiner als bisher und nie riesig", () => {
    expect(unitFor("auto", screenOf(1200, 700))).toBe(24);
    expect(unitFor("auto", screenOf(3700, 1980))).toBe(44);
    expect(unitFor("auto", { ...screenOf(1200, 700), lines: 12 })).toBe(47);
    expect(unitFor("auto", { ...screenOf(1200, 700), lines: 6 })).toBe(60);
  });

  it("füllt bei „Groß“ die Breite", () => {
    expect(unitFor("gross", screenOf(1200, 700))).toBe(40);
    expect(unitFor("gross", screenOf(1800, 700))).toBe(45);
    expect(unitFor("gross", { ...screenOf(3700, 1300), racks: 2 })).toBe(60);
  });

  it("lässt bei „Groß“ Platz für die senkrechten Leisten", () => {
    const strips = 2;
    const unit = unitFor("gross", { ...screenOf(2100, 700), strips });
    expect(unit).toBeLessThan(unitFor("gross", screenOf(2100, 700)));
    expect(3 * (unit * 11.4 + 72 + strips * (unit / 2 + 20)) + 32).toBeLessThanOrEqual(2100);
  });

  it("bleibt bei „Kompakt“ fest, mit dem Finger groß genug zum Tippen", () => {
    expect(unitFor("kompakt", screenOf(3700, 1980))).toBe(24);
    expect(unitFor("kompakt", { ...screenOf(1000, 700), touch: true })).toBe(32);
  });

  it("merkt sich die Wahl; Unbekanntes und gesperrter Speicher ergeben „Automatisch“", () => {
    expect(storedSize()).toBe("auto");
    storeSize("gross");
    expect(storedSize()).toBe("gross");
    window.localStorage.setItem("werkbank-rack-groesse", "riesig");
    expect(storedSize()).toBe("auto");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("gesperrt");
    });
    expect(storedSize()).toBe("auto");
  });
});
