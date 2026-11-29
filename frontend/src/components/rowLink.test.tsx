import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LinkRow, rowLink } from "./rowLink";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

function Table({ onOpen, href }: { onOpen?: () => void; href?: string }) {
  return (
    <table>
      <tbody>
        <tr {...rowLink({ onOpen, href, selected: true, className: "extra" })} data-testid="row">
          <th scope="row">
            <a href="/titel">Titel</a>
          </th>
          <td>Zelle</td>
          <td>
            <button type="button">Eigene Aktion</button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

describe("rowLink", () => {
  it("öffnet beim Klick in eine Zelle, nicht bei eigenen Bedienelementen", () => {
    const onOpen = vi.fn();
    render(<Table onOpen={onOpen} />);
    expect(screen.getByTestId("row")).toHaveClass("row-link", "is-selected", "extra");
    fireEvent.click(screen.getByText("Zelle"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Eigene Aktion" }));
    fireEvent.click(screen.getByRole("link", { name: "Titel" }), { button: 0 });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("öffnet nicht, wenn Text markiert ist", () => {
    const onOpen = vi.fn();
    render(<Table onOpen={onOpen} />);
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      toString: () => "10.40.12.7",
    } as Selection);
    fireEvent.click(screen.getByText("Zelle"));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("navigiert zum Ziel, Strg- und Mittelklick öffnen einen neuen Tab", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<Table href="/tickets/7" />);
    fireEvent.click(screen.getByText("Zelle"));
    expect(window.location.pathname).toBe("/tickets/7");
    fireEvent.click(screen.getByText("Zelle"), { ctrlKey: true });
    fireEvent(screen.getByText("Zelle"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith("/tickets/7", "_blank", "noopener");
  });

  it("LinkRow reicht Optionen und Inhalt durch", () => {
    const onOpen = vi.fn();
    render(
      <table>
        <tbody>
          <LinkRow onOpen={onOpen} selected={false} data-testid="zeile">
            <td>Inhalt</td>
          </LinkRow>
        </tbody>
      </table>,
    );
    fireEvent.click(screen.getByText("Inhalt"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("zeile")).not.toHaveClass("is-selected");
  });
});
