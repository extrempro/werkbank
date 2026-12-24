import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { PersonName } from "../../components/PersonName";
import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { Link } from "../../components/Link";
import { LinkRow } from "../../components/rowLink";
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
import { LICENSING_MERGE_PATH } from "../../navigation";
import { setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  applyPositionBulk,
  exportPositions,
  fetchDepartments,
  fetchPackages,
  fetchPositions,
  packagesLabel,
  personLabel,
  type Department,
  type Package,
  type Position,
  type PositionBulk,
  type PositionDetail,
  previewPositionBulk,
} from "./api";
import {
  BULK_QUEUED,
  BULK_TYPE_LIMIT,
  BulkSummary,
  SelectionBar,
  useSelection,
} from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { PositionBulkDialog } from "./PositionBulkDialog";
import { PositionForm } from "./PositionForm";
import { PositionSheet } from "./PositionSheet";
import { LicensingHead, LicensingReadOnlyNote, useCanEditLicensing } from "./shared";
import { Icon } from "../../components/Icon";

/** Ab so vielen Zeilen zeigt die Liste nicht alles auf einmal (design.md, „Lange Listen“). */
const PAGE = 200;
const NONE = "keine";

type PositionSort = "stelle" | "nummer" | "abteilung" | "person" | "paket" | "angelegt";
type PositionGroup = "keine" | "abteilung" | "gruppe" | "paket";
type PositionFilter = "alle" | "besetzt" | "frei" | "ohne" | "abweichung";

const SORTS: readonly SortOption<PositionSort>[] = [
  { key: "stelle", label: "Stelle", up: "A–Z", down: "Z–A" },
  { key: "nummer", label: "Nummer", up: "aufsteigend", down: "absteigend" },
  { key: "abteilung", label: "Abteilung", up: "A–Z", down: "Z–A" },
  { key: "person", label: "Person", up: "A–Z", down: "Z–A" },
  { key: "paket", label: "Paket", up: "A–Z", down: "Z–A" },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];

const GROUPS: readonly GroupOption<PositionGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "abteilung", label: "nach Abteilung" },
  { key: "gruppe", label: "nach Gruppe" },
  { key: "paket", label: "nach Paket" },
];

const text = (value: string) => value.toLocaleLowerCase("de");
const byText = (left: string, right: string) =>
  left.localeCompare(right, "de", { numeric: true, sensitivity: "base" });

function compareBy(key: PositionSort): (left: Position, right: Position) => number {
  switch (key) {
    case "nummer":
      return (left, right) => byText(left.number, right.number);
    case "abteilung":
      // Ohne Abteilung ans Ende
      return (left, right) =>
        Number(!left.department_name) - Number(!right.department_name) ||
        byText(left.department_name, right.department_name);
    case "person":
      // Freie Stellen ans Ende
      return (left, right) =>
        Number(!personLabel(left)) - Number(!personLabel(right)) ||
        byText(personLabel(left), personLabel(right));
    case "paket":
      return (left, right) => byText(packagesLabel(left) || "~", packagesLabel(right) || "~");
    case "angelegt":
      return (left, right) => left.created_at.localeCompare(right.created_at);
    default:
      return (left, right) => byText(left.title, right.title);
  }
}

function groupOf(position: Position, group: PositionGroup): string {
  switch (group) {
    case "abteilung":
      return position.department_name || "Ohne Abteilung";
    case "gruppe":
      return position.group_label || "Ohne Gruppe";
    case "paket":
      return packagesLabel(position) || "Keine Lizenz";
    default:
      return "";
  }
}

/** M365 › Lizenzverwaltung › Stellen: der gemeinsame Stellenplan mit den geplanten Paketen. */
export function PositionsPage() {
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "lizenz-stellen");
  const canEdit = useCanEditLicensing();
  const [positions, setPositions] = useState<Position[] | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<PositionFilter>("alle");
  const [deptFilter, setDeptFilter] = useState("");
  const [packageFilter, setPackageFilter] = useState("");
  const [listFilter, setListFilter] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [editing, setEditing] = useState<PositionDetail | null>(null);
  const [revision, setRevision] = useState(0);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const selected = useSearchParam("auswahl");
  const listRef = useRef<HTMLDivElement>(null);
  const sortGroup = useSortGroup<PositionSort, PositionGroup>({
    storageKey: "werkbank-lizenz-stellen-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "stelle", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    Promise.all([fetchPositions(), fetchDepartments(), fetchPackages()])
      .then(([rows, deptList, packs]) => {
        if (active) {
          setPositions(rows);
          setDepartments(deptList);
          setPackages(packs);
        }
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const all = positions ?? [];
  const needle = text(search.trim());
  const isFree = (row: Position) => !row.person_oid && !row.person_text;
  const shown = all.filter(
    (row) =>
      (status === "alle" ||
        (status === "besetzt" && !isFree(row)) ||
        (status === "frei" && isFree(row)) ||
        (status === "ohne" && row.package_ids.length === 0) ||
        (status === "abweichung" && row.deviations.length > 0)) &&
      (deptFilter === "" ||
        (deptFilter === NONE
          ? row.department_id === null
          : String(row.department_id) === deptFilter)) &&
      (listFilter === "" || row.list_status === listFilter) &&
      (packageFilter === "" ||
        (packageFilter === NONE
          ? row.package_ids.length === 0
          : row.package_ids.includes(Number(packageFilter)))) &&
      (needle === "" ||
        [
          row.number,
          row.title,
          row.staff_group,
          row.department_name,
          row.group_label,
          personLabel(row),
          row.person_upn,
        ].some((value) => text(value).includes(needle))),
  );
  const ordered = [...shown].sort(
    compareStable(
      compareBy(sortGroup.sort.key),
      sortGroup.sort.up,
      (left, right) => left.id - right.id,
    ),
  );
  const visible = ordered.slice(0, limit);
  const buckets: { key: string; rows: Position[] }[] = [];
  if (sortGroup.group === "keine") {
    buckets.push({ key: "", rows: visible });
  } else {
    const byKey = new Map<string, Position[]>();
    for (const row of visible) {
      const key = groupOf(row, sortGroup.group);
      byKey.set(key, [...(byKey.get(key) ?? []), row]);
    }
    for (const key of [...byKey.keys()].sort(byText)) {
      buckets.push({ key, rows: byKey.get(key) ?? [] });
    }
  }
  const filtered =
    needle !== "" ||
    status !== "alle" ||
    deptFilter !== "" ||
    packageFilter !== "" ||
    listFilter !== "";
  const selection = useSelection(
    visible.map((row) => row.id),
    ordered.map((row) => row.id),
  );
  const selectedId = selected === "neu" ? null : Number(selected) || null;
  // Zurück im Browser bei offener Maske: Sie gehört zur gewählten Stelle und geht mit zu
  if (editing && editing.id !== selectedId) {
    setEditing(null);
  }
  // Geblättert wird in der Reihenfolge der Liste, auch wenn sie gruppiert ist
  const sequence =
    sortGroup.group === "keine"
      ? ordered
      : [...ordered].sort((left, right) =>
          byText(groupOf(left, sortGroup.group), groupOf(right, sortGroup.group)),
        );
  const index = sequence.findIndex((row) => row.id === selectedId);
  const step = (by: number) => {
    const next = index < 0 ? undefined : sequence[index + by];
    return next ? () => choose(String(next.id)) : null;
  };

  const choose = (value: string) => replaceParams({ auswahl: value });
  // Das Blatt gibt den Fokus beim Schließen selbst zurück (useModal)
  const close = () => replaceParams({ auswahl: "" });
  const merge = (changed: Position[]) =>
    setPositions((current) => {
      const byId = new Map((current ?? []).map((row) => [row.id, row]));
      for (const row of changed) {
        byId.set(row.id, row);
      }
      return [...byId.values()];
    });
  const counts = {
    besetzt: all.filter((row) => !isFree(row)).length,
    frei: all.filter(isFree).length,
    ohne: all.filter((row) => row.package_ids.length === 0).length,
    abweichung: all.filter((row) => row.deviations.length > 0).length,
  };
  const reload = () =>
    fetchPositions().then(setPositions, () =>
      setMessage({ kind: "alert", text: "Die Stellen ließen sich nicht neu laden." }),
    );
  const noun = (count: number) => `${count} ${count === 1 ? "Stelle" : "Stellen"}`;
  const exportRows = (ids?: number[]) =>
    exportPositions(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  // Mehrfachaktion: erst die Vorschau vom Server, dann der Dialog mit Zusammenfassung
  const runBulk = (body: PositionBulk, title: string, action: string, danger: boolean) => {
    setBulkBusy(true);
    setBulkError(null);
    // Bei offenem Dialog stehen Fehler dort, sonst lägen sie dahinter
    const fail = (text: string) =>
      danger ? setMessage({ kind: "alert", text }) : setBulkError(text);
    previewPositionBulk(body)
      .then((preview) => {
        const many = danger && preview.affected >= BULK_TYPE_LIMIT;
        ask(
          {
            title,
            action:
              preview.affected === 0 ? "Schließen" : action.replace("{n}", noun(preview.affected)),
            danger,
            typeToConfirm: many ? String(preview.affected) : undefined,
            text: (
              <>
                <BulkSummary preview={preview} showChange={!danger} />
                <p>
                  <button
                    type="button"
                    className="button button-ghost with-icon"
                    onClick={() => void exportRows(body.ids)}
                  >
                    <Icon name="herunterladen" small />
                    Ganze Liste als Excel
                  </button>
                </p>
              </>
            ),
          },
          () =>
            preview.affected === 0
              ? undefined
              : applyPositionBulk(body).then(
                  (done) => {
                    setLeaveGuard(null);
                    selection.clear();
                    setBulkOpen(false);
                    if (done.queued) {
                      setMessage({ kind: "status", text: `${noun(done.affected)} ${BULK_QUEUED}` });
                      return;
                    }
                    setMessage({
                      kind: "status",
                      text: danger
                        ? `${noun(done.affected)} gelöscht.`
                        : `${noun(done.affected)} geändert, ${done.unchanged} unverändert.`,
                    });
                    return reload();
                  },
                  (problem: unknown) =>
                    fail(errorText(problem, "Die Stellen ließen sich nicht ändern.")),
                ),
        );
      })
      .catch((problem: unknown) => fail(errorText(problem, "Die Vorschau ist fehlgeschlagen.")))
      .finally(() => setBulkBusy(false));
  };

  return (
    <div className="page page-wide fg-page">
      <LicensingHead
        title="Stellen"
        sub="Der gemeinsame Stellenplan mit IT-Bestand: jede Stelle mit Abteilung, Person und den geplanten Paketen."
        actions={
          canEdit && positions ? (
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                setMessage(null);
                choose("neu");
              }}
            >
              Stelle anlegen
            </button>
          ) : undefined
        }
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Stellen konnten nicht geladen werden.
        </p>
      )}
      {!failed && !positions && <p role="status">Wird geladen …</p>}
      <LicensingReadOnlyNote />
      {canEdit && (
        <p className="small">
          Fragen aus dem Zusammenlegen mit dem IT-Bestand stehen unter{" "}
          <Link to={LICENSING_MERGE_PATH}>Zusammenführung prüfen</Link>.
        </p>
      )}
      {positions && all.length > 0 && (
        <FilterBar<PositionFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Nummer, Stelle, Person oder Abteilung",
            onChange: (value) => {
              setSearch(value);
              setLimit(PAGE);
            },
          }}
          status={{
            label: "Stand",
            value: status,
            onChange: (value) => {
              setStatus(value);
              setLimit(PAGE);
            },
            options: [
              { value: "alle", label: "Alle", count: all.length },
              { value: "besetzt", label: "Besetzt", count: counts.besetzt },
              { value: "frei", label: "Frei", count: counts.frei },
              { value: "ohne", label: "Ohne Lizenz", count: counts.ohne },
              { value: "abweichung", label: "Mit Abweichung", count: counts.abweichung },
            ],
          }}
          moreActive={(deptFilter ? 1 : 0) + (packageFilter ? 1 : 0) + (listFilter ? 1 : 0)}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setStatus("alle");
                  setDeptFilter("");
                  setPackageFilter("");
                  setListFilter("");
                  setLimit(PAGE);
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
          more={
            <>
              <label className="filter-field">
                Abteilung
                <select value={deptFilter} onChange={(event) => setDeptFilter(event.target.value)}>
                  <option value="">alle</option>
                  <option value={NONE}>ohne Abteilung</option>
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="filter-field">
                Paket
                <select
                  value={packageFilter}
                  onChange={(event) => setPackageFilter(event.target.value)}
                >
                  <option value="">alle</option>
                  <option value={NONE}>keine Lizenz</option>
                  {packages.map((pack) => (
                    <option key={pack.id} value={pack.id}>
                      {pack.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="filter-field">
                Personalliste
                <select value={listFilter} onChange={(event) => setListFilter(event.target.value)}>
                  <option value="">alle</option>
                  <option value="fehlt">nicht in der letzten Liste</option>
                  <option value="ausserhalb">absichtlich nicht in der Liste</option>
                </select>
              </label>
            </>
          }
        />
      )}
      {positions && all.length > 0 && (
        <div className="list-head">
          <p className="small fg-count" role="status">
            {filtered ? `${shown.length} von ${all.length}` : all.length}{" "}
            {all.length === 1 ? "Stelle" : "Stellen"}
          </p>
          <span className="list-head-actions">
            {shown.length > 0 && <ColumnResetButton state={columns} />}
            {canEdit && shown.length > 0 && (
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
              onClick={() => void exportRows(filtered ? ordered.map((row) => row.id) : undefined)}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {positions && all.length === 0 && (
        <p className="panel panel-empty">Es gibt noch keine Stelle.</p>
      )}
      {positions && all.length > 0 && (
        <div>
          <div className="fg-list" ref={listRef}>
            {all.length > 0 && shown.length === 0 && (
              <p className="empty">Keine Stelle passt zu Suche und Filter.</p>
            )}
            {shown.length > 0 && (
              <>
                <div
                  className="table-wrap card-wrap table-sticky"
                  role="region"
                  aria-label="Liste der Stellen"
                  tabIndex={0}
                >
                  <table ref={columnsRef} className="table-cards fg-table" aria-label="Stellen">
                    <thead>
                      <tr>
                        {canEdit && (
                          <th scope="col">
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
                        <SortHeader state={sortGroup} sortKey="abteilung">
                          Abteilung · Gruppe
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="person">
                          Person
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="paket">
                          Paket
                        </SortHeader>
                      </tr>
                    </thead>
                    {buckets.map((bucket) => (
                      <tbody key={bucket.key || "alle"}>
                        {bucket.key && (
                          <GroupHead
                            colSpan={canEdit ? 5 : 4}
                            title={bucket.key}
                            meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Stelle" : "Stellen"}`}
                            open={groupsOpen.isOpen(bucket.key)}
                            onToggle={() => groupsOpen.toggle(bucket.key)}
                          />
                        )}
                        {(bucket.key && !groupsOpen.isOpen(bucket.key) ? [] : bucket.rows).map(
                          (row) => {
                            const isSelected = row.id === selectedId;
                            return (
                              <LinkRow
                                key={row.id}
                                onOpen={() => choose(String(row.id))}
                                selected={isSelected}
                              >
                                {canEdit && (
                                  <td data-label="Auswahl">
                                    <input
                                      type="checkbox"
                                      className="check"
                                      aria-label={`${row.title} auswählen`}
                                      checked={selection.has(row.id)}
                                      onChange={(event) =>
                                        selection.toggle(row.id, event.target.checked)
                                      }
                                    />
                                  </td>
                                )}
                                <th scope="row">
                                  <button
                                    type="button"
                                    className="button-link link-title fg-pick"
                                    aria-pressed={isSelected}
                                    onClick={() => choose(String(row.id))}
                                  >
                                    {row.title}
                                  </button>
                                  <span className="fg-sub">
                                    {[row.number, row.staff_group].filter(Boolean).join(" · ")}
                                  </span>
                                </th>
                                <td data-label="Abteilung · Gruppe">
                                  {row.department_name || "–"}
                                  {row.group_label && (
                                    <span className="fg-sub">{row.group_label}</span>
                                  )}
                                </td>
                                <td data-label="Person">
                                  {personLabel(row) ? (
                                    <PersonName
                                      oid={row.person_oid}
                                      name={personLabel(row)}
                                      link={false}
                                    />
                                  ) : (
                                    <span className="pill pill-neutral">frei</span>
                                  )}
                                  {row.person_text && !row.person_oid && (
                                    <span className="fg-sub">ohne Konto in Entra</span>
                                  )}
                                </td>
                                <td data-label="Paket">
                                  {packagesLabel(row) || "keine Lizenz"}
                                  {row.packages.some((pack) => pack.sku_name) && (
                                    <span className="fg-sub">
                                      {[
                                        ...new Set(
                                          row.packages.map((pack) => pack.sku_name).filter(Boolean),
                                        ),
                                      ].join(", ")}
                                    </span>
                                  )}
                                  {row.deviations.length > 0 && (
                                    <span className="fg-sub">
                                      <span className="pill pill-bad">
                                        {row.deviations.length === 1
                                          ? "1 Abweichung"
                                          : `${row.deviations.length} Abweichungen`}
                                      </span>
                                    </span>
                                  )}
                                </td>
                              </LinkRow>
                            );
                          },
                        )}
                      </tbody>
                    ))}
                  </table>
                </div>
              </>
            )}
            {ordered.length > limit && (
              <p className="detail-body">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setLimit(limit + PAGE)}
                >
                  Weitere {Math.min(PAGE, ordered.length - limit)} anzeigen
                </button>
              </p>
            )}
            {canEdit && (
              <SelectionBar
                selection={selection}
                total={ordered.length}
                noun={["Stelle", "Stellen"]}
              >
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    setBulkError(null);
                    setBulkOpen(true);
                  }}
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
                  disabled={bulkBusy}
                  onClick={() =>
                    runBulk(
                      { ids: selection.ids, action: "loeschen" },
                      `${noun(selection.count)} löschen?`,
                      "{n} löschen",
                      true,
                    )
                  }
                >
                  Löschen
                </button>
              </SelectionBar>
            )}
          </div>
        </div>
      )}
      {selectedId !== null && positions && (
        <PositionSheet
          key={`blatt-${selectedId}`}
          id={selectedId}
          revision={revision}
          paging={{
            position: index + 1,
            total: sequence.length,
            onPrev: step(-1),
            onNext: step(1),
          }}
          onClose={close}
          onEdit={(detail) => {
            setMessage(null);
            setEditing(detail);
          }}
          onDeleted={(title) => {
            setPositions((current) => (current ?? []).filter((row) => row.id !== selectedId));
            close();
            setMessage({ kind: "status", text: `${title} ist gelöscht.` });
          }}
          onMessage={setMessage}
        />
      )}
      {canEdit && positions && (selected === "neu" || editing) && (
        <PositionForm
          key={editing ? `maske-${editing.id}` : "neu"}
          detail={editing}
          departments={departments}
          packages={packages}
          defaultDepartment={deptFilter && deptFilter !== NONE ? Number(deptFilter) : null}
          onCancel={() => (editing ? setEditing(null) : close())}
          onSaved={(saved, created) => {
            merge([saved]);
            setEditing(null);
            setRevision((current) => current + 1);
            setMessage({
              kind: "status",
              text: created
                ? `Die Stelle ${saved.title} ist angelegt.`
                : `${saved.title} ist gespeichert.`,
            });
            if (created) {
              // „neu“ aus dem Browserverlauf nehmen, sonst öffnet Zurück wieder eine leere Maske
              const query = new URLSearchParams(window.location.search);
              query.delete("auswahl");
              const rest = query.toString();
              window.history.replaceState(
                null,
                "",
                `${window.location.pathname}${rest ? `?${rest}` : ""}`,
              );
              choose(String(saved.id));
            }
          }}
        />
      )}
      {canEdit && bulkOpen && selection.count > 0 && (
        <PositionBulkDialog
          ids={selection.ids}
          departments={departments}
          packages={packages}
          busy={bulkBusy}
          error={bulkError}
          onPreview={(body) =>
            runBulk(body, `${noun(selection.count)} ändern?`, "{n} ändern", false)
          }
          onClose={() => setBulkOpen(false)}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
