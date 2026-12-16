import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SectionIndex } from "./SectionIndex";
import { useDirtyForms } from "./useDirtyForms";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Page() {
  const ref = useRef<HTMLDivElement>(null);
  const unsaved = useDirtyForms(ref);
  return (
    <>
      <SectionIndex container={ref} unsaved={unsaved} />
      <div ref={ref}>
        {["KI-Texte", "NinjaOne", "Lenovo"].map((title, index) => (
          <section key={title} className="panel" aria-labelledby={`t${index}`}>
            <div className="panel-head">
              <h3 id={`t${index}`}>{title}</h3>
              {index === 0 && <span className="pill pill-ok">eingerichtet</span>}
            </div>
            <form onSubmit={(event) => event.preventDefault()}>
              <label>
                Wert {title}
                <input />
              </label>
              {index < 2 && <button type="submit">Speichern {title}</button>}
            </form>
          </section>
        ))}
      </div>
    </>
  );
}

describe("Auf dieser Seite", () => {
  it("springt zu jedem Kasten und zeigt seinen Stand", () => {
    render(<Page />);
    const index = screen.getByRole("navigation", { name: "Auf dieser Seite" });
    expect(screen.getByRole("link", { name: "KI-Texte" })).toHaveAttribute("href", "#t0");
    expect(index).toHaveTextContent("KI-Texteeingerichtet");
  });

  it("merkt ungespeicherte Formulare, bis sie abgesendet sind", () => {
    vi.useFakeTimers();
    render(<Page />);
    fireEvent.input(screen.getByLabelText("Wert NinjaOne"), { target: { value: "x" } });
    // Ohne Speichern-Knopf (speichert sofort) zählt die Eingabe nicht
    fireEvent.input(screen.getByLabelText("Wert Lenovo"), { target: { value: "y" } });
    act(() => vi.runAllTimers());
    const index = screen.getByRole("navigation", { name: "Auf dieser Seite" });
    expect(index).toHaveTextContent("NinjaOnenicht gespeichert");
    expect(index).not.toHaveTextContent("Lenovonicht gespeichert");
    act(() => {
      fireEvent.submit(screen.getByRole("button", { name: "Speichern NinjaOne" }).closest("form")!);
      vi.runAllTimers();
    });
    expect(index).not.toHaveTextContent("nicht gespeichert");
  });
});
