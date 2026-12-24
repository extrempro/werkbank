import { useState } from "react";
import { errorText } from "../../api";
import {
  ErrorSummary,
  Field,
  RequiredNote,
  problemFor,
  type Problem,
} from "../../components/Field";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import { InfoTip } from "../../components/InfoTip";
import { NETZ_CHECK_PATH } from "../../navigation";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import {
  createRecord,
  RECORD_STATUS_LABELS,
  RECORD_STATUS_PILL,
  updateRecord,
  type DnsRecord,
  type RecordInput,
  type Zone,
} from "./api";

/** Beispiele für den Wert je Typ (nur Hinweis, keine Prüfung). */
const VALUE_HINTS: Record<string, string> = {
  A: "IPv4-Adresse, z. B. 192.0.2.10",
  AAAA: "IPv6-Adresse, z. B. 2001:db8::10",
  CNAME: "Ziel, z. B. www oder ziel.example.net.",
  MX: "Vorrang und Server, z. B. 10 mail.example.com.",
  TXT: "Text, z. B. v=spf1 -all",
  SRV: "Vorrang, Gewicht, Port, Ziel, z. B. 10 5 443 dienst.example.com.",
  CAA: 'z. B. 0 issue "ca.example.net"',
  NS: "Nameserver, z. B. ns1.example.net.",
  PTR: "Name, z. B. host.example.com.",
};

/** Einen Eintrag anlegen oder ändern (im Fenster). */
export function RecordForm({
  zone,
  record,
  types,
  checkedTypes,
  notice = null,
  onSaved,
  onCancel,
}: {
  zone: Zone;
  record: DnsRecord | null;
  types: string[];
  checkedTypes: string[];
  /** Rückmeldung zum eben angelegten Eintrag */
  notice?: string | null;
  /** next: Die Maske bleibt für den nächsten Eintrag offen. */
  onSaved: (record: DnsRecord, next: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(record?.name ?? "");
  const [type, setType] = useState(record?.type ?? "A");
  const [value, setValue] = useState(record?.value ?? "");
  const [ttl, setTtl] = useState(record?.ttl == null ? "" : String(record.ttl));
  const [active, setActive] = useState(record?.active ?? true);
  const [checked, setChecked] = useState(record?.checked ?? true);
  const [note, setNote] = useState(record?.note ?? "");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const checkable = checkedTypes.includes(type) && zone.check !== "keine";

  const dirty = useDirty([name, type, value, ttl, active, checked, note]);

  const save = (next: boolean) => {
    const found: Problem[] = [];
    if (name.trim() === "") {
      found.push({
        id: "eintrag-name",
        label: "Name",
        text: "Trag einen Namen ein; „@“ steht für die Zone selbst.",
      });
    }
    if (value.trim() === "") {
      found.push({ id: "eintrag-wert", label: "Wert", text: "Trag den Wert ein." });
    }
    const ttlNumber = ttl.trim() === "" ? null : Number(ttl);
    if (ttlNumber !== null && (!Number.isInteger(ttlNumber) || ttlNumber < 0)) {
      found.push({
        id: "eintrag-ttl",
        label: "TTL",
        text: "Die TTL ist eine ganze Zahl in Sekunden.",
      });
    }
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input: RecordInput = {
      name: name.trim(),
      type,
      value: value.trim(),
      ttl: ttlNumber,
      active,
      checked,
      note,
    };
    setBusy(true);
    setFailure(null);
    (record ? updateRecord(record.id, input) : createRecord(zone.id, input))
      .then((saved) => {
        setLeaveGuard(null);
        onSaved(saved, next);
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Der Eintrag ließ sich nicht speichern."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={record ? `Eintrag ${record.name} ${record.type} bearbeiten` : "Eintrag anlegen"}
      sub={zone.name}
      narrow
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        record ? (
          <button type="submit" className="button button-primary" disabled={busy}>
            Änderungen speichern
          </button>
        ) : (
          <CreateActions
            label="Eintrag anlegen"
            nextLabel="Anlegen und nächsten eintragen"
            busy={busy}
            onNext={() => save(true)}
          />
        )
      }
    >
      <CreatedNote text={notice} />
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field
        label="Name"
        id="eintrag-name"
        required
        hint={`„@“ für ${zone.name}, sonst ohne Zone, z. B. www`}
        error={problemFor(problems, "eintrag-name")}
      >
        {(control) => (
          <input
            {...control}
            className={`${control.className} mono`}
            type="text"
            value={name}
            maxLength={253}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Typ" required>
        {(control) => (
          <select {...control} value={type} onChange={(event) => setType(event.target.value)}>
            {types.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        label="Wert"
        id="eintrag-wert"
        required
        wide
        hint={VALUE_HINTS[type]}
        error={problemFor(problems, "eintrag-wert")}
      >
        {(control) => (
          <textarea
            {...control}
            className={`${control.className} mono`}
            rows={type === "TXT" ? 4 : 2}
            value={value}
            maxLength={4000}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="TTL (freiwillig)"
        id="eintrag-ttl"
        className="narrow"
        hint={
          zone.default_ttl === null
            ? "In Sekunden."
            : `In Sekunden; leer heißt ${zone.default_ttl} wie die Zone.`
        }
        error={problemFor(problems, "eintrag-ttl")}
      >
        {(control) => (
          <input
            {...control}
            type="number"
            inputMode="numeric"
            min={0}
            value={ttl}
            onChange={(event) => setTtl(event.target.value)}
          />
        )}
      </Field>
      <fieldset className="field field-wide">
        <legend className="field-label">Einstellungen</legend>
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
          Aktiv (soll im DNS stehen)
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          Im Abgleich prüfen
        </label>
        {!checkable && (
          <p className="field-hint">
            {zone.check === "keine"
              ? "Diese Zone wird nicht geprüft."
              : `Der Abgleich prüft ${type} nicht.`}
          </p>
        )}
      </fieldset>
      <Field label="Notiz (freiwillig)" wide>
        {(control) => (
          <input
            {...control}
            type="text"
            value={note}
            maxLength={300}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      <p className="form-effect">
        <strong>Wirkt auf:</strong> den Abgleich dieser Zone. Im DNS selbst ändert sich nichts.
      </p>
    </FormDialog>
  );
}

/** Ein Eintrag zum Lesen (im Blatt von rechts). */
export function RecordFacts({ zone, record }: { zone: Zone; record: DnsRecord }) {
  return (
    <dl className="facts">
      <div>
        <dt>Ganzer Name</dt>
        <dd className="mono dns-wrap">{record.fqdn}</dd>
      </div>
      <div>
        <dt>
          Stand im Abgleich <InfoTip term="netz.stand" />
        </dt>
        <dd>
          <span className={RECORD_STATUS_PILL[record.status]}>
            {RECORD_STATUS_LABELS[record.status]}
          </span>
          {record.accepted && <span className="small budget-muted"> · bewusst so gelassen</span>}
          {(record.status === "abweichend" ||
            record.status === "fehlt" ||
            record.status === "fehler") && (
            <>
              {" "}
              <Link to={`${NETZ_CHECK_PATH}?auswahl=${encodeURIComponent(record.key)}`}>
                Im Abgleich ansehen
              </Link>
            </>
          )}
        </dd>
      </div>
      <div>
        <dt>Typ</dt>
        <dd>{record.type}</dd>
      </div>
      <div>
        <dt>Wert</dt>
        <dd className="mono dns-wrap">{record.value}</dd>
      </div>
      <div>
        <dt>TTL</dt>
        <dd>{record.ttl ?? (zone.default_ttl === null ? "–" : `${zone.default_ttl} (Zone)`)}</dd>
      </div>
      <div>
        <dt>Einstellungen</dt>
        <dd>
          {record.active ? "aktiv, soll im DNS stehen" : "nicht aktiv"} ·{" "}
          {record.checked ? "wird im Abgleich geprüft" : "ohne Prüfung im Abgleich"}
        </dd>
      </div>
      {record.note && (
        <div>
          <dt>Notiz</dt>
          <dd>{record.note}</dd>
        </div>
      )}
      {record.updated_by && (
        <div>
          <dt>Zuletzt geändert</dt>
          <dd>
            <PersonName name={record.updated_by} oid={record.updated_by_oid} />
          </dd>
        </div>
      )}
    </dl>
  );
}
