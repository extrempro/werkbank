import { DeptTag } from "../../components/DeptTag";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { rowLink } from "../../components/rowLink";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { DepartmentChoice } from "../../components/DepartmentChoice";
import { FixedChoice } from "../../components/ListChoice";
import { EmptyList } from "../../components/EmptyList";
import { MenuButton } from "../../components/MenuButton";
import { ReasonNote, TodoGroups, type TodoGroupItem } from "../../components/TodoGroups";
import { replaceParams } from "../monitoring/fortigate/params";
import { Few } from "./devices";
import { KindList } from "./DeviceRows";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import {
  BULK_CLEAR,
  bulkValueOf,
  SelectionBar,
  useBulkRun,
  useSelection,
} from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import {
  DEPT_PARAM,
  deptOptions,
  listAddress,
  PickField,
  siteParam,
  usePick,
} from "../../components/PickFilter";
import { optionLabel, SavedFilters } from "../../components/SavedFilters";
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
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_MASTER_PATH, INVENTORY_POSITIONS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam, useKept, viewParam } from "../../router";
import { LeavingSoftware } from "./LeavingSoftware";
import {
  deviceProblems,
  DevicesError,
  devicesPart,
  PersonDevices,
  useLeavingDevices,
  type DeviceSource,
} from "./PersonDevices";
import { PersonPicker } from "./PersonPicker";
import {
  applyPositionBulk,
  createPosition,
  exportPositions,
  previewPositionBulk,
  type PositionBulk,
  fetchMasterData,
  fetchPositions,
  formatDay,
  INVENTORY_EDITOR_ROLE,
  POSITION_FILTERS,
  positionPath,
  type Department,
  type Person,
  type Position,
  type PositionFilter,
  type PositionInput,
  type PositionList,
  type PositionReason,
  type PositionSummary,
} from "./api";
import { MoreButton, rememberList, useDebounced, useLast, usePagedList } from "./paged";
import { roomTitle } from "./roomKinds";

/** Maske für eine Stelle; beim Anlegen und Bearbeiten gleich. */
export function PositionForm({
  departments,
  positionId = null,
  title,
  sub,
  initial,
  submitLabel,
  save,
  onSaved,
  onCancel,
}: {
  departments: Department[];
  /** vorhandene Stelle; beim Wechsel der Person fragt die Maske nach deren Geräten */
  positionId?: number | null;
  title: string;
  sub?: string;
  initial: PositionInput;
  submitLabel: string;
  save: (body: PositionInput) => Promise<Position>;
  onSaved: (position: Position) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [departmentId, setDepartmentId] = useState(
    initial.department_id === null ? "" : String(initial.department_id),
  );
  const [person, setPerson] = useState<Person | null>(initial.person);
  const [personText, setPersonText] = useState(initial.person_text);
  const [staffGroup, setStaffGroup] = useState(initial.staff_group);
  const [note, setNote] = useState(initial.note);
  const [outside, setOutside] = useState(Boolean(initial.outside_list));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const changing =
    positionId !== null && initial.person !== null && person?.oid !== initial.person.oid;
  const left: DeviceSource | null = changing ? { area: "bestand", ids: [positionId] } : null;
  const leaving = useLeavingDevices(left);
  const all: Problem[] = [
    ...(name.trim()
      ? []
      : [{ id: "stelle-name", label: "Bezeichnung", text: "Trag eine Bezeichnung ein." }]),
    ...deviceProblems(leaving.places, leaving.choices),
  ];
  const problems = tried ? all : [];
  const dirty = useDirty([
    name,
    departmentId,
    person?.oid,
    personText,
    staffGroup,
    note,
    outside,
    leaving.choices,
  ]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    save({
      name: name.trim(),
      department_id: departmentId ? Number(departmentId) : null,
      staff_group: staffGroup.trim(),
      person,
      person_text: person ? "" : personText.trim(),
      note: note.trim(),
      outside_list: outside,
      ...devicesPart(leaving.places, leaving.choices),
    })
      .then((saved) => {
        setLeaveGuard(null);
        onSaved(saved);
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Stelle konnte nicht gespeichert werden."));
        leaving.reload();
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={title}
      sub={sub}
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={onCancel}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy || !leaving.ready}>
          {submitLabel}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <Field
          label="Bezeichnung"
          id="stelle-name"
          required
          wide
          error={problemFor(problems, "stelle-name")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={name}
              maxLength={120}
              autoComplete="off"
              placeholder="z. B. Sachbearbeitung Einkauf"
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <DepartmentChoice
          label="Abteilung"
          none="Keine Abteilung"
          hint={
            departments.length === 0 ? (
              <>
                Abteilungen legst du unter <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> an.
              </>
            ) : (
              "freiwillig"
            )
          }
          departments={departments}
          value={departmentId}
          onChange={setDepartmentId}
        />
        <Field label="Beschäftigungsgruppe" hint="freiwillig, wie in der Personalliste">
          {(control) => (
            <input
              {...control}
              type="text"
              value={staffGroup}
              maxLength={120}
              onChange={(event) => setStaffGroup(event.target.value)}
            />
          )}
        </Field>
        <div className="field-wide">
          <PersonPicker value={person} onChange={setPerson} />
        </div>
        {!person && (
          <Field
            label="Name ohne Konto in Entra"
            hint="Nur, wenn die Person kein Konto hat, z. B. weil sie erst anfängt."
            wide
          >
            {(control) => (
              <input
                {...control}
                type="text"
                value={personText}
                maxLength={200}
                onChange={(event) => setPersonText(event.target.value)}
              />
            )}
          </Field>
        )}
        <PersonDevices
          places={leaving.places}
          choices={leaving.choices}
          onChange={leaving.setChoices}
          successor={person?.name ?? personText.trim()}
          problems={problems}
        />
        <LeavingSoftware source={left} />
        <Field label="Notiz" hint="freiwillig" wide>
          {(control) => (
            <input
              {...control}
              type="text"
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
        <fieldset className="seg-field field-wide">
          <legend>
            Personalliste <InfoTip term="stellenplan.nicht_in_liste" />
          </legend>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={outside}
              onChange={(event) => setOutside(event.target.checked)}
            />
            <span>
              Steht absichtlich nicht in der Personalliste (z. B. Funktionskonto, Externe)
            </span>
          </label>
        </fieldset>
      </div>
      <DevicesError error={leaving.error} reload={leaving.reload} />
      <p className="form-effect">
        <strong>Wirkt auf:</strong> IT-Bestand und Lizenzplanung (Bezeichnung, Abteilung und Person
        gelten in beiden). In Entra ändert sich nichts.
      </p>
    </FormDialog>
  );
}

type PositionSort =
  | "stelle"
  | "nummer"
  | "person"
  | "abteilung"
  | "arbeitsplaetze"
  | "hardware"
  | "standorte"
  | "angelegt";
type PositionGroup = "keine" | "abteilung" | "besetzung" | "standorte";

const POSITION_SORTS: SortOption<PositionSort>[] = [
  { key: "stelle", label: "Stelle", up: "A bis Z", down: "Z bis A" },
  { key: "nummer", label: "Nummer", up: "aufsteigend", down: "absteigend" },
  { key: "person", label: "Besetzt durch", up: "A bis Z", down: "Z bis A" },
  { key: "abteilung", label: "Abteilung", up: "A bis Z", down: "Z bis A" },
  { key: "arbeitsplaetze", label: "Arbeitsplatz", up: "wenigste zuerst", down: "meiste zuerst" },
  { key: "hardware", label: "Geräte", up: "wenigste zuerst", down: "meiste zuerst" },
  { key: "standorte", label: "Standorte", up: "A bis Z", down: "Z bis A" },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];
const POSITION_GROUPS: GroupOption<PositionGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "abteilung", label: "nach Abteilung" },
  { key: "besetzung", label: "nach Besetzung" },
  { key: "standorte", label: "nach Standorten" },
];
const POSITION_GROUP_OF: Record<
  Exclude<PositionGroup, "keine">,
  (row: PositionSummary) => string
> = {
  abteilung: (row) => row.department,
  besetzung: (row) => (row.person ? "besetzt" : row.person_text ? "ohne Konto" : "unbesetzt"),
  standorte: (row) => row.sites,
};
const POSITION_GROUP_EMPTY: Record<Exclude<PositionGroup, "keine">, string> = {
  abteilung: "ohne Abteilung",
  besetzung: "",
  standorte: "ohne Standort",
};

const EMPTY_POSITION: PositionInput = {
  name: "",
  department_id: null,
  staff_group: "",
  person: null,
  person_text: "",
  note: "",
};

const STAFF_LIST_FILTERS = [
  { value: "fehlt", label: "nicht in der letzten Liste" },
  { value: "ausserhalb", label: "absichtlich nicht in der Liste" },
];

const POSITION_REASONS: Record<PositionReason, { label: string; note?: string }> = {
  konto: {
    label: "Konto deaktiviert oder gelöscht",
    note: "was noch an der Person hängt, steht im Austritt",
  },
  personalliste: {
    label: "Nicht in der letzten Personalliste",
    note: "ausgeschieden oder dort anders geschrieben?",
  },
  start: {
    label: "Zum ersten Tag noch nichts da",
    note: "weder Arbeitsplatz noch Gerät",
  },
};

/** Wer die Stelle besetzt, und bei einem Wechsel, wer folgt */
function PersonCell({ entry }: { entry: PositionSummary }) {
  return (
    <>
      {entry.person ? (
        <PersonName oid={entry.person.oid} name={entry.person.name} link={false} />
      ) : entry.person_text ? (
        <>
          <PersonName name={entry.person_text} link={false} />
          <span className="fg-sub">ohne Konto in Entra</span>
        </>
      ) : (
        <span className="pill pill-neutral">unbesetzt</span>
      )}
      {entry.successor && (
        <span className="fg-sub">
          ab {formatDay(entry.successor.first_day)}:{" "}
          <PersonName oid={entry.successor.person_oid} name={entry.successor.name} link={false} />
        </span>
      )}
      {entry.hidden && <span className="fg-sub">sonst ausgeblendet</span>}
    </>
  );
}

function SeatCell({ entry }: { entry: PositionSummary }) {
  const seats = entry.seats ?? [];
  if (seats.length === 0) {
    return (entry.pool_workplaces ?? 0) > 0 ? (
      <>Pool der Abteilung</>
    ) : (
      <span className="fg-sub">keiner</span>
    );
  }
  return (
    <Few
      items={seats.map((seat) => (
        <span key={seat.id} className="seat-line">
          {seat.room ? roomTitle(seat.room) : "ohne Raum"}
          <span className="fg-sub">
            {[seat.number, seat.shared && "geteilt", seat.place?.split(" · ")[1]]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      ))}
    />
  );
}

/** Eine Zeile der Liste; die ganze Zeile führt zur Stelle */
function PositionRow({
  entry,
  grouped,
  pick,
}: {
  entry: PositionSummary;
  /** Nach Abteilung gruppiert: Dann steht sie im Kopf der Gruppe */
  grouped: boolean;
  /** Kästchen für die Mehrfachbearbeitung, nur wer bearbeiten darf */
  pick: { checked: boolean; toggle: (checked: boolean) => void } | null;
}) {
  const todo = entry.todo ?? [];
  return (
    <tr
      data-klaeren={todo.length > 0 ? "" : undefined}
      {...rowLink({ href: positionPath(entry.id) })}
    >
      {pick && (
        <td className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${entry.name} auswählen`}
            checked={pick.checked}
            onChange={(event) => pick.toggle(event.target.checked)}
          />
        </td>
      )}
      <th scope="row">
        <Link to={positionPath(entry.id)}>{entry.name}</Link>
        <span className="fg-sub">
          <span className="mono">{entry.number}</span>
        </span>
        {todo.map(({ reason }) => (
          <span key={reason} className="pill pill-todo">
            {POSITION_REASONS[reason].label}
          </span>
        ))}
      </th>
      {!grouped && (
        <td data-label="Abteilung">
          <DeptTag department={entry.department_ref} none="ohne Abteilung" />
        </td>
      )}
      <td data-label="Besetzt durch">
        <PersonCell entry={entry} />
      </td>
      <td data-label="Arbeitsplatz">
        <SeatCell entry={entry} />
      </td>
      <td data-label="Geräte">
        <KindList kinds={entry.kinds ?? []} />
      </td>
    </tr>
  );
}

/** IT-Bestand › Stellen: Liste mit Suche, Sortierung, Auswahl und Export, neue Stelle. */
export function PositionsPage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [query, setQuery] = useKept("suche");
  const [creating, setCreating] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDepartment, setBulkDepartment] = useState("");
  const bulkClears = bulkDepartment === BULK_CLEAR;
  const [ask, confirmDialog] = useConfirm();
  const [showHidden, setShowHidden] = useState(false);
  const [listFilter, setListFilter] = useState("");
  const [filling, setFilling] = useState<PositionFilter>(() =>
    viewParam(
      POSITION_FILTERS.map((entry) => entry.id),
      "alle",
    ),
  );
  // Der Grund aus „Zu klären“ steht in der Adresse, damit Zurück ihn behält
  const wanted = useSearchParam("grund");
  const reason = Object.hasOwn(POSITION_REASONS, wanted) ? (wanted as PositionReason) : "";
  const setReason = (next: string) => replaceParams({ grund: next });
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "bestand-stellen");
  const sortGroup = useSortGroup<PositionSort, PositionGroup>({
    storageKey: "werkbank-bestand-stellen-ansicht",
    sorts: POSITION_SORTS,
    groups: POSITION_GROUPS,
    sort: { key: "stelle", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    if (canEdit) {
      fetchMasterData().then(
        (result) => active && setDepartments(result.departments),
        () => active && setDepartments([]),
      );
    }
    return () => {
      active = false;
    };
  }, [canEdit]);

  const search = useDebounced(query);
  const view = listView(sortGroup);
  const paged = usePagedList<
    PositionSummary,
    {
      ids: number[];
      groups: GroupCount[];
      hidden: number;
      counts: PositionList["counts"];
      todo: PositionList["todo"];
      departments: PositionList["departments"];
    }
  >(
    `${search}|${view.sort}|${view.group}|${showHidden}|${listFilter}|${filling}|${reason}|${department}`,
    round,
    (offset, limit) =>
      fetchPositions(search, offset, limit, view, {
        hidden: showHidden,
        liste: listFilter,
        filter: filling,
        reason,
        department: siteParam(department),
      }).then((result) => ({
        items: result.items,
        total: result.total,
        extra: {
          ids: result.ids ?? [],
          groups: result.groups ?? [],
          hidden: result.hidden ?? 0,
          counts: result.counts,
          todo: result.todo,
          departments: result.departments,
        },
      })),
    "Die Stellen konnten nicht geladen werden.",
  );
  const list = paged.items;
  const last = useLast(paged.extra);
  const departmentPicks = deptOptions(last?.departments);
  const todoGroups: TodoGroupItem[] = (last?.todo.groups ?? []).map((group) => {
    const single = group.position_id;
    return {
      reason: group.reason,
      ...POSITION_REASONS[group.reason],
      count: group.count,
      open: single === null ? undefined : () => navigate(positionPath(single)),
    };
  });
  useEffect(() => {
    rememberList(INVENTORY_POSITIONS_PATH, listAddress({ grund: reason, abteilung: department }));
  }, [reason, department]);
  const listFailed = paged.error;
  const shownIds = (list ?? []).map((entry) => entry.id);
  const selection = useSelection(shownIds, paged.extra?.ids ?? shownIds);
  const noun = (count: number) => (count === 1 ? "1 Stelle" : `${count} Stellen`);
  const filterExport = {
    q: search,
    sort: view.sort,
    group: view.group,
    hidden: showHidden,
    liste: listFilter,
    filter: filling,
    reason,
    department: siteParam(department),
  };
  const exportRows = (ids?: number[]) =>
    exportPositions(ids ? { ...filterExport, ids } : filterExport).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkDepartment("");
  };
  const bulkActions = {
    preview: previewPositionBulk,
    apply: applyPositionBulk,
    noun,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      setRound((current) => current + 1);
    },
    onExport: () => void exportRows(selection.ids),
    failText: "Die Stellen ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<PositionBulk>({ ...bulkActions, ask });
  const groupKey = sortGroup.group === "keine" ? null : POSITION_GROUP_OF[sortGroup.group];
  const counts = new Map((paged.extra?.groups ?? []).map((group) => [group.key, group.count]));
  const runs = groupRuns(list ?? [], groupKey);
  // Dann steht die Abteilung nur im Kopf der Gruppe
  const byDepartment = sortGroup.group === "abteilung";
  const columnCount = (canEdit ? 5 : 4) + (byDepartment ? 0 : 1);
  const hiddenCount = paged.extra?.hidden ?? 0;

  const resetFilters =
    query !== "" ||
    filling !== "alle" ||
    reason !== "" ||
    department !== "" ||
    sortGroup.changed ||
    showHidden ||
    listFilter !== ""
      ? () => {
          setQuery("");
          setFilling("alle");
          replaceParams({ grund: "", [DEPT_PARAM]: "" });
          setShowHidden(false);
          setListFilter("");
          sortGroup.reset();
        }
      : undefined;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Stellen</h1>
          <p className="page-sub">
            Wer sitzt wo und womit? Die Stellen teilt sich der IT-Bestand mit der Lizenzverwaltung{" "}
            <InfoTip term="stellenplan.gemeinsam" />
          </p>
        </div>
        {canEdit && departments && (
          <button type="button" className="button button-primary" onClick={() => setCreating(true)}>
            Stelle anlegen
          </button>
        )}
      </header>
      <Feedback message={message} onClose={() => setMessage(null)} />
      {confirmDialog}

      {canEdit && creating && departments && (
        <PositionForm
          title="Stelle anlegen"
          sub="Die Nummer vergibt die Werkbank fortlaufend (Präfix unter Stammdaten › Nummernkreise)."
          departments={departments}
          initial={EMPTY_POSITION}
          submitLabel="Stelle anlegen"
          save={createPosition}
          onSaved={(row) => navigate(positionPath(row.id))}
          onCancel={() => setCreating(false)}
        />
      )}

      {last && (
        <TodoGroups
          total={last.todo.total}
          noun={["Stelle", "Stellen"]}
          groups={todoGroups}
          reason={reason}
          onReason={(next) => {
            // Der Grund gilt für den ganzen Bestand; andere Filter würden Treffer verstecken
            setQuery("");
            setFilling("alle");
            setListFilter("");
            setReason(next);
          }}
          listId="stellen-liste"
          hint="Trifft auf eine Stelle mehreres zu, zählt sie in jeder Zeile mit."
        />
      )}
      <section className="panel" aria-labelledby="stellen-liste">
        <h2 id="stellen-liste" className="visually-hidden">
          Alle Stellen
        </h2>
        <FilterBar
          plain
          search={{
            label: "Stellen durchsuchen",
            value: query,
            placeholder: "Stelle, Person, Abteilung, Raum …",
            onChange: setQuery,
          }}
          status={{
            label: "Filter",
            value: filling,
            // Die Zahl am Filter gilt ohne den Grund aus „Zu klären“
            onChange: (next) => {
              setFilling(next);
              setReason("");
            },
            options: POSITION_FILTERS.map((entry) => ({
              value: entry.id,
              label: entry.label,
              count: last?.counts[entry.id],
            })),
          }}
          moreActive={
            (listFilter === "" ? 0 : 1) + (showHidden ? 1 : 0) + (department === "" ? 0 : 1)
          }
          onReset={resetFilters}
          extra={<SortGroupFields state={sortGroup} />}
          saved={
            <SavedFilters
              list="stellen"
              sortGroup={sortGroup}
              onMessage={setMessage}
              fields={[
                {
                  key: "suche",
                  label: "Suche",
                  value: query,
                  standard: "",
                  set: setQuery,
                  text: (value) => `Suche „${value}“`,
                },
                {
                  key: "status",
                  label: "Filter",
                  value: filling,
                  standard: "alle",
                  set: (value) => setFilling(value as PositionFilter),
                  text: optionLabel(
                    POSITION_FILTERS.map((entry) => ({ value: entry.id, label: entry.label })),
                  ),
                },
                {
                  key: "personalliste",
                  label: "Personalliste",
                  value: listFilter,
                  standard: "",
                  set: setListFilter,
                  text: optionLabel(STAFF_LIST_FILTERS),
                },
                {
                  key: "abteilung",
                  label: "Abteilung",
                  value: department,
                  standard: "",
                  set: setDepartment,
                  text: (value) => (last ? optionLabel(departmentPicks)(value) : undefined),
                },
                {
                  key: "ausgeblendete",
                  label: "Ausgeblendete",
                  value: showHidden ? "ja" : "",
                  standard: "",
                  set: (value) => setShowHidden(value === "ja"),
                  text: (value) => (value === "ja" ? "mit ausgeblendeten" : null),
                },
                {
                  key: "grund",
                  label: "Zu klären",
                  value: reason,
                  standard: "",
                  set: setReason,
                  text: (value) =>
                    Object.hasOwn(POSITION_REASONS, value)
                      ? POSITION_REASONS[value as PositionReason].label
                      : null,
                },
              ]}
            />
          }
          more={
            <>
              <PickField
                label="Abteilung"
                value={department}
                options={departmentPicks}
                onChange={setDepartment}
              />
              <label className="filter-field">
                Personalliste
                <select value={listFilter} onChange={(event) => setListFilter(event.target.value)}>
                  <option value="">alle</option>
                  {STAFF_LIST_FILTERS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={showHidden}
                  onChange={(event) => setShowHidden(event.target.checked)}
                />
                Ausgeblendete zeigen
                {hiddenCount > 0 && ` (${hiddenCount})`}
                <InfoTip term="stellenplan.ausgeblendet" />
              </label>
            </>
          }
        />
        <div className="detail-body settings-form">
          {listFailed && (
            <p role="alert" className="hint-box hint-bad">
              {listFailed}
            </p>
          )}
          {!listFailed && !list && <Loading page />}
          {list && list.length === 0 && <EmptyList noun="Stellen" onReset={resetFilters} />}
          {list &&
            !showHidden &&
            hiddenCount > 0 &&
            (list.length === 0 || filling === "unbesetzt") && (
              <div className="empty-list">
                <p>
                  {hiddenCount === 1 ? "Eine Stelle" : `${hiddenCount} Stellen`} ohne Konto,
                  Arbeitsplatz und Gerät {hiddenCount === 1 ? "ist" : "sind"} ausgeblendet.
                </p>
                <button
                  type="button"
                  className="button button-secondary button-dense"
                  onClick={() => setShowHidden(true)}
                >
                  Ausgeblendete zeigen
                </button>
              </div>
            )}
        </div>
        {last && <ReasonNote groups={todoGroups} reason={reason} onClear={() => setReason("")} />}
        {list && list.length > 0 && (
          <div className="list-head asset-list-head">
            <p className="small" role="status">
              {list.length < paged.total ? `${list.length} von ${paged.total}` : paged.total}{" "}
              {paged.total === 1 ? "Stelle" : "Stellen"}
            </p>
            <span className="list-head-actions">
              <ColumnResetButton state={columns} />
              {canEdit && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => selection.toggleVisible(!selection.allVisible)}
                >
                  {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
                </button>
              )}
              <MenuButton
                label="Weitere Aktionen zur Liste"
                actions={[
                  { label: "Excel-Export", icon: "herunterladen", run: () => void exportRows() },
                ]}
              />
            </span>
          </div>
        )}
        {list && list.length > 0 && (
          <>
            <div
              className="table-wrap card-wrap table-sticky"
              role="region"
              aria-label="Liste der Stellen"
              tabIndex={0}
            >
              {/* Eigene Tabelle je Spaltenzahl, sonst passen gezogene Breiten nicht mehr */}
              <table key={columnCount} ref={columnsRef} className="table-cards">
                <caption className="visually-hidden">Stellen im IT-Bestand</caption>
                <thead>
                  <tr>
                    {canEdit && (
                      <th scope="col" className="col-pick">
                        <input
                          type="checkbox"
                          className="check"
                          aria-label="Alle angezeigten Stellen auswählen"
                          checked={selection.allVisible}
                          onChange={(event) => selection.toggleVisible(event.target.checked)}
                        />
                      </th>
                    )}
                    <SortHeader state={sortGroup} sortKey="stelle">
                      Stelle
                    </SortHeader>
                    {!byDepartment && (
                      <SortHeader state={sortGroup} sortKey="abteilung">
                        Abteilung
                      </SortHeader>
                    )}
                    <SortHeader state={sortGroup} sortKey="person">
                      Besetzt durch
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="arbeitsplaetze">
                      Arbeitsplatz
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="hardware">
                      Geräte
                    </SortHeader>
                  </tr>
                </thead>
                {runs.map((run) => {
                  const name =
                    groupKey && sortGroup.group !== "keine"
                      ? run.key || POSITION_GROUP_EMPTY[sortGroup.group]
                      : "";
                  const open = groupsOpen.isOpen(run.key);
                  return (
                    <tbody key={run.key || "ohne"}>
                      {groupKey && (
                        <GroupHead
                          colSpan={columnCount}
                          title={
                            byDepartment ? (
                              <DeptTag department={run.rows[0]?.department_ref} none={name} />
                            ) : (
                              name
                            )
                          }
                          meta={noun(counts.get(run.key) ?? run.rows.length)}
                          open={open}
                          onToggle={() => groupsOpen.toggle(run.key)}
                        />
                      )}
                      {open &&
                        run.rows.map((entry) => (
                          <PositionRow
                            key={entry.id}
                            entry={entry}
                            grouped={byDepartment}
                            pick={
                              canEdit
                                ? {
                                    checked: selection.has(entry.id),
                                    toggle: (checked) => selection.toggle(entry.id, checked),
                                  }
                                : null
                            }
                          />
                        ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
          </>
        )}
        {list && (
          <MoreButton
            shown={list.length}
            total={paged.total}
            loading={paged.loadingMore}
            onMore={paged.more}
          />
        )}
        {canEdit && (
          <SelectionBar selection={selection} total={paged.total} noun={["Stelle", "Stellen"]}>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setBulkOpen(true)}
            >
              Bearbeiten
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void exportRows(selection.ids)}
            >
              Auswahl exportieren
            </button>
            <button
              type="button"
              className="button button-secondary button-danger"
              disabled={bulk.busy}
              onClick={() =>
                bulk.run(
                  { ids: selection.ids, action: "loeschen" },
                  {
                    title: `${noun(selection.count)} löschen?`,
                    action: "{n} löschen",
                    verb: "gelöscht",
                    danger: true,
                  },
                )
              }
            >
              Löschen
            </button>
          </SelectionBar>
        )}
        {canEdit && bulkOpen && selection.count > 0 && (
          <BulkDialog<PositionBulk>
            {...bulkActions}
            title={`${noun(selection.count)} bearbeiten`}

            dirty={bulkDepartment !== ""}
            body={
              bulkDepartment === ""
                ? null
                : {
                    ids: selection.ids,
                    action: "setzen",
                    value: bulkValueOf(bulkDepartment),
                  }
            }
            action="{n} ändern"
            verb="geändert"
            onClose={closeBulk}
          >
            <FixedChoice
              label="Was ändern"
              value={bulkClears ? "entfernen" : "setzen"}
              options={[
                { value: "setzen", label: "Abteilung setzen" },
                { value: "entfernen", label: "Abteilung entfernen" },
              ]}
              onChange={(next) => setBulkDepartment(next === "entfernen" ? BULK_CLEAR : "")}
            />
            {!bulkClears && (
              <DepartmentChoice
                label="Neue Abteilung"
                departments={departments ?? []}
                value={bulkDepartment}
                onChange={setBulkDepartment}
              />
            )}
          </BulkDialog>
        )}
      </section>
    </div>
  );
}
