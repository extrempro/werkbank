import { memo } from "react";
import {
  DEVICE_WIDTH,
  NAME,
  pathOf,
  UNIT,
  type Plan,
  type Point,
  type Trace,
  type Wire,
} from "./cableLayout";
import { roomLabel } from "./parts";

/** Arten mit eigener Farbe; alle eigenen Arten teilen sich eine */
export const artOf = (kind: string) =>
  ["kupfer", "lwl", "strom"].includes(kind) ? kind : "eigene";

const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

/** Racks, Geräte und Anschlüsse. Eigene Ebene, damit das Darüberfahren sie nicht neu zeichnet. */
export const Devices = memo(function Devices({
  plan,
  trace,
  selected,
  port,
}: {
  plan: Plan;
  /** gewählter Weg; was nicht dazugehört, tritt zurück */
  trace: Trace | null;
  selected: number | null;
  port: number | null;
}) {
  const near = new Set(
    trace ? [...trace.ports].map((id) => plan.ports.get(id)?.device.id) : [],
  ).add(selected ?? undefined);
  return (
    <g>
      {plan.racks.map(({ rack, x, y, low, high }) => (
        <g key={rack.id}>
          <text className="cable-rack-name" x={x - 26} y={y - 10}>
            {cut(`Rack ${rack.name}`, 34)}
            {high - low + 1 < rack.units && " (Ausschnitt)"}
          </text>
          <rect
            className="cable-rack"
            x={x - 28}
            y={y - 4}
            width={DEVICE_WIDTH + 34}
            height={(high - low + 1) * UNIT + 8}
            rx={6}
          />
          {Array.from({ length: high - low + 1 }, (_, index) => (
            <text
              key={index}
              className="cable-unit"
              x={x - 6}
              y={y + (high - low - index + 0.5) * UNIT + 4}
            >
              {low + index}
            </text>
          ))}
        </g>
      ))}
      {plan.devices.map(({ device, x, y, h, visible }) => (
        <g
          key={device.id}
          data-leise={(trace !== null && !near.has(device.id)) || undefined}
          data-verdeckt={!visible || undefined}
        >
          <rect
            className="cable-device"
            data-passiv={device.kind === "patchfeld" || device.kind === "leiste" || undefined}
            data-gewaehlt={device.id === selected || undefined}
            x={x}
            y={y + 1}
            width={DEVICE_WIDTH}
            height={h - 2}
            rx={3}
          />
          <text className="cable-device-name" x={x + 6} y={y + h / 2 + 4}>
            {cut(device.name, visible ? Math.floor(NAME / 7) : 40)}
          </text>
        </g>
      ))}
      {[...plan.ports.values()].map(
        (spot) =>
          spot.visible && (
            <rect
              key={spot.port.id}
              className="cable-port"
              data-art={artOf(spot.port.kind)}
              data-belegt={spot.port.cable_id !== null || undefined}
              data-gewaehlt={spot.port.id === port || undefined}
              data-leise={(trace !== null && !near.has(spot.device.id)) || undefined}
              x={spot.x - Math.max(spot.w - 1.5, 1) / 2}
              y={spot.y - spot.h / 2}
              width={Math.max(spot.w - 1.5, 1)}
              height={spot.h}
              rx={spot.port.kind === "lwl" ? spot.h / 2 : 1.5}
            />
          ),
      )}
    </g>
  );
});

const hidden = (wire: Wire, plan: Plan) =>
  [wire.a, wire.b].some((id) => plan.ports.get(id)?.visible === false);

/** Alle Kabel blass im Hintergrund */
export const PaleWires = memo(function PaleWires({
  plan,
  wires,
  routes,
  quiet,
}: {
  plan: Plan;
  wires: readonly Wire[];
  routes: ReadonlyMap<string, readonly Point[]>;
  quiet: boolean;
}) {
  return (
    <g className="cable-pale" data-leise={quiet || undefined}>
      {wires.map((wire) => (
        <path
          key={wire.key}
          data-art={artOf(wire.kind)}
          data-verdeckt={hidden(wire, plan) || undefined}
          d={pathOf(routes.get(wire.key) ?? [])}
        />
      ))}
    </g>
  );
});

/** Kabel eines Wegs, kräftig mit hellem Rand, dazu die Anschlüsse daran */
export function BrightWires({
  plan,
  wires,
  routes,
  trace,
}: {
  plan: Plan;
  wires: readonly Wire[];
  routes: ReadonlyMap<string, readonly Point[]>;
  trace: Trace;
}) {
  const shown = wires.filter((wire) => trace.wires.has(wire.key));
  return (
    <g className="cable-bright">
      {shown.map((wire) => {
        const d = pathOf(routes.get(wire.key) ?? []);
        return (
          <g key={wire.key} data-weg={wire.key}>
            <path className="cable-halo" d={d} />
            <path
              data-art={artOf(wire.kind)}
              data-strecke={wire.cable === null || undefined}
              data-verdeckt={hidden(wire, plan) || undefined}
              d={d}
            />
          </g>
        );
      })}
      {[...trace.ports].map((id) => {
        const spot = plan.ports.get(id);
        return (
          spot && (
            <circle
              key={id}
              data-verdeckt={!spot.visible || undefined}
              cx={spot.x}
              cy={spot.y}
              r={4.5}
            />
          )
        );
      })}
    </g>
  );
}

/** Schilder zu anderen Räumen und Trenner vor den Zielen eines Wegs */
export function Rooms({ plan }: { plan: Plan }) {
  return (
    <g>
      {plan.exits.map((exit) => (
        <g key={exit.id ?? 0} className="cable-exit" data-raum={exit.id ?? undefined}>
          <rect x={exit.x} y={exit.y - 12} width={160} height={24} rx={5} />
          <text x={exit.x + 10} y={exit.y + 4}>
            nach {cut(exit.name, 16)}
          </text>
        </g>
      ))}
      {plan.dividers.map(({ room, x, y, below, length }) => (
        <g key={room.id} className="cable-divider">
          <line
            x1={below ? x : x + 14}
            y1={below ? y + 8 : 0}
            x2={below ? x + length : x + 14}
            y2={below ? y + 8 : length}
          />
          <text x={below ? x + 4 : x + 24} y={below ? y + 28 : 14}>
            {cut(roomLabel(room), 44)}
          </text>
        </g>
      ))}
    </g>
  );
}
