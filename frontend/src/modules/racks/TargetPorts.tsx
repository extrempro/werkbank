import type { DeviceDetail, FreePorts, Port, PortGroup } from "./api";
import { columnsOf } from "./layout";
import { SIDE_NAMES } from "./ModelPhotos";
import { portTitle } from "./parts";

/**
 * Das Gerät am anderen Ende mit seinen Anschlüssen, wie es im Rack aussieht: freie zum Anklicken,
 * belegte ausgegraut. Gruppen, die nicht zum Kabel passen, sind gestrichelt; Strom fehlt.
 */
export function TargetPorts({
  detail,
  free,
  from,
  value,
  onChange,
}: {
  detail: DeviceDetail;
  /** Was der Server an diesem Gerät anbietet */
  free: FreePorts["devices"][number];
  /** Anschluss, an dem das Kabel beginnt */
  from: number;
  /** gewählter Anschluss */
  value: string;
  onChange: (id: string) => void;
}) {
  const open = new Map(free.ports.map((port) => [port.id, port]));
  const fits = (group: PortGroup) => group.ports.some((port) => open.has(port.id));
  const chosen = open.get(Number(value));
  const state = (port: Port, group: PortGroup) => {
    const target = open.get(port.id);
    if (target) {
      return ["frei", target.leads_to && `führt nach ${target.leads_to}`, target.poe];
    }
    if (port.id === from) {
      return ["hier beginnt das Kabel"];
    }
    if (!fits(group)) {
      return ["passt nicht zu diesem Anschluss"];
    }
    return [port.connected ? `belegt, verbunden mit ${port.connected}` : "nicht wählbar"];
  };
  return (
    <div className="field-wide target-device" role="group" aria-label={`Anschluss an ${free.name}`}>
      <p className="target-head">
        <strong>{free.name}</strong>
        <span className="small">{[free.room, free.place].filter(Boolean).join(", ")}</span>
      </p>
      {detail.ports
        .filter((group) => group.kind !== "strom" || fits(group))
        .map((group) => (
          <div key={group.id} className="target-group" data-passt={fits(group) || undefined}>
            <p className="small">
              {SIDE_NAMES[group.side]}, {group.kind_text}:{" "}
              {fits(group)
                ? `${group.ports.filter((port) => open.has(port.id)).length} von ${group.ports.length} frei`
                : "passt nicht zu diesem Anschluss"}
            </p>
            <ul className="port-tiles">
              {columnsOf(group).map((column) => (
                <li key={column[0]?.id} className="port-column">
                  {column.map((port) => {
                    const text = [`${group.kind_text} ${port.name}`, port.label]
                      .concat(state(port, group))
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <button
                        key={port.id}
                        type="button"
                        className="port-tile"
                        data-art={group.kind}
                        data-belegt={port.connected ? true : undefined}
                        aria-pressed={String(port.id) === value}
                        aria-label={text}
                        title={text}
                        disabled={!open.has(port.id)}
                        onClick={() => onChange(String(port.id))}
                      >
                        {port.number}
                      </button>
                    );
                  })}
                </li>
              ))}
            </ul>
          </div>
        ))}
      <p role="status">
        {chosen ? (
          <>
            Gewählt: <strong>{portTitle("", chosen.name)}</strong>
            {[chosen.label, chosen.poe, chosen.leads_to && `führt nach ${chosen.leads_to}`]
              .filter(Boolean)
              .map((part) => `, ${part}`)}
          </>
        ) : (
          "Klick einen freien Anschluss an."
        )}
      </p>
    </div>
  );
}
