import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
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
import { NETZ_CHECK_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  CHECK_LABELS,
  exportZones,
  fetchZones,
  KIND_LABELS,
  zonePath,
  type Zone,
  type ZoneList,
} from "./api";
import { ZoneForm } from "./ZoneForm";

type Filter = "alle" | "oeffentlich" | "intern" | "abweichung";
type Sort = "name" | "art" | "eintraege" | "abweichungen" | "angelegt";
type Group = "keine" | "art" | "pruefung";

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
];
const STEP = 200;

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
    return zone.kind === "intern" ? "Interne Zonen" : "Öffentliche Zonen";
  }
  if (group === "pruefung") {
    return zone.check === "keine" ? "Ohne Prüfung" : "Mit Prüfung";
  }
  return "";
}

/** IT-Bestand › Netz › DNS-Zonen: die Zonen, wie sie sein sollen. */
export function ZonesPage() {
  const [data, setData] = useState<ZoneList | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("alle");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const creating = useSearchParam("auswahl") === "neu";
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-netz-zonen-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "name", up: true },
    group: "keine",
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
  const needle = text(search.trim());
  const shown = all
    .filter(
      (zone) =>
        (filter === "alle" ||
          (filter === "abweichung" ? zone.problems > 0 : zone.kind === filter)) &&
        (needle === "" ||
          [zone.name, zone.provider, zone.note, zone.contract?.title ?? ""].some((value) =>
            text(value).includes(needle),
          )),
    )
    .sort(
      compareStable(compareBy(sortGroup.sort.key), sortGroup.sort.up, (left, right) =>
        left.name.localeCompare(right.name, "de"),
      ),
    );
  if (sortGroup.group !== "keine") {
    const group = sortGroup.group;
    shown.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(STEP, `${needle}|${filter}|${sortGroup.sort.key}|${sortGroup.group}`);
  const visible = shown.slice(0, more.limit);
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
  const filtered = needle !== "" || filter !== "alle";
  const counts = {
    oeffentlich: all.filter((zone) => zone.kind === "oeffentlich").length,
    intern: all.filter((zone) => zone.kind === "intern").length,
    abweichung: all.filter((zone) => zone.problems > 0).length,
  };
  const noun = (count: number) => (count === 1 ? "1 Zone" : `${count} Zonen`);

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1>DNS-Zonen</h1>
          <p className="page-sub">
            Wie die Zonen aussehen sollen. Der <Link to={NETZ_CHECK_PATH}>DNS-Abgleich</Link>{" "}
            vergleicht sie mit dem, was das DNS wirklich antwortet.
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
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Zonen konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && (
        <FilterBar<Filter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Zone, Anbieter, Vertrag oder Notiz …",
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
              { value: "abweichung", label: "Mit Abweichung", count: counts.abweichung },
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
            {filtered ? `${shown.length} von ${all.length}` : all.length} Zonen
          </p>
          <span className="list-head-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                void exportZones(filtered ? shown.map((zone) => zone.id) : null).catch(
                  (problem: unknown) =>
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
                    }),
                )
              }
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
        <p className="panel panel-empty">Keine Zone passt zu Suche und Filter.</p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label="DNS-Zonen"
        >
          <table className="table-cards">
            <caption className="visually-hidden">DNS-Zonen</caption>
            <thead>
              <tr>
                <SortHeader state={sortGroup} sortKey="name">
                  Zone
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="art" className="col-wide">
                  Art
                </SortHeader>
                <th scope="col" className="col-wide">
                  Prüfung <InfoTip term="netz.pruefung" />
                </th>
                <SortHeader state={sortGroup} sortKey="eintraege" className="number">
                  Einträge
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="abweichungen" className="number">
                  Abweichungen
                </SortHeader>
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const groupOpen = groupsOpen.isOpen(bucket.key);
              return (
                <tbody key={bucket.key || "alle"}>
                  {sortGroup.group !== "keine" && (
                    <GroupHead
                      colSpan={5}
                      title={bucket.key}
                      meta={noun(bucket.rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {groupOpen &&
                    bucket.rows.map((zone) => (
                      <tr key={zone.id} {...rowLink({ href: zonePath(zone.id) })}>
                        <th scope="row">
                          <Link to={zonePath(zone.id)} className="link-title mono">
                            {zone.name}
                          </Link>
                          {zone.provider && <div className="cell-sub">{zone.provider}</div>}
                          <div className="cell-sub when-narrow">
                            {KIND_LABELS[zone.kind]} · {CHECK_LABELS[zone.check]}
                          </div>
                        </th>
                        <td data-label="Art" className="col-wide">
                          {KIND_LABELS[zone.kind]}
                        </td>
                        <td data-label="Prüfung" className="col-wide">
                          {CHECK_LABELS[zone.check]}
                        </td>
                        <td data-label="Einträge" className="number">
                          {zone.records}
                        </td>
                        <td data-label="Abweichungen" className="number">
                          {zone.check === "keine" ? (
                            <span className="small budget-muted">–</span>
                          ) : zone.problems > 0 ? (
                            <span className="pill pill-bad">{zone.problems}</span>
                          ) : (
                            <span className="pill pill-ok">0</span>
                          )}
                          {zone.accepted > 0 && (
                            <div className="cell-sub">{zone.accepted} bewusst so gelassen</div>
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
      {data?.can_edit && creating && (
        <DetailSheet label="Zone anlegen" onClose={() => replaceParams({ auswahl: "" })}>
          <div className="detail-body">
            <p className="module-label">DNS-Zone</p>
            <h2>Zone anlegen</h2>
            <ZoneForm
              zone={null}
              canPickContract={false}
              onCancel={() => replaceParams({ auswahl: "" })}
              onSaved={(zone) => {
                setRound((current) => current + 1);
                navigate(zonePath(zone.id));
              }}
            />
          </div>
        </DetailSheet>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
