import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SIDE_MAX, SIDE_MIN, SideResizer, useSideWidth } from "./SideResizer";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function Harness() {
  const [width, setWidth] = useSideWidth();
  return (
    <>
      <nav id="menu" />
      <output>{width ?? "Vorgabe"}</output>
      <SideResizer width={width} menuId="menu" onChange={setWidth} />
    </>
  );
}

describe("Seitenmenü verstellbar", () => {
  it("verstellt mit Tastatur, merkt sich die Breite und setzt per Doppelklick zurück", () => {
    render(<Harness />);
    const grip = screen.getByRole("button", { name: /Breite des Seitenmenüs ändern/ });
    fireEvent.keyDown(grip, { key: "End" });
    expect(screen.getByRole("status")).toHaveTextContent(String(SIDE_MAX));
    expect(window.localStorage.getItem("werkbank-seitenleiste-breite")).toBe(String(SIDE_MAX));
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent(String(SIDE_MAX));
    fireEvent.keyDown(grip, { key: "Home" });
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent(String(SIDE_MIN + 16));
    fireEvent.doubleClick(grip);
    expect(screen.getByRole("status")).toHaveTextContent("Vorgabe");
    expect(window.localStorage.getItem("werkbank-seitenleiste-breite")).toBeNull();
  });

  it("zieht mit der Maus innerhalb der Grenzen", () => {
    render(<Harness />);
    const grip = screen.getByRole("button", { name: /Breite des Seitenmenüs ändern/ });
    fireEvent.pointerDown(grip, { button: 0, clientX: 300 });
    fireEvent.pointerMove(window, { clientX: 2000 });
    fireEvent.pointerUp(window);
    expect(screen.getByRole("status")).toHaveTextContent(String(SIDE_MAX));
  });
});
