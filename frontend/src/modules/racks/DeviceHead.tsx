import { formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { Link } from "../../components/Link";
import { SiteTag } from "../../components/SiteTag";
import { convertPath } from "../../navigation";
import { Responsible } from "../network/Responsible";
import { anyRoomPath, type DeviceDetail } from "./api";
import { besidePath } from "./DeviceStack";
import { roomLabel } from "./parts";
import { mainPorts, portCount } from "./portVlans";
import { RoleTag } from "./RoleTag";
import { STATE_NAMES, type SwitchVlansDetail } from "./vlanCheckApi";

/** „23 belegt, 25 frei“ */
function PortUse({ detail }: { detail: DeviceDetail }) {
  const ports = mainPorts(detail.ports);
  const used = ports.filter((port) => port.connected).length;
  return ports.length === 0 ? (
    <span className="budget-muted">–</span>
  ) : (
    <>
      {used} belegt, {ports.length - used} frei
    </>
  );
}

/** Stand des Gelesenen; „stimmt überein“ nur, wenn wirklich etwas verglichen ist und nichts abweicht */
function ReadState({ read }: { read: SwitchVlansDetail }) {
  const state = read.source?.state ?? "aktuell";
  if (state !== "aktuell") {
    return <span className="pill pill-warn">{STATE_NAMES[state]}</span>;
  }
  if (read.auto) {
    return read.open === 0 ? <span className="pill pill-ok">übernommen</span> : null;
  }
  const same = read.matching.length > 0 && read.deviations.length === 0 && read.offer === 0;
  return same ? <span className="pill pill-ok">stimmt überein</span> : null;
}

/** Das Wichtigste zum Gerät, über den Reitern und damit auf jedem zu sehen. */
export function DeviceHead({
  detail,
  read,
  cassettes,
}: {
  detail: DeviceDetail;
  read: SwitchVlansDetail | null;
  /** Nur am Kassettenrahmen: wie viele gesteckt und frei sind */
  cassettes: string | null;
}) {
  const { device, stack, addresses } = detail;
  const main = addresses.find((entry) => entry.management) ?? addresses[0];
  const source = read?.source;
  const master = stack?.members.find((member) => member.master);
  return (
    <dl className="device-head">
      {main && (
        <div>
          <dt>{main.management ? "Verwaltungsadresse" : "IP-Adresse"}</dt>
          <dd>
            <span className="mono dns-wrap">{main.address}</span>
            <CopyButton value={main.address} label={`${main.address} kopieren`} />
          </dd>
        </div>
      )}
      {detail.site_ref && (
        <div>
          <dt>Standort</dt>
          <dd>
            <SiteTag site={detail.site_ref} />
          </dd>
        </div>
      )}
      {device.standing && (
        <div>
          <dt>Steht in</dt>
          <dd>
            <span>
              <Link to={anyRoomPath(device.standing.room)}>{roomLabel(device.standing.room)}</Link>
              {`, ${device.standing.room.floor}`}
            </span>
          </dd>
        </div>
      )}
      {device.standing?.spot && (
        <div>
          <dt>Wo im Raum</dt>
          <dd className="dns-wrap">{device.standing.spot}</dd>
        </div>
      )}
      {device.role && (
        <div>
          <dt>Rolle</dt>
          <dd>
            <RoleTag role={device.role} />
          </dd>
        </div>
      )}
      <div>
        <dt>Zuständig</dt>
        <dd>
          <Responsible value={device.responsible} links />
        </dd>
      </div>
      {(device.active || detail.ports.length > 0) && (
        <div>
          <dt>Anschlüsse</dt>
          <dd>
            <PortUse detail={detail} />
          </dd>
        </div>
      )}
      {cassettes && (
        <div>
          <dt>Kassetten</dt>
          <dd>{cassettes}</dd>
        </div>
      )}
      {read && source?.read_at && (
        <div>
          <dt>VLANs am Switch gelesen</dt>
          <dd>
            {formatDateTime(source.read_at)}
            <ReadState read={read} />
            {read.can_convert && <Link to={convertPath(device.id)}>Von selbst übernehmen</Link>}
          </dd>
        </div>
      )}
      {read?.auto && (
        <div>
          <dt>Festgehalten</dt>
          <dd>{portCount(read.held)}</dd>
        </div>
      )}
      {stack && (
        <div>
          <dt className="dns-wrap">{stack.name}</dt>
          <dd>
            {stack.members.map((member) => (
              <Link
                key={member.device_id}
                beside
                to={besidePath(member.device_id)}
                className="stack-chip"
                aria-current={member.device_id === device.id ? "page" : undefined}
                aria-label={`Mitglied ${member.number}, ${member.name}${member.master ? " (Master)" : ""}`}
                title={`${member.name}${member.master ? " (Master)" : ""}`}
              >
                {member.number}
              </Link>
            ))}
            {master && <span className="small">Master: {master.number}</span>}
          </dd>
        </div>
      )}
    </dl>
  );
}
