import { useEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";
import { Link } from "../../components/Link";
import { navigate } from "../../router";
import {
  clampRect,
  pointToPlan,
  pointToView,
  rectFromPoints,
  rectToPlan,
  rectToView,
  splitRoomName,
  spotInfo,
  workplacePath,
  type Floor,
  type PlanRotation,
  type Room,
  type RoomRect,
} from "./api";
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

type Drag =
  | { kind: "neu"; start: { x: number; y: number }; rect: RoomRect }
  | { kind: "schieben"; room: Room; offset: { x: number; y: number }; rect: RoomRect }
  | { kind: "groesse"; room: Room; rect: RoomRect };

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
 * Grundriss einer Etage mit den Räumen als Rechtecke.
 *
 * Ist der Grundriss gedreht (``plan.rotation``), dreht die Anzeige Bild, Räume und Plätze mit.
 * Gerechnet wird beim Ziehen in der Anzeige; an die Aufrufer gehen Lagen immer im ungedrehten
 * Bild, so wie sie gespeichert sind. Namen und Beschriftungen bleiben waagerecht.
 *
 * Am Raum steht nur die Nummer („2.14 - Lager“ → „2.14“), der ganze Name im Info-Fenster und
 * für Screenreader.
 *
 * Im Bearbeiten-Modus zieht man auf freier Fläche einen neuen Raum auf, verschiebt Räume und
 * ändert ihre Größe am Griff unten rechts. Für die Bedienung ohne Maus gibt es die Zahlenfelder
 * im Raum (siehe LocationsPage).
 */
export function PlanView({
  floor,
  selectedId,
  highlighted = [],
  spots = [],
  placing = false,
  editing = false,
  label,
  onSelect,
  onDraw,
  onMove,
  onPlace,
}: {
  floor: Floor;
  selectedId: number | null;
  /** weitere hervorgehobene Räume (z. B. alle Räume einer Stelle) */
  highlighted?: number[];
  /** Plätze der Arbeitsplätze; ``on`` hebt sie hervor */
  spots?: PlanSpot[];
  /** Platzieren: ein Klick in den Grundriss meldet die Stelle über ``onPlace`` */
  placing?: boolean;
  editing?: boolean;
  label: string;
  onSelect?: (room: Room) => void;
  onDraw?: (rect: RoomRect) => void;
  onMove?: (room: Room, rect: RoomRect) => void;
  onPlace?: (point: { x: number; y: number }) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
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
  const rotation: PlanRotation = floor.plan?.rotation ?? 0;
  const turned = rotation === 90 || rotation === 270;
  const ratio = floor.plan
    ? turned
      ? `${floor.plan.height} / ${floor.plan.width}`
      : `${floor.plan.width} / ${floor.plan.height}`
    : "4 / 3";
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

  const capture = (event: PointerEvent) => {
    try {
      box.current?.setPointerCapture(event.pointerId);
    } catch {
      // ältere Browser ohne Pointer Capture
    }
  };

  const onBoxDown = (event: PointerEvent<HTMLDivElement>) => {
    if (placing) {
      event.preventDefault();
      onPlace?.(pointToPlan(point(event), rotation));
      return;
    }
    if (!editing || event.target !== event.currentTarget) {
      return;
    }
    const start = point(event);
    capture(event);
    setDrag({ kind: "neu", start, rect: { ...start, w: 0, h: 0 } });
  };

  const onRoomDown = (event: PointerEvent, room: Room) => {
    if (placing || !editing) {
      return;
    }
    event.stopPropagation();
    const at = point(event);
    const shown = viewOf(room);
    capture(event);
    onSelect?.(room);
    setDrag({
      kind: "schieben",
      room,
      offset: { x: at.x - shown.x, y: at.y - shown.y },
      rect: shown,
    });
  };

  const onHandleDown = (event: PointerEvent, room: Room) => {
    event.stopPropagation();
    capture(event);
    setDrag({ kind: "groesse", room, rect: viewOf(room) });
  };

  const onMoveDrag = (event: PointerEvent) => {
    if (!drag) {
      return;
    }
    const at = point(event);
    if (drag.kind === "neu") {
      setDrag({ ...drag, rect: rectFromPoints(drag.start, at) });
    } else if (drag.kind === "schieben") {
      setDrag({
        ...drag,
        rect: clampRect({ ...drag.rect, x: at.x - drag.offset.x, y: at.y - drag.offset.y }),
      });
    } else {
      setDrag({
        ...drag,
        rect: clampRect({ ...drag.rect, w: at.x - drag.rect.x, h: at.y - drag.rect.y }),
      });
    }
  };

  const onUp = () => {
    if (!drag) {
      return;
    }
    if (drag.kind === "neu") {
      // Kleine Rechtecke sind meist ein versehentlicher Klick.
      if (drag.rect.w >= 2 && drag.rect.h >= 2) {
        onDraw?.(clampRect(rectToPlan(clampRect(drag.rect), rotation)));
      }
    } else {
      const { room } = drag;
      const rect = clampRect(rectToPlan(drag.rect, rotation));
      if (rect.x !== room.x || rect.y !== room.y || rect.w !== room.w || rect.h !== room.h) {
        onMove?.(room, rect);
      }
    }
    setDrag(null);
  };

  const tipRoom =
    editing || placing || openSpot !== null || hoverRoom === selectedId
      ? undefined
      : floor.rooms.find((room) => room.id === hoverRoom);
  const tipRect = tipRoom ? viewOf(tipRoom) : null;

  return (
    <div
      ref={box}
      className={["plan-box", editing ? "plan-edit" : "", placing ? "plan-placing" : ""]
        .filter(Boolean)
        .join(" ")}
      style={{ aspectRatio: ratio }}
      role="group"
      aria-label={label}
      onPointerDown={onBoxDown}
      onPointerMove={onMoveDrag}
      onPointerUp={onUp}
      onPointerCancel={() => setDrag(null)}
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
      {floor.rooms.map((room) => {
        const moving = drag && drag.kind !== "neu" && drag.room.id === room.id;
        const rect = moving ? drag.rect : viewOf(room);
        const selected = room.id === selectedId || highlighted.includes(room.id);
        return (
          <div
            key={room.id}
            className={selected ? "plan-room plan-room-on" : "plan-room"}
            style={styleOf(rect)}
            onPointerDown={(event) => onRoomDown(event, room)}
            onPointerEnter={(event) => event.pointerType === "mouse" && setHoverRoom(room.id)}
            onPointerLeave={() => setHoverRoom((current) => (current === room.id ? null : current))}
          >
            <button
              type="button"
              className="plan-room-button"
              aria-label={room.name}
              aria-pressed={selected}
              tabIndex={placing ? -1 : undefined}
              onClick={() => onSelect?.(room)}
            >
              <span
                className={`plan-tag plan-tag-${tagCorner(
                  rect,
                  spots
                    .map((spot) => pointToView(spot, rotation))
                    .filter(
                      (spot) =>
                        spot.x >= rect.x &&
                        spot.x <= rect.x + rect.w &&
                        spot.y >= rect.y &&
                        spot.y <= rect.y + rect.h,
                    ),
                )}`}
              >
                {splitRoomName(room.name)?.number ?? room.name}
              </span>
            </button>
            {editing && selected && (
              <span
                className="plan-handle"
                aria-hidden="true"
                onPointerDown={(event) => onHandleDown(event, room)}
              />
            )}
          </div>
        );
      })}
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
        if (placing || editing || !spot.href) {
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
            <span>{roomPlaces(tipRoom) || "Keine Arbeitsplätze"}</span>
          </span>
        </span>
      )}
      {drag && drag.kind === "neu" && drag.rect.w > 0 && (
        <span className="plan-draft" style={styleOf(drag.rect)} aria-hidden="true" />
      )}
    </div>
  );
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
