import { useEffect, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { Loading } from "../../components/Loading";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { Field } from "../../components/Field";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar, PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { FiltersFolded, useFilterFold } from "../../components/filterFold";
import { FilterFoldButton } from "../../components/FilterFoldButton";
import { HeadCard } from "../../components/HeadCard";
import { MenuButton } from "../../components/MenuButton";
import { PageTabs, PageTabsContext } from "../../components/PageTabs";
import { PickField } from "../../components/PickFilter";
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
import { NETZ_DNS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  applyRecordBulk,
  deleteRecord,
  deleteZone,
  exportRecords,
  fetchZone,
  previewRecordBulk,
  RECORD_STATUS_LABELS,
  RECORD_STATUS_PILL,
  zoneCheckPath,
  zoneFileUrl,
  zonePath,
  type DnsRecord,
  type RecordBulk,
  type RecordStatus,
  type Zone,
  type ZoneDetail,
} from "./api";
import type { DnsOverview } from "./checkApi";
import { CheckView, inZone, type CheckZone } from "./CheckPage";
import { isOpen } from "./checkRows";
import { RecordForm } from "./RecordForm";
import { RecordSheet } from "./RecordSheet";
import { ZoneFileImport } from "./ZoneFileImport";
import { deviceLinker } from "./deviceLinker";
import { ZoneFacts } from "./ZoneFacts";
import { ZoneForm } from "./ZoneForm";
import { DeviceMark } from "./BehindDevice";
import { deviceGroup, deviceWords, isLinked } from "./behindApi";
import { artOfRecord, lookOfRecord } from "./recordArt";
import { ArtBar, RecordTypeTag, RecordValue } from "./RecordType";

type Filter = "alle" | "geraet" | "ohne" | "abweichung" | "ohne_pruefung" | "inaktiv";
type Sort = "name" | "typ" | "stand" | "eingetragen";
type Group = "keine" | "typ" | "stand" | "geraet";
type BulkAction = "" | "ttl" | "pruefung" | "aktiv";

const SORTS: SortOption<Sort>[] = [
  { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
  { key: "typ", label: "Typ", up: "A bis Z", down: "Z bis A" },
  { key: "stand", label: "Stand", up: "Abweichungen zuerst", down: "Abweichungen zuletzt" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "typ", label: "nach Typ" },
  { key: "stand", label: "nach Stand" },
  { key: "geraet", label: "nach Gerät" },
];
const STEP = 200;
/** Reihenfolge beim Sortieren nach Stand: was zu tun ist, zuerst. */
const STATUS_ORDER: RecordStatus[] = [
  "fehlt",
  "abweichend",
  "fehler",
  "offen",
  "uebernommen",
  "ok",
  "inaktiv",
  "ohne_pruefung",
];
const PROBLEM: RecordStatus[] = ["abweichend", "fehlt", "fehler"];

const text = (value: string) => value.toLocaleLowerCase("de");
const isProblem = (record: DnsRecord) => PROBLEM.includes(record.status) && !record.accepted;
const FILTERS: Record<Filter, (record: DnsRecord) => boolean> = {
  alle: () => true,
  geraet: ({ behind }) => behind !== null && isLinked(behind),
  // Nur Einträge, die auf eine bekannte Adresse zeigen: Ein TXT hat nie ein Gerät
  ohne: ({ behind }) => behind !== null && !isLinked(behind),
  abweichung: isProblem,
  ohne_pruefung: (record) => record.status === "ohne_pruefung",
  inaktiv: (record) => !record.active,
};
const FILTER_LABELS: [Filter, string][] = [
  ["alle", "Alle"],
  ["geraet", "Mit Gerät"],
  ["ohne", "Ohne Gerät"],
  ["abweichung", "Mit Abweichung"],
  ["ohne_pruefung", "Ohne Prüfung"],
  ["inaktiv", "Nicht aktiv"],
];
/** „@“ zuerst, sonst alphabetisch. */
const nameKey = (record: DnsRecord) => (record.name === "@" ? "" : text(record.name));

function compareBy(key: Sort): (left: DnsRecord, right: DnsRecord) => number {
  switch (key) {
    case "name":
      return (left, right) => nameKey(left).localeCompare(nameKey(right), "de");
    case "typ":
      return (left, right) => left.type.localeCompare(right.type);
    case "stand":
      return (left, right) =>
        STATUS_ORDER.indexOf(left.status) - STATUS_ORDER.indexOf(right.status);
    case "eingetragen":
      return (left, right) => left.id - right.id;
  }
}

function groupOf(record: DnsRecord, group: Group): string {
  if (group === "typ") {
    return record.type;
  }
  if (group === "stand") {
    return RECORD_STATUS_LABELS[record.status];
  }
  if (group === "geraet") {
    return deviceGroup(record.behind);
  }
  return "";
}

/** Reiter einer Zone: ihre Einträge und ihr Abgleich, beide mit eigener Adresse */
function ZoneTabs({ zone, onCheck, open }: { zone: Zone; onCheck: boolean; open: number }) {
  const records = zonePath(zone.id);
  const check = zoneCheckPath(zone.id);
  return (
    <PageTabsContext.Provider
      value={{
        path: onCheck ? check : records,
        tabs: [
          { path: records, label: "Einträge", count: 0 },
          { path: check, label: "Abgleich", count: open },
        ],
      }}
    >
      <PageTabs label={`Zone ${zone.name}`} />
    </PageTabsContext.Provider>
  );
}

/** IT-Bestand › Netz › DNS-Zonen › eine Zone mit ihren Einträgen und ihrem Abgleich. */
export function ZonePage({
  id,
  canCheckMail = false,
  isAdmin = false,
}: {
  id: number;
  /** Darf die IT-Tools nutzen (Mail-Check) */
  canCheckMail?: boolean;
  /** Bekommt den Weg zum Einschalten des Abgleichs genannt */
  isAdmin?: boolean;
}) {
  const [data, setData] = useState<ZoneDetail | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useKept("suche");
  const [filter, setFilter] = useState<Filter>("alle");
  const [art, setArt] = useState("");
  const phone = useMediaQuery(PHONE_QUERY);
  const [folded, toggleFold] = useFilterFold("werkbank-netz-zone-filter-ansicht");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkAction, setBulkAction] = useState<BulkAction>("");
  const [bulkTtl, setBulkTtl] = useState("");
  const [bulkOn, setBulkOn] = useState("");
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const checkTab = useSearchParam("reiter") === "abgleich";
  // Stand des Abgleichs, solange sein Reiter offen ist: Entscheidungen zählen dort sofort
  const [check, setCheck] = useState<DnsOverview | null>(null);
  // Der Eintrag im Blatt wird gerade im Fenster bearbeitet
  const [editing, setEditing] = useState(false);
  // Auch über „Zurück“ im Browser: An einer anderen Stelle ist nichts mehr in Bearbeitung
  const place = `${checkTab}|${selected}`;
  const [editPlace, setEditPlace] = useState(place);
  if (place !== editPlace) {
    setEditPlace(place);
    setEditing(false);
  }
  // Neuer Eintrag: je Runde eine leere Maske, mit Rückmeldung zum vorigen
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
    round: 0,
    notice: null,
  });
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-netz-eintraege-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "name", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchZone(id)
      .then((result) => {
        if (active) {
          setData(result);
          setFailed(null);
        }
      })
      .catch((problem: unknown) => {
        if (active) {
          setFailed(problem instanceof ApiError && problem.status === 404 ? "fehlt" : "fehler");
          setMessage({ kind: "alert", text: "Die Zone konnte nicht neu geladen werden." });
        }
      });
    return () => {
      active = false;
    };
    // Zurück bei den Einträgen: Im Abgleich kann sich die Zone geändert haben
  }, [id, round, checkTab]);

  const reload = () => setRound((current) => current + 1);
  const zone = data?.zone ?? null;
  const records = data?.records ?? [];
  const canEdit = data?.can_edit ?? false;
  const needle = text(search.trim());
  const shown = records
    .filter(
      (record) =>
        FILTERS[filter](record) &&
        (art === "" || artOfRecord(record) === art) &&
        (needle === "" ||
          [
            record.name,
            record.fqdn,
            lookOfRecord(record).name,
            record.type,
            record.value,
            record.note,
            ...deviceWords(record.behind),
          ].some((value) => text(value).includes(needle))),
    )
    .sort(
      compareStable(
        compareBy(sortGroup.sort.key),
        sortGroup.sort.up,
        (left, right) =>
          nameKey(left).localeCompare(nameKey(right), "de") ||
          left.type.localeCompare(right.type) ||
          left.id - right.id,
      ),
    );
  if (sortGroup.group !== "keine") {
    const group = sortGroup.group;
    shown.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(
    STEP,
    `${needle}|${filter}|${art}|${sortGroup.sort.key}|${sortGroup.group}`,
  );
  const visible = shown.slice(0, more.limit);
  const buckets: { key: string; rows: DnsRecord[] }[] = [];
  for (const record of visible) {
    const key = groupOf(record, sortGroup.group);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(record);
    } else {
      buckets.push({ key, rows: [record] });
    }
  }
  const selection = useSelection(
    visible.map((record) => record.id),
    shown.map((record) => record.id),
  );
  const filtered = needle !== "" || filter !== "alle" || art !== "";
  const noun = (count: number) => (count === 1 ? "1 Eintrag" : `${count} Einträge`);
  const exportRows = (ids: number[] | null) => {
    if (!zone) {
      return;
    }
    exportRecords(zone, ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  };
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkAction("");
    setBulkTtl("");
    setBulkOn("");
  };
  const bulkActions = {
    preview: previewRecordBulk,
    apply: applyRecordBulk,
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
  const bulk = useBulkRun<RecordBulk>({ ...bulkActions, ask });
  const ttlNumber = bulkTtl.trim() === "" ? null : Number(bulkTtl);
  const ttlValid = ttlNumber === null || (Number.isInteger(ttlNumber) && ttlNumber >= 0);
  const editBody: RecordBulk | null =
    bulkAction === "ttl"
      ? ttlValid
        ? { ids: selection.ids, action: "ttl", ttl: ttlNumber }
        : null
      : bulkAction !== "" && bulkOn !== ""
        ? { ids: selection.ids, action: bulkAction, on: bulkOn === "ja" }
        : null;
  const open = (value: number | "neu" | "zone" | "datei") => {
    setEditing(false);
    replaceParams({ auswahl: String(value) });
  };
  const close = () => {
    setEditing(false);
    replaceParams({ auswahl: "" });
  };
  const closeCreate = () => {
    setCreated({ round: 0, notice: null });
    close();
  };
  const selectedRecord = records.find((record) => String(record.id) === selected) ?? null;
  const options = FILTER_LABELS.map(([value, label]) => ({
    value,
    label,
    count: records.filter(FILTERS[value]).length,
  }));
  const columns = canEdit ? 7 : 6;

  const connect = deviceLinker(setMessage, reload);

  const removeRecord = (record: DnsRecord) =>
    ask(
      {
        title: "Eintrag löschen?",
        text: `${record.fqdn} ${record.type} wird aus der Zone entfernt. Im DNS selbst ändert sich nichts.`,
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteRecord(record.id)
          .then(() => {
            close();
            setMessage({ kind: "status", text: "Der Eintrag ist gelöscht." });
            reload();
          })
          .catch((problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Der Eintrag ließ sich nicht löschen."),
            }),
          ),
    );

  const removeZone = () => {
    if (!zone) {
      return;
    }
    ask(
      {
        title: "Zone löschen?",
        text: `${zone.name} und ${noun(zone.records)} werden aus der Werkbank entfernt. Im DNS selbst ändert sich nichts.`,
        action: "Löschen",
        danger: true,
        typeToConfirm: zone.records >= 50 ? zone.name : undefined,
      },
      () =>
        deleteZone(zone.id)
          .then(() => {
            setLeaveGuard(null);
            navigate(NETZ_DNS_PATH);
          })
          .catch((problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Die Zone ließ sich nicht löschen."),
            }),
          ),
    );
  };

  // Beim Neuladen bleibt stehen, was schon da ist
  if (failed === "fehlt" || (failed && !data)) {
    return (
      <div className="page">
        <BackLink toOrigin to={NETZ_DNS_PATH}>
          DNS-Zonen
        </BackLink>
        <p role="alert" className="panel panel-empty">
          {failed === "fehlt"
            ? "Diese Zone gibt es nicht mehr."
            : "Die Zone konnte nicht geladen werden."}
        </p>
      </div>
    );
  }
  if (!data || !zone) {
    return (
      <div className="page">
        <BackLink toOrigin to={NETZ_DNS_PATH}>
          DNS-Zonen
        </BackLink>
        <Loading page />
      </div>
    );
  }

  // Ohne Prüfung gibt es keinen Abgleich, auch nicht über einen alten Link
  const checked = zone.check !== "keine";
  const onCheck = checkTab && checked;
  const checkZone: CheckZone = {
    name: zone.name,
    keys: new Set(records.filter((record) => record.checked).map((record) => record.key)),
  };
  const problems =
    onCheck && check
      ? check.rows.filter((row) => inZone(row, checkZone) && isOpen(row)).length
      : zone.problems;

  const foldButton = <FilterFoldButton folded={folded} onToggle={toggleFold} />;

  return (
    <div className="page page-wide zone-page">
      <BackLink toOrigin to={NETZ_DNS_PATH}>
        DNS-Zonen
      </BackLink>
      <HeadCard
        icon="netzwerk"
        title={<h1 className="mono dns-wrap">{zone.name}</h1>}
        sub="DNS-Zone"
        actions={
          <>
            {canEdit && !onCheck && (
              <button type="button" className="button button-primary" onClick={() => open("neu")}>
                Eintrag anlegen
              </button>
            )}
            <MenuButton
              actions={[
                ...(canEdit && !onCheck
                  ? [
                      {
                        label: "Zone bearbeiten",
                        icon: "bearbeiten",
                        run: () => open("zone"),
                      } as const,
                      {
                        label: "Zonendatei einlesen",
                        icon: "import",
                        run: () => open("datei"),
                      } as const,
                    ]
                  : []),
                {
                  label: "Zonendatei herunterladen",
                  icon: "herunterladen",
                  download: zoneFileUrl(zone.id),
                },
              ]}
            />
          </>
        }
      >
        <ZoneFacts zone={zone} />
      </HeadCard>
      {checked ? (
        <div className="tabs-row zone-tabs">
          <ZoneTabs zone={zone} onCheck={onCheck} open={problems} />
          {foldButton}
        </div>
      ) : (
        <div className="zone-fold">{foldButton}</div>
      )}
      {onCheck ? (
        <FiltersFolded value={folded}>
          <CheckView canEdit={canEdit} isAdmin={isAdmin} zone={checkZone} onLoaded={setCheck} />
        </FiltersFolded>
      ) : (
        <>
          <h2 className="visually-hidden">Einträge</h2>
          {!folded && <ArtBar records={records} value={art} onChange={setArt} />}
          <FiltersFolded value={folded}>
            <FilterBar<Filter>
              search={{
                label: "Suchen",
                value: search,
                placeholder: "Name, Typ, Wert, Gerät oder Notiz …",
                onChange: setSearch,
              }}
              status={
                phone
                  ? { label: "Anzeigen", value: filter, onChange: setFilter, options }
                  : undefined
              }
              onReset={
                filtered || sortGroup.changed
                  ? () => {
                      setSearch("");
                      setFilter("alle");
                      setArt("");
                      sortGroup.reset();
                    }
                  : undefined
              }
              extra={<SortGroupFields state={sortGroup} />}
              moreActive={(art ? 1 : 0) + (!phone && filter !== "alle" ? 1 : 0)}
              more={
                phone ? undefined : (
                  <PickField
                    label="Anzeigen"
                    all={`alle (${records.length})`}
                    value={filter === "alle" ? "" : filter}
                    options={options
                      .filter(
                        ({ value, count }) => value !== "alle" && (count > 0 || value === filter),
                      )
                      .map(({ value, label, count }) => ({ value, label: `${label} (${count})` }))}
                    onChange={(value) => setFilter((value || "alle") as Filter)}
                  />
                )
              }
            />
          </FiltersFolded>
          {records.length > 0 && (
            <div className="list-head">
              <p role="status" className="small budget-muted">
                {filtered ? `${shown.length} von ${records.length}` : records.length} Einträge
              </p>
              <span className="list-head-actions">
                {canEdit && (
                  <button
                    type="button"
                    className="button button-ghost button-dense"
                    onClick={() => selection.toggleVisible(!selection.allVisible)}
                  >
                    {selection.allVisible
                      ? "Auswahl der angezeigten aufheben"
                      : "Angezeigte wählen"}
                  </button>
                )}
                <button
                  type="button"
                  className="button button-ghost button-dense"
                  onClick={() => exportRows(filtered ? shown.map((record) => record.id) : null)}
                >
                  Excel-Export
                </button>
              </span>
            </div>
          )}
          {records.length === 0 && (
            <p className="panel panel-empty">
              Die Zone hat noch keine Einträge.
              {canEdit && " Leg einen an oder lies eine Zonendatei ein."}
            </p>
          )}
          {records.length > 0 && shown.length === 0 && (
            <p className="panel panel-empty">Kein Eintrag passt zu Suche und Filter.</p>
          )}
          {visible.length > 0 && (
            <div
              className="table-wrap card-wrap table-sticky table-adapt"
              tabIndex={0}
              role="region"
              aria-label={`Einträge von ${zone.name}`}
            >
              <table className="table-cards">
                <caption className="visually-hidden">Einträge von {zone.name}</caption>
                <thead>
                  <tr>
                    {canEdit && (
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
                      Name
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="typ">
                      Typ
                    </SortHeader>
                    <th scope="col">Wert</th>
                    <th scope="col">Gerät</th>
                    <th scope="col" className="col-wide">
                      TTL
                    </th>
                    <SortHeader state={sortGroup} sortKey="stand">
                      Stand
                    </SortHeader>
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
                        bucket.rows.map((record) => (
                          <tr
                            key={record.id}
                            {...rowLink({
                              onOpen: () => open(record.id),
                              selected: selectedRecord?.id === record.id,
                            })}
                          >
                            {canEdit && (
                              <td className="col-pick">
                                <input
                                  type="checkbox"
                                  className="check"
                                  aria-label={`${record.name} ${record.type} auswählen`}
                                  checked={selection.has(record.id)}
                                  onChange={(event) =>
                                    selection.toggle(record.id, event.target.checked)
                                  }
                                />
                              </td>
                            )}
                            <th scope="row">
                              <button
                                type="button"
                                className="button-link link-title mono"
                                onClick={() => open(record.id)}
                              >
                                {record.name}
                              </button>
                              {record.note && <div className="cell-sub">{record.note}</div>}
                            </th>
                            <td data-label="Typ">
                              <RecordTypeTag record={record} />
                            </td>
                            <td data-label="Wert" className="mono dns-value">
                              <RecordValue record={record} />
                            </td>
                            <td data-label="Gerät">
                              <DeviceMark behind={record.behind} />
                            </td>
                            <td data-label="TTL" className="col-wide">
                              {record.ttl ?? <span className="budget-muted">Zone</span>}
                            </td>
                            <td data-label="Stand">
                              <span className={RECORD_STATUS_PILL[record.status]}>
                                {RECORD_STATUS_LABELS[record.status]}
                              </span>
                              {record.accepted && (
                                <div className="cell-sub">bewusst so gelassen</div>
                              )}
                              {!record.active && record.status !== "inaktiv" && (
                                <div className="cell-sub">nicht aktiv</div>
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
          <ShowMore
            shown={visible.length}
            total={shown.length}
            onMore={more.more}
            onAll={more.all}
          />
          {canEdit && (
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
                onClick={() => exportRows(selection.ids)}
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
            <BulkDialog<RecordBulk>
              {...bulkActions}
              title={`${noun(selection.count)} bearbeiten`}
              sub="Ein Feld auf einmal."
              dirty={bulkAction !== ""}
              body={editBody}
              action="{n} ändern"
              verb="geändert"
              onClose={closeBulk}
            >
              <Field label="Feld">
                {(control) => (
                  <select
                    {...control}
                    value={bulkAction}
                    onChange={(event) => {
                      setBulkAction(event.target.value as BulkAction);
                      setBulkOn("");
                      setBulkTtl("");
                    }}
                  >
                    <option value="">bitte wählen</option>
                    <option value="ttl">TTL</option>
                    <option value="pruefung">Im Abgleich prüfen</option>
                    <option value="aktiv">Aktiv</option>
                  </select>
                )}
              </Field>
              {bulkAction === "ttl" && (
                <Field label="Neue TTL" hint="Leer lassen: wie die Zone.">
                  {(control) => (
                    <input
                      {...control}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={bulkTtl}
                      aria-invalid={ttlValid ? undefined : true}
                      onChange={(event) => setBulkTtl(event.target.value)}
                    />
                  )}
                </Field>
              )}
              {(bulkAction === "pruefung" || bulkAction === "aktiv") && (
                <Field label="Neuer Wert">
                  {(control) => (
                    <select
                      {...control}
                      value={bulkOn}
                      onChange={(event) => setBulkOn(event.target.value)}
                    >
                      <option value="">bitte wählen</option>
                      <option value="ja">ja</option>
                      <option value="nein">nein</option>
                    </select>
                  )}
                </Field>
              )}
            </BulkDialog>
          )}
          {selectedRecord && (
            <RecordSheet
              zone={zone}
              record={selectedRecord}
              all={records}
              list={shown}
              canEdit={canEdit}
              canCheckMail={canCheckMail}
              onOpen={open}
              onClose={close}
              onEdit={() => {
                setMessage(null);
                setEditing(true);
              }}
              onDelete={() => removeRecord(selectedRecord)}
              onLink={connect}
            />
          )}
          {canEdit && selectedRecord && editing && (
            <RecordForm
              key={`eintrag-${selectedRecord.id}`}
              zone={zone}
              record={selectedRecord}
              types={data.types}
              checkedTypes={data.checked_types}
              onCancel={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                setMessage({ kind: "status", text: "Der Eintrag ist gespeichert." });
                reload();
              }}
            />
          )}
          {canEdit && selected === "neu" && (
            <RecordForm
              key={`neu-${created.round}`}
              zone={zone}
              record={null}
              notice={created.notice}
              types={data.types}
              checkedTypes={data.checked_types}
              onCancel={closeCreate}
              onSaved={(saved, next) => {
                const text = `Der Eintrag ${saved.fqdn} (${saved.type}) ist angelegt.`;
                if (next) {
                  setCreated({ round: created.round + 1, notice: text });
                } else {
                  closeCreate();
                  setMessage({ kind: "status", text });
                }
                reload();
              }}
            />
          )}
          {canEdit && selected === "zone" && (
            <ZoneForm
              zone={zone}
              departments={data.departments}
              canPickContract={data.can_pick_contract}
              onCancel={close}
              onDelete={removeZone}
              onSaved={(_saved, note) => {
                close();
                setMessage({ kind: "status", text: note });
                reload();
              }}
            />
          )}
          {canEdit && selected === "datei" && (
            <DetailSheet label="Zonendatei einlesen" onClose={close}>
              <div className="detail-body">
                <p className="module-label">{zone.name}</p>
                <h2>Zonendatei einlesen</h2>
                <ZoneFileImport
                  zone={zone}
                  onCancel={close}
                  onDone={(note) => {
                    close();
                    setMessage({ kind: "status", text: note });
                    reload();
                  }}
                />
              </div>
            </DetailSheet>
          )}
        </>
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
