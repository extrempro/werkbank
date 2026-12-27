import { useEffect, useState } from "react";
import {
  fetchRoom,
  fetchWay,
  fetchWiring,
  type RoomData,
  type Way,
  type Wiring,
  type WayStop,
} from "./api";
import { wiresOf, type Section, type Wire } from "./cableLayout";
import { fittedIn } from "./layout";

/** Was für den Weg eines Anschlusses außerhalb des Raums dazukommt */
export interface Targets {
  port: number;
  way: Way;
  sections: Section[];
  wires: Wire[];
  /** Ein Zielraum ließ sich nicht laden */
  incomplete: boolean;
}

/** Andere Räume am Weg, die nächsten zuerst */
export function otherRooms(stops: readonly WayStop[], port: number, room: number): number[] {
  const start = stops.findIndex((stop) => stop.port_id === port);
  const far = stops
    .map((stop, index) => ({ id: stop.room?.id ?? null, steps: Math.abs(index - start) }))
    .sort((one, two) => one.steps - two.steps);
  return [...new Set(far.flatMap(({ id }) => (id === null || id === room ? [] : [id])))];
}

/** Vom Zielraum nur die Racks, durch die der Weg geht, und nur die Kabel dieses Wegs. */
export function targetOf(
  data: RoomData,
  wiring: Wiring,
  stops: readonly WayStop[],
): { section: Section; wires: Wire[] } {
  const devices = new Set(stops.map((stop) => stop.device_id));
  const ports = new Set(stops.map((stop) => stop.port_id));
  const racks = data.racks.filter((view) =>
    fittedIn(view).some((device) => devices.has(device.id)),
  );
  const shown = new Set(racks.flatMap((view) => fittedIn(view).map((device) => device.id)));
  return {
    section: {
      room: data.room,
      racks,
      ports: wiring.ports.filter((port) => shown.has(port.device_id)),
    },
    wires: wiresOf(wiring).filter((wire) => ports.has(wire.a) && ports.has(wire.b)),
  };
}

async function load(room: number, port: number): Promise<Targets> {
  const way = await fetchWay(port);
  const found = await Promise.allSettled(
    otherRooms(way.stops, port, room).map(async (id) => {
      const [data, wiring] = await Promise.all([fetchRoom(id), fetchWiring(id)]);
      return targetOf(data, wiring, way.stops);
    }),
  );
  const targets = found.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  return {
    port,
    way,
    sections: targets.map((target) => target.section),
    wires: targets.flatMap((target) => target.wires),
    incomplete: targets.length < found.length,
  };
}

/** Weg des gewählten Anschlusses samt Ziel-Racks; bis er da ist, null. */
export function useTargets(room: number, port: number | null, round: number) {
  const [targets, setTargets] = useState<Targets | null>(null);
  useEffect(() => {
    if (port === null) {
      return;
    }
    let active = true;
    // Ein Fehler steht schon im Weg unter der Zeichnung (WayPanel)
    load(room, port).then(
      (result) => active && setTargets(result),
      () => active && setTargets(null),
    );
    return () => {
      active = false;
    };
  }, [room, port, round]);
  return targets?.port === port ? targets : null;
}
