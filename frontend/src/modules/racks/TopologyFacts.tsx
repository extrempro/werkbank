import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { devicePath } from "./api";
import {
  issueText,
  isMerged,
  membersIn,
  lostTexts,
  placeText,
  roomTexts,
  STATUS_TEXT,
  upText,
  type Net,
  type NetRoom,
  type NetUnit,
  type Seen,
} from "./topology";

function Connection({ seen: { link, other, ends } }: { seen: Seen }) {
  return (
    <li>
      <strong className="dns-wrap">{other.name}</strong>
      {ends.map((end, index) => (
        <div key={index} className="cell-sub">
          {[
            end.own ? `Anschluss ${end.own}` : "Anschluss unbekannt",
            end.far && `dort ${end.far}`,
            STATUS_TEXT[end.status],
          ]
            .filter(Boolean)
            .join(", ")}
        </div>
      ))}
      {(link.all_vlans || link.vlans.length > 0) && (
        <div className="cell-sub">
          {link.all_vlans ? "Alle VLANs" : `VLANs ${link.vlans.join(", ")}`}
        </div>
      )}
    </li>
  );
}

/** So viele Punkte zu klären stehen beim Gerät */
const ISSUES = 5;

/** Angaben zu einem Gerät in Worten, in der Karte am Netzplan und im Blatt der Liste */
export function TopologyFacts({
  net,
  unit,
  onRoom,
}: {
  net: Net;
  unit: NetUnit;
  /** Ausfall des ganzen Raums zeigen */
  onRoom: (id: number) => void;
}) {
  const issues = net.issues(unit);
  const links = net.all(unit);
  const tunnels = net.tunnels(unit);
  return (
    <>
      {issues.length > 0 && (
        <div className="hint-box hint-warn">
          {issues.slice(0, ISSUES).map((issue, index) => (
            <p key={index}>{issueText(issue)}</p>
          ))}
          {issues.length > ISSUES && <p>+ {issues.length - ISSUES} weitere</p>}
        </div>
      )}
      <p>{upText(net, unit)}</p>
      {lostTexts(net, unit).map((sentence, index) => (
        <p key={index}>
          {sentence}
          {index === 0 && (
            <>
              &nbsp;
              <InfoTip term={unit.ha ? "racks.netzplan-ha" : "racks.netzplan-ausfall"} />
            </>
          )}
        </p>
      ))}
      {links.length > 0 && (
        <details className="topo-links">
          <summary>
            {links.length === 1 ? "1 Verbindung" : `${links.length} Verbindungen`} ansehen
          </summary>
          <ul>
            {links.map((seen) => (
              <Connection key={seen.link.id} seen={seen} />
            ))}
          </ul>
        </details>
      )}
      <dl className="topo-facts">
        {unit.ha && (
          <>
            <dt>HA-Verbund</dt>
            <dd>
              {unit.ha.members.map(({ device_id, name, room, active }) => (
                <div key={device_id} className="dns-wrap">
                  {name}
                  <div className="cell-sub">
                    {[
                      active && "aktiv beim letzten Abruf",
                      !isMerged(unit) && (room || "ohne Raum"),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                </div>
              ))}
            </dd>
          </>
        )}
        {tunnels.length > 0 && (
          <>
            <dt>VPN zu</dt>
            <dd>
              {tunnels.map(({ other, name, own, far, way, kind }) => (
                <div key={`${other.id}-${kind}`} className="dns-wrap">
                  {name}
                  <div className="cell-sub">
                    {[
                      way && `über ${way}`,
                      own.length > 0 && `Tunnel ${own.join(", ")}`,
                      far.length > 0 && `dort ${far.join(", ")}`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                </div>
              ))}
            </dd>
          </>
        )}
        {unit.model && (
          <>
            <dt>Modell</dt>
            <dd>{unit.model}</dd>
          </>
        )}
        <dt>Ort</dt>
        <dd>
          {unit.room ? `${placeText(unit.room)}, ${unit.room.name}` : "in keinem Rack"}
          {unit.room && (
            <div>
              <button
                type="button"
                className="button button-ghost button-dense"
                onClick={() => onRoom(unit.room?.id ?? 0)}
              >
                Ausfall des Raums zeigen
              </button>
            </div>
          )}
        </dd>
        {unit.read_at && (
          <>
            <dt>Gelesen</dt>
            <dd>
              {new Date(unit.read_at).toLocaleString("de", {
                dateStyle: "short",
                timeStyle: "short",
              })}
            </dd>
          </>
        )}
      </dl>
    </>
  );
}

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
export function DeviceLinks({ unit }: { unit: NetUnit }) {
  const devices = isMerged(unit)
    ? membersIn(unit).map(({ device_id, name }) => ({ id: device_id, text: `${name} öffnen` }))
    : [{ id: unit.device_id, text: "Gerät öffnen" }];
  return devices.map(({ id, text }) => (
    <Link key={id} to={devicePath(id)} className="button button-secondary">
      {text}
    </Link>
  ));
}
