import { isTech } from "../inventory/roomKinds";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { IconButton } from "../../components/IconButton";
import { useCamera } from "./cableCamera";
import { useGestures } from "./cableGestures";
import { useFullScreen } from "./fullScreen";
import {
  exitName,
  exitsOf,
  isMerged,
  kindText,
  membersIn,
  type HaMember,
  type Net,
  type NetRoom,
  type NetTunnel,
  type NetUnit,
  wayName,
} from "./topology";
import {
  areaOf,
  drawingOf,
  fittedName,
  gateWay,
  haWay,
  houseName,
  hubsOf,
  isRow,
  laneOf,
  neighborOf,
  roomArea,
  rounded,
  shortName,
  tunnelWay,
  wayOf,
  LOOSE,
  NODE,
  type Box,
  type NetDrawing,
  type Point,
} from "./topologyLayout";
import { marksOf, type Marks, type Tone } from "./topologyMarks";
import type { Places } from "./topologyMoves";

/** Darunter ist die übliche Schrift nicht mehr zu lesen: größere Namen, dafür ohne Anschlüsse */
const SMALL = 0.62;
/** Platz, den die Karte einnimmt, in Pixeln */
const CARD = { w: 410, h: 390 };
/** So weit (Pixel) bewegt sich die Maus auch bei einem Klick */
const STILL = 4;
/** Umschalt und Pfeiltaste verschieben ein Gerät um so viel */
const KEY_MOVE = 24;
const ARROWS: Partial<Record<string, Point>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

type WayOf = Pick<NetTunnel, "way" | "way_name">;
/** Tunnel über eine eigene Leitung haben eine eigene Farbe und ein eigenes Strichmuster */
const tunnelTone = ({ way }: WayOf) => (way === "eigen" ? "vpn-eigen" : "vpn");
const tunnelText = (tunnel: WayOf) => {
  const name = wayName(tunnel);
  return name ? `VPN über ${name}` : "VPN-Tunnel";
};
/** Für die Legende: je Weg ein Eintrag. Heißen die Leitungen verschieden, steht dort kein Name. */
const tunnelKinds = (tunnels: readonly NetTunnel[]): WayOf[] =>
  (["eigen", "internet", ""] as const).flatMap((way) => {
    const names = new Set(tunnels.filter((one) => one.way === way).map((one) => one.way_name));
    const [only = ""] = names;
    return names.size > 0 ? [{ way, way_name: names.size === 1 ? only : "" }] : [];
  });

function Links({ net, drawing, marks }: { net: Net; drawing: NetDrawing; marks: Marks }) {
  const lanes = hubsOf(net.data.tunnels);
  // Leitung unter der Maus: Sie bleibt kräftig, die übrigen treten zurück
  const [over, setOver] = useState<string | null>(null);
  const nameOf = (id: number) => net.units.get(id)?.name ?? "";
  const rows = [
    ...net.data.links.map((link) => {
      const lane = laneOf(drawing, link);
      return {
        key: `leitung-${link.id}`,
        name: `${nameOf(link.a)} – ${nameOf(link.b)}`,
        d: wayOf(drawing, link),
        tone: marks.link(link),
        farbe: lane === null ? undefined : String(lane),
        stand: link.status as string | undefined,
        reihe: isRow(drawing, link),
      };
    }),
    ...(drawing.internet
      ? [...drawing.boxes.values()].flatMap((box) =>
          exitsOf(box.unit).map((exit, index) => ({
            key: `internet-${box.unit.id}-${index}`,
            name: `${box.unit.name} – Internet${exit ? ` über ${exitName(exit)}` : " (angenommen)"}`,
            d: gateWay(drawing, box, index),
            tone: marks.gate(box.unit),
            farbe: "internet",
            stand: exit ? undefined : "angenommen",
            reihe: false,
          })),
        )
      : []),
    ...net.data.tunnels.map((tunnel) => ({
      key: `vpn-${tunnel.a}-${tunnel.b}-${tunnel.way}`,
      name: `${tunnelText(tunnel)}: ${nameOf(tunnel.a)} – ${nameOf(tunnel.b)}`,
      d: tunnelWay(drawing, tunnel, lanes.get(tunnel) ?? 0),
      tone: marks.tunnel(tunnel),
      farbe: tunnelTone(tunnel),
      stand: tunnelTone(tunnel) as string | undefined,
      reihe: false,
    })),
  ];
  const pairs = net.pairs.flatMap((pair) => {
    const way = haWay(drawing, pair);
    return way ? [{ key: `ha-${pair.a}-${pair.b}`, d: way.d, tone: marks.ha(pair) }] : [];
  });
  const draw = (tone: Tone) =>
    rows
      .filter((row) => row.tone === tone)
      .map(({ key, d, farbe, stand, reihe }) => (
        <path
          key={key}
          d={rounded(d)}
          className="topo-link"
          data-farbe={farbe}
          data-stand={stand}
          data-reihe={reihe || undefined}
          data-ton={tone || undefined}
        />
      ));
  const here = rows.find(({ key }) => key === over);
  return (
    <g className="topo-wires" data-zeigt={here !== undefined || undefined}>
      <g className="topo-lines">
        {/* Zusammen blass: Einzeln würden übereinanderliegende Leitungen wieder kräftig */}
        <g className="topo-pale">{draw("blass")}</g>
        {draw("")}
        {draw("aus")}
        {draw("weg")}
        {/* Doppelte Linie: kein Kabel, sondern dass beide zusammengehören */}
        {pairs.map(({ key, d, tone }) => (
          <g key={key} className="topo-ha" data-ton={tone || undefined}>
            <path d={rounded(d)} />
            <path d={rounded(d)} />
          </g>
        ))}
      </g>
      {here && (
        <path
          d={rounded(here.d)}
          className="topo-link topo-over"
          data-farbe={here.farbe}
          data-stand={here.stand}
        />
      )}
      {/* Breiter als die Linie, damit die Maus sie trifft */}
      {rows.map(({ key, d, name }) => (
        <path
          key={key}
          d={d}
          className="topo-reach"
          onPointerEnter={() => setOver(key)}
          onPointerLeave={() => setOver(null)}
        >
          <title>{name}</title>
        </path>
      ))}
    </g>
  );
}

const activeText = ({ ha }: NetUnit) => {
  const active = ha?.members.find((member) => member.active);
  return active && `aktiv ist ${active.name}`;
};

const Wall = ({ x, y }: { x: number; y: number }) => (
  <path
    className="topo-wall"
    transform={`translate(${x} ${y})`}
    d="M0 0h24v24h-24zM0 8h24M0 16h24M8 0v8M16 0v8M4 8v8M12 8v8M20 8v8M8 16v8M16 16v8"
  />
);

/** Angedeutete Anschlüsse, damit ein Switch als Switch zu erkennen ist */
const Ports = ({ x, y, count }: { x: number; y: number; count: number }) => (
  <path className="topo-ports" d={`M${x} ${y}h${count * 6}`} strokeDasharray="4 2" />
);

/** Schild „HA“ zwischen zwei Mitgliedern, über den Kästchen */
const HaSigns = ({ net, drawing, marks }: { net: Net; drawing: NetDrawing; marks: Marks }) =>
  net.pairs.map((pair) => {
    const way = haWay(drawing, pair);
    return (
      way && (
        <g
          key={`${pair.a}-${pair.b}`}
          className="topo-ha-sign"
          data-ton={marks.ha(pair) || undefined}
          transform={`translate(${way.label[0]} ${way.label[1]})`}
        >
          <rect x={-17} y={-10} width={34} height={20} rx={10} />
          <text y={5} textAnchor="middle">
            HA
          </text>
        </g>
      )
    );
  });

/** Was unter dem Namen einer Firewall steht; ganze Wörter passen nicht in das Kästchen */
function wallText(unit: NetUnit): string {
  if (!unit.ha) {
    return kindText(unit);
  }
  const { members } = unit.ha;
  const active = members.find(({ unit_id }) => unit_id === unit.id)?.active;
  return active ? "HA, aktiv" : members.some((member) => member.active) ? "HA, wartet" : "HA";
}

/** Zwei Zeilen im gemeinsamen Kästchen; bei mehr als zwei Mitgliedern das aktive und die Zahl */
function haLines(unit: NetUnit): { text: string; member?: HaMember }[] {
  const members = membersIn(unit);
  const named = (member: HaMember) => ({ text: fittedName(member.name, NODE.w - 76, 17), member });
  if (members.length <= 2) {
    return members.map(named);
  }
  const first = members.find(({ active }) => active) ?? members[0]!;
  return [named(first), { text: `+ ${members.length - 1} weitere` }];
}

/** Ein HA-Verbund in einem Raum: beide Mitglieder in einem Kästchen, das aktive ausgefüllt */
function HaFace({ unit, left }: { unit: NetUnit; left: number }) {
  const known = membersIn(unit).some(({ active }) => active);
  return (
    <>
      <Wall x={left + 11} y={-21} />
      {haLines(unit).map(({ text, member }, index) => (
        <g key={index} transform={`translate(${left + 45} ${index === 0 ? -5 : 17})`}>
          {known && member && (
            <circle
              className="topo-dot"
              data-an={member.active || undefined}
              cx={5}
              cy={-5}
              r={4}
            />
          )}
          <text x={known && member ? 15 : 0}>{text}</text>{" "}
        </g>
      ))}
      <text x={left + 23} y={20} textAnchor="middle" className="topo-kind">
        HA
      </text>
    </>
  );
}

/** Name im Kästchen; verkleinert ist die Schrift größer, dann passt weniger hinein */
const nameIn = (unit: NetUnit, small: boolean) =>
  isMerged(unit)
    ? small
      ? "HA-Verbund"
      : haLines(unit)
          .map(({ text }) => text)
          .join(" ")
    : unit.kind === "switch"
      ? fittedName(unit.name, NODE.w - 20, small ? 22 : unit.core ? 18 : 17)
      : fittedName(unit.name, NODE.w - (small ? 45 : 54), small ? 22 : 18);

function Face({ box: { unit, w, h }, small }: { box: Box; small: boolean }) {
  const [left, top] = [-w / 2, -h / 2];
  const plug = unit.kind === "switch";
  const big = !plug || unit.core;
  const at = left + (small ? (plug ? 9 : 39) : plug ? 12 : 46);
  return (
    <>
      {unit.members > 0 && (
        <rect className="topo-behind" x={left + 5} y={top - 5} width={w} height={h} rx={8} />
      )}
      <rect className="topo-box" x={left} y={top} width={w} height={h} rx={8} />
      {isMerged(unit) && !small ? (
        <HaFace unit={unit} left={left} />
      ) : (
        <>
          {!plug && <Wall x={left + (small ? 8 : 12)} y={-12} />}
          <text x={at} y={small ? 8 : -2} className={big ? "topo-big" : undefined}>
            {nameIn(unit, small)}
          </text>
          {!small && plug && <Ports x={at} y={h / 2 - 8} count={big ? 20 : 16} />}
          {/* Trennt Name und Art, sonst gälten sie für Vorleseprogramme als ein Wort */}
          {!small && !plug && " "}
          {!small && !plug && (
            <text x={at} y={17} className="topo-kind">
              {wallText(unit)}
            </text>
          )}
        </>
      )}
    </>
  );
}

/** Zieht Geräte mit der Maus; mit dem Finger verschiebt man die Fläche (topo-Karte: „Verschieben“) */
function useUnitDrag(
  svg: React.RefObject<SVGSVGElement | null>,
  ratioOf: () => number,
  {
    canMove,
    onStart,
    onMove,
    onDrop,
    onCancel,
  }: {
    canMove: (id: number) => boolean;
    onStart: () => void;
    onMove: (id: number, by: Point) => void;
    onDrop: (id: number, by: Point) => void;
    /** Esc oder inzwischen gesperrt: Das Gerät bleibt, wo es war */
    onCancel: () => void;
  },
) {
  const allowed = useEffectEvent(canMove);
  const start = useEffectEvent(onStart);
  const move = useEffectEvent(onMove);
  const drop = useEffectEvent(onDrop);
  const cancel = useEffectEvent(onCancel);
  const ratio = useEffectEvent(ratioOf);
  useLayoutEffect(() => {
    const box = svg.current;
    if (!box) {
      return;
    }
    let held: { id: number; x: number; y: number; by: Point | null; off: boolean } | null = null;
    const onDown = (event: PointerEvent) => {
      const id = Number(
        event.target instanceof Element &&
          event.target.closest("[data-geraet]")?.getAttribute("data-geraet"),
      );
      if (id && allowed(id) && event.pointerType === "mouse" && event.button === 0) {
        // Sonst zöge die Fläche mit
        event.stopPropagation();
        held = { id, x: event.clientX, y: event.clientY, by: null, off: false };
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!held || held.off) {
        return;
      }
      if (!allowed(held.id)) {
        held.off = true;
        cancel();
        return;
      }
      const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
      if (!held.by) {
        if (Math.hypot(dx, dy) <= STILL) {
          return;
        }
        start();
      }
      held.by = [dx / ratio(), dy / ratio()];
      move(held.id, held.by);
    };
    const onUp = () => {
      if (held?.by) {
        if (!held.off && allowed(held.id)) {
          drop(held.id, held.by);
        } else {
          cancel();
        }
        // Das Loslassen ist kein Klick auf das Gerät
        const stop = (event: Event) => event.stopPropagation();
        box.addEventListener("click", stop, { capture: true, once: true });
        window.setTimeout(() => box.removeEventListener("click", stop, { capture: true }));
      }
      held = null;
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && held?.by && !held.off) {
        // Esc bricht nur das Ziehen ab, Karte und „Anordnung ändern“ bleiben
        event.stopPropagation();
        event.preventDefault();
        held.off = true;
        cancel();
      }
    };
    box.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      box.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [svg]);
}

function Legend({ net, drawing }: { net: Net; drawing: NetDrawing }) {
  const has = (status: string) => net.data.links.some((link) => link.status === status);
  const row = net.data.units.some((unit) => net.inRow(unit));
  const exits = net.data.units.flatMap(exitsOf);
  return (
    <ul className="topo-legend">
      {drawing.leaders.slice(0, 3).map((unit, index) => (
        <li key={unit.id}>
          <i data-farbe={index} />
          an {unit.name}
        </li>
      ))}
      {row && (
        <li>
          <i /> in Reihe
        </li>
      )}
      {exits.some((exit) => exit !== null) && (
        <li>
          <i data-farbe="internet" /> Internet
        </li>
      )}
      {exits.includes(null) && (
        <li>
          <i data-farbe="internet" data-stand="angenommen" /> Internet (angenommen)
        </li>
      )}
      {tunnelKinds(net.data.tunnels).map((tunnel) => (
        <li key={tunnel.way}>
          <i data-farbe={tunnelTone(tunnel)} data-stand={tunnelTone(tunnel)} /> {tunnelText(tunnel)}
        </li>
      ))}
      {net.pairs.length > 0 && (
        <li>
          <i data-stand="ha" /> HA-Verbund
        </li>
      )}
      {has("unbestaetigt") && (
        <li>
          <i data-stand="unbestaetigt" /> nicht bestätigt
        </li>
      )}
      {has("anders") && (
        <li>
          <i data-stand="anders" /> anders als eingetragen
        </li>
      )}
      {net.data.units.some((unit) => unit.room && !isTech(unit.room.kind)) && (
        <li>
          <i data-stand="ohne-rack" /> Raum ohne Rack
        </li>
      )}
    </ul>
  );
}

/**
 * Netzplan: jedes Gerät einzeln auf einer freien Fläche, Leitungen dazwischen.
 * Bleibt trotz der Länge zusammen: Kamera, Ziehen, Tastatur und Auswahl teilen denselben Stand.
 */
export function TopologyPlan({
  net,
  selected,
  room,
  vlan,
  onSelect,
  onRoom,
  places: { moves, movable, changed, moveBy, reset },
  onError,
  card,
}: {
  net: Net;
  selected: NetUnit | null;
  /** Raum, dessen Ausfall zu sehen ist */
  room: NetRoom | null;
  vlan: number | null;
  onSelect: (id: number | null) => void;
  onRoom: (id: number) => void;
  /** Wo die Geräte stehen, für alle gleich */
  places: Places;
  /** „Automatisch anordnen“ ging nicht */
  onError: (problem: unknown) => void;
  /** Karte über der Fläche; bekommt die Aktion „Verschieben“ */
  card: (move: ReactNode) => ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [full, setFull] = useFullScreen();
  const [hint, setHint] = useState(false);
  /** Gerät, dessen neuer Platz als Nächstes angeklickt wird */
  const [placing, setPlacing] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ id: number; by: Point } | null>(null);
  /** Geräte lassen sich nur nach „Anordnung ändern“ verschieben, sonst ist der Plan gesperrt */
  const [arranging, setArranging] = useState(false);
  const mayMove = (id: number) => arranging && movable.has(id);
  const [ask, confirmDialog] = useConfirm();
  const touchOnly = useMediaQuery("(pointer: coarse)");
  const drawing = useMemo(() => {
    const [x, y] = (drag && moves[String(drag.id)]) ?? [0, 0];
    return drawingOf(
      net.data,
      drag ? { ...moves, [String(drag.id)]: [x + drag.by[0], y + drag.by[1]] } : moves,
    );
  }, [net, moves, drag]);
  const marks = useMemo(() => marksOf(net, selected, vlan, room), [net, selected, vlan, room]);
  const chosen = selected && drawing.boxes.get(selected.id);
  const phone = useMediaQuery(PHONE_QUERY);
  // Die Karte liegt über der Fläche, am Handy unten: Das Gerät soll nicht dahinter stehen
  const [scale, setScale] = useState(1);
  const area = chosen ? areaOf(chosen) : room ? roomArea(drawing, room.units) : null;
  if (area && phone) {
    area.bottom += CARD.h / scale;
  } else if (area) {
    area.right += CARD.w / scale;
  }
  const { view, camera } = useCamera(
    frame,
    svg,
    drawing,
    selected ? String(selected.id) : room ? `raum-${room.id}` : null,
    area,
  );
  if (view.scale !== scale) {
    setScale(view.scale);
  }
  const small = view.scale < SMALL;
  const onKeyDown = useGestures(frame, camera, full, {
    onStart: () => setHint(false),
    onLocked: () => setHint(true),
  });
  useEffect(() => {
    if (!hint) {
      return;
    }
    const timer = window.setTimeout(() => setHint(false), 1600);
    return () => window.clearTimeout(timer);
  }, [hint]);

  const ratioOf = () => {
    const width = svg.current?.getBoundingClientRect().width ?? 0;
    return width > 0 ? width / drawing.width : 1;
  };
  useUnitDrag(svg, ratioOf, {
    canMove: mayMove,
    onStart: () => camera()?.hold(),
    onMove: (id, by) => setDrag({ id, by }),
    onDrop: (id, by) => {
      setDrag(null);
      moveBy(id, by);
    },
    onCancel: () => setDrag(null),
  });

  const choose = (id: number | null) => {
    setPlacing(null);
    onSelect(id);
  };
  const onClick = (event: MouseEvent) => {
    const box = placing === null ? undefined : drawing.boxes.get(placing);
    if (box && svg.current) {
      const at = svg.current.getBoundingClientRect();
      camera()?.hold();
      moveBy(box.unit.id, [
        (event.clientX - at.left) / ratioOf() - box.x,
        (event.clientY - at.top) / ratioOf() - box.y,
      ]);
      setPlacing(null);
      return;
    }
    const attribute = (name: string) =>
      event.target instanceof Element
        ? Number(event.target.closest(`[${name}]`)?.getAttribute(name) ?? 0)
        : 0;
    const place = attribute("data-raum");
    if (place) {
      setPlacing(null);
      onRoom(place);
      return;
    }
    choose(attribute("data-geraet") || null);
  };
  // Ein Tabulatorschritt für alle Geräte, dazwischen geht es mit den Pfeiltasten
  const [entry, setEntry] = useState<number | null>(null);
  const stop =
    [selected?.id, entry, drawing.leaders[0]?.id].find(
      (id) => id !== undefined && id !== null && drawing.boxes.has(id),
    ) ?? net.data.units[0]?.id;
  const onUnitKey = (event: KeyboardEvent, id: number) => {
    const arrow = ARROWS[event.key];
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      choose(id);
    } else if (arrow && event.shiftKey && mayMove(id)) {
      camera()?.hold();
      moveBy(id, [arrow[0] * KEY_MOVE, arrow[1] * KEY_MOVE]);
    } else if (arrow) {
      const next = neighborOf(drawing, id, arrow);
      if (next) {
        setEntry(next.unit.id);
        camera()?.goTo(areaOf(next));
        svg.current
          ?.querySelector<SVGGElement>(`[data-geraet="${next.unit.id}"]`)
          ?.focus({ preventScroll: true });
      }
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const waiting = placing === null ? null : drawing.boxes.get(placing)?.unit;
  return (
    <section
      className="panel cable-view topo-view"
      data-voll={full || undefined}
      aria-label="Netzplan"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          if (placing !== null) {
            setPlacing(null);
          } else if (selected ?? room) {
            onSelect(null);
          } else {
            setArranging(false);
          }
        }
      }}
    >
      <div className="cable-stage">
        <div className="topo-field">
          <div
            ref={frame}
            className="cable-scroll"
            data-voll={full || undefined}
            // Mit der Tastatur verschieben und zoomen (WCAG 2.1.1)
            tabIndex={0}
            role="region"
            aria-label="Fläche des Netzplans, mit Pfeiltasten verschieben, mit Plus und Minus zoomen"
            onKeyDown={onKeyDown}
          >
            <svg
              ref={svg}
              className="topo"
              role="group"
              aria-label="Geräte und Leitungen. Dieselben Angaben stehen in der Liste."
              viewBox={`0 0 ${drawing.width} ${drawing.height}`}
              data-klein={small || undefined}
              // Maßstab der Zeichnung, wie die Räume im Grundriss
              data-abstand="verbunden"
              data-setzt={placing !== null || undefined}
              data-ordnen={arranging || undefined}
              onClick={onClick}
            >
              <g aria-hidden="true">
                {drawing.frames.map(({ x, y, w, h, title, below, inner, building, loose }) => (
                  <g key={`${x}-${y}-${w}-${h}`}>
                    <rect
                      className={`topo-frame ${building ? "topo-house" : inner ? "topo-home" : ""} ${loose ? "topo-loose" : ""}`}
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      rx={building ? 20 : 14}
                    />
                    {building && (
                      <path
                        className="topo-house-icon"
                        transform={`translate(${x + 24} ${y + 14})`}
                        d="M3 24V3h12v21M15 10h8v14M0 24h26M7 8h4M7 13h4M7 18h4"
                      />
                    )}
                    <text
                      className={building ? "topo-house-name" : "topo-section"}
                      x={building ? x + 60 : x + 14}
                      y={building ? y + 35 : below ? y + h - 12 : y + (small ? 26 : 22)}
                    >
                      {building ? houseName({ title, w }) : title}
                    </text>
                  </g>
                ))}
                {/* Mit der Tastatur geht es über die Suche und die Karte eines Geräts */}
                {drawing.labels.map(({ x, y, text, room: id, small: under, loose }) => (
                  <g
                    key={`${x}-${y}`}
                    data-raum={id}
                    data-ton={id !== undefined && id === room?.id ? "wahl" : undefined}
                  >
                    {loose && (
                      <rect
                        className="topo-frame topo-loose"
                        x={x - LOOSE}
                        y={y - 24}
                        width={loose.w}
                        height={loose.h}
                        rx={10}
                      />
                    )}
                    {id !== undefined && (
                      <rect className="topo-hit" x={x - 6} y={y - 19} width={NODE.w} height={25}>
                        <title>{text}: Ausfall des Raums zeigen</title>
                      </rect>
                    )}
                    <text className={under ? "topo-room topo-under" : "topo-room"} x={x} y={y}>
                      {shortName(text, small ? 16 : 22)}
                    </text>
                  </g>
                ))}
              </g>
              <g aria-hidden="true">
                <Links net={net} drawing={drawing} marks={marks} />
                {drawing.internet && (
                  <g
                    className="topo-internet"
                    transform={`translate(${drawing.internet[0]} ${drawing.internet[1]})`}
                  >
                    <path d="M-44 24a20 20 0 0 1 -3 -39a27 27 0 0 1 48 -11a22 22 0 0 1 36 10a20 20 0 0 1 9 40z" />
                    <text y={8} textAnchor="middle">
                      Internet
                    </text>
                  </g>
                )}
              </g>
              {[...drawing.boxes.values()].map((box) => {
                const { unit, x, y, w, h } = box;
                const open = net.issues(unit).length;
                const short = nameIn(unit, small);
                return (
                  <g
                    key={unit.id}
                    className="topo-unit"
                    data-geraet={unit.id}
                    data-fest={(arranging && !movable.has(unit.id)) || undefined}
                    data-art={unit.kind === "switch" ? (unit.core ? "core" : "switch") : unit.kind}
                    data-ton={marks.unit(unit) || undefined}
                    data-klaeren={open > 0 || undefined}
                    transform={`translate(${x} ${y})`}
                    role="button"
                    tabIndex={unit.id === stop ? 0 : -1}
                    aria-pressed={unit.id === selected?.id}
                    aria-label={[
                      unit.name,
                      // Was zu sehen ist, muss in der Beschriftung stehen, am Stück (WCAG 2.5.3)
                      short !== unit.name && `kurz ${short}`,
                      unit.kind === "firewall" && unit.ha && !isMerged(unit) && wallText(unit),
                      kindText(unit),
                      isMerged(unit) && activeText(unit),
                      unit.room?.name,
                      open > 0 && "zu klären",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    onKeyDown={(event) => onUnitKey(event, unit.id)}
                  >
                    <title>{unit.name}</title>
                    <Face box={box} small={small} />
                    {open > 0 && (
                      <g className="topo-mark" transform={`translate(${w / 2 - 4} ${-h / 2 + 2})`}>
                        <circle r={10} />
                        <text y={5} textAnchor="middle">
                          !
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
              <g aria-hidden="true">
                <HaSigns net={net} drawing={drawing} marks={marks} />
              </g>
            </svg>
          </div>
          {waiting ? (
            <div className="topo-card" role="status">
              <p>
                Klicke auf die Stelle, an der <strong>{waiting.name}</strong> stehen soll.
              </p>
              <div className="actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setPlacing(null)}
                >
                  Abbrechen
                </button>
              </div>
            </div>
          ) : (
            card(
              selected && mayMove(selected.id) && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setPlacing(selected.id)}
                >
                  Verschieben
                </button>
              ),
            )
          )}
          {hint && (
            <span className="cable-hint" aria-hidden="true">
              Erst in den Plan klicken, dann zoomt das Mausrad
            </span>
          )}
        </div>
        <Legend net={net} drawing={drawing} />
        <div className="cable-foot">
          <p className="small" role="status">
            {arranging
              ? touchOnly
                ? "Gerät antippen und „Verschieben“ wählen. Der neue Platz gilt sofort für alle."
                : "Geräte ziehen oder mit Umschalt und Pfeiltasten verschieben. Der neue Platz gilt sofort für alle."
              : touchOnly
                ? "Antippen zeigt ein Gerät oder einen Raum. Zwei Finger verschieben und zoomen, im Vollbild verschiebt auch einer."
                : "Klick auf ein Gerät oder einen Raum zeigt, was mit ihm ausfällt."}
          </p>
          <div className="actions">
            {movable.size > 0 && (
              <button
                type="button"
                className={arranging ? "button button-primary" : "button button-ghost"}
                onClick={() => {
                  setPlacing(null);
                  setArranging(!arranging);
                }}
              >
                {arranging ? "Fertig" : "Anordnung ändern"}
              </button>
            )}
            {arranging && changed && (
              <button
                type="button"
                className="button button-ghost"
                onClick={() =>
                  ask(
                    {
                      title: "Automatisch anordnen?",
                      text: "Alle Geräte, die du pflegst, gehen im Netzplan zurück an ihren berechneten Platz. Das gilt für alle, die den Plan öffnen.",
                      action: "Automatisch anordnen",
                    },
                    () => {
                      camera()?.hold();
                      return reset().catch(onError);
                    },
                  )
                }
              >
                Automatisch anordnen
              </button>
            )}
            <button
              type="button"
              className="chip chip-filter"
              aria-pressed={view.all}
              onClick={() => camera()?.showAll()}
            >
              Alles zeigen
            </button>
            <button
              type="button"
              className="chip chip-filter"
              aria-pressed={full}
              onClick={() => setFull(!full)}
            >
              Vollbild
            </button>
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
      {confirmDialog}
    </section>
  );
}
