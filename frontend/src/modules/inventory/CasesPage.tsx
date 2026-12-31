import { ErrorSummary, Field } from "../../components/Field";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { errorText } from "../../api";
import { Link } from "../../components/Link";
import { LookupPicker } from "./LookupPicker";
import { FilterBar } from "../../components/FilterBar";
import { ReviewDialog, useWindowSaved, WindowActions } from "../../components/ReviewDialog";
import { useReviewSelection, type ReviewSelection } from "../../components/ReviewSheet";
import { EXITS_PATH } from "../../navigation";
import { MoreButton, useDebounced, usePagedList } from "./paged";
import { EventList } from "./parts";
import {
  emptyRetire,
  retireConfirm,
  RetireFields,
  retireInput,
  retireProblems,
  type RetireDraft,
} from "./RetireFields";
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
  fetchMasterData,
  fetchSyncStatus,
  formatDate,
  formatDay,
  hardwarePath,
  INVENTORY_EDITOR_ROLE,
  loanPath,
  positionPath,
  ninjaFactRows,
  runSyncNow,
  today,
  type Case,
  type CaseFilter,
  type CaseKind,
  type CaseSummary,
  type DecisionInput,
  type DecisionOption,
  type LookupItem,
  type LookupKind,
  type MasterData,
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
import { useKept } from "../../router";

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

/** Was eine Entscheidung zusätzlich braucht: Suche nach Stelle, Arbeitsplatz, Raum oder Gerät. */
const TARGETS: Record<
  string,
  {
    kind: LookupKind;
    label: string;
    placeholder: string;
    missing: string;
    key: keyof DecisionInput;
  }
> = {
  stelle: {
    kind: "position",
    label: "Stelle",
    placeholder: "Nummer, Stelle, Person oder Abteilung …",
    missing: "Bitte wähle eine Stelle.",
    key: "position_id",
  },
  arbeitsplatz: {
    kind: "workplace",
    label: "Arbeitsplatz",
    placeholder: "Nummer, Raum oder Person …",
    missing: "Bitte wähle einen Arbeitsplatz.",
    key: "workplace_id",
  },
  lager: {
    kind: "room",
    label: "Raum (freiwillig)",
    placeholder: "Raum, Etage oder Standort …",
    missing: "",
    key: "room_id",
  },
  gleich: {
    kind: "hardware",
    label: "Vorhandenes Gerät",
    placeholder: "Name, Hostname, Seriennummer oder Inventurnummer …",
    missing: "Bitte wähle das vorhandene Gerät.",
    key: "hardware_id",
  },
};

/** Vorbelegung: das vermutlich gleiche Gerät bzw. der Arbeitsplatz des Rechners am Monitor. */
function suggestedTarget(entry: Case, decision: string): LookupItem | null {
  if (decision === "gleich" && entry.hint) {
    const hint = entry.hint;
    return {
      id: hint.id,
      label: hint.label,
      detail: [
        hint.label === hint.name ? hint.hostname : hint.name,
        hint.serial ? `SN ${hint.serial}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }
  const workplace = entry.facts.suggest_workplace_id;
  if (decision === "arbeitsplatz" && entry.kind === "monitor" && workplace) {
    return {
      id: workplace,
      label: `Arbeitsplatz von ${entry.facts.host ?? "dem Rechner"}`,
      detail: "Vorschlag: dort steht der Rechner, an dem der Monitor hängt",
    };
  }
  return null;
}

/** Felder und Knopf einer Möglichkeit. Nur was sich nicht einfach zurücknehmen lässt, fragt nach. */
function Decision({
  entry,
  option,
  onDone,
}: {
  entry: Case;
  option: DecisionOption;
  onDone: (next: Case) => void;
}) {
  const formId = useId();
  const field = TARGETS[option.id];
  const [target, setTarget] = useState<LookupItem | null>(() => suggestedTarget(entry, option.id));
  const [dueOn, setDueOn] = useState("");
  const device =
    option.id === "ausgemustert" && entry.hardware?.status !== "ausgemustert"
      ? entry.hardware
      : null;
  const [retire, setRetire] = useState<RetireDraft>(emptyRetire);
  const [reasons, setReasons] = useState<MasterData["reasons"] | null>(null);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const needsReasons = device !== null;
  useEffect(() => {
    if (!needsReasons) {
      return;
    }
    let active = true;
    fetchMasterData().then(
      (master) => active && setReasons(master.reasons),
      (problem: unknown) =>
        active && setError(errorText(problem, "Die Gründe konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [needsReasons]);
  const hasStorage = device?.has_storage ?? false;
  const problems = tried && device ? retireProblems(retire, hasStorage) : [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const body: DecisionInput = { decision: option.id };
    if (field && target) {
      Object.assign(body, { [field.key]: target.id });
    } else if (field?.missing) {
      setError(field.missing);
      return;
    }
    if (option.id === "verlaengert") {
      if (!dueOn || dueOn < today()) {
        setError("Bitte wähle ein neues Rückgabedatum ab heute.");
        return;
      }
      body.due_on = dueOn;
    }
    if (device) {
      setTried(true);
      const input = retireInput(retire, hasStorage);
      if (!input) {
        return;
      }
      body.retire = input;
    }
    setError(null);
    const save = () => {
      setBusy(true);
      return decideCase(entry.id, body).then(onDone, (problem: unknown) => {
        setError(errorText(problem, "Die Entscheidung konnte nicht gespeichert werden."));
        setBusy(false);
      });
    };
    if (!option.confirm) {
      void save();
      return;
    }
    const question = device
      ? retireConfirm(device.label)
      : {
          title: `${option.label}?`,
          text: `${option.hint} Danach ist der Vorgang abgeschlossen.`,
        };
    ask({ ...question, action: option.action }, save);
  };

  return (
    <form id={formId} className="settings-form form-stack" onSubmit={onSubmit} noValidate>
      {field && (
        <LookupPicker
          kind={field.kind}
          computers={option.id === "gleich"}
          label={field.label}
          placeholder={field.placeholder}
          value={target}
          onChange={(next) => {
            setTarget(next);
            setError(null);
          }}
        />
      )}
      {option.id === "verlaengert" && (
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
      {device && (
        <>
          <ErrorSummary problems={problems} />
          <RetireFields
            draft={retire}
            onChange={setRetire}
            reasons={reasons ?? []}
            hasStorage={hasStorage}
            problems={problems}
            disabled={busy}
          />
        </>
      )}
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      <WindowActions>
        <button
          type="submit"
          form={formId}
          className="button button-primary"
          disabled={busy || (needsReasons && reasons === null)}
        >
          {option.action}
        </button>
      </WindowActions>
      {confirmDialog}
    </form>
  );
}

function NoteForm({ entry, onDone }: { entry: Case; onDone: (next: Case) => void }) {
  const [text, setText] = useState("");
  const saved = useWindowSaved();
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
        saved();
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
    "Das Konto der Person in Entra war nicht mehr aktiv. Heute steht das unter „Austritte“.",
};

/** Fenster eines Vorgangs: was zu entscheiden ist, Angaben, Entscheidung und Verlauf. */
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
      // Mit Rechten gleich in voller Breite, sonst springt das Fenster nach dem Laden
      <ReviewDialog
        label="Vorgang"
        title="Vorgang"
        {...nav}
        decide={canEdit && !failed ? <Loading /> : undefined}
      >
        {failed ? (
          <p role="alert" className="hint-box hint-bad">
            {failed}
          </p>
        ) : (
          !canEdit && <Loading />
        )}
      </ReviewDialog>
    );
  }
  const open = shown.status !== "fertig";
  const facts = ninjaFactRows(shown.facts);
  const loanLike =
    shown.kind === "rueckgabe" || shown.kind === "ueberfaellig" || shown.kind === "person_inaktiv";
  return (
    <ReviewDialog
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
              <Link to={hardwarePath(shown.hint.id)}>{shown.hint.label}</Link>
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
                    <Link to={hardwarePath(shown.hardware.id)}>{shown.hardware.label}</Link>
                    {shown.hardware.status === "ausgemustert" ? " (ausgemustert)" : ""}
                  </dd>
                </div>
              )}
            </>
          )}
        </>
      }
      question={shown.kind === "person_inaktiv" ? "Wie geht es weiter?" : undefined}
      decide={
        canEdit && open && shown.kind === "person_inaktiv" ? (
          <>
            <p>Die Rückgabe der Geräte und die Stelle klärst du beim Austritt der Person.</p>
            <WindowActions>
              <Link to={EXITS_PATH} className="button button-primary">
                Zu den Austritten
              </Link>
            </WindowActions>
          </>
        ) : undefined
      }
      choices={
        canEdit && open
          ? decisionOptions(shown).map((option) => ({
              value: option.id,
              label: option.label,
              hint: option.hint,
              body: <Decision entry={shown} option={option} onDone={onDecided} />,
            }))
          : []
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

/** Zeile der Vorgangstabelle. Die ganze Zeile öffnet das Fenster, für Tastatur und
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
 *  die ganze Breite, ein Vorgang öffnet als Fenster (`?auswahl=`). Alte Adressen
 *  `/bestand/vorgaenge/<id>` (`caseId`) leitet die Seite dorthin um. */
export function CasesPage({ caseId, roles }: { caseId: number | null; roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [filter, setFilter] = useState<CaseFilter>("offen");
  const [kind, setKind] = useState<CaseKind | "alle">("alle");
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useKept("suche");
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
      window.history.replaceState(window.history.state, "", casePath(caseId));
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
            {!cases && !failed && <Loading page />}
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
