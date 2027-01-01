import { DeviceCard } from "./BehindDevice";
import type { Behind, BehindDevice } from "./behindApi";
import { RecordTypeTag } from "./RecordType";
import type { ReactNode } from "react";
import { formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { DetailSheet } from "../../components/DetailSheet";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { TOOLS_PATH } from "../../navigation";
import { nameCandidates, txtContent } from "../../tools/dns-lookup/normalize";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import {
  RECORD_STATUS_LABELS,
  RECORD_STATUS_PILL,
  zoneCheckPath,
  type DnsRecord,
  type Zone,
} from "./api";
import { RecordMail } from "./RecordMail";
import { duration, fullName, mailDomain, mailKind, type MailKind } from "./recordText";

/* Blatt zu einem DNS-Eintrag: oben, was er bewirkt, darunter Notiz und Einstellungen. */

const TITLES: Record<string, string> = {
  A: "Zeigt auf",
  AAAA: "Zeigt auf",
  CNAME: "Ist ein anderer Name für",
  DNAME: "Ist ein anderer Name für",
  MX: "Mailserver, in dieser Reihenfolge",
  NS: "Zuständiger Nameserver",
  PTR: "Name zu dieser Adresse",
  SRV: "Dienst",
  CAA: "Wer Zertifikate ausstellen darf",
  TXT: "Text",
};
const MAIL_TITLES: Record<MailKind, string> = {
  SPF: "Wer Mails senden darf",
  DMARC: "Umgang mit gefälschten Mails",
  DKIM: "Schlüssel für die Unterschrift von Mails",
};
/** So viele Namen derselben Adresse, der Rest als Zahl */
const SAME_MAX = 5;

type Open = (id: number) => void;

function Value({ value, children }: { value: string; children?: ReactNode }) {
  return (
    <>
      <div className="record-value">
        <code>{value}</code>
        <CopyButton value={value} label="Wert kopieren" />
      </div>
      {children && <p className="record-note">{children}</p>}
    </>
  );
}

function OpenRecord({ record, onOpen, text }: { record: DnsRecord; onOpen: Open; text: string }) {
  return (
    <button
      type="button"
      className="button-link link-title mono dns-wrap"
      onClick={() => onOpen(record.id)}
    >
      {text}
    </button>
  );
}

interface ContentProps {
  zone: Zone;
  record: DnsRecord;
  all: readonly DnsRecord[];
  onOpen: Open;
}

function Address({ record, all, onOpen }: ContentProps) {
  const same = all.filter(
    (entry) =>
      entry.id !== record.id &&
      entry.active &&
      entry.type === record.type &&
      entry.value.toLowerCase() === record.value.toLowerCase(),
  );
  return (
    <>
      <Value value={record.value} />
      {same.length > 0 && (
        <>
          <h4>Dieselbe Adresse haben auch</h4>
          <ul className="record-same">
            {same.slice(0, SAME_MAX).map((entry) => (
              <li key={entry.id}>
                <OpenRecord record={entry} onOpen={onOpen} text={entry.fqdn} />
              </li>
            ))}
            {same.length > SAME_MAX && (
              <li className="small">+ {same.length - SAME_MAX} weitere</li>
            )}
          </ul>
        </>
      )}
    </>
  );
}

function Alias({ zone, record, all, onOpen }: ContentProps) {
  const names = nameCandidates(record.value, zone.name);
  const target = all.filter(
    (entry) =>
      entry.active &&
      names.includes(entry.fqdn.toLowerCase()) &&
      ["A", "AAAA", "CNAME"].includes(entry.type),
  );
  return (
    <Value value={fullName(record.value, zone)}>
      {target.length > 0 && (
        <>
          führt weiter zu{" "}
          {target.slice(0, SAME_MAX).map((entry, index) => (
            <span key={entry.id}>
              {index > 0 && ", "}
              <OpenRecord
                record={entry}
                onOpen={onOpen}
                text={entry.type === "CNAME" ? fullName(entry.value, zone) : entry.value}
              />
            </span>
          ))}
        </>
      )}
    </Value>
  );
}

function MailServers({ zone, record, all, onOpen }: ContentProps) {
  const rows = all
    .filter(
      (entry) =>
        entry.id === record.id ||
        (entry.active && entry.type === "MX" && entry.fqdn === record.fqdn),
    )
    .map((entry) => {
      const [rank = "", host = ""] = entry.value.trim().split(/\s+/);
      return { entry, rank: Number(rank), host };
    })
    .sort((left, right) => left.rank - right.rank || left.entry.id - right.entry.id);
  const first = rows[0]!.rank;
  return (
    <ol className="record-servers">
      {rows.map(({ entry, rank, host }) => (
        <li key={entry.id} aria-current={entry.id === record.id ? "true" : undefined}>
          <span className="record-rank">
            <span className="visually-hidden">Vorrang </span>
            {rank}
          </span>
          <div>
            <code>{host === "." ? "kein Mailserver" : fullName(host, zone)}</code>
            <p className="record-note">
              {host === "."
                ? "Die Domain empfängt bewusst keine Mails."
                : rank === first
                  ? "wird zuerst versucht"
                  : "springt ein, wenn die davor nicht antworten"}
            </p>
          </div>
          {entry.id === record.id ? (
            <span className="pill pill-neutral">dieser Eintrag</span>
          ) : (
            <button
              type="button"
              className="button button-ghost button-dense"
              aria-label={`${fullName(host, zone)} öffnen`}
              onClick={() => onOpen(entry.id)}
            >
              Öffnen
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

function Service({ zone, record }: ContentProps) {
  const [priority, weight, port, host = ""] = record.value.trim().split(/\s+/);
  return (
    <>
      <Value value={fullName(host, zone)} />
      <dl className="ap-facts">
        <div>
          <dt>Port</dt>
          <dd>{port}</dd>
        </div>
        <div>
          <dt>Vorrang</dt>
          <dd>{priority}, der kleinste wird zuerst versucht</dd>
        </div>
        <div>
          <dt>Gewicht</dt>
          <dd>{weight}, verteilt die Last bei gleichem Vorrang</dd>
        </div>
      </dl>
    </>
  );
}

function caaText(tag: string, authority: string): string {
  const nobody = authority === "" || authority.startsWith(";");
  switch (tag.toLowerCase()) {
    case "issue":
      return nobody
        ? "Keine Zertifizierungsstelle darf Zertifikate für die Domain ausstellen."
        : "Diese Zertifizierungsstelle darf Zertifikate für die Domain ausstellen, andere nur mit eigenem Eintrag.";
    case "issuewild":
      return nobody
        ? "Keine Zertifizierungsstelle darf Wildcard-Zertifikate ausstellen."
        : "Diese Zertifizierungsstelle darf Wildcard-Zertifikate ausstellen, andere nur mit eigenem Eintrag.";
    case "iodef":
      return "Dorthin gehen Meldungen über abgelehnte Zertifikate.";
    default:
      return `Weitere Angabe („${tag}“).`;
  }
}

function Authority({ record }: ContentProps) {
  const match = /^\d+\s+(\S+)\s+(.*)$/.exec(record.value.trim());
  if (!match) {
    return <Value value={record.value} />;
  }
  const authority = txtContent(match[2]!);
  return <Value value={authority}>{caaText(match[1]!, authority)}</Value>;
}

function Content(props: ContentProps) {
  const { zone, record } = props;
  switch (record.type) {
    case "A":
    case "AAAA":
      return <Address {...props} />;
    case "CNAME":
      return <Alias {...props} />;
    case "MX":
      return <MailServers {...props} />;
    case "SRV":
      return <Service {...props} />;
    case "CAA":
      return <Authority {...props} />;
    case "NS":
      return (
        <Value value={fullName(record.value, zone)}>
          Dieser Server gibt Auskunft über {record.fqdn}.
        </Value>
      );
    case "PTR":
    case "DNAME":
      return <Value value={fullName(record.value, zone)} />;
    case "TXT":
      return <Value value={txtContent(record.value)} />;
    default:
      return <Value value={record.value} />;
  }
}

function MailContent({
  kind,
  zone,
  record,
  all,
  canCheckMail,
}: Omit<ContentProps, "onOpen"> & { kind: MailKind; canCheckMail: boolean }) {
  return (
    <>
      <RecordMail kind={kind} record={record} all={all} />
      <details className="budget-more record-raw">
        <summary>Ganzen Eintrag zeigen</summary>
        <Value value={record.value} />
      </details>
      {canCheckMail && zone.kind === "oeffentlich" && (
        <p>
          <Link to={`${TOOLS_PATH}/mail-check?domain=${encodeURIComponent(mailDomain(record))}`}>
            {mailDomain(record)} im Mail-Check prüfen
          </Link>
        </p>
      )}
    </>
  );
}

function State({ zone, record }: { zone: Zone; record: DnsRecord }) {
  const missing = record.status === "fehlt";
  if (record.status === "abweichend" || missing || record.status === "fehler") {
    return (
      <div className="hint-box hint-warn">
        <p className="hint-title">
          {record.status === "fehler"
            ? "Der Abgleich hat keine Antwort bekommen"
            : missing
              ? "Fehlt im DNS"
              : "Im DNS steht etwas anderes"}
        </p>
        <p>
          Hier siehst du den Wert aus der Werkbank.{" "}
          <Link to={zoneCheckPath(zone.id, record.key)}>Vergleichen und entscheiden</Link>
        </p>
      </div>
    );
  }
  return record.active ? null : (
    <div className="hint-box">
      <p className="hint-title">Nicht aktiv</p>
      <p>Der Eintrag ist nur vorgemerkt und soll nicht im DNS stehen.</p>
    </div>
  );
}

function Settings({ zone, record }: { zone: Zone; record: DnsRecord }) {
  const ttl = record.ttl ?? zone.default_ttl;
  return (
    <dl className="ap-facts">
      <div>
        <dt>
          TTL <InfoTip term="netz.ttl" />
        </dt>
        <dd>
          {ttl === null ? (
            "–"
          ) : (
            <>
              {duration(ttl)}{" "}
              <span className="small">
                ({ttl} s, {record.ttl === null ? "wie die Zone" : "eigener Wert"})
              </span>
            </>
          )}
        </dd>
      </div>
      <div>
        <dt>
          Abgleich <InfoTip term="netz.stand" />
        </dt>
        <dd>{record.checked ? "wird geprüft" : "ohne Prüfung"}</dd>
      </div>
      {record.updated_by && (
        <div>
          <dt>Geändert</dt>
          <dd>
            <PersonName name={record.updated_by} oid={record.updated_by_oid} />{" "}
            <span className="small">am {formatDateTime(record.updated_at)}</span>
          </dd>
        </div>
      )}
    </dl>
  );
}

export function RecordSheet({
  zone,
  record,
  all,
  list,
  canEdit,
  canCheckMail,
  onOpen,
  onClose,
  onEdit,
  onDelete,
  onLink,
}: {
  zone: Zone;
  record: DnsRecord;
  /** Alle Einträge der Zone */
  all: readonly DnsRecord[];
  /** Einträge in der gezeigten Reihenfolge, zum Blättern */
  list: readonly DnsRecord[];
  canEdit: boolean;
  /** Darf die IT-Tools nutzen */
  canCheckMail: boolean;
  onOpen: Open;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Vorgeschlagenes Gerät verknüpfen */
  onLink: (behind: Behind, device: BehindDevice) => void;
}) {
  const kind = mailKind(record);
  const at = list.findIndex((entry) => entry.id === record.id);
  const step = (entry: DnsRecord | undefined) => (at >= 0 && entry ? () => onOpen(entry.id) : null);
  return (
    <DetailSheet
      label={`Eintrag ${record.fqdn}`}
      onClose={onClose}
      paging={{
        position: at + 1,
        total: list.length,
        onPrev: step(list[at - 1]),
        onNext: step(list[at + 1]),
      }}
      foot={
        canEdit && (
          <>
            <button type="button" className="button button-primary with-icon" onClick={onEdit}>
              <Icon name="bearbeiten" small />
              Bearbeiten
            </button>
            <div className="detail-sheet-foot-end">
              <button
                type="button"
                className="button button-secondary button-danger"
                onClick={onDelete}
              >
                Löschen
              </button>
            </div>
          </>
        )
      }
    >
      {/* key: Aufgeklapptes und Geladenes gehört zum Eintrag, nicht zum Blatt */}
      <div className="detail-body ap-sheet record-sheet" key={record.id}>
        <header>
          <div className="record-marks">
            <RecordTypeTag record={record} />
            <span className={RECORD_STATUS_PILL[record.status]}>
              {RECORD_STATUS_LABELS[record.status]}
            </span>
            {record.accepted && <span className="small">bewusst so gelassen</span>}
          </div>
          <h2 className="mono dns-wrap">{record.fqdn}</h2>
        </header>
        <State zone={zone} record={record} />
        <section>
          <h3>{kind ? MAIL_TITLES[kind] : (TITLES[record.type] ?? "Wert")}</h3>
          {kind ? (
            <MailContent
              kind={kind}
              zone={zone}
              record={record}
              all={all}
              canCheckMail={canCheckMail}
            />
          ) : (
            <Content zone={zone} record={record} all={all} onOpen={onOpen} />
          )}
        </section>
        {record.behind && (
          <section>
            <h3>Gerät dahinter</h3>
            <DeviceCard behind={record.behind} start={record.fqdn} onLink={onLink} />
          </section>
        )}
        {record.note && (
          <section>
            <h3>Notiz</h3>
            <p className="ap-note">{record.note}</p>
          </section>
        )}
        <section>
          <h3>Einstellungen</h3>
          <Settings zone={zone} record={record} />
        </section>
        <DokuBacklinks kind="dnseintrag" id={record.id} />
      </div>
    </DetailSheet>
  );
}
