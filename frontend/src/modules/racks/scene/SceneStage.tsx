import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useMediaQuery } from "../../../components/FilterBar";
import { IconButton } from "../../../components/IconButton";
import { portTitle } from "../parts";
import type { Section, Trace, Wire } from "../cableLayout";
import { artOf } from "../CablePlan";
import type { Choice } from "../CableStage";
import { SceneLost } from "./SceneLost";
import { RackScene, type Hit3, type Look, type SceneState } from "./RackScene";
import { spaceOf, type Space } from "./space";

const LOOKS: Record<Look, string> = { schraeg: "Schräg", vorn: "Vorn", hinten: "Hinten" };

type Theme = SceneState["theme"];
const themeNow = (): Theme =>
  document.documentElement.dataset.theme === "dunkel" ? "dunkel" : "hell";

/** Hell oder dunkel, auch wenn man es bei offener Ansicht umstellt */
function useTheme(): Theme {
  const [theme, setTheme] = useState(themeNow);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(themeNow()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}

/** Text neben dem Zeiger */
function hitText(hit: Hit3, space: Space, wires: readonly Wire[]): string {
  if (hit.sign) {
    return "rack" in hit.sign ? "Herangehen" : "Raum öffnen";
  }
  const spot = hit.port === undefined ? undefined : space.ports.get(hit.port);
  if (spot) {
    const free =
      spot.port.cable_id === null && !wires.some((w) => [w.a, w.b].includes(spot.port.id));
    return `${portTitle(spot.device.name, spot.port.name)}${free ? " (frei)" : ""}`;
  }
  if (hit.wire) {
    return wires.find((wire) => wire.key === hit.wire)?.name ?? "";
  }
  return space.devices.find(({ device }) => device.id === hit.device)?.device.name ?? "";
}

export interface SceneProps {
  sections: readonly Section[];
  /** ganz gezeigte Räume */
  whole: ReadonlySet<number>;
  /** Kabel, die zu Schildern am Rand führen */
  exits: readonly Wire[];
  wires: readonly Wire[];
  trace: Trace | null;
  choice: Choice;
  full: boolean;
  onChoose: (choice: Choice) => void;
  onRoom: (room: number) => void;
  onFull: () => void;
  onFlat: () => void;
}

/** Ansicht in 3D mit allem, was man darin tun kann. Wird erst beim Öffnen geladen. */
export default function SceneStage({
  sections,
  whole,
  exits,
  wires,
  trace,
  choice,
  full,
  onChoose,
  onRoom,
  onFull,
  onFlat,
}: SceneProps) {
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<RackScene | null>(null);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const active = useRef(false);
  const [failed, setFailed] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [hint, setHint] = useState(false);
  const theme = useTheme();
  const touchOnly = useMediaQuery("(pointer: coarse)");
  const space = useMemo(() => spaceOf(sections, exits), [sections, exits]);
  const device = choice.device ?? space.ports.get(choice.port ?? 0)?.device.id ?? null;

  useEffect(() => {
    if (!hint) {
      return;
    }
    const timer = window.setTimeout(() => setHint(false), 1600);
    return () => window.clearTimeout(timer);
  }, [hint]);

  const onWheel = useEffectEvent((event: WheelEvent) => {
    const allowed = event.ctrlKey || event.metaKey || active.current || full;
    scene.current?.allowWheel(allowed);
    setHint(!allowed);
    setTip(null);
  });
  const onTouch = useEffectEvent((event: TouchEvent) => {
    if (event.touches.length > 1 || full) {
      event.preventDefault();
    }
  });
  useEffect(() => {
    const frame = box.current;
    if (!frame) {
      return;
    }
    let made: RackScene | null = null;
    try {
      made = new RackScene(frame, artOf);
    } catch {
      // Ohne WebGL (abgeschaltet, alte Grafik) bleibt die flache Ansicht
      const timer = window.setTimeout(() => setFailed(true));
      return () => window.clearTimeout(timer);
    }
    scene.current = made;
    const wheel = (event: WheelEvent) => onWheel(event);
    const touch = (event: TouchEvent) => onTouch(event);
    // Vor der Steuerung von three.js, sonst käme die Erlaubnis zu spät
    frame.addEventListener("wheel", wheel, { capture: true, passive: true });
    frame.addEventListener("touchmove", touch, { passive: false });
    return () => {
      frame.removeEventListener("wheel", wheel, { capture: true });
      frame.removeEventListener("touchmove", touch);
      made.destroy();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    scene.current?.update({ space, wires, whole, trace, device, theme });
  }, [space, wires, whole, trace, device, theme]);
  useEffect(() => {
    // Wie in der flachen Ansicht: Senkrechtes Wischen gehört außerhalb des Vollbilds der Seite
    if (scene.current) {
      scene.current.canvas.style.touchAction = full ? "none" : "pan-y";
    }
  }, [full]);

  const onUp = (event: PointerEvent) => {
    const from = pressed.current;
    pressed.current = null;
    if (!from || event.button !== 0) {
      return;
    }
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > 6) {
      return;
    }
    const hit = scene.current?.hitAt(event.clientX, event.clientY);
    if (hit?.sign) {
      if ("rack" in hit.sign) {
        scene.current?.toRack(hit.sign.rack);
      } else {
        onRoom(hit.sign.room);
      }
      return;
    }
    const wire = wires.find(({ key }) => key === hit?.wire);
    const port = wire ? (space.ports.has(wire.a) ? wire.a : wire.b) : (hit?.port ?? null);
    const spot = port === null ? undefined : space.ports.get(port);
    onChoose({ device: spot?.device.id ?? hit?.device ?? null, port });
  };
  const onMove = (event: PointerEvent) => {
    const frame = box.current?.getBoundingClientRect();
    if (event.pointerType !== "mouse" || event.buttons !== 0 || !frame) {
      setTip(null);
      return;
    }
    const hit = scene.current?.hitAt(event.clientX, event.clientY);
    const text = hit ? hitText(hit, space, wires) : "";
    setTip(
      text
        ? {
            x: Math.max(0, Math.min(event.clientX - frame.left, frame.width - 300)),
            y: event.clientY - frame.top,
            text,
          }
        : null,
    );
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target !== event.currentTarget) {
      return;
    }
    const turn = {
      ArrowLeft: [-0.15, 0],
      ArrowRight: [0.15, 0],
      ArrowUp: [0, -0.1],
      ArrowDown: [0, 0.1],
    }[event.key];
    if (turn) {
      scene.current?.turnBy(turn[0] ?? 0, turn[1] ?? 0);
    } else if (event.key === "+" || event.key === "-") {
      scene.current?.zoomBy(event.key === "+" ? 1.25 : 0.8);
    } else if (event.key === "0") {
      scene.current?.look("schraeg");
    } else {
      return;
    }
    event.preventDefault();
  };

  if (failed) {
    return <SceneLost onFlat={onFlat}>Dieser Browser kann die 3D-Ansicht nicht zeigen.</SceneLost>;
  }
  return (
    <div className="cable-stage">
      <div
        ref={box}
        className="cable-scene"
        data-zeigt={tip ? "" : undefined}
        tabIndex={0}
        role="img"
        aria-label="Racks in 3D mit ihren Kabeln. Dieselben Wege findest du über die Auswahl „Gerät“. Pfeiltasten drehen, Plus und Minus zoomen."
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          pressed.current = { x: event.clientX, y: event.clientY };
          active.current = event.pointerType === "mouse";
          setHint(false);
          setTip(null);
        }}
        onPointerUp={onUp}
        onPointerCancel={() => (pressed.current = null)}
        onPointerMove={onMove}
        onPointerLeave={(event) => {
          active.current &&= event.buttons !== 0;
          setTip(null);
        }}
        onContextMenu={(event) => event.preventDefault()}
      />
      <div className="cable-foot">
        <p className="small">
          {touchOnly
            ? "Antippen zeigt einen Weg. Seitlich wischen dreht, zwei Finger zoomen und verschieben."
            : "Klick zeigt einen Weg, Ziehen dreht, rechts ziehen verschiebt. Nach einem Klick zoomt das Mausrad."}
        </p>
        <div className="actions">
          {device !== null && (
            <button
              type="button"
              className="chip chip-filter"
              onClick={() => scene.current?.toDevice(device)}
            >
              Zum Gerät
            </button>
          )}
          {(Object.keys(LOOKS) as Look[]).map((look) => (
            <button
              key={look}
              type="button"
              className="chip chip-filter"
              onClick={() => scene.current?.look(look)}
            >
              {LOOKS[look]}
            </button>
          ))}
          <button type="button" className="chip chip-filter" aria-pressed={full} onClick={onFull}>
            Vollbild
          </button>
          <IconButton
            icon="minus"
            label="Verkleinern"
            onClick={() => scene.current?.zoomBy(0.75)}
          />
          <IconButton icon="plus" label="Vergrößern" onClick={() => scene.current?.zoomBy(1.33)} />
        </div>
      </div>
      {hint && (
        <span className="cable-hint" aria-hidden="true">
          Erst in die Ansicht klicken, dann zoomt das Mausrad
        </span>
      )}
      {tip && (
        <span
          className="cable-tip"
          aria-hidden="true"
          style={{ left: tip.x + 14, top: tip.y + 18 }}
        >
          {tip.text}
        </span>
      )}
    </div>
  );
}
