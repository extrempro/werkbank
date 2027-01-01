import { rowLink } from "../../components/rowLink";
import type { DnsRow } from "./checkApi";
import {
  dnsTtlText,
  isExact,
  isIdle,
  isOpen,
  kindOf,
  KINDS,
  seconds,
  sentence,
  zoneValues,
} from "./checkRows";
import { LongLines } from "./LongValue";
import { RecordTypeTag } from "./RecordType";
import { isLong } from "./valueDiff";

/** Kurze Werte einer Seite; markiert ist, was auf der anderen fehlt */
function Side({ row, side }: { row: DnsRow; side: "zone" | "dns" }) {
  const zone = side === "zone";
  if (!zone && row.status === "fehler") {
    return <span className="small">keine Antwort</span>;
  }
  const values = zone ? zoneValues(row) : row.public;
  const marked = zone ? row.missing : row.extra;
  const mark = zone ? "dns-gone" : "dns-added";
  const ttl = zone ? row.zone_ttl : row.public_ttl;
  const cname = !zone && row.cname;
  return (
    <div className="dns-side">
      {cname && (
        <span className={mark}>
          <small>CNAME</small> <code>{cname}</code>
        </span>
      )}
      {values.map((value, index) => (
        <span key={index} className={marked.includes(value) ? mark : undefined}>
          <code>{value}</code>
          {marked.includes(value) && (
            <span className="visually-hidden">{zone ? " (nur in der Zone)" : " (nur im DNS)"}</span>
          )}
        </span>
      ))}
      {values.length === 0 && !cname && <span className="small">kein Eintrag</span>}
      {zone && isIdle(row) && <span className="small">nicht aktiv</span>}
      {ttl != null && (
        <span className={mark}>
          <small>TTL</small> {zone ? seconds(ttl) : dnsTtlText(row, ttl)}
        </span>
      )}
      {!zone && ttl != null && !isExact(row) && <span className="small">geschätzt</span>}
      {!zone && row.second && (
        <span className="small">
          Zweiter Server:{" "}
          {row.second.length > 0 ? <code>{row.second.join(", ")}</code> : "kein Eintrag"}
        </span>
      )}
      {!zone && row.source === "intern" && <span className="small">interne DNS-Server</span>}
    </div>
  );
}

function Difference({ row }: { row: DnsRow }) {
  if (isOpen(row)) {
    const kind = KINDS[kindOf(row)];
    return (
      <>
        <span className={kind.pill}>{kind.label}</span>
        <span className="small">{sentence(row)}</span>
      </>
    );
  }
  if (row.accepted) {
    return (
      <>
        <span className="pill pill-neutral">bewusst so gelassen</span>
        <span className="small">{row.accepted_reason}</span>
      </>
    );
  }
  return row.status === "uebernommen" ? (
    <span className="pill pill-info">wird geprüft</span>
  ) : (
    <span className="pill pill-ok">in Ordnung</span>
  );
}

export function CheckTableRow({
  row,
  canEdit,
  picked,
  selected,
  onPick,
  onOpen,
}: {
  row: DnsRow;
  canEdit: boolean;
  picked: boolean;
  selected: boolean;
  onPick: (on: boolean) => void;
  onOpen: () => void;
}) {
  const open = isOpen(row);
  const action = canEdit && row.can_adopt ? "Entscheiden" : "Ansehen";
  return (
    <tr {...rowLink({ onOpen, selected: selected || picked })}>
      {canEdit && (
        <td className="col-pick">
          {open && (
            <input
              type="checkbox"
              className="check"
              aria-label={`${row.fqdn} ${row.type} auswählen`}
              checked={picked}
              onChange={(event) => onPick(event.target.checked)}
            />
          )}
        </td>
      )}
      <th scope="row">
        <button type="button" className="button-link link-title row-title" onClick={onOpen}>
          <code>{row.fqdn}</code>
        </button>
        <span className="dns-type">
          <RecordTypeTag
            record={{
              type: row.type,
              fqdn: row.fqdn,
              value: row.expected[0] ?? row.public[0] ?? "",
            }}
          />
          {open && row.new && <span className="pill pill-todo">neu</span>}
        </span>
      </th>
      {open && isLong(row) ? (
        <td colSpan={3} className="dns-wide">
          <p>
            <span className={KINDS[kindOf(row)].pill}>{KINDS[kindOf(row)].label}</span>{" "}
            <span className="small">{sentence(row)}</span>
          </p>
          <LongLines row={row} />
          {row.zone_ttl != null && row.public_ttl != null && (
            <p className="dns-ttl">
              TTL in der Zone <span className="dns-gone">{seconds(row.zone_ttl)}</span>, im DNS{" "}
              <span className="dns-added">{dnsTtlText(row, row.public_ttl)}</span>
              {!isExact(row) && <span className="small"> geschätzt</span>}
            </p>
          )}
        </td>
      ) : (
        <>
          <td data-label="In der Zone">
            <Side row={row} side="zone" />
          </td>
          <td data-label="Im DNS">
            <Side row={row} side="dns" />
          </td>
          <td data-label="Unterschied">
            <div className="dns-side">
              <Difference row={row} />
            </div>
          </td>
        </>
      )}
      <td>
        {open && (
          <button
            type="button"
            className="button button-secondary button-dense"
            aria-label={`${action}: ${row.fqdn} ${row.type}`}
            onClick={onOpen}
          >
            {action}
          </button>
        )}
      </td>
    </tr>
  );
}
