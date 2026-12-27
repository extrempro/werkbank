import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { IconButton } from "../../components/IconButton";
import {
  deviceAt,
  portAt,
  routeOf,
  traceOf,
  wiresAt,
  type Plan,
  type Point,
  type Trace,
  type Wire,
} from "./cableLayout";
import { artOf, BrightWires, Devices, isSmall, Names, PaleWires, Rooms } from "./CablePlan";
import { useZoom } from "./cableZoom";
import { portTitle } from "./parts";

export interface Choice {
  device: number | null;
  port: number | null;
}

/** So weit daneben (in Pixeln am Bildschirm) trifft man ein Kabel noch */
const REACH = { mouse: 5, touch: 14 };
/** Erst ab dieser Breite trifft ein Finger einen einzelnen Anschluss, sonst wählt er das Gerät */
const FINGER = 20;

interface Hit {
  port?: number;
  device?: number;
  wires: string[];
}

/** Was liegt an der Stelle? Mit der Maus zählt der Anschluss zuerst, mit dem Finger das Gerät. */
function hitAt(
  plan: Plan,
  routes: ReadonlyMap<string, readonly Point[]>,
  point: Point,
  scale: number,
  touch: boolean,
): Hit {
  const spot = portAt(plan, point);
  if (spot && (!touch || spot.w * scale >= FINGER)) {
    return { port: spot.port.id, wires: [] };
  }
  const device = deviceAt(plan, point)?.device.id;
  if (touch && device !== undefined) {
    return { device, wires: [] };
  }
  const wires = wiresAt(routes, point, (touch ? REACH.touch : REACH.mouse) / scale);
  return wires.length > 0 ? { wires } : { device, wires };
}

/** Text zu einem Kabel: Bezeichnung und beide Enden */
function wireText(wire: Wire, plan: Plan): string {
  const end = (id: number) => {
    const spot = plan.ports.get(id);
    return spot ? portTitle(spot.device.name, spot.port.name) : "";
  };
  return `${wire.name}: ${end(wire.a)} – ${end(wire.b) || wire.room?.name || ""}`;
}

/** Mehrere Kabel an derselben Stelle: welches ist gemeint? */
function WirePicker({
  at,
  wires,
  plan,
  onPick,
  onClose,
}: {
  at: { x: number; y: number };
  wires: readonly Wire[];
  plan: Plan;
  onPick: (wire: Wire) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("li button")?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={box}
      className="cable-picker"
      role="group"
      aria-label="Welches Kabel?"
      style={{ left: at.x, top: at.y }}
    >
      <div className="rack-head">
        <strong>Welches Kabel?</strong>
        <IconButton icon="schliessen" variant="ghost" label="Schließen" onClick={onClose} />
      </div>
      <ul>
        {wires.map((wire) => (
          <li key={wire.key}>
            <button
              type="button"
              className="button button-secondary cable-pick"
              data-art={artOf(wire.kind)}
              onClick={() => onPick(wire)}
            >
              {wireText(wire, plan)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Text neben dem Zeiger */
function hoverText(plan: Plan, hit: Hit, wire: Wire | undefined, free: boolean) {
  const spot = hit.port === undefined ? undefined : plan.ports.get(hit.port);
  if (spot) {
    const label = spot.port.label ? ` · ${spot.port.label}` : "";
    return `${portTitle(spot.device.name, spot.port.name)}${label}${free ? " (frei)" : ""}`;
  }
  if (wire) {
    const more = hit.wires.length > 1 ? ` und ${hit.wires.length - 1} weitere` : "";
    return `${wireText(wire, plan)}${more}`;
  }
  return plan.devices.find(({ device }) => device.id === hit.device)?.device.name;
}

/** Schild oder Trenner unter dem Zeiger: Beide führen in ihren Raum */
const signAt = (event: MouseEvent) =>
  Number(
    event.target instanceof Element &&
      event.target.closest("[data-raum]")?.getAttribute("data-raum"),
  ) || null;

/** Geräte am Weg; das gewählte gehört immer dazu */
function devicesOn(plan: Plan, trace: Trace, selected: number | null): Set<number> {
  const found = [...trace.ports].flatMap((id) => plan.ports.get(id)?.device.id ?? []);
  return new Set(selected === null ? found : [...found, selected]);
}

/** Zeichnung mit allem, was man darin tun kann: darüberfahren, wählen, vergrößern. */
export function CableStage({
  plan,
  wires,
  trace,
  choice,
  onChoose,
  onRoom,
}: {
  plan: Plan;
  /** gezeigte Kabel, ohne die ausgeblendeten Arten */
  wires: readonly Wire[];
  trace: Trace | null;
  choice: Choice;
  onChoose: (choice: Choice) => void;
  onRoom: (room: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const drawing = useRef<SVGSVGElement>(null);
  const touch = useRef(false);
  const { scale, zoomBy, all, fits, toggleAll } = useZoom(scroller, drawing, plan, choice.port);
  const [hover, setHover] = useState<{ hit: Hit; x: number; y: number } | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number; wires: Wire[] } | null>(null);
  const routes = useMemo(
    () => new Map(wires.map((wire) => [wire.key, routeOf(wire, plan)])),
    [wires, plan],
  );

  const locate = (event: MouseEvent) => {
    const svg = drawing.current?.getBoundingClientRect();
    const frame = scroller.current?.getBoundingClientRect();
    if (!svg?.width || !frame) {
      return null;
    }
    const ratio = svg.width / plan.width;
    return {
      ratio,
      point: [(event.clientX - svg.left) / ratio, (event.clientY - svg.top) / ratio] as Point,
      x: Math.max(0, Math.min(event.clientX - frame.left, frame.width - 300)),
      y: event.clientY - frame.top,
    };
  };
  const chooseWire = (wire: Wire) => {
    const spot = plan.ports.get(wire.a);
    setPicker(null);
    onChoose({ device: spot?.device.id ?? null, port: wire.a });
  };
  const onClick = (event: MouseEvent) => {
    const at = locate(event);
    if (!at) {
      return;
    }
    setHover(null);
    setPicker(null);
    const room = signAt(event);
    if (room) {
      onRoom(room);
      return;
    }
    const hit = hitAt(plan, routes, at.point, at.ratio, touch.current);
    const found = hit.wires.flatMap((key) => wires.find((wire) => wire.key === key) ?? []);
    const [only, ...others] = found;
    if (only && others.length > 0) {
      setPicker({ x: at.x, y: at.y, wires: found });
    } else if (only) {
      chooseWire(only);
    } else if (hit.port !== undefined) {
      onChoose({ device: plan.ports.get(hit.port)?.device.id ?? null, port: hit.port });
    } else {
      onChoose({ device: hit.device ?? null, port: null });
    }
  };
  const onMove = (event: PointerEvent) => {
    const at =
      event.pointerType === "mouse" && event.buttons === 0 && !picker && !signAt(event)
        ? locate(event)
        : null;
    const hit = at && hitAt(plan, routes, at.point, at.ratio, false);
    setHover(at && hit ? { hit, x: at.x, y: at.y } : null);
  };

  const near = useMemo(
    () => (trace?.wires.size ? devicesOn(plan, trace, choice.device) : null),
    [plan, trace, choice.device],
  );
  const over = hover?.hit;
  const overWire = wires.find((wire) => wire.key === over?.wires[0]);
  const overStart = over?.port ?? overWire?.a;
  const overTrace = overStart === undefined ? null : traceOf(wires, [overStart]);
  const overText = over && hoverText(plan, over, overWire, !overTrace?.wires.size);

  return (
    <div
      className="cable-stage"
      onKeyDown={(event) => {
        if (event.key === "Escape" && picker) {
          // Erst die Liste schließen, die Auswahl bleibt
          event.stopPropagation();
          setPicker(null);
          scroller.current?.focus({ preventScroll: true });
        }
      }}
    >
      <div
        ref={scroller}
        className="cable-scroll"
        // Mit der Tastatur zur Seite schieben (WCAG 2.1.1)
        tabIndex={0}
        role="region"
        aria-label="Zeichnung der Racks mit Kabeln"
        onScroll={() => setPicker(null)}
      >
        <svg
          ref={drawing}
          role="img"
          aria-label="Racks nebeneinander mit ihren Kabeln. Dieselben Wege findest du über die Auswahl „Gerät“."
          viewBox={`0 0 ${plan.width} ${plan.height}`}
          style={{ width: plan.width * scale, "--massstab": scale } as CSSProperties}
          data-klein={isSmall(scale) || undefined}
          data-zeigt={overText ? "" : undefined}
          onPointerDown={(event) => {
            touch.current = event.pointerType === "touch";
          }}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={onClick}
        >
          <Devices
            plan={plan}
            near={near}
            selected={choice.device ?? plan.ports.get(choice.port ?? 0)?.device.id ?? null}
            port={choice.port}
          />
          <PaleWires plan={plan} wires={wires} routes={routes} quiet={near !== null} />
          <Names plan={plan} near={near} scale={scale} />
          {trace && <BrightWires plan={plan} wires={wires} routes={routes} trace={trace} />}
          {overTrace && <BrightWires plan={plan} wires={wires} routes={routes} trace={overTrace} />}
          <Rooms plan={plan} scale={scale} />
        </svg>
      </div>
      <div className="cable-foot">
        <p className="small">
          Darüberfahren zeigt einen Weg, ein Klick hält ihn fest, Esc hebt ihn auf. Mit gedrückter
          Maustaste verschieben, mit Strg und Mausrad oder zwei Finger zoomen. Gestrichelt: Der
          Anschluss sitzt auf der anderen Seite des Racks.
        </p>
        <div className="actions">
          <button
            type="button"
            className="chip chip-filter"
            aria-pressed={all}
            disabled={fits && all}
            onClick={toggleAll}
          >
            Alles zeigen
          </button>
          <IconButton
            icon="minus"
            label="Verkleinern"
            disabled={all}
            onClick={() => zoomBy(1 / 1.3)}
          />
          <IconButton icon="plus" label="Vergrößern" onClick={() => zoomBy(1.3)} />
        </div>
      </div>
      {hover && overText && (
        <span
          className="cable-tip"
          aria-hidden="true"
          style={{ left: hover.x + 14, top: hover.y + 18 }}
        >
          {overText}
        </span>
      )}
      {picker && (
        <WirePicker
          key={`${picker.x}-${picker.y}`}
          at={picker}
          wires={picker.wires}
          plan={plan}
          onPick={chooseWire}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
