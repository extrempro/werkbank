import { ErrorSummary, Field, type Problem } from "../../components/Field";
import { useEffect, useId, useState, type FormEvent } from "react";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { errorText } from "../../api";
import { Link } from "../../components/Link";
import { LookupPicker } from "./LookupPicker";
import { FilterBar } from "../../components/FilterBar";
import {
  ReviewSheet,
  useReviewSelection,
  type ReviewSelection,
} from "../../components/ReviewSheet";
import { MoreButton, useDebounced, usePagedList } from "./paged";
import { EventList } from "./parts";
import {
  deviceProblems,
  DevicesError,
  devicesPart,
  PersonDevices,
  useLeavingDevices,
} from "./PersonDevices";
import { PersonPicker } from "./PersonPicker";
import {
  addCaseNote,
  applyCaseBulk,
  exportCases,
  previewCaseBulk,
  type CaseBulk,
  CASE_FILTERS,
  CASE_KIND_SHORT,
  CASE_STATES,
  casePath,
  decideCase,
  decisionOptions,
  fetchCase,
  fetchCases,
  fetchSyncStatus,
  formatDate,
  formatDay,
  groupOptions,
  hardwarePath,
  INVENTORY_EDITOR_ROLE,
  loanPath,
  positionPath,
  ninjaFactRows,
  runSyncNow,
  setCaseStatus,
  takeCase,
  today,
  type Case,
  type CaseFilter,
  type CaseKind,
  type CaseSummary,
  type Person,
  type DecisionInput,
  type LookupItem,
  type SyncStatus,
} from "./api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import {
  GroupHead,
  groupRuns,
  listView,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupCount,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";

function formatMoment(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "–"
    : date.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
}

/** Stand des Abgleichs mit NinjaOne und „Jetzt abgleichen“. */
function SyncBar({ canEdit }: { canEdit: boolean }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchSyncStatus().then(
      (result) => active && setStatus(result),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  if (!status) {
    return null;
  }
  if (!status.enabled) {
    return (
      <p className="sync-bar small">
        Der Abgleich mit NinjaOne ist ausgeschaltet. Einschalten kann ihn ein Admin in der
        Verwaltung unter „Verbindungen“.
      </p>
    );
  }
  const last = status.last_run;
  return (
    <div className="sync-bar">
      <p className="small">
        {last ? (
          <>
            NinjaOne: zuletzt {formatMoment(last.started_at)}
            {last.status === "ok"
              ? ` · ${last.devices} Geräte, ${last.new_cases} neu, ${last.missing_cases} fehlen`
              : ""}
          </>
        ) : (
          "Noch kein Abgleich mit NinjaOne."
        )}
        {status.next_run_at && (
          <span className="sync-next"> · nächster: {formatMoment(status.next_run_at)}</span>
        )}
      </p>
      {last && last.status !== "ok" && (
        <p role="alert" className="hint-box hint-bad">
          Der letzte Abgleich ist fehlgeschlagen: {last.error}
        </p>
      )}
      {canEdit && (
        <button
          type="button"
          className="button button-secondary"
          onClick={() =>
            runSyncNow().then(
              () => setNotice("Der Abgleich startet in Kürze. Lade die Seite danach neu."),
              (problem: unknown) =>
                setNotice(errorText(problem, "Der Abgleich ließ sich nicht starten.")),
            )
          }
        >
          Jetzt abgleichen
        </button>
      )}
      <Feedback
        message={notice ? { kind: "status", text: notice } : null}
        onClose={() => setNotice(null)}
      />
    </div>
  );
}

/** Entscheidung für einen offenen Vorgang; Zusatzfelder je nach Auswahl. */
function DecisionForm({ entry, onDone }: { entry: Case; onDone: (next: Case) => void }) {
  const options = decisionOptions(entry);
  const [choice, setChoice] = useState("");
  // Erklärung zu einer Möglichkeit: per „i“ oder für die gewählte
  const [info, setInfo] = useState<string | null>(null);
  const hintId = useId();
  // Gewählte Stelle, Arbeitsplatz, Raum oder Gerät (Auswahl mit Suche)
  const [target, setTarget] = useState<LookupItem | null>(null);
  const [dueOn, setDueOn] = useState("");
  const [person, setPerson] = useState<Person | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const [problems, setProblems] = useState<Problem[]>([]);
  // Die Person verlässt die Stelle: je Gerät entscheiden
  const placeId = entry.facts.position_id;
  const leaving = useLeavingDevices(
    entry.kind === "person_inaktiv" && placeId && (choice === "frei" || choice === "nachfolge")
      ? { area: "bestand", ids: [placeId] }
      : null,
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!choice) {
      setError("Bitte wähle eine Entscheidung.");
      return;
    }
    const body: DecisionInput = { decision: choice };
    if (choice === "stelle" || choice === "arbeitsplatz" || choice === "gleich") {
      if (!target) {
        setError(
          choice === "stelle"
            ? "Bitte wähle eine Stelle."
            : choice === "arbeitsplatz"
              ? "Bitte wähle einen Arbeitsplatz."
              : "Bitte wähle das vorhandene Gerät.",
        );
        return;
      }
      if (choice === "stelle") {
        body.position_id = target.id;
      } else if (choice === "arbeitsplatz") {
        body.workplace_id = target.id;
      } else {
        body.hardware_id = target.id;
      }
    }
    if (choice === "lager" && target) {
      body.room_id = target.id;
    }
    if (choice === "nachfolge") {
      if (!person) {
        setError("Bitte wähle die neue Person.");
        return;
      }
      body.person_oid = person.oid;
    }
    if (choice === "verlaengert") {
      if (!dueOn || dueOn < today()) {
        setError("Bitte wähle ein neues Rückgabedatum ab heute.");
        return;
      }
      body.due_on = dueOn;
    }
    const missing = deviceProblems(leaving.places, leaving.choices);
    setProblems(missing);
    if (missing.length > 0) {
      return;
    }
    Object.assign(body, devicesPart(leaving.places, leaving.choices));
    const option = options.find((item) => item.id === choice);
    setError(null);
    ask(
      {
        title: `${option?.label ?? "Entscheidung"}?`,
        text: `${option?.hint ?? ""} ${choice === "pruefen" ? "Der Vorgang bleibt offen." : "Danach ist der Vorgang abgeschlossen."}`.trim(),
        action: choice === "pruefen" ? "Übernehmen" : "Abschließen",
      },
      () => {
        setBusy(true);
        return decideCase(entry.id, body).then(onDone, (problem: unknown) => {
          setError(errorText(problem, "Die Entscheidung konnte nicht gespeichert werden."));
          leaving.reload();
          setBusy(false);
        });
      },
    );
  };

  const hinted = options.find((option) => option.id === (info ?? choice));
  const suggested = entry.facts.suggest_workplace_id;
  const pick = (id: string) => {
    setChoice(id);
    setInfo(null);
    setError(null);
    setProblems([]);
    if (id === "gleich" && entry.hint) {
      const hint = entry.hint;
      setTarget({
        id: hint.id,
        label: hint.name,
        detail: [hint.hostname, hint.serial ? `SN ${hint.serial}` : ""].filter(Boolean).join(" · "),
      });
    } else if (id === "arbeitsplatz" && entry.kind === "monitor" && suggested) {
      setTarget({
        id: suggested,
        label: `Arbeitsplatz von ${entry.facts.host ?? "dem Rechner"}`,
        detail: "Vorschlag: dort steht der Rechner, an dem der Monitor hängt",
      });
    } else {
      setTarget(null);
    }
  };

  return (
    <form className="settings-form form-stack case-decision" onSubmit={onSubmit} noValidate>
      <fieldset className="seg-field">
        <legend>
          {entry.kind === "neu"
            ? "Was soll mit dem Gerät passieren?"
            : entry.kind === "monitor"
              ? "Wo gehört der Monitor hin?"
              : entry.kind === "person_inaktiv"
                ? "Wie geht es weiter?"
                : entry.kind === "rueckgabe"
                  ? "Wie sind die Geräte zurückgekommen?"
                  : entry.kind === "ueberfaellig"
                    ? "Wie geht es mit dem Verleih weiter?"
                    : "Was ist mit dem Gerät?"}
        </legend>
        {groupOptions(options).map((group) => (
          <div
            key={group.title || "alle"}
            className="case-option-group"
            role={group.title ? "group" : undefined}
            aria-label={group.title || undefined}
          >
            {group.title && (
              <span className="case-option-group-title" aria-hidden="true">
                {group.title}
              </span>
            )}
            <div className="case-options">
              {group.options.map((option) => (
                <span key={option.id} className="case-option-wrap" data-abstand="verbunden">
                  <button
                    type="button"
                    className="case-option"
                    aria-pressed={choice === option.id}
                    onClick={() => pick(option.id)}
                  >
                    {option.label}
                  </button>
                  <button
                    type="button"
                    className="case-info"
                    aria-label={`Erklärung zu „${option.label}“`}
                    aria-expanded={info === option.id}
                    aria-controls={hintId}
                    onClick={() => setInfo(info === option.id ? null : option.id)}
                  >
                    i
                  </button>
                </span>
              ))}
            </div>
          </div>
        ))}
        {hinted && (
          <p id={hintId} className="small case-option-hint">
            <strong>{hinted.label}:</strong> {hinted.hint}
          </p>
        )}
      </fieldset>
      {choice === "stelle" && (
        <LookupPicker
          kind="position"
          label="Stelle"
          placeholder="Nummer, Stelle, Person oder Abteilung …"
          value={target}
          onChange={setTarget}
        />
      )}
      {choice === "arbeitsplatz" && (
        <LookupPicker
          kind="workplace"
          label="Arbeitsplatz"
          placeholder="Nummer, Raum oder Person …"
          value={target}
          onChange={setTarget}
        />
      )}
      {choice === "lager" && (
        <LookupPicker
          kind="room"
          label="Raum (freiwillig)"
          placeholder="Raum, Etage oder Standort …"
          value={target}
          onChange={setTarget}
        />
      )}
      {choice === "nachfolge" && (
        <PersonPicker
          value={person}
          onChange={setPerson}
          label="Neue Person"
          hint="Person aus Entra."
        />
      )}
      <ErrorSummary problems={problems} />
      <PersonDevices
        places={leaving.places}
        choices={leaving.choices}
        onChange={leaving.setChoices}
        successor={choice === "nachfolge" ? (person?.name ?? "die neue Person") : ""}
        problems={problems}
      />
      {choice === "verlaengert" && (
        <Field label="Neues Rückgabedatum">
          {(control) => (
            <input
              {...control}
              type="date"
              value={dueOn}
              min={today()}
              onChange={(event) => setDueOn(event.target.value)}
            />
          )}
        </Field>
      )}
      {choice === "gleich" && (
        <LookupPicker
          kind="hardware"
          computers
          label="Vorhandenes Gerät"
          placeholder="Name, Hostname, Seriennummer oder Inventurnummer …"
          value={target}
          onChange={setTarget}
        />
      )}
      {choice === "ausgemustert" && entry.hardware && entry.hardware.status !== "ausgemustert" && (
        <p className="hint-box hint-warn">
          Das Gerät ist noch im Bestand.{" "}
          <Link to={hardwarePath(entry.hardware.id)}>Gerät öffnen und ausmustern</Link>, danach hier
          abschließen.
        </p>
      )}
      <DevicesError error={leaving.error} reload={leaving.reload} />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      <div className="project-actions">
        <button type="submit" className="button button-primary" disabled={busy || !leaving.ready}>
          {choice === "pruefen" ? "Übernehmen" : "Übernehmen und abschließen"}
        </button>
      </div>
      {confirmDialog}
    </form>
  );
}

function NoteForm({ entry, onDone }: { entry: Case; onDone: (next: Case) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) {
      setError("Bitte trag einen Text ein.");
      return;
    }
    addCaseNote(entry.id, text.trim()).then(
      (next) => {
        setText("");
        setError(null);
        onDone(next);
      },
      (problem: unknown) =>
        setError(errorText(problem, "Die Notiz konnte nicht gespeichert werden.")),
    );
  };
  return (
    <form className="settings-form form-stack" onSubmit={onSubmit} noValidate>
      <div className="tool-row">
        <Field label="Notiz">
          {(control) => (
            <input
              {...control}
              type="text"
              value={text}
              maxLength={300}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        <button type="submit" className="button button-secondary">
          Notiz speichern
        </button>
      </div>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
    </form>
  );
}

/** Was an einem Vorgang zu entscheiden ist, in einem Satz. */
const CASE_SUMMARY: Record<CaseKind, string> = {
  neu: "NinjaOne meldet ein Gerät, das noch nicht im Bestand steht.",
  weg: "Ein Gerät aus dem Bestand taucht in NinjaOne nicht mehr auf.",
  monitor: "An einem Rechner hängt ein Monitor, der noch nicht im Bestand steht.",
  rueckgabe: "Geräte aus einem Verleih sind zurück und sollten geprüft werden.",
  ueberfaellig: "Ein Verleih ist über das Rückgabedatum hinaus.",
  person_inaktiv:
    "Das Konto der Person in Entra ist nicht mehr aktiv, sie ist aber noch eingetragen.",
};

/** Prüfblatt eines Vorgangs: was zu entscheiden ist, Angaben, Entscheidung und Verlauf. */
function CaseSheet({
  caseId,
  canEdit,
  review,
  onDecided,
  onChanged,
}: {
  caseId: number;
  canEdit: boolean;
  review: ReviewSelection<CaseSummary>;
  onDecided: (next: Case) => void;
  onChanged: () => void;
}) {
  const [entry, setEntry] = useState<Case | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchCase(caseId).then(
      (result) => active && setEntry(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Der Vorgang konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [caseId]);

  const shown = entry && entry.id === caseId ? entry : null;
  const update = (next: Case) => {
    setEntry(next);
    setNotice(null);
    onChanged();
  };
  const nav = {
    position: review.position,
    total: review.total,
    onPrev: review.prev,
    onNext: review.next,
    onClose: review.close,
  };
  if (!shown) {
    return (
      <ReviewSheet label="Vorgang" title="Vorgang" {...nav}>
        {failed ? (
          <p role="alert" className="hint-box hint-bad">
            {failed}
          </p>
        ) : (
          <p role="status">Wird geladen …</p>
        )}
      </ReviewSheet>
    );
  }
  const open = shown.status !== "fertig";
  const facts = ninjaFactRows(shown.facts);
  const loanLike =
    shown.kind === "rueckgabe" || shown.kind === "ueberfaellig" || shown.kind === "person_inaktiv";
  return (
    <ReviewSheet
      label={`Vorgang ${shown.number}: ${shown.title}`}
      badges={
        <>
          <span className="mono">{shown.number}</span>
          <span>{shown.kind_label}</span>
          <span className={`pill ${CASE_STATES[shown.status].pill}`}>
            {CASE_STATES[shown.status].label}
          </span>
        </>
      }
      title={shown.title}
      summary={
        <>
          {CASE_SUMMARY[shown.kind]}
          {shown.hint && (
            <span className="hint-box hint-warn review-hint">
              <strong>Möglicherweise dasselbe Gerät.</strong> Der Hostname gehört schon zu{" "}
              <Link to={hardwarePath(shown.hint.id)}>{shown.hint.name}</Link>
              {shown.hint.serial ? ` (SN ${shown.hint.serial})` : ""}. Eine andere Seriennummer
              kommt zum Beispiel nach einem Mainboardtausch vor.
            </span>
          )}
        </>
      }
      {...nav}
      facts={
        <>
          <div>
            <dt>Eingang</dt>
            <dd>{formatDate(shown.created_at)}</dd>
          </div>
          <div>
            <dt>Bearbeitet von</dt>
            <dd>
              {shown.assignee ? (
                <PersonName oid={shown.assignee_oid} name={shown.assignee} />
              ) : (
                "noch niemand"
              )}
            </dd>
          </div>
          {loanLike ? (
            <>
              {shown.kind === "person_inaktiv" && shown.facts.reason && (
                <div>
                  <dt>Konto in Entra</dt>
                  <dd>
                    {shown.facts.reason === "geloescht" ? "nicht mehr vorhanden" : "deaktiviert"}
                  </dd>
                </div>
              )}
              {shown.kind === "person_inaktiv" && shown.facts.upn && (
                <div>
                  <dt>Anmeldename</dt>
                  <dd className="mono">{shown.facts.upn}</dd>
                </div>
              )}
              {shown.facts.position_id !== undefined && (
                <div>
                  <dt>Stelle</dt>
                  <dd>
                    <Link to={positionPath(shown.facts.position_id)}>
                      {shown.facts.position_number} {shown.facts.position_name}
                    </Link>
                  </dd>
                </div>
              )}
              {shown.facts.loan_id !== undefined && (
                <div>
                  <dt>Verleih</dt>
                  <dd>
                    <Link to={loanPath(shown.facts.loan_id)}>
                      {shown.facts.loan_number ?? "öffnen"}
                    </Link>
                  </dd>
                </div>
              )}
              {shown.facts.person && (
                <div>
                  <dt>Person</dt>
                  <dd>{shown.facts.person}</dd>
                </div>
              )}
              {shown.facts.due_on && (
                <div>
                  <dt>Rückgabe war bis</dt>
                  <dd>{formatDay(shown.facts.due_on)}</dd>
                </div>
              )}
              {shown.facts.devices && shown.facts.devices.length > 0 && (
                <div>
                  <dt>Zurückgegeben</dt>
                  <dd>{shown.facts.devices.join(", ")}</dd>
                </div>
              )}
            </>
          ) : (
            <>
              {facts.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd className={row.mono ? "mono" : undefined}>{row.value}</dd>
                </div>
              ))}
              {shown.hardware && (
                <div>
                  <dt>Im Bestand</dt>
                  <dd>
                    <Link to={hardwarePath(shown.hardware.id)}>{shown.hardware.name}</Link>
                    {shown.hardware.status === "ausgemustert" ? " (ausgemustert)" : ""}
                  </dd>
                </div>
              )}
            </>
          )}
        </>
      }
      actions={
        canEdit && open ? (
          <>
            <Feedback
              message={notice ? { kind: "alert", text: notice } : null}
              onClose={() => setNotice(null)}
            />
            <div className="actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() =>
                  takeCase(shown.id).then(update, (problem: unknown) =>
                    setNotice(errorText(problem, "Das hat nicht geklappt.")),
                  )
                }
              >
                Ich übernehme
              </button>
              {shown.status === "arbeit" && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() =>
                    setCaseStatus(shown.id, "neu").then(update, (problem: unknown) =>
                      setNotice(errorText(problem, "Das hat nicht geklappt.")),
                    )
                  }
                >
                  Zurück auf „Neu“
                </button>
              )}
            </div>
            <DecisionForm key={shown.id} entry={shown} onDone={onDecided} />
          </>
        ) : undefined
      }
      history={
        <>
          {!open && (
            <p>
              Entschieden: {shown.decision_label || "–"}
              {shown.closed_at ? ` · ${formatDate(shown.closed_at)}` : ""}
            </p>
          )}
          {canEdit && <NoteForm entry={shown} onDone={update} />}
          <EventList events={shown.events} />
        </>
      }
    />
  );
}

/** Zeile der Vorgangstabelle. Die ganze Zeile öffnet das Prüfblatt, für Tastatur und
 *  Screenreader zählt der Verweis im Titel. */
function CaseRow({
  entry,
  selected,
  onOpen,
  pick,
}: {
  entry: CaseSummary;
  selected: boolean;
  onOpen: () => void;
  /** Kästchen für die Mehrfachbearbeitung (nur Bearbeiter) */
  pick?: { checked: boolean; onChange: (on: boolean) => void };
}) {
  const path = casePath(entry.id);
  return (
    <tr {...rowLink({ href: path, onOpen, selected, className: "case-row" })}>
      {pick && (
        <td className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${entry.number} auswählen`}
            checked={pick.checked}
            onChange={(event) => pick.onChange(event.target.checked)}
          />
        </td>
      )}
      <td className="col-nr mono nowrap">{entry.number}</td>
      <td className="case-title-cell">
        <span className="case-meta small">
          <span className="mono">{entry.number}</span> · {entry.kind_label} ·{" "}
          {formatDate(entry.created_at)}
        </span>
        <a
          href={path}
          aria-current={selected ? "true" : undefined}
          onClick={(event) => {
            const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
            if (event.button !== 0 || modified) {
              return;
            }
            event.preventDefault();
            onOpen();
          }}
        >
          {entry.title}
        </a>
      </td>
      <td className="col-extra nowrap">{entry.kind_label}</td>
      <td className="col-extra nowrap">{formatDate(entry.created_at)}</td>
      <td className="col-extra">
        {entry.assignee ? (
          <PersonName oid={entry.assignee_oid} name={entry.assignee} link={false} />
        ) : (
          "–"
        )}
      </td>
      <td className="nowrap">
        <span className={`pill ${CASE_STATES[entry.status].pill}`}>
          {CASE_STATES[entry.status].label}
        </span>
      </td>
    </tr>
  );
}

type CaseSort = "nummer" | "titel" | "art" | "eingang" | "bearbeiter" | "status";
type CaseGroup = "keine" | "art" | "status" | "bearbeiter";

const CASE_SORTS: SortOption<CaseSort>[] = [
  { key: "eingang", label: "Eingang", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "nummer", label: "Nummer", up: "aufsteigend", down: "absteigend" },
  { key: "titel", label: "Titel", up: "A bis Z", down: "Z bis A" },
  { key: "art", label: "Art", up: "A bis Z", down: "Z bis A" },
  { key: "bearbeiter", label: "Bearbeitet von", up: "A bis Z", down: "Z bis A" },
  { key: "status", label: "Status", up: "A bis Z", down: "Z bis A" },
];
const CASE_GROUPS: GroupOption<CaseGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "status", label: "nach Status" },
  { key: "bearbeiter", label: "nach Bearbeiter" },
];
const CASE_GROUP_OF: Record<Exclude<CaseGroup, "keine">, (row: CaseSummary) => string> = {
  art: (row) => row.kind_label,
  status: (row) => row.status,
  bearbeiter: (row) => row.assignee ?? "",
};

/** IT-Bestand › Vorgänge: Eingang für neue und fehlende Geräte aus NinjaOne. Die Tabelle nutzt
 *  die ganze Breite, ein Vorgang öffnet als Prüfblatt von rechts (`?auswahl=`). Alte Adressen
 *  `/bestand/vorgaenge/<id>` (`caseId`) leitet die Seite dorthin um. */
export function CasesPage({ caseId, roles }: { caseId: number | null; roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [filter, setFilter] = useState<CaseFilter>("offen");
  const [kind, setKind] = useState<CaseKind | "alle">("alle");
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [bulkStatus, setBulkStatus] = useState<"neu" | "arbeit">("arbeit");
  const [ask, confirmDialog] = useConfirm();
  const sortGroup = useSortGroup<CaseSort, CaseGroup>({
    storageKey: "werkbank-bestand-vorgaenge-ansicht",
    sorts: CASE_SORTS,
    groups: CASE_GROUPS,
    sort: { key: "eingang", up: false },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const view = listView(sortGroup);
  const paged = usePagedList<CaseSummary, { open: number; ids: number[]; groups: GroupCount[] }>(
    `${filter}|${kind}|${query}|${view.sort}|${view.group}`,
    reload,
    (offset, limit) =>
      fetchCases(filter, query, offset, limit, kind, view).then((result) => ({
        items: result.cases,
        total: result.total,
        extra: { open: result.open, ids: result.ids ?? [], groups: result.groups ?? [] },
      })),
    "Die Vorgänge konnten nicht geladen werden.",
  );
  const failed = paged.error;
  const cases = paged.items;
  const openCount = paged.extra ? paged.extra.open : null;
  const shownIds = (cases ?? []).map((entry) => entry.id);
  const selection = useSelection(shownIds, paged.extra?.ids ?? shownIds);
  const noun = (count: number) => (count === 1 ? "1 Vorgang" : `${count} Vorgänge`);
  const filterExport = {
    state: filter,
    kind,
    q: query,
    sort: view.sort,
    group: view.group,
  };
  const exportRows = (ids?: number[]) =>
    exportCases(ids ? { ...filterExport, ids } : filterExport).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const bulk = useBulkRun<CaseBulk>({
    preview: previewCaseBulk,
    apply: applyCaseBulk,
    noun,
    ask,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      setReload((current) => current + 1);
    },
    onExport: (ids) => void exportRows(ids),
    failText: "Die Vorgänge ließen sich nicht ändern.",
  });
  const groupKey = sortGroup.group === "keine" ? null : CASE_GROUP_OF[sortGroup.group];
  const groupCounts = new Map((paged.extra?.groups ?? []).map((group) => [group.key, group.count]));
  const groupName = (key: string) =>
    sortGroup.group === "status"
      ? (CASE_STATES[key as CaseSummary["status"]]?.label ?? key)
      : key || "niemand";
  const review = useReviewSelection(cases ?? [], (entry) => String(entry.id));
  const openedId = /^\d{1,9}$/.test(review.key) ? Number(review.key) : null;
  // Alte Adresse mit der Nummer im Pfad: auf die Liste mit Auswahl umleiten
  useEffect(() => {
    if (caseId !== null) {
      window.history.replaceState(null, "", casePath(caseId));
      window.dispatchEvent(new Event("werkbank:navigate"));
    }
  }, [caseId]);
  const decided = (next: Case) => {
    setMessage({
      kind: "status",
      text:
        next.status === "fertig"
          ? `${next.number} abgeschlossen: ${next.decision_label || "entschieden"}.`
          : `${next.number}: Entscheidung gespeichert.`,
    });
    review.advance();
    setReload((current) => current + 1);
  };

  return (
    <div className="page page-wide case-page">
      <header className="page-head case-top">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Vorgänge</h1>
        </div>
        {openCount !== null && <p className="case-count small">{openCount} offen</p>}
        <SyncBar canEdit={canEdit} />
      </header>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {confirmDialog}
      <FilterBar<CaseFilter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Nummer, Titel, Gerät, Seriennummer …",
          onChange: setSearch,
          hits: (cases ?? []).map((entry) => ({
            key: entry.id,
            title: entry.title,
            extra: entry.kind_label,
            meta: entry.number,
            href: casePath(entry.id),
          })),
          total: paged.total,
        }}
        status={{
          label: "Status",
          value: filter,
          onChange: setFilter,
          options: CASE_FILTERS.map((entry) => ({
            value: entry.id,
            label: entry.label,
            count: entry.id === "offen" ? openCount : null,
          })),
        }}
        moreActive={kind !== "alle" ? 1 : 0}
        onReset={
          search !== "" || filter !== "offen" || kind !== "alle" || sortGroup.changed
            ? () => {
                setSearch("");
                setFilter("offen");
                setKind("alle");
                sortGroup.reset();
              }
            : undefined
        }
        extra={<SortGroupFields state={sortGroup} />}
        more={
          <label className="filter-field">
            Art
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value as CaseKind | "alle")}
            >
              <option value="alle">Alle Arten</option>
              {(Object.keys(CASE_KIND_SHORT) as CaseKind[]).map((key) => (
                <option key={key} value={key}>
                  {CASE_KIND_SHORT[key]}
                </option>
              ))}
            </select>
          </label>
        }
      />
      <div className="case-layout case-layout-table">
        <div className="panel case-list">
          {cases && cases.length > 0 && (
            <div className="list-head">
              <p className="small" role="status">
                {cases.length < paged.total ? `${cases.length} von ${paged.total}` : paged.total}{" "}
                {paged.total === 1 ? "Vorgang" : "Vorgänge"}
              </p>
              <span className="list-head-actions">
                {canEdit && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => selection.toggleVisible(!selection.allVisible)}
                  >
                    {selection.allVisible
                      ? "Auswahl der angezeigten aufheben"
                      : "Angezeigte wählen"}
                  </button>
                )}
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void exportRows()}
                >
                  Excel-Export
                </button>
              </span>
            </div>
          )}
          <div className="case-scroll">
            {!cases && !failed && <p role="status">Wird geladen …</p>}
            {cases && cases.length === 0 && (
              <p className="empty">
                {query.trim()
                  ? "Kein Vorgang passt zur Suche."
                  : "Keine Vorgänge in diesem Status."}
              </p>
            )}
            {cases && cases.length > 0 && (
              <table className="case-table" aria-label="Vorgänge">
                <thead>
                  <tr>
                    {canEdit && (
                      <th scope="col" className="col-pick">
                        <input
                          type="checkbox"
                          className="check"
                          aria-label="Alle angezeigten Vorgänge auswählen"
                          checked={selection.allVisible}
                          onChange={(event) => selection.toggleVisible(event.target.checked)}
                        />
                      </th>
                    )}
                    <SortHeader state={sortGroup} sortKey="nummer" className="col-nr">
                      Nr.
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="titel">
                      Titel
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="art" className="col-extra">
                      Art
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="eingang" className="col-extra">
                      Eingang
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="bearbeiter" className="col-extra">
                      Bearbeitet von
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="status">
                      Status
                    </SortHeader>
                  </tr>
                </thead>
                {groupRuns(cases, groupKey).map((run) => {
                  const open = groupsOpen.isOpen(run.key);
                  return (
                    <tbody key={run.key || "ohne"}>
                      {groupKey && (
                        <GroupHead
                          colSpan={canEdit ? 7 : 6}
                          title={groupName(run.key)}
                          meta={noun(groupCounts.get(run.key) ?? run.rows.length)}
                          open={open}
                          onToggle={() => groupsOpen.toggle(run.key)}
                        />
                      )}
                      {open &&
                        run.rows.map((entry) => (
                          <CaseRow
                            key={entry.id}
                            entry={entry}
                            selected={entry.id === openedId}
                            onOpen={() => review.open(String(entry.id))}
                            pick={
                              canEdit
                                ? {
                                    checked: selection.has(entry.id),
                                    onChange: (on) => selection.toggle(entry.id, on),
                                  }
                                : undefined
                            }
                          />
                        ))}
                    </tbody>
                  );
                })}
              </table>
            )}
            {cases && (
              <MoreButton
                shown={cases.length}
                total={paged.total}
                loading={paged.loadingMore}
                onMore={paged.more}
              />
            )}
          </div>
          {canEdit && (
            <SelectionBar selection={selection} total={paged.total} noun={["Vorgang", "Vorgänge"]}>
              <button
                type="button"
                className="button button-secondary"
                disabled={bulk.busy}
                onClick={() =>
                  bulk.run(
                    { ids: selection.ids, action: "uebernehmen" },
                    {
                      title: `${noun(selection.count)} übernehmen?`,
                      action: "{n} übernehmen",
                      verb: "übernommen",
                    },
                  )
                }
              >
                Übernehmen
              </button>
              <label className="filter-field">
                Status
                <select
                  value={bulkStatus}
                  onChange={(event) => setBulkStatus(event.target.value as "neu" | "arbeit")}
                >
                  <option value="arbeit">In Bearbeitung</option>
                  <option value="neu">Neu</option>
                </select>
              </label>
              <button
                type="button"
                className="button button-secondary"
                disabled={bulk.busy}
                onClick={() =>
                  bulk.run(
                    { ids: selection.ids, action: "status", status: bulkStatus },
                    {
                      title: `Status für ${noun(selection.count)} setzen?`,
                      action: "Für {n} setzen",
                      verb: "geändert",
                    },
                  )
                }
              >
                Status setzen
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void exportRows(selection.ids)}
              >
                Auswahl exportieren
              </button>
            </SelectionBar>
          )}
        </div>
      </div>
      {openedId !== null && (
        <CaseSheet
          key={openedId}
          caseId={openedId}
          canEdit={canEdit}
          review={review}
          onDecided={decided}
          onChanged={() => setReload((current) => current + 1)}
        />
      )}
    </div>
  );
}
