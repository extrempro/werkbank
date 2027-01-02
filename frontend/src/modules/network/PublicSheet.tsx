import { formatDateTime } from "../../api";
import { DeptTag } from "../../components/DeptTag";
import { Icon, type IconName } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import type { SheetPaging } from "../../components/DetailSheet";
import { WayStop } from "../../components/WayStop";
import { siteMark } from "../../components/SiteTag";
import { MONITORING_FORTIGATE_OBJECTS_PATH } from "../../navigation";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { devicePath } from "../racks/api";
import { AddressSheet, type SheetActions } from "./AddressSheet";
import { DeviceStop, DeviceText, HereStop, NamesStop, type OnLink } from "./AddressWay";
import type {
  FreeUse,
  FwUse,
  IpAddress,
  IpBlock,
  IpDns,
  IpFirewall,
  IpsData,
  Purpose,
} from "./ipsApi";

const SIGNS: Record<Purpose, IconName> = {
  nat: "extern",
  dienst: "software",
  gateway: "rack-router",
  vpn: "schloss",
  mail: "brief",
  reserviert: "uhr",
  sonstiges: "netzwerk",
};
const FW_KIND: Record<FwUse["kind"], string> = {
  vip: "VIP",
  ippool: "IP-Pool",
  interface: "Interface",
};

const vipPath = (name: string) =>
  `${MONITORING_FORTIGATE_OBJECTS_PATH}?art=vips&q=${encodeURIComponent(name)}&auswahl=${encodeURIComponent(name)}`;

function FirewallStop({
  firewall,
  data,
  item,
}: {
  firewall: IpFirewall;
  data: IpsData;
  item: IpAddress | null;
}) {
  const info = <InfoTip term="netz.firewall" />;
  if (firewall.count === 0) {
    return (
      <WayStop icon="rack-firewall" label="Firewall" info={info} open>
        <span className="budget-muted">
          {data.firewall_at ? "nicht genutzt" : "kein FortiGate-Abruf"}
        </span>
      </WayStop>
    );
  }
  const device = item?.behind.device;
  return (
    <WayStop icon="rack-firewall" label="Firewall" info={info}>
      {!data.firewall_details && (
        <span>
          Auf der Firewall genutzt ({firewall.count}). Einzelheiten siehst du mit „FortiGate lesen“.
        </span>
      )}
      {firewall.uses.map((use) => (
        <div key={`${use.device}|${use.kind}|${use.name}`}>
          <strong>
            {device?.name === use.device ? <Link to={device.link}>{use.device}</Link> : use.device}
          </strong>
          <div className="addr-way-line">
            <span className="pill pill-neutral">{FW_KIND[use.kind]}</span>
            {use.kind === "vip" ? (
              <Link className="mono dns-wrap" to={vipPath(use.name)}>
                {use.name}
              </Link>
            ) : (
              <span className="mono dns-wrap">{use.name}</span>
            )}
            {use.detail && <span className="mono dns-wrap">{use.detail}</span>}
          </div>
          {use.kind === "interface" && device?.name === use.device && (
            <DeviceText device={device} />
          )}
        </div>
      ))}
      {data.firewall_at && (
        <span className="small budget-muted">Stand {formatDateTime(data.firewall_at)}</span>
      )}
    </WayStop>
  );
}

/** Rack-Gerät an der Adresse selbst, wenn am Ende des Wegs ein anderes steht */
function OwnDevice({ item: { device, device_hidden: hidden, behind } }: { item: IpAddress }) {
  if (hidden ? behind.state === "verdeckt" : !device) {
    return null;
  }
  if (device && behind.device?.source === "rack" && behind.device.id === device.id) {
    return null;
  }
  return (
    <div className="addr-way-line small">
      <span className="budget-muted">Infrastruktur-Gerät</span>
      {device ? (
        <span>
          <Link to={devicePath(device.id, device.port_id ?? undefined)}>{device.name}</Link>
          {device.port && `, Anschluss ${device.port}`}
          {device.management && ", Verwaltungsadresse"}
        </span>
      ) : (
        "zugeordnet, sichtbar mit Leserecht für „Racks & Kabel“"
      )}
    </div>
  );
}

/** Von außen nach innen; bei einem IP-Pool von innen nach außen */
export function PublicWay({
  address,
  item,
  dns,
  firewall,
  data,
  onLink,
}: {
  address: string;
  /** null: nicht eingetragen, aber genutzt */
  item: IpAddress | null;
  dns: IpDns;
  firewall: IpFirewall;
  data: IpsData;
  onLink: OnLink;
}) {
  const outward = firewall.uses.length > 0 && firewall.uses.every((use) => use.kind === "ippool");
  const behind = item?.behind;
  // Die Adresse gehört der Firewall selbst: kein Ziel dahinter
  const onFirewall =
    !item?.target &&
    firewall.uses.some((use) => use.kind === "interface" && use.device === behind?.device?.name);
  const known = Boolean(item?.target || behind?.device || behind?.hint);
  const wall = <FirewallStop key="firewall" firewall={firewall} data={data} item={item} />;
  const here = (
    <HereStop key="adresse" address={address} dns={dns}>
      {item && <OwnDevice item={item} />}
    </HereStop>
  );
  const target = item && !onFirewall && (!outward || known || behind?.state === "verdeckt") && (
    <DeviceStop
      key="ziel"
      // Ohne Station dazwischen hängt das Gerät an der öffentlichen Adresse selbst
      label={item.target || behind?.way.length || !known ? "Ziel intern" : "Gerät"}
      behind={item.behind}
      target={item.target}
      onLink={onLink}
    />
  );
  const names = (!outward || dns.names.length > 0 || dns.via_cname.length > 0) && (
    <NamesStop key="namen" dns={dns} />
  );
  return (
    <section aria-labelledby="adresse-weg">
      <h3 id="adresse-weg">{outward ? "Weg ins Internet" : "Weg nach innen"}</h3>
      <ol className="addr-way">
        {outward ? [target, wall, here, names] : [names, here, wall, target]}
      </ol>
    </section>
  );
}

function Software({ item }: { item: IpAddress }) {
  const { software, responsible } = item;
  if (!software) {
    return null;
  }
  return (
    <section aria-labelledby="adresse-software">
      <h3 id="adresse-software">
        Software <InfoTip term="netz.zustaendig" />
      </h3>
      <div className="addr-box">
        <div className="device-mark">
          <span className="kind-tile">
            <Icon name="software" />
          </span>
          <strong className="dns-wrap">
            {software.link ? <Link to={software.link}>{software.name}</Link> : software.name}
          </strong>
          {item.responsible_link && (
            <Link to={item.responsible_link} className="small addr-box-end">
              In den Zuständigkeiten
            </Link>
          )}
        </div>
        {responsible?.length === 0 && <p className="small budget-muted">Noch niemand zuständig.</p>}
        {responsible !== null && responsible.length > 0 && (
          <dl className="addr-roles">
            {responsible.map((person, index) => (
              <div key={`${person.role}-${person.oid ?? person.name}-${index}`}>
                <dt>{person.role}</dt>
                <dd>
                  {person.vacant ? (
                    <span className="budget-muted">unbesetzt ({person.position})</span>
                  ) : (
                    <PersonName
                      name={person.name || "Unbekannt"}
                      oid={person.oid}
                      external={person.external}
                    />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}

/** Was die Adresse von ihrem Block übernimmt */
function blockFacts(block: IpBlock | undefined, { sites, departments }: IpsData) {
  if (!block) {
    return {};
  }
  const site = siteMark(sites, block.site);
  return {
    sites: site ? [site] : [],
    owner: (block.department || departments.length > 0) && (
      <DeptTag department={block.department} none="ohne Abteilung" />
    ),
    facts: [
      {
        label: "Block",
        value: (
          <>
            <span className="mono">{block.cidr}</span>
            {block.label && <span>{block.label}</span>}
          </>
        ),
      },
    ],
  };
}

/** Blatt einer öffentlichen Adresse */
export function PublicSheet({
  address,
  item,
  use,
  block,
  data,
  round,
  paging,
  onLink,
  ...actions
}: SheetActions & {
  address: string;
  /** null: nicht eingetragen */
  item: IpAddress | null;
  /** Nicht eingetragen, aber DNS oder Firewall nutzen sie */
  use: FreeUse | undefined;
  block: IpBlock | undefined;
  data: IpsData;
  round: number;
  paging: SheetPaging;
  onLink: OnLink;
}) {
  const source = item ?? use;
  const purpose = item ? data.purposes[item.purpose] : "";
  return (
    <AddressSheet
      address={address}
      icon={item ? SIGNS[item.purpose] : "netzwerk"}
      title={item ? item.service || purpose : "nicht eingetragen"}
      sub={item?.service ? purpose : ""}
      facts={blockFacts(block, data)}
      entry={item}
      hints={source?.hints ?? []}
      canEdit={data.can_edit}
      round={round}
      paging={paging}
      {...actions}
    >
      {source ? (
        <PublicWay
          address={address}
          item={item}
          dns={source.dns}
          firewall={source.firewall}
          data={data}
          onLink={onLink}
        />
      ) : (
        <p>Zu dieser Adresse ist hier nichts eingetragen.</p>
      )}
      {item && <Software item={item} />}
      {item && <DokuBacklinks kind="ip" id={item.id} />}
    </AddressSheet>
  );
}
