import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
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
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { PersonPicker } from "../inventory/PersonPicker";
import type { Person } from "../inventory/api";
import {
  applySubjectBulk,
  exportSubjects,
  fetchSubjects,
  KIND_LABELS,
  KIND_PLURAL,
  previewSubjectBulk,
  searchPeople,
  type ResponsiblePerson,
  type Subject,
  type TeamOwner,
  type SubjectBulk,
  type SubjectKind,
  type SubjectList,
} from "./api";
import { SubjectSheet } from "./SubjectSheet";

type Filter = "alle" | SubjectKind | "hinweis";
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

function personText(person: ResponsiblePerson): string {
  return person.kind === "extern" && person.partner_name
    ? `${person.name} · ${person.partner_name}`
    : person.name;
}

interface CellEntry {
  key: string;
  oid: string | null;
  name: string;
  label: string;
  external: boolean;
  role: string;
  /** Besitzer aus Entra (andere Farbe), deaktiviertes Konto */
  owner: boolean;
  disabled: boolean;
}

function cellEntries(people: ResponsiblePerson[], owners: TeamOwner[]): CellEntry[] {
  return [
    ...owners.map((owner) => ({
      key: `besitzer-${owner.oid}`,
      oid: owner.oid,
      name: owner.name,
      label: owner.name,
      external: false,
      role: "Besitzer · Entra",
      owner: true,
      disabled: !owner.enabled,
    })),
    ...people.map((person) => ({
      key: `person-${person.id}`,
      oid: person.oid,
      name: person.name,
      label: personText(person),
      external: person.kind === "extern",
      role: person.role,
      owner: false,
      disabled: false,
    })),
  ];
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
          <PersonName
            oid={entry.oid}
            name={entry.name}
            label={entry.label}
            external={entry.external}
            link={false}
          />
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
export function ResponsibilitiesPage() {
  const [data, setData] = useState<SubjectList | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("alle");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkAction, setBulkAction] = useState<BulkAction>("");
  const [bulkRole, setBulkRole] = useState("");
  const [bulkPerson, setBulkPerson] = useState<Person | null>(null);
  const [bulkNew, setBulkNew] = useState<Person | null>(null);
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
        matches(row),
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
  const more = useShowMore(STEP, `${needle}|${filter}|${sortGroup.sort.key}|${sortGroup.group}`);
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
  const filtered = needle !== "" || filter !== "alle";
  const noun = (count: number) => (count === 1 ? "1 Eintrag" : `${count} Einträge`);
  const exportRows = (ids: number[] | null) =>
    exportSubjects(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const bulk = useBulkRun<SubjectBulk>({
    preview: previewSubjectBulk,
    apply: applySubjectBulk,
    noun,
    ask,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      setBulkOpen(false);
      reload();
    },
    onExport: (ids) => void exportRows(ids),
    failText: "Die Einträge ließen sich nicht ändern.",
  });
  const ref = (person: Person) => ({ oid: person.oid, name: person.name });
  const bulkReady =
    bulkPerson !== null &&
    (bulkAction === "entfernen" ||
      (bulkAction === "hinzufuegen" && bulkRole !== "") ||
      (bulkAction === "ersetzen" && bulkNew !== null));
  const runEdit = () => {
    if (!bulkPerson || !bulkReady) {
      return;
    }
    const ids = selection.ids;
    if (bulkAction === "hinzufuegen") {
      bulk.run(
        { ids, action: "hinzufuegen", role_id: Number(bulkRole), person: ref(bulkPerson) },
        { title: `${noun(selection.count)} ändern?`, action: "{n} ändern", verb: "geändert" },
      );
    } else if (bulkAction === "entfernen") {
      bulk.run(
        { ids, action: "entfernen", person: ref(bulkPerson) },
        { title: `${noun(selection.count)} ändern?`, action: "{n} ändern", verb: "geändert" },
      );
    } else if (bulkNew) {
      bulk.run(
        { ids, action: "ersetzen", person: ref(bulkPerson), new_person: ref(bulkNew) },
        { title: `${noun(selection.count)} ändern?`, action: "{n} ändern", verb: "geändert" },
      );
    }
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
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Zuständigkeiten</h1>
          <p className="page-sub">
            Wer für eine Software, ein Laufwerk oder ein Team zuständig ist und in welcher Rolle.
            Nur für die IT sichtbar; eingetragene Personen werden nicht benachrichtigt.
          </p>
        </div>
        <div className="actions">
          <Link to={RESPONSIBILITY_ROLES_PATH} className="button button-secondary">
            Rollen
          </Link>
          {data?.can_add_teams && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => open("team-neu")}
            >
              Team eintragen
            </button>
          )}
          {data?.can_add_drives && (
            <button type="button" className="button button-primary" onClick={() => open("neu")}>
              Laufwerk eintragen
            </button>
          )}
        </div>
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Zuständigkeiten konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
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
                  sortGroup.reset();
                }
              : undefined
          }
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
                          <div className="cell-sub when-narrow">{KIND_LABELS[row.kind]}</div>
                        </th>
                        <td data-label="Art" className="col-wide">
                          {KIND_LABELS[row.kind]}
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
            aria-expanded={bulkOpen}
            onClick={() => setBulkOpen(!bulkOpen)}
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
        <div className="actions bulk-edit" role="group" aria-label="Mehrere Einträge bearbeiten">
          <label className="filter-field">
            Was ändern?
            <select
              value={bulkAction}
              onChange={(event) => {
                setBulkAction(event.target.value as BulkAction);
                setBulkNew(null);
              }}
            >
              <option value="">bitte wählen</option>
              <option value="hinzufuegen">Person mit Rolle eintragen</option>
              <option value="ersetzen">Person durch andere ersetzen</option>
              <option value="entfernen">Person austragen</option>
            </select>
          </label>
          {bulkAction !== "" && (
            <PersonPicker
              label={bulkAction === "ersetzen" ? "Wer gibt ab?" : "Person"}
              hint="Person aus Entra"
              value={bulkPerson}
              onChange={setBulkPerson}
              find={searchPeople}
            />
          )}
          {bulkAction === "ersetzen" && (
            <PersonPicker
              label="Wer übernimmt?"
              hint="Behält dieselben Rollen."
              value={bulkNew}
              onChange={setBulkNew}
              find={searchPeople}
            />
          )}
          {bulkAction === "hinzufuegen" && (
            <label className="filter-field">
              Rolle
              <select value={bulkRole} onChange={(event) => setBulkRole(event.target.value)}>
                <option value="">bitte wählen</option>
                {roles
                  .filter((role) => role.offered)
                  .map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="button button-primary"
            disabled={!bulkReady || bulk.busy}
            onClick={runEdit}
          >
            Vorschau und bestätigen
          </button>
        </div>
      )}
      {sheetOpen && (
        <DetailSheet
          label={
            creating === "laufwerk"
              ? "Laufwerk eintragen"
              : creating === "team"
                ? "Team eintragen"
                : "Zuständigkeiten des Eintrags"
          }
          onClose={close}
        >
          <SubjectSheet
            key={selected}
            id={selectedId}
            creating={creating ?? "laufwerk"}
            roles={roles}
            onChanged={(changed, note) => {
              setMessage({ kind: "status", text: note });
              if (changed && creating !== null) {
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
        </DetailSheet>
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
