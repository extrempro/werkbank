import { describe, expect, it } from "vitest";
import type { Cassette, Frame, FreeDevice } from "./api";
import {
  cableText,
  countText,
  freeEnds,
  nearestEnd,
  parseSlots,
  reachHint,
  slotsText,
  spanOf,
  suggested,
} from "./cassettes";

const cassette = (slot: number, more: Partial<Cassette> = {}): Cassette => ({
  id: slot,
  slot,
  label: `CU-000${slot}`,
  kind: "kupfer",
  cable: "cat6a-utp",
  cable_text: "Cat.6a UTP",
  length: 80,
  length_text: "0,8 m",
  reach: 8,
  color: "blau",
  color_text: "Blau",
  defect: false,
  cable_id: null,
  ...more,
});
const frame = (id: number, unit: number, cassettes: Cassette[], rack = 1): Frame => ({
  id,
  name: `kr-${id}`,
  rack_id: rack,
  unit,
  place: "",
  cassettes,
});
const at = (unit: number | null, rack_id: number | null = 1) => ({ rack_id, unit });

describe("Kassetten", () => {
  it("liest und schreibt Plätze, lehnt Unsinn ab", () => {
    expect(parseSlots("1-3, 9,2")).toEqual([1, 2, 3, 9]);
    expect(parseSlots("5 – 6")).toEqual([5, 6]);
    for (const wrong of ["", "0", "25", "6-2", "a", "1,,2", "1-99"]) {
      expect(parseSlots(wrong), wrong).toBeNull();
    }
    expect(slotsText([1, 2, 3, 9])).toBe("1-3, 9");
    expect(slotsText([])).toBe("");
  });

  it("zählt nach Zustand und nennt die Kassette am Kabel", () => {
    const some = [cassette(1, { cable_id: 9 }), cassette(2), cassette(3, { defect: true })];
    expect(countText(some)).toBe("1 gesteckt, 1 frei, 1 defekt, 21 Plätze leer");
    const full = Array.from({ length: 23 }, (_, index) => cassette(index + 1));
    expect(countText(full)).toBe("0 gesteckt, 23 frei, 1 Platz leer");
    const seat = { id: 5, device_id: 3, device: "kr-1", slot: 5 };
    expect(cableText("CU-0005", seat)).toBe("Kabel CU-0005 · kr-1, Kassette 5");
    expect(cableText("", null)).toBe("Kabel");
  });

  it("schlägt die nächste freie vor, die im selben Rack reicht", () => {
    const near = frame(1, 21, [
      cassette(4, { cable_id: 1 }),
      cassette(5, { defect: true }),
      cassette(6),
      cassette(7, { kind: "lwl" }),
      cassette(20),
    ]);
    const far = frame(2, 2, [cassette(5, { id: 25 })]);
    const pick = (frames: Frame[], ends = [at(20), at(22)]) =>
      suggested(frames, "kupfer", 5, ends)?.id ?? null;
    expect(pick([far, near])).toBe(6);
    // Zu weit für alle, anderes Rack, nichts frei
    expect(pick([near], [at(20), at(3)])).toBeNull();
    expect(pick([near], [at(20), at(22, 2)])).toBeNull();
    expect(pick([frame(1, 21, [cassette(4, { cable_id: 1 })])])).toBeNull();
    // Reicht die nächste nicht, dann die längere
    const mixed = frame(1, 21, [cassette(5), cassette(9, { reach: 30 })]);
    expect(pick([mixed], [at(20), at(3)])).toBe(9);
  });

  it("warnt, wenn die Strecke zu lang oder unbekannt ist", () => {
    expect(spanOf([at(21), at(null), at(12.5)])).toBe(8.5);
    expect(spanOf([at(null)])).toBe(0);
    expect(reachHint(cassette(1), at(21), [at(20), at(13)])).toBe("");
    expect(reachHint(cassette(1), at(21), [at(20), at(12.5)])).toContain("liegen 8,5 HE");
    expect(reachHint(cassette(1), at(21), [at(20), at(20, 2)])).toContain("nicht im selben Rack");
  });

  it("wählt beide Enden nah am Rahmen, nie dasselbe Gerät", () => {
    const device = (id: number, unit: number, rack_id = 1) =>
      ({
        id,
        rack_id,
        unit,
        ports: [4, 5, 6].map((number) => ({ id: id * 10 + number, name: `SFP ${number}` })),
      }) as unknown as FreeDevice;
    const ends = freeEnds([device(1, 20), device(2, 23), device(3, 21, 2)]);
    expect(nearestEnd(ends, at(21), 5)?.port.id).toBe(15);
    expect(nearestEnd(ends, at(21), 5, 1)?.port.id).toBe(25);
    expect(nearestEnd([], at(21), 5)).toBeNull();
  });
});
