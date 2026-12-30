import { createPortal } from "react-dom";
import { useState, type PointerEvent } from "react";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import {
  devicePath,
  type Edge,
  type Mounted,
  type Photo,
  type RackView,
  type Side,
  type Upright,
} from "./api";
import { edgeFrom, rackRows, slotsOf, splitUnits, startIn, unitText } from "./layout";
import { needsRoom, useNamesShown } from "./rackNames";
import { MediaTags, RackName } from "./RackLabels";
import { dropUnits, type Drag } from "./rackDrag";

/** 19 Zoll breit, 1,75 Zoll je Höheneinheit */
const RATIO = 19 / 1.75;
/**
 * Zeigt das Foto etwa genau die Front, füllt es den Platz (die Zeichnung ist nicht ganz
 * maßstäblich). Andere Formate werden nur eingepasst statt verzerrt.
 */
export function fillsPlace(photo: Photo, units: number) {
  const off = photo.width / photo.height / (RATIO / units);
  return off > 0.7 && off < 1.4;
}

type Strip = Pick<Upright, "id" | "name" | "side" | "edge" | "active">;

/** Senkrechte Leisten am linken oder rechten Rand der Zeichnung; ohne Leisten nichts. */
export function Strips({
  strips,
  side,
  at,
  highlighted = null,
  linkTo = devicePath,
}: {
  strips: readonly Strip[];
  /** Seite, von der man auf das Rack schaut */
  side: Side;
  at: Edge;
  highlighted?: number | null;
  linkTo?: (id: number) => string;
}) {
  const here = strips.filter((strip) => edgeFrom(strip, side) === at);
  if (here.length === 0) {
    return null;
  }
  return (
    <ul className="rack-strips" data-rand={at} aria-label={`Seitlich ${at}, senkrecht`}>
      {(at === "links" ? here : [...here].reverse()).map((strip) => {
        const back = strip.side !== side;
        return (
          <li
            key={strip.id}
            data-geraet={strip.id}
            data-passiv={!strip.active || undefined}
            data-rueckseite={back || undefined}
          >
            <Link
              to={linkTo(strip.id)}
              className="rack-strip"
              title={strip.name}
              aria-current={highlighted === strip.id ? "true" : undefined}
            >
              <span>{strip.name}</span>
              <span className="visually-hidden">
                , Steckdosenleiste{back && `, auf der anderen Seite (${strip.side})`}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Ein Rack von vorn oder hinten, Höheneinheiten von unten gezählt. Als Liste von oben nach unten;
 * die Zahlen am Rand sind nur zum Ablesen, die Höheneinheiten stehen im Text jedes Eintrags.
 * Je halbe Höheneinheit eine Zeile; sitzt ein Eintrag nur auf einer halben, wird sie so hoch wie
 * sonst eine ganze, damit man ihn lesen und treffen kann.
 */
export function RackDrawing({
  view,
  side,
  highlighted,
  photos = false,
  freed = null,
  linkTo = devicePath,
  onFree,
  drag = null,
  onGrab,
}: {
  view: RackView;
  side: Side;
  /** Gerät, das hervorgehoben wird (aus „Im Rack zeigen“) */
  highlighted: number | null;
  /** Fotos der Modelle zeigen, wo es welche gibt */
  photos?: boolean;
  /** Platz, aus dem eben ein Gerät ausgebaut wurde */
  freed?: { unit: number; units: number } | null;
  /** Adresse eines Geräts; die Rackansicht hängt an, wohin „Zurück“ führt */
  linkTo?: (id: number) => string;
  /** Freien Platz gewählt; ohne Angabe nur zum Ansehen */
  onFree?: (unit: number) => void;
  /** Gerät, das gerade gezogen wird, auch aus einem anderen Rack */
  drag?: Drag | null;
  onGrab?: (event: PointerEvent<HTMLElement>, device: Mounted) => void;
}) {
  const { rack, devices, upright } = view;
  const names = useNamesShown();
  // Lässt sich ein Bild nicht zeigen, bleibt es bei der gezeichneten Fläche
  const [broken, setBroken] = useState<readonly string[]>([]);
  // Mit einem Mitglied fallen auch die übrigen seines Stacks auf
  const stack = devices.find((device) => device.id === highlighted)?.stack?.id ?? null;
  const slots = slotsOf(rack.units, devices, side);
  const rows = { gridTemplateRows: rackRows(rack.units, splitUnits(slots)) };
  const place = (from: number, units: number) => ({
    gridRow: `${(rack.units + 1 - from - units) * 2 + 1} / span ${units * 2}`,
  });
  const target = drag?.target?.rack === rack.id ? drag.target : null;
  // Wo das Gerät hinpasst, als zusammenhängende Flächen
  const fits: { from: number; to: number }[] = [];
  for (const unit of drag ? dropUnits(view, drag.device) : []) {
    const last = fits.at(-1);
    const to = unit + (drag?.device.units ?? 0);
    if (last && unit <= last.to) {
      last.to = to;
    } else {
      fits.push({ from: unit, to });
    }
  }
  return (
    <div className="rack-frame" data-rack-rahmen={rack.id} data-zieht={drag ? "" : undefined}>
      <Strips strips={upright} side={side} at="links" highlighted={highlighted} linkTo={linkTo} />
      <div className="rack-units" aria-hidden="true" style={rows}>
        {Array.from({ length: rack.units }, (_, index) => (
          <span key={index} data-he={rack.units - index}>
            {rack.units - index}
          </span>
        ))}
      </div>
      <div className="rack-inner">
        <ol
          className="rack-slots"
          data-namen={names ? undefined : "aus"}
          data-lange-namen={
            (names && devices.some(({ name, media }) => needsRoom(name, media.length))) || undefined
          }
          style={rows}
          aria-label={`Rack ${rack.name} von ${side}, von oben nach unten`}
        >
          {slots.map((slot) => {
            const units = unitText(slot.from, slot.units);
            const style = place(slot.from, slot.units);
            const { device } = slot;
            if (device) {
              const back = device.side !== side;
              const image = photos ? device.photos[back ? "hinten" : "vorn"] : null;
              const photo = image && !broken.includes(image.url) ? image : null;
              const own = device.can_edit && onGrab !== undefined;
              return (
                <li
                  key={`g${device.id}`}
                  style={style}
                  data-geraet={device.id}
                  data-passiv={!device.active || undefined}
                  data-rueckseite={back || undefined}
                  data-foto={photo ? true : undefined}
                  data-langer-name={(names && needsRoom(device.name, 0)) || undefined}
                  data-medium={device.media.join("-") || undefined}
                  data-stack={(stack !== null && device.stack?.id === stack) || undefined}
                  data-gezogen={drag?.device.id === device.id || undefined}
                  onPointerDown={own ? (event) => onGrab(event, device) : undefined}
                  onDragStart={own ? (event) => event.preventDefault() : undefined}
                >
                  <Link
                    to={linkTo(device.id)}
                    className="rack-device"
                    aria-current={highlighted === device.id ? "true" : undefined}
                  >
                    {photo && (
                      <img
                        className="rack-photo"
                        data-passt={fillsPlace(photo, device.units) || undefined}
                        src={photo.url}
                        alt=""
                        draggable={false}
                        onError={() => setBroken((current) => [...current, photo.url])}
                      />
                    )}
                    {own && (
                      <span className="rack-grip" onContextMenu={(event) => event.preventDefault()}>
                        <Icon name="griff" small />
                      </span>
                    )}
                    <RackName name={device.name} />
                    {device.stack && (
                      <span className="rack-stack">
                        {device.stack.name} · {device.stack.number}
                      </span>
                    )}
                    <MediaTags media={device.media} />
                    {/* Auf dem Foto wäre die Art nur im Weg */}
                    <span className={photo ? "visually-hidden" : "rack-device-kind"}>
                      {back ? "Rückseite" : device.kind_text}
                      <span className="visually-hidden">, {units}</span>
                    </span>
                  </Link>
                </li>
              );
            }
            const behind = slot.behind
              ? `, ${side === "vorn" ? "hinten" : "vorn"} ${slot.behind}`
              : "";
            return (
              <li key={`f${slot.from}`} style={style}>
                {onFree ? (
                  <button
                    type="button"
                    className="rack-free"
                    aria-label={`${units} frei${behind}, Gerät einbauen`}
                    onClick={() => onFree(startIn(slot))}
                  >
                    {units} frei{behind}
                  </button>
                ) : (
                  <span className="rack-free">
                    {units} frei{behind}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {freed && !drag && (
          <div className="rack-slots rack-places" style={rows} aria-hidden="true">
            <span className="rack-freed" style={place(freed.unit, freed.units)} />
          </div>
        )}
        {drag && (
          <div className="rack-slots rack-places" style={rows} aria-hidden="true">
            {fits.map(({ from, to }) => (
              <span key={from} className="rack-fit" style={place(from, to - from)} />
            ))}
            {target && (
              <span className="rack-target" style={place(target.unit, drag.device.units)}>
                {unitText(target.unit, drag.device.units)}
              </span>
            )}
          </div>
        )}
      </div>
      <Strips strips={upright} side={side} at="rechts" highlighted={highlighted} linkTo={linkTo} />
    </div>
  );
}

/** Das gezogene Gerät am Zeiger, mit dem Platz, an dem es landet. */
export function DragLabel({ drag, racks }: { drag: Drag; racks: readonly RackView[] }) {
  const { device, target } = drag;
  const rack = racks.find((entry) => entry.rack.id === target?.rack)?.rack;
  return createPortal(
    <div
      className="rack-ghost"
      aria-hidden="true"
      style={{ transform: `translate(${drag.x}px, ${drag.y}px) translate(-50%, -160%)` }}
    >
      <strong>{device.name}</strong>
      <span>
        {rack && target
          ? `Rack ${rack.name}, ${unitText(target.unit, device.units)}`
          : "Hier ist kein Platz"}
      </span>
    </div>,
    document.body,
  );
}
