import { EntrySheet } from "../../../components/EntrySheet";
import { formatDateTime } from "../../../api";
import { WayStop } from "../../../components/WayStop";
import type { SheetPaging } from "../../../components/DetailSheet";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import { NameList } from "../../../components/NameList";
import { MONITORING_FORTIGATE_FINDINGS_PATH } from "../../../navigation";
import { SeverityPill } from "./FortigateFindingsPage";
import { ActionPill, hits, PROFILE_LABELS, Side } from "./PolicyParts";
import type { FgContents, FgPolicy } from "./api";
import { protection } from "./policies";

const LOG_LABELS: Record<string, string> = {
  all: "alle Sitzungen",
  utm: "nur Sicherheitsereignisse",
  disable: "aus",
};

/** Blatt einer Policy: Kopf als Karte, Weg als Stationen, Einstellungen */
export function PolicyDrawer({
  row,
  contents,
  onClose,
  paging,
}: {
  row: FgPolicy;
  contents?: FgContents;
  onClose: () => void;
  paging: SheetPaging;
}) {
  const denied = row.action === "deny";
  return (
    <EntrySheet
      id={`${row.device}-${row.id}`}
      label={`Policy ${row.name || row.id}`}
      onClose={onClose}
      paging={paging}
      icon="rack-firewall"
      title={row.name || "ohne Namen"}
      sub={
        <>
          <ActionPill action={row.action} />
          {!row.status && (
            <>
              {" "}
              <span className="pill pill-neutral">Deaktiviert</span>
            </>
          )}
        </>
      }
      facts={{
        facts: [
          { label: "Gerät", value: row.device },
          { label: "Gruppe", value: row.group || "ohne" },
          { label: "Position", info: "fortigate.position", value: row.position },
          { label: "ID", value: <span className="mono">#{row.id}</span> },
        ],
        note: row.comments,
      }}
      hints={row.findings.map((item) => ({
        key: item.code,
        text: (
          <>
            <SeverityPill severity={item.severity} />{" "}
            <Link
              to={`${MONITORING_FORTIGATE_FINDINGS_PATH}?geraet=${encodeURIComponent(row.device)}&auswahl=${encodeURIComponent(`${row.device}|${item.code}|policy:${row.id}`)}`}
            >
              {item.rule}
            </Link>
          </>
        ),
      }))}
    >
      <section>
        <h3>Weg</h3>
        <ol className="addr-way">
          <WayStop icon="netzwerk" label="Von">
            <Side row={row} side="src" contents={contents} />
            {row.users.length > 0 && (
              <span className="fg-sub">Benutzer: {row.users.join(", ")}</span>
            )}
          </WayStop>
          <WayStop icon="rack-firewall" label="Dienst und NAT" here>
            <div className="addr-way-line">
              <NameList
                label="Dienst"
                names={row.service}
                open={row.open.service}
                negate={row.service_negate}
                contents={contents?.services}
              />
              <span className="small">
                {row.nat || "kein NAT"}
                {row.poolname.length > 0 && ` (${row.poolname.join(", ")})`}
              </span>
            </div>
          </WayStop>
          <WayStop
            icon={denied ? "schloss" : "extern"}
            label={denied ? "Gesperrt nach" : "Nach"}
            open={denied}
          >
            <Side row={row} side="dst" contents={contents} />
          </WayStop>
        </ol>
      </section>
      <section>
        <h3>Schutz und Nutzung</h3>
        <PolicyFacts row={row} />
      </section>
    </EntrySheet>
  );
}

function PolicyFacts({ row }: { row: FgPolicy }) {
  const profiles = Object.entries(row.profiles);
  return (
    <dl className="fact-rows">
      <div>
        <dt>
          Schutz <InfoTip term="fortigate.schutz" />
        </dt>
        <dd>
          {row.action !== "deny" && protection(row).length === 0 && (
            <span className="fg-differs">keine Profile</span>
          )}
          {row.action === "deny" && profiles.length === 0 && "entfällt, weil gesperrt"}
          {profiles.map(([key, value]) => (
            <span key={key} className="fg-profile">
              {PROFILE_LABELS[key] ?? key}: {value}
            </span>
          ))}
        </dd>
      </div>
      <div>
        <dt>Protokoll</dt>
        <dd>{LOG_LABELS[row.log] ?? (row.log || "–")}</dd>
      </div>
      {row.schedule && row.schedule !== "always" && (
        <div>
          <dt>Zeitplan</dt>
          <dd>{row.schedule}</dd>
        </div>
      )}
      <div>
        <dt>
          Treffer <InfoTip term="fortigate.treffer" />
        </dt>
        <dd>
          {hits(row.hits)} · zuletzt {row.last_used ? formatDateTime(row.last_used) : "nie"}
          {row.first_used && (
            <span className="fg-sub">zuerst {formatDateTime(row.first_used)}</span>
          )}
        </dd>
      </div>
    </dl>
  );
}
