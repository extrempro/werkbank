import { describe, expect, it } from "vitest";
import type { RoomData } from "./api";
import type { Wire } from "./cableLayout";
import { fitting, mergedWires, MOST_ROOMS, roomsFrom, type ShownRoom } from "./cableRooms";

const roomWith = (id: number, racks: number) =>
  ({ data: { room: { id }, racks: Array(racks).fill({}) } as unknown as RoomData }) as ShownRoom;
const wire = (key: string, name: string) => ({ key, name }) as Wire;

describe("Mehrere Räume", () => {
  it("liest die Räume aus der Adresse, ohne den eigenen, Doppelte und Unsinn", () => {
    expect(roomsFrom("6,7,6,5,x,-1,1.5", 5)).toEqual([6, 7]);
    expect(roomsFrom("", 5)).toEqual([]);
    const many = Array.from({ length: 60 }, (_, index) => index + 1).join(",");
    expect(roomsFrom(many, 99)).toHaveLength(MOST_ROOMS - 1);
  });

  it("zeichnet eine Strecke zwischen zwei Räumen nur einmal", () => {
    const merged = mergedWires([[wire("s1-1", "eins"), wire("k1", "K1")], [wire("s1-1", "zwei")]]);
    expect(merged.map(({ key, name }) => [key, name])).toEqual([
      ["s1-1", "eins"],
      ["k1", "K1"],
    ]);
  });

  it("lässt in 3D ganze Räume weg, wenn es zu viele Racks sind, nie den eigenen", () => {
    const ids = (rooms: ShownRoom[]) => fitting(rooms, 20).map(({ data }) => data.room.id);
    expect(ids([roomWith(1, 12), roomWith(2, 10), roomWith(3, 8)])).toEqual([1, 3]);
    expect(ids([roomWith(1, 30), roomWith(2, 1)])).toEqual([1]);
    expect(fitting([roomWith(1, 30)], 20)[0]?.data.racks).toHaveLength(20);
  });
});
