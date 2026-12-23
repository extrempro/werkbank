import { cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { navigate, usePath, useSearchParam } from "./router";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

/** Wechselt die Adresse, sobald die Seite steht, aber bevor `useEffect` gelaufen ist. */
function EarlyClick({ to }: { to: string }) {
  const path = usePath();
  const choice = useSearchParam("auswahl");
  useLayoutEffect(() => navigate(to), [to]);
  return (
    <p>
      {path} {choice}
    </p>
  );
}

describe("Router", () => {
  it("verpasst keinen Wechsel direkt nach dem ersten Anzeigen", () => {
    window.history.replaceState(null, "", "/liste");
    render(<EarlyClick to="/andere?auswahl=7" />);
    expect(screen.getByText("/andere 7")).toBeTruthy();
  });
});
