import { useState } from "react";
import { Field } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { BULK_MAX, type AdoptJob, type DnsRow } from "./checkApi";
import { careText, isExact, isIdle, seconds, sentence, ttlValid } from "./checkRows";
import { LongLines } from "./LongValue";
import { isLong, linesOf } from "./valueDiff";

/* DNS-Abgleich: mehrere Einträge auf einmal. Das Fenster ist die Vorschau: Es zeigt je Eintrag,
   was der Server zum Übernehmen anbietet, und schickt dessen Kennzeichen (`stamp`) zurück. Hat sich
   ein Eintrag inzwischen geändert, überspringt ihn der Server. */

const entries = (count: number) => `${count} ${count === 1 ? "Eintrag" : "Einträge"}`;
const TOO_MANY = `Höchstens ${BULK_MAX} Einträge auf einmal. Wähl weniger aus.`;

/** Was beim Übernehmen passiert, wenn es nicht nur um Werte geht */
function changeOf(row: DnsRow): string {
  if (row.status === "fehlt") {
    return row.cname && row.fqdn !== row.zone
      ? `Wird „nicht aktiv“, dafür kommt der CNAME auf ${row.cname}`
      : "Wird „nicht aktiv“";
  }
  // Steht im DNS etwas anderes als der nicht aktive Wert, kommt das dazu; der alte bleibt, wie er ist
  return isIdle(row) && linesOf(row).every((line) => line.side !== "dns")
    ? "Wird wieder aktiv"
    : "";
}

function ValueChange({ row }: { row: DnsRow }) {
  const text = changeOf(row);
  if (text) {
    return <span>{text}</span>;
  }
  if (isLong(row) && !isIdle(row)) {
    return <LongLines row={row} changedOnly />;
  }
  return (
    <>
      {row.missing.map((value) => (
        <span key={`weg-${value}`} className="dns-gone">
          <small>weg</small> <code>{value}</code>
        </span>
      ))}
      {row.extra.map((value) => (
        <span key={`neu-${value}`} className="dns-added">
          <small>neu</small> <code>{value}</code>
        </span>
      ))}
    </>
  );
}

function TtlChange({
  row,
  value,
  onChange,
}: {
  row: DnsRow;
  value: string;
  onChange: (value: string) => void;
}) {
  if (row.public_ttl == null || row.zone_ttl == null) {
    return null;
  }
  if (isExact(row)) {
    return (
      <span>
        TTL {seconds(row.zone_ttl)} wird <strong>{seconds(row.public_ttl)}</strong>
      </span>
    );
  }
  const valid = ttlValid(row, value);
  return (
    <Field
      label={`Neue TTL in Sekunden für ${row.fqdn}`}
      className="narrow"
      hint={`Bisher ${seconds(row.zone_ttl)}. Geschätzt, gemessen sind mindestens ${seconds(row.public_ttl)}.`}
      error={valid ? undefined : `Gib eine ganze Zahl ab ${row.public_ttl} an.`}
    >
      {(control) => (
        <input
          {...control}
          type="number"
          inputMode="numeric"
          min={row.public_ttl ?? 0}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

export function BulkAdopt({
  rows,
  busy,
  error,
  onClose,
  onRun,
}: {
  rows: DnsRow[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onRun: (jobs: AdoptJob[]) => void;
}) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [ttls, setTtls] = useState<Record<string, string>>({});
  // Mail und Nameserver zuerst: Dort lohnt der zweite Blick am meisten
  const able = rows
    .filter((row) => row.can_adopt)
    .sort((left, right) => Number(careText(right) !== "") - Number(careText(left) !== ""));
  const blocked = rows.filter((row) => !row.can_adopt);
  const ttlOf = (row: DnsRow) => ttls[row.key] ?? String(row.suggested_ttl ?? "");
  const chosen = able.filter((row) => !off.has(row.key));
  const tooMany = chosen.length > BULK_MAX;
  const ready = chosen.length > 0 && !tooMany && chosen.every((row) => ttlValid(row, ttlOf(row)));
  const pick = (key: string, on: boolean) => {
    const next = new Set(off);
    if (on) {
      next.delete(key);
    } else {
      next.add(key);
    }
    setOff(next);
  };
  return (
    <FormDialog
      wide
      title="Stand aus dem DNS übernehmen"
      sub="Das ändert sich in der Zone. Was du nicht übernehmen willst, wählst du hier ab."
      dirty={Object.keys(ttls).length > 0}
      busy={busy}
      error={tooMany ? TOO_MANY : error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          onRun(
            chosen.map((row) => ({
              row,
              ttl: row.public_ttl == null ? null : Number(ttlOf(row)),
            })),
          );
        }
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy || !ready}>
          {entries(chosen.length)} übernehmen
        </button>
      }
    >
      <ul className="dns-bulk">
        {able.map((row) => (
          <li key={row.key} data-aus={off.has(row.key) ? "" : undefined}>
            <label className="dns-bulk-name">
              <input
                type="checkbox"
                className="check"
                checked={!off.has(row.key)}
                onChange={(event) => pick(row.key, event.target.checked)}
              />
              <span>
                <code>{row.fqdn}</code> {row.type}
              </span>
            </label>
            <div className="dns-side">
              {careText(row) && (
                <span className="pill pill-todo">{careText(row).replace(".", "")}</span>
              )}
              <ValueChange row={row} />
              {!off.has(row.key) && (
                <TtlChange
                  row={row}
                  value={ttlOf(row)}
                  onChange={(value) => setTtls({ ...ttls, [row.key]: value })}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      {blocked.length > 0 && (
        <div className="hint-box">
          <strong>
            {blocked.length === 1
              ? "1 Eintrag bleibt, wie er ist:"
              : `${blocked.length} Einträge bleiben, wie sie sind:`}
          </strong>
          {blocked.slice(0, 10).map((row) => (
            <p key={row.key}>
              <code>{row.fqdn}</code> {row.type}: {sentence(row)}
            </p>
          ))}
          {blocked.length > 10 && <p className="small">+ {blocked.length - 10} weitere</p>}
        </div>
      )}
    </FormDialog>
  );
}

export function BulkKeep({
  rows,
  busy,
  error,
  onClose,
  onRun,
}: {
  rows: DnsRow[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onRun: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const tooMany = rows.length > BULK_MAX;
  const ready = reason.trim() !== "" && !tooMany;
  return (
    <FormDialog
      narrow
      title="Bewusst so lassen"
      sub={`${entries(rows.length)}, ein gemeinsamer Grund`}
      dirty={reason !== ""}
      busy={busy}
      error={tooMany ? TOO_MANY : error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) {
          onRun(reason.trim());
        }
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy || !ready}>
          {entries(rows.length)} so lassen
        </button>
      }
    >
      <ul className="dns-bulk-names">
        {rows.slice(0, 5).map((row) => (
          <li key={row.key}>
            <code>{row.fqdn}</code> {row.type}
          </li>
        ))}
        {rows.length > 5 && <li className="small">+ {rows.length - 5} weitere</li>}
      </ul>
      <Field label="Grund" required hint="Zum Beispiel: absichtlich anders, Umzug geplant.">
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={300}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      <p className="form-effect">
        Die Einträge zählen nicht mehr als Abweichung. Ändern sich bei einem Status oder Werte, ist
        er wieder offen.
      </p>
    </FormDialog>
  );
}
