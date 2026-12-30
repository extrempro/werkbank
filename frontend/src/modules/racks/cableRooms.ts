import { useEffect, useState } from "react";
import {
  fetchRacks,
  fetchRoom,
  fetchRuns,
  fetchWiring,
  type RacksData,
  type RoomData,
  type Run,
  type Wiring,
} from "./api";
import { wiresOf, type Section, type Wire } from "./cableLayout";
import { fittedIn } from "./layout";

/** Ein ganz gezeigter Raum mit seinen Kabeln */
export interface ShownRoom {
  data: RoomData;
  wiring: Wiring;
}

/** So viele Räume auf einmal: Jeder lädt einzeln, und die Zeichnung soll beweglich bleiben */
export const MOST_ROOMS = 20;
/** So viele Racks zeigt 3D höchstens, damit es auch auf schwächeren Geräten flüssig bleibt */
export const MOST_RACKS_3D = 20;

/** `?raeume=6,7`: weitere Räume neben dem eigenen, ohne Unsinn und Doppelte */
export const roomsFrom = (value: string, own: number): number[] =>
  [...new Set(value.split(",").map(Number))]
    .filter((id) => Number.isInteger(id) && id > 0 && id !== own)
    .slice(0, MOST_ROOMS - 1);

/** Anschlüsse der gezeigten Racks; `fitting` kann welche weglassen */
function portsIn({ data, wiring }: ShownRoom) {
  const devices = new Set(data.racks.flatMap((view) => fittedIn(view).map((device) => device.id)));
  return wiring.ports.filter((port) => devices.has(port.device_id));
}

export const sectionOf = ({ data, wiring }: ShownRoom): Section => ({
  room: data.room,
  racks: data.racks,
  ports: portsIn({ data, wiring }),
  frames: wiring.frames,
});

/** Kabel aller Räume; eine feste Leitung zwischen zweien steht in beiden, einmal zeichnen genügt. */
export function mergedWires(lists: readonly (readonly Wire[])[]): Wire[] {
  const known = new Map<string, Wire>();
  for (const wire of lists.flat()) {
    if (!known.has(wire.key)) {
      known.set(wire.key, wire);
    }
  }
  return [...known.values()];
}

export const wiresIn = (rooms: readonly ShownRoom[]) =>
  mergedWires(rooms.map(({ wiring }) => wiresOf(wiring)));

/**
 * Ganze Räume der Reihe nach, bis die Höchstzahl an Racks erreicht ist. Der erste ist immer dabei;
 * hat er allein schon mehr, bleiben seine ersten Racks.
 */
export function fitting(rooms: readonly ShownRoom[], most: number): ShownRoom[] {
  let count = 0;
  return rooms.flatMap((room, index) => {
    const { racks } = room.data;
    if (index === 0 && racks.length > most) {
      count = most;
      return [{ ...room, data: { ...room.data, racks: racks.slice(0, most) } }];
    }
    const fits = count + racks.length <= most;
    count += fits ? racks.length : 0;
    return fits ? [room] : [];
  });
}

/** Lädt die weiteren Räume; was nicht lädt, fehlt und wird gezählt. */
export function useExtraRooms(ids: readonly number[], round: number) {
  const key = ids.join(",");
  const [loaded, setLoaded] = useState<{ key: string; rooms: ShownRoom[] }>({ key: "", rooms: [] });
  useEffect(() => {
    let active = true;
    const wanted = key === "" ? [] : key.split(",").map(Number);
    void Promise.allSettled(
      wanted.map(async (id) => {
        const [data, wiring] = await Promise.all([fetchRoom(id), fetchWiring(id)]);
        return { data, wiring };
      }),
    ).then((found) => {
      if (active) {
        const rooms = found.flatMap((entry) => (entry.status === "fulfilled" ? [entry.value] : []));
        setLoaded({ key, rooms });
      }
    });
    return () => {
      active = false;
    };
  }, [key, round]);
  const ready = loaded.key === key;
  return { rooms: loaded.rooms, missing: ready ? ids.length - loaded.rooms.length : 0 };
}

export interface RoomLists {
  rooms: RacksData["rooms"];
  racks: RacksData["racks"];
  runs: Run[];
}

/** Räume, Racks und feste Leitungen für die Auswahl; lädt, sobald sie geöffnet ist */
export function useRoomList() {
  const [lists, setLists] = useState<RoomLists | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([fetchRacks(), fetchRuns()]).then(
      ([{ rooms, racks }, { runs }]) => active && setLists({ rooms, racks, runs }),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);
  return { lists, failed };
}
