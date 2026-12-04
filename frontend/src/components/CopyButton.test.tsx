import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyButton } from "./CopyButton";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
});

const clipboard = (writeText: (text: string) => Promise<void>) =>
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

describe("CopyButton", () => {
  it("ist ein kleines Symbol mit Namen und zeigt kurz „Kopiert“", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    clipboard(writeText);
    vi.useFakeTimers();
    render(<CopyButton value="ina@example.com" label="Anmeldename kopieren" />);
    const button = screen.getByRole("button", { name: "Anmeldename kopieren" });
    expect(button).toHaveClass("copy-icon");
    expect(button).toHaveAttribute("title", "Anmeldename kopieren");
    // Nur das Symbol, kein sichtbarer Text
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.textContent).toBe("");
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("ina@example.com");
    expect(button).toHaveClass("is-done");
    expect(button).toHaveTextContent("Kopiert");
    expect(screen.getByRole("status")).toHaveTextContent("In die Zwischenablage kopiert");
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(button).not.toHaveClass("is-done");
    expect(button.textContent).toBe("");
  });

  it("meldet, wenn Kopieren nicht geht", async () => {
    clipboard(() => Promise.reject(new Error("nein")));
    render(<CopyButton value="x" label="Wert kopieren" />);
    const button = screen.getByRole("button", { name: "Wert kopieren" });
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    expect(button).toHaveClass("is-failed");
    expect(button).toHaveTextContent("Ging nicht");
    expect(screen.getByRole("status")).toHaveTextContent("Markiere den Wert");
  });

  it("fehlt ohne Zwischenablage", () => {
    render(<CopyButton value="x" label="Wert kopieren" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
