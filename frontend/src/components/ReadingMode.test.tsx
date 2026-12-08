import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { applyWidth, saveWidth, storedWidth } from "../layoutWidth";
import { ReadingModeButton } from "./ReadingMode";
import { WidthSwitch } from "./WidthSwitch";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  applyWidth("normal");
});

describe("Breite", () => {
  it("merkt „Breiter“ im Browser und setzt das Attribut", async () => {
    render(<WidthSwitch />);
    fireEvent.click(screen.getByRole("radio", { name: "Breiter" }));
    expect(document.documentElement.dataset.breite).toBe("breiter");
    expect(storedWidth()).toBe("breiter");
    await waitFor(() =>
      expect((screen.getByRole("radio", { name: "Breiter" }) as HTMLInputElement).checked).toBe(
        true,
      ),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Normal" }));
    expect(document.documentElement.dataset.breite).toBeUndefined();
    expect(window.localStorage.getItem("werkbank-breite")).toBeNull();
  });

  it("folgt einer Änderung von anderer Stelle", async () => {
    render(<WidthSwitch />);
    act(() => saveWidth("breiter"));
    await waitFor(() =>
      expect((screen.getByRole("radio", { name: "Breiter" }) as HTMLInputElement).checked).toBe(
        true,
      ),
    );
  });
});

describe("Lesemodus", () => {
  it("schaltet ein und mit Esc wieder aus; beim Verlassen der Seite endet er", async () => {
    const { unmount } = render(<ReadingModeButton />);
    fireEvent.click(screen.getByRole("button", { name: "Lesemodus" }));
    expect(document.documentElement.dataset.lesemodus).toBe("an");
    const end = await screen.findByRole("button", { name: "Lesemodus beenden" });
    expect(end.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.documentElement.dataset.lesemodus).toBeUndefined();
    fireEvent.click(await screen.findByRole("button", { name: "Lesemodus" }));
    unmount();
    expect(document.documentElement.dataset.lesemodus).toBeUndefined();
  });
});
