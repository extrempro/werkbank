import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReasonNote, TodoGroups, type TodoGroupItem } from "./TodoGroups";

const groups: TodoGroupItem[] = [
  { reason: "weg", label: "Nicht mehr in NinjaOne", note: "seit Mai", count: 29 },
  { reason: "spaet", label: "Rückgabe überfällig", count: 3 },
];

function setup(props: Partial<Parameters<typeof TodoGroups>[0]> = {}) {
  const onReason = vi.fn();
  const view = render(
    <TodoGroups
      total={32}
      noun={["Gerät", "Geräte"]}
      groups={groups}
      reason=""
      onReason={onReason}
      listId="liste"
      hint="zählt mehrfach"
      {...props}
    />,
  );
  return { onReason, ...view };
}

describe("TodoGroups", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("fasst gleiche Gründe zusammen und filtert die Liste", () => {
    const { onReason } = setup();
    const panel = screen.getByRole("region", { name: "32 Geräte zu klären" });
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
    expect(within(panel).queryByText("zählt mehrfach")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "29 zeigen, Nicht mehr in NinjaOne" }));
    expect(onReason).toHaveBeenCalledWith("weg");
  });

  it("hebt den gewählten Grund mit demselben Knopf wieder auf", () => {
    const { onReason } = setup({ reason: "weg" });
    const button = screen.getByRole("button", {
      name: "Wieder alle zeigen, Nicht mehr in NinjaOne",
    });
    expect(button).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button);
    expect(onReason).toHaveBeenCalledWith("");
  });

  it("führt bei nur einem Fall gleich zum Eintrag", () => {
    const open = vi.fn();
    const { onReason } = setup({ total: 1, groups: [{ ...groups[1]!, count: 1, open }] });
    expect(screen.getByRole("heading", { name: "1 Gerät zu klären" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Ansehen, Rückgabe überfällig" }));
    expect(open).toHaveBeenCalledOnce();
    expect(onReason).not.toHaveBeenCalled();
  });

  it("erklärt, wenn Einträge mehrfach zählen, und zeigt ohne offene Punkte nichts", () => {
    const { unmount } = setup({ total: 30 });
    expect(screen.getByText("zählt mehrfach")).toBeVisible();
    unmount();
    expect(setup({ total: 0, groups: [] }).container).toBeEmptyDOMElement();
  });

  it("nennt über der Liste den gewählten Grund, am Handy mit Knopf zum Aufheben", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const onClear = vi.fn();
    const { rerender } = render(<ReasonNote groups={groups} reason="weg" onClear={onClear} />);
    expect(screen.getByRole("status")).toHaveTextContent("Gefiltert: Nicht mehr in NinjaOne");
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(onClear).toHaveBeenCalledOnce();
    rerender(<ReasonNote groups={[]} reason="weg" onClear={onClear} />);
    expect(screen.getByRole("status")).toHaveTextContent("Hier ist alles geklärt.");
  });
});
