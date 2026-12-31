import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { areasFor, START_AREA } from "../navigation";
import { RIGHT_ROLES } from "../test/roles";
import { AREA_ICONS, AreaIcon } from "./AreaIcon";

afterEach(cleanup);

describe("AreaIcon", () => {
  it("nimmt Symbol und Namen aus der Bereichsleiste", () => {
    const areas = areasFor(RIGHT_ROLES).filter((area) => area.id !== START_AREA);
    const known = areas.filter((area) => AREA_ICONS[area.id]);
    // Jeder Eintrag der Tabelle ist ein echter Bereich
    expect(known.map((area) => area.id).sort()).toEqual(Object.keys(AREA_ICONS).sort());
    for (const area of known) {
      expect(AREA_ICONS[area.id]).toEqual({ icon: area.icon, label: area.label });
      expect(area.home.split("/")[1]).toBe(area.id);
    }
  });

  it("leitet den Bereich aus dem Ziel ab, auch mit Filter und Sprung", () => {
    const { container, rerender } = render(<AreaIcon link="/tickets?ansicht=mine" />);
    expect(container.firstChild).toHaveAttribute("title", "Tickets");
    rerender(<AreaIcon link="/doku#offene-kommentare" />);
    expect(container.firstChild).toHaveAttribute("title", "Dokumentation");
    rerender(<AreaIcon link="/unbekannt" />);
    expect(container.firstChild).not.toHaveAttribute("title");
    expect(container.querySelector("svg")).not.toBeNull();
  });
});
