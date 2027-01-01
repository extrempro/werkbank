import { memo } from "react";
import {
  DEVICE_WIDTH,
  NAME,
  pathOf,
  SIGN_WIDTH,
  UNIT,
  type PlacedDevice,
  type PlacedPort,
  type Plan,
  type Point,
  type Trace,
  type Wire,
} from "./cableLayout";
import { bodyOf, faceShapes, FIBRE_BODY, fibrePair, fibreStrip } from "./deviceFace";
import { artLook, artOf } from "./fiber";
import { isUpright, mediaOf } from "./layout";
import { cutMiddle, useNamesShown } from "./rackNames";
import type { Cassette, TechRoom } from "./api";
import { roomLabel } from "./parts";

const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

/** Schriftgröße der Gerätenamen auf der Blende und die kleinste, die noch lesbar ist (Pixel) */
const NAME_SIZE = 14;
const READABLE = 7.9;
const PLATE = NAME - 12;
/** Ab diesem Maßstab sind die Namen auf den Blenden zu klein, dann stehen größere darüber */
export const isSmall = (scale: number) => NAME_SIZE * scale < READABLE;
/** Schriftgröße für `pixels` am Bildschirm, höchstens `max` in der Zeichnung; 0: zu klein */
const sizeFor = (pixels: number, max: number, scale: number) => {
  const size = Math.min(pixels / scale, max);
  return size * scale >= READABLE ? size : 0;
};

/** Zwei runde Buchsen übereinander */
function FibrePair({ spot, r, dy }: { spot: PlacedPort; r: number; dy: number }) {
  const used = spot.port.cable_id !== null || undefined;
  return [-dy, dy].map((off) => (
    <g key={off}>
      <circle
        className="cable-port"
        {...artLook(artOf("lwl", spot.port.fiber))}
        data-belegt={used}
        cx={spot.x}
        cy={spot.y + off}
        r={r}
      />
      <circle
        className="cable-port-core"
        data-belegt={used}
        cx={spot.x}
        cy={spot.y + off}
        r={r * 0.4}
      />
    </g>
  ));
}

/** Belegt: Farbe der Art mit hellem Kern. Frei: dunkel. */
function Port({ spot, chosen }: { spot: PlacedPort; chosen: boolean }) {
  const w = Math.max(spot.w - 1, 1);
  const { h } = spot;
  const round = spot.port.kind === "lwl" ? Math.min(w, h) / 2 : 1.2;
  const pair = fibrePair(spot.port.kind, w, h);
  return (
    <g>
      {pair ? (
        <FibrePair spot={spot} {...pair} />
      ) : (
        <>
          <rect
            className="cable-port"
            {...artLook(artOf(spot.port.kind, spot.port.fiber))}
            data-belegt={spot.port.cable_id !== null || undefined}
            x={spot.x - w / 2}
            y={spot.y - h / 2}
            width={w}
            height={h}
            rx={round}
          />
          <rect
            className="cable-port-core"
            data-belegt={spot.port.cable_id !== null || undefined}
            x={spot.x - w / 4}
            y={spot.y - h / 4}
            width={w / 2}
            height={h / 2}
            rx={0.6}
          />
        </>
      )}
      {chosen && (
        <rect
          className="cable-frame"
          x={spot.x - w / 2 - 1}
          y={spot.y - h / 2 - 1}
          width={w + 2}
          height={h + 2}
        />
      )}
    </g>
  );
}

/** Senkrechte Leiste: links die Anschlüsse, rechts der Name, von unten nach oben zu lesen */
function Strip({
  spot,
  ports,
  quiet,
  selected,
  port,
}: {
  spot: PlacedDevice;
  ports: readonly PlacedPort[];
  quiet: boolean;
  selected: boolean;
  port: number | null;
}) {
  const { device, x, y, w, h, visible } = spot;
  const middle = visible && ports.length > 0 ? x + w - 7.5 : x + w / 2;
  return (
    <g data-leise={quiet || undefined}>
      <rect
        className="cable-device"
        data-verdeckt={!visible || undefined}
        x={x}
        y={y}
        width={w}
        height={h}
        rx={3}
        fill={visible ? bodyOf(device.kind) : "none"}
      />
      {ports.map((entry) => (
        <Port key={entry.port.id} spot={entry} chosen={entry.port.id === port} />
      ))}
      <text
        className="cable-device-name cable-strip-name"
        data-verdeckt={!visible || undefined}
        transform={`translate(${middle} ${y + h / 2}) rotate(-90)`}
        fontSize={11}
      >
        {cut(device.name, Math.floor((h - 12) / 6.4))}
      </text>
      {selected && (
        <rect
          className="cable-frame"
          x={x - 1.7}
          y={y - 1.7}
          width={w + 3.4}
          height={h + 3.4}
          rx={4}
        />
      )}
    </g>
  );
}

function Device({
  spot,
  ports,
  quiet,
  selected,
  port,
  front,
  cassettes,
}: {
  spot: PlacedDevice;
  ports: readonly PlacedPort[];
  quiet: boolean;
  selected: boolean;
  port: number | null;
  /** Zu sehen ist die Vorderseite des Geräts */
  front: boolean;
  /** Nur am Kassettenrahmen */
  cassettes: readonly Cassette[] | undefined;
}) {
  const { device, x, y, h, visible } = spot;
  // Das gewählte Gerät behält seinen Namen
  const named = useNamesShown() || selected;
  if (isUpright(device)) {
    return <Strip {...{ spot, ports, quiet, selected, port }} />;
  }
  const size = Math.min(NAME_SIZE, h * 0.65);
  // Eine Schrift dieser Größe ist im Mittel gut halb so breit wie hoch; Längeres wird gestaucht
  const strip = fibreStrip(
    device.media,
    ports.map((entry) => ({ kind: entry.port.kind, spot: entry })),
  );
  const name = cutMiddle(device.name, visible ? Math.floor((PLATE * 1.25) / (size * 0.55)) : 32);
  const wide = name.length * size * 0.58 > PLATE - 8;
  return (
    <g data-leise={quiet || undefined}>
      <rect
        className="cable-device"
        data-verdeckt={!visible || undefined}
        x={x}
        y={y + 0.8}
        width={DEVICE_WIDTH}
        height={h - 1.6}
        rx={1.8}
        fill={visible ? bodyOf(device.kind, device.media) : "none"}
      />
      {visible && (
        <>
          {strip && (
            <rect x={strip.x} y={y + 0.8} width={strip.w} height={h - 1.6} fill={FIBRE_BODY} />
          )}
          <g transform={`translate(${x} ${y})`}>
            {faceShapes(device, {
              width: DEVICE_WIDTH,
              height: h,
              unit: UNIT,
              front,
              free: ports.length === 0,
              cassettes,
            }).map((shape, index) =>
              shape.form === "rect" ? (
                <rect
                  key={index}
                  x={shape.x}
                  y={shape.y}
                  width={shape.w}
                  height={shape.h}
                  rx={shape.r}
                  fill={shape.fill}
                />
              ) : (
                <circle key={index} cx={shape.x} cy={shape.y} r={shape.r} fill={shape.fill} />
              ),
            )}
          </g>
          {ports.map((entry) => (
            <Port key={entry.port.id} spot={entry} chosen={entry.port.id === port} />
          ))}
          {named && (
            <rect
              className="cable-plate"
              x={x + 9}
              y={y + h / 2 - Math.min(20, h - 3) / 2}
              width={PLATE}
              height={Math.min(20, h - 3)}
              rx={2}
            />
          )}
        </>
      )}
      {named && (
        <text
          className="cable-device-name"
          data-verdeckt={!visible || undefined}
          x={visible ? x + 9 + PLATE / 2 : x + 10}
          y={y + h / 2}
          fontSize={size}
          textLength={visible && wide ? PLATE - 8 : undefined}
          lengthAdjust="spacingAndGlyphs"
        >
          {name}
        </text>
      )}
      {selected && (
        <rect
          className="cable-frame"
          x={x - 1.7}
          y={y - 1}
          width={DEVICE_WIDTH + 3.4}
          height={h + 2}
          rx={3}
        />
      )}
    </g>
  );
}

/** Racks, Geräte und Anschlüsse. Eigene Ebene, damit das Darüberfahren sie nicht neu zeichnet. */
export const Devices = memo(function Devices({
  plan,
  near,
  selected,
  port,
}: {
  plan: Plan;
  /** Geräte am gewählten Weg; alle anderen treten zurück */
  near: ReadonlySet<number> | null;
  selected: number | null;
  port: number | null;
}) {
  const ports = new Map<number, PlacedPort[]>();
  for (const spot of plan.ports.values()) {
    if (spot.visible) {
      ports.set(spot.device.id, [...(ports.get(spot.device.id) ?? []), spot]);
    }
  }
  return (
    <g>
      {plan.racks.map(({ rack, x, y, low, high }) => (
        <g key={rack.id}>
          <text className="cable-rack-name" x={x - 26} y={y - 11}>
            {cut(`Rack ${rack.name}`, 24)}
          </text>
          <text className="cable-rack-note" x={x + DEVICE_WIDTH + 4} y={y - 11}>
            {high - low + 1 < rack.units
              ? "Ausschnitt"
              : cut(rack.note, Math.max(0, 34 - rack.name.length))}
          </text>
          <rect
            className="cable-rack"
            x={x - 28}
            y={y - 6}
            width={DEVICE_WIDTH + 34}
            height={(high - low + 1) * UNIT + 12}
            rx={5}
          />
          {Array.from({ length: high - low + 1 }, (_, index) => (
            <g key={index}>
              <text className="cable-unit" x={x - 14} y={y + (high - low - index + 0.5) * UNIT}>
                {low + index}
              </text>
              <line
                className="cable-unit-line"
                x1={x}
                x2={x + DEVICE_WIDTH}
                y1={y + (high - low - index) * UNIT}
                y2={y + (high - low - index) * UNIT}
              />
            </g>
          ))}
        </g>
      ))}
      {plan.devices.map((spot) => (
        <Device
          key={spot.device.id}
          spot={spot}
          ports={ports.get(spot.device.id) ?? []}
          quiet={near !== null && !near.has(spot.device.id)}
          selected={spot.device.id === selected}
          port={port}
          front={spot.device.side === plan.side}
          cassettes={plan.frames.get(spot.device.id)}
        />
      ))}
    </g>
  );
});

/** Weit herausgezoomt: Namen größer als auf der Blende; was unlesbar würde, fällt weg. */
export function Names({
  plan,
  near,
  scale,
}: {
  plan: Plan;
  near: ReadonlySet<number> | null;
  scale: number;
}) {
  const shown = useNamesShown();
  if (!isSmall(scale)) {
    return null;
  }
  const rackSize = sizeFor(11, 40, scale);
  const size = shown ? sizeFor(9.5, UNIT + 2, scale) : 0;
  return (
    <g className="cable-names">
      {rackSize > 0 &&
        plan.racks.map(({ rack, x, y }) => (
          <text
            key={rack.id}
            className="cable-names-rack"
            x={x - 26}
            y={y - 11}
            fontSize={rackSize}
          >
            {cut(rack.name, Math.floor((DEVICE_WIDTH + 34) / (rackSize * 0.6)))}
          </text>
        ))}
      {size > 0 &&
        plan.devices.map(({ device, x, y, w, h, visible }) => {
          if (isUpright(device)) {
            const text = cut(device.name, Math.floor((h - 8) / (size * 0.6)));
            return (
              visible && (
                <g
                  key={device.id}
                  data-leise={(near !== null && !near.has(device.id)) || undefined}
                  transform={`translate(${x + w / 2} ${y + h / 2}) rotate(-90)`}
                >
                  <rect
                    className="cable-plate"
                    x={-(text.length * size * 0.6 + 8) / 2}
                    y={-size * 0.46}
                    width={text.length * size * 0.6 + 8}
                    height={size * 0.92}
                    rx={2}
                  />
                  <text className="cable-names-device" textAnchor="middle" fontSize={size}>
                    {text}
                  </text>
                </g>
              )
            );
          }
          // Am Patchfeld bleibt Platz, an dem man Kupfer oder LWL sieht
          const beside = mediaOf(device).length > 0 ? 100 : 20;
          const name = cutMiddle(device.name, Math.floor((DEVICE_WIDTH - beside) / (size * 0.6)));
          return (
            visible && (
              <g key={device.id} data-leise={(near !== null && !near.has(device.id)) || undefined}>
                <rect
                  className="cable-plate"
                  x={x + 5}
                  y={y + h / 2 - size * 0.46}
                  width={name.length * size * 0.6 + 8}
                  height={size * 0.92}
                  rx={2}
                />
                <text className="cable-names-device" x={x + 9} y={y + h / 2} fontSize={size}>
                  {name}
                </text>
              </g>
            )
          );
        })}
    </g>
  );
}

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
          {...artLook(artOf(wire.kind, wire.fiber))}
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
          <g key={wire.key} data-weg={wire.key} {...artLook(artOf(wire.kind, wire.fiber))}>
            <path className="cable-halo" d={d} />
            <path data-verdeckt={hidden(wire, plan) || undefined} d={d} />
            {wire.kind === "lwl" && <path className="cable-core" d={d} />}
            {[wire.a, wire.b].map((id) => {
              const spot = plan.ports.get(id);
              return (
                spot && (
                  <circle
                    key={id}
                    data-verdeckt={!spot.visible || undefined}
                    cx={spot.x}
                    cy={spot.y}
                    r={spot.visible ? 4.9 : 3.8}
                  />
                )
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

/** Schild; mit `room` ist es blau, trägt einen Pfeil und führt in den Raum */
function Sign({
  room,
  text,
  x,
  y,
  size,
  width,
  arrow: leads = true,
}: {
  arrow?: boolean;
  room: number | null;
  text: string;
  x: number;
  /** Mitte */
  y: number;
  size: number;
  width: number;
}) {
  const height = Math.max(27, size * 1.25);
  const arrow = leads ? size * 0.36 : 0;
  return (
    <g className="cable-sign" data-raum={room ?? undefined}>
      <rect x={x} y={y - height / 2} width={width} height={height} rx={4.6} />
      {leads && (
        <path
          d={`M${x + 8} ${y}h${arrow * 2.2}m${-arrow} ${-arrow}l${arrow} ${arrow}l${-arrow} ${arrow}`}
        />
      )}
      <text x={x + (leads ? 14 : 10) + arrow * 2.2} y={y} fontSize={size}>
        {text}
      </text>
    </g>
  );
}

/** Schilder zu anderen Räumen und Trenner vor den Zielen eines Wegs */
export function Rooms({ plan, scale }: { plan: Plan; scale: number }) {
  const exitSize = Math.max(13, Math.min(10 / scale, 24));
  const size = Math.max(13, Math.min(10 / scale, 32));
  const wide = (room: TechRoom, arrow: boolean) =>
    Math.min(30, roomLabel(room).length) * size * 0.58 + (arrow ? size : 0) + 24;
  return (
    <g>
      {plan.first && (
        <Sign
          room={null}
          arrow={false}
          text={cut(roomLabel(plan.first), 30)}
          x={6}
          y={20}
          size={size}
          width={wide(plan.first, false)}
        />
      )}
      {plan.exits.map((exit) => (
        <Sign
          key={exit.id ?? 0}
          room={exit.id}
          text={cut(exit.name, Math.floor((SIGN_WIDTH - 40) / (exitSize * 0.58)))}
          x={exit.x}
          y={exit.y}
          size={exitSize}
          width={SIGN_WIDTH}
        />
      ))}
      {plan.dividers.map(({ room, x, y, below, length, whole }) => (
        <g key={room.id} className="cable-divider">
          <line
            x1={below ? x : x + 14}
            y1={below ? y + 6 : 0}
            x2={below ? x + length : x + 14}
            y2={below ? y + 6 : length}
          />
          <Sign
            room={whole ? null : room.id}
            arrow={!whole}
            text={cut(roomLabel(room), 30)}
            x={below ? x + 6 : x + 24}
            y={below ? y + 32 : 20}
            size={size}
            width={wide(room, !whole)}
          />
        </g>
      ))}
    </g>
  );
}
