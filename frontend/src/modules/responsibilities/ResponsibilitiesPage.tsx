import { sheetPaging } from "../../components/EntrySheet";
import { ListHead } from "../../components/ListHead";
import { TypeTag } from "../../components/TypeTag";
import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { Field } from "../../components/Field";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { MenuButton } from "../../components/MenuButton";
import { SUBJECT_LOOK } from "./subjectLook";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { DEPT_PARAM, deptOptions, NO_DEPT, PickField, usePick } from "../../components/PickFilter";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import {
  compareStable,
  GroupHead,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { RESPONSIBILITY_ROLES_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { TargetPicker, targetRef, type Target } from "./TargetPicker";
import {
  applySubjectBulk,
  exportSubjects,
  fetchSubjects,
  KIND_LABELS,
  KIND_PLURAL,
  previewSubjectBulk,
  type ResponsiblePerson,
  type Subject,
  type TeamOwner,
  type SubjectBulk,
  type SubjectList,
} from "./api";
import { cellEntries, personText } from "./people";
import { SubjectSheet } from "./SubjectSheet";
import { EntryName } from "./EntryName";

const FILTERS = ["alle", "software", "laufwerk", "team", "hinweis"] as const;
type Filter = (typeof FILTERS)[number];
type Sort = "name" | "art" | "hinweis" | "angelegt";
type Group = "keine" | "art" | "hinweis";
type BulkAction = "" | "hinzufuegen" | "entfernen" | "ersetzen";

const SORTS: SortOption<Sort>[] = [
  { key: "name", label: "Gegenstand", up: "A bis Z", down: "Z bis A" },
  { key: "art", label: "Art", up: "A bis Z", down: "Z bis A" },
  { key: "hinweis", label: "Hinweis", up: "mit Hinweis zuerst", down: "ohne Hinweis zuerst" },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "hinweis", label: "nach Hinweis" },
];
/** Ab so vielen Zeilen zeigt die Liste nicht alles auf einmal (design.md „Lange Listen“). */
const STEP = 200;
/** So viele Zuständige stehen in der Zelle, der Rest als „+ N weitere“. */
const CELL_PEOPLE = 3;

const text = (value: string) => value.toLocaleLowerCase("de");

function sortValue(row: Subject, key: Sort): string {
  switch (key) {
    case "name":
      return text(row.title);
    case "art":
      return KIND_LABELS[row.kind];
    case "hinweis":
      return row.hints.length > 0 ? "0" : "1";
    case "angelegt":
      return row.created_at;
  }
}

function groupOf(row: Subject, group: Group): string {
  if (group === "art") {
    return KIND_PLURAL[row.kind];
  }
  if (group === "hinweis") {
    return row.hints.length > 0 ? "Mit Hinweis" : "Ohne Hinweis";
  }
  return "";
}

/** Zuständige in einer Zelle: die ersten drei (Suchtreffer zuerst) und „+ N weitere“. */
export function PeopleCell({
  people,
  owners = [],
  query,
}: {
  people: ResponsiblePerson[];
  owners?: TeamOwner[];
  query: string;
}) {
  const all = cellEntries(people, owners);
  if (all.length === 0) {
    return <span className="small budget-muted">niemand</span>;
  }
  const hits = query.length > 1 ? all.filter((entry) => text(entry.label).includes(query)) : [];
  const ordered = [...hits, ...all.filter((entry) => !hits.includes(entry))];
  const shown = ordered.slice(0, CELL_PEOPLE);
  const rest = ordered.length - shown.length;
  return (
    <ul className="zk-people" aria-label="Zuständige">
      {shown.map((entry) => (
        <li key={entry.key}>
          <EntryName entry={entry} link={false} />
          <span className={entry.owner ? "pill pill-info zk-role" : "pill pill-neutral zk-role"}>
            {entry.role}
          </span>
          {entry.disabled && <span className="small budget-muted">Konto deaktiviert</span>}
        </li>
      ))}
      {rest > 0 && <li className="small budget-muted">+ {rest} weitere</li>}
    </ul>
  );
}

/** IT-Bestand › Zuständigkeiten: wer für Software und Laufwerke zuständig ist. */
/** Zuständig ist eine Abteilung über ihre Stellen; direkt eingetragene Personen haben keine */
function ofDepartment(row: Subject, wanted: string): boolean {
  if (wanted === "") {
    return true;
  }
  const own = row.people.flatMap((person) => person.department_id ?? []);
  return wanted === NO_DEPT ? own.length === 0 : own.some((id) => String(id) === wanted);
}

export function ResponsibilitiesPage() {
  const [data, setData] = useState<SubjectList | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState("");
  // In der Adresse, damit die Seite einer Abteilung gleich die gemeinte Art öffnet
  const [filterParam, setFilterParam] = usePick("art");
  const filter = FILTERS.find((value) => value === filterParam) ?? "alle";
  const setFilter = (next: Filter) => setFilterParam(next === "alle" ? "" : next);
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkAction, setBulkAction] = useState<BulkAction>("");
  const [bulkRole, setBulkRole] = useState("");
  const [bulkPerson, setBulkPerson] = useState<Target | null>(null);
  const [bulkNew, setBulkNew] = useState<Target | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-zustaendigkeiten-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "name", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchSubjects()
      .then((result) => active && setData(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [round]);

  const reload = () => setRound((current) => current + 1);
  const all = data?.items ?? [];
  const roles = data?.roles ?? [];
  const needle = text(search.trim());
  const matches = (row: Subject) =>
    needle === "" ||
    [
      row.title,
      row.detail,
      ...row.people.flatMap((p) => [personText(p), p.role]),
      ...row.owners.map((owner) => owner.name),
    ].some((value) => text(value).includes(needle));
  const shown = all
    .filter(
      (row) =>
        (filter === "alle" ||
          (filter === "hinweis" ? row.hints.length > 0 : row.kind === filter)) &&
        matches(row) &&
        ofDepartment(row, department),
    )
    .sort(
      compareStable(
        (left, right) =>
          sortValue(left, sortGroup.sort.key).localeCompare(
            sortValue(right, sortGroup.sort.key),
            "de",
          ),
        sortGroup.sort.up,
        (left, right) =>
          text(left.title).localeCompare(text(right.title), "de") || left.id - right.id,
      ),
    );
  if (sortGroup.group !== "keine") {
    const group = sortGroup.group;
    shown.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(
    STEP,
    `${needle}|${filter}|${department}|${sortGroup.sort.key}|${sortGroup.group}`,
  );
  const visible = shown.slice(0, more.limit);
  const buckets: { key: string; rows: Subject[] }[] = [];
  for (const row of visible) {
    const key = groupOf(row, sortGroup.group);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(row);
    } else {
      buckets.push({ key, rows: [row] });
    }
  }
  const canEditAny =
    all.some((row) => row.can_edit) ||
    (data?.can_add_drives ?? false) ||
    (data?.can_add_teams ?? false);
  const selection = useSelection(
    visible.map((row) => row.id),
    shown.map((row) => row.id),
  );
  const filtered = needle !== "" || filter !== "alle" || department !== "";
  const noun = (count: number) => (count === 1 ? "1 Eintrag" : `${count} Einträge`);
  const exportRows = (ids: number[] | null) =>
    exportSubjects(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkAction("");
    setBulkRole("");
    setBulkPerson(null);
    setBulkNew(null);
  };
  const bulkActions = {
    preview: previewSubjectBulk,
    apply: applySubjectBulk,
    noun,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      reload();
    },
    onExport: () => void exportRows(selection.ids),
    failText: "Die Einträge ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<SubjectBulk>({ ...bulkActions, ask });
  const editBody = (): SubjectBulk | null => {
    if (!bulkPerson) {
      return null;
    }
    const ids = selection.ids;
    const person = targetRef(bulkPerson);
    if (bulkAction === "hinzufuegen") {
      return bulkRole === ""
        ? null
        : { ids, action: "hinzufuegen", role_id: Number(bulkRole), person };
    }
    if (bulkAction === "ersetzen") {
      return bulkNew && { ids, action: "ersetzen", person, new_person: targetRef(bulkNew) };
    }
    return bulkAction === "entfernen" ? { ids, action: "entfernen", person } : null;
  };
  const open = (id: number | "neu" | "team-neu") => replaceParams({ auswahl: String(id) });
  const close = () => replaceParams({ auswahl: "" });
  const creating = selected === "neu" ? "laufwerk" : selected === "team-neu" ? "team" : null;
  const selectedId = creating ? null : Number(selected) || null;
  const sheetOpen = data !== null && (creating !== null || selectedId !== null);
  const counts = {
    software: all.filter((row) => row.kind === "software").length,
    laufwerk: all.filter((row) => row.kind === "laufwerk").length,
    team: all.filter((row) => row.kind === "team").length,
    hinweis: all.filter((row) => row.hints.length > 0).length,
  };
  const columns = canEditAny ? 5 : 4;

  return (
    <div className="page page-wide">
      <ListHead
        module="IT-Bestand"
        title="Zuständigkeiten"
        sub="Wer für Software, Laufwerke und Teams zuständig ist. Nur für die IT sichtbar."
      >
        {data?.can_add_drives && (
          <button type="button" className="button button-primary" onClick={() => open("neu")}>
            Laufwerk eintragen
          </button>
        )}
        <MenuButton
          actions={[
            ...(data?.can_add_teams
              ? [
                  {
                    label: "Team eintragen",
                    icon: "benutzer" as const,
                    run: () => open("team-neu"),
                  },
                ]
              : []),
            {
              label: "Rollen",
              icon: "einstellungen",
              run: () => navigate(RESPONSIBILITY_ROLES_PATH),
            },
          ]}
        />
      </ListHead>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Zuständigkeiten konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && (
        <FilterBar<Filter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Software, Laufwerk, Team, Pfad, Person oder Rolle …",
            onChange: setSearch,
          }}
          status={{
            label: "Anzeigen",
            value: filter,
            onChange: setFilter,
            options: [
              { value: "alle", label: "Alle", count: all.length },
              { value: "software", label: "Software", count: counts.software },
              { value: "laufwerk", label: "Laufwerke", count: counts.laufwerk },
              { value: "team", label: "Teams", count: counts.team },
              { value: "hinweis", label: "Mit Hinweis", count: counts.hinweis },
            ],
          }}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setFilter("alle");
                  setDepartment("");
                  sortGroup.reset();
                }
              : undefined
          }
          more={
            <PickField
              label="Abteilung"
              value={department}
              options={deptOptions(data.departments)}
              onChange={setDepartment}
            />
          }
          moreActive={department ? 1 : 0}
          extra={<SortGroupFields state={sortGroup} />}
        />
      )}
      {data && all.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${all.length}` : all.length} Einträge
          </p>
          <span className="list-head-actions">
            {canEditAny && (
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
              onClick={() => void exportRows(filtered ? shown.map((row) => row.id) : null)}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {data && all.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch keine Software, kein Laufwerk und kein Team eingetragen.
        </p>
      )}
      {data && all.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">Kein Eintrag passt zu Suche und Filter.</p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label="Zuständigkeiten"
        >
          <table className="table-cards">
            <caption className="visually-hidden">
              Zuständigkeiten für Software, Laufwerke und Teams
            </caption>
            <thead>
              <tr>
                {canEditAny && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle angezeigten Einträge auswählen"
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey="name">
                  Gegenstand
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="art" className="col-wide">
                  Art
                </SortHeader>
                <th scope="col">Zuständig</th>
                {/* Sortieren nach Hinweis über die Auswahl: im Kopf steht das Info-Symbol (kein Knopf im Knopf) */}
                <th scope="col">
                  Hinweis <InfoTip term="zustaendigkeiten.hinweis" />
                </th>
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const groupOpen = groupsOpen.isOpen(bucket.key);
              return (
                <tbody key={bucket.key || "alle"}>
                  {sortGroup.group !== "keine" && (
                    <GroupHead
                      colSpan={columns}
                      title={bucket.key}
                      meta={noun(bucket.rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {groupOpen &&
                    bucket.rows.map((row) => (
                      <tr
                        key={row.id}
                        {...rowLink({
                          onOpen: () => open(row.id),
                          selected: selectedId === row.id,
                        })}
                      >
                        {canEditAny && (
                          <td className="col-pick">
                            <input
                              type="checkbox"
                              className="check"
                              aria-label={`${row.title} auswählen`}
                              checked={selection.has(row.id)}
                              onChange={(event) => selection.toggle(row.id, event.target.checked)}
                            />
                          </td>
                        )}
                        <th scope="row">
                          <button
                            type="button"
                            className="button-link link-title"
                            onClick={() => open(row.id)}
                          >
                            {row.title}
                          </button>
                          {row.detail && (
                            <div
                              className={row.kind === "laufwerk" ? "cell-sub zk-path" : "cell-sub"}
                            >
                              {row.detail}
                            </div>
                          )}
                          <div className="cell-sub when-narrow">
                            <TypeTag look={SUBJECT_LOOK[row.kind]}>{KIND_LABELS[row.kind]}</TypeTag>
                          </div>
                        </th>
                        <td data-label="Art" className="col-wide">
                          <TypeTag look={SUBJECT_LOOK[row.kind]}>{KIND_LABELS[row.kind]}</TypeTag>
                          {row.retired && (
                            <span className="small budget-muted"> · außer Betrieb</span>
                          )}
                        </td>
                        <td data-label="Zuständig">
                          <PeopleCell people={row.people} owners={row.owners} query={needle} />
                        </td>
                        <td data-label="Hinweis">
                          {row.hints.length === 0 ? (
                            <span className="small budget-muted">–</span>
                          ) : (
                            row.hints.map((hint) => (
                              <span key={hint} className="pill pill-todo zk-hint">
                                {hint}
                              </span>
                            ))
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={shown.length} onMore={more.more} onAll={more.all} />
      {canEditAny && (
        <SelectionBar selection={selection} total={shown.length} noun={["Eintrag", "Einträge"]}>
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
      {canEditAny && bulkOpen && selection.count > 0 && (
        <BulkDialog<SubjectBulk>
          {...bulkActions}
          title={`${noun(selection.count)} bearbeiten`}

          dirty={bulkAction !== ""}
          body={editBody()}
          action="{n} ändern"
          verb="geändert"
          onClose={closeBulk}
        >
          <Field label="Was ändern?">
            {(control) => (
              <select
                {...control}
                value={bulkAction}
                onChange={(event) => {
                  setBulkAction(event.target.value as BulkAction);
                  setBulkNew(null);
                }}
              >
                <option value="">bitte wählen</option>
                <option value="hinzufuegen">Stelle oder Person mit Rolle eintragen</option>
                <option value="ersetzen">Stelle oder Person ersetzen</option>
                <option value="entfernen">Stelle oder Person austragen</option>
              </select>
            )}
          </Field>
          {bulkAction !== "" && (
            <TargetPicker
              key={`von-${bulkAction}`}
              label={bulkAction === "ersetzen" ? "Wer gibt ab?" : "Wer?"}
              value={bulkPerson}
              onChange={setBulkPerson}
            />
          )}
          {bulkAction === "ersetzen" && (
            <TargetPicker
              label="Wer übernimmt?"
              hint="Behält dieselben Rollen."
              value={bulkNew}
              onChange={setBulkNew}
            />
          )}
          {bulkAction === "hinzufuegen" && (
            <Field label="Rolle">
              {(control) => (
                <select
                  {...control}
                  value={bulkRole}
                  onChange={(event) => setBulkRole(event.target.value)}
                >
                  <option value="">bitte wählen</option>
                  {roles
                    .filter((role) => role.offered)
                    .map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                </select>
              )}
            </Field>
          )}
        </BulkDialog>
      )}
      {sheetOpen && (
        <SubjectSheet
          key={creating ?? "eintrag"}
          id={selectedId}
          creating={creating ?? "laufwerk"}
          paging={sheetPaging(
            shown,
            (row) => row.id === selectedId,
            (row) => open(row.id),
          )}
          onClose={close}
          roles={roles}
          onChanged={(changed, note) => {
            setMessage({ kind: "status", text: note });
            if (changed && creating !== null) {
              // Gespeichert: Der Wechsel zum neuen Eintrag fragt nicht nach den Eingaben
              setLeaveGuard(null);
              replaceParams({ auswahl: String(changed.id) });
            }
            reload();
          }}
          onDeleted={(note) => {
            close();
            setMessage({ kind: "status", text: note });
            reload();
          }}
          onFailed={(note) => setMessage({ kind: "alert", text: note })}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
