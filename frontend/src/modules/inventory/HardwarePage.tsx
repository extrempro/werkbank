import { EmptyList } from "../../components/EmptyList";
import { useEffect, useRef, useState } from "react";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { Loading } from "../../components/Loading";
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
import { siteById, type SiteOption } from "../../components/SiteTag";
import { BULK_CLEAR, bulkValueOf, SelectionBar, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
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
import { FilterBar } from "../../components/FilterBar";
import {
  listAddress,
  PickField,
  SITE_PARAM,
  siteOptions,
  siteParam,
  usePick,
} from "../../components/PickFilter";
import { optionLabel, SavedFilters } from "../../components/SavedFilters";
import { DeptTag } from "../../components/DeptTag";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { MenuButton } from "../../components/MenuButton";
import { PersonName } from "../../components/PersonName";
import { ReasonNote, TodoGroups, type TodoGroupItem } from "../../components/TodoGroups";
import { INVENTORY_HARDWARE_PATH, INVENTORY_MASTER_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam, useKept, viewParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  applyHardwareBulk,
  createHardware,
  exportHardware,
  fetchHardwareList,
  fetchMasterData,
  formatDay,
  hardwarePath,
  INVENTORY_EDITOR_ROLE,
  deviceSub,
  previewHardwareBulk,
  SOURCE_LABELS,
  today,
  WHEREABOUTS_LABELS,
  type DepartmentRef,
  type DeviceUse,
  type Hardware,
  type HardwareBulk,
  type HardwareBulkField,
  type HardwareFilter,
  type HardwareList,
  type HardwareSummary,
  type LookupItem,
  type MasterData,
  type WarrantyFilter,
  type Whereabouts,
} from "./api";
import { DEVICE_REASONS, Few, holderFallback, KindSign, RoomLines, UsePill } from "./devices";
import { WarrantyPill, warrantyState } from "./Warranty";
import { LookupPicker } from "./LookupPicker";
import { MoreButton, rememberList, useDebounced, useLast, usePagedList } from "./paged";

type HardwareSort =
  | "geraet"
  | "art"
  | "modell"
  | "seriennummer"
  | "inventurnummer"
  | "abteilung"
  | "bei"
  | "standort"
  | "herkunft"
  | "angelegt"
  | "garantie";
type HardwareGroup = "keine" | "abteilung" | "art" | "hersteller" | "standort" | "herkunft";

const HARDWARE_SORTS: SortOption<HardwareSort>[] = [
  { key: "geraet", label: "Gerät", up: "A bis Z", down: "Z bis A" },
  { key: "art", label: "Art", up: "A bis Z", down: "Z bis A" },
  { key: "modell", label: "Hersteller und Modell", up: "A bis Z", down: "Z bis A" },
  { key: "seriennummer", label: "Seriennummer", up: "aufsteigend", down: "absteigend" },
  { key: "inventurnummer", label: "Inventurnummer", up: "aufsteigend", down: "absteigend" },
  { key: "abteilung", label: "Abteilung", up: "A bis Z", down: "Z bis A" },
  { key: "bei", label: "Bei wem", up: "A bis Z", down: "Z bis A" },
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
  { key: "abteilung", label: "nach Abteilung" },
  { key: "art", label: "nach Art" },
  { key: "hersteller", label: "nach Hersteller" },
  { key: "standort", label: "nach Standort" },
  { key: "herkunft", label: "nach Herkunft" },
];
const HARDWARE_GROUP_OF: Record<
  Exclude<HardwareGroup, "keine">,
  (row: HardwareSummary) => string
> = {
  // Wie auf dem Server: geteilte Plätze bilden je Kombination eine eigene Gruppe
  abteilung: (row) => (row.departments ?? []).map((department) => department.name).join(", "),
  art: (row) => row.kind,
  hersteller: (row) => row.maker ?? "",
  standort: (row) => row.where ?? "",
  herkunft: (row) => row.source,
};
const HARDWARE_GROUP_EMPTY: Record<Exclude<HardwareGroup, "keine">, string> = {
  abteilung: "ohne Abteilung",
  art: "ohne Art",
  hersteller: "ohne Hersteller",
  standort: "ohne Standort",
  herkunft: "",
};

/** Wert für „Ohne Abteilung“ in der Adresse */
const NO_DEPARTMENT = "ohne";
/** Älter als die Nutzungsdauer der Art, die in den Stammdaten steht */
const DUE = "faellig";
const RENEWALS = [{ value: DUE, label: "abgelaufen" }];
/** `ifAny`: nur zu sehen, wenn es etwas gibt */
const STATES: { id: HardwareFilter; label: string; ifAny?: boolean }[] = [
  { id: "aktiv", label: "Im Bestand" },
  { id: "zugeordnet", label: "In Benutzung" },
  { id: "rack", label: "Im Rack", ifAny: true },
  { id: "frei", label: "Frei" },
  { id: "verliehen", label: "Verliehen" },
  { id: "reserviert", label: "Reserviert", ifAny: true },
  { id: "ungeklaert", label: "Zu klären", ifAny: true },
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
        wide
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

/** Neues Gerät von Hand. */
function NewDeviceForm({
  master,
  notice,
  onSaved,
  onCancel,
}: {
  master: MasterData;
  /** Rückmeldung zum eben angelegten Gerät */
  notice: string | null;
  /** next: Die Maske bleibt für das nächste Gerät offen. */
  onSaved: (device: Hardware, next: boolean) => void;
  onCancel: () => void;
}) {
  const [fields, setFields] = useState<DeviceFields>(EMPTY_DEVICE);
  const [inventoryNo, setInventoryNo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const problems = tried ? deviceProblems(fields) : [];
  const dirty = useDirty([fields, inventoryNo]);

  const save = (next: boolean) => {
    setTried(true);
    if (deviceProblems(fields).length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    createHardware({ ...deviceInput(fields), inventory_no: inventoryNo.trim() || null })
      .then((device) => {
        setLeaveGuard(null);
        onSaved(device, next);
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Das Gerät konnte nicht angelegt werden."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title="Gerät erfassen"
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        <CreateActions
          label="Gerät anlegen"
          nextLabel="Anlegen und nächstes erfassen"
          busy={busy}
          onNext={() => save(true)}
        />
      }
    >
      <CreatedNote text={notice} />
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
            onChange={(event) => setInventoryNo(event.target.value)}
          />
        )}
      </Field>
    </FormDialog>
  );
}

/** Bei wem ein Gerät ist: Person im Verleih, sonst über Stelle oder Arbeitsplatz, sonst der Stand */
function HolderCell({ device }: { device: HardwareSummary }) {
  if (device.lent) {
    return (
      <>
        <PersonName oid={device.lent.person.oid} name={device.lent.person.name} link={false} />
        <span className="fg-sub">
          {device.lent.starts_on
            ? `reserviert ab ${formatDay(device.lent.starts_on)}`
            : `verliehen bis ${formatDay(device.lent.due_on)}`}
        </span>
      </>
    );
  }
  // Ausgemusterte behalten ihre frühere Zuordnung; „unbesetzt“ wäre hier falsch
  if (!device.holder || device.use === "ausgemustert") {
    return <UsePill use={device.use} />;
  }
  return (
    <>
      {device.people.length > 0 ? (
        <span className="person-stack">
          <Few
            items={device.people.map((person) => (
              <PersonName
                key={person.oid ?? person.name}
                oid={person.oid}
                name={person.name}
                link={false}
              />
            ))}
          />
        </span>
      ) : (
        holderFallback(device)
      )}
      <span className="fg-sub">{device.holder.split(" · ")[0]}</span>
    </>
  );
}

/** Vergeben: Hier fehlt die Abteilung, statt dass es keine geben kann */
const GIVEN: readonly DeviceUse[] = ["zugeordnet", "verliehen", "rack"];

/** Wer das Gerät nutzt; bei freien und ausgemusterten nur ein Strich */
function DepartmentCell({ device }: { device: HardwareSummary }) {
  const departments = device.departments ?? [];
  if (departments.length > 0) {
    return <DepartmentTags departments={departments} />;
  }
  if (GIVEN.includes(device.use)) {
    return <DeptTag department={null} none="ohne Abteilung" />;
  }
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="visually-hidden">keine</span>
    </>
  );
}

function DepartmentTags({ departments }: { departments: readonly DepartmentRef[] }) {
  return (
    <span className="dept-line">
      <Few
        items={departments.map((department) => (
          <DeptTag key={department.id} department={department} />
        ))}
      />
    </span>
  );
}

/** Eine Zeile der Liste; die ganze Zeile führt zum Gerät */
function DeviceRow({
  device,
  grouped,
  sites,
  pick,
}: {
  device: HardwareSummary;
  /** Nach Abteilung gruppiert: Sie steht schon im Kopf der Gruppe */
  grouped: boolean;
  /** Mit Farbe, für die Marke */
  sites: readonly SiteOption[] | undefined;
  /** Kästchen für die Mehrfachbearbeitung, nur wer bearbeiten darf */
  pick: { checked: boolean; toggle: (checked: boolean) => void } | null;
}) {
  const warranty = warrantyState(device.warranty_end, device.warranty_status);
  return (
    <tr
      role="row"
      data-klaeren={device.todo.length > 0 ? "" : undefined}
      {...rowLink({ href: hardwarePath(device.id) })}
    >
      {pick && (
        <td role="cell" className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${device.label} auswählen`}
            checked={pick.checked}
            onChange={(event) => pick.toggle(event.target.checked)}
          />
        </td>
      )}
      <th scope="row" role="rowheader">
        <span className="with-kind">
          <KindSign kind={device.kind} />
          <span>
            <Link to={hardwarePath(device.id)}>{device.label}</Link>
            <span className="fg-sub">
              {[deviceSub(device), device.hostname === device.label ? "" : device.hostname]
                .filter(Boolean)
                .join(" · ") || device.kind}
            </span>
            {device.todo.map((entry) => (
              <span key={entry.reason} className="pill pill-todo">
                {DEVICE_REASONS[entry.reason].label}
              </span>
            ))}
          </span>
        </span>
      </th>
      {!grouped && (
        <td role="cell" data-label="Abteilung">
          <DepartmentCell device={device} />
        </td>
      )}
      <td role="cell" data-label="Bei wem">
        <HolderCell device={device} />
      </td>
      <td role="cell" data-label="Standort">
        <RoomLines room={device.room} floor={device.floor} site={siteById(sites, device.site_id)} />
      </td>
      <td role="cell" data-label="Nummern" className="mono">
        {device.inventory_no ?? "ohne Inventurnummer"}
        {device.serial && <span className="fg-sub">SN {device.serial}</span>}
      </td>
      <td role="cell" data-label="Garantie bis" className="col-warranty">
        {device.warranty_end ? formatDay(device.warranty_end) : null}{" "}
        {warranty && warranty.tone !== "ok" && (
          <WarrantyPill end={device.warranty_end} status={device.warranty_status} />
        )}
        {!device.warranty_end && !warranty && "–"}
      </td>
    </tr>
  );
}

/** IT-Bestand › Hardware: alle Geräte mit Suche und Filtern. */
export function HardwarePage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [state, setState] = useState<HardwareFilter>(() =>
    viewParam(
      STATES.map((entry) => entry.id),
      "aktiv",
    ),
  );
  const [master, setMaster] = useState<MasterData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useKept("suche");
  // Gewählter Grund aus „Zu klären“; in der Adresse, damit er beim Zurückgehen bleibt
  const wanted = useSearchParam("grund");
  const reason = Object.hasOwn(DEVICE_REASONS, wanted) ? wanted : "";
  // Art, Standort und fällige Erneuerung stehen in der Adresse: Die Statistik verweist hierher
  const [kindParam, setKindParam] = usePick("art");
  const kindId = Number(kindParam) || null;
  const setKindId = (id: number | null) => setKindParam(id === null ? "" : String(id));
  const [site, setSite] = usePick(SITE_PARAM);
  const [department, setDepartment] = usePick("abteilung");
  const [renewalParam, setRenewal] = usePick("erneuerung");
  const renewal = renewalParam === DUE;
  const [warranty, setWarranty] = useState<WarrantyFilter>("");
  // Maske für ein neues Gerät; je Runde eine leere, mit Rückmeldung zum vorigen
  const [creating, setCreating] = useState<{ round: number; notice: string | null } | null>(null);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  // Mehrfachbearbeitung: offenes Feld („bearbeiten“ oder „ausmustern“) und Eingaben
  const [bulkPanel, setBulkPanel] = useState<"" | "bearbeiten" | "ausmustern">("");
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
  const sortGroup = useSortGroup<HardwareSort, HardwareGroup>({
    storageKey: "werkbank-bestand-hardware-ansicht",
    sorts: HARDWARE_SORTS,
    groups: HARDWARE_GROUPS,
    sort: { key: "geraet", up: true },
    group: "keine",
  });
  const byDepartment = sortGroup.group === "abteilung";
  const columnCount = (canEdit ? 7 : 6) - (byDepartment ? 1 : 0);
  const columns = useColumnResize(
    columnsRef,
    byDepartment ? "bestand-hardware-3-abteilung" : "bestand-hardware-3",
  );
  const groupsOpen = useClosedGroups(sortGroup.group);
  const view = listView(sortGroup);
  const paged = usePagedList<
    HardwareSummary,
    Pick<HardwareList, "kinds" | "ids" | "counts" | "todo" | "sites" | "departments"> & {
      groups: GroupCount[];
    }
  >(
    `${state}|${kindId ?? ""}|${site}|${department}|${renewal}|${warranty}|${reason}|${search}|${view.sort}|${view.group}`,
    round,
    (offset, limit) =>
      fetchHardwareList(state, search, kindId, offset, limit, view, warranty, reason, {
        site: siteParam(site),
        renewal,
        department: siteParam(department),
      }).then((result) => ({
        items: result.items,
        total: result.total,
        extra: {
          kinds: result.kinds,
          ids: result.ids,
          groups: result.groups ?? [],
          counts: result.counts,
          todo: result.todo,
          sites: result.sites,
          departments: result.departments,
        },
      })),
    "Die Hardware konnte nicht geladen werden.",
  );
  const last = useLast(paged.extra);
  const sites = siteOptions(last?.sites);
  const departments = [
    ...(last?.departments ?? []).map(({ id, name }) => ({ value: String(id), label: name })),
    { value: NO_DEPARTMENT, label: "Ohne Abteilung" },
  ];
  const todoGroups: TodoGroupItem[] = (last?.todo.groups ?? []).map((group) => {
    const device = group.hardware_id;
    return {
      reason: group.reason,
      label: DEVICE_REASONS[group.reason].label,
      note:
        group.count === 1
          ? DEVICE_REASONS[group.reason].since(group.since)
          : `der älteste Fall seit ${formatDay(group.since)}`,
      count: group.count,
      open: device === null ? undefined : () => navigate(hardwarePath(device)),
    };
  });
  useEffect(() => {
    rememberList(
      INVENTORY_HARDWARE_PATH,
      listAddress({
        grund: reason,
        art: kindParam,
        standort: site,
        abteilung: department,
        erneuerung: renewalParam,
      }),
    );
  }, [reason, kindParam, site, department, renewalParam]);
  const setReason = (next: string) => replaceParams({ grund: next });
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
        : {
            state,
            q: search,
            kind: kindId,
            sort: view.sort,
            group: view.group,
            warranty,
            reason,
            site: siteParam(site),
            renewal,
            department: siteParam(department),
          },
    ).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );

  const closeBulk = () => {
    setBulkPanel("");
    setBulkField("");
    setBulkValue("");
    setBulkRoom(null);
    setRetireReason("");
    setRetireWhere("");
    setRetireDay(today());
    setRetireWiped(false);
    setRetireNote("");
  };
  const bulkActions = {
    preview: previewHardwareBulk,
    apply: applyHardwareBulk,
    noun,
    onClose: closeBulk,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      setRound((current) => current + 1);
    },
    onExport: () => void exportRows(selection.ids),
    failText: "Die Geräte ließen sich nicht ändern.",
  };
  const editReady =
    bulkField !== "" &&
    (bulkValue !== "" || bulkField === "room_id" || bulkField === "purchased_on");

  const resetFilters =
    query !== "" ||
    state !== "aktiv" ||
    kindId !== null ||
    site !== "" ||
    department !== "" ||
    renewal ||
    warranty !== "" ||
    reason !== "" ||
    sortGroup.changed
      ? () => {
          replaceParams({ grund: "", art: "", [SITE_PARAM]: "", abteilung: "", erneuerung: "" });
          setQuery("");
          setState("aktiv");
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
          <p className="page-sub">Welches Gerät ist bei wem, und was ist noch frei?</p>
        </div>
        {canEdit && master && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => setCreating({ round: 0, notice: null })}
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
        <NewDeviceForm
          key={creating.round}
          master={master}
          notice={creating.notice}
          onSaved={(device, next) => {
            if (!next) {
              navigate(hardwarePath(device.id));
              return;
            }
            setCreating({ round: creating.round + 1, notice: `${device.label} ist angelegt.` });
            setRound((current) => current + 1);
          }}
          onCancel={() => setCreating(null)}
        />
      )}

      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />

      {last && (
        <TodoGroups
          total={last.todo.total}
          noun={["Gerät", "Geräte"]}
          groups={todoGroups}
          reason={reason}
          onReason={(next) => {
            // Der Grund gilt für den ganzen Bestand; andere Filter würden Treffer verstecken
            setQuery("");
            setState("aktiv");
            setKindId(null);
            setWarranty("");
            setReason(next);
          }}
          listId="hardware-liste"
          hint="Trifft auf ein Gerät mehreres zu, zählt es in jeder Zeile mit."
        />
      )}
      <section className="panel" aria-labelledby="hardware-liste">
        <h2 id="hardware-liste" className="visually-hidden">
          Alle Geräte
        </h2>
        <FilterBar<HardwareFilter>
          plain
          search={{
            label: "Suchen",
            value: query,
            placeholder: "Gerät, Person, Raum, Nummer …",
            onChange: setQuery,
            hits: (shown ?? []).map((device) => ({
              key: device.id,
              title: device.label,
              extra: [device.kind, deviceSub(device), device.people[0]?.name, device.where]
                .filter(Boolean)
                .join(" · "),
              meta: device.inventory_no ?? device.serial ?? undefined,
              href: hardwarePath(device.id),
            })),
            total: paged.total,
          }}
          status={{
            label: "Status",
            value: state,
            // Die Zahl am Filter gilt ohne den Grund aus „Zu klären“
            onChange: (next) => {
              setState(next);
              setReason("");
            },
            options: STATES.filter(
              ({ id, ifAny }) => !ifAny || id === state || (last?.counts[id] ?? 0) > 0,
            ).map((entry) => ({
              value: entry.id,
              label: entry.label,
              count: last?.counts[entry.id],
            })),
          }}
          moreActive={
            [kindId !== null, warranty !== "", site !== "", department !== "", renewal].filter(
              Boolean,
            ).length
          }
          onReset={resetFilters}
          extra={<SortGroupFields state={sortGroup} />}
          saved={
            <SavedFilters
              list="hardware"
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
                  label: "Status",
                  value: state,
                  standard: "aktiv",
                  set: (value) => setState(value as HardwareFilter),
                  text: optionLabel(
                    STATES.map((entry) => ({ value: entry.id, label: entry.label })),
                  ),
                },
                {
                  key: "art",
                  label: "Art",
                  value: kindId === null ? "" : String(kindId),
                  standard: "",
                  set: (value) => setKindId(value ? Number(value) : null),
                  text: (value) =>
                    master
                      ? (master.kinds.find((kind) => String(kind.id) === value)?.name ?? null)
                      : undefined,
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
                  key: "erneuerung",
                  label: "Nutzungsdauer",
                  value: renewal ? DUE : "",
                  standard: "",
                  set: setRenewal,
                  text: optionLabel(RENEWALS, "Nutzungsdauer "),
                },
                {
                  key: "garantie",
                  label: "Garantie",
                  value: warranty,
                  standard: "",
                  set: (value) => setWarranty(value as WarrantyFilter),
                  text: optionLabel(WARRANTY_FILTERS, "Garantie "),
                },
                {
                  key: "grund",
                  label: "Zu klären",
                  value: reason,
                  standard: "",
                  set: setReason,
                  text: (value) =>
                    Object.hasOwn(DEVICE_REASONS, value)
                      ? DEVICE_REASONS[value as keyof typeof DEVICE_REASONS].label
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
                options={departments}
                onChange={setDepartment}
              />
              <InfoTip term="bestand.geraet-abteilung" />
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
              <PickField
                label="Nach Art filtern"
                all="Alle Arten"
                value={kindId === null ? "" : String(kindId)}
                options={kindsInList.map(({ id, name }) => ({ value: String(id), label: name }))}
                onChange={setKindParam}
              />
              <PickField label="Standort" value={site} options={sites} onChange={setSite} />
              <PickField
                label="Nutzungsdauer"
                value={renewal ? DUE : ""}
                options={RENEWALS}
                onChange={setRenewal}
              />
              <InfoTip term="bestand.erneuerung" />
            </>
          }
        />
        <div className="detail-body settings-form">
          {listFailed && (
            <p role="alert" className="hint-box hint-bad">
              {listFailed}
            </p>
          )}
          {!listFailed && !shown && <Loading page />}
          {shown && shown.length === 0 && (
            <EmptyList
              noun="Geräte"
              emptyText={state === "aktiv" && !reason ? "Noch keine Geräte im Bestand." : undefined}
              onReset={resetFilters}
            />
          )}
        </div>
        {last && <ReasonNote groups={todoGroups} reason={reason} onClear={() => setReason("")} />}
        {shown && shown.length > 0 && (
          <div className="list-head asset-list-head">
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
              <MenuButton
                label="Weitere Aktionen zur Liste"
                actions={[
                  {
                    label: "Excel-Export",
                    icon: "herunterladen",
                    run: () => void exportRows(null),
                  },
                ]}
              />
            </span>
          </div>
        )}
        {shown && shown.length > 0 && (
          <div
            className="table-wrap card-wrap table-sticky table-hardware"
            role="region"
            aria-label="Liste der Geräte"
            tabIndex={0}
          >
            <table key={columnCount} ref={columnsRef} className="table-cards" role="table">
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
                  {!byDepartment && (
                    <SortHeader state={sortGroup} sortKey="abteilung">
                      Abteilung
                    </SortHeader>
                  )}
                  <SortHeader state={sortGroup} sortKey="bei">
                    Bei wem
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="standort">
                    Standort
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="inventurnummer">
                    Nummern
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="garantie" className="col-warranty">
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
                        colSpan={columnCount}
                        title={
                          byDepartment && run.key ? (
                            <DepartmentTags departments={run.rows[0]?.departments ?? []} />
                          ) : (
                            groupName(run.key)
                          )
                        }
                        meta={noun(groupCounts.get(run.key) ?? run.rows.length)}
                        open={open}
                        onToggle={() => groupsOpen.toggle(run.key)}
                      />
                    )}
                    {open &&
                      run.rows.map((device) => (
                        <DeviceRow
                          key={device.id}
                          device={device}
                          grouped={byDepartment}
                          sites={last?.sites}
                          pick={
                            canEdit
                              ? {
                                  checked: selection.has(device.id),
                                  toggle: (checked) => selection.toggle(device.id, checked),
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
              onClick={() => setBulkPanel("bearbeiten")}
            >
              Bearbeiten
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setBulkPanel("ausmustern")}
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
          <BulkDialog<HardwareBulk>
            {...bulkActions}
            title={`${noun(selection.count)} bearbeiten`}
            sub="Ein Feld auf einmal."
            dirty={bulkField !== ""}
            body={
              editReady
                ? {
                    ids: selection.ids,
                    action: "setzen",
                    field: bulkField,
                    value:
                      bulkField === "room_id"
                        ? bulkRoom
                          ? String(bulkRoom.id)
                          : ""
                        : bulkValueOf(bulkValue),
                  }
                : null
            }
            action="{n} ändern"
            verb="geändert"
          >
            <Field label="Feld">
              {(control) => (
                <select
                  {...control}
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
              )}
            </Field>
            {bulkField === "room_id" && (
              <LookupPicker
                kind="room"
                label="Neuer Raum"
                hint="Leer lassen: kein Raum."
                placeholder="Raum, Etage oder Standort …"
                value={bulkRoom}
                onChange={setBulkRoom}
              />
            )}
            {(bulkField === "kind_id" || bulkField === "model_id") && (
              <Field label="Neuer Wert">
                {(control) => (
                  <select
                    {...control}
                    value={bulkValue}
                    onChange={(event) => setBulkValue(event.target.value)}
                  >
                    <option value="">bitte wählen</option>
                    {bulkField === "model_id" && <option value={BULK_CLEAR}>kein Modell</option>}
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
                )}
              </Field>
            )}
            {bulkField === "purchased_on" && (
              <Field label="Neues Datum" hint="Leer lassen: unbekannt.">
                {(control) => (
                  <input
                    {...control}
                    type="date"
                    value={bulkValue}
                    min="1990-01-01"
                    max={today()}
                    onChange={(event) => setBulkValue(event.target.value)}
                  />
                )}
              </Field>
            )}
          </BulkDialog>
        )}
        {canEdit && bulkPanel === "ausmustern" && selection.count > 0 && master && (
          <BulkDialog<HardwareBulk>
            {...bulkActions}
            title={`${noun(selection.count)} ausmustern`}
            sub="Die Geräte bleiben mit ihrem Verlauf unter „Ausgemustert“."
            dirty={retireReason !== "" || retireWhere !== "" || retireNote !== "" || retireWiped}
            body={
              retireReason === "" || retireWhere === "" || retireDay === ""
                ? null
                : {
                    ids: selection.ids,
                    action: "ausmustern",
                    retire: {
                      reason_id: Number(retireReason),
                      whereabouts: retireWhere,
                      retired_on: retireDay,
                      wiped: retireWiped,
                      note: retireNote.trim(),
                    },
                  }
            }
            action="{n} ausmustern"
            verb="ausgemustert"
          >
            <Field label="Grund">
              {(control) => (
                <select
                  {...control}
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
              )}
            </Field>
            <Field label="Verbleib">
              {(control) => (
                <select
                  {...control}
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
              )}
            </Field>
            <Field label="Datum">
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={retireDay}
                  max={today()}
                  onChange={(event) => setRetireDay(event.target.value)}
                />
              )}
            </Field>
            <Field label="Notiz (freiwillig)">
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={retireNote}
                  maxLength={300}
                  onChange={(event) => setRetireNote(event.target.value)}
                />
              )}
            </Field>
            <label className="check-label">
              <input
                type="checkbox"
                checked={retireWiped}
                onChange={(event) => setRetireWiped(event.target.checked)}
              />
              Bei Geräten mit Datenträger ist er gelöscht oder vernichtet. Ohne Haken werden sie
              übersprungen.
            </label>
          </BulkDialog>
        )}
      </section>
    </div>
  );
}
