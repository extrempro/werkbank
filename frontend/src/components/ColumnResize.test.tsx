import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColumnResetButton, useColumnResize } from "./ColumnResize";

function Liste({ hideSource = false }: { hideSource?: boolean }) {
  const ref = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(ref, "test-liste");
  return (
    <>
      <ColumnResetButton state={columns} />
      <table ref={ref}>
        <thead>
          <tr>
            <th>Name</th>
            <th style={hideSource ? { display: "none" } : undefined}>Quelle</th>
            <th>Ziel</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>a</td>
            <td>b</td>
            <td>c</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  // jsdom rechnet kein Layout: Tabelle 900 px, jede Spalte 300 px
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const width = this.tagName === "TABLE" ? 900 : 300;
    return { width, height: 40, top: 0, left: 0, right: width, bottom: 40, x: 0, y: 0 } as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useColumnResize", () => {
  it("streckt die sichtbaren Spalten, wenn eine Nebenspalte ausgeblendet ist", () => {
    window.localStorage.setItem("werkbank.spalten.test-liste", JSON.stringify([20, 50, 30]));
    render(<Liste hideSource />);
    const head = screen.getAllByRole("columnheader", { hidden: true });
    // Gemerkt 20/50/30; ohne „Quelle“ füllen Name und Ziel die ganze Breite (20:30).
    expect(head[0]?.style.width).toBe("40%");
    expect(head[1]?.style.width).toBe("");
    expect(head[2]?.style.width).toBe("60%");
    // Ziehen am Namen gibt die Breite an die nächste sichtbare Spalte; „Quelle“ bleibt gemerkt.
    act(() => {
      fireEvent.keyDown(screen.getAllByRole("separator", { hidden: true })[0] as HTMLElement, {
        key: "ArrowRight",
      });
    });
    expect(head[0]?.style.width).toBe("42%");
    expect(head[2]?.style.width).toBe("58%");
    expect(JSON.parse(window.localStorage.getItem("werkbank.spalten.test-liste") ?? "[]")).toEqual([
      21, 50, 29,
    ]);
  });

  it("hängt Griffe an, ändert Breiten per Tastatur, merkt sie und setzt sie zurück", () => {
    render(<Liste />);
    const handles = screen.getAllByRole("separator");
    // Kein Griff an der letzten Spalte
    expect(handles).toHaveLength(2);
    expect(handles[0]).toHaveAccessibleName("Breite der Spalte Name");
    expect(screen.queryByRole("button", { name: "Spaltenbreiten zurücksetzen" })).toBeNull();

    act(() => {
      fireEvent.keyDown(handles[0] as HTMLElement, { key: "ArrowRight" });
    });
    const head = screen.getAllByRole("columnheader");
    // Breiter: Name nimmt Quelle Platz weg, Ziel bleibt
    expect(head[0]?.style.width).toBe("35.33%");
    expect(head[1]?.style.width).toBe("31.33%");
    expect(head[2]?.style.width).toBe("33.33%");
    expect(JSON.parse(window.localStorage.getItem("werkbank.spalten.test-liste") ?? "[]")).toEqual([
      35.33, 31.33, 33.33,
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Spaltenbreiten zurücksetzen" }));
    expect(head[0]?.style.width).toBe("");
    expect(window.localStorage.getItem("werkbank.spalten.test-liste")).toBeNull();
  });

  it("lädt gemerkte Breiten und hält die Mindestbreite", () => {
    window.localStorage.setItem("werkbank.spalten.test-liste", JSON.stringify([10, 60, 30]));
    render(<Liste />);
    const head = screen.getAllByRole("columnheader");
    expect(head[1]?.style.width).toBe("60%");
    const handle = screen.getAllByRole("separator")[0] as HTMLElement;
    act(() => {
      fireEvent.keyDown(handle, { key: "ArrowLeft" });
      fireEvent.keyDown(handle, { key: "ArrowLeft" });
      fireEvent.keyDown(handle, { key: "ArrowLeft" });
    });
    // 56 px von 900 px sind 6,22 %: schmaler geht es nicht
    expect(head[0]?.style.width).toBe("6.22%");
  });
});
