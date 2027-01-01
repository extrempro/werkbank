import { Link } from "../../components/Link";
import type { SheetPaging } from "../../components/DetailSheet";
import { SiteTag } from "../../components/SiteTag";
import { AddressSheet, type SheetActions } from "./AddressSheet";
import { DeviceStop, HereStop, NamesStop, signOf, type OnLink } from "./AddressWay";
import { Responsible } from "./Responsible";
import type { Host, SeenAddress, SubnetDetail } from "./subnetsApi";
import { VlanTag } from "./VlanTag";

/** Was neben dem gezeigten Gerät noch verknüpft ist oder ohne Leserecht verborgen bleibt */
function MoreDevices({ host }: { host: Host }) {
  const twice = host.hardware && host.behind.device?.source === "rack" ? host.hardware : null;
  return (
    <>
      {twice && (
        <span className="small">
          Im IT-Bestand: <Link to={twice.link}>{twice.label}</Link>
        </span>
      )}
      {host.device_hidden && (
        <span className="small budget-muted">
          Rack-Gerät zugeordnet, sichtbar mit Leserecht für „Racks &amp; Kabel“
        </span>
      )}
      {host.hardware_hidden && (
        <span className="small budget-muted">
          Gerät im IT-Bestand verknüpft, sichtbar mit Leserecht im IT-Bestand
        </span>
      )}
    </>
  );
}

/** Blatt einer Adresse in einem Netz */
export function HostSheet({
  address,
  host,
  seen,
  detail,
  round,
  paging,
  onLink,
  ...actions
}: SheetActions & {
  address: string;
  /** null: nicht eingetragen */
  host: Host | null;
  /** Nicht eingetragen, aber im DNS oder Monitoring */
  seen: SeenAddress | null;
  detail: SubnetDetail;
  round: number;
  paging: SheetPaging;
  onLink: OnLink;
}) {
  const { subnet } = detail;
  const device = host?.behind.device;
  const kind = host ? [detail.kinds[host.kind], host.purpose].filter(Boolean).join(" · ") : "";
  return (
    <AddressSheet
      address={address}
      icon={device ? signOf(device) : "netzwerk"}
      title={host ? host.name : "nicht eingetragen"}
      sub={kind}
      facts={
        <>
          <div>
            <dt>Netz</dt>
            <dd>
              <span className="mono">{subnet.cidr}</span>
              <span className="dns-wrap">{subnet.name}</span>
            </dd>
          </div>
          {subnet.vlan_ref && (
            <div>
              <dt>VLAN</dt>
              <dd>
                <VlanTag vlan={subnet.vlan_ref} />
              </dd>
            </div>
          )}
          <div>
            <dt>Standort</dt>
            <dd>
              <SiteTag site={detail.site} />
            </dd>
          </div>
          <div>
            <dt>Zuständig</dt>
            <dd>
              <Responsible value={subnet.responsible} links />
            </dd>
          </div>
        </>
      }
      entry={host}
      hints={host?.hints ?? seen?.hints ?? []}
      canEdit={subnet.can_edit}
      round={round}
      paging={paging}
      {...actions}
    >
      {host && (
        <section aria-labelledby="adresse-weg">
          <h3 id="adresse-weg">Weg zum Gerät</h3>
          <ol className="addr-way">
            <NamesStop dns={host.dns} />
            <HereStop address={address} dns={host.dns}>
              {host.in_dhcp && <span className="small budget-muted">liegt im DHCP-Bereich</span>}
            </HereStop>
            <DeviceStop label="Gerät" behind={host.behind} onLink={onLink}>
              {(host.device_hidden || host.hardware_hidden || host.hardware) && (
                <MoreDevices host={host} />
              )}
            </DeviceStop>
          </ol>
        </section>
      )}
      {!host && !seen && <p>Diese Adresse ist nicht eingetragen.</p>}
    </AddressSheet>
  );
}
