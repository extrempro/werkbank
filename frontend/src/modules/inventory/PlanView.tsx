import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { navigate } from "../../router";
import {
  pointToPlan,
  pointToView,
  rectToView,
  roomKindText,
  splitRoomName,
  spotInfo,
  workplacePath,
  type Floor,
  type PlanRotation,
  type Room,
  type RoomRect,
} from "./api";
import { hallwaysFirst, isHallway, isTech, roomTitle } from "./roomKinds";
import { tagSpot } from "./planGeometry";
import { NARROW, needsFlag, placeFlags, rememberLast, type Flag, type Px } from "./planFlags";
import { roomPlaces } from "./RoomList";

/** Platz eines Arbeitsplatzes im Grundriss, in Prozent der Etage. */
export interface PlanSpot {
  id: number;
  x: number;
  y: number;
  label: string;
  on: boolean;
  /** Nur möglich, nicht fest (Pool-Arbeitsplatz der Abteilung einer Stelle) */
  possible?: boolean;
  /** Kein Pool und keine Stelle: Ring statt Punkt */
  free?: boolean;
  /** Raum des Platzes; danach richtet sich die Trefferfläche mit dem Finger */
  roomId?: number;
  /** Info-Fenster: Überschrift und Zeilen; mit ``href`` öffnet ein Klick den Arbeitsplatz */
  title?: string;
  lines?: string[];
  href?: string;
}

type Corner = "lo" | "ro" | "lu" | "ru";

/**
 * Ecke für das Nummernschild: links oben, außer dort liegt ein Arbeitsplatz; dann die erste
 * freie Ecke, sonst die mit dem größten Abstand. Alles in Prozent der Anzeige.
 */
export function tagCorner(rect: RoomRect, spots: readonly { x: number; y: number }[]): Corner {
  const corners: [Corner, number, number][] = [
    ["lo", 0.25, 0.18],
    ["ro", 0.75, 0.18],
    ["lu", 0.25, 0.82],
    ["ru", 0.75, 0.82],
  ];
  let best: Corner = "lo";
  let far = -1;
  for (const [corner, cx, cy] of corners) {
    const near = Math.min(
      ...spots.map((spot) =>
        Math.hypot((spot.x - rect.x) / rect.w - cx, (spot.y - rect.y) / rect.h - cy),
      ),
    );
    if (near > 0.3) {
      return corner;
    }
    if (near > far) {
      best = corner;
      far = near;
    }
  }
  return best;
}

function styleOf(rect: RoomRect) {
  return {
    left: `${rect.x}%`,
    top: `${rect.y}%`,
    width: `${rect.w}%`,
    height: `${rect.h}%`,
  };
}

/**
 * Grundriss einer Etage mit den Räumen als Rechteck oder Vieleck.
 *
 * Ist der Grundriss gedreht (``plan.rotation``), dreht die Anzeige Bild, Räume und Plätze mit.
 * An die Aufrufer gehen Lagen immer im ungedrehten Bild, so wie sie gespeichert sind. Namen und Beschriftungen bleiben waagerecht.
 *
 * Am Raum steht nur die Nummer („2.14 - Lager“ → „2.14“), der ganze Name im Info-Fenster und
 * für Screenreader.
 *
 * Räume mit Ecken zeichnet ein SVG im Knopf; nur ihre Fläche nimmt Klicks an. Eingezeichnet und
 * geändert wird in ``PlanEditor``.
 *
 * Welche Räume ein Fähnchen brauchen, hängt von ihrer Größe auf dem Bildschirm ab: Beim Vergrößern
 * verschwinden sie von selbst.
 *
 * ``byKind`` färbt nach Art. Technikräume sind zusätzlich schraffiert und tragen ein Symbol, damit
 * der Unterschied nicht nur an der Farbe hängt.
 */
export function PlanView({
  floor,
  selectedId,
  highlighted = [],
  pointedId = null,
  spots = [],
  numbers = true,
  placing = false,
  byKind = false,
  flagsAround,
  label,
  roomText = (room) => (isHallway(room.kind) ? "Flur" : roomPlaces(room) || "Keine Arbeitsplätze"),
  onSelect,
  onPlace,
  children,
}: {
  floor: Floor;
  selectedId: number | null;
  /** weitere hervorgehobene Räume (z. B. alle Räume einer Stelle) */
  highlighted?: number[];
  /** Raum, auf den man in einer Liste zeigt: nur zu sehen, gilt nicht als gewählt */
  pointedId?: number | null;
  /** Plätze der Arbeitsplätze; ``on`` hebt sie hervor */
  spots?: PlanSpot[];
  /** Schilder mit der Raumnummer zeigen */
  numbers?: boolean;
  /** Platzieren: ein Klick in den Grundriss meldet die Stelle über ``onPlace`` */
  placing?: boolean;
  /** Technikräume von Büros und übrigen Räumen abheben */
  byKind?: boolean;
  /**
   * Technikräume, in die ihr Schild nicht passt, bekommen ein Fähnchen daneben; es weicht diesen
   * Access Points aus. Ohne Angabe gibt es keine Fähnchen.
   */
  flagsAround?: readonly { x: number | null; y: number | null }[];
  label: string;
  /** Zeile im Info-Fenster eines Raums */
  roomText?: (room: Room) => string;
  onSelect?: (room: Room) => void;
  onPlace?: (point: { x: number; y: number }) => void;
  /** liegt über Räumen und Plätzen, z. B. Access Points */
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Nur Buchstaben und Ziffern, damit die Kennung in url(#…) gilt
  const hatchId = useId().replace(/\W/g, "");
  const [openSpot, setOpenSpot] = useState<number | null>(null);
  const [touchTip, setTouchTip] = useState(false);
  const [hoverRoom, setHoverRoom] = useState<number | null>(null);
  // Wie zuletzt gezeigt wurde: Bei Berührung öffnet das erste Antippen das Info-Fenster.
  const pointerKind = useRef("mouse");
  // Mit dem Finger geöffnet: bleibt stehen, bis man woanders hintippt (nicht beim Fokuswechsel,
  // sonst wäre „Arbeitsplatz öffnen“ weg, bevor der Klick ankommt).
  useEffect(() => {
    if (!touchTip || openSpot === null) {
      return;
    }
    const close = (event: Event) => {
      const inside = event.target instanceof Element && event.target.closest(".plan-spot-wrap");
      if (!inside) {
        setOpenSpot(null);
      }
    };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [touchTip, openSpot]);
  const [flagsFor] = useState(() => rememberLast(roomFlags));
  // Breite auf dem Bildschirm; 0, solange sie nicht bekannt ist
  const [wide, setWide] = useState(0);
  const measured = flagsAround !== undefined;
  useEffect(() => {
    const element = box.current;
    if (!measured || !element || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => setWide(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [measured]);
  const rotation: PlanRotation = floor.plan?.rotation ?? 0;
  const turned = rotation === 90 || rotation === 270;
  // Lage eines Raums in der Anzeige
  const viewOf = (room: RoomRect) => rectToView(room, rotation);

  // Höhe zu Breite der Anzeige, für Größen in Prozent der Breite
  const tall = floor.plan
    ? turned
      ? floor.plan.width / floor.plan.height
      : floor.plan.height / floor.plan.width
    : 3 / 4;
  /** Trefferfläche mit dem Finger: höchstens 40 % der kurzen Raumseite, damit der Raum bleibt. */
  const touchSize = (roomId: number | undefined): Record<string, string> => {
    const room = floor.rooms.find((entry) => entry.id === roomId);
    if (!room) {
      return {};
    }
    const shown = viewOf(room);
    return { "--treffer": `${(Math.min(shown.w, shown.h * tall) * 0.4).toFixed(2)}cqw` };
  };

  /** Liegen Plätze dicht beieinander, gilt der nächste zum Zeiger, nicht der oberste. */
  const nearestSpot = (clientX: number, clientY: number, own: PlanSpot): PlanSpot => {
    const bounds = box.current?.getBoundingClientRect();
    if (!bounds || bounds.width === 0) {
      return own;
    }
    const away = (spot: PlanSpot) => {
      const shown = pointToView(spot, rotation);
      return Math.hypot(
        bounds.left + (shown.x / 100) * bounds.width - clientX,
        bounds.top + (shown.y / 100) * bounds.height - clientY,
      );
    };
    return spots.reduce((best, spot) => (spot.href && away(spot) < away(best) ? spot : best), own);
  };

  const point = (event: PointerEvent) => {
    const bounds = box.current?.getBoundingClientRect();
    if (!bounds || bounds.width === 0 || bounds.height === 0) {
      return { x: 0, y: 0 };
    }
    return {
      x: Math.min(100, Math.max(0, ((event.clientX - bounds.left) / bounds.width) * 100)),
      y: Math.min(100, Math.max(0, ((event.clientY - bounds.top) / bounds.height) * 100)),
    };
  };

  const onBoxDown = (event: PointerEvent<HTMLDivElement>) => {
    if (placing) {
      event.preventDefault();
      onPlace?.(pointToPlan(point(event), rotation));
    }
  };

  const inPixels = (rect: RoomRect): Px => ({
    x: (rect.x / 100) * wide,
    y: (rect.y / 100) * wide * tall,
    w: (rect.w / 100) * wide,
    h: (rect.h / 100) * wide * tall,
  });
  const narrow = wide < NARROW;
  const numberOf = (room: Room) => splitRoomName(room.name)?.number ?? room.name;
  const flags =
    flagsAround && wide > 0
      ? flagsFor(
          floor.rooms.map((room) => ({
            id: room.id,
            tech: isTech(room.kind),
            text: numbers ? numberOf(room) : "",
            box: inPixels(viewOf(room)),
          })),
          spots.map((spot) => inPixels({ ...pointToView(spot, rotation), w: 0, h: 0 })),
          flagsAround.flatMap(({ x, y }) =>
            x === null || y === null
              ? []
              : [inPixels({ ...pointToView({ x, y }, rotation), w: 0, h: 0 })],
          ),
          { width: wide, height: wide * tall },
        )
      : NO_FLAGS;
  // Schraffur bleibt beim Vergrößern gleich fein
  const hatch = wide > 0 ? 900 / wide : 0.9;

  const tipRoom =
    placing || openSpot !== null || hoverRoom === selectedId
      ? undefined
      : floor.rooms.find((room) => room.id === hoverRoom);
  const tipRect = tipRoom ? viewOf(tipRoom) : null;

  return (
    <div
      ref={box}
      className={placing ? "plan-box plan-placing" : "plan-box"}
      style={{ aspectRatio: planRatio(floor) }}
      role="group"
      aria-label={label}
      onPointerDown={onBoxDown}
    >
      {floor.plan ? (
        <img
          className={rotation ? `plan-image plan-image-turn-${rotation}` : "plan-image"}
          src={floor.plan.url}
          alt=""
          draggable={false}
          // Gedreht um 90° oder 270°: Das Bild ist vor dem Drehen so breit wie die Fläche hoch
          style={turned ? { width: `${(floor.plan.width / floor.plan.height) * 100}%` } : undefined}
        />
      ) : (
        <span className="plan-empty small">Noch kein Grundriss</span>
      )}
      {hallwaysFirst(floor.rooms).map((room) => {
        const rect = viewOf(room);
        const shape = room.corners?.map((corner) => {
          const shown = pointToView({ x: corner[0], y: corner[1] }, rotation);
          return [shown.x, shown.y * tall] as const;
        });
        const inRoom = spots
          .map((spot) => pointToView(spot, rotation))
          .filter(
            (spot) =>
              spot.x >= rect.x &&
              spot.x <= rect.x + rect.w &&
              spot.y >= rect.y &&
              spot.y <= rect.y + rect.h,
          );
        const tag = shape
          ? tagSpot(
              shape,
              // Ungefähre Größe des Schilds im Verhältnis zur Breite des Grundrisses
              [5, 2.5],
              inRoom.map((spot) => [spot.x, spot.y * tall] as const),
            )
          : null;
        const tech = byKind && isTech(room.kind);
        const selected = room.id === selectedId || highlighted.includes(room.id);
        const flag = flags.get(room.id);
        const corner = inPixels(rect);
        // Das Fähnchen misst ab der Innenkante, Technikräume ohne Ecken haben 2 px Rand
        const edge = shape ? 0 : 2;
        return (
          <div
            key={room.id}
            className={[
              "plan-room",
              byKind
                ? tech
                  ? "plan-room-tech"
                  : isHallway(room.kind)
                    ? "plan-room-flur"
                    : "plan-room-office"
                : "",
              selected || room.id === pointedId ? "plan-room-on" : "",
              shape ? "plan-room-shape" : "",
              flag ? "plan-room-flagged" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={styleOf(rect)}
            onPointerEnter={(event) => event.pointerType === "mouse" && setHoverRoom(room.id)}
            onPointerLeave={() => setHoverRoom((current) => (current === room.id ? null : current))}
          >
            <button
              type="button"
              className="plan-room-button"
              aria-label={
                tech || (byKind && isHallway(room.kind) && roomTitle(room.name) !== room.name)
                  ? `${room.name}, ${roomKindText(room.kind)}`
                  : room.name
              }
              aria-pressed={selected}
              tabIndex={placing ? -1 : undefined}
              onClick={() => onSelect?.(room)}
            >
              {shape && (
                <svg
                  viewBox={`${rect.x} ${rect.y * tall} ${rect.w} ${rect.h * tall}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <polygon points={shape.map((corner) => corner.join()).join(" ")} />
                  {tech && (
                    <>
                      <pattern
                        id={`${hatchId}-${room.id}`}
                        width={hatch}
                        height={hatch}
                        patternUnits="userSpaceOnUse"
                        patternTransform="rotate(45)"
                      >
                        <rect width={hatch / 3} height={hatch} className="plan-hatch" />
                      </pattern>
                      <polygon
                        points={shape.map((corner) => corner.join()).join(" ")}
                        className="plan-hatched"
                        style={{ fill: `url(#${hatchId}-${room.id})` }}
                      />
                    </>
                  )}
                </svg>
              )}
              {flag && (
                <span
                  className={narrow ? "plan-flag plan-flag-narrow" : "plan-flag"}
                  style={{
                    left: flag.x - corner.x - edge,
                    top: flag.y - corner.y - edge,
                    width: flag.w,
                    height: flag.h,
                  }}
                >
                  {(!narrow || !numbers) && <Icon name="rack" small />}
                  {numbers && numberOf(room)}
                </span>
              )}
              {numbers && !flag && (
                <span
                  className={
                    tag ? "plan-tag plan-tag-frei" : `plan-tag plan-tag-${tagCorner(rect, inRoom)}`
                  }
                  style={
                    tag
                      ? {
                          left: `${((tag.at[0] - rect.x) / rect.w) * 100}%`,
                          top: `${((tag.at[1] / tall - rect.y) / rect.h) * 100}%`,
                          transform: `translate(${tag.x > 0 ? "2px" : "calc(-100% - 2px)"}, ${tag.y > 0 ? "2px" : "calc(-100% - 2px)"})`,
                        }
                      : undefined
                  }
                >
                  {tech && <Icon name="rack" small />}
                  {numberOf(room)}
                </span>
              )}
            </button>
          </div>
        );
      })}
      {flags.size > 0 && (
        <svg className="plan-flag-lines" aria-hidden="true">
          {[...flags].map(([id, { line }]) => (
            <line key={id} x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} />
          ))}
        </svg>
      )}
      {spots.map((stored) => {
        const spot = { ...stored, ...pointToView(stored, rotation) };
        const className = spot.on
          ? "plan-spot plan-spot-on"
          : spot.possible
            ? "plan-spot plan-spot-possible"
            : spot.free
              ? "plan-spot plan-spot-free"
              : "plan-spot";
        const style = { left: `${spot.x}%`, top: `${spot.y}%` };
        if (placing || !spot.href) {
          return (
            <span
              key={spot.id}
              className={className}
              style={style}
              title={spot.label}
              aria-hidden="true"
            >
              {spot.on && <span className="plan-spot-label">{spot.label}</span>}
            </span>
          );
        }
        const href = spot.href;
        const text = [spot.title ?? spot.label, ...(spot.lines ?? [])];
        const open = openSpot === spot.id;
        const byTouch = open && touchTip;
        return (
          <span
            key={spot.id}
            className="plan-spot-wrap"
            style={{ ...style, ...touchSize(stored.roomId) }}
          >
            <button
              type="button"
              className={`${className} plan-spot-button`}
              aria-label={`${text.join(". ")}. Arbeitsplatz öffnen`}
              onPointerDown={(event) => {
                event.stopPropagation();
                pointerKind.current = event.pointerType;
              }}
              onPointerEnter={(event) => {
                if (event.pointerType !== "touch" && event.pointerType !== "pen") {
                  setTouchTip(false);
                  setOpenSpot(nearestSpot(event.clientX, event.clientY, stored).id);
                }
              }}
              onPointerMove={(event) =>
                event.pointerType === "mouse" &&
                setOpenSpot(nearestSpot(event.clientX, event.clientY, stored).id)
              }
              onPointerLeave={(event) =>
                event.pointerType !== "touch" && event.pointerType !== "pen" && setOpenSpot(null)
              }
              onFocus={(event: FocusEvent<HTMLButtonElement>) => {
                if (pointerKind.current === "mouse" || focusVisible(event.currentTarget)) {
                  setTouchTip(false);
                  setOpenSpot(spot.id);
                }
              }}
              onBlur={() =>
                !byTouch && setOpenSpot((current) => (current === spot.id ? null : current))
              }
              onKeyDown={(event) => {
                pointerKind.current = "keyboard";
                if (event.key === "Escape") {
                  setOpenSpot(null);
                }
              }}
              onClick={(event) => {
                const target =
                  pointerKind.current === "keyboard"
                    ? stored
                    : nearestSpot(event.clientX, event.clientY, stored);
                const touch = pointerKind.current === "touch" || pointerKind.current === "pen";
                if (!touch || openSpot === target.id) {
                  navigate(target.href ?? href);
                  return;
                }
                setTouchTip(true);
                setOpenSpot(target.id);
              }}
            >
              {spot.on && <span className="plan-spot-label">{spot.label}</span>}
            </button>
            {open && (
              <span
                className={tipClass(spot.y, byTouch)}
                style={tipStyle(spot.x)}
                role={byTouch ? "group" : "tooltip"}
                aria-label={byTouch ? text[0] : undefined}
                aria-hidden={byTouch ? undefined : "true"}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <strong>{text[0]}</strong>
                {text.slice(1).map((line, index) => (
                  <span key={index}>{line}</span>
                ))}
                {byTouch ? (
                  <Link to={href} className="button button-primary">
                    Arbeitsplatz öffnen
                  </Link>
                ) : (
                  <span className="plan-tip-hint">Klick öffnet den Arbeitsplatz</span>
                )}
              </span>
            )}
          </span>
        );
      })}
      {tipRoom && tipRect && (
        <span
          className="plan-spot-wrap"
          style={{
            left: `${tipRect.x + tipRect.w / 2}%`,
            top: `${tipRect.y > 60 ? tipRect.y : tipRect.y + tipRect.h}%`,
          }}
          aria-hidden="true"
        >
          <span
            className={tipClass(tipRect.y, false)}
            style={tipStyle(tipRect.x + tipRect.w / 2)}
            role="tooltip"
          >
            <strong>{[tipRoom.name, tipRoom.description].filter(Boolean).join(" · ")}</strong>
            <span>{roomText(tipRoom)}</span>
          </span>
        </span>
      )}
      {children}
    </div>
  );
}

const NO_FLAGS: ReadonlyMap<number, Flag> = new Map();

/** Fähnchen der kleinen Technikräume, in Pixeln; ``spots`` und ``points`` sind Punkte. */
function roomFlags(
  rooms: { id: number; tech: boolean; text: string; box: Px }[],
  spots: Px[],
  points: Px[],
  size: { width: number; height: number },
): ReadonlyMap<number, Flag> {
  const tiny = rooms.filter((room) => room.tech && needsFlag(room.box, room.text));
  if (tiny.length === 0) {
    return NO_FLAGS;
  }
  const around = [
    ...rooms
      .filter((room) => !tiny.includes(room))
      .flatMap(({ box, text }) => [
        { box, weight: 14 },
        // Schild mit der Nummer, meist links oben
        ...(text
          ? [{ box: { x: box.x + 2, y: box.y + 2, w: text.length * 8 + 6, h: 18 }, weight: 260 }]
          : []),
      ]),
    ...spots.map(({ x, y }) => ({ box: { x: x - 9, y: y - 9, w: 18, h: 18 }, weight: 500 })),
    // Symbol und Name darunter
    ...points.map(({ x, y }) => ({ box: { x: x - 34, y: y - 24, w: 68, h: 66 }, weight: 1600 })),
  ];
  return placeFlags(tiny, around, size, size.width < NARROW);
}

/** Seitenverhältnis des Grundrisses, wie er zu sehen ist */
export function planRatio({ plan }: Floor): string {
  if (!plan) {
    return "4 / 3";
  }
  const sides = [plan.width, plan.height];
  return (plan.rotation % 180 ? sides.reverse() : sides).join(" / ");
}

function tipClass(y: number, byTouch: boolean): string {
  return ["plan-tip", y > 60 ? "plan-tip-up" : "", byTouch ? "plan-tip-touch" : ""]
    .filter(Boolean)
    .join(" ");
}

/** Schiebt das Info-Fenster so weit nach links, wie der Punkt rechts liegt: bleibt im Plan. */
function tipStyle(x: number) {
  return { transform: `translateX(-${x}%)` };
}

function focusVisible(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
}

/** Plätze der Etage mit Info-Fenster und Link zum Arbeitsplatz (nicht hervorgehoben). */
export function planSpots(floor: Floor): PlanSpot[] {
  const rooms = new Map(floor.rooms.map((room) => [room.id, room.name]));
  return floor.workplaces.map((spot) => {
    const info = spotInfo(spot, rooms.get(spot.room_id) ?? null);
    return {
      id: spot.id,
      x: spot.x,
      y: spot.y,
      label: spot.number,
      on: false,
      free: spot.positions.length === 0 && !spot.pool,
      roomId: spot.room_id,
      title: info.title,
      lines: info.lines,
      href: workplacePath(spot.id),
    };
  });
}
