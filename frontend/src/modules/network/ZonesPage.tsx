import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useSelection } from "../../components/Bulk";
import { DeptTag } from "../../components/DeptTag";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PageTabs } from "../../components/PageTabs";
import { DEPT_PARAM, deptOptions, inDept, PickField, usePick } from "../../components/PickFilter";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { TodoCompare, TodoPanel, TodoPill, type TodoItem } from "../../components/TodoPanel";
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
import { NETZ_CHECK_PATH } from "../../navigation";
import { navigate, useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  applyZoneBulk,
  CHECK_LABELS,
  exportZones,
  fetchZones,
  KIND_LABELS,
  previewZoneBulk,
  reverseNet,
  searchRecords,
  zoneCheckPath,
  zonePath,
  type RecordHits,
  type Zone,
  type ZoneList,
} from "./api";
import { fetchDnsOverview, type DnsOverview } from "./checkApi";
import { isOpen } from "./checkRows";
import { DepartmentBulkDialog } from "./DepartmentBulkDialog";
import { ShareBar, type BarPart } from "./UsageBar";
import { ZoneForm } from "./ZoneForm";

type Filter = "alle" | "oeffentlich" | "intern" | "abweichung" | "ohne-abteilung";
type Sort = "name" | "art" | "eintraege" | "abweichungen" | "angelegt";
type Group = "keine" | "art" | "pruefung" | "zustaendig";

const SORTS: SortOption<Sort>[] = [
  { key: "name", label: "Zone", up: "A bis Z", down: "Z bis A" },
  { key: "art", label: "Art", up: "A bis Z", down: "Z bis A" },
  { key: "eintraege", label: "Einträge", up: "wenigste zuerst", down: "meiste zuerst" },
  {
    key: "abweichungen",
    label: "Abweichungen",
    up: "wenigste zuerst",
    down: "meiste zuerst",
  },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "pruefung", label: "nach Prüfung" },
  { key: "zustaendig", label: "nach Abteilung" },
];
const GROUP_ORDER = [
  "Öffentliche Zonen",
  "Interne Zonen",
  "Reverse-Zonen",
  "Mit Prüfung",
  "Ohne Prüfung",
];

/** Stand der Einträge als Balken mit denselben Zahlen in Worten */
function ZoneState({ zone }: { zone: Zone }) {
  if (zone.check === "keine") {
    return <span className="budget-muted">wird nicht geprüft</span>;
  }
  const parts: (BarPart & { word: string })[] = [
    { art: "ok", count: zone.ok, word: zone.ok === 1 ? "stimmt" : "stimmen" },
    {
      art: "abweichend",
      count: zone.differing,
      word: zone.differing === 1 ? "weicht ab" : "weichen ab",
    },
    { art: "gelassen", count: zone.kept, word: "bewusst so" },
    {
      // Auf Wunsch ohne Prüfung, seit dem letzten Abgleich neu oder extern verwaltet
      art: "offen",
      count: zone.records - zone.ok - zone.differing - zone.kept - zone.inactive,
      word: "nicht geprüft",
    },
    { art: "inaktiv", count: zone.inactive, word: "nicht aktiv" },
  ];
  const shown = parts.filter((part) => part.count > 0);
  const total = shown.reduce((sum, part) => sum + part.count, 0);
  return (
    <div className="share">
      {total > 0 && <ShareBar parts={shown} total={total} />}
      <span className="share-text">
        {shown.map((part) => (
          <span
            key={part.art}
            className={
              part.art === "abweichend"
                ? "share-bad"
                : part.art === "ok"
                  ? undefined
                  : "budget-muted"
            }
          >
            {part.count} {part.word}
          </span>
        ))}
        {zone.records === 0 && <span className="budget-muted">keine Einträge</span>}
      </span>
    </div>
  );
}

/** Einträge zur Suche: aus allen Zonen, nicht nur aus den gezeigten. */
function RecordHitList({ found }: { found: RecordHits }) {
  return (
    <section className="panel net-hits" aria-labelledby="dns-treffer">
      <h2 id="dns-treffer">Einträge zur Suche</h2>
      <ul className="net-hit-list">
        {found.hits.map((hit) => (
          <li key={hit.id}>
            <Link to={`${zonePath(hit.zone_id)}?auswahl=${hit.id}`} className="mono dns-wrap">
              {hit.fqdn}
            </Link>
            <span>
              {hit.type}
              {!hit.active && " (nicht aktiv)"}
            </span>
            <span className="small budget-muted mono dns-wrap">{hit.value}</span>
          </li>
        ))}
      </ul>
      {found.more && (
        <p className="small">Es gibt weitere Treffer. Such genauer, um sie zu sehen.</p>
      )}
    </section>
  );
}

const SEARCH_DELAY = 300;
// Mehr nimmt der Server nicht an
const SEARCH_MAX = 120;
const STEP = 200;

const zoneCount = (count: number) => (count === 1 ? "1 Zone" : `${count} Zonen`);
const text = (value: string) => value.toLocaleLowerCase("de");

function compareBy(key: Sort): (left: Zone, right: Zone) => number {
  switch (key) {
    case "name":
      return (left, right) => left.name.localeCompare(right.name, "de");
    case "art":
      return (left, right) => KIND_LABELS[left.kind].localeCompare(KIND_LABELS[right.kind], "de");
    case "eintraege":
      return (left, right) => left.records - right.records;
    case "abweichungen":
      return (left, right) => left.problems - right.problems;
    case "angelegt":
      return (left, right) => left.created_at.localeCompare(right.created_at);
  }
}

function groupOf(zone: Zone, group: Group): string {
  if (group === "art") {
    return isReverse(zone)
      ? "Reverse-Zonen"
      : zone.kind === "intern"
        ? "Interne Zonen"
        : "Öffentliche Zonen";
  }
  if (group === "pruefung") {
    return zone.check === "keine" ? "Ohne Prüfung" : "Mit Prüfung";
  }
  if (group === "zustaendig") {
    return zone.department?.name ?? "Ohne Abteilung";
  }
  return "";
}

const isReverse = (zone: Zone) => /\.(in-addr|ip6)\.arpa$/.test(zone.name);

const isIn = (zone: Zone, filter: Filter) => {
  switch (filter) {
    case "alle":
      return true;
    case "abweichung":
      return zone.problems > 0;
    case "ohne-abteilung":
      return !zone.department;
    default:
      return zone.kind === filter;
  }
};

/** Die Zonen zu Filter, Abteilung und Suche, sortiert und nach Gruppen beisammen */
function zonesFor(
  all: Zone[],
  filter: Filter,
  department: string,
  needle: string,
  sort: { key: Sort; up: boolean },
  group: Group,
): Zone[] {
  const shown = all
    .filter(
      (zone) =>
        isIn(zone, filter) &&
        inDept(department, zone.department?.id) &&
        (needle === "" ||
          [
            zone.name,
            zone.provider,
            zone.note,
            zone.contract?.title ?? "",
            zone.department?.name ?? "",
          ].some((value) => text(value).includes(needle))),
    )
    .sort(
      compareStable(compareBy(sort.key), sort.up, (left, right) =>
        left.name.localeCompare(right.name, "de"),
      ),
    );
  if (group === "zustaendig") {
    // Ohne Abteilung steht am Ende
    shown.sort(
      (left, right) =>
        Number(!left.department) - Number(!right.department) ||
        groupOf(left, group).localeCompare(groupOf(right, group), "de"),
    );
  } else if (group !== "keine") {
    shown.sort(
      (left, right) =>
        GROUP_ORDER.indexOf(groupOf(left, group)) - GROUP_ORDER.indexOf(groupOf(right, group)),
    );
  }
  return shown;
}

/** Einträge stehen nicht in der Liste, darum sucht der Server, kurz nach der letzten Eingabe. */
function useRecordSearch(query: string) {
  const [found, setFound] = useState<RecordHits & { query: string; failed?: boolean }>({
    query: "",
    hits: [],
    more: false,
  });
  useEffect(() => {
    if (query.length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(
      () =>
        searchRecords(query).then(
          (result) => active && setFound({ query, ...result }),
          () => active && setFound({ query, hits: [], more: false, failed: true }),
        ),
      SEARCH_DELAY,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);
  return found;
}

/** Abweichungen aus dem letzten Abgleich als Aufgaben über der Liste */
function todoOf(open: DnsOverview["rows"], all: Zone[], canEdit: boolean): TodoItem[] {
  // Der letzte Abgleich kennt auch Zonen, die es nicht mehr gibt oder die niemand mehr prüft
  const checked = new Map(
    all.filter((zone) => zone.check !== "keine").map((zone) => [zone.name, zone.id]),
  );
  return open.flatMap((row) => {
    const zoneId = checked.get(row.zone);
    return zoneId === undefined
      ? []
      : [
          {
            key: row.key,
            what: `${row.fqdn} ${row.type}`,
            text: (
              <TodoCompare
                sides={[
                  [
                    "Soll",
                    <span className="mono">{row.expected.join(", ") || "kein Eintrag"}</span>,
                  ],
                  [
                    "DNS antwortet",
                    <span className="mono">
                      {row.status === "fehler"
                        ? "mit einem Fehler"
                        : row.public.join(", ") || "nichts"}
                    </span>,
                  ],
                ]}
              />
            ),
            action: canEdit ? "Klären" : "Ansehen",
            run: () => navigate(zoneCheckPath(zoneId, row.key)),
          },
        ];
  });
}

/** IT-Bestand › Netz › DNS-Zonen: die Zonen, wie sie sein sollen. */
export function ZonesPage() {
  const [data, setData] = useState<ZoneList | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useKept("suche");
  const [filter, setFilter] = useState<Filter>("alle");
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [check, setCheck] = useState<DnsOverview | null>(null);
  useEffect(() => {
    let active = true;
    // Ohne den Abgleich bleibt die Liste brauchbar, die Zahlen je Zone stehen trotzdem da
    fetchDnsOverview().then(
      (result) => active && setCheck(result),
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);
  const query = search.trim().slice(0, SEARCH_MAX);
  const found = useRecordSearch(query);
  const creating = useSearchParam("auswahl") === "neu";
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-netz-zonen-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "name", up: true },
    group: "art",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchZones()
      .then((result) => active && setData(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [round]);

  const all = data?.zones ?? [];
  const canEdit = data?.can_edit ?? false;
  const hasDepartments = (data?.departments.length ?? 0) > 0;
  const needle = text(query);
  const shown = zonesFor(all, filter, department, needle, sortGroup.sort, sortGroup.group);
  const ids = (zones: Zone[]) => zones.map((zone) => zone.id);
  const more = useShowMore(
    STEP,
    `${needle}|${filter}|${department}|${sortGroup.sort.key}|${sortGroup.group}`,
  );
  const visible = shown.slice(0, more.limit);
  const selection = useSelection(ids(visible), ids(shown));
  const [bulkOpen, setBulkOpen] = useState(false);
  const exportRows = (chosen: number[] | null) =>
    void exportZones(chosen).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  // Nach Abteilung gruppiert steht sie nur im Kopf der Gruppe
  const byDepartment = sortGroup.group === "zustaendig";
  const columns = 5 + (canEdit ? 1 : 0) + (byDepartment ? 0 : 1);
  const buckets: { key: string; rows: Zone[] }[] = [];
  for (const zone of visible) {
    const key = groupOf(zone, sortGroup.group);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(zone);
    } else {
      buckets.push({ key, rows: [zone] });
    }
  }
  const filtered = needle !== "" || filter !== "alle" || department !== "";
  const counts = {
    oeffentlich: all.filter((zone) => zone.kind === "oeffentlich").length,
    intern: all.filter((zone) => zone.kind === "intern").length,
    abweichung: all.filter((zone) => zone.problems > 0).length,
    ohneAbteilung: all.filter((zone) => !zone.department).length,
  };
  const open = (check?.rows ?? []).filter(isOpen);
  const todo = todoOf(open, all, canEdit);
  const hasHits = found.query === query && query.length >= 2 && found.hits.length > 0;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1>DNS-Zonen</h1>
          <p className="page-sub">
            Wie die Zonen aussehen sollen.{" "}
            {check?.result_run && `Zuletzt geprüft ${formatDateTime(check.result_run.started_at)}.`}
          </p>
        </div>
        {data?.can_edit && (
          <div className="actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => replaceParams({ auswahl: "neu" })}
            >
              Zone anlegen
            </button>
          </div>
        )}
      </header>
      <PageTabs label="DNS-Zonen" counts={{ [NETZ_CHECK_PATH]: open.length }} />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Zonen konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      <TodoPanel items={todo} />
      {data && (
        <FilterBar<Filter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Name, Wert, Zone, Anbieter …",
            onChange: setSearch,
          }}
          status={{
            label: "Anzeigen",
            value: filter,
            onChange: setFilter,
            options: [
              { value: "alle", label: "Alle", count: all.length },
              { value: "oeffentlich", label: "Öffentlich", count: counts.oeffentlich },
              { value: "intern", label: "Intern", count: counts.intern },
              { value: "abweichung", label: "Zu klären", count: counts.abweichung },
              ...(hasDepartments && (counts.ohneAbteilung > 0 || filter === "ohne-abteilung")
                ? [
                    {
                      value: "ohne-abteilung" as const,
                      label: "Ohne Abteilung",
                      count: counts.ohneAbteilung,
                    },
                  ]
                : []),
            ],
          }}
          more={
            (hasDepartments || department !== "") && (
              <PickField
                label="Abteilung"
                value={department}
                options={deptOptions(data.departments)}
                onChange={setDepartment}
              />
            )
          }
          moreActive={department === "" ? 0 : 1}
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
          extra={<SortGroupFields state={sortGroup} />}
        />
      )}
      {hasHits && <RecordHitList found={found} />}
      {found.failed && found.query === query && (
        <p role="alert" className="panel panel-empty">
          Die Suche nach Einträgen hat nicht geklappt. Versuch es gleich noch einmal.
        </p>
      )}
      {data && all.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${all.length}` : all.length} Zonen
          </p>
          <span className="list-head-actions">
            {canEdit && (
              <button
                type="button"
                className="button button-ghost button-dense"
                onClick={() => selection.toggleVisible(!selection.allVisible)}
              >
                {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
              </button>
            )}
            <button
              type="button"
              className="button button-ghost button-dense"
              onClick={() => exportRows(filtered ? ids(shown) : null)}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {data && all.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch keine Zone eingetragen.
          {data.can_edit && " Leg eine an oder lies eine Zonendatei ein."}
        </p>
      )}
      {data && all.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">
          {hasHits
            ? "Keine Zone heißt so, die Treffer oben sind einzelne Einträge."
            : "Keine Zone passt zu Suche und Filter."}
        </p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt table-zones"
          tabIndex={0}
          role="region"
          aria-label="DNS-Zonen"
        >
          <table className="table-cards">
            <caption className="visually-hidden">DNS-Zonen</caption>
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle angezeigten Zonen auswählen"
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey="name">
                  Zone
                </SortHeader>
                {!byDepartment && <th scope="col">Zuständig</th>}
                <SortHeader state={sortGroup} sortKey="eintraege" className="number">
                  Einträge
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="abweichungen">
                  Stand
                </SortHeader>
                <th scope="col" className="col-wide">
                  Geprüft gegen <InfoTip term="netz.pruefung" />
                </th>
                <th scope="col" className="col-wide">
                  Anbieter und Vertrag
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
                      title={
                        byDepartment ? (
                          <DeptTag department={bucket.rows[0]?.department} none={bucket.key} />
                        ) : (
                          bucket.key
                        )
                      }
                      meta={zoneCount(bucket.rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {groupOpen &&
                    bucket.rows.map((zone) => (
                      <tr
                        key={zone.id}
                        data-klaeren={zone.problems > 0 ? "" : undefined}
                        {...rowLink({ href: zonePath(zone.id) })}
                      >
                        {canEdit && (
                          <td className="col-pick">
                            <input
                              type="checkbox"
                              className="check"
                              aria-label={`${zone.name} auswählen`}
                              checked={selection.has(zone.id)}
                              onChange={(event) => selection.toggle(zone.id, event.target.checked)}
                            />
                          </td>
                        )}
                        <th scope="row">
                          <Link to={zonePath(zone.id)} className="link-title mono">
                            {zone.name}
                          </Link>{" "}
                          <TodoPill count={zone.problems} />
                          {reverseNet(zone.name) && (
                            <div className="cell-sub">
                              zu <span className="mono">{reverseNet(zone.name)}</span>,{" "}
                              {KIND_LABELS[zone.kind]}
                            </div>
                          )}
                          <div className="cell-sub when-narrow">
                            {[zone.provider, CHECK_LABELS[zone.check]].filter(Boolean).join(" · ")}
                          </div>
                        </th>
                        {!byDepartment && (
                          <td data-label="Zuständig">
                            {zone.department || hasDepartments ? (
                              <DeptTag department={zone.department} none="ohne Abteilung" />
                            ) : (
                              <span className="budget-muted">–</span>
                            )}
                          </td>
                        )}
                        <td data-label="Einträge" className="number">
                          {zone.records}
                        </td>
                        <td data-label="Stand">
                          <ZoneState zone={zone} />
                        </td>
                        <td data-label="Geprüft gegen" className="col-wide">
                          {zone.check === "keine" ? (
                            <span className="budget-muted">–</span>
                          ) : (
                            CHECK_LABELS[zone.check]
                          )}
                        </td>
                        <td data-label="Anbieter und Vertrag" className="col-wide">
                          {zone.provider || <span className="budget-muted">–</span>}
                          {zone.contract && (
                            <div className="cell-sub">
                              {zone.contract.link ? (
                                <Link to={zone.contract.link}>{zone.contract.title}</Link>
                              ) : (
                                "Vertrag verknüpft"
                              )}
                            </div>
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
      {canEdit && (
        <SelectionBar selection={selection} total={shown.length} noun={["Zone", "Zonen"]}>
          {hasDepartments && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setBulkOpen(true)}
            >
              Bearbeiten
            </button>
          )}
          <button
            type="button"
            className="button button-secondary"
            onClick={() => exportRows(selection.ids)}
          >
            Auswahl exportieren
          </button>
        </SelectionBar>
      )}
      {data && bulkOpen && selection.count > 0 && (
        <DepartmentBulkDialog
          title={`${zoneCount(selection.count)} bearbeiten`}
          ids={selection.ids}
          departments={data.departments}
          preview={previewZoneBulk}
          apply={applyZoneBulk}
          noun={zoneCount}
          failText="Die Zonen ließen sich nicht ändern."
          onExport={() => exportRows(selection.ids)}
          onClose={() => setBulkOpen(false)}
          onDone={() => {
            selection.clear();
            setBulkOpen(false);
            setRound((current) => current + 1);
          }}
          onMessage={setMessage}
        />
      )}
      {data && canEdit && creating && (
        <ZoneForm
          zone={null}
          departments={data.departments}
          canPickContract={false}
          onCancel={() => replaceParams({ auswahl: "" })}
          onSaved={(zone) => {
            setRound((current) => current + 1);
            navigate(zonePath(zone.id));
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
