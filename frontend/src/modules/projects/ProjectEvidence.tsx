import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback } from "../../components/Feedback";
import { Field, RequiredNote } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import {
  GroupHead,
  groupedBy,
  SortGroupFields,
  SortHeader,
  sortedBy,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import type { HelpKey } from "../../help/terms";
import {
  EVIDENCE_ACCEPT,
  FILE_MAX_MB,
  formatDay,
  projectEvidenceSource,
  type Evidence,
  type EvidenceSource,
  type EvidenceUpdate,
  type MailPreview,
  type PartnerChoice,
} from "./api";

type Message = { kind: "status" | "alert"; text: string } | null;
type EvidenceSort = "datum" | "titel" | "art" | "eingetragen";
type EvidenceGroup = "keine" | "art" | "partner";

const SORTS: readonly SortOption<EvidenceSort>[] = [
  { key: "datum", label: "Datum", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "titel", label: "Titel", up: "A–Z", down: "Z–A" },
  { key: "art", label: "Art", up: "A–Z", down: "Z–A" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];

const GROUPS: readonly GroupOption<EvidenceGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "partner", label: "nach Partner" },
];

const TYPE_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "image/png": "Bild",
  "image/jpeg": "Bild",
  "message/rfc822": "Mail",
  "application/vnd.ms-outlook": "Outlook-Mail",
};

function sizeText(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function empty(source: EvidenceSource): EvidenceUpdate {
  return { kind: source.defaultKind, title: "", happened_on: today(), partner_id: null, note: "" };
}

/** Angaben eines Nachweises: Art, Titel, Datum, Partner, Notiz. */
function EvidenceFields({
  kinds,
  value,
  partners,
  onChange,
}: {
  kinds: Record<string, string>;
  value: EvidenceUpdate;
  partners: PartnerChoice[];
  onChange: (next: EvidenceUpdate) => void;
}) {
  return (
    <div className="form-grid">
      <Field label="Art" required>
        {(control) => (
          <select
            {...control}
            className="field-control"
            value={value.kind}
            onChange={(event) => onChange({ ...value, kind: event.target.value })}
          >
            {Object.keys(kinds).map((kind) => (
              <option key={kind} value={kind}>
                {kinds[kind]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Datum" required>
        {(control) => (
          <input
            {...control}
            type="date"
            value={value.happened_on}
            onChange={(event) => onChange({ ...value, happened_on: event.target.value })}
          />
        )}
      </Field>
      <Field label="Titel" required wide>
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={160}
            value={value.title}
            onChange={(event) => onChange({ ...value, title: event.target.value })}
          />
        )}
      </Field>
      <Field label="Partner (freiwillig)">
        {(control) => (
          <select
            {...control}
            className="field-control"
            value={value.partner_id ?? ""}
            onChange={(event) =>
              onChange({
                ...value,
                partner_id: event.target.value ? Number(event.target.value) : null,
              })
            }
          >
            <option value="">kein Partner</option>
            {partners.map((partner) => (
              <option key={partner.id} value={partner.id}>
                {partner.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Notiz (freiwillig)">
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={500}
            value={value.note}
            onChange={(event) => onChange({ ...value, note: event.target.value })}
          />
        )}
      </Field>
    </div>
  );
}

/** Nachweis hochladen: Datei wählen, Angaben ergänzen (bei Mails vorbelegt), speichern. */
function UploadForm({
  source,
  partners,
  onDone,
}: {
  source: EvidenceSource;
  partners: PartnerChoice[];
  onDone: (next: Evidence[], title: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [detail, setDetail] = useState<string | undefined>(undefined);
  const [fileError, setFileError] = useState<string | null>(null);
  const [info, setInfo] = useState<EvidenceUpdate>(() => empty(source));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const take = (chosen: File) => {
    setFileError(null);
    setError(null);
    if (chosen.size > FILE_MAX_MB * 1024 * 1024) {
      setFile(null);
      setFileError(`Die Datei ist größer als ${FILE_MAX_MB} MB.`);
      return;
    }
    setFile(chosen);
    setDetail("Wird geprüft …");
    source.analyze(chosen).then(
      (result) => {
        setDetail(TYPE_LABELS[result.content_type] ?? "Datei");
        setInfo((current) => ({
          ...current,
          kind: result.kind ?? current.kind,
          title: current.title || result.title || chosen.name.replace(/\.[^.]+$/, ""),
          happened_on: result.happened_on ?? current.happened_on,
        }));
      },
      (problem: unknown) => {
        setFile(null);
        setDetail(undefined);
        setFileError(errorText(problem, "Diese Datei geht nicht."));
      },
    );
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError("Bitte wähle eine Datei.");
      return;
    }
    if (!info.title.trim() || !info.happened_on) {
      setError("Bitte trag Titel und Datum ein.");
      return;
    }
    setBusy(true);
    setError(null);
    const clean = { ...info, title: info.title.trim(), note: info.note.trim() };
    source
      .upload(file, clean)
      .then((next) => {
        onDone(next, clean.title);
        setFile(null);
        setDetail(undefined);
        setInfo(empty(source));
      })
      .catch((problem: unknown) =>
        setError(errorText(problem, "Der Nachweis konnte nicht hochgeladen werden.")),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel" aria-labelledby="nachweis-neu">
      <div className="panel-head">
        <h2 id="nachweis-neu">Nachweis hochladen</h2>
      </div>
      <form className="detail-body settings-form" onSubmit={onSubmit} noValidate>
        <RequiredNote />
        <FileDrop
          label={`PDF, Mail (.eml, .msg), PNG oder JPG, bis ${FILE_MAX_MB} MB`}
          accept={EVIDENCE_ACCEPT}
          file={file}
          detail={detail}
          error={fileError}
          disabled={busy}
          onFile={take}
          onClear={() => {
            setFile(null);
            setDetail(undefined);
          }}
        />
        <EvidenceFields kinds={source.kinds} value={info} partners={partners} onChange={setInfo} />
        <p className="small">
          Bei Mails (.eml) füllt die Werkbank Titel und Datum aus Betreff und Sendedatum vor.
        </p>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="project-actions">
          <button type="submit" className="button button-primary" disabled={busy || !file}>
            Hochladen
          </button>
        </div>
      </form>
    </section>
  );
}

/** Vorschau und Bearbeiten eines Nachweises im Blatt von rechts. */
function EvidenceSheet({
  source,
  entry,
  canEdit,
  partners,
  onClose,
  onChanged,
}: {
  source: EvidenceSource;
  entry: Evidence;
  canEdit: boolean;
  partners: PartnerChoice[];
  onClose: () => void;
  onChanged: (next: Evidence[], text: string) => void;
}) {
  const [mail, setMail] = useState<MailPreview | null>(null);
  const [mailError, setMailError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [info, setInfo] = useState<EvidenceUpdate>({
    kind: entry.kind,
    title: entry.title,
    happened_on: entry.happened_on,
    partner_id: entry.partner_id,
    note: entry.note,
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (entry.preview !== "mail") {
      return;
    }
    let active = true;
    source.mail(entry.id).then(
      (result) => active && setMail(result),
      (problem: unknown) =>
        active && setMailError(errorText(problem, "Die Mail konnte nicht gelesen werden.")),
    );
    return () => {
      active = false;
    };
  }, [source, entry.id, entry.preview]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!info.title.trim() || !info.happened_on) {
      setError("Bitte trag Titel und Datum ein.");
      return;
    }
    source
      .update(entry.id, {
        ...info,
        title: info.title.trim(),
        note: info.note.trim(),
      })
      .then((next) => {
        setEditing(false);
        onChanged(next, "Der Nachweis ist gespeichert.");
      })
      .catch((problem: unknown) =>
        setError(errorText(problem, "Konnte nicht gespeichert werden.")),
      );
  };

  return (
    <DetailSheet label={`Nachweis: ${entry.title}`} onClose={onClose}>
      <div className="evidence-sheet">
        <p className="small">
          <span className={source.pills[entry.kind] ?? "pill pill-neutral"}>
            {source.kinds[entry.kind] ?? entry.kind}
          </span>{" "}
          {formatDay(entry.happened_on)}
          {entry.partner_name && ` · ${entry.partner_name}`}
        </p>
        <h2>{entry.title}</h2>
        {entry.note && <p>{entry.note}</p>}
        <p className="small">
          {entry.filename} · {TYPE_LABELS[entry.content_type] ?? "Datei"} · {sizeText(entry.size)}
        </p>
        <div className="project-actions">
          {entry.preview === "pdf" && (
            <a
              className="button button-secondary"
              href={source.fileUrl(entry.id, true)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Ansehen<span className="visually-hidden"> (neuer Tab)</span>
            </a>
          )}
          <a className="button button-secondary" href={source.fileUrl(entry.id)} download>
            Herunterladen
          </a>
          {canEdit && !editing && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setEditing(true)}
            >
              Bearbeiten
            </button>
          )}
          {canEdit && (
            <ConfirmButton
              className="button button-secondary"
              confirm={{
                title: "Nachweis löschen?",
                text: `„${entry.title}“ wird mit der Datei endgültig gelöscht.`,
                action: "Nachweis löschen",
                danger: true,
              }}
              onConfirm={() =>
                source.remove(entry.id).then(
                  (next) => {
                    onChanged(next, "Der Nachweis ist gelöscht.");
                    onClose();
                  },
                  (problem: unknown) =>
                    setError(errorText(problem, "Konnte nicht gelöscht werden.")),
                )
              }
            >
              Löschen
            </ConfirmButton>
          )}
        </div>
        {editing && (
          <form className="settings-form" onSubmit={save} noValidate>
            <EvidenceFields
              kinds={source.kinds}
              value={info}
              partners={partners}
              onChange={setInfo}
            />
            <div className="project-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setEditing(false)}
              >
                Abbrechen
              </button>
              <button type="submit" className="button button-primary">
                Speichern
              </button>
            </div>
          </form>
        )}
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        {entry.preview === "image" && (
          <img
            className="evidence-image"
            src={source.fileUrl(entry.id, true)}
            alt={`Vorschau: ${entry.title}`}
          />
        )}
        {entry.preview === "mail" && (
          <div className="evidence-mail">
            {mailError && (
              <p role="alert" className="hint-box hint-bad">
                {mailError}
              </p>
            )}
            {!mail && !mailError && <Loading />}
            {mail && (
              <>
                <dl className="evidence-mail-head">
                  <dt>Von</dt>
                  <dd>{mail.sender || "–"}</dd>
                  <dt>An</dt>
                  <dd>{mail.to || "–"}</dd>
                  {mail.cc && (
                    <>
                      <dt>Kopie</dt>
                      <dd>{mail.cc}</dd>
                    </>
                  )}
                  <dt>Datum</dt>
                  <dd>{mail.date ? new Date(mail.date).toLocaleString("de-DE") : "–"}</dd>
                  <dt>Betreff</dt>
                  <dd>{mail.subject || "–"}</dd>
                </dl>
                <pre className="evidence-mail-text">{mail.text || "Die Mail hat keinen Text."}</pre>
                {mail.truncated && <p className="small">Der Text ist gekürzt.</p>}
                {mail.attachments.length > 0 && (
                  <p className="small">Anhänge in der Mail: {mail.attachments.join(", ")}</p>
                )}
              </>
            )}
          </div>
        )}
        {entry.preview === "" && (
          <p className="hint-box small">
            Für diese Datei gibt es keine Vorschau. Lade sie herunter und öffne sie zum Beispiel in
            Outlook.
          </p>
        )}
        {entry.created_by_name && (
          <p className="small">
            Hochgeladen von <PersonName oid={entry.created_by_oid} name={entry.created_by_name} />{" "}
            am {new Date(entry.created_at).toLocaleDateString("de-DE")}
          </p>
        )}
      </div>
    </DetailSheet>
  );
}

/** Reiter „Nachweise“ im Projekt: Angebote, Beauftragungen, Mails, Verträge mit Vorschau. */
export function EvidenceTab({ projectId, canEdit }: { projectId: number; canEdit: boolean }) {
  const [source] = useState(() => projectEvidenceSource(projectId));
  return <EvidencePanel source={source} canEdit={canEdit} helpTerm="projekte.nachweise" />;
}

/** Nachweise mit Liste, Vorschau im Blatt und Hochladen; für Projekt und Software. */
export function EvidencePanel({
  source,
  canEdit,
  helpTerm,
}: {
  source: EvidenceSource;
  canEdit: boolean;
  helpTerm: HelpKey;
}) {
  const [entries, setEntries] = useState<Evidence[] | null>(null);
  const [partners, setPartners] = useState<PartnerChoice[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<string>("alle");
  const [open, setOpen] = useState<number | null>(null);
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    let active = true;
    source.list().then(
      (result) => active && setEntries(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Nachweise konnten nicht geladen werden.")),
    );
    if (canEdit) {
      source.partners().then(
        (result) => active && setPartners(result),
        () => undefined,
      );
    }
    return () => {
      active = false;
    };
  }, [source, canEdit]);

  const sortGroup = useSortGroup<EvidenceSort, EvidenceGroup>({
    storageKey: source.storageKey,
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "datum", up: false },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const needle = query.trim().toLowerCase();
  const shown = (entries ?? []).filter(
    (entry) =>
      (kind === "alle" || entry.kind === kind) &&
      (needle === "" ||
        [entry.title, entry.partner_name, entry.note, entry.filename]
          .join(" ")
          .toLowerCase()
          .includes(needle)),
  );
  const ordered = sortedBy(
    shown,
    sortGroup.sort,
    {
      datum: (entry) => entry.happened_on,
      titel: (entry) => entry.title,
      art: (entry) => source.kinds[entry.kind] ?? entry.kind,
      eingetragen: (entry) => entry.created_at,
    },
    (left, right) => right.id - left.id,
  );
  const buckets =
    sortGroup.group === "art"
      ? groupedBy(ordered, (entry) => source.kinds[entry.kind] ?? entry.kind)
      : sortGroup.group === "partner"
        ? groupedBy(ordered, (entry) => entry.partner_name || "ohne Partner")
        : groupedBy(ordered, null);
  const selected = entries?.find((entry) => entry.id === open) ?? null;

  const changed = (next: Evidence[], text: string) => {
    setEntries(next);
    setMessage({ kind: "status", text });
  };

  return (
    <div className="project-evidence">
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !entries && <Loading page />}
      {entries && (
        <section className="panel" aria-labelledby="nachweise-liste">
          <div className="panel-head">
            <h2 id="nachweise-liste">
              Nachweise <InfoTip term={helpTerm} />
            </h2>
            {entries.length > 0 && source.exportUrl && (
              <a className="button button-secondary" href={source.exportUrl} download>
                Excel-Export
              </a>
            )}
          </div>
          {entries.length === 0 ? (
            <p className="panel-empty">
              Noch keine Nachweise.
              {canEdit ? ` ${source.emptyHint}` : ""}
            </p>
          ) : (
            <>
              <FilterBar
                plain
                search={{
                  label: "Suchen",
                  placeholder: "Titel, Partner, Notiz",
                  value: query,
                  onChange: setQuery,
                  hits: shown.map((entry) => ({
                    key: entry.id,
                    title: entry.title,
                    extra: [
                      source.kinds[entry.kind] ?? entry.kind,
                      formatDay(entry.happened_on),
                    ].join(" · "),
                    onOpen: () => setOpen(entry.id),
                  })),
                  total: shown.length,
                }}
                status={{
                  label: "Art",
                  value: kind,
                  onChange: setKind,
                  options: [
                    { value: "alle", label: "alle" },
                    ...Object.keys(source.kinds).map((value) => ({
                      value,
                      label: source.kinds[value] ?? value,
                    })),
                  ],
                }}
                extra={<SortGroupFields state={sortGroup} />}
              />
              <div className="detail-body settings-form">
                <p className="small" role="status">
                  {shown.length === 0
                    ? "Keine Nachweise für diese Auswahl."
                    : `${shown.length} von ${entries.length}`}
                </p>
              </div>
              {shown.length > 0 && (
                <div
                  className="table-wrap card-wrap table-sticky"
                  tabIndex={0}
                  role="region"
                  aria-label="Liste der Nachweise"
                >
                  <table className="table-cards">
                    <caption className="visually-hidden">{source.caption}</caption>
                    <thead>
                      <tr>
                        <SortHeader state={sortGroup} sortKey="titel">
                          Titel
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="art">
                          Art
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="datum">
                          Datum
                        </SortHeader>
                        <th scope="col">Partner</th>
                        <th scope="col">Datei</th>
                      </tr>
                    </thead>
                    {buckets.map((bucket) => {
                      const isOpen = groupsOpen.isOpen(bucket.key);
                      return (
                        <tbody key={bucket.key || "alle"}>
                          {sortGroup.group !== "keine" && (
                            <GroupHead
                              colSpan={5}
                              title={bucket.key}
                              meta={`${bucket.rows.length}`}
                              open={isOpen}
                              onToggle={() => groupsOpen.toggle(bucket.key)}
                            />
                          )}
                          {isOpen &&
                            bucket.rows.map((entry) => (
                              <tr
                                key={entry.id}
                                {...rowLink({
                                  onOpen: () => setOpen(entry.id),
                                  selected: entry.id === open,
                                })}
                              >
                                <th scope="row">
                                  <button
                                    type="button"
                                    className="button-link link-title"
                                    onClick={() => setOpen(entry.id)}
                                  >
                                    {entry.title}
                                  </button>
                                  {entry.note && (
                                    <span className="small tenant-part">{entry.note}</span>
                                  )}
                                </th>
                                <td data-label="Art">
                                  <span className={source.pills[entry.kind] ?? "pill pill-neutral"}>
                                    {source.kinds[entry.kind] ?? entry.kind}
                                  </span>
                                </td>
                                <td data-label="Datum">{formatDay(entry.happened_on)}</td>
                                <td data-label="Partner">{entry.partner_name || "–"}</td>
                                <td data-label="Datei" className="small">
                                  {TYPE_LABELS[entry.content_type] ?? "Datei"} ·{" "}
                                  {sizeText(entry.size)}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      );
                    })}
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {canEdit && entries && (
        <UploadForm
          source={source}
          partners={partners}
          onDone={(next, title) => changed(next, `„${title}“ ist hochgeladen.`)}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {selected && (
        <EvidenceSheet
          key={selected.id}
          source={source}
          entry={selected}
          canEdit={canEdit}
          partners={partners}
          onClose={() => setOpen(null)}
          onChanged={changed}
        />
      )}
    </div>
  );
}
