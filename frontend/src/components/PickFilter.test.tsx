import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  areaPicks,
  atSite,
  inArea,
  listAddress,
  NO_SITE,
  OWN_AREAS,
  PickField,
  siteParam,
} from "./PickFilter";

afterEach(cleanup);

describe("Filter aus der Adresse", () => {
  it("behält einen Wert, den es hier nicht gibt, statt alles zu zeigen", () => {
    render(<PickField label="Standort" value="9" options={[]} onChange={() => undefined} />);
    const select = screen.getByLabelText("Standort") as HTMLSelectElement;
    expect(select.value).toBe("9");
    expect(screen.getByRole("option", { name: "hier nichts" })).toBeTruthy();
  });

  it("prüft Standort und Bereich", () => {
    const [mine, other] = [
      { id: 1, name: "A" },
      { id: 2, name: "B" },
    ];
    expect(inArea("", null, [])).toBe(true);
    expect(inArea(OWN_AREAS, mine!, [mine!])).toBe(true);
    expect(inArea(OWN_AREAS, other!, [mine!])).toBe(false);
    expect(inArea("2", other!, [])).toBe(true);
    expect(inArea("2", null, [])).toBe(false);
    expect([atSite("", 3), atSite("3", 3), atSite("3", null), atSite(NO_SITE, null)]).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(areaPicks([mine!], false).map(({ value }) => value)).toEqual(["1"]);
    expect(areaPicks([mine!], true)[0]).toEqual({ value: "meine", label: "Meine Bereiche" });
  });

  it("gibt den Standort für den Server und die Adresse der Liste", () => {
    expect([siteParam(""), siteParam(NO_SITE), siteParam("4"), siteParam("x")]).toEqual([
      null,
      0,
      4,
      // Unbekanntes findet nichts, statt wie „ohne“ zu wirken
      2_000_000_000,
    ]);
    expect(listAddress({ grund: "", standort: "4" })).toBe("?standort=4");
    expect(listAddress({ grund: "" })).toBe("");
  });
});
