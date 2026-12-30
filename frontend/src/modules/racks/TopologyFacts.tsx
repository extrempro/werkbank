import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { devicePath } from "./api";
import { isMerged, membersIn, roomTexts, type Net, type NetRoom, type NetUnit } from "./topology";

/** Was passiert, wenn ein ganzer Raum ausfällt */
export function RoomFacts({
  net,
  room,
  onUnit,
}: {
  net: Net;
  room: NetRoom;
  onUnit: (id: number) => void;
}) {
  const lists = [
    { title: "Geräte in diesem Raum", units: room.units, open: true },
    { title: "Außerdem ohne Netz", units: room.lost, open: false },
  ].filter(({ units }) => units.length > 0);
  return (
    <>
      {roomTexts(net, room).map((sentence, index) => (
        <p key={index}>
          {sentence}
          {index === 0 && (
            <>
              &nbsp;
              <InfoTip term="racks.netzplan-raum" />
            </>
          )}
        </p>
      ))}
      {lists.map(({ title, units, open }) => (
        <details key={title} className="topo-links" open={open && units.length <= 10}>
          <summary>
            {title} ({units.length})
          </summary>
          <ul>
            {units.map((unit) => (
              <li key={unit.id}>
                <button
                  type="button"
                  className="button-link link-title dns-wrap"
                  onClick={() => onUnit(unit.id)}
                >
                  {unit.name}
                </button>
                {!open && unit.room && <div className="cell-sub">{unit.room.name}</div>}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </>
  );
}

/** Zur Seite des Geräts; ein HA-Verbund in einem Raum besteht aus mehreren */
export function DeviceLinks({ unit, dense = false }: { unit: NetUnit; dense?: boolean }) {
  const devices = isMerged(unit)
    ? membersIn(unit).map(({ device_id, name }) => ({ id: device_id, text: `${name} öffnen` }))
    : [{ id: unit.device_id, text: "Gerät öffnen" }];
  return devices.map(({ id, text }) => (
    <Link
      key={id}
      to={devicePath(id)}
      className={`button button-secondary${dense ? " button-dense" : ""}`}
    >
      {text}
    </Link>
  ));
}
