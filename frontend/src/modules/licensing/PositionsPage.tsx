import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { PersonName } from "../../components/PersonName";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  CheckChips,
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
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
import {
  INVENTORY_MASTER_PATH,
  LICENSING_MERGE_PATH,
  LICENSING_PACKAGES_PATH,
} from "../../navigation";
import { useSearchParam } from "../../router";
import { positionPath, type Person } from "../inventory/api";
import {
  deviceProblems,
  DevicesError,
  devicesPart,
  PersonDevices,
  useLeavingDevices,
} from "../inventory/PersonDevices";
import { PersonPicker } from "../inventory/PersonPicker";
import { PlacesHint } from "./PlacesHint";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  applyPositionBulk,
  createPosition,
  deletePosition,
  exportPositions,
  fetchDepartments,
  fetchPackages,
  fetchPosition,
  fetchPositions,
  packagesLabel,
  personLabel,
  searchLicensePeople,
  updatePosition,
  type Department,
  PACKAGE_KIND_LABELS,
  type Package,
  type Position,
  type PositionBulk,
  type PositionBulkField,
  type PositionDetail,
  type PositionUpdate,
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

/** Stand zur Personalliste, für Ansicht und Filter. */
const LIST_STATUS_LABELS: Record<string, string> = {
  gelistet: "in der letzten Liste",
  fehlt: "nicht in der letzten Liste",
  ausserhalb: "absichtlich nicht in der Liste",
  "": "",
};

function emptyForm(departmentId: number | null): PositionUpdate {
  return {
    title: "",
    department_id: departmentId,
    staff_group: "",
    group_label: "",
    person: null,
    person_text: "",
    package_ids: [],
    note: "",
  };
}

function formOf(position: PositionDetail): PositionUpdate {
  return {
    title: position.title,
    department_id: position.department_id,
    staff_group: position.staff_group,
    group_label: position.group_label,
    person: position.person_oid
      ? { oid: position.person_oid, name: position.person_name, upn: position.person_upn }
      : null,
    person_text: position.person_text,
    package_ids: position.package_ids,
    note: position.note,
    outside_list: position.list_status === "ausserhalb",
  };
}

/** Was der IT-Bestand an der Stelle hat (nur lesen), mit Verweis dorthin. */
function InventoryPart({ detail }: { detail: PositionDetail }) {
  const { hardware, workplaces } = detail.inventory;
  const parts = [
    workplaces === 1 ? "1 Arbeitsplatz" : `${workplaces} Arbeitsplätze`,
    hardware === 1 ? "1 Gerät" : `${hardware} Geräte`,
  ];
  return (
    <p className="small">
      Im IT-Bestand: {parts.join(", ")}.{" "}
      <Link to={positionPath(detail.stelle_id)}>Stelle {detail.number} im IT-Bestand</Link>
      <InfoTip term="stellenplan.gemeinsam" />
    </p>
  );
}

/** Angaben einer Stelle zum Lesen (für `Lizenzen.Leser`). */
function PositionFacts({ detail }: { detail: PositionDetail }) {
  const rows: [string, string][] = [
    ["Nummer", detail.number],
    ["Abteilung", detail.department_name],
    ["Beschäftigungsgruppe", detail.staff_group],
    ["Gruppe", detail.group_label],
    ["Person", personLabel(detail) || "frei"],
    ["Geplante Pakete", packagesLabel(detail) || "keine Lizenz"],
    ["Notiz", detail.note],
    ["Personalliste", LIST_STATUS_LABELS[detail.list_status ?? ""] ?? ""],
  ];
  return (
    <dl className="facts">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Anlegen oder Bearbeiten einer Stelle mit Verlauf (im Detail neben der Liste). */
function PositionEditor({
  id,
  departments,
  packages,
  defaultDepartment,
  onSaved,
  onDeleted,
}: {
  /** null: neue Stelle */
  id: number | null;
  departments: readonly Department[];
  packages: readonly Package[];
  defaultDepartment: number | null;
  onSaved: (saved: PositionDetail, created: boolean) => void;
  onDeleted: (title: string) => void;
}) {
  const canEdit = useCanEditLicensing();
  const [detail, setDetail] = useState<PositionDetail | null>(null);
  const [form, setForm] = useState<PositionUpdate>(() => emptyForm(defaultDepartment));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id === null) {
      return;
    }
    let active = true;
    fetchPosition(id).then(
      (loaded) => {
        if (active) {
          setDetail(loaded);
          setForm(formOf(loaded));
        }
      },
      (problem: unknown) =>
        active && setLoadError(errorText(problem, "Die Stelle konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [id]);

  const kindOf = (id: number) => packages.find((pack) => pack.id === id)?.kind;
  const basisOf = (ids: readonly number[]) => ids.find((id) => kindOf(id) === "basis");
  const set = <K extends keyof PositionUpdate>(key: K, value: PositionUpdate[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const before = detail?.person_oid ?? null;
  const leaving = useLeavingDevices(
    id !== null && before && form.person?.oid !== before ? { area: "lizenz", ids: [id] } : null,
  );
  const person: Person | null = form.person
    ? { oid: form.person.oid, name: form.person.name, upn: form.person.upn }
    : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Problem[] = [];
    if (!form.title.trim()) {
      found.push({ id: "lz-stelle", label: "Stelle", text: "Trag ein, um welche Stelle es geht." });
    }
    found.push(...deviceProblems(leaving.places, leaving.choices));
    setProblems(found);
    if (found.length) {
      return;
    }
    const body: PositionUpdate = {
      ...form,
      title: form.title.trim(),
      staff_group: form.staff_group.trim(),
      group_label: form.group_label.trim(),
      person_text: form.person ? "" : form.person_text.trim(),
      note: form.note.trim(),
      ...devicesPart(leaving.places, leaving.choices),
    };
    setBusy(true);
    setError(null);
    (id === null ? createPosition(body) : updatePosition(id, body)).then(
      (saved) => {
        setBusy(false);
        setDetail(saved);
        setForm(formOf(saved));
        onSaved(saved, id === null);
      },
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Die Stelle konnte nicht gespeichert werden."));
        leaving.reload();
      },
    );
  };

  if (loadError) {
    return (
      <p role="alert" className="hint-box hint-bad">
        {loadError}
      </p>
    );
  }
  if (id !== null && !detail) {
    return <p role="status">Wird geladen …</p>;
  }

  const input = (
    key: "title" | "staff_group" | "group_label" | "note",
    label: string,
    fieldId: string,
    max: number,
    extra: { required?: boolean; hint?: string; wide?: boolean } = {},
  ) => (
    <Field
      label={label}
      id={fieldId}
      required={extra.required}
      hint={extra.hint}
      wide={extra.wide}
      error={problemFor(problems, fieldId)}
    >
      {(control) => (
        <input
          {...control}
          type="text"
          value={form[key]}
          maxLength={max}
          onChange={(event) => set(key, event.target.value)}
        />
      )}
    </Field>
  );

  return (
    <div className="detail-body">
      <h2>{id === null ? "Stelle anlegen" : `${detail?.number ?? ""} ${detail?.title ?? ""}`}</h2>
      {id === null && (
        <p className="small">
          Die Stelle bekommt eine Nummer aus dem Nummernkreis „Stellen“ und gilt auch im IT-Bestand.
        </p>
      )}
      {detail && <InventoryPart detail={detail} />}
      {detail && detail.deviation_details.length > 0 && (
        <div className="hint-box hint-bad">
          <strong>Abgleich mit Entra</strong>
          <ul>
            {detail.deviation_details.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      {canEdit ? (
        <form className="settings-form" onSubmit={submit} noValidate>
          <RequiredNote />
          <ErrorSummary problems={problems} />
          <div className="form-grid">
            {input("title", "Stelle", "lz-stelle", 120, { required: true })}
            <Field
              label="Abteilung"
              id="lz-abteilung"
              hint={
                departments.length === 0 ? (
                  <>
                    Abteilungen entstehen beim Abgleich mit der Personalliste oder unter{" "}
                    <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> im IT-Bestand.
                  </>
                ) : undefined
              }
            >
              {(control) => (
                <select
                  {...control}
                  value={form.department_id ?? ""}
                  onChange={(event) =>
                    set("department_id", event.target.value ? Number(event.target.value) : null)
                  }
                >
                  <option value="">keine Abteilung</option>
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {input("staff_group", "Beschäftigungsgruppe", "lz-beschaeftigung", 120)}
            {input("group_label", "Gruppe", "lz-gruppe-text", 40, { hint: "z. B. Gruppe 1" })}
          </div>
          <PersonPicker
            id="lz-person"
            label="Person auf der Stelle"
            hint="Person aus Entra; leer lassen, wenn die Stelle frei ist."
            find={searchLicensePeople}
            value={person}
            onChange={(next) =>
              set("person", next ? { oid: next.oid, name: next.name, upn: next.upn } : null)
            }
          />
          {form.person?.oid !== before && <PlacesHint person={form.person} positionId={id} />}
          {!form.person && (
            <Field
              label="Name ohne Konto in Entra"
              hint="Nur, wenn die Person kein Konto hat, z. B. weil sie erst anfängt."
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={form.person_text}
                  maxLength={200}
                  onChange={(event) => set("person_text", event.target.value)}
                />
              )}
            </Field>
          )}
          <PersonDevices
            places={leaving.places}
            choices={leaving.choices}
            onChange={leaving.setChoices}
            successor={form.person?.name ?? form.person_text.trim()}
            problems={problems}
          />
          <Field
            label="Basispaket"
            info={<InfoTip term="lizenzen.paket" />}
            hint={
              packages.length === 0 ? (
                <>
                  Noch keine Pakete; leg sie unter <Link to={LICENSING_PACKAGES_PATH}>Pakete</Link>{" "}
                  an.
                </>
              ) : undefined
            }
          >
            {(control) => (
              <select
                {...control}
                value={basisOf(form.package_ids) ?? ""}
                onChange={(event) =>
                  set("package_ids", [
                    ...form.package_ids.filter((id) => kindOf(id) !== "basis"),
                    ...(event.target.value ? [Number(event.target.value)] : []),
                  ])
                }
              >
                <option value="">kein Basispaket</option>
                {packages
                  .filter((pack) => pack.kind === "basis")
                  .map((pack) => (
                    <option key={pack.id} value={pack.id}>
                      {pack.name}
                      {pack.sku_name ? ` (${pack.sku_name})` : ""}
                    </option>
                  ))}
              </select>
            )}
          </Field>
          {packages.some((pack) => pack.kind === "zusatz") && (
            <CheckChips
              legend="Zusatzpakete"
              value={form.package_ids.filter((id) => kindOf(id) === "zusatz")}
              options={packages
                .filter((pack) => pack.kind === "zusatz")
                .map((pack) => ({ value: pack.id, label: pack.name }))}
              onChange={(chosen) =>
                set("package_ids", [
                  ...form.package_ids.filter((id) => kindOf(id) !== "zusatz"),
                  ...chosen,
                ])
              }
              hint="Zusätzlich zum Basispaket, z. B. für mehr Sicherheit."
            />
          )}
          {input("note", "Notiz", "lz-notiz", 500, { wide: true })}
          <fieldset className="seg-field field-wide">
            <legend>
              Personalliste <InfoTip term="stellenplan.nicht_in_liste" />
            </legend>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={Boolean(form.outside_list)}
                onChange={(event) => set("outside_list", event.target.checked)}
              />
              <span>
                Steht absichtlich nicht in der Personalliste (z. B. Funktionskonto, Externe)
              </span>
            </label>
          </fieldset>
          <DevicesError error={leaving.error} reload={leaving.reload} />
          {error && (
            <p role="alert" className="hint-box hint-bad">
              {error}
            </p>
          )}
          <div className="actions">
            <button
              type="submit"
              className="button button-primary"
              disabled={busy || !leaving.ready}
            >
              {id === null ? "Stelle speichern" : "Änderungen speichern"}
            </button>
            {detail && (
              <ConfirmButton
                className="button button-secondary"
                confirm={{
                  title: `Stelle ${detail.number} ${detail.title} löschen?`,
                  text: "Die Stelle verschwindet aus dem ganzen Stellenplan, also auch aus dem IT-Bestand, samt Verlauf. Das geht nur, wenn nichts mehr an ihr hängt: keine Hardware, kein Arbeitsplatz, keine Ausgabe, kein Lizenzpaket und keine Zuständigkeit. In Entra ändert sich nichts.",
                  action: "Löschen",
                  danger: true,
                }}
                onConfirm={() => deletePosition(detail.id).then(() => onDeleted(detail.title))}
              >
                Stelle löschen
              </ConfirmButton>
            )}
          </div>
        </form>
      ) : (
        detail && <PositionFacts detail={detail} />
      )}
      {detail && detail.events.length > 0 && (
        <section aria-labelledby="lz-verlauf">
          <h3 id="lz-verlauf">Verlauf</h3>
          <ul className="lz-events">
            {detail.events.map((event, index) => (
              <li key={index}>
                <span className="small budget-muted">
                  {formatDateTime(event.at)}
                  {" · "}
                  {event.source === "bestand" ? "Stelle" : "Lizenzverwaltung"}
                  {event.user_name && (
                    <>
                      {" · "}
                      <PersonName name={event.user_name} />
                    </>
                  )}
                </span>
                <br />
                {event.text}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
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
  const [bulkField, setBulkField] = useState<PositionBulkField | "">("");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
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
  const paneOpen = selected === "neu" || selectedId !== null;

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
  const bulkLeaving = useLeavingDevices(
    bulkOpen && bulkField === "person_clear" ? { area: "lizenz", ids: selection.ids } : null,
  );
  // Mehrfachaktion: erst die Vorschau vom Server, dann der Dialog mit Zusammenfassung
  const runBulk = (body: PositionBulk, title: string, action: string, danger: boolean) => {
    setBulkBusy(true);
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
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Die Stellen ließen sich nicht ändern."),
                    }),
                ),
        );
      })
      .catch((problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Die Vorschau ist fehlgeschlagen.") }),
      )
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
      {positions && all.length === 0 && !paneOpen && (
        <p className="panel panel-empty">Es gibt noch keine Stelle.</p>
      )}
      {positions && (all.length > 0 || paneOpen) && (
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
            {canEdit && bulkOpen && selection.count > 0 && (
              <div
                className="actions bulk-edit"
                role="group"
                aria-label="Mehrere Stellen bearbeiten"
              >
                <label className="filter-field">
                  Feld
                  <select
                    value={bulkField}
                    onChange={(event) => {
                      setBulkField(event.target.value as PositionBulkField | "");
                      setBulkValue("");
                    }}
                  >
                    <option value="">bitte wählen</option>
                    <option value="package_add">Paket hinzufügen</option>
                    <option value="package_remove">Paket entfernen</option>
                    <option value="package_clear">Keine Lizenz</option>
                    <option value="department_id">Abteilung</option>
                    <option value="group_label">Gruppe</option>
                    <option value="staff_group">Beschäftigungsgruppe</option>
                    <option value="person_clear">Person entfernen</option>
                    <option value="outside_list">Personalliste</option>
                  </select>
                </label>
                {bulkField === "package_add" || bulkField === "package_remove" ? (
                  <label className="filter-field">
                    Welches Paket
                    <select
                      value={bulkValue}
                      onChange={(event) => setBulkValue(event.target.value)}
                    >
                      <option value="">bitte wählen</option>
                      {packages.map((pack) => (
                        <option key={pack.id} value={pack.id}>
                          {pack.name} ({PACKAGE_KIND_LABELS[pack.kind]})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : bulkField === "outside_list" ? (
                  <label className="filter-field">
                    Neuer Wert
                    <select
                      value={bulkValue}
                      onChange={(event) => setBulkValue(event.target.value)}
                    >
                      <option value="">bitte wählen</option>
                      <option value="ja">nicht in der Liste erwartet</option>
                      <option value="nein">in der Liste erwartet</option>
                    </select>
                  </label>
                ) : bulkField === "department_id" ? (
                  <label className="filter-field">
                    Welche Abteilung
                    <select
                      value={bulkValue}
                      onChange={(event) => setBulkValue(event.target.value)}
                    >
                      <option value="">keine Abteilung</option>
                      {departments.map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  bulkField &&
                  bulkField !== "package_clear" &&
                  bulkField !== "person_clear" && (
                    <label className="filter-field">
                      Neuer Wert
                      <input
                        value={bulkValue}
                        maxLength={200}
                        placeholder="leer lassen zum Leeren"
                        onChange={(event) => setBulkValue(event.target.value)}
                      />
                    </label>
                  )
                )}
                <button
                  type="button"
                  className="button button-primary"
                  disabled={
                    !bulkField ||
                    bulkBusy ||
                    !bulkLeaving.ready ||
                    deviceProblems(bulkLeaving.places, bulkLeaving.choices).length > 0 ||
                    ((bulkField === "package_add" ||
                      bulkField === "package_remove" ||
                      bulkField === "outside_list") &&
                      bulkValue === "")
                  }
                  onClick={() =>
                    bulkField &&
                    runBulk(
                      {
                        ids: selection.ids,
                        action: "setzen",
                        field: bulkField,
                        value: bulkValue,
                        ...devicesPart(bulkLeaving.places, bulkLeaving.choices),
                      },
                      `${noun(selection.count)} ändern?`,
                      "{n} ändern",
                      false,
                    )
                  }
                >
                  Vorschau und bestätigen
                </button>
                {bulkField === "person_clear" && (
                  <PersonDevices
                    places={bulkLeaving.places}
                    choices={bulkLeaving.choices}
                    onChange={bulkLeaving.setChoices}
                    leaving={bulkLeaving.places.map((place) => place.id)}
                    disabled={bulkBusy}
                  />
                )}
                <DevicesError error={bulkLeaving.error} reload={bulkLeaving.reload} />
              </div>
            )}
          </div>
          {paneOpen && (
            <DetailSheet
              label={selected === "neu" ? "Neue Stelle" : "Detail der Stelle"}
              onClose={close}
            >
              <PositionEditor
                key={selected}
                id={selectedId}
                departments={departments}
                packages={packages}
                defaultDepartment={deptFilter && deptFilter !== NONE ? Number(deptFilter) : null}
                onSaved={(saved, created) => {
                  merge([saved]);
                  setMessage({
                    kind: "status",
                    text: created
                      ? `Die Stelle ${saved.title} ist angelegt.`
                      : `${saved.title} ist gespeichert.`,
                  });
                  if (created) {
                    replaceParams({ auswahl: String(saved.id) });
                  }
                }}
                onDeleted={(title) => {
                  setPositions((current) => (current ?? []).filter((row) => row.id !== selectedId));
                  replaceParams({ auswahl: "" });
                  setMessage({ kind: "status", text: `${title} ist gelöscht.` });
                }}
              />
            </DetailSheet>
          )}
        </div>
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
