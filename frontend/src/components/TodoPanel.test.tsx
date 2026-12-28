import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodoCompare, TodoPanel, TodoPill, type TodoItem } from "./TodoPanel";

const items = (count: number, run = () => {}): TodoItem[] =>
  Array.from({ length: count }, (_, index) => ({
    key: String(index),
    what: `Punkt ${index + 1}`,
    text: "stimmt nicht",
    action: "Klären",
    run,
  }));

function phone(matches: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

describe("TodoPanel", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("zeigt ohne offene Punkte nichts", () => {
    const { container } = render(
      <>
        <TodoPanel items={[]} />
        <TodoPill count={0} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("zeigt drei Punkte, dann alle, und führt zum Punkt", () => {
    const run = vi.fn();
    render(<TodoPanel items={items(5, run)} />);
    const panel = screen.getByRole("region", { name: "5 Punkte zu klären" });
    expect(within(panel).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(within(panel).getByRole("button", { name: "Alle 5 zeigen" }));
    expect(within(panel).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(within(panel).getByRole("button", { name: "Klären, Punkt 5" }));
    expect(run).toHaveBeenCalledOnce();
    fireEvent.click(within(panel).getByRole("button", { name: "Weniger zeigen" }));
    expect(within(panel).getAllByRole("listitem")).toHaveLength(3);
  });

  it("zeigt am Handy zuerst nur einen Punkt", () => {
    phone(true);
    render(<TodoPanel items={items(2)} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Alle 2 zeigen" })).toBeVisible();
  });

  it("sagt, wenn der Server nur die ersten Punkte liefert", () => {
    render(<TodoPanel items={items(4)} total={1200} rest="Weitere stehen am Netz." />);
    expect(screen.getByRole("heading", { name: "1.200 Punkte zu klären" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Die ersten 4 zeigen" }));
    expect(screen.getByText("Weitere stehen am Netz.")).toBeVisible();
  });

  it("stellt Soll und Ist mit Namen gegenüber", () => {
    render(
      <TodoCompare
        sides={[
          ["Soll", "192.0.2.1"],
          ["DNS antwortet", "nichts"],
        ]}
      />,
    );
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "Soll",
      "DNS antwortet",
    ]);
  });
});
