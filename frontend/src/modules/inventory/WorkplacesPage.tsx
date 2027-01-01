import { DeptTag } from "../../components/DeptTag";
import { EmptyList } from "../../components/EmptyList";
import { useEffect, useRef, useState } from "react";
import { Loading } from "../../components/Loading";
import { rowLink } from "../../components/rowLink";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { ListChoice } from "../../components/ListChoice";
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
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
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
import { siteById, SiteTag, type SiteOption } from "../../components/SiteTag";
import { FilterBar } from "../../components/FilterBar";
import {
  DEPT_PARAM,
  deptOptions,
  listAddress,
  PickField,
  SITE_PARAM,
  siteOptions,
  siteParam,
  usePick,
} from "../../components/PickFilter";
import { optionLabel, SavedFilters } from "../../components/SavedFilters";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_MASTER_PATH, INVENTORY_WORKPLACES_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam, useKept, viewParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { Icon } from "../../components/Icon";
import { MenuButton } from "../../components/MenuButton";
import { PersonName } from "../../components/PersonName";
import { ReasonNote, TodoGroups, type TodoGroupItem } from "../../components/TodoGroups";
import { Few, RoomLines } from "./devices";
import { KindList } from "./DeviceRows";
import { LookupPicker } from "./LookupPicker";
import { PlanView, planSpots } from "./PlanView";
import {
  applyWorkplaceBulk,
  createWorkplace,
  exportWorkplaces,
  previewWorkplaceBulk,
  type WorkplaceBulk,
  equipmentLabel,
  fetchAssignees,
  fetchFloor,
  fetchLocations,
  fetchMasterData,
  fetchWorkplaces,
  INVENTORY_EDITOR_ROLE,
  roomItem,
  spotInRoom,
  WORKPLACE_FILTERS,
  workplaceKind,
  workplaceName,
  workplacePath,
  type Assignees,
  type Department,
  type Floor,
  type Kit,
  type LookupItem,
  type Locations,
  type Purpose,
  type Workplace,
  type WorkplaceFilter,
  type WorkplaceInput,
  type WorkplaceList,
  type WorkplaceNew,
  type WorkplaceSummary,
} from "./api";
import { MoreButton, rememberList, useDebounced, useLast, usePagedList } from "./paged";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";

export interface Choices {
  assignees: Assignees;
  locations: Locations;
  kits: Kit[];
  purposes: Purpose[];
  departments: Department[];
}

export function loadChoices(): Promise<Choices> {
  return Promise.all([fetchAssignees(), fetchLocations(), fetchMasterData()]).then(
    ([assignees, locations, master]) => ({
      assignees,
      locations,
      kits: master.kits,
      purposes: master.purposes,
      departments: master.departments,
    }),
  );
}

type WorkplaceType = "einzeln" | "geteilt" | "pool";

const WORKPLACE_TYPES: { value: WorkplaceType; label: string }[] = [
  { value: "einzeln", label: "Einzelarbeitsplatz" },
  { value: "geteilt", label: "Geteilter Arbeitsplatz" },
  { value: "pool", label: "Pool-Arbeitsplatz" },
];

/** Art in Worten, z. B. für die Ansicht. */
export function typeLabel(entry: Pick<WorkplaceSummary, "pool" | "shared">): string {
  return entry.pool
    ? "Pool-Arbeitsplatz"
    : entry.shared
      ? "Geteilter Arbeitsplatz"
      : "Einzelarbeitsplatz";
}

export function equipmentPill(entry: Pick<WorkplaceSummary, "complete" | "missing">) {
  const cls = entry.complete === null ? "pill-neutral" : entry.complete ? "pill-ok" : "pill-todo";
  return <span className={`pill ${cls}`}>{equipmentLabel(entry)}</span>;
}

/** Grundriss der Etage beim Anlegen: Ein Klick in den gewählten Raum setzt den Platz (freiwillig). */
function SpotPicker({
  room,
  spot,
  onSpot,
}: {
  room: LookupItem;
  spot: { x: number; y: number } | null;
  onSpot: (spot: { x: number; y: number } | null) => void;
}) {
  const [floor, setFloor] = useState<Floor | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const floorId = room.floor_id ?? null;

  useEffect(() => {
    if (floorId === null) {
      return;
    }
    let active = true;
    fetchFloor(floorId).then(
      (result) => active && setFloor(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Der Grundriss konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [floorId]);

  const shown = floor && floor.id === floorId ? floor : null;
  const target = shown?.rooms.find((entry) => entry.id === room.id) ?? null;
  if (failed) {
    return (
      <p role="alert" className="hint-box hint-bad">
        {failed}
      </p>
    );
  }
  if (!shown) {
    return floorId === null ? null : <Loading text="Grundriss wird geladen …" />;
  }
  if (!shown.plan || !target) {
    return (
      <p className="small">
        Für diese Etage gibt es keinen Grundriss. Den Platz kannst du später setzen.
      </p>
    );
  }
  // Der neue Platz als hervorgehobener Punkt; Prozent des Raums → Prozent der Etage
  const preview = spot
    ? [
        {
          id: -1,
          x: target.x + (spot.x / 100) * target.w,
          y: target.y + (spot.y / 100) * target.h,
          label: "Neuer Arbeitsplatz",
          on: true,
        },
      ]
    : [];
  return (
    <div className="spot-picker">
      <p className="small" role="status">
        {spot
          ? `Platz in ${room.label} gesetzt. Ein weiterer Klick verschiebt ihn.`
          : `Freiwillig: Klick im Grundriss auf die Stelle in ${room.label}, an der der Arbeitsplatz steht.`}
      </p>
      <PlanView
        floor={shown}
        selectedId={target.id}
        spots={[...planSpots(shown).map((entry) => ({ ...entry, on: false })), ...preview]}
        placing
        label={`Grundriss ${shown.name} mit ${room.label}`}
        onPlace={(point) => {
          const inside = spotInRoom(point, target);
          if (!inside) {
            setHint(`Bitte klicke innerhalb von ${room.label}.`);
            return;
          }
          setHint(null);
          onSpot(inside);
        }}
      />
      {hint && (
        <p role="alert" className="hint-box hint-warn">
          {hint}
        </p>
      )}
      {spot && (
        <button type="button" className="button button-secondary" onClick={() => onSpot(null)}>
          Platz entfernen
        </button>
      )}
    </div>
  );
}

/** Formular für einen Arbeitsplatz; beim Anlegen und Bearbeiten gleich. */
export function WorkplaceForm({
  choices,
  title,
  sub,
  notice = null,
  initial,
  creating = false,
  single = false,
  save,
  onSaved,
  onCancel,
}: {
  choices: Choices;
  title: string;
  sub?: string;
  /** Rückmeldung zum eben angelegten Arbeitsplatz */
  notice?: string | null;
  initial: WorkplaceInput;
  /** Neu anlegen: Raum ist Pflicht, Platz im Grundriss wählbar */
  creating?: boolean;
  /** Nur dieser eine, ohne „nächsten eintragen“ */
  single?: boolean;
  save: (body: WorkplaceNew) => Promise<Workplace>;
  /** next: Die Maske bleibt für den nächsten Arbeitsplatz offen. */
  onSaved: (workplace: Workplace, next: boolean) => void;
  onCancel: () => void;
}) {
  const [room, setRoom] = useState<LookupItem | null>(() =>
    roomItem(choices.locations, initial.room_id),
  );
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const [type, setType] = useState<WorkplaceType>(
    initial.pool ? "pool" : initial.shared ? "geteilt" : "einzeln",
  );
  const shared = type === "geteilt";
  const pool = type === "pool";
  const [purposeId, setPurposeId] = useState(
    initial.purpose_id === null ? "" : String(initial.purpose_id),
  );
  const [departmentId, setDepartmentId] = useState(
    initial.department_id === null ? "" : String(initial.department_id),
  );
  const [kitId, setKitId] = useState(initial.kit_id === null ? "" : String(initial.kit_id));
  const [positionIds, setPositionIds] = useState<number[]>(initial.position_ids);
  // Namen der Stellen, die über die Suche dazukommen
  const [picked, setPicked] = useState<Record<number, LookupItem>>({});
  const [note, setNote] = useState(initial.note);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const byId = new Map(choices.assignees.positions.map((entry) => [entry.id, entry]));
  const tooMany = type === "einzeln" && positionIds.length > 1;
  const canAdd = shared || positionIds.length === 0;

  const [tried, setTried] = useState(false);
  const all: Problem[] = [];
  if (creating && !room) {
    all.push({ id: "arbeitsplatz-raum", label: "Raum", text: "Wähle einen Raum." });
  }
  if (tooMany) {
    all.push({
      id: "arbeitsplatz-typ",
      label: "Typ",
      text: "Ein Einzelarbeitsplatz gehört zu höchstens einer Stelle.",
    });
  }
  if (pool && !purposeId) {
    all.push({ id: "arbeitsplatz-zweck", label: "Zweck", text: "Wähle den Zweck." });
  }
  const problems = tried ? all : [];

  const dirty = useDirty([room?.id, spot, type, purposeId, departmentId, kitId, positionIds, note]);

  const submit = (next: boolean) => {
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    save({
      room_id: room ? room.id : null,
      shared,
      pool,
      purpose_id: pool && purposeId ? Number(purposeId) : null,
      department_id: pool && departmentId ? Number(departmentId) : null,
      kit_id: kitId ? Number(kitId) : null,
      position_ids: positionIds,
      note: note.trim(),
      ...(creating && spot ? { spot_x: spot.x, spot_y: spot.y } : {}),
    })
      .then((saved) => {
        setLeaveGuard(null);
        onSaved(saved, next);
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Der Arbeitsplatz konnte nicht gespeichert werden."));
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
      onSubmit={(event) => {
        event.preventDefault();
        submit(false);
      }}
      actions={
        creating && !single ? (
          <CreateActions
            label="Arbeitsplatz anlegen"
            nextLabel="Anlegen und nächsten eintragen"
            busy={busy}
            onNext={() => submit(true)}
          />
        ) : (
          <button type="submit" className="button button-primary" disabled={busy}>
            {creating ? "Arbeitsplatz anlegen" : "Änderungen speichern"}
          </button>
        )
      }
    >
      <CreatedNote text={notice} />
      {creating && <RequiredNote />}
      <ErrorSummary problems={problems} />
      <LookupPicker
        kind="room"
        label="Raum"
        id="arbeitsplatz-raum"
        required={creating}
        hint={creating ? undefined : "freiwillig"}
        placeholder="Raum, Etage oder Standort …"
        value={room}
        error={problemFor(problems, "arbeitsplatz-raum")}
        onChange={(next) => {
          setRoom(next);
          setSpot(null);
        }}
      />
      {creating && room && <SpotPicker room={room} spot={spot} onSpot={setSpot} />}
      <Segmented
        label="Typ"
        id="arbeitsplatz-typ"
        info={<InfoTip term="bestand.pool" />}
        value={type}
        options={WORKPLACE_TYPES}
        onChange={(next) => {
          setType(next);
          if (next === "pool") {
            // Ein Pool-Arbeitsplatz gehört keiner Stelle
            setPositionIds([]);
          }
        }}
        hint="Ein Einzelarbeitsplatz gehört zu genau einer Stelle, ein geteilter zu mehreren. Ein Pool-Arbeitsplatz gehört absichtlich keiner Stelle, zum Beispiel beim Desk-Sharing."
        error={problemFor(problems, "arbeitsplatz-typ")}
      />
      {pool && (
        <div className="form-grid">
          <ListChoice
            label="Zweck"
            id="arbeitsplatz-zweck"
            required
            unit="Zwecke"
            placeholder="Zweck …"
            hint={
              choices.purposes.length === 0 ? (
                <>
                  Zwecke legst du unter <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> an.
                </>
              ) : undefined
            }
            options={choices.purposes.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={purposeId}
            onChange={setPurposeId}
            error={problemFor(problems, "arbeitsplatz-zweck")}
          />
          <ListChoice
            label="Verantwortliche Abteilung"
            none="Keine"
            unit="Abteilungen"
            placeholder="Name der Abteilung …"
            hint="freiwillig"
            options={choices.departments.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={departmentId}
            onChange={setDepartmentId}
          />
        </div>
      )}
      <div className="form-grid">
        <ListChoice
          label="Ausstattung (Vorlage)"
          none="Keine Vorlage"
          unit="Vorlagen"
          placeholder="Name der Vorlage …"
          hint={
            choices.kits.length === 0 ? (
              <>
                Vorlagen legst du unter <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> an.
              </>
            ) : (
              "freiwillig"
            )
          }
          options={choices.kits.map((kit) => ({ id: kit.id, label: kit.name }))}
          value={kitId}
          onChange={setKitId}
        />
      </div>
      {!pool && (
        <fieldset className="seg-field">
          <legend>Stellen ({positionIds.length})</legend>
          {positionIds.length === 0 ? (
            <p className="small">Frei, keine Stelle zugeordnet.</p>
          ) : (
            <ul className="master-list">
              {positionIds.map((id) => {
                const entry = byId.get(id);
                const chosen = picked[id];
                const label = entry
                  ? `${entry.number} ${entry.name}`
                  : (chosen?.label ?? `Stelle ${id}`);
                return (
                  <li key={id} className="master-row">
                    <span className="master-name">
                      <strong>{label}</strong>
                      <span className="small">
                        {entry ? entry.person_name || "unbesetzt" : (chosen?.detail ?? "")}
                      </span>
                    </span>
                    <span className="master-actions">
                      <button
                        type="button"
                        className="button button-secondary button-dense"
                        aria-label={`${label} entfernen`}
                        onClick={() => setPositionIds(positionIds.filter((value) => value !== id))}
                      >
                        Entfernen
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {tooMany && (
            <p role="alert" className="hint-box hint-warn">
              Ein Einzelarbeitsplatz darf nur zu einer Stelle gehören. Entferne die übrigen Stellen
              oder wähle „Geteilter Arbeitsplatz“.
            </p>
          )}
          {canAdd && (
            <LookupPicker
              kind="position"
              label="Stelle hinzufügen"
              placeholder="Nummer, Stelle, Person oder Abteilung …"
              value={null}
              exclude={positionIds}
              onChange={(item) => {
                if (item) {
                  setPicked({ ...picked, [item.id]: item });
                  setPositionIds([...positionIds, item.id]);
                }
              }}
            />
          )}
        </fieldset>
      )}
      <Field label="Notiz" hint="freiwillig">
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
    </FormDialog>
  );
}

export const EMPTY_WORKPLACE: WorkplaceInput = {
  room_id: null,
  shared: false,
  pool: false,
  purpose_id: null,
  department_id: null,
  kit_id: null,
  position_ids: [],
  note: "",
};

/** IT-Bestand › Arbeitsplätze: Liste mit Filtern, neuer Arbeitsplatz. */
type WorkplaceSort = "arbeitsplatz" | "typ" | "ort" | "stellen" | "ausstattung" | "angelegt";
type WorkplaceGroup = "keine" | "typ" | "standort" | "raum" | "vorlage";

const WORKPLACE_SORTS: SortOption<WorkplaceSort>[] = [
  { key: "arbeitsplatz", label: "Arbeitsplatz", up: "aufsteigend", down: "absteigend" },
  { key: "typ", label: "Typ", up: "A bis Z", down: "Z bis A" },
  { key: "ort", label: "Raum", up: "A bis Z", down: "Z bis A" },
  { key: "stellen", label: "Hier sitzt", up: "A bis Z", down: "Z bis A" },
  {
    key: "ausstattung",
    label: "Ausstattung",
    up: "vollständige zuerst",
    down: "lückenhafte zuerst",
  },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];
const WORKPLACE_GROUPS: GroupOption<WorkplaceGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "typ", label: "nach Typ" },
  { key: "standort", label: "nach Standort" },
  { key: "raum", label: "nach Raum" },
  { key: "vorlage", label: "nach Vorlage" },
];
const WORKPLACE_GROUP_OF: Record<
  Exclude<WorkplaceGroup, "keine">,
  (row: WorkplaceSummary) => string
> = {
  typ: (row) => (row.pool ? "Pool" : row.shared ? "geteilt" : "einzeln"),
  // Wie auf dem Server mit ID: Gleichnamige Standorte gibt es in mehreren Städten
  standort: (row) => (row.site ? `${row.site} #${row.site_id}` : ""),
  raum: (row) => row.place ?? "",
  vorlage: (row) => row.kit ?? "",
};
const WORKPLACE_GROUP_EMPTY: Record<Exclude<WorkplaceGroup, "keine">, string> = {
  typ: "",
  standort: "ohne Standort",
  raum: "ohne Raum",
  vorlage: "ohne Vorlage",
};
const TYPE_NAMES: Record<string, string> = {
  Pool: "Pool-Arbeitsplätze",
  geteilt: "Geteilte Arbeitsplätze",
  einzeln: "Einzelarbeitsplätze",
};

/** Wer am Arbeitsplatz sitzt; beim Pool Abteilung und Zweck */
function SittingCell({ entry }: { entry: WorkplaceSummary }) {
  if (entry.pool) {
    return (
      <>
        <span className="dept-line">
          Pool {entry.department_ref && <DeptTag department={entry.department_ref} small />}
        </span>
        {entry.purpose && <span className="fg-sub">{entry.purpose}</span>}
      </>
    );
  }
  if (entry.positions.length === 0) {
    return <span className="pill pill-info">frei</span>;
  }
  return (
    <span className="person-stack">
      <Few
        items={entry.positions.map((position) =>
          position.person_name ? (
            <PersonName
              key={position.id}
              oid={position.person_oid}
              name={position.person_name}
              link={false}
            />
          ) : (
            <span key={position.id}>{position.name}, unbesetzt</span>
          ),
        )}
      />
    </span>
  );
}

/** Welche Geräte da sind und was laut Vorlage fehlt */
function EquipmentCell({ entry }: { entry: WorkplaceSummary }) {
  return (
    <>
      <KindList kinds={entry.kinds} />
      {entry.lacking.length > 0 && (
        <span className={entry.todo ? "kind-missing kind-missing-todo" : "kind-missing"}>
          {entry.todo && <Icon name="warnung" />}
          fehlt:{" "}
          {entry.lacking
            .map(({ label, count }) => (count > 1 ? `${count} x ${label}` : label))
            .join(", ")}
        </span>
      )}
      {entry.complete === null && <span className="fg-sub">ohne Vorlage</span>}
    </>
  );
}

/** Eine Zeile der Liste; die ganze Zeile führt zum Arbeitsplatz */
function WorkplaceRow({
  entry,
  sites,
  pick,
}: {
  entry: WorkplaceSummary;
  /** Mit Farbe, für die Marke */
  sites: readonly SiteOption[] | undefined;
  /** Kästchen für die Mehrfachbearbeitung, nur wer bearbeiten darf */
  pick: { checked: boolean; toggle: (checked: boolean) => void } | null;
}) {
  return (
    <tr data-klaeren={entry.todo ? "" : undefined} {...rowLink({ href: workplacePath(entry.id) })}>
      {pick && (
        <td className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${workplaceName(entry)} auswählen`}
            checked={pick.checked}
            onChange={(event) => pick.toggle(event.target.checked)}
          />
        </td>
      )}
      <th scope="row">
        <Link to={workplacePath(entry.id)}>{workplaceName(entry)}</Link>
        <span className="fg-sub">{workplaceKind(entry)}</span>
      </th>
      <td data-label="Raum">
        {entry.room ? (
          <RoomLines room={entry.room} floor={entry.floor} site={siteById(sites, entry.site_id)} />
        ) : (
          <span className="fg-sub">keiner</span>
        )}
      </td>
      <td data-label="Hier sitzt">
        <SittingCell entry={entry} />
      </td>
      <td data-label="Geräte">
        <EquipmentCell entry={entry} />
      </td>
    </tr>
  );
}

export function WorkplacesPage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [filter, setFilter] = useState<WorkplaceFilter>(() =>
    viewParam(
      WORKPLACE_FILTERS.map((entry) => entry.id),
      "alle",
    ),
  );
  const [query, setQuery] = useKept("suche");
  // Fehlendes Teil aus „Zu klären“; in der Adresse, damit es beim Zurückgehen bleibt
  const reason = useSearchParam("grund").slice(0, 80);
  const setReason = (next: string) => replaceParams({ grund: next });
  const [site, setSite] = usePick(SITE_PARAM);
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Je Runde eine leere Maske, mit Rückmeldung zum vorigen Arbeitsplatz
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
    round: 0,
    notice: null,
  });
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [round, setRound] = useState(0);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkField, setBulkField] = useState<"" | "room_id" | "kit_id">("");
  const [bulkRoom, setBulkRoom] = useState<LookupItem | null>(null);
  const [bulkKit, setBulkKit] = useState("");
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "bestand-arbeitsplaetze-2");
  const sortGroup = useSortGroup<WorkplaceSort, WorkplaceGroup>({
    storageKey: "werkbank-bestand-arbeitsplaetze-ansicht",
    sorts: WORKPLACE_SORTS,
    groups: WORKPLACE_GROUPS,
    sort: { key: "arbeitsplatz", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  const search = useDebounced(query);
  const view = listView(sortGroup);
  const paged = usePagedList<
    WorkplaceSummary,
    Pick<WorkplaceList, "counts" | "todo" | "sites" | "departments"> & {
      ids: number[];
      groups: GroupCount[];
    }
  >(
    `${filter}|${reason}|${site}|${department}|${search}|${view.sort}|${view.group}`,
    round,
    (offset, limit) =>
      fetchWorkplaces(
        filter,
        search,
        offset,
        limit,
        view,
        reason,
        siteParam(site),
        siteParam(department),
      ).then((result) => ({
        items: result.items,
        total: result.total,
        extra: {
          ids: result.ids ?? [],
          groups: result.groups ?? [],
          counts: result.counts,
          todo: result.todo,
          sites: result.sites,
          departments: result.departments,
        },
      })),
    "Die Arbeitsplätze konnten nicht geladen werden.",
  );
  const list = paged.items;
  const last = useLast(paged.extra);
  const sites = siteOptions(last?.sites);
  const departments = deptOptions(last?.departments);
  const todoGroups: TodoGroupItem[] = (last?.todo.groups ?? []).map((group) => {
    const single = group.workplace_id;
    return {
      reason: group.reason,
      label: `${group.reason} fehlt`,
      note:
        group.several > 0 && group.count > 1
          ? `bei ${group.several} davon fehlen mehrere`
          : undefined,
      count: group.count,
      open: single === null ? undefined : () => navigate(workplacePath(single)),
    };
  });
  useEffect(() => {
    rememberList(
      INVENTORY_WORKPLACES_PATH,
      listAddress({ grund: reason, standort: site, abteilung: department }),
    );
  }, [reason, site, department]);
  const failed = paged.error;
  const shownIds = (list ?? []).map((entry) => entry.id);
  const selection = useSelection(shownIds, paged.extra?.ids ?? shownIds);
  const noun = (count: number) => (count === 1 ? "1 Arbeitsplatz" : `${count} Arbeitsplätze`);
  const filterExport = {
    filter,
    reason,
    site: siteParam(site),
    department: siteParam(department),
    q: search,
    sort: view.sort,
    group: view.group,
  };
  const exportRows = (ids?: number[]) =>
    exportWorkplaces(ids ? { ...filterExport, ids } : filterExport).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkField("");
    setBulkRoom(null);
    setBulkKit("");
  };
  const bulkActions = {
    preview: previewWorkplaceBulk,
    apply: applyWorkplaceBulk,
    noun,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      setRound((current) => current + 1);
    },
    onExport: () => void exportRows(selection.ids),
    failText: "Die Arbeitsplätze ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<WorkplaceBulk>({ ...bulkActions, ask });
  const openBulk = () => {
    setBulkOpen(true);
    if (kits === null) {
      fetchMasterData().then(
        (master) => setKits(master.kits),
        () => setKits([]),
      );
    }
  };
  const groupKey = sortGroup.group === "keine" ? null : WORKPLACE_GROUP_OF[sortGroup.group];
  const counts = new Map((paged.extra?.groups ?? []).map((group) => [group.key, group.count]));
  const runs = groupRuns(list ?? [], groupKey);
  const columnCount = canEdit ? 5 : 4;
  const groupName = (key: string) => {
    if (sortGroup.group === "keine") {
      return "";
    }
    if (sortGroup.group === "typ") {
      return TYPE_NAMES[key] ?? key;
    }
    return key || WORKPLACE_GROUP_EMPTY[sortGroup.group];
  };

  const startCreate = () => {
    setNotice(null);
    setCreated({ round: 0, notice: null });
    loadChoices().then(setChoices, (problem: unknown) =>
      setNotice(errorText(problem, "Die Auswahllisten konnten nicht geladen werden.")),
    );
  };

  const resetFilters =
    query !== "" ||
    filter !== "alle" ||
    reason !== "" ||
    site !== "" ||
    department !== "" ||
    sortGroup.changed
      ? () => {
          replaceParams({ grund: "", [SITE_PARAM]: "", [DEPT_PARAM]: "" });
          setQuery("");
          setFilter("alle");
          sortGroup.reset();
        }
      : undefined;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Arbeitsplätze</h1>
          <p className="page-sub">
            Welcher Arbeitsplatz ist belegt, welcher frei und was fehlt dort noch?
          </p>
        </div>
        {canEdit && (
          <button type="button" className="button button-primary" onClick={startCreate}>
            Arbeitsplatz anlegen
          </button>
        )}
      </header>
      <Feedback
        message={notice ? { kind: "alert", text: notice } : message}
        onClose={() => {
          setNotice(null);
          setMessage(null);
        }}
      />
      {confirmDialog}
      {canEdit && choices && (
        <WorkplaceForm
          key={created.round}
          title="Arbeitsplatz anlegen"
          sub="Die Nummer vergibt die Werkbank fortlaufend (Präfix unter Stammdaten › Nummernkreise)."
          notice={created.notice}
          choices={choices}
          initial={EMPTY_WORKPLACE}
          creating
          save={createWorkplace}
          onSaved={(row, next) => {
            if (!next) {
              navigate(workplacePath(row.id));
              return;
            }
            setCreated({
              round: created.round + 1,
              notice: `${workplaceName(row)} ist angelegt.`,
            });
            setRound((current) => current + 1);
          }}
          onCancel={() => setChoices(null)}
        />
      )}
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {last && (
        <TodoGroups
          total={last.todo.total}
          noun={["Arbeitsplatz", "Arbeitsplätze"]}
          groups={todoGroups}
          reason={reason}
          onReason={(next) => {
            // Der Grund gilt für den ganzen Bestand; andere Filter würden Treffer verstecken
            setQuery("");
            setFilter("alle");
            setReason(next);
          }}
          listId="plaetze-liste"
          hint="Fehlt an einem Arbeitsplatz mehreres, zählt er in jeder Zeile mit."
        />
      )}
      <section className="panel" aria-labelledby="plaetze-liste">
        <h2 id="plaetze-liste" className="visually-hidden">
          Alle Arbeitsplätze
        </h2>
        <FilterBar
          plain
          search={{
            label: "Suchen",
            value: query,
            placeholder: "Nummer, Raum, Person, Stelle …",
            onChange: setQuery,
            hits: (list ?? []).map((entry) => ({
              key: entry.id,
              title: workplaceName(entry),
              extra: [workplaceKind(entry), entry.place].filter(Boolean).join(" · "),
              href: workplacePath(entry.id),
            })),
            total: paged.total,
          }}
          status={{
            label: "Filter",
            value: filter,
            // Die Zahl am Filter gilt ohne den Grund aus „Zu klären“
            onChange: (next) => {
              setFilter(next);
              setReason("");
            },
            options: WORKPLACE_FILTERS.filter(
              // Kein eigener Schritt im Alltag, aber Ziel der Statistik
              ({ id }) => id !== "vollstaendig" || filter === id,
            ).map((entry) => ({
              value: entry.id,
              label: entry.label,
              count: last?.counts[entry.id],
            })),
          }}
          onReset={resetFilters}
          moreActive={[site, department].filter(Boolean).length}
          more={
            <>
              <PickField label="Standort" value={site} options={sites} onChange={setSite} />
              <PickField
                label="Abteilung"
                value={department}
                options={departments}
                onChange={setDepartment}
              />
            </>
          }
          extra={<SortGroupFields state={sortGroup} />}
          saved={
            <SavedFilters
              list="arbeitsplaetze"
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
                  value: filter,
                  standard: "alle",
                  set: (value) => setFilter(value as WorkplaceFilter),
                  text: optionLabel(
                    WORKPLACE_FILTERS.map((entry) => ({ value: entry.id, label: entry.label })),
                  ),
                },
                {
                  key: "standort",
                  label: "Standort",
                  value: site,
                  standard: "",
                  set: setSite,
                  text: (value) => (last ? optionLabel(sites)(value) : undefined),
                },
                {
                  key: "abteilung",
                  label: "Abteilung",
                  value: department,
                  standard: "",
                  set: setDepartment,
                  text: (value) => (last ? optionLabel(departments)(value) : undefined),
                },
                {
                  key: "grund",
                  label: "Zu klären",
                  value: reason,
                  standard: "",
                  set: setReason,
                  text: (value) => `${value} fehlt`,
                },
              ]}
            />
          }
        />
        <div className="detail-body">
          {!failed && !list && <Loading page />}
          {list && list.length === 0 && <EmptyList noun="Arbeitsplätze" onReset={resetFilters} />}
        </div>
        {last && <ReasonNote groups={todoGroups} reason={reason} onClear={() => setReason("")} />}
        {list && list.length > 0 && (
          <div className="list-head asset-list-head">
            <p className="small" role="status">
              {list.length < paged.total ? `${list.length} von ${paged.total}` : paged.total}{" "}
              {paged.total === 1 ? "Arbeitsplatz" : "Arbeitsplätze"}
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
              aria-label="Liste der Arbeitsplätze"
              tabIndex={0}
            >
              <table ref={columnsRef} className="table-cards">
                <caption className="visually-hidden">Arbeitsplätze im IT-Bestand</caption>
                <thead>
                  <tr>
                    {canEdit && (
                      <th scope="col" className="col-pick">
                        <input
                          type="checkbox"
                          className="check"
                          aria-label="Alle angezeigten Arbeitsplätze auswählen"
                          checked={selection.allVisible}
                          onChange={(event) => selection.toggleVisible(event.target.checked)}
                        />
                      </th>
                    )}
                    <SortHeader state={sortGroup} sortKey="arbeitsplatz">
                      Arbeitsplatz
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="ort">
                      Raum
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="stellen">
                      Hier sitzt
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="ausstattung">
                      Geräte
                    </SortHeader>
                  </tr>
                </thead>
                {runs.map((run) => {
                  const open = groupsOpen.isOpen(run.key);
                  return (
                    <tbody key={run.key || "ohne"}>
                      {groupKey && (
                        <GroupHead
                          colSpan={columnCount}
                          title={
                            sortGroup.group === "standort" && run.rows[0]?.site_id ? (
                              <SiteTag site={siteById(last?.sites, run.rows[0].site_id)} />
                            ) : (
                              groupName(run.key)
                            )
                          }
                          meta={noun(counts.get(run.key) ?? run.rows.length)}
                          open={open}
                          onToggle={() => groupsOpen.toggle(run.key)}
                        />
                      )}
                      {open &&
                        run.rows.map((entry) => (
                          <WorkplaceRow
                            key={entry.id}
                            entry={entry}
                            sites={last?.sites}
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
          <SelectionBar
            selection={selection}
            total={paged.total}
            noun={["Arbeitsplatz", "Arbeitsplätze"]}
          >
            <button type="button" className="button button-secondary" onClick={openBulk}>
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
          <BulkDialog<WorkplaceBulk>
            {...bulkActions}
            title={`${noun(selection.count)} bearbeiten`}
            sub="Ein Feld auf einmal."
            dirty={bulkField !== ""}
            body={
              bulkField === "" || (bulkField === "room_id" ? !bulkRoom : bulkKit === "")
                ? null
                : {
                    ids: selection.ids,
                    action: "setzen",
                    field: bulkField,
                    value:
                      bulkField === "room_id" ? String(bulkRoom?.id ?? "") : bulkValueOf(bulkKit),
                  }
            }
            action="{n} ändern"
            verb="geändert"
            onClose={closeBulk}
          >
            <Field label="Feld">
              {(control) => (
                <select
                  {...control}
                  value={bulkField}
                  onChange={(event) => {
                    setBulkField(event.target.value as "" | "room_id" | "kit_id");
                    setBulkRoom(null);
                    setBulkKit("");
                  }}
                >
                  <option value="">bitte wählen</option>
                  <option value="room_id">Raum</option>
                  <option value="kit_id">Vorlage</option>
                </select>
              )}
            </Field>
            {bulkField === "room_id" && (
              <LookupPicker
                kind="room"
                label="Neuer Raum"
                hint="Der Platz im Grundriss entfällt."
                placeholder="Raum, Etage oder Standort …"
                value={bulkRoom}
                onChange={setBulkRoom}
              />
            )}
            {bulkField === "kit_id" && (
              <Field label="Neue Vorlage">
                {(control) => (
                  <select
                    {...control}
                    value={bulkKit}
                    onChange={(event) => setBulkKit(event.target.value)}
                  >
                    <option value="">bitte wählen</option>
                    <option value={BULK_CLEAR}>keine Vorlage</option>
                    {(kits ?? []).map((kit) => (
                      <option key={kit.id} value={String(kit.id)}>
                        {kit.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </BulkDialog>
        )}
      </section>
    </div>
  );
}
