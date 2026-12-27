import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { errorText } from "../../api";
import { Field } from "../../components/Field";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { navigate } from "../../router";
import {
  devicePath,
  fetchWiring,
  PORT_KINDS,
  roomPath,
  type FROM_LOCATIONS,
  type RoomData,
  type Side,
  type WayStop,
  type Wiring,
} from "./api";
import {
  croppedTo,
  deviceAt,
  planOf,
  portAt,
  routeOf,
  traceOf,
  wiresAt,
  wiresOf,
  type Plan,
  type Point,
  type Section,
  type Trace,
  type Wire,
} from "./cableLayout";
import { artOf, BrightWires, Devices, PaleWires, Rooms } from "./CablePlan";
import { useTargets, type Targets } from "./cableTargets";
import { portTitle, roomLabel } from "./parts";
import { WayPanel } from "./WayPanel";

export interface Choice {
  device: number | null;
  port: number | null;
}

const NONE: Choice = { device: null, port: null };
/** So weit daneben (in Pixeln am Bildschirm) trifft man ein Kabel noch */
const REACH = { mouse: 5, touch: 14 };
/** Erst ab dieser Breite trifft ein Finger einen einzelnen Anschluss, sonst wählt er das Gerät */
const FINGER = 20;
const SCALE = { min: 0.4, max: 3 };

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

function useWiring(room: number, round: number) {
  const [wiring, setWiring] = useState<Wiring | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchWiring(room).then(
      (result) => {
        if (active) {
          setWiring(result);
          setProblem(null);
        }
      },
      (reason: unknown) =>
        active && setProblem(errorText(reason, "Die Kabel konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [room, round]);
  return { wiring, problem };
}

/** Esc hebt die Auswahl auf, außer in einem Dialog oder einer offenen Auswahlliste */
function useClearOnEscape(active: boolean, onChoose: (choice: Choice) => void) {
  const latest = useRef(onChoose);
  useEffect(() => {
    latest.current = onChoose;
  });
  useEffect(() => {
    if (!active) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      const busy =
        document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]') ??
        (event.target instanceof Element ? event.target.closest("select, input") : null);
      if (event.key === "Escape" && !event.defaultPrevented && !busy) {
        latest.current(NONE);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active]);
}

/** Text zu einem Kabel: Bezeichnung und beide Enden */
function wireText(wire: Wire, plan: Plan): string {
  const end = (id: number) => {
    const spot = plan.ports.get(id);
    return spot ? portTitle(spot.device.name, spot.port.name) : "";
  };
  return `${wire.name}: ${end(wire.a)} – ${end(wire.b) || wire.room?.name || ""}`;
}

/** Belegte Anschlüsse eines Geräts als Liste: derselbe Weg ohne Zeichnung, auch per Tastatur */
function DevicePorts({
  device,
  name,
  wiring,
  wires,
  plan,
  onPort,
}: {
  device: number;
  name: string;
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
    <section className="panel rack-section" aria-labelledby="kabel-geraet">
      <div className="rack-head">
        <h2 id="kabel-geraet" className="dns-wrap">
          Anschlüsse von {name}
        </h2>
        <Link to={devicePath(device)} className="button button-secondary">
          Gerät öffnen
        </Link>
      </div>
      <p>
        {used.length} von {own.length} Anschlüssen belegt.
      </p>
      <ul className="cable-ports">
        {used.map(({ port, here }) => (
          <li key={port.id}>
            <button
              type="button"
              className="button button-secondary cable-pick"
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

/** Sagt über der Zeichnung, was gewählt ist; dieselbe Höhe auch ohne Auswahl. */
function Summary({
  targets,
  choice,
  deviceName,
  from,
  onClear,
}: {
  targets: Targets | null;
  choice: Choice;
  deviceName: string | undefined;
  from?: typeof FROM_LOCATIONS;
  onClear: () => void;
}) {
  const stops = targets?.way.stops ?? [];
  const first = stops[0];
  const last = stops.at(-1);
  let text =
    "Wähl einen Anschluss, ein Kabel oder ein Gerät, dann leuchtet nur dieser Weg. Gestrichelt: Der Anschluss sitzt auf der anderen Seite des Racks.";
  if (choice.port !== null) {
    text = !first
      ? "Der Weg wird geladen …"
      : last && last !== first
        ? `Weg von ${portTitle(first.device, first.port)} bis ${portTitle(last.device, last.port)}`
        : `${portTitle(first.device, first.port)}: Hier steckt kein Kabel.`;
  } else if (deviceName) {
    text = `Alle Kabel von ${deviceName}. Die Anschlüsse stehen unter der Zeichnung.`;
  }
  return (
    <div className="cable-summary">
      <p role="status">
        {text}
        {targets?.incomplete && " Das Ziel in einem anderen Raum konnte nicht geladen werden."}
      </p>
      {(choice.port !== null || choice.device !== null) && (
        <div className="actions">
          {targets?.sections.map(({ room }) => (
            <Link
              key={room.id}
              to={roomPath(room.id, {
                from,
                cables: { port: portIn(stops, room.id) ?? targets.port },
              })}
              className="button button-secondary"
            >
              {roomLabel(room)} öffnen
            </Link>
          ))}
          <button type="button" className="button button-ghost" onClick={onClear}>
            Auswahl aufheben
          </button>
        </div>
      )}
    </div>
  );
}

const portIn = (stops: readonly WayStop[], room: number) =>
  stops.find((stop) => stop.room?.id === room)?.port_id;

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

/**
 * Maßstab der Zeichnung: möglichst alle Racks, solange die Namen lesbar bleiben; mit einem Ziel in
 * einem anderen Raum kleiner, bis Anfang und Ziel zusammen zu sehen sind. Darauf wirkt das Zoomen.
 */
function useScale(scroller: RefObject<HTMLDivElement | null>, plan: Plan, port: number | null) {
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, [scroller]);

  const divider = plan.dividers.find(({ below }) => !below);
  const start = divider && port !== null ? plan.ports.get(port)?.rack.x : undefined;
  const left = start === undefined ? null : Math.max(0, start - 76);
  let scale = width === 0 ? 1 : Math.min(1, Math.max(0.7, width / (divider?.x ?? plan.width)));
  if (left !== null && width > 0) {
    scale = Math.min(scale, Math.max(0.5, width / (plan.width - left)));
  }
  scale = Math.min(SCALE.max, Math.max(SCALE.min, scale * zoom));

  // Zum Anfang des Wegs schieben, sobald ein Ziel dazukommt
  useEffect(() => {
    const box = scroller.current;
    if (box && left !== null) {
      box.scrollTo?.({ left: left * (box.scrollWidth / plan.width) });
    }
  }, [scroller, left, plan.width, port]);
  const resize = (factor: number) =>
    setZoom((current) => Math.min(4, Math.max(0.5, current * factor)));
  return [scale, resize] as const;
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
function roomAt(plan: Plan, [px, py]: Point): number | null {
  const exit = plan.exits.find(({ x, y }) => px >= x && px <= x + 160 && Math.abs(py - y) <= 14);
  const divider = plan.dividers.find(
    ({ x, y, below }) =>
      px >= x && px <= x + 340 && py >= (below ? y + 10 : 0) && py <= (below ? y + 38 : 22),
  );
  return exit?.id ?? divider?.room.id ?? null;
}

/** Zeichnung mit allem, was man darin tun kann: darüberfahren, wählen, vergrößern. */
function Stage({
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
  const [scale, resize] = useScale(scroller, plan, choice.port);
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
    const room = roomAt(plan, at.point);
    if (room !== null) {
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
    const at = event.pointerType === "mouse" && !picker ? locate(event) : null;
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
          style={{ width: plan.width * scale }}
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
            trace={trace}
            selected={choice.device ?? plan.ports.get(choice.port ?? 0)?.device.id ?? null}
            port={choice.port}
          />
          <PaleWires plan={plan} wires={wires} routes={routes} quiet={trace !== null} />
          {trace && <BrightWires plan={plan} wires={wires} routes={routes} trace={trace} />}
          {overTrace && <BrightWires plan={plan} wires={wires} routes={routes} trace={overTrace} />}
          <Rooms plan={plan} />
        </svg>
      </div>
      <div className="plan-zoom">
        <IconButton icon="plus" label="Vergrößern" onClick={() => resize(1.25)} />
        <IconButton icon="minus" label="Verkleinern" onClick={() => resize(0.8)} />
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

/** Was gezeichnet wird: Kabel, Lage und der gewählte Weg, jeweils nur bei Änderung neu */
function useDrawing(
  data: RoomData,
  wiring: Wiring | null,
  targets: Targets | null,
  side: Side,
  choice: Choice,
) {
  const phone = useMediaQuery(PHONE_QUERY);
  const own = useMemo(() => (wiring ? wiresOf(wiring) : []), [wiring]);
  const all = useMemo(() => {
    const known = new Set(own.map((wire) => wire.key));
    // Eine Strecke steht in beiden Räumen; einmal zeichnen genügt
    const extra = (targets?.wires ?? []).filter(
      (wire) => !known.has(wire.key) && known.add(wire.key),
    );
    return [...own, ...extra];
  }, [own, targets]);
  const plan = useMemo(() => {
    const ports = wiring?.ports ?? [];
    const here: Section = { room: data.room, racks: data.racks, ports };
    const stops = targets?.way.stops ?? [];
    const far = targets?.sections ?? [];
    const onWay = new Set(stops.map((stop) => stop.device_id));
    const sections =
      phone && far.length > 0
        ? [here, ...far].map((section) => croppedTo(section, onWay))
        : [here, ...far];
    const known = new Set(ports.map((port) => port.id));
    const leaving = stops.filter((stop) => known.has(stop.port_id)).at(-1);
    const column = (sections[0]?.racks ?? []).findIndex((view) =>
      view.devices.some((device) => device.id === leaving?.device_id),
    );
    // Steht das Ziel daneben, braucht es keine Schilder zu anderen Räumen
    const exits = far.length > 0 && !targets?.incomplete ? [] : own;
    return planOf(sections, exits, side, phone, Math.max(0, column));
  }, [data, wiring, own, targets, side, phone]);
  const trace = useMemo(() => {
    const starts =
      choice.port !== null
        ? [choice.port]
        : (wiring?.ports ?? [])
            .filter((port) => port.device_id === choice.device)
            .map((port) => port.id);
    return choice.port === null && choice.device === null ? null : traceOf(all, starts);
  }, [choice.port, choice.device, wiring, all]);
  return { own, all, plan, trace };
}

/**
 * Raum › Kabel: Racks nebeneinander mit allen Kabeln. Ein gewählter Anschluss, ein Kabel oder ein
 * Gerät hebt seine Wege hervor; führt ein Weg in einen anderen Raum, steht hinter einem Trenner
 * das Rack dort. Alles in der Zeichnung geht auch über „Gerät“ und die Liste darunter.
 */
export function CableView({
  data,
  side,
  choice,
  round,
  from,
  onChoose,
  onChanged,
}: {
  data: RoomData;
  side: Side;
  choice: Choice;
  round: number;
  from?: typeof FROM_LOCATIONS;
  onChoose: (choice: Choice) => void;
  onChanged: (message: string) => void;
}) {
  const { wiring, problem } = useWiring(data.room.id, round);
  const targets = useTargets(data.room.id, choice.port, round);
  const [off, setOff] = useState<readonly string[]>([]);
  const view = useRef<HTMLElement>(null);
  useClearOnEscape(choice.port !== null || choice.device !== null, onChoose);

  const { own, all, plan, trace } = useDrawing(data, wiring, targets, side, choice);
  // Ein gewählter Weg bleibt ganz, auch wenn seine Art ausgeblendet ist
  const shown = useMemo(
    () => all.filter((wire) => !off.includes(artOf(wire.kind)) || trace?.wires.has(wire.key)),
    [all, off, trace],
  );

  if (problem || !wiring) {
    return problem ? (
      <p role="alert" className="panel panel-empty">
        {problem}
      </p>
    ) : (
      <p role="status">Wird geladen …</p>
    );
  }

  const arts = [...new Set(own.map((wire) => artOf(wire.kind)))];
  const devices = data.racks.flatMap((view) => view.devices);
  // Über einen Link kommt oft nur der Anschluss mit
  const onPort = wiring.ports.find((port) => port.id === choice.port)?.device_id;
  const chosen = devices.find((device) => device.id === (choice.device ?? onPort));
  return (
    <>
      <div className="cable-tools">
        <Field label="Gerät">
          {(control) => (
            <select
              {...control}
              value={chosen ? String(chosen.id) : ""}
              onChange={(event) =>
                onChoose({ device: Number(event.target.value) || null, port: null })
              }
            >
              <option value="">keins gewählt</option>
              {data.racks.map(({ rack, devices: inside }) => (
                <optgroup key={rack.id} label={`Rack ${rack.name}`}>
                  {inside.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </Field>
        {arts.length > 1 && (
          <div className="field">
            <span className="field-info-head">
              <span className="field-label" id="kabel-arten">
                Kabel zeigen
              </span>
              <InfoTip term="racks.kabelverlauf" />
            </span>
            <div className="chips" role="group" aria-labelledby="kabel-arten">
              {arts.map((art) => (
                <button
                  key={art}
                  type="button"
                  className="chip chip-filter cable-art"
                  data-art={art}
                  aria-pressed={!off.includes(art)}
                  onClick={() =>
                    setOff(off.includes(art) ? off.filter((entry) => entry !== art) : [...off, art])
                  }
                >
                  {PORT_KINDS[art] ?? "eigene Arten"}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <section ref={view} className="panel cable-view" aria-label="Kabel im Raum">
        <Summary
          targets={targets}
          choice={choice}
          deviceName={chosen?.name}
          from={from}
          onClear={() => onChoose(NONE)}
        />
        <Stage
          plan={plan}
          wires={shown}
          trace={trace}
          choice={choice}
          onChoose={onChoose}
          onRoom={(room) => {
            const port = portIn(targets?.way.stops ?? [], room);
            navigate(roomPath(room, { from, cables: port ? { port } : true }));
          }}
        />
      </section>
      {choice.port !== null && (
        <WayPanel
          key={choice.port}
          portId={choice.port}
          round={round}
          quiet
          stopPath={(stop) =>
            stop.room
              ? roomPath(stop.room.id, { from, cables: { port: stop.port_id } })
              : devicePath(stop.device_id, stop.port_id)
          }
          onClose={() => onChoose(NONE)}
          onChanged={onChanged}
        />
      )}
      {choice.port === null && chosen && (
        <DevicePorts
          device={chosen.id}
          name={chosen.name}
          wiring={wiring}
          wires={own}
          plan={plan}
          onPort={(port) => {
            onChoose({ device: chosen.id, port });
            view.current?.scrollIntoView?.({ block: "start" });
          }}
        />
      )}
    </>
  );
}
