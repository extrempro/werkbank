import { useEffect, useMemo, useRef, useState } from "react";
import { portTitle } from "../parts";
import type { Section, Trace, Wire } from "../cableLayout";
import { artOf } from "../CablePlan";
import type { Choice } from "../CableStage";
import { NamesToggle } from "../RackLabels";
import { useNamesShown } from "../rackNames";
import { SceneFrame } from "./SceneFrame";
import { SceneLost } from "./SceneLost";
import { RackScene, type Hit3, type Look } from "./RackScene";
import { spaceOf, type Space } from "./space";
import { useTheme } from "./useTheme";

const LOOKS: Record<Look, string> = { schraeg: "Schräg", vorn: "Vorn", hinten: "Hinten" };

/** Text neben dem Zeiger */
function hitText(hit: Hit3, space: Space, wires: readonly Wire[]): string {
  if (hit.sign) {
    return "rack" in hit.sign ? "Herangehen" : "Raum öffnen";
  }
  const spot = hit.port === undefined ? undefined : space.ports.get(hit.port);
  if (spot) {
    const free =
      spot.port.cable_id === null && !wires.some((w) => [w.a, w.b].includes(spot.port.id));
    return `${portTitle(spot.device.name, spot.port.name)}${free ? " (frei)" : ""}`;
  }
  if (hit.wire) {
    return wires.find((wire) => wire.key === hit.wire)?.name ?? "";
  }
  return (
    hit.cassette ?? space.devices.find(({ device }) => device.id === hit.device)?.device.name ?? ""
  );
}

export interface SceneProps {
  sections: readonly Section[];
  /** ganz gezeigte Räume */
  whole: ReadonlySet<number>;
  /** Kabel, die zu Schildern am Rand führen */
  exits: readonly Wire[];
  wires: readonly Wire[];
  trace: Trace | null;
  choice: Choice;
  full: boolean;
  onChoose: (choice: Choice) => void;
  onRoom: (room: number) => void;
  onFull: () => void;
  onFlat: () => void;
}

/** Ansicht in 3D mit allem, was man darin tun kann. Wird erst beim Öffnen geladen. */
export default function SceneStage({
  sections,
  whole,
  exits,
  wires,
  trace,
  choice,
  full,
  onChoose,
  onRoom,
  onFull,
  onFlat,
}: SceneProps) {
  const scene = useRef<RackScene | null>(null);
  const [failed, setFailed] = useState(false);
  const theme = useTheme();
  const names = useNamesShown();
  const space = useMemo(() => spaceOf(sections, exits), [sections, exits]);
  const device = choice.device ?? space.ports.get(choice.port ?? 0)?.device.id ?? null;

  useEffect(() => {
    scene.current?.update({ space, wires, whole, trace, device, theme, names });
  }, [space, wires, whole, trace, device, theme, names]);
  const onHit = (clientX: number, clientY: number) => {
    const hit = scene.current?.hitAt(clientX, clientY);
    if (hit?.sign) {
      if ("rack" in hit.sign) {
        scene.current?.toRack(hit.sign.rack);
      } else {
        onRoom(hit.sign.room);
      }
      return;
    }
    const wire = wires.find(({ key }) => key === hit?.wire);
    const port = wire ? (space.ports.has(wire.a) ? wire.a : wire.b) : (hit?.port ?? null);
    const spot = port === null ? undefined : space.ports.get(port);
    onChoose({ device: spot?.device.id ?? hit?.device ?? null, port });
  };
  const textAt = (clientX: number, clientY: number) => {
    const hit = scene.current?.hitAt(clientX, clientY);
    return hit ? hitText(hit, space, wires) : "";
  };

  if (failed) {
    return <SceneLost onFlat={onFlat}>Dieser Browser kann die 3D-Ansicht nicht zeigen.</SceneLost>;
  }
  return (
    <div className="cable-stage">
      <SceneFrame
        sceneRef={scene}
        make={(box) => new RackScene(box, artOf)}
        label="3D-Ansicht der Racks mit Kabeln"
        what="einen Weg"
        full={full}
        onFull={onFull}
        onFailed={() => setFailed(true)}
        onHit={onHit}
        textAt={textAt}
        buttons={
          <>
            <NamesToggle />
            {device !== null && (
              <button
                type="button"
                className="chip chip-filter"
                onClick={() => scene.current?.toDevice(device)}
              >
                Zum Gerät
              </button>
            )}
            {(Object.keys(LOOKS) as Look[]).map((look) => (
              <button
                key={look}
                type="button"
                className="chip chip-filter"
                onClick={() => scene.current?.look(look)}
              >
                {LOOKS[look]}
              </button>
            ))}
          </>
        }
      />
    </div>
  );
}
