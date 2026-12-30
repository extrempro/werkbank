import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Plan } from "./cableLayout";

/** Wo die Zeichnung auf der Fläche liegt: linke obere Ecke in Pixeln, Pixel je Einheit */
export interface Camera {
  x: number;
  y: number;
  scale: number;
}
interface Size {
  width: number;
  height: number;
}
/** Ausschnitt der Zeichnung */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Was die Kamera von einer Zeichnung wissen muss: die Racks mit Kabeln oder der Netzplan */
export interface Drawing extends Size {
  racks?: Plan["racks"];
  dividers?: Plan["dividers"];
  /** Fester Punkt: Wächst die Zeichnung, bleibt er am Bildschirm stehen */
  origin?: readonly [number, number];
  /** Mitte des ersten Ausschnitts, wenn nicht alles lesbar hineinpasst */
  start?: readonly [number, number];
}

/** Rand um die Zeichnung, wenn alles zu sehen ist */
const EDGE = 16;
const MOST = 2.6;
/** Noch kleiner als „alles“, damit man beim Verschieben Luft hat */
const LESS = 0.6;
/** Darunter ist am Anfang nichts zu erkennen, dann lieber ein lesbarer Ausschnitt */
const READABLE = 0.31;
const START = 0.45;
/** So nah fährt die Ansicht höchstens an einen Weg heran, wenn man nicht selbst näher dran ist */
const NEAR = 0.7;

/** Größter Maßstab, bei dem die ganze Zeichnung zu sehen ist, höchstens Originalgröße */
export const wholeScale = (frame: Size, plan: Size) =>
  Math.min(
    1,
    Math.max(1, frame.width - 2 * EDGE) / plan.width,
    Math.max(1, frame.height - 2 * EDGE) / plan.height,
  );

/** Die Zeichnung geht nie verloren: Ein gutes Stück bleibt immer auf der Fläche. */
function held(at: number, content: number, room: number) {
  const rest = Math.min(content * 0.5, room * 0.4);
  return Math.min(room - rest, Math.max(rest - content, at));
}

export function heldIn({ x, y, scale }: Camera, frame: Size, plan: Size): Camera {
  const next = Math.min(MOST, Math.max(wholeScale(frame, plan) * LESS, scale));
  return {
    x: held(x, plan.width * next, frame.width),
    y: held(y, plan.height * next, frame.height),
    scale: next,
  };
}

/** Alles zeigen: waagerecht in der Mitte, senkrecht eher oben */
export function wholeView(frame: Size, plan: Size): Camera {
  const scale = wholeScale(frame, plan);
  return {
    x: (frame.width - plan.width * scale) / 2,
    y: Math.max(EDGE, Math.min(60, (frame.height - plan.height * scale) / 2)),
    scale,
  };
}

/** Ansicht, die den Ausschnitt ganz zeigt; null, wenn er schon ganz zu sehen ist */
export function viewOf(area: Area, now: Camera, frame: Size, plan: Size): Camera | null {
  const { x, y, scale } = now;
  if (
    x + area.left * scale >= 0 &&
    x + area.right * scale <= frame.width &&
    y + area.top * scale >= 0 &&
    y + area.bottom * scale <= frame.height
  ) {
    return null;
  }
  const next = Math.max(
    wholeScale(frame, plan),
    Math.min(
      (frame.width - 2 * EDGE) / (area.right - area.left),
      (frame.height - 2 * EDGE) / (area.bottom - area.top),
      Math.max(scale, NEAR),
    ),
  );
  return {
    x: frame.width / 2 - ((area.left + area.right) / 2) * next,
    y: frame.height / 2 - ((area.top + area.bottom) / 2) * next,
    scale: next,
  };
}

/** Zoomen um einen Punkt der Fläche, der dabei an seiner Stelle bleibt */
export function zoomedAt(now: Camera, factor: number, at: { x: number; y: number }, least: number) {
  const scale = Math.min(MOST, Math.max(least * LESS, now.scale * factor));
  const ratio = scale / now.scale;
  return { x: at.x - (at.x - now.x) * ratio, y: at.y - (at.y - now.y) * ratio, scale };
}

/**
 * Zwischenschritt einer Fahrt, `part` von 0 bis 1. Der Punkt in der Mitte wandert gerade und der
 * Maßstab gleichmäßig, sonst schwenkt die Ansicht beim Zoomen aus.
 */
export function between(from: Camera, to: Camera, part: number, frame: Size): Camera {
  if (part >= 1) {
    return to;
  }
  const eased = 1 - (1 - part) ** 3;
  const scale = from.scale * (to.scale / from.scale) ** eased;
  const along =
    Math.abs(to.scale / from.scale - 1) < 0.001
      ? eased
      : (scale - from.scale) / (to.scale - from.scale);
  const middle = (room: number, start: number, end: number) => {
    const first = (room / 2 - start) / from.scale;
    const last = (room / 2 - end) / to.scale;
    return room / 2 - (first + ((last - first) * along * to.scale) / scale) * scale;
  };
  return { x: middle(frame.width, from.x, to.x), y: middle(frame.height, from.y, to.y), scale };
}

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const isBelow = (plan: Drawing) => plan.dividers?.some(({ below }) => below) ?? false;
const roomOf = (plan: Drawing) => plan.racks?.[0]?.rack.room.id;

/** Punkt oder Rack, an dem die alte und die neue Zeichnung übereinander gelegt werden */
function commonSpot(before: Drawing, after: Drawing) {
  if (before.origin && after.origin) {
    return { dx: after.origin[0] - before.origin[0], dy: after.origin[1] - before.origin[1] };
  }
  for (const rack of after.racks ?? []) {
    const old = before.racks?.find((entry) => entry.rack.id === rack.rack.id);
    if (old) {
      return { dx: rack.x - old.x, dy: rack.y - old.y };
    }
  }
  return null;
}

export interface View {
  /** Maßstab für Schrift und Strichstärken; folgt der Kamera in Stufen, sonst ruckelt es */
  scale: number;
  /** alles ist zu sehen, so wie „Alles zeigen“ es hinlegt */
  all: boolean;
  least: boolean;
  most: boolean;
}

/**
 * Bewegt die Zeichnung auf der Fläche. Schreibt Lage und Breite direkt an das SVG und meldet nur,
 * was die Oberfläche wissen muss: So zeichnet React nicht bei jedem Bild alles neu.
 */
export class CameraControl {
  private now: Camera = { x: 0, y: 0, scale: 1 };
  private all = true;
  private plan: Drawing | null = null;
  private frame: Size = { width: 0, height: 0 };
  private step = 0;
  private settle = 0;
  /** Ziel der laufenden Fahrt */
  private goal: Area | null = null;
  private shown: View = { scale: 1, all: true, least: false, most: false };

  constructor(
    private readonly box: HTMLElement,
    private readonly drawing: SVGSVGElement,
    private readonly onView: (view: View) => void,
  ) {}

  private put(camera: Camera, all = false) {
    if (!this.plan) {
      return;
    }
    const known = this.frame.width > 0;
    this.now = known ? heldIn(camera, this.frame, this.plan) : { x: 0, y: 0, scale: 1 };
    this.all = all;
    const { x, y, scale } = this.now;
    this.drawing.style.width = `${this.plan.width * scale}px`;
    this.drawing.style.transform = `translate(${x}px, ${y}px)`;
    // Das Punktraster wandert mit, daran sieht man die Bewegung auch auf leerer Fläche
    const grid = 58 * scale * (scale < 0.28 ? 4 : 1);
    this.box.style.backgroundSize = `${grid}px ${grid}px`;
    this.box.style.backgroundPosition = `${x}px ${y}px`;
    this.tell();
  }

  private tell() {
    window.clearTimeout(this.settle);
    const { scale } = this.now;
    const least = this.plan ? wholeScale(this.frame, this.plan) * LESS : 0;
    const drift = Math.abs(scale / this.shown.scale - 1);
    const next: View = {
      scale: drift > 0.12 ? scale : this.shown.scale,
      all: this.all,
      least: this.frame.width > 0 && scale <= least * 1.001,
      most: scale >= MOST * 0.999,
    };
    if (
      Object.keys(next).some((key) => next[key as keyof View] !== this.shown[key as keyof View])
    ) {
      this.shown = next;
      this.onView(next);
    }
    if (next.scale !== scale) {
      this.settle = window.setTimeout(() => {
        this.shown = { ...this.shown, scale };
        this.onView(this.shown);
      }, 90);
    }
  }

  /** Lässt die Ansicht stehen, auch wenn die Zeichnung sich ändert */
  hold() {
    this.stop();
    this.put(this.now);
  }

  /** Hält jede Bewegung an */
  stop() {
    cancelAnimationFrame(this.step);
    this.step = 0;
    this.goal = null;
  }

  destroy() {
    this.stop();
    window.clearTimeout(this.settle);
  }

  private travel(to: Camera, all = false) {
    this.stop();
    if (calm() || document.hidden || this.frame.width === 0) {
      this.put(to, all);
      return;
    }
    const from = this.now;
    const start = performance.now();
    const run = (time: number) => {
      const part = Math.min(1, Math.max(0, (time - start) / 420));
      this.put(between(from, to, part, this.frame), part >= 1 && all);
      this.step = part < 1 ? requestAnimationFrame(run) : 0;
      this.goal = part < 1 ? this.goal : null;
    };
    this.step = requestAnimationFrame(run);
  }

  private begin() {
    if (this.plan) {
      const whole = wholeView(this.frame, this.plan);
      if (whole.scale >= READABLE || this.frame.width === 0) {
        this.put(whole, true);
      } else {
        const { start } = this.plan;
        this.put(
          start
            ? {
                x: this.frame.width / 2 - start[0] * START,
                y: this.frame.height / 2 - start[1] * START,
                scale: START,
              }
            : { x: 0, y: EDGE / 2, scale: START },
        );
      }
    }
  }

  /** Neue Zeichnung: Derselbe Raum bleibt liegen, wo er liegt, ein anderer beginnt von vorn. */
  setPlan(plan: Drawing) {
    const before = this.plan;
    this.plan = plan;
    this.stop();
    const shift = before && commonSpot(before, plan);
    // Am Handy steht zum Weg nur ein Ausschnitt untereinander: eine ganz andere Zeichnung
    const same = before && roomOf(before) === roomOf(plan) && isBelow(before) === isBelow(plan);
    if (!same || !shift) {
      this.begin();
    } else if (this.all) {
      this.put(wholeView(this.frame, plan), true);
    } else {
      const { x, y, scale } = this.now;
      this.put({ x: x - shift.dx * scale, y: y - shift.dy * scale, scale });
    }
  }

  resize(frame: Size) {
    const first = this.frame.width === 0;
    const goal = this.goal;
    this.frame = frame;
    this.stop();
    if (goal) {
      // Die Karte zum Gerät macht die Fläche am Handy höher: Die Fahrt dorthin geht weiter
      this.goTo(goal);
    } else if (first) {
      this.begin();
    } else if (this.all && this.plan) {
      this.put(wholeView(frame, this.plan), true);
    } else {
      this.put(this.now);
    }
  }

  showAll() {
    if (this.plan) {
      this.travel(wholeView(this.frame, this.plan), true);
    }
  }

  goTo(area: Area) {
    const to = this.plan && viewOf(area, this.now, this.frame, this.plan);
    if (to && this.frame.width > 0) {
      this.travel(to);
      this.goal = this.step === 0 ? null : area;
    }
  }

  /** `at` in Koordinaten des Fensters, ohne Angabe die Mitte */
  zoomBy(factor: number, at?: { x: number; y: number }, smooth = false) {
    if (!this.plan) {
      return;
    }
    const box = this.box.getBoundingClientRect();
    const point = at
      ? { x: at.x - box.left, y: at.y - box.top }
      : { x: this.frame.width / 2, y: this.frame.height / 2 };
    const to = zoomedAt(this.now, factor, point, wholeScale(this.frame, this.plan));
    if (smooth) {
      this.travel(to);
    } else {
      this.stop();
      this.put(to);
    }
  }

  moveBy(dx: number, dy: number, smooth = false) {
    const to = { ...this.now, x: this.now.x + dx, y: this.now.y + dy };
    if (smooth) {
      this.travel(to);
    } else {
      this.stop();
      this.put(to);
    }
  }

  /** Nachlauf nach dem Loslassen, Geschwindigkeit in Pixeln je Millisekunde */
  glide(vx: number, vy: number) {
    if (calm() || Math.hypot(vx, vy) < 0.15) {
      return;
    }
    let speed = [vx, vy] as const;
    let last = performance.now();
    const run = (time: number) => {
      const passed = Math.min(40, Math.max(0, time - last));
      last = time;
      const { x, y, scale } = this.now;
      this.put({ x: x + speed[0] * passed, y: y + speed[1] * passed, scale });
      const slower = Math.exp(-passed / 180);
      speed = [speed[0] * slower, speed[1] * slower];
      this.step = Math.hypot(...speed) > 0.02 ? requestAnimationFrame(run) : 0;
    };
    this.step = requestAnimationFrame(run);
  }
}

/** Kamera zur Fläche; `focus` benennt die Auswahl, zu der die Ansicht fährt, `area` ihren Ort. */
export function useCamera(
  box: RefObject<HTMLDivElement | null>,
  drawing: RefObject<SVGSVGElement | null>,
  plan: Drawing,
  focus: string | null,
  area: Area | null,
) {
  const [view, setView] = useState<View>({ scale: 1, all: true, least: false, most: false });
  const control = useRef<CameraControl | null>(null);
  useLayoutEffect(() => {
    if (!box.current || !drawing.current) {
      return;
    }
    const frame = box.current;
    const camera = new CameraControl(frame, drawing.current, setView);
    control.current = camera;
    const measure = () => camera.resize({ width: frame.clientWidth, height: frame.clientHeight });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(frame);
    return () => {
      observer?.disconnect();
      camera.destroy();
      control.current = null;
    };
  }, [box, drawing]);
  useLayoutEffect(() => {
    control.current?.setPlan(plan);
  }, [plan]);
  const reached = useRef<string | null>(null);
  useEffect(() => {
    // Nur bei neuer Auswahl oder neuem Ziel: Sonst zöge jedes Neuladen die Ansicht zurück
    if (area && focus !== reached.current) {
      control.current?.goTo(area);
    }
    reached.current = focus;
  }, [focus, area]);
  const camera = useCallback(() => control.current, []);
  return { view, camera };
}
