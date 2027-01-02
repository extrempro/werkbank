import { isTech } from "../inventory/roomKinds";
import { useEffect, useRef } from "react";
import { Link } from "../../components/Link";
import {
  type Cassette,
  devicePath,
  roomPath,
  type FROM_LOCATIONS,
  type RoomData,
  type WiredPort,
} from "./api";
import type { Wire } from "./cableLayout";
import type { ShownRoom } from "./cableRooms";
import { artLook, artOf, fiberOfCassette, fiberText } from "./fiber";
import type { Choice } from "./CableStage";
import type { Targets } from "./cableTargets";
import { fittedIn, heText, seatText, type Fitted } from "./layout";
import { portTitle, racks as rackCount, roomLabel } from "./parts";
import { deviceFromRoom } from "./rackReturn";
import { WayPanel } from "./WayPanel";

/** Gerät und Anschluss, nach der Nummer des Anschlusses */
export type PortNames = ReadonlyMap<number, { device: string; port: string }>;

/** Belegte Anschlüsse eines Geräts als Liste: derselbe Weg ohne Zeichnung, auch per Tastatur */
function DevicePorts({
  device,
  ports,
  cassettes,
  wires,
  names,
  onPort,
}: {
  device: number;
  /** Nur am Kassettenrahmen: Dort stecken die Kabel in Kassetten statt in Anschlüssen */
  cassettes: readonly Cassette[] | undefined;
  ports: readonly WiredPort[];
  wires: readonly Wire[];
  names: PortNames;
  onPort: (port: number) => void;
}) {
  const titleOf = (id: number) => {
    const name = names.get(id);
    return name ? portTitle(name.device, name.port) : "";
  };
  if (cassettes) {
    const used = cassettes.flatMap((cassette) => {
      const wire = wires.find(({ cable }) => cable !== null && cable === cassette.cable_id);
      return wire ? [{ cassette, wire }] : [];
    });
    return (
      <section aria-labelledby="kabel-anschluesse">
        <h3 id="kabel-anschluesse">
          {used.length} von {cassettes.length} Kassetten gesteckt
        </h3>
        <ul className="cable-ports">
          {used.map(({ cassette, wire }) => (
            <li key={cassette.id}>
              <button
                type="button"
                className="cable-port-row"
                {...artLook(artOf(cassette.kind, fiberOfCassette(cassette)))}
                onClick={() => onPort(wire.a)}
              >
                <strong>Kassette {cassette.slot}</strong>
                <span className="small">
                  {[cassette.label, [wire.a, wire.b].map(titleOf).join(" nach ")]
                    .filter(Boolean)
                    .join(": ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const own = ports.filter((port) => port.device_id === device);
  const used = own.flatMap((port) => {
    const here = wires.filter((wire) => wire.a === port.id || wire.b === port.id);
    // Liegt vorn ein Kabel und hinten eine feste Leitung, zählt für die Farbe das Kabel
    const front = here.find((wire) => wire.cable !== null) ?? here[0];
    return front ? [{ port, here, front }] : [];
  });
  return (
    <section aria-labelledby="kabel-anschluesse">
      <h3 id="kabel-anschluesse">
        {used.length} von {own.length} Anschlüssen belegt
      </h3>
      <ul className="cable-ports">
        {used.map(({ port, here, front }) => (
          <li key={port.id}>
            <button
              type="button"
              className="cable-port-row"
              {...artLook(artOf(port.kind, front.fiber))}
              onClick={() => onPort(port.id)}
            >
              <strong>{portTitle("", port.name)}</strong>
              {here.map((wire) => {
                const other = names.get(wire.a === port.id ? wire.b : wire.a);
                return (
                  <span key={wire.key} className="small">
                    {other
                      ? portTitle(other.device, other.port)
                      : wire.to
                        ? `${wire.name}: ${wire.to}`
                        : `${wire.name} nach ${wire.room?.name ?? "unbekannt"}`}
                    {wire.fiber && ` · ${fiberText(wire.fiber)}`}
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

/** Ohne Auswahl: die Räume mit ihren Racks und wie voll sie sind */
function RoomFacts({ rooms, wires }: { rooms: readonly ShownRoom[]; wires: number }) {
  const count = rooms.reduce((sum, { data }) => sum + data.racks.length, 0);
  const [first] = rooms;
  return (
    <>
      <h2>{rooms.length === 1 && first ? roomLabel(first.data.room) : `${rooms.length} Räume`}</h2>
      <p className="small">
        {rackCount(count)}, {wires} Kabel und feste Leitungen
      </p>
      <p>Wähl ein Gerät, einen Anschluss oder ein Kabel, dann leuchtet nur dieser Weg.</p>
      {rooms.map(({ data }) => (
        <RackFacts
          key={data.room.id}
          title={rooms.length === 1 ? "Racks" : roomLabel(data.room)}
          racks={data.racks}
        />
      ))}
    </>
  );
}

function RackFacts({ title, racks }: { title: string; racks: RoomData["racks"] }) {
  return (
    <>
      <h3>{title}</h3>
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
  const routes = targets?.way.supply?.routes ?? [];
  const stops = (routes.length === 1 ? routes[0]?.stops : targets?.way.stops) ?? [];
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
  rooms,
  wires,
  names,
  targets,
  choice,
  device,
  round,
  from,
  solid,
  onChoose,
  onChanged,
}: {
  /** ganz gezeigte Räume, der eigene zuerst */
  rooms: readonly ShownRoom[];
  /** Kabel dieser Räume */
  wires: readonly Wire[];
  names: PortNames;
  targets: Targets | null;
  choice: Choice;
  /** gewähltes Gerät, auch wenn nur ein Anschluss gewählt ist */
  device: Fitted | undefined;
  round: number;
  from?: typeof FROM_LOCATIONS;
  solid: boolean;
  onChoose: (choice: Choice) => void;
  onChanged: (message: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { port } = choice;
  // Ein neuer Weg beginnt oben, auch wenn die Liste davor gescrollt war
  useEffect(() => {
    box.current?.scrollTo?.({ top: 0 });
  }, [port, device?.id]);
  const here = rooms.find(({ data }) =>
    data.racks.some((view) => fittedIn(view).some(({ id }) => id === device?.id)),
  );
  const rack = here?.data.racks.find((view) =>
    fittedIn(view).some(({ id }) => id === device?.id),
  )?.rack;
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
        <RoomFacts rooms={rooms} wires={wires.length} />
      )}
      {device && here && rack && (
        <>
          <h2 className="dns-wrap">{device.name}</h2>
          <p className="small">
            {[device.kind_text, device.model].filter(Boolean).join(" · ")}
            <br />
            {roomLabel(here.data.room)}, {rack.name}, {seatText(device)}
          </p>
          <Link
            to={deviceFromRoom(device.id, { cables: solid ? "3d" : "kabel", from })}
            className="button button-secondary"
          >
            Gerät öffnen
          </Link>
        </>
      )}
      {port !== null && (
        <WayPanel
          key={port}
          portId={port}
          round={round}
          stopPath={(stop) =>
            stop.room && isTech(stop.room.kind)
              ? roomPath(stop.room.id, { from, solid, cables: { port: stop.port_id } })
              : devicePath(stop.device_id, stop.port_id)
          }
          closeText={device && `Alle Wege von ${device.name}`}
          onClose={() => onChoose({ device: device?.id ?? null, port: null })}
          onChanged={onChanged}
        />
      )}
      {port === null && device && here && (
        <DevicePorts
          device={device.id}
          ports={here.wiring.ports}
          cassettes={here.wiring.frames.find(({ id }) => id === device.id)?.cassettes}
          wires={wires}
          names={names}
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
