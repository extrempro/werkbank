import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { Icon } from "../../components/Icon";
import type { Position } from "../racks/accessPoints";
import { nudge } from "./AccessPointPins";
import { pointToPlan, pointToView, type Floor } from "./api";
import { iconOf, keyOf, roomName, type FloorDevice } from "./floorDevices";

const keep = (value: number) => Math.round(Math.min(99, Math.max(1, value)) * 100) / 100;

/** Zeichen eines Geräts in Listen und Legende, wie auf dem Grundriss */
export function DeviceKey({ device }: { device?: FloorDevice }) {
  return (
    <span className="dev-key" data-leer={device?.x === null || undefined} aria-hidden="true">
      <Icon name={device ? iconOf(device) : "geraet"} small />
    </span>
  );
}

/**
 * Geräte über dem Grundriss, eckig im Unterschied zu Access Points und Arbeitsplätzen. Beim
 * Setzen und Verschieben liegt darunter eine Fläche, die das Antippen meldet.
 */
export function DevicePins({
  floor,
  devices,
  selected,
  moving,
  catching,
  onSelect,
  onPoint,
}: {
  floor: Floor;
  devices: FloorDevice[];
  /** Schlüssel des gewählten Geräts */
  selected: string | null;
  /** neue Lage des Geräts, das gerade verschoben wird */
  moving: Position | null;
  catching: boolean;
  onSelect: (device: FloorDevice) => void;
  onPoint: (at: Position) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const rotation = floor.plan?.rotation ?? 0;
  const report = (event: { clientX: number; clientY: number }) => {
    const box = layer.current?.getBoundingClientRect();
    if (box && box.width > 0 && box.height > 0) {
      const x = keep(((event.clientX - box.left) / box.width) * 100);
      const y = keep(((event.clientY - box.top) / box.height) * 100);
      onPoint(pointToPlan({ x, y }, rotation));
    }
  };
  const drag = {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        report(event);
      }
    },
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (moving && event.key.startsWith("Arrow")) {
        event.preventDefault();
        onPoint(nudge(moving, event.key, rotation));
      }
    },
  };
  return (
    <div ref={layer} className="ap-layer dev-layer" data-fangen={catching || undefined}>
      {catching && <div className="ap-catch" onClick={report} />}
      {devices.map((device) => {
        const on = keyOf(device) === selected;
        const mine = on && moving !== null;
        const shown = pointToView(mine ? moving : { x: device.x ?? 0, y: device.y ?? 0 }, rotation);
        const title = [device.name, device.kind, roomName(floor, device.room_id)];
        return (
          <button
            key={keyOf(device)}
            type="button"
            className="dev-pin"
            data-an={on || undefined}
            data-bewegen={mine || undefined}
            style={{ left: `${shown.x}%`, top: `${shown.y}%` }}
            aria-pressed={on}
            aria-label={`Gerät ${title.join(", ")}`}
            title={title.join(" · ")}
            tabIndex={catching && !mine ? -1 : undefined}
            onClick={() => !catching && onSelect(device)}
            {...(mine && drag)}
          >
            <Icon name={iconOf(device)} small />
            <span className="dev-name">{device.name}</span>
          </button>
        );
      })}
    </div>
  );
}
