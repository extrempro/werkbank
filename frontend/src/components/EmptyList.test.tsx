import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmptyList } from "./EmptyList";

afterEach(cleanup);

describe("EmptyList", () => {
  it("bietet mit Filter „Filter aufheben“ an", () => {
    const reset = vi.fn();
    render(<EmptyList noun="Geräte" onReset={reset} action={<button>Gerät erfassen</button>} />);
    expect(screen.getByRole("status")).toHaveTextContent("Keine Geräte für diese Auswahl.");
    expect(screen.queryByRole("button", { name: "Gerät erfassen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(reset).toHaveBeenCalled();
  });

  it("sagt ohne Filter, dass es noch nichts gibt, und zeigt den nächsten Schritt", () => {
    render(<EmptyList noun="Arbeitsplätze" action={<button>Arbeitsplatz anlegen</button>} />);
    expect(screen.getByRole("status")).toHaveTextContent("Noch keine Arbeitsplätze.");
    expect(screen.getByRole("button", { name: "Arbeitsplatz anlegen" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Filter aufheben" })).toBeNull();
  });
});
