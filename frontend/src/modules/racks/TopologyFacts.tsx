import { InfoTip } from "../../components/InfoTip";
import {
  issueText,
  lostText,
  placeText,
  STATUS_TEXT,
  upText,
  type Net,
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
export function TopologyFacts({ net, unit }: { net: Net; unit: NetUnit }) {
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
      <p>
        {lostText(net, unit)}&nbsp;
        <InfoTip term="racks.netzplan-ausfall" />
      </p>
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
        {tunnels.length > 0 && (
          <>
            <dt>VPN zu</dt>
            <dd>
              {tunnels.map(({ other, own, far }) => (
                <div key={other.id} className="dns-wrap">
                  {other.name}
                  <div className="cell-sub">
                    {[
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
        <dd>{unit.room ? `${placeText(unit.room)}, ${unit.room.name}` : "in keinem Rack"}</dd>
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
