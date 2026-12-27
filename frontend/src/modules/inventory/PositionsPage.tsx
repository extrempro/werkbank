import { BackLink } from "../../components/BackLink";
import { InventoryLicenseBlock } from "../licensing/InventoryLicenseBlock";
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
import { ListChoice } from "../../components/ListChoice";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { fetchPositionTickets } from "../tickets/api";
import { RelatedTickets } from "../tickets/RelatedTickets";
import { errorText } from "../../api";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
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
import { ENTRIES_PATH, INVENTORY_MASTER_PATH, INVENTORY_POSITIONS_PATH } from "../../navigation";
import { navigate, setLeaveGuard } from "../../router";
import {
  deviceProblems,
  DevicesError,
  devicesPart,
  PersonDevices,
  useLeavingDevices,
} from "./PersonDevices";
import { PersonPicker } from "./PersonPicker";
import { LocationPanel, PlaceLine } from "./PlaceInfo";
import { successionText } from "./entriesApi";
import { DeviceList, EventPanel } from "./parts";
import {
  applyPositionBulk,
  createPosition,
  deletePosition,
  exportPositions,
  previewPositionBulk,
  type PositionBulk,
  fetchMasterData,
  fetchPosition,
  fetchPositions,
  formatDate,
  INVENTORY_EDITOR_ROLE,
  POSITION_TABS,
  positionPath,
  updatePosition,
  workplaceName,
  workplacePath,
  type Department,
  type Person,
  type Position,
  type PositionInput,
  type PositionSummary,
  type PositionTab,
} from "./api";
import { MoreButton, useDebounced, usePagedList } from "./paged";
import { PositionPoolPanel } from "./PoolPanel";

/** Maske für eine Stelle; beim Anlegen und Bearbeiten gleich. */
function PositionForm({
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
  const leaving = useLeavingDevices(changing ? { area: "bestand", ids: [positionId] } : null);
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
        <ListChoice
          label="Abteilung"
          none="Keine Abteilung"
          unit="Abteilungen"
          placeholder="Name der Abteilung …"
          hint={
            departments.length === 0 ? (
              <>
                Abteilungen legst du unter <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> an.
              </>
            ) : (
              "freiwillig"
            )
          }
          options={departments.map((entry) => ({ id: entry.id, label: entry.name }))}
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
  { key: "arbeitsplaetze", label: "Arbeitsplätze", up: "wenigste zuerst", down: "meiste zuerst" },
  { key: "hardware", label: "Hardware", up: "wenigste zuerst", down: "meiste zuerst" },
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

/** IT-Bestand › Stellen: Liste mit Suche, Sortierung, Auswahl und Export, neue Stelle. */
export function PositionsPage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDepartment, setBulkDepartment] = useState("");
  const [ask, confirmDialog] = useConfirm();
  const [showHidden, setShowHidden] = useState(false);
  const [listFilter, setListFilter] = useState("");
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
    { ids: number[]; groups: GroupCount[]; hidden: number }
  >(
    `${search}|${view.sort}|${view.group}|${showHidden}|${listFilter}`,
    round,
    (offset, limit) =>
      fetchPositions(search, offset, limit, view, showHidden, listFilter).then((result) => ({
        items: result.items,
        total: result.total,
        extra: { ids: result.ids ?? [], groups: result.groups ?? [], hidden: result.hidden ?? 0 },
      })),
    "Die Stellen konnten nicht geladen werden.",
  );
  const list = paged.items;
  const listFailed = paged.error;
  const shownIds = (list ?? []).map((entry) => entry.id);
  const selection = useSelection(shownIds, paged.extra?.ids ?? shownIds);
  const noun = (count: number) => (count === 1 ? "1 Stelle" : `${count} Stellen`);
  const filterExport = { q: search, sort: view.sort, group: view.group };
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
  const columnCount = canEdit ? 7 : 6;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Stellen</h1>
          <p className="page-sub">
            Wer eine Stelle besetzt, legst du hier fest; die Person wählst du aus Entra. Hardware
            und Arbeitsplätze hängen an der Stelle, nicht an der Person. Die Stellen teilt sich der
            IT-Bestand mit der Lizenzverwaltung <InfoTip term="stellenplan.gemeinsam" />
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

      <section className="panel" aria-labelledby="stellen-liste">
        <div className="panel-head">
          <h2 id="stellen-liste">Alle Stellen</h2>
        </div>
        <FilterBar
          plain
          search={{
            label: "Stellen durchsuchen",
            value: query,
            placeholder: "Stelle, Person, Abteilung …",
            onChange: setQuery,
          }}
          onReset={
            query !== "" || sortGroup.changed || showHidden || listFilter !== ""
              ? () => {
                  setQuery("");
                  setShowHidden(false);
                  setListFilter("");
                  sortGroup.reset();
                }
              : undefined
          }
          extra={
            <>
              <SortGroupFields state={sortGroup} />
              <label className="filter-field">
                Personalliste
                <select value={listFilter} onChange={(event) => setListFilter(event.target.value)}>
                  <option value="">alle</option>
                  <option value="fehlt">nicht in der letzten Liste</option>
                  <option value="ausserhalb">absichtlich nicht in der Liste</option>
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
                {(paged.extra?.hidden ?? 0) > 0 && ` (${paged.extra?.hidden ?? 0})`}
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
          {!listFailed && !list && <p role="status">Wird geladen …</p>}
          {list && list.length === 0 && (
            <p className="small" role="status">
              {search.trim() ? "Keine Stellen für diese Suche." : "Noch keine Stellen angelegt."}
            </p>
          )}
        </div>
        {list && list.length > 0 && (
          <div className="list-head">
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
        {list && list.length > 0 && (
          <>
            <div
              className="table-wrap card-wrap table-sticky"
              role="region"
              aria-label="Liste der Stellen"
              tabIndex={0}
            >
              <table ref={columnsRef} className="table-cards">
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
                    <SortHeader state={sortGroup} sortKey="person">
                      Besetzt durch
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="abteilung">
                      Abteilung
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="arbeitsplaetze">
                      Arbeitsplätze
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="hardware">
                      Hardware
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="standorte">
                      Standorte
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
                          title={name}
                          meta={noun(counts.get(run.key) ?? run.rows.length)}
                          open={open}
                          onToggle={() => groupsOpen.toggle(run.key)}
                        />
                      )}
                      {open &&
                        run.rows.map((entry) => (
                          <tr key={entry.id} {...rowLink({ href: positionPath(entry.id) })}>
                            {canEdit && (
                              <td className="col-pick">
                                <input
                                  type="checkbox"
                                  className="check"
                                  aria-label={`${entry.name} auswählen`}
                                  checked={selection.has(entry.id)}
                                  onChange={(event) =>
                                    selection.toggle(entry.id, event.target.checked)
                                  }
                                />
                              </td>
                            )}
                            <th scope="row">
                              <Link to={positionPath(entry.id)}>{entry.name}</Link>
                              <span className="small mono tenant-part">{entry.number}</span>
                            </th>
                            <td data-label="Besetzt durch">
                              {entry.person ? (
                                <PersonName
                                  oid={entry.person.oid}
                                  name={entry.person.name}
                                  link={false}
                                />
                              ) : entry.person_text ? (
                                <>
                                  {entry.person_text}
                                  <span className="fg-sub">ohne Konto in Entra</span>
                                </>
                              ) : (
                                <span className="pill pill-neutral">unbesetzt</span>
                              )}
                              {entry.successor && (
                                <span className="fg-sub">
                                  Nachfolge:{" "}
                                  <PersonName
                                    oid={entry.successor.person_oid}
                                    name={entry.successor.name}
                                    link={false}
                                  />
                                </span>
                              )}
                              {entry.hidden && <span className="fg-sub">ausgeblendet</span>}
                            </td>
                            <td data-label="Abteilung">{entry.department || "–"}</td>
                            <td data-label="Arbeitsplätze">
                              {entry.workplaces}
                              {(entry.pool_workplaces ?? 0) > 0 && (
                                <span className="fg-sub">+ {entry.pool_workplaces} Pool</span>
                              )}
                            </td>
                            <td data-label="Hardware">{entry.hardware}</td>
                            <td data-label="Standorte">{entry.sites || "–"}</td>
                          </tr>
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
            <Field label="Neue Abteilung">
              {(control) => (
                <select
                  {...control}
                  value={bulkDepartment}
                  onChange={(event) => setBulkDepartment(event.target.value)}
                >
                  <option value="">bitte wählen</option>
                  <option value={BULK_CLEAR}>keine Abteilung</option>
                  {(departments ?? []).map((entry) => (
                    <option key={entry.id} value={String(entry.id)}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </BulkDialog>
        )}
      </section>
    </div>
  );
}

function Overview({
  position,
  canEdit,
  onChange,
}: {
  position: Position;
  canEdit: boolean;
  onChange: (next: Position) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const edit = () => {
    setError(null);
    setStatus(null);
    fetchMasterData().then(
      (result) => {
        setDepartments(result.departments);
        setEditing(true);
      },
      (problem: unknown) =>
        setError(errorText(problem, "Die Abteilungen konnten nicht geladen werden.")),
    );
  };

  return (
    <section className="panel" aria-labelledby="stelle-daten">
      <div className="panel-head">
        <h2 id="stelle-daten">Übersicht</h2>
        {canEdit && (
          <div className="project-actions">
            <button type="button" className="button button-secondary" onClick={edit}>
              Bearbeiten
            </button>
            <ConfirmButton
              className="button button-secondary"
              disabled={position.hardware > 0 || position.workplaces > 0}
              title={
                position.hardware > 0
                  ? "An der Stelle hängt noch Hardware"
                  : position.workplaces > 0
                    ? "Die Stelle ist noch mit einem Arbeitsplatz verknüpft"
                    : undefined
              }
              confirm={{
                title: `Stelle ${position.name} löschen?`,
                text: "Die Stelle verschwindet aus dem ganzen Stellenplan, also auch aus der Lizenzverwaltung, samt Verlauf. Das geht nur, wenn nichts mehr an ihr hängt: keine Hardware, kein Arbeitsplatz, keine Ausgabe, kein Lizenzpaket und keine Zuständigkeit.",
                action: "Stelle löschen",
                danger: true,
              }}
              onConfirm={() =>
                deletePosition(position.id).then(
                  () => navigate(INVENTORY_POSITIONS_PATH),
                  (problem: unknown) =>
                    setError(errorText(problem, "Die Stelle konnte nicht gelöscht werden.")),
                )
              }
            >
              Löschen
            </ConfirmButton>
          </div>
        )}
      </div>
      <Feedback
        message={status ? { kind: "status", text: status } : null}
        onClose={() => setStatus(null)}
      />
      {editing && departments && (
        <PositionForm
          title={`${position.name} bearbeiten`}
          sub={`Stelle ${position.number}`}
          departments={departments}
          positionId={position.id}
          initial={{
            name: position.name,
            department_id: position.department_id,
            staff_group: position.staff_group ?? "",
            person: position.person,
            person_text: position.person_text ?? "",
            note: position.note,
            outside_list: position.list_status === "ausserhalb",
          }}
          submitLabel="Änderungen speichern"
          save={(body) => updatePosition(position.id, body)}
          onSaved={(next) => {
            onChange(next);
            setEditing(false);
            setStatus(`${next.name} ist gespeichert.`);
          }}
          onCancel={() => setEditing(false)}
        />
      )}
      <div className="detail-body">
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <dl className="facts">
          <div>
            <dt>Besetzt durch</dt>
            <dd>
              {position.person ? (
                <>
                  <PersonName oid={position.person.oid} name={position.person.name} />
                  {position.person.upn && <span className="small"> · {position.person.upn}</span>}
                </>
              ) : position.person_text ? (
                <>
                  {position.person_text}
                  <span className="small"> · ohne Konto in Entra</span>
                </>
              ) : (
                "unbesetzt"
              )}
            </dd>
          </div>
          {position.successor && (
            <div>
              <dt>
                Nachfolge <InfoTip term="bestand.nachfolge" />
              </dt>
              <dd>
                <PersonName oid={position.successor.person_oid} name={position.successor.name} />
                <span className="fg-sub">
                  {successionText(position.successor.first_day, position.successor.leave_on)}
                  {" · "}
                  <Link to={`${ENTRIES_PATH}?auswahl=${position.successor.entry_id}`}>
                    Eintritt öffnen
                  </Link>
                </span>
              </dd>
            </div>
          )}
          <div>
            <dt>Abteilung</dt>
            <dd>{position.department || "–"}</dd>
          </div>
          {position.staff_group && (
            <div>
              <dt>Beschäftigungsgruppe</dt>
              <dd>{position.staff_group}</dd>
            </div>
          )}
          <div>
            <dt>Arbeitet an</dt>
            <dd>{position.sites || "–"}</dd>
          </div>
          <div>
            <dt>Arbeitsplätze</dt>
            <dd>
              {position.workplaces}
              {(position.pool_workplaces ?? 0) > 0 &&
                ` · dazu ${position.pool_workplaces} im Pool der Abteilung`}
            </dd>
          </div>
          <div>
            <dt>Hardware</dt>
            <dd>{position.hardware} direkt an der Stelle</dd>
          </div>
          <div>
            <dt>Angelegt am</dt>
            <dd>{formatDate(position.created_at)}</dd>
          </div>
          {position.note && (
            <div>
              <dt>Notiz</dt>
              <dd>{position.note}</dd>
            </div>
          )}
        </dl>
      </div>
    </section>
  );
}

/** IT-Bestand › Stellen › Stelle: Übersicht, Arbeitsplätze, Hardware, Verlauf. */
export function PositionDetailPage({
  positionId,
  tab,
  roles,
}: {
  positionId: number;
  tab: PositionTab;
  roles: readonly string[];
}) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [position, setPosition] = useState<Position | null>(null);
  const viaCount = position
    ? position.workplace_hardware.reduce((sum, entry) => sum + entry.devices.length, 0)
    : 0;
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchPosition(positionId).then(
      (result) => active && setPosition(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Stelle konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [positionId]);

  return (
    <div className="page page-wide">
      <BackLink to={INVENTORY_POSITIONS_PATH}>Alle Stellen</BackLink>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !position && <p role="status">Wird geladen …</p>}
      {position && (
        <>
          <header className="page-head">
            <p className="module-label">
              Stelle{position.department ? ` · ${position.department}` : ""}
            </p>
            <h1>{position.name}</h1>
            <p className="page-sub">
              {position.person ? `Besetzt durch ${position.person.name}` : "Unbesetzt"} ·{" "}
              <span className="mono">{position.number}</span>
            </p>
            <PlaceLine kind="stelle" id={position.id} />
          </header>
          <nav className="project-tabs" aria-label="Bereiche der Stelle">
            {POSITION_TABS.map((entry) => (
              <Link
                key={entry.id}
                to={positionPath(position.id, entry.id)}
                className={entry.id === tab ? "project-tab project-tab-on" : "project-tab"}
                aria-current={entry.id === tab ? "page" : undefined}
              >
                {entry.label}
              </Link>
            ))}
          </nav>
          {tab === "uebersicht" && (
            <>
              <Overview position={position} canEdit={canEdit} onChange={setPosition} />
              <InventoryLicenseBlock
                key={`lizenz-${position.id}-${position.person?.oid ?? ""}`}
                positionId={position.id}
              />
              <RelatedTickets
                key={position.id}
                title="Tickets der Person"
                load={() => fetchPositionTickets(position.id)}
              />
              <DokuBacklinks kind="stelle" id={position.id} />
            </>
          )}
          {tab === "arbeitsplaetze" && (
            <section className="panel" aria-labelledby="stelle-plaetze">
              <div className="panel-head">
                <h2 id="stelle-plaetze">Arbeitsplätze ({position.workplace_list.length})</h2>
              </div>
              <div className="detail-body">
                {position.workplace_list.length === 0 ? (
                  <p className="empty">
                    {(position.pool_list?.length ?? 0) > 0
                      ? `Kein fester Arbeitsplatz. Die Stelle kann ${
                          position.pool_list?.length === 1
                            ? "den Pool-Arbeitsplatz"
                            : `die ${position.pool_list?.length} Pool-Arbeitsplätze`
                        } ihrer Abteilung nutzen (unten). Einen festen Platz ordnest du im Arbeitsplatz zu.`
                      : "Noch kein Arbeitsplatz. Die Stelle ordnest du im Arbeitsplatz zu."}
                  </p>
                ) : (
                  <ul className="link-list">
                    {position.workplace_list.map((entry) => (
                      <li key={entry.id}>
                        <Link to={workplacePath(entry.id)}>{workplaceName(entry)}</Link>
                        <span className="small">
                          {[entry.shared ? "geteilt" : "einzeln", entry.place ?? "ohne Raum"].join(
                            " · ",
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}
          {tab === "arbeitsplaetze" && (
            <PositionPoolPanel
              department={position.department}
              pool={position.pool_list ?? []}
              positions={position.pool_positions ?? 0}
            />
          )}
          {tab === "hardware" && (
            <section className="panel" aria-labelledby="stelle-hardware">
              <div className="panel-head">
                <h2 id="stelle-hardware">Hardware ({position.hardware_list.length + viaCount})</h2>
              </div>
              <div className="detail-body">
                <h3 className="sub-head">
                  Direkt an der Stelle ({position.hardware_list.length}){" "}
                  <InfoTip term="bestand.hardware-direkt" />
                </h3>
                <DeviceList
                  devices={position.hardware_list}
                  empty="Keine Hardware direkt an der Stelle. Ein Gerät ordnest du beim Gerät unter „Bearbeiten“ zu."
                />
                <h3 className="sub-head">
                  Über Arbeitsplätze ({viaCount}) <InfoTip term="bestand.hardware-arbeitsplatz" />
                </h3>
                {position.workplace_hardware.length === 0 ? (
                  <p className="empty">
                    {position.workplace_list.length === 0
                      ? "Die Stelle hat keinen Arbeitsplatz."
                      : "An den Arbeitsplätzen der Stelle hängt keine Hardware."}
                  </p>
                ) : (
                  position.workplace_hardware.map((entry) => (
                    <div key={entry.workplace.id} className="via-workplace">
                      <p className="via-workplace-head">
                        <span className="pill pill-neutral">über Arbeitsplatz</span>{" "}
                        <Link to={workplacePath(entry.workplace.id)}>
                          {workplaceName(entry.workplace)}
                        </Link>
                        <span className="small">
                          {" · "}
                          {[
                            entry.workplace.place ?? "ohne Raum",
                            entry.positions > 1
                              ? `geteilt mit ${entry.positions - 1} ${entry.positions === 2 ? "weiteren Stelle" : "weiteren Stellen"}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </p>
                      <DeviceList devices={entry.devices} empty="" />
                    </div>
                  ))
                )}
              </div>
            </section>
          )}
          {tab === "standort" && (
            <LocationPanel
              id="stelle-standort"
              kind="stelle"
              objectId={position.id}
              emptyText="Die Arbeitsplätze dieser Stelle haben noch keinen Raum."
            />
          )}
          {tab === "verlauf" && <EventPanel id="stelle-verlauf" events={position.events} />}
        </>
      )}
    </div>
  );
}
