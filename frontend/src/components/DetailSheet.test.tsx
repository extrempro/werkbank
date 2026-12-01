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
});
