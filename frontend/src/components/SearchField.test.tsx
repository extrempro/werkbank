import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchField } from "./SearchField";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SearchField", () => {
  it("lässt nach dem Entfernen keinen Zeitgeber zurück", () => {
    // Sonst läuft das Schließen nach dem Verlassen des Felds ins Leere (Fehler in Tests, die
    // kurz nach einem Wechsel des Fokus enden).
    vi.useFakeTimers();
    const view = render(<SearchField value="" onChange={() => undefined} />);
    const input = screen.getByRole("combobox", { name: "Suchen" });
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
