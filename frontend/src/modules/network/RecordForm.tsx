import { useState, type FormEvent } from "react";
import { errorText } from "../../api";
import {
  ErrorSummary,
  Field,
  RequiredNote,
  problemFor,
  type Problem,
} from "../../components/Field";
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

/** Einen Eintrag anlegen oder ändern (im Blatt von rechts). */
export function RecordForm({
  zone,
  record,
  types,
  checkedTypes,
  canEdit,
  onSaved,
  onCancel,
  onDelete,
}: {
  zone: Zone;
  record: DnsRecord | null;
  types: string[];
  checkedTypes: string[];
  canEdit: boolean;
  onSaved: (record: DnsRecord, text: string) => void;
  onCancel: () => void;
  onDelete: (record: DnsRecord) => void;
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

  const submit = (event: FormEvent) => {
    event.preventDefault();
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
      .then((saved) =>
        onSaved(saved, record ? "Der Eintrag ist gespeichert." : "Der Eintrag ist angelegt."),
      )
      .catch((problem: unknown) =>
        setFailure(errorText(problem, "Der Eintrag ließ sich nicht speichern.")),
      )
      .finally(() => setBusy(false));
  };

  return (
    <>
      {record && (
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
              {record.accepted && (
                <span className="small budget-muted"> · bewusst so gelassen</span>
              )}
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
          {record.updated_by && (
            <div>
              <dt>Zuletzt geändert</dt>
              <dd>
                <PersonName name={record.updated_by} oid={record.updated_by_oid} />
              </dd>
            </div>
          )}
        </dl>
      )}
      {canEdit ? (
        <form className="form-grid" onSubmit={submit} noValidate>
          <RequiredNote />
          <ErrorSummary problems={problems} />
          {failure && (
            <p role="alert" className="hint-box hint-bad field-wide">
              {failure}
            </p>
          )}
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
          <div className="actions field-wide">
            {record && (
              <button
                type="button"
                className="button button-secondary button-danger"
                onClick={() => onDelete(record)}
              >
                Löschen
              </button>
            )}
            <button type="button" className="button button-secondary" onClick={onCancel}>
              Abbrechen
            </button>
            <button type="submit" className="button button-primary" disabled={busy}>
              {record ? "Speichern" : "Eintrag anlegen"}
            </button>
          </div>
        </form>
      ) : (
        record && (
          <dl className="facts">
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
              <dd>
                {record.ttl ?? (zone.default_ttl === null ? "–" : `${zone.default_ttl} (Zone)`)}
              </dd>
            </div>
            {record.note && (
              <div>
                <dt>Notiz</dt>
                <dd>{record.note}</dd>
              </div>
            )}
          </dl>
        )
      )}
    </>
  );
}
