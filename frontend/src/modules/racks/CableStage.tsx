import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { useMediaQuery } from "../../components/FilterBar";
import { IconButton } from "../../components/IconButton";
import {
  cassetteAt,
  deviceAt,
  portAt,
  routeOf,
  SLOT_WIDTH,
  traceOf,
  wiresAt,
  type Plan,
  type Point,
  type Trace,
  type Wire,
} from "./cableLayout";
import { NamesToggle } from "./RackLabels";
import { BrightWires, Devices, isSmall, Names, PaleWires, Rooms } from "./CablePlan";
import { useCamera, type Area } from "./cableCamera";
import { useGestures } from "./cableGestures";
import { spokenSeat } from "./cassettes";
import { PORT_KINDS } from "./api";
import { artLook, artOf, fiberText } from "./fiber";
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
  /** Freie Kassette, für den Text am Zeiger */
  cassette?: string;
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
  const seat = cassetteAt(plan, point);
  if (seat && (!touch || SLOT_WIDTH * scale >= FINGER)) {
    const { cassette, device } = seat;
    const key = `k${cassette.cable_id}`;
    if (routes.has(key)) {
      return { wires: [key] };
    }
    return { device: device.id, cassette: spokenSeat(device.name, cassette), wires: [] };
  }
  const device = deviceAt(plan, point)?.device.id;
  if (touch && device !== undefined) {
    return { device, wires: [] };
  }
  const wires = wiresAt(routes, point, (touch ? REACH.touch : REACH.mouse) / scale);
  return wires.length > 0 ? { wires } : { device, wires };
}

/** Text zu einem Kabel: Bezeichnung, Art und beide Enden; die Farbe sagt nichts allein */
function wireText(wire: Wire, plan: Plan): string {
  const end = (id: number) => {
    const spot = plan.ports.get(id);
    return spot ? portTitle(spot.device.name, spot.port.name) : "";
  };
  const kind =
    fiberText(wire.fiber) ||
    (Object.hasOwn(PORT_KINDS, wire.kind) ? PORT_KINDS[wire.kind] : wire.kind);
  return `${wire.name}${kind && ` (${kind})`}: ${end(wire.a)} – ${end(wire.b) || wire.to || wire.room?.name || ""}`;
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
              {...artLook(artOf(wire.kind, wire.fiber))}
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
  return hit.cassette ?? plan.devices.find(({ device }) => device.id === hit.device)?.device.name;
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
  return new Set([...found, ...trace.frames, ...(selected === null ? [] : [selected])]);
}

/** Wo der gewählte Weg in der Zeichnung liegt: seine Geräte in voller Breite und alle Kabel */
function areaOf(
  plan: Plan,
  devices: ReadonlySet<number>,
  routes: ReadonlyMap<string, readonly Point[]>,
  wires: ReadonlySet<string>,
): Area | null {
  const points = [
    ...plan.devices
      .filter(({ device }) => devices.has(device.id))
      .flatMap(({ x, y, w, h }): Point[] => [
        [x - 28, y - 14],
        [x + w + 12, y + h + 10],
      ]),
    ...[...wires].flatMap((key) => routes.get(key) ?? []),
  ];
  if (points.length === 0) {
    return null;
  }
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

/** Zeichnung mit allem, was man darin tun kann: darüberfahren, wählen, verschieben, zoomen. */
export function CableStage({
  plan,
  wires,
  trace,
  choice,
  full,
  onChoose,
  onRoom,
  onFull,
}: {
  plan: Plan;
  /** gezeigte Kabel, ohne die ausgeblendeten Arten */
  wires: readonly Wire[];
  trace: Trace | null;
  choice: Choice;
  onChoose: (choice: Choice) => void;
  onRoom: (room: number) => void;
  /** füllt das ganze Fenster */
  full: boolean;
  onFull: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const drawing = useRef<SVGSVGElement>(null);
  const touch = useRef(false);
  const touchOnly = useMediaQuery("(pointer: coarse)");
  const [hover, setHover] = useState<{ hit: Hit; x: number; y: number } | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number; wires: Wire[] } | null>(null);
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) {
      return;
    }
    const timer = window.setTimeout(() => setHint(false), 1600);
    return () => window.clearTimeout(timer);
  }, [hint]);
  const routes = useMemo(
    () => new Map(wires.map((wire) => [wire.key, routeOf(wire, plan)])),
    [wires, plan],
  );

  const near = useMemo(
    () => (trace?.wires.size ? devicesOn(plan, trace, choice.device) : null),
    [plan, trace, choice.device],
  );
  const area = useMemo(() => {
    const start = choice.device ?? plan.ports.get(choice.port ?? 0)?.device.id;
    const devices = near ?? new Set(start === undefined ? [] : [start]);
    return areaOf(plan, devices, routes, trace?.wires ?? new Set());
  }, [plan, near, routes, trace, choice]);
  // Kommt das Ziel in einem anderen Raum dazu, fährt die Ansicht noch einmal
  const focus =
    choice.port === null && choice.device === null
      ? null
      : [choice.device, choice.port, plan.dividers.length].join("-");
  const { view, camera } = useCamera(scroller, drawing, plan, focus, area);
  const { scale } = view;
  const onKeyDown = useGestures(scroller, camera, full, {
    onStart: () => {
      setHover(null);
      setPicker(null);
      setHint(false);
    },
    onLocked: () => setHint(true),
  });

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
        data-voll={full || undefined}
        // Mit der Tastatur verschieben und zoomen (WCAG 2.1.1)
        tabIndex={0}
        role="region"
        aria-label="Zeichnung der Racks mit Kabeln"
        onKeyDown={onKeyDown}
      >
        <svg
          ref={drawing}
          role="img"
          aria-label="Racks nebeneinander mit ihren Kabeln. Dieselben Wege findest du über die Auswahl „Gerät“."
          viewBox={`0 0 ${plan.width} ${plan.height}`}
          style={{ "--massstab": scale } as CSSProperties}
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
          {trace && <BrightWires plan={plan} wires={wires} routes={routes} trace={trace} />}
          {overTrace && <BrightWires plan={plan} wires={wires} routes={routes} trace={overTrace} />}
          <Names plan={plan} near={near} scale={scale} />
          <Rooms plan={plan} scale={scale} />
        </svg>
      </div>
      <div className="cable-foot">
        <p className="small">
          {touchOnly
            ? "Antippen zeigt einen Weg. Zwei Finger verschieben und zoomen, im Vollbild verschiebt auch einer."
            : "Klick auf einen Anschluss oder ein Kabel zeigt den Weg, Esc hebt ihn auf. Ziehen verschiebt, das Mausrad zoomt nach einem Klick in die Zeichnung."}{" "}
          Gestrichelt: Der Anschluss sitzt auf der anderen Seite des Racks.
        </p>
        <div className="actions">
          <NamesToggle />
          <button
            type="button"
            className="chip chip-filter"
            aria-pressed={view.all}
            onClick={() => camera()?.showAll()}
          >
            Alles zeigen
          </button>
          <button type="button" className="chip chip-filter" aria-pressed={full} onClick={onFull}>
            Vollbild
          </button>
          <div className="cable-zoom">
            <IconButton
              icon="minus"
              label="Verkleinern"
              disabled={view.least}
              onClick={() => camera()?.zoomBy(1 / 1.4, undefined, true)}
            />
            <IconButton
              icon="plus"
              label="Vergrößern"
              disabled={view.most}
              onClick={() => camera()?.zoomBy(1.4, undefined, true)}
            />
          </div>
        </div>
      </div>
      {hint && (
        <span className="cable-hint" aria-hidden="true">
          Erst in die Zeichnung klicken, dann zoomt das Mausrad
        </span>
      )}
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
