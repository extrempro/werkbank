import { describe, expect, it } from "vitest";
import { newsText, sinceText } from "./catchup";

describe("catchup", () => {
  const now = new Date(2026, 10, 29, 12, 0);

  it("beschreibt den Zeitpunkt des letzten Besuchs", () => {
    expect(sinceText(new Date(2026, 10, 29, 9, 10).toISOString(), now)).toBe("heute, 09:10");
    expect(sinceText(new Date(2026, 10, 28, 17, 42).toISOString(), now)).toBe("gestern, 17:42");
    expect(sinceText(new Date(2026, 10, 27, 17, 42).toISOString(), now)).toBe("Freitag, 17:42");
    expect(sinceText(new Date(2026, 10, 12, 17, 42).toISOString(), now)).toBe("12. Nov., 17:42");
    expect(sinceText("unsinn", now)).toBe("");
  });

  it("zählt Neuigkeiten in Einzahl und Mehrzahl", () => {
    expect(newsText(1)).toBe("1 Neuigkeit");
    expect(newsText(0)).toBe("0 Neuigkeiten");
    expect(newsText(23)).toBe("23 Neuigkeiten");
  });
});
