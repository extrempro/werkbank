import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { Icon } from "../../components/Icon";
import {
  roomAt,
  STATE_TEXT,
  stateOf,
  type AccessPoint,
  type PinState,
  type Position,
} from "../racks/accessPoints";
import { pointToPlan, pointToView, type Floor, type PlanRotation } from "./api";
import { roomTitle } from "./roomKinds";

/** Zeichen am Symbol; die Farbe trägt nichts allein, „online“ ist der schlichte Punkt. */
const BADGES: Partial<Record<PinState, string>> = {
  online: "",
  offline: "!",
  fehlt: "?",
  unbekannt: "–",
};

export function StateBadge({ state }: { state: PinState }) {
  const sign = BADGES[state];
  return sign === undefined ? null : (
    <span className="ap-badge" data-stand={state} aria-hidden="true">
      {sign}
    </span>
  );
}

const round = (value: number) => Math.round(Math.min(99, Math.max(1, value)) * 100) / 100;
const STEPS: Record<string, readonly [number, number]> = {
  ArrowUp: [0, -0.5],
  ArrowDown: [0, 0.5],
  ArrowLeft: [-0.5, 0],
  ArrowRight: [0.5, 0],
};

/** Ein kleiner Schritt in der Anzeige, gespeichert wird im ungedrehten Grundriss. */
export function nudge(at: Position, key: string, rotation: PlanRotation): Position {
  const step = STEPS[key];
  if (!step) {
    return at;
  }
  const shown = pointToView(at, rotation);
  return pointToPlan({ x: round(shown.x + step[0]), y: round(shown.y + step[1]) }, rotation);
}

/**
 * Access Points über dem Grundriss. Beim Setzen und Verschieben liegt darunter eine Fläche, die
 * das Antippen meldet; Wischen verschiebt weiter den vergrößerten Grundriss.
 */
export function AccessPointPins({
  floor,
  points,
  selectedId,
  moving,
  catching,
  onSelect,
  onPoint,
}: {
  floor: Floor;
  points: AccessPoint[];
  selectedId: number | null;
  /** neue Lage des Access Points, der gerade verschoben wird */
  moving: Position | null;
  /** ein Tippen auf den Grundriss meldet die Stelle */
  catching: boolean;
  onSelect: (point: AccessPoint) => void;
  onPoint: (at: Position) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const rotation = floor.plan?.rotation ?? 0;

  const placeOf = (event: { clientX: number; clientY: number }): Position | null => {
    const box = layer.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) {
      return null;
    }
    return pointToPlan(
      {
        x: round(((event.clientX - box.left) / box.width) * 100),
        y: round(((event.clientY - box.top) / box.height) * 100),
      },
      rotation,
    );
  };
  const report = (event: { clientX: number; clientY: number }) => {
    const at = placeOf(event);
    if (at) {
      onPoint(at);
    }
  };

  return (
    <div ref={layer} className="ap-layer" data-fangen={catching || undefined}>
      {catching && <div className="ap-catch" onClick={report} />}
      {points.map((point) => {
        const on = point.id === selectedId;
        const mine = on && moving !== null;
        const at = mine ? moving : { x: point.x ?? 0, y: point.y ?? 0 };
        const shown = pointToView(at, rotation);
        const state = stateOf(point);
        const room = roomAt(floor, at);
        const title = [
          point.name,
          room ? roomTitle(room.name) : "außerhalb der Räume",
          STATE_TEXT[state],
        ];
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
            if (moving && STEPS[event.key]) {
              event.preventDefault();
              onPoint(nudge(moving, event.key, rotation));
            }
          },
        };
        return (
          <button
            key={point.id}
            id={`ap-${point.id}`}
            type="button"
            className="ap-pin"
            data-leer={state === "leer" || undefined}
            data-an={on || undefined}
            data-bewegen={mine || undefined}
            style={{ left: `${shown.x}%`, top: `${shown.y}%` }}
            aria-pressed={on}
            aria-label={`Access Point ${title.join(", ")}`}
            title={title.join(" · ")}
            tabIndex={catching && !mine ? -1 : undefined}
            onClick={() => !catching && onSelect(point)}
            {...(mine && drag)}
          >
            <Icon name="wlan" small />
            <span className="ap-name">{point.name}</span>
            <StateBadge state={state} />
          </button>
        );
      })}
    </div>
  );
}

export function AccessPointKey({ empty = false }: { empty?: boolean }) {
  return (
    <span className="ap-key" data-leer={empty || undefined} aria-hidden="true">
      <Icon name="wlan" small />
    </span>
  );
}

/** Legende: nur, was auf dieser Etage vorkommt */
export function AccessPointLegend({ points }: { points: AccessPoint[] }) {
  const states = new Set(points.map(stateOf));
  return (
    <>
      <span className="plan-kind">
        <AccessPointKey /> Access Point
      </span>
      {states.has("leer") && (
        <span className="plan-kind">
          <AccessPointKey empty /> Platz ohne Gerät
        </span>
      )}
      {(["online", "offline", "fehlt", "unbekannt"] as const)
        .filter((state) => states.has(state))
        .map((state) => (
          <span key={state} className="plan-kind">
            <StateBadge state={state} /> {STATE_TEXT[state]}
          </span>
        ))}
    </>
  );
}
