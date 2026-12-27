import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rack, TechRoom } from "./api";
import { RackOrderDialog } from "./RackOrderDialog";
import { byPlace, moved, sameOrder } from "./rackOrder";

const room: TechRoom = {
  id: 5,
  name: "0.01",
  description: "",
  kind: "serverraum",
  floor_id: 3,
  floor: "UG",
  section: "Gebäude A",
  site_id: 7,
  site: "Standort A, Beispielstadt",
};
const rack = (id: number, name: string, more: Partial<Rack> = {}): Rack => ({
  id,
  name,
  room,
  units: 42,
  position: null,
  used: 0,
  devices: 0,
  note: "",
  area: null,
  responsible: null,
  can_edit: true,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
  updated_by: "Ina Beispiel",
  updated_by_oid: null,
  ...more,
});
const racks = ["A", "B", "C"].map((name, index) => rack(index + 1, name, { position: index + 1 }));

describe("Reihenfolge", () => {
  it("rückt ein Rack und bleibt am Rand stehen", () => {
    expect(moved([1, 2, 3], 1, 2)).toEqual([2, 3, 1]);
    expect(moved([1, 2, 3], 3, 0)).toEqual([3, 1, 2]);
    expect(moved([1, 2, 3], 1, -1)).toEqual([1, 2, 3]);
    expect(moved([1, 2, 3], 3, 9)).toEqual([1, 2, 3]);
    expect(sameOrder([1, 2], [1, 2])).toBe(true);
    expect(sameOrder([1, 2], [2, 1])).toBe(false);
  });

  it("sortiert die Übersicht nach Platz, ohne Platz ans Ende", () => {
    const later = { ...room, id: 6, name: "0.10" };
    const list = [
      rack(4, "Z", { room: later, position: 1 }),
      rack(1, "neu"),
      rack(2, "B", { position: 2 }),
      rack(3, "C", { position: 1 }),
    ];
    expect(list.sort(byPlace).map((entry) => entry.name)).toEqual(["C", "B", "neu", "Z"]);
    expect(byPlace(rack(1, "A"), rack(2, "B"))).toBe(0);
  });
});

describe("Racks ordnen", () => {
  const answer = vi.fn<(body: unknown) => Response>();
  const onSaved = vi.fn();
  const onFailed = vi.fn();
  const onCancel = vi.fn();
  const names = () =>
    within(screen.getByRole("list"))
      .getAllByRole("listitem")
      .map((item) => item.querySelector(".rack-order-name")?.textContent);
  const show = (shown = racks) =>
    render(<RackOrderDialog room={5} racks={shown} {...{ onSaved, onFailed, onCancel }} />);
  const tile = (name: string) => screen.getByText(name).closest("li") as HTMLElement;
  const button = (name: string) => screen.getByRole("button", { name });

  beforeEach(() => {
    answer.mockReturnValue(Response.json({ id: 5 }));
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        expect(`${init.method} ${url}`).toBe("PUT /api/racks/raum/5/reihenfolge");
        return Promise.resolve(answer(JSON.parse(init.body as string)));
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    Reflect.deleteProperty(document, "elementFromPoint");
  });

  it("ordnet mit den Pfeilen, sagt den Platz an und behält den Fokus", async () => {
    show();
    expect(button("Rack A nach links")).toBeDisabled();
    expect(button("Rack C nach rechts")).toBeDisabled();
    button("Rack A nach rechts").focus();
    fireEvent.click(button("Rack A nach rechts"));
    expect(names()).toEqual(["B", "A", "C"]);
    expect(button("Rack A nach rechts")).toHaveFocus();
    fireEvent.click(button("Rack A nach rechts"));
    // Ganz rechts geht es nur noch zurück
    expect(button("Rack A nach links")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Rack A steht jetzt auf Platz 3 von 3.");
    fireEvent.click(button("Reihenfolge speichern"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(answer).toHaveBeenCalledWith({ rack_ids: [2, 3, 1], before: [1, 2, 3] });
  });

  it("speichert ohne Änderung nichts und zeigt Fehler im Dialog", async () => {
    show();
    fireEvent.click(button("Reihenfolge speichern"));
    expect(onCancel).toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
    answer.mockReturnValue(Response.json({ detail: "Inzwischen geändert." }, { status: 409 }));
    fireEvent.click(button("Rack C nach links"));
    fireEvent.click(button("Reihenfolge speichern"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Inzwischen geändert.");
    expect(names()).toEqual(["A", "C", "B"]);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onFailed).toHaveBeenCalledOnce();
  });

  it("hält die Folge nach Namen fest, solange ein Rack keinen Platz hat", async () => {
    show([rack(1, "A", { position: 1 }), rack(2, "B")]);
    fireEvent.click(button("Reihenfolge speichern"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(answer).toHaveBeenCalledWith({ rack_ids: [1, 2], before: [1, 2] });
  });

  const over = (target: () => HTMLElement | null) =>
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: target });
  const down = { button: 0, isPrimary: true, pointerId: 1, clientX: 0, clientY: 0 };

  it("ordnet durch Ziehen, Esc stellt den Stand davor her", () => {
    show();
    over(() => tile("C"));
    fireEvent.pointerDown(tile("A"), { ...down, pointerType: "mouse" });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 2, clientY: 0 });
    expect(names()).toEqual(["A", "B", "C"]);
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 90, clientY: 0 });
    expect(names()).toEqual(["B", "C", "A"]);
    expect(tile("A")).toHaveAttribute("data-gezogen");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(names()).toEqual(["A", "B", "C"]);
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.pointerDown(tile("A"), { ...down, pointerType: "mouse" });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 90, clientY: 0 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(names()).toEqual(["B", "C", "A"]);
    expect(tile("A")).not.toHaveAttribute("data-gezogen");
    expect(screen.getByRole("status")).toHaveTextContent("Rack A steht jetzt auf Platz 3 von 3.");
  });

  it("zieht mit dem Finger nur am Griff", () => {
    show();
    over(() => tile("B"));
    fireEvent.pointerDown(tile("A"), { ...down, pointerType: "touch" });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 90, clientY: 0 });
    expect(names()).toEqual(["A", "B", "C"]);
    const grip = tile("A").querySelector(".rack-grip") as HTMLElement;
    fireEvent.pointerDown(grip, { ...down, pointerType: "touch" });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 90, clientY: 0 });
    expect(names()).toEqual(["B", "A", "C"]);
  });
});
