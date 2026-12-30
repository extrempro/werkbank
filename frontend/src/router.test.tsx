import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  fromHere,
  navigate,
  navigateBack,
  navigateBeside,
  originNow,
  useKept,
  usePath,
  useSearchParam,
} from "./router";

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

function List() {
  const [search, setSearch] = useKept("suche");
  return (
    <main>
      <h1>Liste</h1>
      <input value={search} onChange={(event) => setSearch(event.target.value)} />
    </main>
  );
}

describe("Herkunft und Suchtext", () => {
  const visit = (path: string, title: string) => {
    act(() => fromHere(() => navigate(path)));
    cleanup();
    render(
      <main>
        <h1>{title}</h1>
      </main>,
    );
  };

  it("behält den ganzen Weg, auch im Kreis", () => {
    navigate("/liste");
    render(<List />);
    visit("/a", "A");
    visit("/b", "B");
    visit("/a", "A");
    const names = [];
    for (let origin = originNow(); origin; origin = originNow()) {
      names.push(origin.label);
      const back = origin;
      act(() => navigateBack(back));
    }
    expect(names).toEqual(["B", "A", "Liste"]);
    expect(window.location.pathname).toBe("/liste");
  });

  it("bringt den Suchtext zurück, aber nicht in die Adresse", () => {
    navigate("/liste");
    render(<List />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Ina" } });
    // Nicht in der Adresse und nicht im Verlauf: Dort läse ihn die nächste Person im selben Tab
    expect(window.location.href + JSON.stringify(window.history.state)).not.toContain("Ina");
    visit("/a", "A");
    const origin = originNow();
    expect(origin?.label).toBe("Liste");
    act(() => origin && navigateBack(origin));
    cleanup();
    render(<List />);
    expect(screen.getByRole("textbox")).toHaveValue("Ina");
    // Über das Menü beginnt die Liste leer
    act(() => navigate("/a"));
    act(() => navigate("/liste"));
    cleanup();
    render(<List />);
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("bleibt bei Reitern und gleichrangigen Seiten, nicht beim Menü", () => {
    navigate("/liste");
    render(<List />);
    visit("/a", "A");
    navigate("/a?reiter=infos");
    expect(originNow()?.label).toBe("Liste");
    navigateBeside("/b");
    expect(originNow()?.label).toBe("Liste");
    navigate("/c");
    expect(originNow()).toBeNull();
  });
});
