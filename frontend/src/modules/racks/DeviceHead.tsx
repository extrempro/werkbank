import { formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { Link } from "../../components/Link";
import { Responsible } from "../network/Responsible";
import { devicePath, type DeviceDetail } from "./api";
import { vlanPorts } from "./portVlans";
import { RoleTag } from "./RoleTag";
import type { SwitchVlans } from "./vlanCheckApi";

/** „23 belegt, 25 frei“; Steckdosen zählen nur, wo es nichts anderes gibt (Leiste, USV) */
function PortUse({ detail }: { detail: DeviceDetail }) {
  const network = vlanPorts(detail.ports);
  const ports = network.length > 0 ? network : detail.ports.flatMap((group) => group.ports);
  const used = ports.filter((port) => port.connected).length;
  return ports.length === 0 ? (
    <span className="budget-muted">–</span>
  ) : (
    <>
      {used} belegt, {ports.length - used} frei
    </>
  );
}

/** Das Wichtigste zum Gerät, über den Reitern und damit auf jedem zu sehen. */
export function DeviceHead({ detail, read }: { detail: DeviceDetail; read: SwitchVlans | null }) {
  const { device, stack, addresses } = detail;
  const main = addresses.find((entry) => entry.management) ?? addresses[0];
  const source = read?.source;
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
      <div>
        <dt>Anschlüsse</dt>
        <dd>
          <PortUse detail={detail} />
        </dd>
      </div>
      {source?.read_at && (
        <div>
          <dt>VLANs am Switch gelesen</dt>
          <dd>
            {formatDateTime(source.read_at)}
            {source.state === "aktuell" && read?.open === 0 && (
              <span className="pill pill-ok">stimmt überein</span>
            )}
          </dd>
        </div>
      )}
      {stack && (
        <div>
          <dt>{stack.name}</dt>
          <dd>
            {stack.members.map((member) => (
              <Link
                key={member.device_id}
                to={devicePath(member.device_id)}
                className="stack-chip"
                aria-current={member.device_id === device.id ? "page" : undefined}
                title={`${member.name}${member.master ? " (Master)" : ""}`}
              >
                <span className="visually-hidden">Mitglied </span>
                {member.number}
                <span className="visually-hidden">, {member.name}</span>
              </Link>
            ))}
          </dd>
        </div>
      )}
    </dl>
  );
}
