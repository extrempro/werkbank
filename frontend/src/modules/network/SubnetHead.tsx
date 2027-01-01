import type { ReactNode } from "react";
import { formatDate } from "../inventory/api";
import { CopyButton } from "../../components/CopyButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { SiteTag } from "../../components/SiteTag";
import { parentPath } from "./parentsApi";
import { Responsible } from "./Responsible";
import type { SubnetDetail } from "./subnetsApi";
import { UsageBar } from "./UsageBar";
import { VlanTag } from "./VlanTag";

function Fact({
  label,
  wide = false,
  children,
}: {
  label: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-breit={wide ? "" : undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Angaben oben am Netz: groß, was man sucht; der Rest in einer ruhigen Zeile. */
export function SubnetHead({ detail }: { detail: SubnetDetail }) {
  const { subnet } = detail;
  return (
    <div className="panel net-head">
      <dl className="net-head-main">
        <Fact label="Belegung" wide>
          {subnet.version === 4 ? (
            <UsageBar used={subnet.used} usable={subnet.usable} free={subnet.free} />
          ) : (
            `${subnet.used.toLocaleString("de")} eingetragen`
          )}
        </Fact>
        <Fact label="Nächste freie Adresse">
          {detail.next_free ? (
            <span className="net-head-free">
              <b className="mono dns-wrap">{detail.next_free}</b>
              <CopyButton value={detail.next_free} label="Adresse kopieren" />
            </span>
          ) : (
            "keine"
          )}
        </Fact>
        <Fact
          label={
            <>
              VLAN <InfoTip term="netz.vlan" />
            </>
          }
        >
          {subnet.vlan_ref ? (
            <VlanTag vlan={subnet.vlan_ref} />
          ) : (
            <span className="budget-muted">keins</span>
          )}
        </Fact>
        <Fact label="Standort">
          <SiteTag site={detail.site} />
        </Fact>
      </dl>
      <dl className="net-head-rest">
        {subnet.within.length > 0 && (
          <Fact label="Liegt in">
            <span>
              {subnet.within.map((parent, index) => (
                <span key={parent.id}>
                  {index > 0 && ", "}
                  <Link to={parentPath(parent.id)}>
                    <span className="mono">{parent.cidr}</span> {parent.name}
                  </Link>
                </span>
              ))}
            </span>
          </Fact>
        )}
        <Fact
          label={
            <>
              DHCP <InfoTip term="netz.dhcp" />
            </>
          }
        >
          {subnet.dhcp_from ? (
            <span className="mono dns-wrap">
              {subnet.dhcp_from} bis {subnet.dhcp_to}
            </span>
          ) : (
            <span className="budget-muted">kein Bereich</span>
          )}
        </Fact>
        <Fact
          label={
            <>
              Bereich <InfoTip term="netz.bereich" />
            </>
          }
        >
          {subnet.area?.name ?? "–"}
        </Fact>
        <Fact label="Zuständig">
          <Responsible value={subnet.responsible} links />
        </Fact>
        {subnet.updated_by && (
          <Fact label="Geändert">
            <PersonName name={subnet.updated_by} oid={subnet.updated_by_oid} />
            <span className="budget-muted">{formatDate(subnet.updated_at)}</span>
          </Fact>
        )}
        {subnet.note && (
          <Fact label="Notiz" wide>
            <span className="net-note">{subnet.note}</span>
          </Fact>
        )}
      </dl>
    </div>
  );
}
