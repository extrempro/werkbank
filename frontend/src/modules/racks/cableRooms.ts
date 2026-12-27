import { useEffect, useState } from "react";
import {
  fetchRacks,
  fetchRoom,
  fetchWiring,
  type RacksData,
  type RoomData,
  type Wiring,
} from "./api";
import { wiresOf, type Section, type Wire } from "./cableLayout";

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

export const sectionOf = ({ data, wiring }: ShownRoom): Section => ({
  room: data.room,
  racks: data.racks,
  ports: wiring.ports,
});

/** Kabel aller Räume; eine Strecke zwischen zweien steht in beiden, einmal zeichnen genügt. */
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

/** Ganze Räume der Reihe nach, bis die Höchstzahl an Racks erreicht ist; der erste immer */
export function fitting(rooms: readonly ShownRoom[], most: number): ShownRoom[] {
  let count = 0;
  return rooms.filter(({ data }, index) => {
    const fits = index === 0 || count + data.racks.length <= most;
    count += fits ? data.racks.length : 0;
    return fits;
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

/** Räume und Racks für die Auswahl; erst laden, wenn jemand sie öffnet */
export function useRoomList(open: boolean) {
  const [lists, setLists] = useState<RacksData | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) {
      return;
    }
    let active = true;
    fetchRacks().then(
      (result) => active && setLists(result),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [open]);
  return { lists, failed };
}
