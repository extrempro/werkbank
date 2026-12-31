import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useSelection } from "../../components/Bulk";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { LineChart } from "../../components/LineChart";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PageTabs } from "../../components/PageTabs";
import { useReviewSelection } from "../../components/ReviewSheet";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import {
  GroupHead,
  groupedBy,
  SortGroupFields,
  SortHeader,
  sortedBy,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { ADMIN_CONNECTIONS_PATH, NETZ_CHECK_PATH } from "../../navigation";
import { setLeaveGuard, useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  acceptDnsRow,
  acceptMany,
  adoptMany,
  adoptPublic,
  bulkText,
  changeText,
  dailyHistory,
  exportCheck,
  fetchDnsOverview,
  reopenDnsRow,
  runDnsCheckNow,
  type CheckBulkResult,
  type DnsOverview,
  type DnsRow,
  type DnsRun,
} from "./checkApi";
import { BulkAdopt, BulkKeep } from "./CheckBulk";
import { CheckDecided } from "./CheckDecided";
import { CheckTableRow } from "./CheckTableRow";
import { CheckWindow, type Settled } from "./CheckWindow";
import {
  inView,
  isOpen,
  kindOf,
  KINDS,
  searchRows,
  viewFrom,
  VIEWS,
  type DnsView,
} from "./checkRows";

const numbers = new Intl.NumberFormat("de-DE");
const entries = (count: number) =>
  `${numbers.format(count)} ${count === 1 ? "Eintrag" : "Einträge"}`;

type Sort = "name" | "typ" | "unterschied";
type Group = "zone" | "unterschied" | "typ" | "keine";

const SORTS: SortOption<Sort>[] = [
  { key: "name", label: "Eintrag", up: "A bis Z", down: "Z bis A" },
  { key: "typ", label: "Typ", up: "A bis Z", down: "Z bis A" },
  { key: "unterschied", label: "Unterschied", up: "Fehlendes zuerst", down: "Fehlendes zuletzt" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "zone", label: "nach Zone" },
  { key: "unterschied", label: "nach Unterschied" },
  { key: "typ", label: "nach Typ" },
  { key: "keine", label: "nicht gruppieren" },
];
const ZONE_GROUPS = GROUPS.filter((group) => group.key !== "zone");

/** Nach dem Übernehmen und „Jetzt prüfen“: so oft und in diesem Abstand nach dem neuen Lauf sehen. */
const POLL_MS = 5000;
const POLL_MAX = 60;
/** Ab so vielen Zeilen zeigt die Liste nicht alles auf einmal (design.md „Lange Listen“). */
const STEP = 200;

function differenceOf(row: DnsRow): string {
  if (isOpen(row)) {
    return KINDS[kindOf(row)].label;
  }
  if (row.accepted) {
    return "Bewusst so gelassen";
  }
  return row.status === "uebernommen" ? "Wird geprüft" : "In Ordnung";
}

const ORDER = ["fehlt", "werte", "ttl", "unklar"] as const;
const rank = (row: DnsRow) => (isOpen(row) ? ORDER.indexOf(kindOf(row)) : ORDER.length);

function groupOf(row: DnsRow, group: Group): string {
  switch (group) {
    case "zone":
      return row.zone;
    case "typ":
      return row.type;
    case "unterschied":
      return differenceOf(row);
    case "keine":
      return "";
  }
}

/** Lädt den Stand und sieht nach dem nächsten Lauf, solange einer erwartet wird. */
function useOverview() {
  const [data, setData] = useState<DnsOverview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  // „Jetzt prüfen“: wartet, bis es einen neueren Lauf als diesen gibt
  const [waitingAfter, setWaitingAfter] = useState<number | null>(null);
  const [polls, setPolls] = useState(0);

  useEffect(() => {
    let active = true;
    fetchDnsOverview().then(
      (result) => {
        if (active) {
          setData(result);
          setFailed(null);
        }
      },
      (error: unknown) =>
        // Beim Nachsehen im Hintergrund bleibt die Seite stehen, der nächste Versuch folgt
        active &&
        setFailed(
          polls > 0 ? null : errorText(error, "Der DNS-Abgleich konnte nicht geladen werden."),
        ),
    );
    return () => {
      active = false;
    };
    // Ein neuer Zählerstand beim Nachsehen (polls) lädt neu
  }, [round, polls]);

  const waiting =
    data !== null &&
    data.enabled &&
    (data.rows.some((row) => row.status === "uebernommen") ||
      (waitingAfter !== null && (data.last_run?.id ?? 0) <= waitingAfter));
  useEffect(() => {
    if (!waiting || polls >= POLL_MAX) {
      return;
    }
    const timer = window.setTimeout(() => setPolls((value) => value + 1), POLL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, polls]);

  return {
    data,
    failed,
    waiting,
    /** Der erwartete Lauf braucht länger als sonst */
    late: waiting && polls >= POLL_MAX,
    /** Neu laden und danach (wieder) nach dem nächsten Lauf sehen */
    refresh: () => {
      setPolls(0);
      setRound((value) => value + 1);
    },
    awaitRun: () => {
      setWaitingAfter(data?.last_run?.id ?? 0);
      setPolls(0);
    },
  };
}

function StandText({
  data,
  waiting,
  late,
}: {
  data: DnsOverview;
  waiting: boolean;
  late: boolean;
}) {
  if (late) {
    return <>Die neue Prüfung dauert länger als sonst. Lade die Seite später neu.</>;
  }
  if (waiting) {
    return <>Wird gerade neu geprüft. Das Ergebnis erscheint hier von selbst.</>;
  }
  if (!data.result_run) {
    return <>Noch kein Ergebnis.</>;
  }
  const next = data.enabled ? data.next_run_at : null;
  return (
    <>
      Geprüft {formatDateTime(data.result_run.started_at)}
      {next && `, wieder ${formatDateTime(next)}`}
    </>
  );
}

/** Was die Ergebnisse gerade einschränkt: ausgeschaltet, fehlgeschlagen, TTL nur geschätzt */
function Notices({ data, isAdmin }: { data: DnsOverview; isAdmin: boolean }) {
  const last = data.last_run;
  const run = data.result_run;
  return (
    <>
      {!data.enabled && (
        <p className="hint-box">
          Der Abgleich ist ausgeschaltet.{" "}
          {isAdmin ? (
            <>
              Einschalten kannst du ihn unter{" "}
              <Link to={ADMIN_CONNECTIONS_PATH}>Verwaltung › Verbindungen</Link>.
            </>
          ) : (
            "Die Verwaltung schaltet ihn ein."
          )}
        </p>
      )}
      {last?.status === "fehlgeschlagen" && (
        <p role="alert" className="hint-box hint-bad">
          Der letzte Abgleich am {formatDateTime(last.started_at)} ist fehlgeschlagen:{" "}
          {last.error ?? "unbekannter Fehler"}
          {run ? ` Unten steht das Ergebnis vom ${formatDateTime(run.started_at)}.` : ""}
        </p>
      )}
      {run?.ttl_estimated && (
        <p className="hint-box hint-warn">
          <strong>TTLs sind gerade nur geschätzt.</strong> Kein zuständiger Nameserver hat
          geantwortet, vermutlich ist DNS (Port 53, UDP und TCP) nach außen gesperrt. Die Werte
          werden weiter geprüft, aber zu hohe TTLs in der Zone fallen so nicht auf.
        </p>
      )}
    </>
  );
}

function HistoryPanel({ data }: { data: DnsOverview }) {
  const days = dailyHistory(data.history);
  if (days.length < 2) {
    return null;
  }
  const line = (id: "abweichend" | "fehlt" | "fehler", label: string) => ({
    id,
    label,
    values: days.map((entry) => entry.counts[id] ?? 0),
  });
  return (
    <details className="budget-more dns-more dns-panel">
      <summary>Verlauf der letzten 90 Tage</summary>
      <div className="budget-more-body">
        <LineChart
          title="Verlauf der Abweichungen im DNS-Abgleich"
          days={days.map((entry) => entry.day)}
          series={[
            line("abweichend", "Abweichend"),
            line("fehlt", "Fehlt im DNS"),
            line("fehler", "Fehler"),
          ]}
        />
      </div>
    </details>
  );
}

function ExcludedPanel({ run }: { run: DnsRun }) {
  const skipped = Object.entries(run.skipped_types);
  return (
    <details className="budget-more dns-more dns-panel">
      <summary>Was nicht geprüft wird</summary>
      <div className="budget-more-body">
        {run.delegations.length > 0 && (
          <>
            <p>
              Extern verwaltete Subdomains (in der Zone als NS-Delegation eingetragen). Geprüft
              werden nur ihre NS-Einträge:
            </p>
            <ul>
              {run.delegations.map((name) => (
                <li key={name}>
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          </>
        )}
        {skipped.length > 0 && (
          <p>
            Typen, die der Abgleich nicht abfragt:{" "}
            {skipped.map(([type, count]) => `${type} (${count})`).join(", ")}.
          </p>
        )}
        <p>
          Zonen und Einträge ohne Prüfung und öffentlich geprüfte Reverse-Zonen privater Adressen.
        </p>
      </div>
    </details>
  );
}

/** Zone mit den Schlüsseln ihrer geprüften Einträge */
export interface CheckZone {
  name: string;
  keys: ReadonlySet<string>;
}

/** Gehört die Zeile zur Zone? Steht ein Name in zwei Zonen, prüft der Abgleich ihn nur in der
    genaueren; der Eintrag der anderen zeigt denselben Stand und gehört darum dazu. */
export const inZone = (row: DnsRow, zone: CheckZone) =>
  row.zone === zone.name || zone.keys.has(row.key);

interface CheckViewProps {
  canEdit: boolean;
  isAdmin: boolean;
  /** Nur diese Zone, sonst alle */
  zone?: CheckZone;
  /** Bei jedem neuen Stand, für Zahlen außerhalb der Liste; muss stabil bleiben */
  onLoaded?: (data: DnsOverview) => void;
}

/** IT-Bestand › Netz › DNS-Zonen, Reiter „Abgleich“ über alle Zonen */
export function CheckPage({ canEdit, isAdmin }: Pick<CheckViewProps, "canEdit" | "isAdmin">) {
  const [data, setData] = useState<DnsOverview | null>(null);
  return (
    <div className="page page-wide">
      <header className="page-head">
        <p className="module-label">IT-Bestand · Netz</p>
        <h1>DNS-Zonen</h1>
        <p className="page-sub">
          Alle {data?.interval_hours ?? 4} Stunden prüft die Werkbank, ob das DNS die Einträge aus
          den Zonen genau so ausliefert.
        </p>
      </header>
      <PageTabs
        label="DNS-Zonen"
        counts={{ [NETZ_CHECK_PATH]: (data?.rows ?? []).filter(isOpen).length }}
      />
      <CheckView canEdit={canEdit} isAdmin={isAdmin} onLoaded={setData} />
    </div>
  );
}

/** Was im DNS-Abgleich zu klären ist, über alle Zonen oder für eine, und die Entscheidung dazu.
    Bleibt über 80 Zeilen: Liste, Auswahl und Fenster teilen sich einen Stand. */
export function CheckView({ canEdit, isAdmin, zone, onLoaded }: CheckViewProps) {
  const { data, failed, waiting, late, refresh, awaitRun } = useOverview();
  useEffect(() => {
    if (data) {
      onLoaded?.(data);
    }
  }, [data, onLoaded]);
  const view = viewFrom(useSearchParam("ansicht"));
  // Eigener Name: In der Zone teilen sich die Reiter einen Eintrag im Verlauf
  const [query, setQuery] = useKept(zone ? "suche-abgleich" : "suche");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState<"adopt" | "keep" | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  // Gerade im Fenster entschieden, je Eintrag
  const [settled, setSettled] = useState<ReadonlyMap<string, Settled>>(new Map());
  // Reihenfolge zum Blättern: bleibt nach einer Entscheidung stehen, obwohl der Eintrag aus der
  // Liste fällt
  const [queue, setQueue] = useState<string[] | null>(null);

  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: zone ? "werkbank-dns-zone-ansicht" : "werkbank-dns-ansicht",
    sorts: SORTS,
    groups: zone ? ZONE_GROUPS : GROUPS,
    sort: { key: "name", up: true },
    group: zone ? "keine" : "zone",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  const all = (data?.rows ?? []).filter((row) => !zone || inZone(row, zone));
  const byKey = new Map(all.map((row) => [row.key, row]));
  const matching = searchRows(all, query);
  const sorted = sortedBy(
    matching.filter((row) => inView(row, view)),
    sortGroup.sort,
    { name: (row) => row.fqdn, typ: (row) => row.type, unterschied: rank },
    (left, right) => left.key.localeCompare(right.key),
  );
  const ordered = groupedBy(
    sorted,
    sortGroup.group === "keine" ? null : (row) => groupOf(row, sortGroup.group),
  );
  const flat = ordered.flatMap((bucket) => bucket.rows);
  const more = useShowMore(
    STEP,
    [query, view, sortGroup.sort.key, sortGroup.sort.up, sortGroup.group].join("|"),
  );
  const visible = new Set(flat.slice(0, more.limit).map((row) => row.key));
  const buckets = ordered
    .map((bucket) => ({
      key: bucket.key,
      total: bucket.rows.length,
      open: bucket.rows.filter(isOpen).map((row) => row.key),
      rows: bucket.rows.filter((row) => visible.has(row.key)),
    }))
    .filter((bucket) => bucket.rows.length > 0);

  const pickable = canEdit ? flat.filter(isOpen).map((row) => row.key) : [];
  const selection = useSelection<string>(
    pickable.filter((key) => visible.has(key)),
    pickable,
  );
  const picked = selection.ids.flatMap((key) => byKey.get(key) ?? []);

  const queued = queue?.flatMap((key) => byKey.get(key) ?? []) ?? flat;
  const wanted = useSearchParam("auswahl");
  // Ein Link auf einen Eintrag, den die Ansicht nicht zeigt (z. B. inzwischen in Ordnung)
  const target = byKey.get(wanted);
  const review = useReviewSelection(
    target && !queued.includes(target) ? [target] : queued,
    (row) => row.key,
  );
  const current = review.current;
  const at = current ? queued.indexOf(current) : -1;
  const following = [...queued.slice(at + 1), ...queued.slice(0, Math.max(at, 0))].find(isOpen);

  const show = (key: string) => {
    setLeaveGuard(null);
    review.open(key);
  };
  const openRow = (key: string) => {
    setQueue(flat.map((row) => row.key));
    setSettled(new Map());
    review.open(key);
  };
  const setView = (next: DnsView) => replaceParams({ ansicht: next === "offen" ? "" : next });

  const act = (call: () => Promise<void>, failText: string) => {
    setBusy(true);
    setMessage(null);
    call()
      .catch((error: unknown) => setMessage({ kind: "alert", text: errorText(error, failText) }))
      .finally(() => {
        setBusy(false);
        // Auch nach einem Fehler: Vielleicht hat sich der Eintrag inzwischen geändert
        refresh();
      });
  };
  const settle = (row: DnsRow, entry: Omit<Settled, "before">) => {
    setLeaveGuard(null);
    setQueue((old) => old ?? queued.map((item) => item.key));
    setSettled((old) => new Map(old).set(row.key, { ...entry, before: row }));
  };
  const onAdopt = (row: DnsRow, ttl: number | null) =>
    act(async () => {
      const result = await adoptPublic(row, ttl);
      settle(row, {
        kind: "uebernommen",
        ttl: result.ttl,
        text: changeText(result),
        recheck: result.recheck,
      });
    }, "Das ließ sich nicht übernehmen.");
  const onKeep = (row: DnsRow, reason: string) =>
    act(async () => {
      await acceptDnsRow(row, reason);
      settle(row, {
        kind: "gelassen",
        ttl: null,
        text: `Bewusst so gelassen: ${reason}`,
        recheck: true,
      });
    }, "Das ließ sich nicht speichern.");
  const onReopen = (row: { key: string; fqdn: string }) =>
    act(async () => {
      await reopenDnsRow(row.key);
      setSettled((old) => new Map([...old].filter(([key]) => key !== row.key)));
      setMessage({ kind: "status", text: `${row.fqdn} ist wieder offen.` });
    }, "Das ließ sich nicht speichern.");
  const runBulk = (call: Promise<CheckBulkResult>, verb: string) => {
    setBusy(true);
    setBulkError(null);
    call
      .then(
        (result) => {
          setLeaveGuard(null);
          setBulk(null);
          selection.clear();
          setMessage({
            kind: result.skipped.length > 0 ? "alert" : "status",
            text: bulkText(result, verb),
          });
          refresh();
        },
        (error: unknown) => setBulkError(errorText(error, "Das ließ sich nicht speichern.")),
      )
      .finally(() => setBusy(false));
  };
  const onExport = (keys: string[]) =>
    void exportCheck(keys).catch((error: unknown) =>
      setMessage({ kind: "alert", text: errorText(error, "Der Excel-Export ist fehlgeschlagen.") }),
    );
  const onRunNow = () =>
    act(async () => {
      await runDnsCheckNow();
      awaitRun();
    }, "Der Abgleich konnte nicht vorgezogen werden.");

  const countOf = (value: DnsView) => matching.filter((row) => inView(row, value)).length;
  const total = all.filter((row) => inView(row, view)).length;
  const columns = canEdit ? 6 : 5;
  const run = data?.result_run ?? null;

  return (
    <>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!data && !failed && <Loading page />}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {data && (
        <>
          <Notices data={data} isAdmin={isAdmin} />
          <div className="list-head">
            <p className="small" role="status">
              <StandText data={data} waiting={waiting} late={late} />
              {zone && (
                <>
                  {" "}
                  <Link to={NETZ_CHECK_PATH}>Abgleich aller Zonen</Link>
                </>
              )}
            </p>
            {canEdit && data.enabled && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || (waiting && !late)}
                onClick={onRunNow}
              >
                {zone ? "Alle Zonen jetzt prüfen" : "Jetzt prüfen"}
              </button>
            )}
          </div>
          <CheckDecided
            items={(data.decided ?? []).filter((item) => !zone || byKey.has(item.key))}
            canEdit={canEdit}
            busy={busy}
            onReopen={onReopen}
          />
        </>
      )}
      {data && run && (
        <>
          <FilterBar<DnsView>
            search={{
              label: "Suchen",
              placeholder: zone ? "Name, Typ oder Wert" : "Name, Zone, Typ oder Wert",
              value: query,
              onChange: setQuery,
            }}
            status={{
              label: "Einträge filtern",
              value: view,
              onChange: setView,
              options: VIEWS.map((entry) => ({ ...entry, count: countOf(entry.value) })).filter(
                (entry) => entry.value !== "neu" || entry.count > 0 || view === "neu",
              ),
            }}
            onReset={
              query || view !== "offen" || sortGroup.changed
                ? () => {
                    setQuery("");
                    setView("offen");
                    sortGroup.reset();
                  }
                : undefined
            }
            extra={<SortGroupFields state={sortGroup} />}
          />
          <div className="list-head">
            <p role="status" className="small">
              {flat.length === total
                ? entries(total)
                : `${numbers.format(flat.length)} von ${entries(total)}`}
            </p>
            <span className="list-head-actions">
              {pickable.length > 0 && (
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
                disabled={flat.length === 0}
                onClick={() => onExport(flat.map((row) => row.key))}
              >
                Excel-Export
              </button>
            </span>
          </div>
          {flat.length === 0 && (
            <p className="panel panel-empty">
              {view === "offen" && !query
                ? "Nichts zu klären: Zone und DNS stimmen überein."
                : "Keine Einträge für diese Auswahl."}
            </p>
          )}
          {flat.length > 0 && (
            <div
              className="table-wrap card-wrap table-sticky"
              role="region"
              aria-label="Einträge"
              tabIndex={0}
            >
              <table className="table-cards dns-table" aria-label="Einträge im DNS-Abgleich">
                <thead>
                  <tr>
                    {canEdit && (
                      <th scope="col" className="col-pick">
                        <input
                          type="checkbox"
                          className="check"
                          aria-label="Alle angezeigten Einträge auswählen"
                          disabled={pickable.length === 0}
                          checked={selection.allVisible}
                          onChange={(event) => selection.toggleVisible(event.target.checked)}
                        />
                      </th>
                    )}
                    <SortHeader state={sortGroup} sortKey="name" className="dns-col-name">
                      Eintrag
                    </SortHeader>
                    <th scope="col">In der Zone</th>
                    <th scope="col">Im DNS</th>
                    <SortHeader state={sortGroup} sortKey="unterschied" className="dns-col-diff">
                      Unterschied
                    </SortHeader>
                    <th scope="col" className="dns-col-action">
                      <span className="visually-hidden">Aktion</span>
                    </th>
                  </tr>
                </thead>
                {buckets.map((bucket) => {
                  const grouped = sortGroup.group !== "keine";
                  const expanded = !grouped || groupsOpen.isOpen(bucket.key);
                  const allPicked = bucket.open.every(selection.has);
                  return (
                    <tbody key={bucket.key || "alle"}>
                      {grouped && (
                        <GroupHead
                          colSpan={columns}
                          title={bucket.key}
                          meta={entries(bucket.total)}
                          open={expanded}
                          onToggle={() => groupsOpen.toggle(bucket.key)}
                          action={
                            canEdit && bucket.open.length > 1 ? (
                              <button
                                type="button"
                                className="button button-ghost button-dense"
                                onClick={() =>
                                  bucket.open.forEach((key) => selection.toggle(key, !allPicked))
                                }
                              >
                                {allPicked
                                  ? "Auswahl aufheben"
                                  : `Alle ${numbers.format(bucket.open.length)} wählen`}
                              </button>
                            ) : undefined
                          }
                        />
                      )}
                      {expanded &&
                        bucket.rows.map((row) => (
                          <CheckTableRow
                            key={row.key}
                            row={row}
                            canEdit={canEdit}
                            picked={selection.has(row.key)}
                            selected={row.key === review.key}
                            onPick={(on) => selection.toggle(row.key, on)}
                            onOpen={() => openRow(row.key)}
                          />
                        ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
          <ShowMore
            shown={Math.min(more.limit, flat.length)}
            total={flat.length}
            onMore={more.more}
            onAll={more.all}
          />
          <SelectionBar
            selection={selection}
            total={pickable.length}
            noun={["Eintrag", "Einträge"]}
          >
            <button
              type="button"
              className="button button-primary"
              disabled={!picked.some((row) => row.can_adopt)}
              onClick={() => {
                setBulkError(null);
                setBulk("adopt");
              }}
            >
              Stand aus dem DNS übernehmen
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setBulkError(null);
                setBulk("keep");
              }}
            >
              Bewusst so lassen
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onExport(selection.ids)}
            >
              Auswahl exportieren
            </button>
          </SelectionBar>
          {!zone && (
            <>
              <HistoryPanel data={data} />
              <ExcludedPanel run={run} />
            </>
          )}
        </>
      )}
      {current && (
        <CheckWindow
          // Nach der Entscheidung ein neues Fenster: Die Eingaben davor zählen nicht mehr
          key={`${current.key}${settled.has(current.key) ? " entschieden" : ""}`}
          row={current}
          settled={settled.get(current.key)}
          review={review}
          next={following ? { row: following, open: () => show(following.key) } : null}
          canEdit={canEdit}
          busy={busy}
          onAdopt={onAdopt}
          onKeep={onKeep}
          onReopen={onReopen}
        />
      )}
      {bulk === "adopt" && (
        <BulkAdopt
          rows={picked}
          busy={busy}
          error={bulkError}
          onClose={() => setBulk(null)}
          onRun={(jobs) => runBulk(adoptMany(jobs), "übernommen")}
        />
      )}
      {bulk === "keep" && (
        <BulkKeep
          rows={picked}
          busy={busy}
          error={bulkError}
          onClose={() => setBulk(null)}
          onRun={(reason) => runBulk(acceptMany(picked, reason), "bewusst so gelassen")}
        />
      )}
    </>
  );
}
