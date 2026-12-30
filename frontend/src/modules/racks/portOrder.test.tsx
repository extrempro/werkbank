import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { portInput, portProblems, PortRows, portRows, type PortRow } from "./PortRows";

const group = (id: number, prefix: string, count: number) => ({
  id,
  kind: "kupfer",
  prefix,
  count,
  side: "vorn" as const,
  rows: 1,
  poe: null,
  flow: "" as const,
  plug: "" as const,
});
let shown: PortRow[] = [];
function Harness({ names }: { names: string[] }) {
  const [rows, setRows] = useState(() =>
    portRows(names.map((name, index) => group(index + 10, name, index + 1))),
  );
  useEffect(() => {
    shown = rows;
  }, [rows]);
  return <PortRows rows={rows} deviceKind="switch" problems={[]} onChange={setRows} />;
}
const sent = () => portInput(shown, "switch").map(({ id, prefix, count }) => [id, prefix, count]);
const said = () => document.querySelector('.port-rows > [role="status"]')?.textContent;
const button = (name: string) => screen.getByRole("button", { name });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Anschlüsse ordnen", () => {
  it("tauscht mit den Pfeilen; jede Zeile behält Kennung und Werte", () => {
    render(<Harness names={["A", "B", "C"]} />);
    fireEvent.click(button("Anschlüsse 3 nach oben"));
    expect(sent()).toEqual([
      [10, "A", 1],
      [12, "C", 3],
      [11, "B", 2],
    ]);
    expect(said()).toBe("Anschlüsse „C“ stehen jetzt auf Platz 2 von 3.");
    expect(document.activeElement).toBe(button("Anschlüsse 2 nach oben"));
    // Ganz oben ist der Pfeil gesperrt, der Fokus geht auf den anderen
    fireEvent.click(button("Anschlüsse 2 nach oben"));
    expect(document.activeElement).toBe(button("Anschlüsse 1 nach unten"));
    expect(button("Anschlüsse 1 nach oben")).toHaveProperty("disabled", true);
    expect(button("Anschlüsse 3 nach unten")).toHaveProperty("disabled", true);
  });

  it("zeigt bei einer einzigen Zeile nichts zum Ordnen", () => {
    const { container } = render(<Harness names={["A"]} />);
    expect(screen.queryByRole("button", { name: /nach oben|nach unten/ })).toBeNull();
    expect(container.querySelector(".rack-grip")).toBeNull();
  });

  /** Zeilen liegen untereinander, je 100 px hoch */
  const layOut = (container: HTMLElement) => {
    const lines = () => [...container.querySelectorAll<HTMLElement>("[data-ordnen]")];
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, lines().indexOf(this) * 100, 500, 100);
    });
    document.elementFromPoint = (_x, y) => lines()[Math.floor(y / 100)] ?? null;
    return (index: number) => lines()[index]!.querySelector(".rack-grip")!;
  };
  const press = (on: Element, clientY: number) =>
    fireEvent.pointerDown(on, { button: 0, isPrimary: true, pointerId: 1, clientX: 5, clientY });
  const drag = (clientY: number) =>
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 5, clientY });

  it("zieht am Griff, erst ab der Mitte der nächsten Zeile", () => {
    const { container } = render(<Harness names={["A", "B", "C"]} />);
    const grip = layOut(container);
    press(grip(0), 20);
    drag(130);
    expect(sent().map(([id]) => id)).toEqual([10, 11, 12]);
    drag(170);
    expect(sent().map(([id]) => id)).toEqual([11, 10, 12]);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(said()).toContain("„A“ stehen jetzt auf Platz 2 von 3");
  });

  it("rückt auch bei einem schnellen Sprung bis vor die Zeile unter dem Zeiger", () => {
    const { container } = render(<Harness names={["A", "B", "C"]} />);
    const grip = layOut(container);
    press(grip(0), 20);
    drag(220);
    expect(sent().map(([id]) => id)).toEqual([11, 10, 12]);
  });

  it("nennt in der Fehlerübersicht die Bezeichnung statt der Nummer", () => {
    const rows = portRows([group(1, "SFP", 0), group(2, "", 0)]);
    expect(portProblems(rows, "switch").map(({ label }) => label)).toEqual([
      "Anschlüsse „SFP“",
      "Anschlüsse ohne Bezeichnung",
    ]);
  });

  it("stellt mit Esc den Stand davor her und zieht nicht an Feldern", () => {
    const { container } = render(<Harness names={["A", "B"]} />);
    const grip = layOut(container);
    press(grip(0), 20);
    drag(180);
    expect(sent().map(([id]) => id)).toEqual([11, 10]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(sent().map(([id]) => id)).toEqual([10, 11]);
    press(screen.getAllByLabelText(/^Bezeichnung/)[0]!, 20);
    drag(180);
    expect(sent().map(([id]) => id)).toEqual([10, 11]);
  });
});
