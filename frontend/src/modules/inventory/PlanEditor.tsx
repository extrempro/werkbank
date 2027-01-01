import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field, Segmented } from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { useModal } from "../../components/nav/useModal";
import { PlanLens, RoomArea } from "./PlanLens";
import { needsFlag, placeFlags, rememberLast } from "./planFlags";
import { ApiError, errorText } from "../../api";
import {
  clampRect,
  ROOM_MIN,
  createRoom,
  deleteRoom,
  pointToPlan,
  pointToView,
  ROOM_KIND_OPTIONS,
  splitRoomName,
  spotInRoom,
  updateRoom,
  type Floor,
  type PlanRotation,
  type Room,
  type RoomBody,
  type RoomKind,
} from "./api";
import { isHallway, isTech, roomTitle } from "./roomKinds";
import {
  boxOf,
  clampPoint,
  contains,
  distance,
  dragRectCorner,
  isSimple,
  keepInside,
  middle,
  mix,
  nextNumber,
  NO_GUIDE,
  PLAN_WIDTH,
  quad,
  shift,
  sidesOf,
  snapMove,
  snapPoint,
  tagSpot,
  type Pt,
} from "./planGeometry";
import {
  closeSquare,
  combine,
  dragSquare,
  isRectangle,
  isStraight,
  simplify,
  slideSide,
  snapToWalls,
  squarePoint,
  type Combine,
} from "./shapeMath";

type Tool = "auswahl" | "rechteck" | "ecken";

const TOOLS = [
  { value: "auswahl", label: "Auswählen" },
  { value: "rechteck", label: "Rechteck" },
  { value: "ecken", label: "Ecken" },
] as const;

/** Umriss in der Zeichenfläche; ``rect`` hält ihn beim Ziehen rechteckig */
interface Shape {
  points: Pt[];
  rect: boolean;
}

interface View {
  scale: number;
  x: number;
  y: number;
}

/** Ein Schritt für „Rückgängig“: ohne ``before`` angelegt, ohne ``after`` gelöscht */
interface Step {
  id: number;
  before: RoomBody | null;
  after: RoomBody | null;
}

interface Pan {
  at: Pt;
  last: Pt;
  touch: boolean;
  moved: boolean;
}
interface Grab {
  at: Pt;
  touch: boolean;
  moved: boolean;
  id: number;
  from: Shape;
  now: Shape;
  corner: number;
  /** Punkt mitten auf einer Seite: Ziehen fügt dort eine Ecke ein */
  insert: boolean;
}
type Gesture =
  | { kind: "zwei" }
  | (Pan & { kind: "schieben" })
  | (Pan & { kind: "aufziehen" })
  | (Grab & { kind: "raum" })
  | (Grab & { kind: "ecke" });

const MAX_CORNERS = 60;
const MAX_ZOOM = 24;
/** Kürzere Seite auf dem Bildschirm, unter der sich Punkte nicht mehr sicher greifen lassen */
const GRIPPABLE = 90;
/** So weit rastet eine Ecke ein, auf dem Bildschirm */
const SNAP_PX = 14;
const HISTORY = 80;
/** So lange nach dem letzten Feinschritt wird gespeichert */
const NUDGE_SAVE_MS = 500;
const FORM_WIDTH = 320;
const FORM_HEIGHT = 410;

const numberOf = (name: string) => splitRoomName(name)?.number ?? name;
const path = (points: readonly Pt[]) => points.map((point) => point.join()).join(" ");

/** Umriss eines gespeicherten Raums in der Zeichenfläche, gedreht wie die Anzeige. */
function shapeOf(room: Room, rotation: PlanRotation, height: number): Shape {
  const place = (x: number, y: number): Pt => {
    const shown = pointToView({ x, y }, rotation);
    return [(shown.x / 100) * PLAN_WIDTH, (shown.y / 100) * height];
  };
  if (room.corners) {
    return { points: room.corners.map((corner) => place(corner[0], corner[1])), rect: false };
  }
  return {
    points: quad(place(room.x, room.y), place(room.x + room.w, room.y + room.h)),
    rect: true,
  };
}

/** Umriss → Angaben zum Speichern, in Prozent des ungedrehten Bilds. */
function bodyOf(
  name: string,
  shape: Shape,
  rotation: PlanRotation,
  height: number,
): RoomBody & { corners: readonly (readonly [number, number])[] } {
  const round = (value: number) => Math.round(Math.min(100, Math.max(0, value)) * 100) / 100;
  const corners = shape.points.map((point) => {
    const stored = pointToPlan(
      { x: (point[0] / PLAN_WIDTH) * 100, y: (point[1] / height) * 100 },
      rotation,
    );
    return [round(stored.x), round(stored.y)] as const;
  });
  const box = boxOf(corners);
  const rect = clampRect({
    x: box.left,
    y: box.top,
    w: box.right - box.left,
    h: box.bottom - box.top,
  });
  return { name, ...rect, corners: shape.rect ? [] : corners };
}

/**
 * Räume einzeichnen und ändern (IT-Bestand › Standorte › „Räume bearbeiten“), über den ganzen
 * Bildschirm: heranzoomen mit zwei Fingern, Trackpad oder Knöpfen, Ecken antippen statt ziehen,
 * Räume mit beliebigen Ecken, Einrasten an Nachbarn, Rückgängig.
 *
 * Jede Änderung wird sofort gespeichert; „Rückgängig“ speichert den Stand davor. Alles, was sich
 * ziehen lässt, geht auch ohne Ziehen (WCAG 2.5.7): Raum und Ecke über Auswahlfelder, Verschieben
 * über Feinschritte oder Pfeiltasten.
 */
export function PlanEditor({
  floor,
  selectedId,
  onFloor,
  onClose,
}: {
  floor: Floor;
  selectedId: number | null;
  onFloor: (next: Floor) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  // Nur Buchstaben und Ziffern, damit die Kennung in url(#…) gilt
  const hatchId = useId().replace(/\W/g, "");
  const dialog = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // null: ganzer Grundriss eingepasst
  const [custom, setCustom] = useState<View | null>(null);
  const [tool, setTool] = useState<Tool>("auswahl");
  const [selected, setSelected] = useState<number | null>(selectedId);
  // Feinschritte: ganzer Raum (null) oder eine Ecke
  const [corner, setCorner] = useState<number | null>(null);
  const [draft, setDraft] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  const [guide, setGuide] = useState(NO_GUIDE);
  const [fresh, setFresh] = useState<Shape | null>(null);
  // Art des neuen Raums: färbt ihn schon vor dem Anlegen
  const [freshKind, setFreshKind] = useState<RoomKind>("");
  const [snapping, setSnapping] = useState(true);
  // Nur waagerechte und senkrechte Seiten
  const [square, setSquare] = useState(true);
  // Am gewählten Raum ein Rechteck anbauen oder ausschneiden
  const [form, setForm] = useState<Combine | null>(null);
  // Die Schritte selbst liegen im Ref: Nur die Warteschlange ändert sie, der Reihe nach
  const [steps, setSteps] = useState({ undo: 0, redo: 0 });
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  // Schon geändert, aber noch nicht vom Server bestätigt
  const [live, setLive] = useState<Record<number, Shape>>({});
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const history = useRef<{ undo: Step[]; redo: Step[] }>({ undo: [], redo: [] });
  // Gelöscht und zurückgeholt: alte Kennung → neue
  const renewed = useRef(new Map<number, number>());
  const failures = useRef(0);
  const latest = useRef(floor);
  const nudged = useRef<{ id: number; before: RoomBody; now: Shape; timer: number } | null>(null);

  const rotation: PlanRotation = floor.plan?.rotation ?? 0;
  const turned = rotation === 90 || rotation === 270;
  const height =
    PLAN_WIDTH *
    (floor.plan
      ? turned
        ? floor.plan.width / floor.plan.height
        : floor.plan.height / floor.plan.width
      : 3 / 4);

  const rooms = floor.rooms.map((room) => ({
    room,
    number: numberOf(room.name),
    shape: live[room.id] ?? shapeOf(room, rotation, height),
  }));
  const current = rooms.find((entry) => entry.room.id === selected) ?? null;

  // --- Ansicht ---
  const fitScale =
    size.width > 0 && size.height > 0
      ? Math.min((size.width - 24) / PLAN_WIDTH, (size.height - 24) / height)
      : 1;
  const fitted: View = {
    scale: fitScale,
    x: size.width > 0 ? (size.width - PLAN_WIDTH * fitScale) / 2 : 0,
    y: size.height > 0 ? (size.height - height * fitScale) / 2 : 0,
  };
  const view = custom ?? fitted;
  const toScreen = (point: Pt): Pt => [
    point[0] * view.scale + view.x,
    point[1] * view.scale + view.y,
  ];
  const toPlan = (point: Pt): Pt => [
    (point[0] - view.x) / view.scale,
    (point[1] - view.y) / view.scale,
  ];
  const zoomed = (from: View, at: Pt, factor: number): View => {
    const scale = Math.min(fitScale * MAX_ZOOM, Math.max(fitScale * 0.5, from.scale * factor));
    const real = scale / from.scale;
    return { scale, x: at[0] - (at[0] - from.x) * real, y: at[1] - (at[1] - from.y) * real };
  };
  const zoomBy = (factor: number) =>
    setCustom(zoomed(view, [size.width / 2, size.height / 2], factor));
  const zoomToRoom = (shape: Shape) => {
    const box = boxOf(shape.points);
    const scale = Math.min(
      fitScale * MAX_ZOOM,
      (size.width * 0.45) / (box.right - box.left),
      (size.height * 0.45) / (box.bottom - box.top),
    );
    // Lange Flure: nie weiter weg als der ganze Grundriss
    if (scale <= fitScale) {
      setCustom(null);
      return;
    }
    const at = middle(shape.points);
    setCustom({ scale, x: size.width / 2 - at[0] * scale, y: size.height / 2 - at[1] * scale });
  };

  const fullyShown = (shape: Shape) =>
    shape.points
      .map(toScreen)
      .every(([x, y]) => x >= 0 && y >= 0 && x <= size.width && y <= size.height);

  /** Zu klein zum Greifen? Dann heranfahren, sonst bleibt die Ansicht. */
  const zoomIfSmall = (shape: Shape | undefined) => {
    if (shape && smallSide(shape.points) * view.scale < GRIPPABLE) {
      zoomToRoom(shape);
    }
  };
  // Beim Öffnen gleich zum gewählten Raum
  const started = useRef(false);
  useEffect(() => {
    if (!started.current && size.width > 0) {
      started.current = true;
      zoomIfSmall(current?.shape);
    }
  });
  const [flagsFor] = useState(() => rememberLast(placeFlags));
  // Lupe neben dem Finger, der die Stelle sonst verdeckt
  const [lens, setLens] = useState<{ at: Pt; point: Pt } | null>(null);

  useEffect(() => {
    const element = stage.current;
    if (!element) {
      return;
    }
    const measure = () => {
      const box = element.getBoundingClientRect();
      setSize({ width: box.width, height: box.height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Trackpad: zwei Finger verschieben, auseinanderziehen (oder Strg + Rad) zoomt. Von Hand
  // angemeldet, weil React Rad-Ereignisse passiv anmeldet und die Seite sonst mitzoomt.
  const wheel = useRef<(event: WheelEvent) => void>(() => undefined);
  useEffect(() => {
    wheel.current = (event) => {
      event.preventDefault();
      const unit = event.deltaMode ? 20 : 1;
      const at = screenPoint(event.clientX, event.clientY);
      const start = fitted;
      setCustom((before) => {
        const from = before ?? start;
        if (event.ctrlKey || event.metaKey) {
          const by = Math.max(-60, Math.min(60, event.deltaY * unit));
          return zoomed(from, at, Math.exp(-by * 0.01));
        }
        return { ...from, x: from.x - event.deltaX * unit, y: from.y - event.deltaY * unit };
      });
    };
  });
  useEffect(() => {
    const element = stage.current;
    if (!element) {
      return;
    }
    const onWheel = (event: WheelEvent) => wheel.current(event);
    // Safari: eigenes Zoomen der Seite mit zwei Fingern
    const stop = (event: Event) => event.preventDefault();
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("gesturestart", stop);
    element.addEventListener("gesturechange", stop);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("gesturestart", stop);
      element.removeEventListener("gesturechange", stop);
    };
  }, []);

  function screenPoint(clientX: number, clientY: number): Pt {
    const box = stage.current?.getBoundingClientRect();
    return [clientX - (box?.left ?? 0), clientY - (box?.top ?? 0)];
  }

  // --- Speichern, der Reihe nach ---
  const enqueue = <T,>(job: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(job, job);
    queue.current = next.catch(() => undefined);
    return next;
  };
  const dropLive = (id: number, shape: Shape) =>
    setLive((before) => {
      if (before[id] !== shape) {
        return before;
      }
      const next = { ...before };
      delete next[id];
      return next;
    });
  const countSteps = () =>
    setSteps({ undo: history.current.undo.length, redo: history.current.redo.length });
  const remember = (step: Step) => {
    history.current.undo = [...history.current.undo.slice(1 - HISTORY), step];
    history.current.redo = [];
    countSteps();
  };
  const fail = (problem: unknown, text: string) => {
    failures.current += 1;
    setMessage({ kind: "alert", text: errorText(problem, text) });
  };
  const apply = (next: Floor) => {
    latest.current = next;
    onFloor(next);
  };
  const idNow = (id: number): number => {
    const next = renewed.current.get(id);
    return next === undefined ? id : idNow(next);
  };
  /** Zwischendurch umbenannt? Dann den neuen Namen behalten, geändert wird nur die Form. */
  const saveShape = (id: number, body: RoomBody) =>
    updateRoom(id, {
      ...body,
      name: latest.current.rooms.find((room) => room.id === id)?.name ?? body.name,
    });

  const store = (room: number, shape: Shape, before: RoomBody, after: RoomBody) => {
    setLive((entries) => ({ ...entries, [room]: shape }));
    void enqueue(async () => {
      const id = idNow(room);
      try {
        const next = await saveShape(id, after);
        apply(next);
        remember({ id, before, after });
        warnOutside(next, id);
      } catch (problem) {
        fail(problem, "Der Raum konnte nicht geändert werden.");
      }
      dropLive(room, shape);
    });
  };

  /** Beim Verkleinern bleiben Plätze, wo sie sind, und liegen dann womöglich außerhalb. */
  const warnOutside = (next: Floor, id: number) => {
    const room = next.rooms.find((entry) => entry.id === id);
    const lost = next.workplaces.filter(
      (spot) => spot.room_id === id && room && !spotInRoom(spot, room),
    );
    if (lost.length > 0) {
      setMessage({
        kind: "status",
        text: `Gespeichert. Außerhalb des Raums liegt jetzt: ${lost.map((spot) => spot.number).join(", ")}. Setz den Platz am Arbeitsplatz neu.`,
      });
    }
  };

  /** Feinschritte sammeln und erst nach einer kurzen Pause als ein Schritt speichern. */
  const flushNudge = () => {
    const pending = nudged.current;
    if (!pending) {
      return;
    }
    nudged.current = null;
    window.clearTimeout(pending.timer);
    store(
      pending.id,
      pending.now,
      pending.before,
      bodyOf(pending.before.name, pending.now, rotation, height),
    );
  };

  const problemOf = (shape: Shape): string | null => {
    const box = boxOf(shape.points);
    if (
      box.right - box.left < PLAN_WIDTH * (ROOM_MIN / 100) ||
      box.bottom - box.top < height * (ROOM_MIN / 100)
    ) {
      return "Der Raum ist zu klein. Zieh ihn etwas größer auf.";
    }
    return isSimple(shape.points) ? null : "Die Seiten des Raums dürfen sich nicht kreuzen.";
  };

  const change = (room: Room, from: Shape, now: Shape) => {
    const problem = problemOf(now);
    if (problem) {
      setLive((entries) => ({ ...entries, [room.id]: from }));
      dropLive(room.id, from);
      setMessage({ kind: "alert", text: problem });
      return;
    }
    store(
      room.id,
      now,
      bodyOf(room.name, from, rotation, height),
      bodyOf(room.name, now, rotation, height),
    );
  };

  const nudge = (by: Pt) => {
    if (!current) {
      return;
    }
    if (nudged.current && nudged.current.id !== current.room.id) {
      flushNudge();
    }
    const base = nudged.current?.now ?? current.shape;
    let points: Pt[];
    if (corner === null) {
      points = keepInside(shift(base.points, by), height);
    } else {
      const old = base.points[corner];
      if (!old) {
        return;
      }
      const to = clampPoint([old[0] + by[0], old[1] + by[1]], height);
      points = base.rect
        ? moveRectCorner(base.points, corner, to)
        : square
          ? dragSquare(base.points, corner, to)
          : base.points.map((point, index) => (index === corner ? to : point));
    }
    const now = { points, rect: base.rect };
    const problem = problemOf(now);
    if (problem) {
      setMessage({ kind: "alert", text: problem });
      return;
    }
    const before =
      nudged.current?.before ?? bodyOf(current.room.name, current.shape, rotation, height);
    window.clearTimeout(nudged.current?.timer);
    setLive((entries) => ({ ...entries, [current.room.id]: now }));
    nudged.current = {
      id: current.room.id,
      before,
      now,
      timer: window.setTimeout(() => flushRef.current(), NUDGE_SAVE_MS),
    };
  };
  const flushRef = useRef(flushNudge);
  useEffect(() => {
    flushRef.current = flushNudge;
  });
  // Beim Verlassen der Seite nichts verlieren
  useEffect(() => {
    const leave = () => flushRef.current();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  /**
   * Einen Schritt zurück oder wieder vor: speichert den Stand davor bzw. danach. Der Schritt wird
   * erst genommen, wenn alles davor gespeichert ist; sonst träfe es bei schnellem Drücken den
   * falschen.
   */
  const travel = (back: boolean) => {
    flushNudge();
    void enqueue(async () => {
      const from = back ? "undo" : "redo";
      const to = back ? "redo" : "undo";
      const step = history.current[from].at(-1);
      if (!step) {
        return;
      }
      history.current[from] = history.current[from].slice(0, -1);
      const target = back ? step.before : step.after;
      const id = idNow(step.id);
      try {
        if (!target) {
          apply(await deleteRoom(id));
          setSelected((old) => (old === id ? null : old));
        } else if (back ? step.after : step.before) {
          apply(await saveShape(id, target));
        } else {
          const next = await createRoom(floor.id, target);
          apply(next);
          const fresh = next.rooms.find((room) => room.name === target.name)?.id;
          if (fresh !== undefined && fresh !== id) {
            renewed.current.set(id, fresh);
          }
        }
        history.current[to] = [...history.current[to], step];
      } catch (problem) {
        // Nur was der Server ablehnt, fällt weg; nach einem Netzfehler geht es noch einmal
        if (!(problem instanceof ApiError) || problem.status >= 500) {
          history.current[from] = [...history.current[from], step];
        }
        fail(
          problem,
          back
            ? "Das konnte nicht rückgängig gemacht werden."
            : "Das konnte nicht wiederholt werden.",
        );
      }
      countSteps();
    });
  };

  // --- Zeichnen ---
  const dropDraft = () => {
    setDraft([]);
    setHover(null);
    setFresh(null);
    setFreshKind("");
    setGuide(NO_GUIDE);
  };
  const pickTool = (next: Tool) => {
    flushNudge();
    dropDraft();
    setTool(next);
    setForm(null);
    setCorner(null);
    if (next !== "auswahl") {
      setSelected(null);
    }
  };
  const startForm = (how: Combine) => {
    flushNudge();
    dropDraft();
    setMessage(null);
    setTool("rechteck");
    setForm(how);
    setCorner(null);
  };
  /** ``bring``: ohne Antippen gewählt (Auswahlfeld), dann muss der Raum auch zu sehen sein */
  const pickRoom = (id: number | null, bring = false) => {
    flushNudge();
    setSelected(id);
    setCorner(null);
    const shape = rooms.find((entry) => entry.room.id === id)?.shape;
    if (bring && shape && !fullyShown(shape)) {
      zoomToRoom(shape);
    } else {
      zoomIfSmall(shape);
    }
  };
  const finish = (drawn: Shape) => {
    dropDraft();
    if (form) {
      // Den Raum kann „Rückgängig“ inzwischen entfernt haben
      if (!current) {
        pickTool("auswahl");
        return;
      }
      const joined = combine(current.shape.points, drawn.points, form);
      if ("problem" in joined || joined.points.length > MAX_CORNERS) {
        setMessage({
          kind: "alert",
          text: "problem" in joined ? joined.problem : `Mehr als ${MAX_CORNERS} Ecken gehen nicht.`,
        });
        return;
      }
      change(current.room, current.shape, {
        points: joined.points,
        rect: isRectangle(joined.points),
      });
      setTool("auswahl");
      setForm(null);
      return;
    }
    const closed = !drawn.rect && square ? closeSquare(drawn.points) : drawn.points;
    const shape: Shape = { points: closed, rect: drawn.rect || (square && isRectangle(closed)) };
    const problem = problemOf(shape);
    if (problem) {
      setMessage({ kind: "alert", text: problem });
      return;
    }
    setFresh(shape);
    zoomIfSmall(shape);
  };
  /** ``from``: vorige Ecke; Einrasten darf einen kleinen Raum nicht auf null zusammenziehen */
  const snapped = (at: Pt, skip: number | null, axis: boolean, from?: Pt) => {
    const inside = clampPoint(at, height);
    if (!snapping) {
      if (tool === "ecken" && square && from) {
        return squarePoint(inside, from, [], [], 0);
      }
      return { point: inside, guide: NO_GUIDE };
    }
    const others = rooms
      .filter((entry) => entry.room.id !== skip)
      .map((entry) => entry.shape.points);
    const [dx, dy] = from ? [Math.abs(inside[0] - from[0]), Math.abs(inside[1] - from[1])] : [];
    const drawn =
      dx === undefined || dy === undefined
        ? Infinity
        : axis
          ? Math.min(dx, dy)
          : Math.hypot(dx, dy);
    const limit = Math.min(SNAP_PX / view.scale, drawn * 0.45);
    if (tool === "ecken" && square && from) {
      return squarePoint(inside, from, others, draft, limit);
    }
    const near = snapPoint(inside, others, limit, axis);
    if (form && current && near.guide === NO_GUIDE) {
      return snapToWalls(inside, current.shape.points, limit);
    }
    return near;
  };
  // Technikräume, in die ihre Nummer nicht passt, bekommen ein Fähnchen, auch zum Antippen
  const onScreen = rooms.map((entry) => {
    const box = boxOf(entry.shape.points.map(toScreen));
    return {
      id: entry.room.id,
      kind: entry.room.kind,
      text: entry.number,
      box: { x: box.left, y: box.top, w: box.right - box.left, h: box.bottom - box.top },
    };
  });
  const tiny = onScreen.filter(
    (entry) => isTech(entry.kind) && entry.id !== selected && needsFlag(entry.box, entry.text),
  );
  const flags = flagsFor(
    tiny,
    onScreen
      .filter((entry) => !tiny.includes(entry))
      .flatMap(({ id, box, text }) => [
        { box, weight: id === selected ? 900 : 14 },
        { box: { x: box.x + 6, y: box.y + 5, w: text.length * 8 + 6, h: 20 }, weight: 260 },
      ]),
    size,
  );
  const roomAt = (at: Pt) =>
    current && contains(current.shape.points, at)
      ? current
      : ([...rooms]
          .reverse()
          .sort((a, b) => Number(isHallway(a.room.kind)) - Number(isHallway(b.room.kind)))
          .find((entry) => contains(entry.shape.points, at)) ?? null);

  const lastCorner = draft.at(-1);

  const tap = (at: Pt) => {
    const point = toPlan(at);
    if (tool === "auswahl") {
      const flagged = [...flags].find(
        ([, flag]) =>
          at[0] >= flag.x - 6 &&
          at[0] <= flag.x + flag.w + 6 &&
          at[1] >= flag.y - 9 &&
          at[1] <= flag.y + flag.h + 9,
      );
      const hit = flagged ? rooms.find((entry) => entry.room.id === flagged[0]) : roomAt(point);
      if (hit?.room.id !== selected) {
        pickRoom(hit?.room.id ?? null);
      }
      return;
    }
    if (fresh) {
      return;
    }
    const first = draft[0];
    if (tool === "ecken" && first && draft.length > 2 && distance(at, toScreen(first)) < 22) {
      finish({ points: draft, rect: false });
      return;
    }
    const next = snapped(point, null, tool === "rechteck", lastCorner).point;
    setGuide(NO_GUIDE);
    setHover(null);
    if (tool === "rechteck") {
      if (first) {
        finish({ points: quad(first, next), rect: true });
      } else {
        setDraft([next]);
      }
      return;
    }
    const last = draft.at(-1);
    if ((!last || distance(toScreen(last), toScreen(next)) > 6) && draft.length < MAX_CORNERS) {
      setDraft([...draft, next]);
    }
  };

  const handles = current
    ? [
        ...current.shape.points.map((point, index) => ({ point, index, insert: false })),
        ...((current.shape.rect && !square) || current.shape.points.length >= MAX_CORNERS
          ? []
          : sidesOf(current.shape.points).map(([a, b], index) => ({
              point: mix(a, b, 0.5),
              index,
              insert: true,
            }))),
      ]
    : [];

  /** Rechtwinklig: Der Punkt auf einer geraden Wand verschiebt die ganze Wand */
  const slides = (shape: Shape, index: number) => {
    const wall = sidesOf(shape.points)[index];
    return square && wall !== undefined && isStraight(wall[0], wall[1]);
  };
  /** Neue Ecke mitten auf der Seite nach der Ecke ``after``. */
  const insertCorner = (after: number) => {
    const side = current ? sidesOf(current.shape.points)[after] : undefined;
    if (!current || !side) {
      return;
    }
    flushNudge();
    const points = [...current.shape.points];
    points.splice(after + 1, 0, mix(side[0], side[1], 0.5));
    change(current.room, current.shape, { points, rect: false });
    setCorner(after + 1);
  };

  const showLens = (touch: boolean, at: Pt, point: Pt) => touch && setLens({ at, point });
  const cancelGesture = () => {
    setLens(null);
    const running = gesture.current;
    gesture.current = null;
    setGuide(NO_GUIDE);
    setHover(null);
    if (running?.kind === "aufziehen") {
      setDraft([]);
    }
    if ((running?.kind === "raum" || running?.kind === "ecke") && running.moved) {
      dropLive(running.id, running.now);
    }
  };

  const onDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button > 1) {
      return;
    }
    // Damit Pfeiltasten und Strg + Z danach wirken
    stage.current?.focus({ preventScroll: true });
    const at = screenPoint(event.clientX, event.clientY);
    pointers.current.set(event.pointerId, at);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ältere Browser ohne Pointer Capture
    }
    if (pointers.current.size === 2) {
      cancelGesture();
      gesture.current = { kind: "zwei" };
      return;
    }
    if (pointers.current.size > 2) {
      return;
    }
    const touch = event.pointerType !== "mouse";
    const base = { at, last: at, touch, moved: false };
    if (event.button === 1) {
      gesture.current = { ...base, kind: "schieben" };
      return;
    }
    if (tool === "auswahl" && current) {
      flushNudge();
      const box = boxOf(current.shape.points);
      const small = Math.min(box.right - box.left, box.bottom - box.top) * view.scale;
      // In kleinen Räumen bleibt innen Platz zum Verschieben
      const reach = Math.min(touch ? 26 : 14, Math.max(9, small / 3.2));
      const near = handles
        .map((handle) => ({ ...handle, away: distance(toScreen(handle.point), at) }))
        .sort((a, b) => a.away - b.away)[0];
      const grab = {
        at,
        touch,
        moved: false,
        id: current.room.id,
        from: current.shape,
        now: current.shape,
      };
      if (near && near.away < reach) {
        gesture.current = { ...grab, kind: "ecke", corner: near.index, insert: near.insert };
        return;
      }
      if (contains(current.shape.points, toPlan(at))) {
        gesture.current = { ...grab, kind: "raum", corner: -1, insert: false };
        return;
      }
    }
    gesture.current = {
      ...base,
      kind: tool === "rechteck" && !fresh && draft.length === 0 ? "aufziehen" : "schieben",
    };
  };

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const at = screenPoint(event.clientX, event.clientY);
    const before = pointers.current.get(event.pointerId);
    if (!before) {
      // Maus ohne Taste: Vorschau der nächsten Ecke
      if (event.pointerType === "mouse" && tool !== "auswahl" && !fresh) {
        const next = snapped(toPlan(at), null, tool === "rechteck", lastCorner);
        setGuide(next.guide);
        setHover(next.point);
      }
      return;
    }
    const running = gesture.current;
    if (running?.kind === "zwei" && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      pointers.current.set(event.pointerId, at);
      const [c, d] = [...pointers.current.values()] as [Pt, Pt];
      const [from, to] = [mix(a, b, 0.5), mix(c, d, 0.5)];
      const factor = distance(c, d) / Math.max(1, distance(a, b));
      const start = fitted;
      setCustom((old) => {
        const base = old ?? start;
        return zoomed(
          { ...base, x: base.x + to[0] - from[0], y: base.y + to[1] - from[1] },
          to,
          factor,
        );
      });
      return;
    }
    pointers.current.set(event.pointerId, at);
    if (!running || running.kind === "zwei") {
      return;
    }
    if (!running.moved && distance(at, running.at) < (running.touch ? 9 : 4)) {
      return;
    }
    running.moved = true;
    const point = toPlan(at);
    if (running.kind === "schieben") {
      const by: Pt = [at[0] - running.last[0], at[1] - running.last[1]];
      running.last = at;
      const start = fitted;
      setCustom((old) => {
        const base = old ?? start;
        return { ...base, x: base.x + by[0], y: base.y + by[1] };
      });
      return;
    }
    if (running.kind === "aufziehen") {
      if (draft.length === 0) {
        setDraft([snapped(toPlan(running.at), null, true).point]);
      }
      const next = snapped(point, null, true, draft[0] ?? toPlan(running.at));
      setGuide(next.guide);
      setHover(next.point);
      showLens(running.touch, at, next.point);
      return;
    }
    const others = rooms
      .filter((entry) => entry.room.id !== running.id)
      .map((entry) => entry.shape.points);
    let points: Pt[];
    if (running.kind === "raum") {
      const start = toPlan(running.at);
      const moved = shift(running.from.points, [point[0] - start[0], point[1] - start[1]]);
      const next = snapping
        ? snapMove(moved, others, 12 / view.scale)
        : { points: moved, guide: NO_GUIDE };
      points = keepInside(next.points, height);
      setGuide(next.guide);
    } else {
      const next = snapped(point, running.id, running.from.rect);
      showLens(running.touch, at, next.point);
      setGuide(next.guide);
      if (running.insert && slides(running.from, running.corner)) {
        points = slideSide(
          running.from.points,
          running.corner,
          snapped(point, running.id, true).point,
        );
      } else if (running.from.rect) {
        points = dragRectCorner(running.from.points, running.corner, next.point);
      } else if (square && !running.insert) {
        points = dragSquare(running.from.points, running.corner, next.point);
      } else if (running.insert) {
        points = [
          ...running.from.points.slice(0, running.corner + 1),
          next.point,
          ...running.from.points.slice(running.corner + 1),
        ];
      } else {
        points = running.from.points.map((old, index) =>
          index === running.corner ? next.point : old,
        );
      }
    }
    const now = { points, rect: running.from.rect };
    running.now = now;
    setLive((entries) => ({ ...entries, [running.id]: now }));
  };

  const onUp = (event: PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.delete(event.pointerId)) {
      return;
    }
    setLens(null);
    if (event.type === "pointercancel") {
      cancelGesture();
      return;
    }
    const running = gesture.current;
    if (running?.kind === "zwei") {
      if (pointers.current.size === 0) {
        gesture.current = null;
      }
      return;
    }
    if (!running) {
      return;
    }
    gesture.current = null;
    setGuide(NO_GUIDE);
    if (!running.moved) {
      if (running.kind === "ecke" && running.insert && slides(running.from, running.corner)) {
        return;
      }
      if (running.kind === "ecke" && running.insert) {
        insertCorner(running.corner);
      } else if (running.kind === "ecke") {
        setCorner(running.corner);
      } else {
        tap(running.at);
      }
      return;
    }
    if (running.kind === "aufziehen") {
      const first = draft[0];
      const last = snapped(
        toPlan(screenPoint(event.clientX, event.clientY)),
        null,
        true,
        first,
      ).point;
      if (first) {
        finish({ points: quad(first, last), rect: true });
      }
    } else if (running.kind === "raum" || running.kind === "ecke") {
      const room = floor.rooms.find((entry) => entry.id === running.id);
      if (room) {
        const points =
          running.now.rect || !square || running.kind === "raum"
            ? running.now.points
            : simplify(running.now.points);
        // Die Nummern der Ecken stimmen dann nicht mehr
        if (points.length !== running.from.points.length) {
          setCorner(null);
        }
        change(room, running.from, {
          points,
          rect: running.now.rect || (square && isRectangle(points)),
        });
      }
    }
  };

  // --- Tasten ---
  const close = () => {
    const before = failures.current;
    flushNudge();
    // Erst zurück zur Seite, wenn alles gespeichert ist; nach einem Fehler offen bleiben
    void enqueue(async () => {
      if (failures.current === before) {
        onClose();
      }
    });
  };
  // Der Fokus bleibt im Editor, auch wenn der Knopf mit dem Fokus verschwindet oder gesperrt wird
  const holdFocus = () => {
    if (document.activeElement === null || document.activeElement === document.body) {
      stage.current?.focus({ preventScroll: true });
    }
  };
  useEffect(holdFocus);
  const onEscape = () => {
    if (draft.length > 0 || fresh) {
      dropDraft();
    } else if (tool !== "auswahl") {
      pickTool("auswahl");
    } else if (corner !== null) {
      setCorner(null);
    } else if (selected !== null) {
      pickRoom(null);
    } else {
      close();
    }
  };
  useModal(dialog, true, onEscape);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // Aus der Rückfrage („Raum löschen?“) kommen Tasten über das Portal hierher
    if (!dialog.current?.contains(target)) {
      return;
    }
    if (target.matches("input:not([type=checkbox]), select, textarea")) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      travel(!event.shiftKey);
      return;
    }
    const by = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[
      event.key
    ];
    if (by && current && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const far = event.shiftKey ? 10 : 1;
      nudge([(by[0] ?? 0) * far, (by[1] ?? 0) * far]);
    }
  };

  const removeCorner = () => {
    if (current && corner !== null && current.shape.points.length > 3) {
      flushNudge();
      change(current.room, current.shape, {
        points: current.shape.points.filter((_, index) => index !== corner),
        rect: false,
      });
      setCorner(null);
    }
  };

  const hint = fresh
    ? "Nummer prüfen und Raum anlegen."
    : tool === "rechteck"
      ? draft.length > 0
        ? "Tippe die gegenüberliegende Ecke an."
        : form
          ? form === "plus"
            ? `Zieh ein Rechteck auf oder tippe zwei Ecken an. Es muss ${current?.number ?? "den Raum"} berühren und wird Teil des Raums.`
            : `Zieh ein Rechteck über den Teil von ${current?.number ?? "dem Raum"}, der wegfällt, oder tippe zwei Ecken an.`
          : "Tippe die erste Ecke an oder zieh das Rechteck auf."
      : tool === "ecken"
        ? draft.length < 3
          ? `Tippe die Ecken der Reihe nach an (${draft.length} gesetzt).`
          : "Tippe die nächste Ecke an oder zum Schließen die erste."
        : current
          ? square
            ? "Zieh eine Ecke, eine Wand (kleiner Punkt) oder den ganzen Raum."
            : "Zieh den Raum oder seine Punkte."
          : "Tippe einen Raum an. Mit zwei Fingern zoomst und verschiebst du den Grundriss.";

  // --- Anzeige ---
  // Angebautes sieht gleich aus wie der Raum, zu dem es gehört
  const drawnKind = form ? (current?.room.kind ?? "") : freshKind;
  const outline =
    fresh?.points ??
    (draft[0] && tool === "rechteck" && hover
      ? quad(draft[0], hover)
      : hover && draft.length > 0
        ? square && draft.length > 1
          ? closeSquare([...draft, hover])
          : [...draft, hover]
        : draft);
  const ordered = [...rooms].sort(
    (a, b) =>
      Number(a.room.id === selected) - Number(b.room.id === selected) ||
      Number(isHallway(b.room.kind)) - Number(isHallway(a.room.kind)),
  );
  const image = floor.plan
    ? {
        width: turned ? height : PLAN_WIDTH,
        height: turned ? PLAN_WIDTH : height,
        url: floor.plan.url,
      }
    : null;

  const narrow = size.width < 700;
  const newRoom = fresh ? (
    <NewRoomForm
      suggestion={nextNumber(
        middle(fresh.points),
        rooms.map((entry) => ({ number: entry.number, points: entry.shape.points })),
      )}
      place={narrow ? null : formPlace(fresh.points.map(toScreen), size)}
      flur={freeName("Flur", floor)}
      kind={freshKind}
      onKind={setFreshKind}
      onCancel={dropDraft}
      onSave={async (name, description) => {
        const body = { ...bodyOf(name, fresh, rotation, height), description, kind: freshKind };
        const next = await enqueue(() => createRoom(floor.id, body));
        apply(next);
        const id = next.rooms.find((room) => room.name === name)?.id ?? null;
        dropDraft();
        setTool("auswahl");
        if (id !== null) {
          remember({ id, before: null, after: body });
          setSelected(id);
        }
        setMessage({ kind: "status", text: `${roomTitle(name)} ist angelegt.` });
      }}
    />
  ) : null;

  return createPortal(
    <div
      ref={dialog}
      className="plan-editor"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
    >
      <div className="plan-editor-bar">
        <h2 id={titleId}>Räume bearbeiten: {floor.name}</h2>
        <Segmented
          label="Werkzeug"
          value={form ? "auswahl" : tool}
          options={TOOLS}
          onChange={pickTool}
        />
        <div className="row-actions">
          <IconButton
            icon="rueckgaengig"
            label="Rückgängig"
            disabled={steps.undo === 0 && draft.length === 0}
            onClick={() =>
              draft.length > 0 ? (setDraft(draft.slice(0, -1)), setHover(null)) : travel(true)
            }
          />
          <IconButton
            icon="wiederholen"
            label="Wiederholen"
            disabled={steps.redo === 0}
            onClick={() => travel(false)}
          />
        </div>
        <div className="row-actions">
          <label className="check-label">
            <input
              type="checkbox"
              checked={snapping}
              onChange={(event) => setSnapping(event.target.checked)}
            />
            Einrasten
          </label>
          <InfoTip term="bestand.einrasten" />
          <label className="check-label">
            <input
              type="checkbox"
              checked={square}
              onChange={(event) => setSquare(event.target.checked)}
            />
            Rechtwinklig
          </label>
          <InfoTip term="bestand.rechtwinklig" />
        </div>
        <button
          type="button"
          className="button button-primary plan-editor-done"
          onClick={close}
          disabled={fresh !== null || draft.length > 0}
        >
          Fertig
        </button>
      </div>
      <div className="plan-editor-body">
        <div ref={stage} className="plan-stage" tabIndex={-1}>
          <svg
            className={tool === "auswahl" ? "plan-canvas" : "plan-canvas plan-canvas-draw"}
            role="img"
            aria-label={`Grundriss ${floor.name}, ${floor.rooms.length} Räume`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => {
              if (pointers.current.size === 0) {
                setHover(null);
                setGuide(NO_GUIDE);
              }
            }}
          >
            <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
              <rect className="plan-paper" width={PLAN_WIDTH} height={height} />
              {image && (
                <image
                  href={image.url}
                  width={image.width}
                  height={image.height}
                  preserveAspectRatio="none"
                  transform={`translate(${PLAN_WIDTH / 2} ${height / 2}) rotate(${rotation}) translate(${-image.width / 2} ${-image.height / 2})`}
                />
              )}
            </g>
            <defs>
              <pattern
                id={hatchId}
                width="9"
                height="9"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="3" height="9" className="plan-hatch" />
              </pattern>
            </defs>
            {ordered.map(({ room, number, shape }) => {
              const on = room.id === selected;
              // Größe der Schrift in der Zeichenfläche, damit sie bei jedem Zoom in der Ecke sitzt
              const tag = tagSpot(shape.points, [40 / view.scale, 20 / view.scale]);
              const label = toScreen(tag.at);
              const flagged = flags.has(room.id);
              return (
                <g
                  key={room.id}
                  className={[
                    "plan-outline",
                    isTech(room.kind)
                      ? "plan-outline-tech"
                      : isHallway(room.kind)
                        ? "plan-outline-flur"
                        : "",
                    on ? "plan-outline-on" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <RoomArea
                    points={path(shape.points.map(toScreen))}
                    hatch={isTech(room.kind) ? hatchId : null}
                  />
                  {!flagged && (
                    <text
                      x={label[0] + tag.x * 10}
                      y={label[1] + tag.y * 15}
                      textAnchor={tag.x > 0 ? "start" : "end"}
                    >
                      {number}
                    </text>
                  )}
                </g>
              );
            })}
            {[...flags].map(([id, flag]) => (
              <g
                key={`f${id}`}
                className="plan-flag-svg"
                data-ruhig={tool !== "auswahl" || undefined}
              >
                <line x1={flag.line[0]} y1={flag.line[1]} x2={flag.line[2]} y2={flag.line[3]} />
                <rect x={flag.x} y={flag.y} width={flag.w} height={flag.h} rx={6} />
                <text x={flag.x + flag.w / 2} y={flag.y + flag.h / 2 + 1}>
                  {rooms.find((entry) => entry.room.id === id)?.number}
                </text>
              </g>
            ))}
            {tool === "auswahl" &&
              handles.map((handle) => {
                const at = toScreen(handle.point);
                return (
                  <circle
                    key={`${handle.insert ? "m" : "e"}${handle.index}`}
                    className={
                      handle.insert
                        ? "plan-grip plan-grip-middle"
                        : handle.index === corner
                          ? "plan-grip plan-grip-on"
                          : "plan-grip"
                    }
                    cx={at[0]}
                    cy={at[1]}
                    r={handle.insert ? 6 : 10}
                  />
                );
              })}
            {outline.length > 0 && (
              <g
                className={[
                  "plan-outline plan-outline-on",
                  form === "minus"
                    ? "plan-outline-minus"
                    : isTech(drawnKind)
                      ? "plan-outline-tech"
                      : isHallway(drawnKind)
                        ? "plan-outline-flur"
                        : "",
                  fresh ? "" : "plan-outline-open",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <RoomArea
                  points={path(outline.map(toScreen))}
                  hatch={isTech(drawnKind) ? hatchId : null}
                />
              </g>
            )}
            {!fresh &&
              draft.map((point, index) => {
                const at = toScreen(point);
                return (
                  <circle
                    key={index}
                    className="plan-grip"
                    cx={at[0]}
                    cy={at[1]}
                    r={index === 0 && tool === "ecken" ? 11 : 7}
                  />
                );
              })}
            {guide.lines.map(([a, b], index) => {
              const [from, to] = [toScreen(a), toScreen(b)];
              return (
                <line
                  key={index}
                  className="plan-guide"
                  x1={from[0]}
                  y1={from[1]}
                  x2={to[0]}
                  y2={to[1]}
                />
              );
            })}
            {guide.points.map((point, index) => {
              const at = toScreen(point);
              return <circle key={index} className="plan-guide" cx={at[0]} cy={at[1]} r={15} />;
            })}
          </svg>
          {lens && (
            <PlanLens
              finger={lens.at}
              stageWidth={size.width}
              point={lens.point}
              scale={view.scale * 2.5}
              rotation={rotation}
              height={height}
              image={image}
              rooms={rooms.map(({ room, shape }) => ({
                id: room.id,
                points: shape.points,
                tech: isTech(room.kind),
                on: room.id === selected,
              }))}
              outline={outline}
              hatch={hatchId}
            />
          )}
          <p className="plan-editor-hint small" role="status">
            {hint}
          </p>
          <div className="plan-zoom">
            <IconButton icon="plus" label="Vergrößern" onClick={() => zoomBy(1.4)} />
            <IconButton icon="minus" label="Verkleinern" onClick={() => zoomBy(1 / 1.4)} />
            <IconButton
              icon="breite"
              label="Ganzen Grundriss zeigen"
              onClick={() => setCustom(null)}
            />
          </div>
          {!narrow && newRoom}
        </div>
        <section className="plan-editor-side" aria-label="Raum und Feinschritte">
          {narrow && newRoom}
          {form && (
            <div className="plan-form-part">
              <h3>{form === "plus" ? "Rechteck anbauen" : "Rechteck ausschneiden"}</h3>
              <p className="small">
                {form === "plus"
                  ? "So wird aus einem geraden Flur ein T oder ein L. Mehrmals anbauen geht auch."
                  : "So entstehen Nischen und Ecken. Das Rechteck muss bis an eine Wand reichen."}
              </p>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => pickTool("auswahl")}
              >
                Abbrechen
              </button>
            </div>
          )}
          {tool === "rechteck" && !form && !(narrow && fresh) && (
            <button
              type="button"
              className="button button-secondary"
              disabled={fresh !== null || draft.length > 0}
              onClick={() => {
                const at = clampPoint(toPlan([size.width / 2, size.height / 2]), height);
                finish({
                  points: keepInside(
                    quad([at[0] - 40, at[1] - 30], [at[0] + 40, at[1] + 30]),
                    height,
                  ),
                  rect: true,
                });
              }}
            >
              Rechteck in die Mitte setzen
            </button>
          )}
          {tool === "ecken" && !(narrow && fresh) && (
            <button
              type="button"
              className="button button-primary"
              disabled={fresh !== null || draft.length < 3}
              onClick={() => finish({ points: draft, rect: false })}
            >
              Raum schließen
            </button>
          )}
          {tool === "auswahl" && (
            <>
              <Field label="Raum">
                {(control) => (
                  <select
                    {...control}
                    value={current?.room.id ?? ""}
                    onChange={(event) =>
                      pickRoom(event.target.value ? Number(event.target.value) : null, true)
                    }
                  >
                    <option value="">Raum wählen</option>
                    {floor.rooms.map((room) => (
                      <option key={room.id} value={room.id}>
                        {[room.name, room.description].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {current && (
                <>
                  <div className="plan-form-part">
                    <h3>Form ändern</h3>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => startForm("plus")}
                      >
                        Rechteck anbauen
                      </button>
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => startForm("minus")}
                      >
                        Rechteck ausschneiden
                      </button>
                    </div>
                  </div>
                  <Field label="Feinschritte für" hint="Geht auch mit den Pfeiltasten.">
                    {(control) => (
                      <select
                        {...control}
                        value={corner ?? ""}
                        onChange={(event) => {
                          flushNudge();
                          setCorner(event.target.value ? Number(event.target.value) : null);
                        }}
                      >
                        <option value="">Ganzer Raum</option>
                        {current.shape.points.map((_, index) => (
                          <option key={index} value={index}>
                            Ecke {index + 1}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <div className="plan-pad" role="group" aria-label="Feinschritte">
                    <IconButton
                      icon="pfeil-hoch"
                      label="Nach oben"
                      onClick={() => nudge([0, -1])}
                    />
                    <IconButton icon="zurueck" label="Nach links" onClick={() => nudge([-1, 0])} />
                    <IconButton
                      icon="pfeil-runter"
                      label="Nach unten"
                      onClick={() => nudge([0, 1])}
                    />
                    <IconButton icon="weiter" label="Nach rechts" onClick={() => nudge([1, 0])} />
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => zoomToRoom(current.shape)}
                    >
                      Heranzoomen
                    </button>
                    {current.shape.rect && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={() => {
                          flushNudge();
                          setSquare(false);
                          change(current.room, current.shape, {
                            points: current.shape.points,
                            rect: false,
                          });
                        }}
                      >
                        Ecken einzeln ändern
                      </button>
                    )}
                    {!current.shape.rect &&
                      corner !== null &&
                      current.shape.points.length < MAX_CORNERS && (
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => insertCorner(corner)}
                        >
                          Ecke danach einfügen
                        </button>
                      )}
                    {!current.shape.rect && corner !== null && current.shape.points.length > 3 && (
                      <button
                        type="button"
                        className="button button-secondary"
                        onClick={removeCorner}
                      >
                        Ecke entfernen
                      </button>
                    )}
                    <ConfirmButton
                      className="button button-danger"
                      disabled={current.room.hardware > 0 || current.room.workplaces > 0}
                      title={
                        current.room.hardware > 0 || current.room.workplaces > 0
                          ? "Im Raum gibt es noch Hardware oder Arbeitsplätze"
                          : undefined
                      }
                      confirm={{
                        title: `${roomTitle(current.room.name)} löschen?`,
                        text: "Der Raum verschwindet aus dem Grundriss. „Rückgängig“ holt ihn zurück, solange du hier bleibst.",
                        action: "Raum löschen",
                      }}
                      onConfirm={() => {
                        flushNudge();
                        const { room, shape } = current;
                        return enqueue(() => deleteRoom(idNow(room.id)))
                          .then(
                            (next) => {
                              apply(next);
                              pickRoom(null);
                              remember({
                                id: idNow(room.id),
                                before: {
                                  ...bodyOf(room.name, shape, rotation, height),
                                  description: room.description,
                                  kind: room.kind,
                                },
                                after: null,
                              });
                              setMessage({
                                kind: "status",
                                text: `${roomTitle(room.name)} ist gelöscht.`,
                              });
                            },
                            (problem: unknown) =>
                              fail(problem, "Der Raum konnte nicht gelöscht werden."),
                          )
                          .finally(() => window.setTimeout(holdFocus));
                      }}
                    >
                      Raum löschen
                    </ConfirmButton>
                  </div>
                </>
              )}
            </>
          )}
        </section>
      </div>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>,
    document.body,
  );
}

/** „Flur“, sonst „Flur 2“ und so weiter: Namen gibt es je Etage nur einmal */
function freeName(base: string, floor: Floor): string {
  const used = new Set(floor.rooms.map((room) => room.name));
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!used.has(name)) return name;
  }
}

const smallSide = (points: readonly Pt[]) => {
  const box = boxOf(points);
  return Math.min(box.right - box.left, box.bottom - box.top);
};

/** Feinschritt an der Ecke eines Rechtecks; die Reihenfolge der Ecken bleibt. */
function moveRectCorner(points: readonly Pt[], index: number, to: Pt): Pt[] {
  const fixed = points[(index + 2) % 4];
  // Über die gegenüberliegende Ecke hinaus wäre das Rechteck gespiegelt
  const old = points[index];
  if (!fixed || !old) {
    return [...points];
  }
  const same = (key: 0 | 1) => Math.sign(to[key] - fixed[key]) === Math.sign(old[key] - fixed[key]);
  return same(0) && same(1) ? dragRectCorner(points, index, to) : [...points];
}

/** Formular neben dem neuen Raum, ohne ihn zu verdecken; schmal oben oder unten angedockt. */
function formPlace(points: readonly Pt[], size: { width: number; height: number }) {
  const box = boxOf(points);
  const top = Math.max(8, Math.min(size.height - FORM_HEIGHT - 8, box.top));
  if (size.width - box.right > FORM_WIDTH + 24) {
    return { left: Math.max(8, box.right + 12), top };
  }
  if (box.left > FORM_WIDTH + 24) {
    return { left: Math.min(size.width - 8, box.left - 12) - FORM_WIDTH, top };
  }
  const left = Math.max(8, (size.width - FORM_WIDTH) / 2);
  return (box.top + box.bottom) / 2 < size.height / 2 ? { left, bottom: 8 } : { left, top: 8 };
}

/** Nummer und Nutzung direkt am neuen Raum. */
function NewRoomForm({
  suggestion,
  flur,
  place,
  kind,
  onKind,
  onSave,
  onCancel,
}: {
  suggestion: string;
  /** Vorschlag, sobald die Art „Flur“ gewählt ist */
  flur: string;
  /** Stelle im Grundriss; null: im Bereich darunter */
  place: { left: number; top?: number; bottom?: number } | null;
  kind: RoomKind;
  onKind: (kind: RoomKind) => void;
  onSave: (name: string, description: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(suggestion);
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Mit dem Finger bliebe sonst durch die Bildschirmtastatur kaum Platz für den Grundriss
    if (!window.matchMedia?.("(pointer: coarse)").matches) {
      input.current?.focus();
      input.current?.select();
    }
  }, []);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Bitte trag eine Nummer oder einen Namen ein.");
      return;
    }
    setBusy(true);
    setError(null);
    onSave(name.trim(), description.trim()).catch((problem: unknown) => {
      setBusy(false);
      setError(errorText(problem, "Der Raum konnte nicht angelegt werden."));
    });
  };
  return (
    <form
      className="plan-new-form form-stack"
      style={place ?? undefined}
      aria-label="Neuer Raum"
      onSubmit={onSubmit}
      noValidate
    >
      <Field label="Nummer oder Name" required error={error}>
        {(control) => (
          <input
            {...control}
            ref={input}
            type="text"
            value={name}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Segmented<RoomKind>
        label="Art des Raums"
        info={<InfoTip term="racks.raumart" />}
        value={kind}
        options={ROOM_KIND_OPTIONS}
        onChange={(next) => {
          if (name === suggestion || name === flur) {
            setName(isHallway(next) ? flur : suggestion);
          }
          onKind(next);
        }}
      />
      <Field label="Nutzung oder Beschreibung">
        {(control) => (
          <input
            {...control}
            type="text"
            value={description}
            maxLength={120}
            autoComplete="off"
            onChange={(event) => setDescription(event.target.value)}
          />
        )}
      </Field>
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Raum anlegen
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Verwerfen
        </button>
      </div>
    </form>
  );
}
