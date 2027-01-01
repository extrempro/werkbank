import { CopyButton } from "../../components/CopyButton";
import { HeadFacts, HeadFigure, HeadFigures } from "../../components/HeadCard";
import { Link } from "../../components/Link";
import { parentPath } from "./parentsApi";
import { Responsible } from "./Responsible";
import type { SubnetDetail } from "./subnetsApi";
import { UsageBar } from "./UsageBar";
import { VlanTag } from "./VlanTag";

/** Kennzahlen und Angaben im Kopf eines Netzes */
export function SubnetHead({ detail }: { detail: SubnetDetail }) {
  const { subnet } = detail;
  return (
    <>
      <HeadFigures>
        <HeadFigure label="Belegung" wide>
          {subnet.version === 4 ? (
            <UsageBar used={subnet.used} usable={subnet.usable} free={subnet.free} />
          ) : (
            `${subnet.used.toLocaleString("de")} eingetragen`
          )}
        </HeadFigure>
        <HeadFigure label="Nächste freie Adresse">
          {detail.next_free ? (
            <>
              <span className="mono dns-wrap head-big">{detail.next_free}</span>
              <CopyButton value={detail.next_free} label="Adresse kopieren" />
            </>
          ) : (
            "keine"
          )}
        </HeadFigure>
        <HeadFigure label="VLAN" info="netz.vlan">
          {subnet.vlan_ref ? (
            <VlanTag vlan={subnet.vlan_ref} />
          ) : (
            <span className="budget-muted">keins</span>
          )}
        </HeadFigure>
      </HeadFigures>
      <HeadFacts
        sites={detail.site ? [detail.site] : []}
        owner={<Responsible value={subnet.responsible} links />}
        area={subnet.area}
        facts={[
          {
            label: "DHCP",
            info: "netz.dhcp",
            value: subnet.dhcp_from ? (
              <span className="mono dns-wrap">
                {subnet.dhcp_from} bis {subnet.dhcp_to}
              </span>
            ) : (
              <span className="budget-muted">kein Bereich</span>
            ),
          },
          subnet.within.length > 0 && {
            label: "Liegt in",
            value: (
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
            ),
          },
        ]}
        changed={subnet}
        note={subnet.note}
      />
    </>
  );
}
