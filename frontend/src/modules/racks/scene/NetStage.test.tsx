import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Net, type Topology } from "../topology";
import { bigNet, NET } from "../topologyFixture";
import type { NetHit, NetState } from "./NetScene";
import NetStage from "./NetStage";

const fake = vi.hoisted(() => ({
  broken: false,
  states: [] as unknown[],
  hit: null as unknown,
}));
const last = () => fake.states.at(-1) as NetState;

vi.mock("./NetScene", () => ({
  NetScene: class {
    canvas = document.createElement("canvas");
    constructor() {
      if (fake.broken) {
        throw new Error("kein WebGL");
      }
    }
    update(state: unknown) {
      fake.states.push(state);
    }
    hitAt = () => fake.hit;
    hover = () => undefined;
    destroy = () => undefined;
    allowTouch = () => undefined;
    allowWheel = () => undefined;
    measureSigns = () => undefined;
  },
}));

const onSelect = vi.fn();
const onFlat = vi.fn();
const onRoom = vi.fn();
const show = (
  data: Topology = NET,
  selected: number | null = null,
  vlan: number | null = null,
  room = 0,
) => {
  const net = new Net(data);
  return render(
    <NetStage
      net={net}
      selected={net.units.get(selected ?? 0) ?? null}
      room={net.rooms.get(room) ?? null}
      vlan={vlan}
      onSelect={onSelect}
      onRoom={onRoom}
      card={null}
      onFlat={onFlat}
    />,
  );
};
const click = (hit: NetHit | null) => {
  fake.hit = hit;
  const area = screen.getByRole("region", { name: /^3D-Ansicht/ });
  fireEvent.pointerDown(area, { button: 0 });
  fireEvent.pointerUp(area, { button: 0 });
};

beforeEach(() => {
  Object.assign(fake, { broken: false, states: [], hit: null });
  onSelect.mockClear();
  onRoom.mockClear();
  onFlat.mockClear();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Topologie in 3D", () => {
  it("geht erst an den Raum heran und wählt dann das Gerät", () => {
    show();
    click({ room: "2" });
    // Die Seite merkt sich den Raum und zeigt, was mit ihm ausfällt
    expect(onRoom).toHaveBeenLastCalledWith(2);
    cleanup();
    show(NET, null, null, 2);
    expect(last().room).toBe("2");
    click({ unit: NET.units[5]! });
    expect(onSelect).toHaveBeenLastCalledWith(6);
    click(null);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("hebt Weg und Ausfall wie im Netzplan hervor", () => {
    show(NET, 5);
    const tones = NET.units.map((unit) => last().marks.unit(unit));
    expect(tones).toEqual(["weg", "weg", "weg", "blass", "wahl", "aus", "blass"]);
    expect(last().room).toBe("1");
    expect([...last().open]).toEqual([5]);
  });

  it("schränkt auf Etage und Ort ein, auch per Klick auf das Schild", () => {
    show(bigNet(2, 2, 20));
    const level = screen.getByLabelText("Etage");
    const place = screen.getByLabelText("Ort");
    // „alle“, das erste Gebäude ganz und seine drei Teile, das zweite
    expect(place.querySelectorAll("option")).toHaveLength(6);
    expect(place.querySelector("optgroup")).toHaveAttribute("label", "Gebäude 1");
    fireEvent.change(level, { target: { value: "3" } });
    expect(last().level).toBe(3);
    // Das zweite Gebäude hat keine dritte Etage
    expect(place.querySelectorAll("option")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Alles zeigen" }));
    expect([last().level, last().zone, last().round]).toEqual([null, null, 1]);
    click({ zone: "1-Abschnitt 1" });
    expect(place).toHaveDisplayValue("Abschnitt 1");
    expect([last().zone, last().site]).toEqual(["1-Abschnitt 1", null]);
    click({ site: "1" });
    expect(place).toHaveDisplayValue("Gebäude 1, ganz");
    expect([last().zone, last().site]).toEqual([null, "1"]);
    click({ site: "1" });
    expect(place).toHaveDisplayValue("alle");
    fireEvent.change(place, { target: { value: "g2" } });
    expect(last().site).toBe("2");
  });

  it("nennt am Zeiger, wie groß ein Gebäude ist, und was ein Klick auf einen Abschnitt tut", () => {
    show(bigNet(2, 2, 20));
    const area = screen.getByRole("region", { name: /^3D-Ansicht/ });
    fake.hit = { site: "1" };
    fireEvent.pointerMove(area, { pointerType: "mouse", buttons: 0 });
    expect(screen.getByText(/^Gebäude 1, 3 Abschnitte, \d+ Geräte$/)).toBeInTheDocument();
    fake.hit = { zone: "1-Abschnitt 1" };
    fireEvent.pointerMove(area, { pointerType: "mouse", buttons: 0 });
    expect(screen.getByText(/Abschnitt 1 hervorheben$/)).toBeInTheDocument();
  });

  it("zeigt nie eine leere Ansicht: andere Etage, Ort nach dem Neuladen weg", () => {
    const { rerender } = show(bigNet(2, 2, 20));
    fireEvent.change(screen.getByLabelText("Etage"), { target: { value: "3" } });
    click({ site: "1" });
    expect([last().level, last().site]).toEqual([3, "1"]);
    // Das zweite Gebäude hat keine dritte Etage
    click({ site: "2" });
    expect([last().level, last().site]).toEqual([null, "2"]);
    rerender(
      <NetStage
        net={new Net(NET)}
        selected={null}
        room={null}
        vlan={null}
        onSelect={onSelect}
        onRoom={onRoom}
        card={null}
        onFlat={onFlat}
      />,
    );
    expect(last().site).toBeNull();
  });

  it("führt ohne WebGL zum Netzplan", async () => {
    fake.broken = true;
    show();
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Dieser Browser kann die 3D-Ansicht nicht zeigen.",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Netzplan ansehen" }));
    expect(onFlat).toHaveBeenCalled();
  });
});
