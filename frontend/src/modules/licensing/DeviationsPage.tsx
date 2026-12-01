import { useEffect, useRef, useState } from "react";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { errorText, formatDateTime } from "../../api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { rowLink } from "../../components/rowLink";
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
  LICENSING_PACKAGES_PATH,
  LICENSING_POSITIONS_PATH,
  LICENSING_QUOTAS_PATH,
} from "../../navigation";
import { fetchDeviations, refreshPackages, type Deviation, type DeviationList } from "./api";
import { LicensingHead, LicensingReadOnlyNote, useCanEditLicensing } from "./shared";

const PAGE = 200;

type DeviationSort = "art" | "betrifft" | "seit";
type DeviationGroup = "keine" | "art" | "stufe";
type DeviationFilter = "alle" | "warnung" | "hinweis" | "neu";

const SORTS: readonly SortOption<DeviationSort>[] = [
  { key: "art", label: "Art", up: "feste Reihenfolge", down: "umgekehrt" },
  { key: "betrifft", label: "Betrifft", up: "A–Z", down: "Z–A" },
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
];

const GROUPS: readonly GroupOption<DeviationGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "stufe", label: "nach Stufe" },
];

const LEVEL_LABELS = { warnung: "Warnung", hinweis: "Hinweis" } as const;

/** Wohin eine Abweichung führt: zur Stelle, sonst zu den Paketen. */
export function deviationHref(item: Deviation): string {
  if (item.position_id !== null) {
    return `${LICENSING_POSITIONS_PATH}?auswahl=${item.position_id}`;
  }
  return item.quota_id !== null ? LICENSING_QUOTAS_PATH : LICENSING_PACKAGES_PATH;
}

/** M365 › Lizenzverwaltung › Abgleich: Plan gegen Lizenzgruppen in Entra. */
export function DeviationsPage() {
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "lizenz-abgleich");
  const canEdit = useCanEditLicensing();
  const [data, setData] = useState<DeviationList | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<DeviationFilter>("alle");
  const [kind, setKind] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const sortGroup = useSortGroup<DeviationSort, DeviationGroup>({
    storageKey: "werkbank-lizenz-abgleich-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "art", up: true },
    group: "art",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  const load = () =>
    fetchDeviations().then(
      (result) => {
        setData(result);
        setFailed(false);
      },
      () => setFailed(true),
    );

  useEffect(() => {
    void load();
  }, []);

  const entries = data?.entries ?? [];
  const kindOrder = Object.keys(data?.kinds ?? {});
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = entries.filter(
    (item) =>
      (status === "alle" || (status === "neu" ? item.new : item.level === status)) &&
      (kind === "" || item.kind === kind) &&
      (needle === "" ||
        [item.title, item.subject, item.detail].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const compare = (left: Deviation, right: Deviation): number => {
    switch (sortGroup.sort.key) {
      case "betrifft":
        return left.subject.localeCompare(right.subject, "de", { sensitivity: "base" });
      case "seit":
        return (left.first_seen ?? "").localeCompare(right.first_seen ?? "");
      default:
        return kindOrder.indexOf(left.kind) - kindOrder.indexOf(right.kind);
    }
  };
  const ordered = [...shown].sort(
    compareStable(compare, sortGroup.sort.up, (left, right) => left.key.localeCompare(right.key)),
  );
  const visible = ordered.slice(0, limit);
  const buckets: { key: string; title: string; rows: Deviation[] }[] = [];
  if (sortGroup.group === "keine") {
    buckets.push({ key: "", title: "", rows: visible });
  } else {
    const keys =
      sortGroup.group === "art" ? kindOrder : (["warnung", "hinweis"] as readonly string[]);
    for (const key of keys) {
      const rows = visible.filter((item) =>
        sortGroup.group === "art" ? item.kind === key : item.level === key,
      );
      if (rows.length) {
        buckets.push({
          key,
          title:
            sortGroup.group === "art"
              ? (data?.kinds[key] ?? key)
              : LEVEL_LABELS[key as keyof typeof LEVEL_LABELS],
          rows,
        });
      }
    }
  }
  const filtered = needle !== "" || status !== "alle" || kind !== "";
  const counts = {
    warnung: entries.filter((item) => item.level === "warnung").length,
    hinweis: entries.filter((item) => item.level === "hinweis").length,
    neu: entries.filter((item) => item.new).length,
  };

  const refresh = () => {
    setBusy(true);
    refreshPackages()
      .then(() => load())
      .then(() => setMessage({ kind: "status", text: "Der Abgleich mit Entra ist aktuell." }))
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Abgleich mit Entra ist fehlgeschlagen."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="page page-wide fg-page">
      <LicensingHead
        title="Abgleich"
        sub="Wo die Planung und die Lizenzgruppen in Entra nicht zusammenpassen. Die Werkbank gleicht stündlich ab und ändert nichts in Entra."
        actions={
          canEdit ? (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={refresh}
            >
              {busy ? "Wird abgeglichen …" : "Jetzt abgleichen"}
            </button>
          ) : undefined
        }
      />
      <LicensingReadOnlyNote />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Der Abgleich konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && (
        <p className="small fg-count">
          {data.fetched_at
            ? `Stand der Lizenzgruppen: ${formatDateTime(data.fetched_at)}`
            : "Die Lizenzgruppen wurden noch nicht gelesen."}{" "}
          <InfoTip term="lizenzen.abgleich" />
        </p>
      )}
      {data && entries.length === 0 && (
        <p className="panel panel-empty">Planung und Entra passen zusammen.</p>
      )}
      {data && entries.length > 0 && (
        <FilterBar<DeviationFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Person, Stelle oder Paket",
            onChange: (value) => {
              setSearch(value);
              setLimit(PAGE);
            },
          }}
          status={{
            label: "Stufe",
            value: status,
            onChange: (value) => {
              setStatus(value);
              setLimit(PAGE);
            },
            options: [
              { value: "alle", label: "Alle", count: entries.length },
              { value: "warnung", label: "Warnungen", count: counts.warnung },
              { value: "hinweis", label: "Hinweise", count: counts.hinweis },
              { value: "neu", label: "Neu", count: counts.neu },
            ],
          }}
          moreActive={kind ? 1 : 0}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setStatus("alle");
                  setKind("");
                  setLimit(PAGE);
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
          more={
            <label className="filter-field">
              Art
              <select value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="">alle</option>
                {kindOrder.map((key) => (
                  <option key={key} value={key}>
                    {data.kinds[key]}
                  </option>
                ))}
              </select>
            </label>
          }
        />
      )}
      {data && entries.length > 0 && (
        <p className="small fg-count" role="status">
          {filtered ? `${shown.length} von ${entries.length}` : entries.length}{" "}
          {entries.length === 1 ? "Abweichung" : "Abweichungen"}
        </p>
      )}
      {entries.length > 0 && shown.length === 0 && (
        <p className="empty">Keine Abweichung passt zu Suche und Filter.</p>
      )}
      {shown.length > 0 && (
        <>
          <ColumnResetButton state={columns} />
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Abweichungen"
            tabIndex={0}
          >
            <table ref={columnsRef} className="table-cards fg-table" aria-label="Abweichungen">
              <thead>
                <tr>
                  <SortHeader state={sortGroup} sortKey="art">
                    Art
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="betrifft">
                    Betrifft
                  </SortHeader>
                  <th scope="col">Einzelheiten</th>
                  <SortHeader state={sortGroup} sortKey="seit">
                    Seit
                  </SortHeader>
                </tr>
              </thead>
              {buckets.map((bucket) => (
                <tbody key={bucket.key || "alle"}>
                  {bucket.key && (
                    <GroupHead
                      colSpan={4}
                      title={bucket.title}
                      meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Abweichung" : "Abweichungen"}`}
                      open={groupsOpen.isOpen(bucket.key)}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {(bucket.key && !groupsOpen.isOpen(bucket.key) ? [] : bucket.rows).map((item) => (
                    <tr key={item.key} {...rowLink({ href: deviationHref(item) })}>
                      <td data-label="Art">
                        <span
                          className={item.level === "warnung" ? "pill pill-bad" : "pill pill-info"}
                        >
                          {LEVEL_LABELS[item.level]}
                        </span>{" "}
                        {item.title}
                      </td>
                      <th scope="row">
                        <Link to={deviationHref(item)} className="row-title">
                          {item.subject}
                        </Link>
                      </th>
                      <td data-label="Einzelheiten">{item.detail}</td>
                      <td data-label="Seit" className="nowrap">
                        {item.first_seen ? formatDateTime(item.first_seen) : "–"}
                        {item.new && (
                          <>
                            {" "}
                            <span className="pill pill-todo">neu</span>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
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
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
