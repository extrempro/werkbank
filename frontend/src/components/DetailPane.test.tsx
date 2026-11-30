import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeDetail, DetailPane, detailLayout } from "./DetailPane";

afterEach(cleanup);

describe("DetailPane", () => {
  it("schließt mit „×“ und mit Esc", () => {
    const onClose = vi.fn();
    render(
      <DetailPane label="Detail des Objekts" onClose={onClose}>
        <h2>Grp-Server</h2>
        <button type="button">Innen</button>
      </DetailPane>,
    );
    const pane = screen.getByRole("complementary", { name: "Detail des Objekts" });
    fireEvent.click(screen.getByRole("button", { name: "Detail schließen" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Innen" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(pane).toHaveClass("detail-pane");
  });

  it("gibt den Fokus an die gewählte Zeile zurück und nutzt ohne Detail die volle Breite", () => {
    render(
      <div data-testid="liste">
        <table>
          <tbody>
            <tr className="is-selected">
              <th>
                <button type="button">Zeile</button>
              </th>
            </tr>
          </tbody>
        </table>
      </div>,
    );
    const clear = vi.fn();
    closeDetail(screen.getByTestId("liste"), clear);
    expect(clear).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Zeile" })).toHaveFocus();
    expect(detailLayout(false)).toBe("fg-layout fg-layout-ohne-detail");
    expect(detailLayout(true)).toBe("fg-layout");
  });
});
