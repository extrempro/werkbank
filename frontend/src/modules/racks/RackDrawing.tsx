import { createPortal } from "react-dom";
import type { PointerEvent } from "react";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { devicePath, type Mounted, type RackView, type Side } from "./api";
import { slotsOf, startIn, unitText } from "./layout";
import { dropUnits, type Drag } from "./rackDrag";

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
  onFree,
  drag = null,
  onGrab,
}: {
  view: RackView;
  side: Side;
  /** Gerät, das hervorgehoben wird (aus „Im Rack zeigen“) */
  highlighted: number | null;
  /** Freien Platz gewählt; ohne Angabe nur zum Ansehen */
  onFree?: (unit: number) => void;
  /** Gerät, das gerade gezogen wird, auch aus einem anderen Rack */
  drag?: Drag | null;
  onGrab?: (event: PointerEvent<HTMLElement>, device: Mounted) => void;
}) {
  const { rack, devices } = view;
  const slots = slotsOf(rack.units, devices, side);
  const split = new Set(slots.filter((slot) => slot.units === 0.5).map((s) => Math.floor(s.from)));
  const rows = {
    gridTemplateRows: Array.from({ length: rack.units }, (_, index) =>
      split.has(rack.units - index)
        ? "repeat(2, var(--rack-zeile))"
        : "repeat(2, calc(var(--rack-zeile) / 2))",
    ).join(" "),
  };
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
          style={rows}
          aria-label={`Rack ${rack.name} von ${side}, von oben nach unten`}
        >
          {slots.map((slot) => {
            const units = unitText(slot.from, slot.units);
            const style = place(slot.from, slot.units);
            const { device } = slot;
            if (device) {
              const back = device.side !== side;
              const own = device.can_edit && onGrab !== undefined;
              return (
                <li
                  key={`g${device.id}`}
                  style={style}
                  data-geraet={device.id}
                  data-passiv={device.kind === "patchfeld" || device.kind === "leiste" || undefined}
                  data-rueckseite={back || undefined}
                  data-gezogen={drag?.device.id === device.id || undefined}
                  onPointerDown={own ? (event) => onGrab(event, device) : undefined}
                  onDragStart={own ? (event) => event.preventDefault() : undefined}
                >
                  <Link
                    to={devicePath(device.id)}
                    className="rack-device"
                    aria-current={highlighted === device.id ? "true" : undefined}
                  >
                    {own && (
                      <span className="rack-grip" onContextMenu={(event) => event.preventDefault()}>
                        <Icon name="griff" small />
                      </span>
                    )}
                    <span className="rack-device-name">{device.name}</span>
                    <span className="rack-device-kind">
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
