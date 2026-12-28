import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DropButton } from "./DropButton";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DropButton", () => {
  const show = () => {
    render(
      <>
        <DropButton label="Räume" name="Räume auswählen">
          {(close) => (
            <button type="button" onClick={close}>
              Fertig
            </button>
          )}
        </DropButton>
        <p>Daneben</p>
      </>,
    );
    const button = screen.getByRole("button", { name: "Räume auswählen" });
    fireEvent.click(button);
    return button;
  };
  const panel = () => screen.queryByRole("group", { name: "Räume auswählen" });

  it("öffnet und schließt die Fläche; der Fokus kehrt zurück", () => {
    const button = show();
    expect(button).toHaveTextContent("Räume");
    expect(panel()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fertig" }));
    expect(panel()).toBeNull();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(panel()).toBeNull();
  });

  it("Esc schließt nur die Fläche, nicht das Fenster dahinter", () => {
    const behind = vi.fn();
    document.addEventListener("keydown", behind);
    const button = show();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(panel()).toBeNull();
    expect(behind).not.toHaveBeenCalled();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(behind).toHaveBeenCalledOnce();
    document.removeEventListener("keydown", behind);
  });

  it("schließt beim Klick daneben, nicht beim Klick hinein", () => {
    show();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Fertig" }));
    expect(panel()).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByText("Daneben"));
    expect(panel()).toBeNull();
  });

  it("ist am Handy mit `sheet` ein Blatt; Esc schließt es, der Fokus kehrt zurück", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(
      <DropButton heading sheet="Raum wechseln" label="Raum 1" name="Raum 1, Raum wechseln">
        {() => <button type="button">Raum 2</button>}
      </DropButton>,
    );
    const heading = screen.getByRole("heading", { level: 1 });
    const button = screen.getByRole("button", { name: "Raum 1, Raum wechseln" });
    expect(heading).toContainElement(button);
    button.focus();
    fireEvent.click(button);
    const sheet = screen.getByRole("dialog", { name: "Raum wechseln" });
    expect(sheet).toContainElement(screen.getByRole("button", { name: "Raum 2" }));
    fireEvent.keyDown(document.activeElement ?? sheet, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("bleibt im Inhalt: rückt nach links und wird neben dem Menü schmaler", () => {
    const place = { left: 700, width: 400 };
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => place.width);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this === document.documentElement
        ? new DOMRect(0, 0, 1000, 800)
        : new DOMRect(place.left, 0, place.width, 100);
    });
    show();
    expect(panel()?.style.left).toBe("-116px");
    expect(panel()?.style.maxWidth).toBe("");
    Object.assign(place, { left: 100, width: 980 });
    fireEvent(window, new Event("resize"));
    expect(panel()?.style.maxWidth).toBe("968px");
    place.width = 400;
    fireEvent(window, new Event("resize"));
    expect(panel()?.style.left).toBe("");
    vi.restoreAllMocks();
  });
});
