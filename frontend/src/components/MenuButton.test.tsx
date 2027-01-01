import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MenuButton } from "./MenuButton";

afterEach(cleanup);

describe("MenuButton", () => {
  const show = () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <>
        <MenuButton
          actions={[
            { label: "Rack anlegen", icon: "plus", run: first },
            { label: "Racks ordnen", icon: "sortieren", run: second },
          ]}
        />
        <p>Daneben</p>
      </>,
    );
    const button = screen.getByRole("button", { name: "Weitere Aktionen" });
    fireEvent.click(button);
    return { button, first, second };
  };

  it("öffnet mit Fokus auf dem ersten Eintrag und geht mit Pfeiltasten im Kreis", () => {
    const { button } = show();
    expect(button).toHaveAttribute("aria-expanded", "true");
    const [one, two] = screen.getAllByRole("menuitem");
    expect(one).toHaveFocus();
    fireEvent.keyDown(one!, { key: "ArrowUp" });
    expect(two).toHaveFocus();
    fireEvent.keyDown(two!, { key: "ArrowDown" });
    expect(one).toHaveFocus();
    fireEvent.keyDown(one!, { key: "End" });
    expect(two).toHaveFocus();
  });

  it("führt die Aktion aus und schließt", () => {
    const { button, first, second } = show();
    fireEvent.click(screen.getByRole("menuitem", { name: "Racks ordnen" }));
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("schließt mit Esc und beim Klick daneben, ohne etwas zu tun", () => {
    const { button, first } = show();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByText("Daneben"));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(first).not.toHaveBeenCalled();
  });

  it("lädt eine Datei über einen Link, auch per Tastatur erreichbar", () => {
    render(
      <MenuButton
        actions={[{ label: "Datei herunterladen", icon: "herunterladen", download: "/api/datei" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Weitere Aktionen" }));
    const item = screen.getByRole("menuitem", { name: "Datei herunterladen" });
    expect(item).toHaveAttribute("href", "/api/datei");
    expect(item).toHaveAttribute("download");
    expect(item).toHaveFocus();
  });
});
