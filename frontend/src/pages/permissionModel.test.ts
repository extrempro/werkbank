import { describe, expect, it } from "vitest";
import {
  baselineOf,
  groupBySection,
  originOf,
  overridesFor,
  profileTone,
  type PermissionProfile,
} from "./permissionModel";

const profile = (id: number, name: string, levels: Record<string, number>): PermissionProfile => ({
  id,
  name,
  description: "",
  levels,
  member_count: 0,
});

const IT = profile(1, "IT-Team", { budget: 1, tools: 1 });
const CONTROLLING = profile(2, "Controlling", { budget: 3 });
const ALL = [IT, CONTROLLING];

describe("Berechtigungsprofile", () => {
  it("nimmt je Bereich die höchste Stufe der eigenen Profile", () => {
    expect(baselineOf(ALL, [1, 2])).toEqual({ budget: 3, tools: 1 });
    expect(baselineOf(ALL, [1])).toEqual({ budget: 1, tools: 1 });
    expect(baselineOf(ALL, [])).toEqual({});
  });

  it("zeigt die Herkunft bei Überschneidungen", () => {
    expect(originOf("budget", 3, ALL, [1, 2])).toEqual({
      kind: "profile",
      from: [CONTROLLING],
      also: [{ profile: IT, level: 1 }],
    });
    expect(originOf("doku", 0, ALL, [1, 2])).toEqual({ kind: "none" });
  });

  it("erkennt höhere und niedrigere Abweichungen", () => {
    expect(originOf("budget", 1, ALL, [1, 2])).toEqual({ kind: "override", base: 3, lower: true });
    expect(originOf("doku", 2, ALL, [1])).toEqual({ kind: "override", base: 0, lower: false });
    expect(
      overridesFor({ budget: 1, tools: 1 }, { budget: 3, tools: 1 }, ["budget", "tools"]),
    ).toEqual(["budget"]);
  });

  it("vergibt Farben fest nach Reihenfolge und ordnet Bereiche nach Abschnitten", () => {
    expect(profileTone(ALL, 2)).toBe(1);
    expect(profileTone(ALL, 99)).toBe(0);
    const areas = [
      { key: "budget", section: "Finanzen" },
      { key: "tools", section: "Betrieb" },
      { key: "neu", section: "Neu" },
    ];
    expect(groupBySection(areas, ["Betrieb", "Finanzen", "Leer"]).map((g) => g.section)).toEqual([
      "Betrieb",
      "Finanzen",
      "Neu",
    ]);
  });
});
