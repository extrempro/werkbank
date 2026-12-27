import { useEffect, useRef } from "react";
import { Link } from "../../components/Link";
import {
  devicePath,
  roomPath,
  type FROM_LOCATIONS,
  type Mounted,
  type RoomData,
  type Wiring,
} from "./api";
import type { Plan, Wire } from "./cableLayout";
import { artOf } from "./CablePlan";
import type { Choice } from "./CableStage";
import type { Targets } from "./cableTargets";
import { heText, unitText } from "./layout";
import { portTitle, roomLabel } from "./parts";
import { WayPanel } from "./WayPanel";

/** Belegte Anschlüsse eines Geräts als Liste: derselbe Weg ohne Zeichnung, auch per Tastatur */
function DevicePorts({
  device,
  wiring,
  wires,
  plan,
  onPort,
}: {
  device: number;
  wiring: Wiring;
  wires: readonly Wire[];
  plan: Plan;
  onPort: (port: number) => void;
}) {
  const own = wiring.ports.filter((port) => port.device_id === device);
  const used = own.flatMap((port) => {
    const here = wires.filter((wire) => wire.a === port.id || wire.b === port.id);
    return here.length > 0 ? [{ port, here }] : [];
  });
  return (
    <section aria-labelledby="kabel-anschluesse">
      <h3 id="kabel-anschluesse">
        {used.length} von {own.length} Anschlüssen belegt
      </h3>
      <ul className="cable-ports">
        {used.map(({ port, here }) => (
          <li key={port.id}>
            <button
              type="button"
              className="cable-port-row"
              data-art={artOf(port.kind)}
              onClick={() => onPort(port.id)}
            >
              <strong>{portTitle("", port.name)}</strong>
              {here.map((wire) => {
                const other = plan.ports.get(wire.a === port.id ? wire.b : wire.a);
                return (
                  <span key={wire.key} className="small">
                    {other
                      ? portTitle(other.device.name, other.port.name)
                      : `${wire.name} nach ${wire.room?.name ?? "unbekannt"}`}
                  </span>
                );
              })}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Ohne Auswahl: der Raum mit seinen Racks und wie voll sie sind */
function RoomFacts({ data, wires }: { data: RoomData; wires: number }) {
  const { room, racks } = data;
  return (
    <>
      <h2>{roomLabel(room)}</h2>
      <p className="small">
        {racks.length} {racks.length === 1 ? "Rack" : "Racks"}, {wires} Kabel und Strecken
      </p>
      <p>Wähl ein Gerät, einen Anschluss oder ein Kabel, dann leuchtet nur dieser Weg.</p>
      <h3>Racks</h3>
      <ul className="cable-racks">
        {racks.map(({ rack }) => (
          <li key={rack.id}>
            <strong>{rack.name}</strong>
            <span className="small">
              {rack.note && `${rack.note} · `}
              {heText(rack.used)} von {rack.units} HE belegt
            </span>
            <progress value={rack.used} max={rack.units} aria-label={`Belegung von ${rack.name}`} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Was gewählt ist, als Satz für Screenreader */
function spoken(targets: Targets | null, choice: Choice, device: string | undefined): string {
  if (choice.port === null) {
    return device ? `Alle Kabel von ${device}` : "";
  }
  const stops = targets?.way.stops ?? [];
  const [first] = stops;
  const last = stops.at(-1);
  if (!first || !last) {
    return "Der Weg wird geladen …";
  }
  return first === last
    ? `${portTitle(first.device, first.port)}: Hier steckt kein Kabel.`
    : `Weg von ${portTitle(first.device, first.port)} bis ${portTitle(last.device, last.port)}`;
}

/** Neben der Zeichnung (am Handy darunter): der Raum, ein Gerät mit seinen Anschlüssen oder ein Weg. */
export function CableSide({
  data,
  wiring,
  wires,
  plan,
  targets,
  choice,
  device,
  round,
  from,
  onChoose,
  onChanged,
}: {
  data: RoomData;
  wiring: Wiring;
  /** Kabel des Raums */
  wires: readonly Wire[];
  plan: Plan;
  targets: Targets | null;
  choice: Choice;
  /** gewähltes Gerät, auch wenn nur ein Anschluss gewählt ist */
  device: Mounted | undefined;
  round: number;
  from?: typeof FROM_LOCATIONS;
  onChoose: (choice: Choice) => void;
  onChanged: (message: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { port } = choice;
  // Ein neuer Weg beginnt oben, auch wenn die Liste davor gescrollt war
  useEffect(() => {
    box.current?.scrollTo?.({ top: 0 });
  }, [port, device?.id]);
  const rack = data.racks.find(({ devices }) => devices.some(({ id }) => id === device?.id))?.rack;
  return (
    <div ref={box} className="cable-side">
      <p className="visually-hidden" role="status">
        {spoken(targets, choice, device?.name)}
      </p>
      {targets?.incomplete && (
        <p className="hint-box hint-warn">
          Das Ziel in einem anderen Raum konnte nicht geladen werden.
        </p>
      )}
      {device || port !== null ? (
        <button
          type="button"
          className="button button-ghost button-dense"
          onClick={() => onChoose({ device: null, port: null })}
        >
          Auswahl aufheben
        </button>
      ) : (
        <RoomFacts data={data} wires={wires.length} />
      )}
      {device && rack && (
        <>
          <h2 className="dns-wrap">{device.name}</h2>
          <p className="small">
            {[device.kind_text, device.model].filter(Boolean).join(" · ")}
            <br />
            {roomLabel(data.room)}, {rack.name}, {unitText(device.unit, device.units)}
          </p>
          <Link to={devicePath(device.id)} className="button button-secondary">
            Gerät öffnen
          </Link>
        </>
      )}
      {port !== null && (
        <WayPanel
          key={port}
          portId={port}
          round={round}
          quiet
          stopPath={(stop) =>
            stop.room
              ? roomPath(stop.room.id, { from, cables: { port: stop.port_id } })
              : devicePath(stop.device_id, stop.port_id)
          }
          closeText={device && `Alle Wege von ${device.name}`}
          onClose={() => onChoose({ device: device?.id ?? null, port: null })}
          onChanged={onChanged}
        />
      )}
      {port === null && device && (
        <DevicePorts
          device={device.id}
          wiring={wiring}
          wires={wires}
          plan={plan}
          onPort={(id) => {
            onChoose({ device: device.id, port: id });
            box.current?.parentElement
              ?.querySelector(".cable-stage")
              ?.scrollIntoView?.({ block: "nearest" });
          }}
        />
      )}
    </div>
  );
}
