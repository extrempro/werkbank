import { isTech } from "../inventory/roomKinds";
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
  /** Räume, die dabei schon zu sehen waren */
  shown: string;
  way: Way;
  sections: Section[];
  wires: Wire[];
  /** Ein Zielraum ließ sich nicht laden */
  incomplete: boolean;
}

/** Technikräume am Weg, die noch nicht zu sehen sind, die nächsten zuerst; Büros haben keine Racks */
export function otherRooms(
  stops: readonly WayStop[],
  port: number,
  shown: readonly number[],
): number[] {
  const start = stops.findIndex((stop) => stop.port_id === port);
  const far = stops
    .map((stop, index) => ({
      id: stop.room && isTech(stop.room.kind) ? stop.room.id : null,
      steps: Math.abs(index - start),
    }))
    .sort((one, two) => one.steps - two.steps);
  return [...new Set(far.flatMap(({ id }) => (id === null || shown.includes(id) ? [] : [id])))];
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
      part: true,
      room: data.room,
      racks,
      ports: wiring.ports.filter((port) => shown.has(port.device_id)),
      frames: wiring.frames.filter((frame) => shown.has(frame.id)),
    },
    wires: wiresOf(wiring).filter((wire) => ports.has(wire.a) && ports.has(wire.b)),
  };
}

async function load(shown: readonly number[], port: number): Promise<Targets> {
  const way = await fetchWay(port);
  const found = await Promise.allSettled(
    otherRooms(way.stops, port, shown).map(async (id) => {
      const [data, wiring] = await Promise.all([fetchRoom(id), fetchWiring(id)]);
      return targetOf(data, wiring, way.stops);
    }),
  );
  const targets = found.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  return {
    port,
    shown: shown.join(),
    way,
    sections: targets.map((target) => target.section),
    wires: targets.flatMap((target) => target.wires),
    incomplete: targets.length < found.length,
  };
}

/** Weg des gewählten Anschlusses samt Ziel-Racks; bis er da ist, null. */
export function useTargets(shown: readonly number[], port: number | null, round: number) {
  const key = shown.join();
  const [targets, setTargets] = useState<Targets | null>(null);
  useEffect(() => {
    if (port === null) {
      return;
    }
    let active = true;
    // Ein Fehler steht schon im Weg unter der Zeichnung (WayPanel)
    load(key.split(",").map(Number), port).then(
      (result) => active && setTargets(result),
      () => active && setTargets(null),
    );
    return () => {
      active = false;
    };
  }, [key, port, round]);
  return targets?.port === port && targets.shown === key ? targets : null;
}
