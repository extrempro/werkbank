import { Link } from "../../components/Link";
import { devicePath, type RackView, type Side } from "./api";
import { slotsOf, unitText } from "./layout";

/**
 * Ein Rack von vorn oder hinten, Höheneinheiten von unten gezählt. Als Liste von oben nach unten;
 * die Zahlen am Rand sind nur zum Ablesen, die Höheneinheiten stehen im Text jedes Eintrags.
 */
export function RackDrawing({
  view,
  side,
  highlighted,
  onFree,
}: {
  view: RackView;
  side: Side;
  /** Gerät, das hervorgehoben wird (aus „Im Rack zeigen“) */
  highlighted: number | null;
  /** Freien Platz gewählt; ohne Angabe nur zum Ansehen */
  onFree?: (unit: number) => void;
}) {
  const { rack, devices } = view;
  const row = (top: number, count: number) => ({
    gridRow: `${rack.units - top + 1} / span ${count}`,
  });
  return (
    <div className="rack-frame">
      <div className="rack-units" aria-hidden="true">
        {Array.from({ length: rack.units }, (_, index) => (
          <span key={index}>{rack.units - index}</span>
        ))}
      </div>
      <ol className="rack-slots" aria-label={`Rack ${rack.name} von ${side}, von oben nach unten`}>
        {slotsOf(rack.units, devices, side).map((slot) => {
          const units = unitText(slot.from, slot.to);
          const style = row(slot.to, slot.to - slot.from + 1);
          const { device } = slot;
          if (device) {
            const back = device.side !== side;
            return (
              <li
                key={`g${device.id}`}
                style={style}
                data-geraet={device.id}
                data-passiv={device.kind === "patchfeld" || device.kind === "leiste" || undefined}
                data-rueckseite={back || undefined}
              >
                <Link
                  to={devicePath(device.id)}
                  className="rack-device"
                  aria-current={highlighted === device.id ? "true" : undefined}
                >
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
                  onClick={() => onFree(slot.from)}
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
    </div>
  );
}
