import { EmptyList } from "../../components/EmptyList";
import { BackLink } from "../../components/BackLink";
import { useEffect, useRef, useState } from "react";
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
import { DokuBacklinks } from "../doku/DokuBacklinks";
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
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_MASTER_PATH, INVENTORY_WORKPLACES_PATH } from "../../navigation";
import { navigate, setLeaveGuard } from "../../router";
import { DeviceList, EventPanel } from "./parts";
import { LookupPicker } from "./LookupPicker";
import { PlanView, planSpots } from "./PlanView";
import { LocationPanel, PlaceLine } from "./PlaceInfo";
import {
  applyWorkplaceBulk,
  createWorkplace,
  deleteWorkplace,
  exportWorkplaces,
  previewWorkplaceBulk,
  type WorkplaceBulk,
  equipmentLabel,
  fetchAssignees,
  fetchFloor,
  fetchLocations,
  fetchMasterData,
  fetchWorkplace,
  fetchWorkplaces,
  INVENTORY_EDITOR_ROLE,
  positionPath,
  roomItem,
  spotInRoom,
  updateWorkplace,
  WORKPLACE_FILTERS,
  WORKPLACE_TABS,
  workplaceInput,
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
  type WorkplaceNew,
  type WorkplaceSummary,
  type WorkplaceTab,
} from "./api";
import { MoreButton, useDebounced, usePagedList } from "./paged";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { WorkplacePoolPositions } from "./PoolPanel";

interface Choices {
  assignees: Assignees;
  locations: Locations;
  kits: Kit[];
  purposes: Purpose[];
  departments: Department[];
}

function loadChoices(): Promise<Choices> {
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
function typeLabel(entry: Pick<WorkplaceSummary, "pool" | "shared">): string {
  return entry.pool
    ? "Pool-Arbeitsplatz"
    : entry.shared
      ? "Geteilter Arbeitsplatz"
      : "Einzelarbeitsplatz";
}

function equipmentPill(entry: Pick<WorkplaceSummary, "complete" | "missing">) {
  const cls = entry.complete === null ? "pill-neutral" : entry.complete ? "pill-ok" : "pill-todo";
  return <span className={`pill ${cls}`}>{equipmentLabel(entry)}</span>;
}

/** Formular für einen Arbeitsplatz; beim Anlegen und Bearbeiten gleich. */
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
    return floorId === null ? null : <p role="status">Grundriss wird geladen …</p>;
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

function WorkplaceForm({
  choices,
  title,
  sub,
  notice = null,
  initial,
  creating = false,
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
        creating ? (
          <CreateActions
            label="Arbeitsplatz anlegen"
            nextLabel="Anlegen und nächsten eintragen"
            busy={busy}
            onNext={() => submit(true)}
          />
        ) : (
          <button type="submit" className="button button-primary" disabled={busy}>
            Änderungen speichern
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

const EMPTY_WORKPLACE: WorkplaceInput = {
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
type WorkplaceGroup = "keine" | "typ" | "standort" | "vorlage";

const WORKPLACE_SORTS: SortOption<WorkplaceSort>[] = [
  { key: "arbeitsplatz", label: "Arbeitsplatz", up: "aufsteigend", down: "absteigend" },
  { key: "typ", label: "Typ", up: "A bis Z", down: "Z bis A" },
  { key: "ort", label: "Ort", up: "A bis Z", down: "Z bis A" },
  { key: "stellen", label: "Stellen", up: "aufsteigend", down: "absteigend" },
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
  { key: "vorlage", label: "nach Vorlage" },
];
const WORKPLACE_GROUP_OF: Record<
  Exclude<WorkplaceGroup, "keine">,
  (row: WorkplaceSummary) => string
> = {
  typ: (row) => (row.pool ? "Pool" : row.shared ? "geteilt" : "einzeln"),
  standort: (row) => row.site ?? "",
  vorlage: (row) => row.kit ?? "",
};
const WORKPLACE_GROUP_EMPTY: Record<Exclude<WorkplaceGroup, "keine">, string> = {
  typ: "",
  standort: "ohne Standort",
  vorlage: "ohne Vorlage",
};
const TYPE_NAMES: Record<string, string> = {
  Pool: "Pool-Arbeitsplätze",
  geteilt: "Geteilte Arbeitsplätze",
  einzeln: "Einzelarbeitsplätze",
};

export function WorkplacesPage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [filter, setFilter] = useState<WorkplaceFilter>("alle");
  const [query, setQuery] = useState("");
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
  const columns = useColumnResize(columnsRef, "bestand-arbeitsplaetze");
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
  const paged = usePagedList<WorkplaceSummary, { ids: number[]; groups: GroupCount[] }>(
    `${filter}|${search}|${view.sort}|${view.group}`,
    round,
    (offset, limit) =>
      fetchWorkplaces(filter, search, offset, limit, view).then((result) => ({
        items: result.items,
        total: result.total,
        extra: { ids: result.ids ?? [], groups: result.groups ?? [] },
      })),
    "Die Arbeitsplätze konnten nicht geladen werden.",
  );
  const list = paged.items;
  const failed = paged.error;
  const shownIds = (list ?? []).map((entry) => entry.id);
  const selection = useSelection(shownIds, paged.extra?.ids ?? shownIds);
  const noun = (count: number) => (count === 1 ? "1 Arbeitsplatz" : `${count} Arbeitsplätze`);
  const filterExport = { filter, q: search, sort: view.sort, group: view.group };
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
  const columnCount = canEdit ? 6 : 5;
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
    query !== "" || filter !== "alle" || sortGroup.changed
      ? () => {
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
            Ein Einzelarbeitsplatz gehört zu genau einer Stelle, ein geteilter Arbeitsplatz zu
            mehreren, ein Pool-Arbeitsplatz absichtlich keiner.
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
      <section className="panel" aria-labelledby="plaetze-liste">
        <div className="panel-head">
          <h2 id="plaetze-liste">Alle Arbeitsplätze</h2>
        </div>
        <FilterBar
          plain
          search={{
            label: "Suchen",
            value: query,
            placeholder: "Nummer, Raum, Stelle …",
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
            onChange: setFilter,
            options: WORKPLACE_FILTERS.map((entry) => ({ value: entry.id, label: entry.label })),
          }}
          onReset={resetFilters}
          extra={<SortGroupFields state={sortGroup} />}
        />
        <div className="detail-body">
          {!failed && !list && <p role="status">Wird geladen …</p>}
          {list && list.length === 0 && <EmptyList noun="Arbeitsplätze" onReset={resetFilters} />}
        </div>
        {list && list.length > 0 && (
          <div className="list-head">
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
                    <SortHeader state={sortGroup} sortKey="typ">
                      Typ
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="ort">
                      Ort
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="stellen">
                      Stellen
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="ausstattung">
                      Ausstattung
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
                          title={groupName(run.key)}
                          meta={noun(counts.get(run.key) ?? run.rows.length)}
                          open={open}
                          onToggle={() => groupsOpen.toggle(run.key)}
                        />
                      )}
                      {open &&
                        run.rows.map((entry) => (
                          <tr key={entry.id} {...rowLink({ href: workplacePath(entry.id) })}>
                            {canEdit && (
                              <td className="col-pick">
                                <input
                                  type="checkbox"
                                  className="check"
                                  aria-label={`${workplaceName(entry)} auswählen`}
                                  checked={selection.has(entry.id)}
                                  onChange={(event) =>
                                    selection.toggle(entry.id, event.target.checked)
                                  }
                                />
                              </td>
                            )}
                            <th scope="row">
                              <Link to={workplacePath(entry.id)}>{workplaceName(entry)}</Link>
                            </th>
                            <td data-label="Typ">
                              {workplaceKind(entry)}
                              {entry.pool && entry.purpose && (
                                <span className="small"> · {entry.purpose}</span>
                              )}
                            </td>
                            <td data-label="Ort">{entry.place ?? "–"}</td>
                            <td data-label="Stellen">
                              {entry.pool
                                ? (entry.department ?? "–")
                                : entry.positions.length === 0
                                  ? "frei"
                                  : entry.positions
                                      .map((position) => position.person_name || position.name)
                                      .join(", ")}
                            </td>
                            <td data-label="Ausstattung">{equipmentPill(entry)}</td>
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

function Overview({
  workplace,
  canEdit,
  onChange,
}: {
  workplace: Workplace;
  canEdit: boolean;
  onChange: (next: Workplace) => void;
}) {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const hasHardware = workplace.hardware_list.length > 0;

  const edit = () => {
    setError(null);
    setStatus(null);
    loadChoices().then(setChoices, (problem: unknown) =>
      setError(errorText(problem, "Die Auswahllisten konnten nicht geladen werden.")),
    );
  };

  return (
    <section className="panel" aria-labelledby="platz-daten">
      <div className="panel-head">
        <h2 id="platz-daten">Übersicht</h2>
        {canEdit && (
          <div className="project-actions">
            <button type="button" className="button button-secondary" onClick={edit}>
              Bearbeiten
            </button>
            <ConfirmButton
              className="button button-secondary"
              disabled={hasHardware}
              title={hasHardware ? "Am Arbeitsplatz hängt noch Hardware" : undefined}
              confirm={{
                title: `Arbeitsplatz ${workplaceName(workplace)} löschen?`,
                text: "Der Arbeitsplatz wird mit seiner Zuordnung zu Stellen gelöscht.",
                action: "Arbeitsplatz löschen",
                danger: true,
              }}
              onConfirm={() =>
                deleteWorkplace(workplace.id).then(
                  () => navigate(INVENTORY_WORKPLACES_PATH),
                  (problem: unknown) =>
                    setError(errorText(problem, "Der Arbeitsplatz konnte nicht gelöscht werden.")),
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
      {choices && (
        <WorkplaceForm
          title={`Arbeitsplatz ${workplaceName(workplace)} bearbeiten`}
          choices={choices}
          initial={workplaceInput(workplace)}
          save={(body) => updateWorkplace(workplace.id, body)}
          onSaved={(next) => {
            onChange(next);
            setChoices(null);
            setStatus(`Arbeitsplatz ${workplaceName(next)} ist gespeichert.`);
          }}
          onCancel={() => setChoices(null)}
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
            <dt>Typ</dt>
            <dd>{typeLabel(workplace)}</dd>
          </div>
          {workplace.pool && (
            <>
              <div>
                <dt>Zweck</dt>
                <dd>{workplace.purpose ?? "–"}</dd>
              </div>
              <div>
                <dt>Verantwortliche Abteilung</dt>
                <dd>{workplace.department ?? "keine"}</dd>
              </div>
            </>
          )}
          <div>
            <dt>Ort</dt>
            <dd>{workplace.place ?? "–"}</dd>
          </div>
          <div>
            <dt>Ausstattung</dt>
            <dd>
              {workplace.kit ?? "keine Vorlage"} {equipmentPill(workplace)}
            </dd>
          </div>
          {workplace.note && (
            <div>
              <dt>Notiz</dt>
              <dd>{workplace.note}</dd>
            </div>
          )}
        </dl>
        <h3 className="sub-head">Stellen ({workplace.positions.length})</h3>
        {workplace.pool ? (
          <p className="empty">Pool-Arbeitsplatz, absichtlich ohne feste Stelle.</p>
        ) : workplace.positions.length === 0 ? (
          <p className="empty">Frei, keine Stelle zugeordnet.</p>
        ) : (
          <ul className="link-list">
            {workplace.positions.map((entry) => (
              <li key={entry.id}>
                <Link to={positionPath(entry.id)}>
                  {entry.number} {entry.name}
                </Link>
                <span className="small">{entry.person_name || "unbesetzt"}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function EquipmentPanel({ workplace }: { workplace: Workplace }) {
  const check = workplace.equipment;
  return (
    <section className="panel" aria-labelledby="platz-ausstattung">
      <div className="panel-head">
        <h2 id="platz-ausstattung">Ausstattung</h2>
        {check && <span className="small">Vorlage {check.kit}</span>}
      </div>
      <div className="detail-body">
        {!check ? (
          <p className="empty">
            Keine Vorlage gewählt. Vorlagen pflegst du unter Stammdaten › Ausstattung; wählen kannst
            du sie in der Übersicht unter „Bearbeiten“.
          </p>
        ) : (
          <>
            <p className={check.complete ? "hint-box" : "hint-box hint-warn"}>
              {check.complete
                ? "Alles da, was die Vorlage verlangt."
                : `Es fehlt noch etwas: ${equipmentLabel(check)}.`}
            </p>
            <ul className="equip-list">
              {check.rows.map((row, index) => {
                const ok = row.have >= row.need;
                return (
                  <li key={`${row.label}-${index}`}>
                    <span className={ok ? "pill pill-ok" : "pill pill-todo"}>
                      {row.have} von {row.need}
                    </span>
                    <span>
                      <strong>{row.label}</strong>
                      <span className="small">
                        {" "}
                        · passend: {row.kinds.join(", ")}
                        {row.devices.length > 0 ? ` · vorhanden: ${row.devices.join(", ")}` : ""}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="small">
              Gezählt wird Hardware am Arbeitsplatz und Hardware der Stellen, die ihn nutzen. Jedes
              Gerät zählt nur einmal.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

/** IT-Bestand › Arbeitsplätze › Arbeitsplatz. */
export function WorkplaceDetailPage({
  workplaceId,
  tab,
  roles,
}: {
  workplaceId: number;
  tab: WorkplaceTab;
  roles: readonly string[];
}) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [workplace, setWorkplace] = useState<Workplace | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchWorkplace(workplaceId).then(
      (result) => active && setWorkplace(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Der Arbeitsplatz konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [workplaceId]);

  return (
    <div className="page page-wide">
      <BackLink to={INVENTORY_WORKPLACES_PATH}>Alle Arbeitsplätze</BackLink>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !workplace && <p role="status">Wird geladen …</p>}
      {workplace && (
        <>
          <header className="page-head">
            <p className="module-label">Arbeitsplatz</p>
            <h1>{workplaceName(workplace)}</h1>
            <p className="page-sub">
              {workplace.pool ? "Pool" : workplace.shared ? "Geteilt" : "Einzeln"}{" "}
              {equipmentPill(workplace)}
            </p>
            <PlaceLine
              kind="arbeitsplatz"
              id={workplace.id}
              reload={(workplace.room_id ?? 0) * 1000 + (workplace.spot_x ?? -1)}
            />
          </header>
          <nav className="project-tabs" aria-label="Bereiche des Arbeitsplatzes">
            {WORKPLACE_TABS.map((entry) => (
              <Link
                key={entry.id}
                to={workplacePath(workplace.id, entry.id)}
                className={entry.id === tab ? "project-tab project-tab-on" : "project-tab"}
                aria-current={entry.id === tab ? "page" : undefined}
              >
                {entry.label}
              </Link>
            ))}
          </nav>
          {tab === "uebersicht" && (
            <>
              <Overview workplace={workplace} canEdit={canEdit} onChange={setWorkplace} />
              {workplace.pool && (
                <WorkplacePoolPositions
                  department={workplace.department}
                  positions={workplace.pool_positions ?? []}
                />
              )}
              <DokuBacklinks kind="arbeitsplatz" id={workplace.id} />
            </>
          )}
          {tab === "ausstattung" && <EquipmentPanel workplace={workplace} />}
          {tab === "hardware" && (
            <section className="panel" aria-labelledby="platz-hardware">
              <div className="panel-head">
                <h2 id="platz-hardware">
                  Hardware am Arbeitsplatz ({workplace.hardware_list.length})
                </h2>
              </div>
              <div className="detail-body">
                <DeviceList
                  devices={workplace.hardware_list}
                  empty="Keine Hardware direkt am Arbeitsplatz. Ein Gerät ordnest du beim Gerät unter „Bearbeiten“ zu."
                />
              </div>
            </section>
          )}
          {tab === "standort" && (
            <LocationPanel
              id="platz-standort"
              kind="arbeitsplatz"
              objectId={workplace.id}
              emptyText="Diesem Arbeitsplatz ist kein Raum zugeordnet. Den Raum wählst du unter „Übersicht“ bei „Bearbeiten“."
              workplace={workplace}
              canEdit={canEdit}
              onWorkplaceChange={setWorkplace}
            />
          )}
          {tab === "verlauf" && <EventPanel id="platz-verlauf" events={workplace.events} />}
        </>
      )}
    </div>
  );
}
