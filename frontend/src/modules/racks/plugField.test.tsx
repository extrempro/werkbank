import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { portInput, PortRows, portRows, type PortRow } from "./PortRows";

let rows: PortRow[] = [];
function Stage() {
  const [value, setValue] = useState(() =>
    portRows([
      {
        id: null,
        kind: "lwl",
        prefix: "Uplink",
        count: 4,
        side: "vorn",
        rows: 1,
        poe: null,
        flow: "",
        plug: "",
      },
    ]),
  );
  useEffect(() => {
    rows = value;
  });
  return <PortRows rows={value} deviceKind="switch" problems={[]} onChange={setValue} />;
}
afterEach(cleanup);

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("Steckerform in der Zeile", () => {
  it("bietet bei LWL nur dessen Formen an, getrennt nach Schacht und Buchse", () => {
    render(<Stage />);
    expect(screen.queryByLabelText("Stromrichtung")).toBeNull();
    fireEvent.click(button("Steckerform ohne Angabe"));
    const names = (group: string) =>
      within(screen.getByRole("group", { name: group }))
        .getAllByRole("button")
        .map((entry) => entry.querySelector("strong")?.textContent);
    expect(names("LWL: Schacht für Module")).toEqual(["SFP", "QSFP"]);
    expect(names("LWL: feste Buchse")).toEqual(["LC", "SC", "ST", "E2000", "MPO"]);
    expect(screen.queryByRole("group", { name: "Strom rein" })).toBeNull();
    fireEvent.click(button(/^E2000/));
    expect(button(/^Steckerform E2000/)).toHaveFocus();
    expect(portInput(rows, "switch")).toMatchObject([{ kind: "lwl", plug: "E2000", flow: "" }]);
  });

  it("vergisst die Form, wenn die Art wechselt", () => {
    render(<Stage />);
    fireEvent.click(button("Steckerform ohne Angabe"));
    fireEvent.click(button(/^LC/));
    fireEvent.change(screen.getByLabelText("Art"), { target: { value: "strom" } });
    // Mit der Form von LWL wäre die Richtung nicht mehr zu wählen
    expect(button("Steckerform ohne Angabe")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText("Stromrichtung")).toBeInTheDocument();
    expect(portInput(rows, "switch")).toMatchObject([{ kind: "strom", plug: "" }]);
  });
});
