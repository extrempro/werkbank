import { fireEvent, render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyUpdate } from "../sw-register";
import { LoadErrorBoundary, isLoadError } from "./LoadErrorBoundary";

vi.mock("../sw-register", () => ({ applyUpdate: vi.fn(() => Promise.resolve()) }));

const MISSING = "Failed to fetch dynamically imported module: https://example.com/assets/a.js";

function Broken({ message }: { message: string }): ReactNode {
  throw new Error(message);
}

/** Fängt auf, was die Grenze weitergibt */
class Outer extends Component<{ children: ReactNode }, { text: string | null }> {
  override state = { text: null };
  static getDerivedStateFromError(error: Error) {
    return { text: error.message };
  }
  override render() {
    return this.state.text ? <p>außen: {this.state.text}</p> : this.props.children;
  }
}

describe("LoadErrorBoundary", () => {
  // React schreibt gefangene Fehler ins Protokoll
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it("erkennt fehlende Dateien in allen Browsern", () => {
    expect(isLoadError(new TypeError(MISSING))).toBe(true);
    expect(isLoadError(new TypeError("error loading dynamically imported module: x"))).toBe(true);
    expect(isLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isLoadError(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true);
    expect(isLoadError(new Error("x is undefined"))).toBe(false);
  });

  it("zeigt statt einer weißen Seite einen Hinweis und lädt erst auf Klick neu", () => {
    const { rerender } = render(
      <LoadErrorBoundary resetKey="/a">
        <Broken message={MISSING} />
      </LoadErrorBoundary>,
    );
    expect(screen.getByRole("heading", { name: "Diese Seite ließ sich nicht laden" })).toBeTruthy();
    expect(applyUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Neu laden" }));
    expect(applyUpdate).toHaveBeenCalledTimes(1);

    rerender(
      <LoadErrorBoundary resetKey="/b">
        <p>andere Seite</p>
      </LoadErrorBoundary>,
    );
    expect(screen.getByText("andere Seite")).toBeTruthy();
  });

  it("gibt andere Fehler weiter", () => {
    render(
      <Outer>
        <LoadErrorBoundary resetKey="/a">
          <Broken message="x is undefined" />
        </LoadErrorBoundary>
      </Outer>,
    );
    expect(screen.getByText("außen: x is undefined")).toBeTruthy();
  });
});
