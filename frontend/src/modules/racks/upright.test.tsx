import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveRack } from "../doku/LiveRacks";
import type { Mounted, Rack, RackView, TechRoom, Upright, WiredPort } from "./api";
import { croppedTo, deviceAt, planOf, routeOf, type Section, type Wire } from "./cableLayout";
import { placeText } from "./placeText";
import { edgeFrom, freeUnits, seatText, seenFrom } from "./layout";
import { spaceOf } from "./scene/space";
import { MountFields, mountFor, mountInput, mountProblems, type Mount } from "./MountFields";
import { RackDrawing } from "./RackDrawing";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  fetchRoom: () => new Promise(() => undefined),
}));

const room = { id: 5, name: "0.01", site: "Standort A", kind: "serverraum" } as TechRoom;
const rack = { id: 11, name: "A1", units: 10, room } as Rack;
const strip = (id: number, edge: Upright["edge"], side: Upright["side"] = "hinten"): Upright => ({
  id,
  name: `PDU-${id}`,
  kind: "leiste",
  kind_text: "Steckdosenleiste",
  active: false,
  model: "",
  side,
  edge,
  can_edit: true,
});
const server = {
  id: 1,
  name: "SRV-1",
  kind: "server",
  kind_text: "Server",
  active: true,
  unit: 3,
  units: 2,
  side: "vorn",
  half_depth: false,
  can_edit: false,
  photos: { vorn: null, hinten: null },
  stack: null,
  media: [],
  model: "",
} as Mounted;
const view: RackView = {
  rack,
  devices: [server],
  upright: [strip(7, "links"), strip(8, "links"), strip(9, "rechts")],
};
const names = (list: HTMLElement) =>
  within(list)
    .getAllByRole("link")
    .map((link) => link.getAttribute("title"));

afterEach(cleanup);

describe("Senkrechte Steckdosenleisten", () => {
  it("tauschen links und rechts, wenn man von der anderen Seite schaut", () => {
    expect(edgeFrom(strip(7, "links"), "hinten")).toBe("links");
    expect(edgeFrom(strip(7, "links"), "vorn")).toBe("rechts");
    expect(seenFrom(strip(7, "links"), "vorn")).toBe(false);
    expect(seatText(strip(7, "links"))).toBe("seitlich hinten links (von hinten gesehen)");
    expect(
      placeText({ rack_id: 11, rack: "A1", unit: null, side: "hinten", edge: "links", room }),
    ).toBe("Rack A1, seitlich hinten links (von hinten gesehen)");
  });

  it("stehen in der Rackansicht am Rand und belegen keine Höheneinheit", () => {
    const { rerender } = render(<RackDrawing view={view} side="hinten" highlighted={9} />);
    const left = () => screen.getByRole("list", { name: "Seitlich links, senkrecht" });
    const right = () => screen.getByRole("list", { name: "Seitlich rechts, senkrecht" });
    expect(names(left())).toEqual(["PDU-7", "PDU-8"]);
    expect(names(right())).toEqual(["PDU-9"]);
    expect(within(right()).getByRole("link")).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("HE 5 bis 10 frei")).toBeInTheDocument();
    expect(freeUnits(10, view.devices, { units: 1, half_depth: false }, "hinten")).toHaveLength(14);
    // Von vorn gespiegelt: die äußere bleibt außen
    rerender(<RackDrawing view={view} side="vorn" highlighted={null} />);
    expect(names(left())).toEqual(["PDU-9"]);
    expect(names(right())).toEqual(["PDU-8", "PDU-7"]);
    expect(within(left()).getByRole("link", { name: /auf der anderen Seite \(hinten\)/ }));
    rerender(<RackDrawing view={{ ...view, upright: [] }} side="vorn" highlighted={null} />);
    expect(screen.queryByRole("list", { name: /Seitlich/ })).toBeNull();
  });

  it("lassen sich nur bei Steckdosenleisten wählen", () => {
    const seen: Mount[] = [];
    function Form({ kind }: { kind: string }) {
      const [mount, setMount] = useState<Mount>({
        rack: "11",
        unit: "4",
        side: "hinten",
        edge: "",
      });
      const now = mountFor(mount, kind);
      seen.push(now);
      return (
        <MountFields
          mount={now}
          kind={kind}
          racks={[rack]}
          free={null}
          sight={{ view, failed: false }}
          size={null}
          name="PDU-9"
          problems={[]}
          onChange={setMount}
        />
      );
    }
    const { rerender } = render(<Form kind="leiste" />);
    fireEvent.click(screen.getByRole("button", { name: "senkrecht links" }));
    expect(screen.queryByLabelText(/Unterste Höheneinheit/)).toBeNull();
    // Neben den Feldern hängt sie im Rack schon an ihrem Platz
    const edge = screen.getByRole("list", { name: "Seitlich links, senkrecht" });
    expect(edge).toHaveTextContent("PDU-9");
    const chosen = seen.at(-1)!;
    expect(mountProblems(chosen, null)).toEqual([]);
    expect(mountInput(chosen, null)).toEqual({
      rack_id: 11,
      unit: null,
      side: "hinten",
      edge: "links",
    });
    // Wird daraus ein Server, zählt wieder die Höheneinheit
    rerender(<Form kind="server" />);
    expect(screen.queryByRole("button", { name: "senkrecht links" })).toBeNull();
    expect(screen.getByLabelText(/Unterste Höheneinheit/)).toHaveValue("4");
    expect(mountInput(seen.at(-1)!, null)).toEqual({
      rack_id: 11,
      unit: 4,
      side: "hinten",
      edge: "",
    });
  });

  it("stehen im Doku-Baustein neben dem Rack, auch wenn sonst nichts eingebaut ist", () => {
    const data = { name: "Rack 1", units: 12, free: 12, devices: [], upright: [strip(7, "links")] };
    render(<LiveRack rack={data} first="hinten" />);
    expect(names(screen.getByRole("list", { name: "Seitlich links, senkrecht" }))).toEqual([
      "PDU-7",
    ]);
  });
});

describe("Senkrechte Steckdosenleisten mit Kabeln", () => {
  const port = (id: number, device: number, more: Partial<WiredPort> = {}): WiredPort => ({
    id,
    device_id: device,
    group_id: device,
    number: id % 10,
    name: String(id % 10),
    label: "",
    kind: "strom",
    side: "vorn",
    rows: 1,
    cable_id: null,
    fiber: "",
    ...more,
  });
  const section: Section = {
    room,
    frames: [],
    racks: [view],
    ports: [
      port(71, 7),
      port(72, 7),
      port(73, 7, { group_id: 70, side: "hinten" }),
      port(91, 9),
      port(11, 1),
    ],
  };
  const wire = (a: number, b: number): Wire => ({
    key: `k${a}`,
    kind: "strom",
    fiber: "",
    cable: a,
    name: "Kabel",
    a,
    b,
    room: null,
  });

  it("zeichnet sie neben den Höheneinheiten, die Anschlüsse von oben nach unten", () => {
    const plan = planOf([section], [], "hinten", false);
    const [box] = plan.racks;
    const at = (id: number) => plan.devices.find(({ device }) => device.id === id)!;
    expect(at(7).x).toBeLessThan(at(8).x);
    expect(at(8).x + at(8).w).toBeLessThan(box!.x - 26);
    expect(at(9).x).toBeGreaterThan(box!.x + at(1).w);
    expect(at(9).x + at(9).w).toBeLessThan(plan.width);
    expect(at(7).h).toBe(240);
    const [one, two, three] = [71, 72, 73].map((id) => plan.ports.get(id)!);
    expect(one!.y).toBeLessThan(two!.y);
    // Neue Gruppe: etwas mehr Abstand
    expect(three!.y - two!.y).toBeGreaterThan(two!.y - one!.y);
    expect(deviceAt(plan, [at(7).x + 5, at(7).y + 100])?.device.id).toBe(7);
    // Aus NetBox stehen Stromanschlüsse als „hinten“ da: Die Dosen zeigen trotzdem zur Person
    expect(three!.visible).toBe(true);
    // Von vorn verdeckt und auf der anderen Seite
    const front = planOf([section], [], "vorn", false);
    const seven = front.devices.find(({ device }) => device.id === 7)!;
    expect(seven.visible).toBe(false);
    expect(front.ports.get(71)!.visible).toBe(false);
    expect(seven.x).toBeGreaterThan(front.racks[0]!.x);
    // Ohne Leisten bleibt die Breite wie bisher
    const bare = planOf([{ ...section, racks: [{ ...view, upright: [] }] }], [], "vorn", false);
    expect(bare.width).toBeLessThan(front.width);
  });

  it("hängt sie in 3D außen ans Gestell, die Dosen nach außen", () => {
    const space = spaceOf([section], []);
    const at = (id: number) => space.devices.find(({ device }) => device.id === id)!;
    const x = space.racks[0]!.x;
    // Hinten links ist von vorn gesehen rechts; die äußere bleibt außen
    expect(at(7).at[0]).toBeGreaterThan(at(8).at[0]);
    expect(at(8).at[0]).toBeGreaterThan(x + 0.3);
    expect(at(9).at[0]).toBeLessThan(x - 0.3);
    expect(at(7).at[0] + at(7).width / 2).toBeLessThan(space.right);
    expect(at(7).at[2]).toBeLessThan(0);
    for (const id of [71, 73]) {
      expect(space.ports.get(id)).toMatchObject({ facing: -1 });
    }
    expect(space.ports.get(71)!.at[1]).toBeGreaterThan(space.ports.get(72)!.at[1]);
  });

  it("zeichnet jede Dose, auch bei sehr niedrigem Rack", () => {
    const low = { ...view, rack: { ...rack, units: 1 }, devices: [] };
    const many = Array.from({ length: 48 }, (_, index) => port(700 + index, 7));
    const plan = planOf([{ ...section, racks: [low], ports: many }], [], "hinten", false);
    expect(Math.min(...[...plan.ports.values()].map((spot) => spot.h))).toBeGreaterThan(0);
  });

  it("führt das Kabel auf der Seite der Leiste, zwischen beiden Seiten oben herum", () => {
    const plan = planOf([section], [], "hinten", false);
    const xs = (a: number, b: number) => routeOf(wire(a, b), plan).map(([x]) => x);
    const [box] = plan.racks;
    expect(Math.min(...xs(71, 11))).toBeLessThan(box!.x - 26);
    expect(Math.max(...xs(71, 11))).toBeLessThan(box!.x + 290);
    const over = routeOf(wire(71, 91), plan);
    expect(Math.min(...over.map(([, y]) => y))).toBeLessThan(box!.y);
  });

  it("zeigt am Handy das ganze Rack, wenn nur die Leiste am Weg liegt", () => {
    expect(croppedTo(section, new Set([7])).racks).toEqual([view]);
    expect(croppedTo(section, new Set([1, 7])).racks[0]?.range).toEqual([2, 5]);
    expect(croppedTo(section, new Set([99])).racks).toEqual([]);
  });
});
