import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fromHere,
  asReturn,
  navigate,
  navigateBack,
  navigateBeside,
  originNow,
  positionNow,
  usePath,
} from "../router";
import { usePagePosition } from "./usePagePosition";

const List = () => <h1>Liste</h1>;
const Device = () => <h1>Gerät</h1>;
const Places = () => (
  <>
    <h1>Standorte</h1>
    <div className="case-list" style={narrow ? { display: "none" } : undefined} />
  </>
);

/** Wie im Layout: Der Pfad bestimmt die Seite, darunter läuft der Hook */
function Shell() {
  const path = usePath();
  const id = path.split("/")[2];
  const page = path.startsWith("/geraet") ? (
    <Device key={id} />
  ) : path.startsWith("/orte") ? (
    <Places />
  ) : (
    <List />
  );
  usePagePosition(page, path, path.startsWith("/teil") ? path : undefined);
  return <main>{page}</main>;
}

let narrow = false;
let scroll = 0;
let height = 5000;
let grow: (() => void) | null = null;

beforeEach(() => {
  scroll = 0;
  height = 5000;
  grow = null;
  narrow = false;
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => scroll);
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockImplementation(() => height);
  vi.stubGlobal("scrollTo", ({ top }: ScrollToOptions) => {
    scroll = Math.min(top ?? 0, height - window.innerHeight);
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(run: () => void) {
        grow = run;
      }
      observe() {}
      disconnect() {
        grow = null;
      }
    },
  );
  window.history.replaceState(null, "", "/liste");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const go = (path: string) => act(() => fromHere(() => navigate(path)));
const back = () => act(() => navigateBack(originNow()!));

describe("Stelle der Seite", () => {
  it("öffnet eine andere Seite oben, auch ein anderes Mitglied des Stacks", () => {
    render(<Shell />);
    scroll = 2000;
    go("/geraet/1");
    expect(scroll).toBe(0);
    scroll = 600;
    act(() => navigateBeside("/geraet/2"));
    expect(scroll).toBe(0);
    expect(originNow()?.url).toBe("/liste");
  });

  it("führt mit „Zurück“ an die alte Stelle, sobald die Liste lang genug ist", () => {
    render(<Shell />);
    scroll = 2000;
    go("/geraet/1");
    height = 900;
    back();
    expect(scroll).toBeLessThan(2000);
    height = 5000;
    act(() => grow?.());
    expect(scroll).toBe(2000);
    expect(grow).toBeNull();
  });

  it("holt niemanden zurück, der schon selbst scrollt", () => {
    render(<Shell />);
    scroll = 2000;
    go("/geraet/1");
    height = 900;
    back();
    scroll = 50;
    act(() => {
      window.dispatchEvent(new Event("wheel"));
    });
    expect(grow).toBeNull();
    expect(scroll).toBe(50);
  });

  it("überlässt einer genaueren Adresse die Stelle", () => {
    render(<Shell />);
    scroll = 2000;
    go("/geraet/1");
    act(() => navigateBack(originNow()!, "/liste?geraet=1"));
    expect(positionNow()).toBeNull();
    expect(scroll).toBe(0);
  });

  it("bleibt bei Reitern und bei Auswahl auf derselben Seite stehen", () => {
    window.history.replaceState(null, "", "/geraet/1");
    render(<Shell />);
    scroll = 700;
    go("/geraet/1?reiter=infos");
    go("/geraet/1/verlauf");
    expect(scroll).toBe(700);
    go("/orte/1");
    scroll = 300;
    go("/orte/2");
    expect(scroll).toBe(300);
  });

  it("beginnt oben, wo der Eintrag die Liste ersetzt, und findet mit „Zurück“ die Zeile", () => {
    window.history.replaceState(null, "", "/orte");
    render(<Shell />);
    scroll = 800;
    narrow = true;
    act(() => navigateBeside("/orte/1"));
    expect(scroll).toBe(0);
    narrow = false;
    act(() => asReturn(() => navigateBeside("/orte")));
    expect(scroll).toBe(800);
  });

  it("findet die Stelle auch ohne gemerkte Herkunft, aber nur mit „Zurück“", () => {
    render(<Shell />);
    scroll = 2000;
    act(() => navigate("/geraet/1"));
    act(() => asReturn(() => navigate("/liste")));
    expect(scroll).toBe(2000);
    act(() => navigate("/geraet/1"));
    act(() => navigate("/liste"));
    expect(scroll).toBe(0);
  });

  it("trennt Seiten mit derselben Komponente über den Abschnitt", () => {
    window.history.replaceState(null, "", "/teil/1");
    render(<Shell />);
    scroll = 700;
    go("/teil/2");
    expect(scroll).toBe(0);
  });
});
