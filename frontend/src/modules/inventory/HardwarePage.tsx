import { EmptyList } from "../../components/EmptyList";
import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { BULK_QUEUED, BulkSummary, SelectionBar, useSelection } from "../../components/Bulk";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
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
import { FilterBar } from "../../components/FilterBar";
import { Link } from "../../components/Link";
import { INVENTORY_MASTER_PATH } from "../../navigation";
import { navigate } from "../../router";
import {
  applyHardwareBulk,
  createHardware,
  exportHardware,
  fetchHardwareList,
  fetchMasterData,
  formatDay,
  hardwarePath,
  INVENTORY_EDITOR_ROLE,
  modelLabel,
  previewHardwareBulk,
  SOURCE_LABELS,
  today,
  WHEREABOUTS_LABELS,
  type HardwareBulk,
  type HardwareBulkField,
  type HardwareList,
  type HardwareSummary,
  type LookupItem,
  type ListState,
  type MasterData,
  type WarrantyFilter,
  type Whereabouts,
} from "./api";
import { WarrantyPill } from "./Warranty";
import { LookupPicker } from "./LookupPicker";
import { MoreButton, useDebounced, usePagedList } from "./paged";
import { Icon } from "../../components/Icon";

type HardwareSort =
  | "geraet"
  | "art"
  | "modell"
  | "seriennummer"
  | "inventurnummer"
  | "standort"
  | "herkunft"
  | "angelegt"
  | "garantie";
type HardwareGroup = "keine" | "art" | "hersteller" | "standort" | "herkunft";

const HARDWARE_SORTS: SortOption<HardwareSort>[] = [
  { key: "geraet", label: "Gerät", up: "A bis Z", down: "Z bis A" },
  { key: "art", label: "Art", up: "A bis Z", down: "Z bis A" },
  { key: "modell", label: "Hersteller und Modell", up: "A bis Z", down: "Z bis A" },
  { key: "seriennummer", label: "Seriennummer", up: "aufsteigend", down: "absteigend" },
  { key: "inventurnummer", label: "Inventurnummer", up: "aufsteigend", down: "absteigend" },
  { key: "standort", label: "Standort", up: "A bis Z", down: "Z bis A" },
  { key: "herkunft", label: "Herkunft", up: "A bis Z", down: "Z bis A" },
  { key: "angelegt", label: "Erfasst", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "garantie", label: "Garantie bis", up: "früheste zuerst", down: "späteste zuerst" },
];

const WARRANTY_FILTERS: { value: WarrantyFilter; label: string }[] = [
  { value: "", label: "Alle" },
  { value: "bald", label: "endet in 90 Tagen" },
  { value: "laeuft", label: "läuft" },
  { value: "abgelaufen", label: "abgelaufen" },
  { value: "keine", label: "keine Daten bei Lenovo" },
];
const HARDWARE_GROUPS: GroupOption<HardwareGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "hersteller", label: "nach Hersteller" },
  { key: "standort", label: "nach Standort" },
  { key: "herkunft", label: "nach Herkunft" },
];
const HARDWARE_GROUP_OF: Record<
  Exclude<HardwareGroup, "keine">,
  (row: HardwareSummary) => string
> = {
  art: (row) => row.kind,
  hersteller: (row) => row.maker ?? "",
  standort: (row) => row.place ?? "",
  herkunft: (row) => row.source,
};
const HARDWARE_GROUP_EMPTY: Record<Exclude<HardwareGroup, "keine">, string> = {
  art: "ohne Art",
  hersteller: "ohne Hersteller",
  standort: "ohne Standort",
  herkunft: "",
};

const STATES: { id: ListState; label: string }[] = [
  { id: "aktiv", label: "Im Bestand" },
  { id: "ausgemustert", label: "Ausgemustert" },
  { id: "alle", label: "Alle" },
];

export interface DeviceFields {
  kindId: string;
  modelId: string;
  name: string;
  serial: string;
  hostname: string;
  note: string;
  /** Anschaffungsdatum JJJJ-MM-TT, leer = unbekannt */
  purchasedOn: string;
  room: LookupItem | null;
  /** Zuordnung: an eine Stelle, an einen Arbeitsplatz oder an niemanden */
  holderKind: HolderKind;
  holder: LookupItem | null;
}

export type HolderKind = "" | "stelle" | "arbeitsplatz";

const HOLDER_KINDS: { value: HolderKind; label: string }[] = [
  { value: "", label: "Niemandem" },
  { value: "stelle", label: "Stelle" },
  { value: "arbeitsplatz", label: "Arbeitsplatz" },
];

/** Leere Felder für ein neues Gerät. */
export const EMPTY_DEVICE: DeviceFields = {
  kindId: "",
  modelId: "",
  name: "",
  serial: "",
  hostname: "",
  note: "",
  purchasedOn: "",
  room: null,
  holderKind: "",
  holder: null,
};

/** Felder eines Geräts; beim Anlegen und Bearbeiten gleich. */
export function DeviceFormFields({
  master,
  value,
  onChange,
  fromNinja = false,
  problems = [],
}: {
  master: MasterData;
  /** Hostname und Seriennummer kommen aus NinjaOne und sind dann nur lesbar. */
  fromNinja?: boolean;
  value: DeviceFields;
  onChange: (next: DeviceFields) => void;
  /** Fehlende oder falsche Angaben nach dem Absenden (`deviceProblems`) */
  problems?: readonly Problem[];
}) {
  const set = (patch: Partial<DeviceFields>) => onChange({ ...value, ...patch });
  const models = master.makers.flatMap((maker) =>
    maker.models.map((model) => ({
      id: model.id,
      label: `${maker.name} ${model.name}`,
      detail: maker.name,
    })),
  );
  return (
    <div className="form-grid">
      <Field
        label="Bezeichnung"
        id="geraet-name"
        required
        error={problemFor(problems, "geraet-name")}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            value={value.name}
            maxLength={160}
            autoComplete="off"
            onChange={(event) => set({ name: event.target.value })}
          />
        )}
      </Field>
      <ListChoice
        label="Art"
        id="geraet-art"
        required
        unit="Arten"
        placeholder="Art des Geräts …"
        options={master.kinds.map((kind) => ({ id: kind.id, label: kind.name }))}
        value={value.kindId}
        onChange={(kindId) => set({ kindId })}
        error={problemFor(problems, "geraet-art")}
      />
      <ListChoice
        label="Hersteller und Modell"
        none="Kein Modell"
        unit="Modelle"
        placeholder="Hersteller oder Modell …"
        hint="freiwillig"
        options={models}
        value={value.modelId}
        onChange={(modelId) => set({ modelId })}
      />
      <Field label="Seriennummer" hint={fromNinja ? "Kommt aus NinjaOne." : undefined}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={value.serial}
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            readOnly={fromNinja}
            onChange={(event) => set({ serial: event.target.value })}
          />
        )}
      </Field>
      <Field label="Hostname" hint={fromNinja ? "Kommt aus NinjaOne." : "freiwillig"}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={value.hostname}
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            readOnly={fromNinja}
            onChange={(event) => set({ hostname: event.target.value })}
          />
        )}
      </Field>
      <Field
        label="Angeschafft am"
        id="geraet-angeschafft"
        hint="freiwillig"
        error={problemFor(problems, "geraet-angeschafft")}
      >
        {(control) => (
          <input
            {...control}
            type="date"
            value={value.purchasedOn}
            min="1990-01-01"
            max={today()}
            onChange={(event) => set({ purchasedOn: event.target.value })}
          />
        )}
      </Field>
      <Field label="Notiz" hint="freiwillig" wide>
        {(control) => (
          <input
            {...control}
            type="text"
            value={value.note}
            maxLength={500}
            onChange={(event) => set({ note: event.target.value })}
          />
        )}
      </Field>
      <div className="field-wide">
        <LookupPicker
          kind="room"
          label="Raum"
          hint="freiwillig"
          placeholder="Raum, Etage oder Standort …"
          value={value.room}
          onChange={(room) => set({ room })}
        />
      </div>
      <Segmented
        label="Zugeordnet zu"
        wide
        value={value.holderKind}
        options={HOLDER_KINDS}
        onChange={(holderKind) =>
          holderKind !== value.holderKind && set({ holderKind, holder: null })
        }
      />
      {value.holderKind !== "" && (
        <div className="field-wide">
          <LookupPicker
            kind={value.holderKind === "stelle" ? "position" : "workplace"}
            label={value.holderKind === "stelle" ? "Stelle" : "Arbeitsplatz"}
            id="geraet-zuordnung"
            required
            placeholder={
              value.holderKind === "stelle" ? "Nummer, Name oder Person …" : "Nummer oder Raum …"
            }
            value={value.holder}
            onChange={(holder) => set({ holder })}
            error={problemFor(problems, "geraet-zuordnung")}
          />
        </div>
      )}
    </div>
  );
}

/** Prüft die Felder; liefert die fehlenden oder falschen Angaben (leer: alles in Ordnung). */
export function deviceProblems(value: DeviceFields): Problem[] {
  const problems: Problem[] = [];
  if (!value.name.trim()) {
    problems.push({ id: "geraet-name", label: "Bezeichnung", text: "Trag eine Bezeichnung ein." });
  }
  if (!value.kindId) {
    problems.push({ id: "geraet-art", label: "Art", text: "Wähle die Art." });
  }
  if (value.purchasedOn && (value.purchasedOn < "1990-01-01" || value.purchasedOn > today())) {
    problems.push({
      id: "geraet-angeschafft",
      label: "Angeschafft am",
      text: "Das Datum liegt nicht in einem sinnvollen Bereich.",
    });
  }
  if (value.holderKind !== "" && !value.holder) {
    problems.push(
      value.holderKind === "stelle"
        ? { id: "geraet-zuordnung", label: "Stelle", text: "Wähle die Stelle oder „Niemandem“." }
        : {
            id: "geraet-zuordnung",
            label: "Arbeitsplatz",
            text: "Wähle den Arbeitsplatz oder „Niemandem“.",
          },
    );
  }
  return problems;
}

export function deviceInput(value: DeviceFields) {
  return {
    kind_id: Number(value.kindId),
    model_id: value.modelId ? Number(value.modelId) : null,
    name: value.name.trim(),
    serial: value.serial.trim(),
    hostname: value.hostname.trim(),
    note: value.note.trim(),
    purchased_on: value.purchasedOn || null,
    room_id: value.room ? value.room.id : null,
    position_id: value.holderKind === "stelle" && value.holder ? value.holder.id : null,
    workplace_id: value.holderKind === "arbeitsplatz" && value.holder ? value.holder.id : null,
  };
}

/** Neues Gerät von Hand; mit Inventurnummer erst nach einer Rückfrage. */
function NewDeviceForm({ master, onCancel }: { master: MasterData; onCancel: () => void }) {
  const [fields, setFields] = useState<DeviceFields>(EMPTY_DEVICE);
  const [inventoryNo, setInventoryNo] = useState("");
  const [ask, dialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const problems = tried ? deviceProblems(fields) : [];

  const save = () => {
    setBusy(true);
    setError(null);
    return createHardware({ ...deviceInput(fields), inventory_no: inventoryNo.trim() || null })
      .then((device) => navigate(hardwarePath(device.id)))
      .catch((problem: unknown) => {
        setError(errorText(problem, "Das Gerät konnte nicht angelegt werden."));
        setBusy(false);
      });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (deviceProblems(fields).length > 0) {
      return;
    }
    if (inventoryNo.trim()) {
      setError(null);
      ask(
        {
          title: `Inventurnummer ${inventoryNo.trim()} eintragen?`,
          text: "Bitte vergleiche sie mit dem Aufkleber am Gerät. Später lässt sie sich nur mit Bestätigung ändern.",
          action: "Gerät anlegen",
        },
        save,
      );
      return;
    }
    save();
  };

  return (
    <section className="panel" aria-labelledby="geraet-neu-titel">
      <div className="panel-head">
        <h2 id="geraet-neu-titel">Gerät erfassen</h2>
      </div>
      <form className="detail-body settings-form" onSubmit={onSubmit} noValidate>
        <RequiredNote />
        <ErrorSummary problems={problems} />
        <DeviceFormFields master={master} value={fields} onChange={setFields} problems={problems} />
        <Field label="Inventurnummer" hint="freiwillig; vergleiche sie mit dem Aufkleber am Gerät">
          {(control) => (
            <input
              {...control}
              type="text"
              value={inventoryNo}
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              onChange={(event) => setInventoryNo(event.target.value)}
            />
          )}
        </Field>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Gerät anlegen
          </button>
          <button type="button" className="button button-secondary" onClick={onCancel}>
            Abbrechen
          </button>
        </div>
        {dialog}
      </form>
    </section>
  );
}

/** IT-Bestand › Hardware: alle Geräte mit Suche und Filtern. */
export function HardwarePage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [state, setState] = useState<ListState>("aktiv");
  const [master, setMaster] = useState<MasterData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kindId, setKindId] = useState<number | null>(null);
  const [warranty, setWarranty] = useState<WarrantyFilter>("");
  const [creating, setCreating] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  // Mehrfachbearbeitung: offenes Feld („bearbeiten“ oder „ausmustern“) und Eingaben
  const [bulkPanel, setBulkPanel] = useState<"" | "bearbeiten" | "ausmustern">("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkField, setBulkField] = useState<HardwareBulkField | "">("");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkRoom, setBulkRoom] = useState<LookupItem | null>(null);
  const [retireReason, setRetireReason] = useState("");
  const [retireWhere, setRetireWhere] = useState<Whereabouts | "">("");
  const [retireDay, setRetireDay] = useState(today());
  const [retireWiped, setRetireWiped] = useState(false);
  const [retireNote, setRetireNote] = useState("");

  useEffect(() => {
    let active = true;
    fetchMasterData().then(
      (result) => active && setMaster(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Stammdaten konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const search = useDebounced(query);
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "bestand-hardware");
  const sortGroup = useSortGroup<HardwareSort, HardwareGroup>({
    storageKey: "werkbank-bestand-hardware-ansicht",
    sorts: HARDWARE_SORTS,
    groups: HARDWARE_GROUPS,
    sort: { key: "geraet", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const view = listView(sortGroup);
  const paged = usePagedList<
    HardwareSummary,
    { kinds: HardwareList["kinds"]; ids: HardwareList["ids"]; groups: GroupCount[] }
  >(
    `${state}|${kindId ?? ""}|${warranty}|${search}|${view.sort}|${view.group}`,
    round,
    (offset, limit) =>
      fetchHardwareList(state, search, kindId, offset, limit, view, warranty).then((result) => ({
        items: result.items,
        total: result.total,
        extra: { kinds: result.kinds, ids: result.ids, groups: result.groups ?? [] },
      })),
    "Die Hardware konnte nicht geladen werden.",
  );
  const shown = paged.items;
  const kindsInList = paged.extra?.kinds ?? [];
  const listFailed = paged.error;
  const shownIds = (shown ?? []).map((device) => device.id);
  const selection = useSelection(shownIds, paged.extra?.ids ?? shownIds);
  const noun = (count: number) => (count === 1 ? "1 Gerät" : `${count} Geräte`);
  const groupKey = sortGroup.group === "keine" ? null : HARDWARE_GROUP_OF[sortGroup.group];
  const groupCounts = new Map((paged.extra?.groups ?? []).map((group) => [group.key, group.count]));
  const groupName = (key: string) => {
    if (sortGroup.group === "keine") {
      return "";
    }
    if (sortGroup.group === "herkunft") {
      return SOURCE_LABELS[key] ?? key;
    }
    return key || HARDWARE_GROUP_EMPTY[sortGroup.group];
  };
  const models = (master?.makers ?? []).flatMap((maker) =>
    maker.models.map((model) => ({ id: model.id, label: `${maker.name} ${model.name}` })),
  );

  const exportRows = (ids: number[] | null) =>
    exportHardware(
      ids
        ? { ids }
        : { state, q: search, kind: kindId, sort: view.sort, group: view.group, warranty },
    ).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );

  // Mehrfachaktion: erst die Vorschau vom Server, dann der Dialog mit Zusammenfassung
  const runBulk = (body: HardwareBulk, title: string, action: string) => {
    setBulkBusy(true);
    previewHardwareBulk(body)
      .then((preview) => {
        ask(
          {
            title,
            action:
              preview.affected === 0 ? "Schließen" : action.replace("{n}", noun(preview.affected)),
            text: (
              <>
                <BulkSummary preview={preview} />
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
              : applyHardwareBulk(body).then(
                  (done) => {
                    selection.clear();
                    setBulkPanel("");
                    if (done.queued) {
                      setMessage({ kind: "status", text: `${noun(done.affected)} ${BULK_QUEUED}` });
                      return;
                    }
                    const skipped = done.skipped > 0 ? `, ${done.skipped} übersprungen` : "";
                    setMessage({
                      kind: "status",
                      text: `${noun(done.affected)} ${
                        body.action === "ausmustern" ? "ausgemustert" : "geändert"
                      }${skipped}.`,
                    });
                    setRound((current) => current + 1);
                  },
                  (problem: unknown) =>
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Die Geräte ließen sich nicht ändern."),
                    }),
                ),
        );
      })
      .catch((problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Die Vorschau ist fehlgeschlagen.") }),
      )
      .finally(() => setBulkBusy(false));
  };
  const bulkReady = bulkField !== "" && (bulkField !== "kind_id" || bulkValue !== "") && !bulkBusy;
  const retireReady = retireReason !== "" && retireWhere !== "" && retireDay !== "" && !bulkBusy;

  const resetFilters =
    query !== "" || state !== "aktiv" || kindId !== null || warranty !== "" || sortGroup.changed
      ? () => {
          setQuery("");
          setState("aktiv");
          setKindId(null);
          setWarranty("");
          sortGroup.reset();
        }
      : undefined;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Hardware</h1>
          <p className="page-sub">
            Alle Geräte mit Inventurnummer, Seriennummer und Verlauf. Ausgemusterte Geräte bleiben
            mit ihrem Verlauf erhalten.
          </p>
        </div>
        {canEdit && !creating && master && (
          <button
            type="button"
            className="button button-primary"
            aria-expanded={creating}
            onClick={() => setCreating(true)}
          >
            Gerät erfassen
          </button>
        )}
      </header>

      {canEdit && creating && master && master.kinds.length === 0 && (
        <p className="hint-box hint-warn">
          Lege zuerst unter <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> mindestens eine
          Hardware-Art an.
        </p>
      )}
      {canEdit && creating && master && master.kinds.length > 0 && (
        <NewDeviceForm master={master} onCancel={() => setCreating(false)} />
      )}

      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {confirmDialog}

      <section className="panel" aria-labelledby="hardware-liste">
        <div className="panel-head">
          <h2 id="hardware-liste">Geräte</h2>
        </div>
        <FilterBar<ListState>
          plain
          search={{
            label: "Suchen",
            value: query,
            placeholder: "Bezeichnung, Seriennummer, Inventurnummer …",
            onChange: setQuery,
            hits: (shown ?? []).map((device) => ({
              key: device.id,
              title: device.name,
              extra: [device.kind, device.place].filter(Boolean).join(" · "),
              meta: device.inventory_no ?? device.serial ?? undefined,
              href: hardwarePath(device.id),
            })),
            total: paged.total,
          }}
          status={{
            label: "Status",
            value: state,
            onChange: setState,
            options: STATES.map((entry) => ({ value: entry.id, label: entry.label })),
          }}
          moreActive={(kindId === null ? 0 : 1) + (warranty === "" ? 0 : 1)}
          onReset={resetFilters}
          extra={<SortGroupFields state={sortGroup} />}
          more={
            <>
              <label className="filter-field">
                Garantie
                <select
                  value={warranty}
                  onChange={(event) => setWarranty(event.target.value as WarrantyFilter)}
                >
                  {WARRANTY_FILTERS.map((entry) => (
                    <option key={entry.value || "alle"} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="filter-field">
                Nach Art filtern
                <select
                  value={kindId === null ? "" : String(kindId)}
                  onChange={(event) =>
                    setKindId(event.target.value ? Number(event.target.value) : null)
                  }
                >
                  <option value="">Alle Arten</option>
                  {kindsInList.map((kind) => (
                    <option key={kind.id} value={String(kind.id)}>
                      {kind.name}
                    </option>
                  ))}
                </select>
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
          {!listFailed && !shown && <p role="status">Wird geladen …</p>}
          {shown && shown.length === 0 && (
            <EmptyList
              noun="Geräte"
              emptyText={state === "aktiv" ? "Noch keine Geräte im Bestand." : undefined}
              onReset={resetFilters}
            />
          )}
        </div>
        {shown && shown.length > 0 && (
          <div className="list-head">
            <p className="small" role="status">
              {shown.length < paged.total ? `${shown.length} von ${paged.total}` : paged.total}{" "}
              {paged.total === 1 ? "Gerät" : "Geräte"}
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
                onClick={() => void exportRows(null)}
              >
                Excel-Export
              </button>
            </span>
          </div>
        )}
        {shown && shown.length > 0 && (
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Geräte"
            tabIndex={0}
          >
            <table ref={columnsRef} className="table-cards table-adapt" role="table">
              <caption className="visually-hidden">Geräte im IT-Bestand</caption>
              <thead role="rowgroup">
                <tr role="row">
                  {canEdit && (
                    <th scope="col" role="columnheader" className="col-pick">
                      <input
                        type="checkbox"
                        className="check"
                        aria-label="Alle angezeigten Geräte auswählen"
                        checked={selection.allVisible}
                        onChange={(event) => selection.toggleVisible(event.target.checked)}
                      />
                    </th>
                  )}
                  <SortHeader state={sortGroup} sortKey="geraet">
                    Gerät
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="art" className="col-wide">
                    Art
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="modell">
                    Hersteller und Modell
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="seriennummer">
                    Seriennummer
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="inventurnummer">
                    Inventurnummer
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="standort">
                    Standort
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="herkunft" className="col-wide">
                    Herkunft
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="garantie" className="col-wide">
                    Garantie bis
                  </SortHeader>
                </tr>
              </thead>
              {groupRuns(shown, groupKey).map((run) => {
                const open = groupsOpen.isOpen(run.key);
                return (
                  <tbody role="rowgroup" key={run.key || "ohne"}>
                    {groupKey && (
                      <GroupHead
                        colSpan={canEdit ? 9 : 8}
                        title={groupName(run.key)}
                        meta={noun(groupCounts.get(run.key) ?? run.rows.length)}
                        open={open}
                        onToggle={() => groupsOpen.toggle(run.key)}
                      />
                    )}
                    {open &&
                      run.rows.map((device) => (
                        <tr
                          key={device.id}
                          role="row"
                          {...rowLink({ href: hardwarePath(device.id) })}
                        >
                          {canEdit && (
                            <td role="cell" className="col-pick">
                              <input
                                type="checkbox"
                                className="check"
                                aria-label={`${device.name} auswählen`}
                                checked={selection.has(device.id)}
                                onChange={(event) =>
                                  selection.toggle(device.id, event.target.checked)
                                }
                              />
                            </td>
                          )}
                          <th scope="row" role="rowheader">
                            <Link to={hardwarePath(device.id)}>{device.name}</Link>
                            {device.hostname && (
                              <span className="small tenant-part mono">{device.hostname}</span>
                            )}
                            {device.status === "ausgemustert" && (
                              <span className="pill pill-neutral">ausgemustert</span>
                            )}
                            {/* Bei mittlerer Breite rücken Art, Herkunft und Garantie hierher */}
                            <span className="when-narrow small cell-sub">
                              {device.kind} · {SOURCE_LABELS[device.source] ?? device.source}
                              {device.warranty_end &&
                                ` · Garantie bis ${formatDay(device.warranty_end)}`}{" "}
                              <WarrantyPill
                                end={device.warranty_end}
                                status={device.warranty_status}
                              />
                            </span>
                          </th>
                          <td role="cell" data-label="Art" className="col-wide">
                            {device.kind}
                          </td>
                          <td role="cell" data-label="Hersteller und Modell">
                            {modelLabel(device)}
                          </td>
                          <td role="cell" data-label="Seriennummer" className="mono">
                            {device.serial || "–"}
                          </td>
                          <td role="cell" data-label="Inventurnummer" className="mono">
                            {device.inventory_no ?? "–"}
                          </td>
                          <td role="cell" data-label="Standort">
                            {device.place ?? "–"}
                          </td>
                          <td role="cell" data-label="Herkunft" className="col-wide">
                            {SOURCE_LABELS[device.source] ?? device.source}
                          </td>
                          <td role="cell" data-label="Garantie bis" className="col-wide">
                            {device.warranty_end ? formatDay(device.warranty_end) : null}
                            <WarrantyPill
                              end={device.warranty_end}
                              status={device.warranty_status}
                            />
                            {!device.warranty_end && !device.warranty_status && "–"}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
        {shown && (
          <MoreButton
            shown={shown.length}
            total={paged.total}
            loading={paged.loadingMore}
            onMore={paged.more}
          />
        )}
        {canEdit && (
          <SelectionBar selection={selection} total={paged.total} noun={["Gerät", "Geräte"]}>
            <button
              type="button"
              className="button button-secondary"
              aria-expanded={bulkPanel === "bearbeiten"}
              onClick={() => setBulkPanel(bulkPanel === "bearbeiten" ? "" : "bearbeiten")}
            >
              Bearbeiten
            </button>
            <button
              type="button"
              className="button button-secondary"
              aria-expanded={bulkPanel === "ausmustern"}
              onClick={() => setBulkPanel(bulkPanel === "ausmustern" ? "" : "ausmustern")}
            >
              Ausmustern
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
        {canEdit && bulkPanel === "bearbeiten" && selection.count > 0 && master && (
          <div className="actions bulk-edit" role="group" aria-label="Mehrere Geräte bearbeiten">
            <label className="filter-field">
              Feld
              <select
                value={bulkField}
                onChange={(event) => {
                  setBulkField(event.target.value as HardwareBulkField | "");
                  setBulkValue("");
                  setBulkRoom(null);
                }}
              >
                <option value="">bitte wählen</option>
                <option value="room_id">Raum</option>
                <option value="kind_id">Art</option>
                <option value="model_id">Hersteller und Modell</option>
                <option value="purchased_on">Angeschafft am</option>
              </select>
            </label>
            {bulkField === "room_id" && (
              <div className="bulk-edit-wide">
                <LookupPicker
                  kind="room"
                  label="Neuer Raum"
                  hint="leer: kein Raum"
                  placeholder="Raum, Etage oder Standort …"
                  value={bulkRoom}
                  onChange={setBulkRoom}
                />
              </div>
            )}
            {(bulkField === "kind_id" || bulkField === "model_id") && (
              <label className="filter-field">
                Neuer Wert
                <select value={bulkValue} onChange={(event) => setBulkValue(event.target.value)}>
                  <option value="">
                    {bulkField === "model_id" ? "kein Modell" : "bitte wählen"}
                  </option>
                  {bulkField === "kind_id" &&
                    master.kinds.map((kind) => (
                      <option key={kind.id} value={kind.id}>
                        {kind.name}
                      </option>
                    ))}
                  {bulkField === "model_id" &&
                    models.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.label}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {bulkField === "purchased_on" && (
              <label className="filter-field">
                Neues Datum (leer: unbekannt)
                <input
                  type="date"
                  value={bulkValue}
                  min="1990-01-01"
                  max={today()}
                  onChange={(event) => setBulkValue(event.target.value)}
                />
              </label>
            )}
            <button
              type="button"
              className="button button-primary"
              disabled={!bulkReady}
              onClick={() =>
                bulkField &&
                runBulk(
                  {
                    ids: selection.ids,
                    action: "setzen",
                    field: bulkField,
                    value:
                      bulkField === "room_id" ? (bulkRoom ? String(bulkRoom.id) : "") : bulkValue,
                  },
                  `${noun(selection.count)} ändern?`,
                  "{n} ändern",
                )
              }
            >
              Vorschau und bestätigen
            </button>
          </div>
        )}
        {canEdit && bulkPanel === "ausmustern" && selection.count > 0 && master && (
          <div className="actions bulk-edit" role="group" aria-label="Mehrere Geräte ausmustern">
            <label className="filter-field">
              Grund
              <select
                value={retireReason}
                onChange={(event) => setRetireReason(event.target.value)}
              >
                <option value="">bitte wählen</option>
                {master.reasons.map((reason) => (
                  <option key={reason.id} value={reason.id}>
                    {reason.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              Verbleib
              <select
                value={retireWhere}
                onChange={(event) => setRetireWhere(event.target.value as Whereabouts | "")}
              >
                <option value="">bitte wählen</option>
                {(Object.keys(WHEREABOUTS_LABELS) as Whereabouts[]).map((key) => (
                  <option key={key} value={key}>
                    {WHEREABOUTS_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              Datum
              <input
                type="date"
                value={retireDay}
                max={today()}
                onChange={(event) => setRetireDay(event.target.value)}
              />
            </label>
            <label className="filter-field">
              Notiz (freiwillig)
              <input
                type="text"
                value={retireNote}
                maxLength={300}
                onChange={(event) => setRetireNote(event.target.value)}
              />
            </label>
            <label className="check-label bulk-edit-wide">
              <input
                type="checkbox"
                checked={retireWiped}
                onChange={(event) => setRetireWiped(event.target.checked)}
              />
              Bei Geräten mit Datenträger ist er gelöscht oder vernichtet. Ohne Haken werden sie
              übersprungen.
            </label>
            <button
              type="button"
              className="button button-primary"
              disabled={!retireReady}
              onClick={() =>
                retireWhere &&
                runBulk(
                  {
                    ids: selection.ids,
                    action: "ausmustern",
                    retire: {
                      reason_id: Number(retireReason),
                      whereabouts: retireWhere,
                      retired_on: retireDay,
                      wiped: retireWiped,
                      note: retireNote.trim(),
                    },
                  },
                  `${noun(selection.count)} ausmustern?`,
                  "{n} ausmustern",
                )
              }
            >
              Vorschau und bestätigen
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
