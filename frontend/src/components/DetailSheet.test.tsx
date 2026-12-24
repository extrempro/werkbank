import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DetailSheet } from "./DetailSheet";

afterEach(cleanup);

describe("DetailSheet", () => {
  it("ist ein modales Blatt, schließt mit ×, Esc und Klick daneben", () => {
    const onClose = vi.fn();
    render(
      <DetailSheet label="Detail der Stelle" onClose={onClose}>
        <input aria-label="Stelle" />
      </DetailSheet>,
    );
    const sheet = screen.getByRole("dialog", { name: "Detail der Stelle" });
    expect(sheet).toHaveAttribute("aria-modal", "true");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Detail schließen" }));
    fireEvent.click(screen.getByRole("button", { name: "Detail schließen" }));
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(sheet.parentElement as HTMLElement);
    fireEvent.mouseDown(sheet);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("blättert mit Knöpfen und Pfeiltasten, nicht aus Eingabefeldern", () => {
    const onNext = vi.fn();
    render(
      <DetailSheet
        label="Posten"
        onClose={vi.fn()}
        paging={{ position: 1, total: 3, onPrev: null, onNext }}
        tools={<span>Werkzeug</span>}
        foot={<button type="button">Bearbeiten</button>}
        wide
      >
        <input aria-label="Notiz" />
      </DetailSheet>,
    );
    const sheet = screen.getByRole("dialog", { name: "Posten" });
    expect(sheet).toHaveClass("detail-sheet-fixed", "detail-sheet-wide");
    expect(screen.getByText("1 von 3")).toBeVisible();
    expect(screen.getByText("Werkzeug")).toBeVisible();
    expect(screen.getByRole("button", { name: "Bearbeiten" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Vorige" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Nächste" }));
    fireEvent.keyDown(sheet, { key: "ArrowDown" });
    fireEvent.keyDown(sheet, { key: "ArrowUp" });
    fireEvent.keyDown(screen.getByLabelText("Notiz"), { key: "ArrowDown" });
    expect(onNext).toHaveBeenCalledTimes(2);
  });

  it("nennt keine Stelle, wenn der Eintrag nicht in der gezeigten Liste steht", () => {
    render(
      <DetailSheet
        label="Posten"
        onClose={vi.fn()}
        paging={{ position: 0, total: 3, onPrev: null, onNext: null }}
      >
        Inhalt
      </DetailSheet>,
    );
    expect(screen.queryByText(/von 3/)).toBeNull();
    expect(screen.getByRole("button", { name: "Nächste" })).toBeDisabled();
  });
});
