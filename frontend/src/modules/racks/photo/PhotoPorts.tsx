import { useEffect, useRef, useState, type ComponentProps, type PointerEvent } from "react";
import { Segmented } from "../../../components/Field";
import { Icon } from "../../../components/Icon";
import { PORTS_MAX } from "../api";
import type { PortForm } from "../plugs";
import { PortDrawing, PortFormChoice } from "../PortForms";
import { clickedAt, Handle } from "./Handle";
import type { Hole } from "./holes";
import { blockOf, linesOf, parted } from "./layout";
import { PhotoPicture } from "./PhotoPicture";
import type { Pixels, Point } from "./pixels";
import { PortCard } from "./PortCard";
import { blockWith, guessCount, holds, shownUnits, snap, type Block } from "./search";
import { soon, type Look } from "./work";

const COLORS = 4;
/** Ein kürzerer Zug ist ein Klick; in Bildpunkten des Fotos */
const DRAG_MIN = [24, 14] as const;
/** Rahmen für die Tastatur, am Anfang in der Mitte */
const START: [Point, Point] = [
  [0.4, 0.3],
  [0.6, 0.7],
];

const place = (hole: Hole) => ({
  left: `${hole.x * 100}%`,
  top: `${hole.y * 100}%`,
  width: `${hole.w * 100}%`,
  height: `${hole.h * 100}%`,
});
const boxOf = ([a, b]: readonly [Point, Point]): Hole => ({
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
  w: Math.abs(a[0] - b[0]),
  h: Math.abs(a[1] - b[1]),
});
const inside = ([x, y]: Point): Point => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];

/** Was gerade eingezeichnet wird */
interface Setting {
  form: PortForm;
  /** Block, in den die Anschlüsse kommen; null: noch keiner */
  target: number | null;
  /** Rahmen mit zwei Griffen, für die Tastatur */
  corners: [Point, Point] | null;
}

/** Zeichnung aus dem Foto; sie entsteht nach jeder Änderung neu, bis dahin bleibt die letzte */
function useDrawing(wanted: boolean, blocks: readonly Block[], front: Pixels, make: () => Pixels) {
  const [drawn, setDrawn] = useState<Pixels | null>(null);
  const latest = useRef(make);
  useEffect(() => {
    latest.current = make;
  });
  useEffect(() => {
    let current = true;
    if (wanted) {
      void soon().then(() => current && setDrawn(latest.current()));
    }
    return () => {
      current = false;
    };
  }, [wanted, blocks, front]);
  return wanted ? drawn : null;
}

/** Neue Anschlüsse in den gewählten Block oder als neuer; ab da kommen weitere dazu */
function withPorts(
  blocks: readonly Block[],
  { form, target }: Setting,
  holes: Hole[],
  rows: number,
  frame?: Hole,
): { blocks: Block[]; id: number } {
  const into = blocks.find((block) => block.id === target);
  if (into) {
    const all = [...into.holes, ...holes].slice(0, PORTS_MAX);
    const next: Block = {
      ...into,
      holes: all,
      rows: Math.max(into.rows, linesOf(all)),
      order: "eigene",
      frame: undefined,
    };
    return { blocks: blocks.map((block) => (block === into ? next : block)), id: into.id };
  }
  const { kind, plug } = form;
  const order = frame ? "wechsel" : "eigene";
  const block = blockWith({ kind, plug, rows, order, holes, frame });
  return { blocks: [...blocks, block], id: block.id };
}

/** Was gewählt ist und was sich an den Blöcken ändert. Verschwindet dabei der gedrückte Knopf, geht
 * der Fokus zur Überschrift. */
function useEditing({
  front,
  units,
  blocks,
  asked,
  onStop,
  onChange,
}: Pick<
  ComponentProps<typeof PhotoPorts>,
  "front" | "units" | "blocks" | "asked" | "onStop" | "onChange"
>) {
  const ratio = front.width / front.height;
  const heading = useRef<HTMLHeadingElement>(null);
  const checking = blocks.find((block) => block.check)?.id ?? null;
  const [picked, setPicked] = useState(checking);
  const [number, setNumber] = useState<number | null>(null);
  const [setting, setSetting] = useState<Setting | null>(null);
  const [palette, setPalette] = useState(false);
  // Nach „Übernehmen“ klappt auf, was noch zu prüfen ist
  const shown = picked ?? (asked ? checking : null);

  const pick = (id: number | null, port: number | null = null) => {
    setPicked(id);
    setNumber(port);
  };
  const begin = (form: PortForm, target: number | null = null) => {
    setSetting({ form, target, corners: null });
    setPalette(false);
    pick(null);
  };
  const end = () => {
    pick(setting?.target ?? null);
    setSetting(null);
    heading.current?.focus();
  };
  useEffect(() => {
    onStop(setting ? end : null);
    return () => onStop(null);
  });
  const add = (holes: Hole[], rows: number, frame?: Hole) => {
    const next = withPorts(blocks, setting!, holes, rows, frame);
    onChange(next.blocks);
    return next.id;
  };
  const addFrame = (frame: Hole) => {
    const { count, rows } = guessCount(front, shownUnits(front, units), frame, setting!.form);
    const id = add(blockOf(frame, count, rows, ratio), rows, frame);
    setSetting(null);
    pick(id);
    heading.current?.focus();
  };
  const addPort = (point: Point) => {
    if (blocks.some((block) => block.holes.some((hole) => holds(hole, point)))) {
      return;
    }
    const id = add([snap(front, shownUnits(front, units), point, setting!.form)], 1);
    setSetting({ ...setting!, target: id });
  };
  const change = (id: number, next: Partial<Block> | null) => {
    onChange(
      blocks.flatMap((block) => (block.id !== id ? [block] : next ? [{ ...block, ...next }] : [])),
    );
    if (next?.check === false) {
      // Beantwortet: gleich weiter zum Nächsten, das noch zu prüfen ist
      pick(blocks.find((block) => block.check && block.id !== id)?.id ?? id);
      heading.current?.focus();
    }
    if (!next) {
      pick(null);
      heading.current?.focus();
    }
  };
  const part = (id: number, at: readonly number[]) => {
    onChange(
      blocks.flatMap((block) =>
        block.id === id
          ? parted({ ...block, order: "eigene", frame: undefined }, at).map(blockWith)
          : [block],
      ),
    );
    pick(null);
    heading.current?.focus();
  };
  return {
    heading,
    checking,
    shown,
    number,
    setNumber,
    setting,
    setSetting,
    palette,
    setPalette,
    pick,
    begin,
    end,
    addFrame,
    addPort,
    change,
    part,
  };
}

/** Schritt „Anschlüsse“: das Bild mit Nummern, eine Karte je Art und das Einzeichnen */
export function PhotoPorts({
  front,
  units,
  blocks,
  look,
  canDraw,
  drawing,
  asked,
  onStop,
  onLook,
  onChange,
}: {
  front: Pixels;
  units: number;
  blocks: Block[];
  look: Look;
  /** Aus dem gespeicherten Foto entsteht keine Zeichnung: Es ist vielleicht schon eine */
  canDraw: boolean;
  drawing: () => Pixels;
  /** „Übernehmen“ wurde gedrückt, solange etwas zu prüfen ist */
  asked: boolean;
  /** meldet, womit Esc das Einzeichnen beendet; null: Es wird nichts eingezeichnet */
  onStop: (end: (() => void) | null) => void;
  onLook: (look: Look) => void;
  onChange: (blocks: Block[]) => void;
}) {
  const ratio = front.width / front.height;
  const editing = useEditing({ front, units, blocks, asked, onStop, onChange });
  const { heading, checking, shown, number, setNumber, setting, setSetting } = editing;
  const { palette, setPalette, pick, begin, end, addFrame, addPort, change, part } = editing;
  const drawn = useDrawing(look === "zeichnung", blocks, front, drawing);
  const target = blocks.find((block) => block.id === setting?.target);
  return (
    <div className="photo-ports">
      <div className="photo-ports-head">
        <h3 ref={heading} tabIndex={-1}>
          {setting
            ? `${setting.form.name} einzeichnen`
            : checking !== null
              ? "Stimmt das so?"
              : blocks.length > 0
                ? "Anschlüsse im Bild"
                : "Welche Anschlüsse sind zu sehen?"}
        </h3>
        {canDraw && (
          <Segmented<Look>
            compact
            label="Darstellung"
            value={look}
            options={[
              { value: "foto", label: "Foto" },
              { value: "zeichnung", label: "Gezeichnet" },
            ]}
            onChange={onLook}
          />
        )}
      </div>
      <Stage
        pixels={drawn ?? front}
        blocks={blocks}
        picked={shown}
        number={number}
        setting={setting}
        onPick={pick}
        onPort={addPort}
        onFrame={addFrame}
        onCorners={(corners) => setSetting({ ...setting!, corners })}
      />
      {setting ? (
        <SettingBar
          setting={setting}
          count={target?.holes.length ?? 0}
          onFrame={() => setSetting({ ...setting, corners: START })}
          onTake={() => addFrame(boxOf(setting.corners!))}
          onDone={end}
        />
      ) : (
        <>
          {blocks.length > 0 && (
            <ul className="photo-cards">
              {blocks.map((block, index) => (
                <PortCard
                  key={block.id}
                  block={block}
                  color={index % COLORS}
                  open={shown === block.id}
                  number={shown === block.id ? number : null}
                  ratio={ratio}
                  onToggle={() => pick(shown === block.id ? null : block.id)}
                  onNumber={setNumber}
                  onChange={(next) => change(block.id, next)}
                  onMore={(form) => begin(form, block.id)}
                  onPart={(at) => part(block.id, at)}
                />
              ))}
            </ul>
          )}
          {palette || blocks.length === 0 ? (
            <section className="photo-palette" aria-label="Was willst du einzeichnen?">
              <PortFormChoice onPick={begin} />
              {blocks.length > 0 && (
                <div className="actions">
                  <button
                    type="button"
                    className="button button-ghost"
                    onClick={() => {
                      setPalette(false);
                      heading.current?.focus();
                    }}
                  >
                    Doch nichts einzeichnen
                  </button>
                </div>
              )}
            </section>
          ) : (
            <div className="actions">
              <button
                type="button"
                className="button button-secondary with-icon"
                onClick={() => {
                  setPalette(true);
                  pick(null);
                  heading.current?.focus();
                }}
              >
                <Icon name="plus" small />
                Weitere Anschlüsse einzeichnen
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Das Bild mit den Nummern. Beim Einzeichnen: Klick setzt einen Anschluss, Ziehen einen Rahmen */
function Stage({
  pixels,
  blocks,
  picked,
  number,
  setting,
  onPick,
  onPort,
  onFrame,
  onCorners,
}: {
  pixels: Pixels;
  blocks: readonly Block[];
  picked: number | null;
  number: number | null;
  setting: Setting | null;
  onPick: (id: number, number: number) => void;
  onPort: (point: Point) => void;
  onFrame: (frame: Hole) => void;
  onCorners: (corners: [Point, Point]) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<[Point, Point] | null>(null);
  const corners = setting?.corners;
  const drawing = setting !== null && !corners;
  const at = (event: PointerEvent<HTMLElement>) => inside(clickedAt(event));
  const drop = (event: PointerEvent<HTMLElement>) => {
    if (!drag) {
      return;
    }
    setDrag(null);
    const end = at(event);
    const frame = boxOf([drag[0], end]);
    const wide = frame.w * pixels.width > DRAG_MIN[0] && frame.h * pixels.height > DRAG_MIN[1];
    if (wide) {
      onFrame(frame);
    } else {
      onPort(end);
    }
  };
  const click = (point: Point) => {
    for (const block of blocks) {
      const index = block.holes.findIndex((hole) => holds(hole, point));
      if (index >= 0) {
        onPick(block.id, index + 1);
        return;
      }
    }
  };
  const frame = corners ?? drag;
  const framing = Boolean(corners);
  // Der Knopf „Rahmen mit Pfeiltasten setzen“ ist weg; weiter geht es an der ersten Ecke
  useEffect(() => {
    if (framing) {
      stage.current?.querySelector("button")?.focus();
    }
  }, [framing]);
  return (
    <div
      ref={stage}
      className="photo-stage photo-ports-stage"
      data-setting={drawing || undefined}
      onClick={setting ? undefined : (event) => click(clickedAt(event))}
      // Der Fokus bleibt beim Einzeichnen auf „Fertig“, statt mit dem Klick verloren zu gehen
      onMouseDown={drawing ? (event) => event.preventDefault() : undefined}
      onPointerDown={(event) => {
        if (drawing && event.button === 0) {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setDrag([at(event), at(event)]);
        }
      }}
      onPointerMove={(event) => drag && setDrag([drag[0], at(event)])}
      onPointerUp={drop}
      onPointerCancel={() => setDrag(null)}
    >
      <PhotoPicture pixels={pixels} label="Zugeschnittenes Foto" />
      {blocks.map((block, index) =>
        block.holes.map((hole, port) => (
          <span
            key={`${block.id}-${port}`}
            className="photo-port"
            data-color={index % COLORS}
            data-faint={(picked !== null && picked !== block.id) || undefined}
            data-picked={(picked === block.id && number === port + 1) || undefined}
            style={place(hole)}
            aria-hidden="true"
          >
            <span>{port + 1}</span>
          </span>
        )),
      )}
      {frame && (
        <span className="photo-port-frame" style={place(boxOf(frame))} aria-hidden="true" />
      )}
      {corners?.map((point, index) => (
        <Handle
          key={index}
          label={index === 0 ? "Rahmen, erste Ecke" : "Rahmen, zweite Ecke"}
          point={point}
          low={index === 1}
          step={[0.002, 0.01]}
          onMove={(next) => onCorners(index === 0 ? [next, corners[1]] : [corners[0], next])}
        />
      ))}
    </div>
  );
}

function SettingBar({
  setting: { form, corners },
  count,
  onFrame,
  onTake,
  onDone,
}: {
  setting: Setting;
  /** schon gesetzte Anschlüsse */
  count: number;
  onFrame: () => void;
  onTake: () => void;
  onDone: () => void;
}) {
  const done = useRef<HTMLButtonElement>(null);
  // Die Auswahl der Art ist gerade verschwunden
  useEffect(() => done.current?.focus(), []);
  const frame = corners && boxOf(corners);
  return (
    <div className="photo-setting">
      <PortDrawing art={form.key} />
      <p role="status">
        {corners ? (
          "Schieb die beiden Ecken so, dass der Rahmen alle gleichen Anschlüsse umschließt. Die Anzahl stellst du danach ein."
        ) : (
          <>
            <strong>Klick im Bild auf jeden Anschluss.</strong> Sind es viele nebeneinander, zieh
            einen Rahmen um alle.
          </>
        )}
        {count > 0 && ` Auf dem Bild: ${count}.`}
      </p>
      <div className="actions">
        {corners ? (
          <button
            key="nehmen"
            type="button"
            className="button button-primary"
            disabled={!frame || Math.min(frame.w, frame.h) < 0.01}
            onClick={onTake}
          >
            Rahmen nehmen
          </button>
        ) : (
          <button key="rahmen" type="button" className="button button-secondary" onClick={onFrame}>
            Rahmen mit Pfeiltasten setzen
          </button>
        )}
        <button
          ref={done}
          type="button"
          className={corners ? "button button-ghost" : "button button-primary"}
          onClick={onDone}
        >
          {corners ? "Abbrechen" : "Fertig"}
        </button>
      </div>
    </div>
  );
}
