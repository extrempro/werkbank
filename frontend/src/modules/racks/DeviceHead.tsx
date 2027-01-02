import { formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { HeadFacts, HeadFigure, HeadFigures } from "../../components/HeadCard";
import { Link } from "../../components/Link";
import { convertPath } from "../../navigation";
import { Responsible } from "../network/Responsible";
import { ShareBar } from "../network/UsageBar";
import { anyRoomPath, type DeviceDetail } from "./api";
import { besidePath } from "./DeviceStack";
import { roomLabel } from "./parts";
import { placeText } from "./placeText";
import { mainPorts, portCount } from "./portVlans";
import { RoleTag } from "./RoleTag";
import { SharedTag } from "./Shared";
import { STATE_NAMES, type SwitchVlansDetail } from "./vlanCheckApi";

/** „23 belegt, 25 frei“ */
function PortUse({ detail }: { detail: DeviceDetail }) {
  const ports = mainPorts(detail.ports);
  const used = ports.filter((port) => port.connected).length;
  return ports.length === 0 ? (
    <span className="budget-muted">–</span>
  ) : (
    <>
      <span className="head-ports">
        <ShareBar parts={[{ art: "vergeben", count: used }]} total={ports.length} />
      </span>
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

/** Kennzahlen und Angaben im Kopf des Geräts, über den Reitern und damit auf jedem zu sehen. */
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
  const { device, stack, cluster, addresses } = detail;
  const main = addresses.find((entry) => entry.management) ?? addresses[0];
  const source = read?.source;
  const { place, standing } = device;
  const room = (place ?? standing)?.room;
  const spot = place ? placeText(place) : ["ohne Rack", standing?.spot].filter(Boolean).join(", ");
  const master = stack?.members.find((member) => member.master);
  return (
    <>
      <HeadFigures>
        {main && (
          <HeadFigure label={main.management ? "Verwaltungsadresse" : "IP-Adresse"}>
            <span className="mono dns-wrap">{main.address}</span>
            <CopyButton value={main.address} label={`${main.address} kopieren`} />
          </HeadFigure>
        )}
        {(device.active || detail.ports.length > 0) && (
          <HeadFigure label="Anschlüsse">
            <PortUse detail={detail} />
          </HeadFigure>
        )}
        {cassettes && <HeadFigure label="Kassetten">{cassettes}</HeadFigure>}
        {read && source?.read_at && (
          <HeadFigure label="VLANs am Switch gelesen">
            {formatDateTime(source.read_at)}
            <ReadState read={read} />
            {read.can_convert && <Link to={convertPath(device.id)}>Von selbst übernehmen</Link>}
          </HeadFigure>
        )}
        {read?.auto && <HeadFigure label="Festgehalten">{portCount(read.held)}</HeadFigure>}
        {stack && (
          <HeadFigure label={stack.name}>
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
          </HeadFigure>
        )}
        {cluster && (
          <HeadFigure label="HA-Cluster" info="racks.cluster">
            {cluster.nodes.map((node) => (
              <Link
                key={node.device_id}
                beside
                to={besidePath(node.device_id)}
                className="stack-chip stack-chip-name"
                aria-current={node.device_id === device.id ? "page" : undefined}
              >
                {node.name}
              </Link>
            ))}
          </HeadFigure>
        )}
      </HeadFigures>
      <HeadFacts
        sites={detail.site_ref ? [detail.site_ref] : []}
        noSite="nicht eingebaut"
        at={
          room && (
            <>
              <Link to={anyRoomPath(room)}>{roomLabel(room)}</Link>, {room.section} › {room.floor},{" "}
              {spot}
            </>
          )
        }
        owner={device.shared ? <SharedTag /> : <Responsible value={device.responsible} links />}
        area={device.shared ? undefined : device.area}
        areaInfo="racks.bereich"
        facts={[
          device.role && {
            label: "Rolle",
            info: "racks.rolle",
            value: <RoleTag role={device.role} />,
          },
        ]}
        changed={device}
        note={detail.note}
      />
    </>
  );
}
