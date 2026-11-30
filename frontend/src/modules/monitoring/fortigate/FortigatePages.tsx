import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LinkRow, rowLink } from "../../../components/rowLink";
import { errorText, formatDateTime } from "../../../api";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { Segmented } from "../../../components/Field";
import { FilterBar } from "../../../components/FilterBar";
import { tabIds, Tabs } from "../../../components/Tabs";
import { useModal } from "../../../components/nav/useModal";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import {
  ADMIN_FORTIGATE_PATH,
  MONITORING_FORTIGATE_FINDINGS_PATH,
  MONITORING_FORTIGATE_OBJECTS_PATH,
  MONITORING_FORTIGATE_POLICIES_PATH,
  MONITORING_FORTIGATE_UNUSED_PATH,
} from "../../../navigation";
import { useSearchParam } from "../../../router";
import { replaceParams } from "./params";
import { SeverityPill } from "./FortigateFindingsPage";
import { useDebounced } from "../../inventory/paged";
import { age } from "../zabbix/ZabbixPages";
import {
  FG_EDITOR,
  fetchFgObjects,
  fetchFgOverview,
  fetchFgPolicies,
  objectsCsvUrl,
  policiesCsvUrl,
  refreshFortigate,
  type FgKind,
  type FgObject,
  type FgObjects,
  type FgOverview,
  type FgPolicies,
  type FgPolicy,
  type FgPolicyFilter,
  type FgSeverity,
  type FgSyncDevice,
  type FgSyncState,
} from "./api";

/* IT-Monitoring › FortiGate: Übersicht, Policies, Adressen & Dienste. Nur lesend. */

const REFRESH_MS = 60_000;
const LABEL = "IT-Monitoring · FortiGate";

function useLoaded<T>(load: () => Promise<T>, message: string, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const run = () =>
      load().then(
        (value) => {
          if (active) {
            setData(value);
            setError(null);
          }
        },
        (caught: unknown) => active && setError(errorText(caught, message)),
      );
    void run();
    const timer = window.setInterval(() => void run(), REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}

function FgHead({ title, sub, actions }: { title: string; sub: string; actions?: ReactNode }) {
  return (
    <header className="page-head fg-head">
      <div>
        <p className="module-label">{LABEL}</p>
        <h1>{title}</h1>
        <p className="page-sub">{sub}</p>
      </div>
      {actions && <div className="fg-head-actions">{actions}</div>}
    </header>
  );
}

function RefreshButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  return (
    <>
      <button
        type="button"
        className="button button-secondary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          refreshFortigate()
            .then(() =>
              setMessage({
                kind: "status",
                text: "Der Abruf ist angestoßen. Die neuen Daten erscheinen in wenigen Minuten.",
              }),
            )
            .catch((error: unknown) =>
              setMessage({
                kind: "alert",
                text: errorText(error, "Der Abruf konnte nicht angestoßen werden."),
              }),
            )
            .finally(() => setBusy(false));
        }}
      >
        Jetzt abrufen
      </button>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </>
  );
}

/** Stand der Daten und Geräte mit Fehlern, immer sichtbar oben auf jeder Seite. */
function DataBar({ overview }: { overview: FgOverview | null }) {
  if (!overview) {
    return null;
  }
  if (!overview.configured) {
    return (
      <p className="hint-box">
        Es ist noch keine FortiGate eingerichtet. Ein Admin trägt die Geräte in der Verwaltung unter{" "}
        <Link to={ADMIN_FORTIGATE_PATH}>FortiGate</Link> ein.
      </p>
    );
  }
  const times = overview.devices
    .map((device) => device.data_at)
    .filter((value): value is string => Boolean(value))
    .sort();
  const failing = overview.devices.filter((device) => device.last_ok === false);
  return (
    <>
      <p className="small fg-state" role="status">
        {times.length > 0
          ? `Stand ${formatDateTime(times[0] ?? null)} · nur lesend, die Werkbank ändert nichts an den FortiGates`
          : "Noch keine Daten. Der erste Abruf läuft in den nächsten Minuten."}
      </p>
      {failing.length > 0 && (
        <ul className="hint-box hint-warn fg-failing" aria-label="Geräte mit Fehler beim Abruf">
          {failing.map((device) => (
            <li key={device.id}>
              {device.name}: {device.error}
              {device.data_at ? " Angezeigt wird der letzte Stand." : ""}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Leiste „Objekt-Synchronisierung“: je Gerät Rolle und Zahlen. */
export function SyncBar({ devices }: { devices: FgSyncDevice[] }) {
  if (devices.length === 0) {
    return null;
  }
  return (
    <section className="panel fg-sync" aria-labelledby="fg-sync-titel">
      <div className="panel-head">
        <h2 id="fg-sync-titel">Objekt-Synchronisierung</h2>
        <InfoTip term="fortigate.fabric-sync" />
      </div>
      <ul className="fg-sync-list">
        {devices.map((entry) => (
          <li key={entry.device}>
            <strong>{entry.device}</strong> <span className="pill pill-neutral">{entry.role}</span>
            <span className="fg-sub">
              {entry.synchronisiert} synchronisiert · {entry.lokal} lokal
              {entry.abweichend > 0 && (
                <>
                  {" · "}
                  <span className="fg-differs">{entry.abweichend} abweichend</span>
                </>
              )}
              {entry.kandidaten > 0 && ` · ${entry.kandidaten} Kandidaten`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// --- Übersicht ----------------------------------------------------------------------------

export function FortigateOverviewPage({ roles }: { roles: readonly string[] }) {
  const { data, error } = useLoaded<FgOverview>(
    fetchFgOverview,
    "Die Übersicht konnte nicht geladen werden.",
    [],
  );
  return (
    <div className="page page-wide">
      <FgHead
        title="Übersicht"
        sub="Geräte der Security Fabric mit Version, HA und letztem Abruf."
        actions={roles.includes(FG_EDITOR) && data?.configured ? <RefreshButton /> : null}
      />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Wird geladen …</p>}
      <DataBar overview={data} />
      {data?.configured && (
        <>
          <dl className="kpis">
            <div className="kpi">
              <dt>Geräte</dt>
              <dd className="kpi-number">{data.devices.length}</dd>
              <dd className="small">
                {data.reachable === data.devices.length
                  ? "alle erreichbar"
                  : `${data.devices.length - data.reachable} nicht erreichbar`}
              </dd>
            </div>
            <div className="kpi">
              <dt>Policies</dt>
              <dd className="kpi-number">{data.policies}</dd>
              <dd className="small">{data.disabled} deaktiviert</dd>
            </div>
            <div className="kpi">
              <dt>
                Änderungen <InfoTip term="fortigate.aenderungen" />
              </dt>
              <dd className="kpi-number">{data.changes_24h}</dd>
              <dd className="small">neue Konfigurationsstände seit gestern</dd>
            </div>
            <div className="kpi">
              <dt>
                Befunde <InfoTip term="fortigate.befund-stufe" />
              </dt>
              <dd className="kpi-number">
                {data.findings.hoch + data.findings.mittel + data.findings.hinweis}
              </dd>
              <dd className="small">
                <Link to={`${MONITORING_FORTIGATE_FINDINGS_PATH}?stufe=hoch`}>
                  {data.findings.hoch} hoch
                </Link>{" "}
                · {data.findings.mittel} mittel · {data.findings.hinweis} Hinweise
                {data.findings.excepted > 0 && ` · ${data.findings.excepted} Ausnahmen`}
              </dd>
            </div>
          </dl>
          <SyncBar devices={data.sync} />
          <section className="panel" aria-labelledby="fg-geraete">
            <div className="panel-head">
              <h2 id="fg-geraete">Geräte</h2>
            </div>
            <div className="table-wrap card-wrap">
              <table className="table-cards">
                <thead>
                  <tr>
                    <th scope="col">Gerät</th>
                    <th scope="col">Rolle im Fabric</th>
                    <th scope="col">HA</th>
                    <th scope="col">FortiOS</th>
                    <th scope="col">Policies</th>
                    <th scope="col">Letzter Abruf</th>
                  </tr>
                </thead>
                <tbody>
                  {data.devices.map((device) => (
                    <tr key={device.id}>
                      <th scope="row">
                        {device.name}
                        {device.model && <span className="small fg-sub"> {device.model}</span>}
                      </th>
                      <td data-label="Rolle im Fabric">{device.fabric}</td>
                      <td data-label="HA">{device.ha}</td>
                      <td data-label="FortiOS">{device.version || "–"}</td>
                      <td data-label="Policies">{device.policies}</td>
                      <td data-label="Letzter Abruf">
                        {device.last_ok === null ? (
                          "noch keiner"
                        ) : device.last_ok ? (
                          <span className="pill pill-ok">ok</span>
                        ) : (
                          <span className="pill pill-bad">Fehler</span>
                        )}{" "}
                        {device.last_run_at && formatDateTime(device.last_run_at)}
                        {device.notes.length > 0 && (
                          <span className="small fg-notes"> {device.notes.join(" · ")}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

// --- Gemeinsames für Listen ---------------------------------------------------------------

const OPEN_WORDS = new Set(["all", "any"]);

/** Namen einer Policy-Spalte; offene Angaben („all“, „ALL“, „any“) deutlich markiert. */
function Names({
  names,
  open,
  negate = false,
  extra = [],
}: {
  names: string[];
  open: boolean;
  negate?: boolean;
  extra?: string[];
}) {
  const all = [...names, ...extra];
  if (all.length === 0) {
    return <span className="fg-muted">–</span>;
  }
  return (
    <span className={open ? "fg-open" : undefined}>
      {negate && <span className="fg-negate">nicht </span>}
      {all.join(", ")}
      {open && <span className="visually-hidden"> (offen)</span>}
    </span>
  );
}

/** Treffer der Suche nach vorn, damit sie in der gekürzten Liste stehen. */
function ordered(all: string[], query: string): { name: string; hit: boolean }[] {
  const q = query.trim().toLowerCase();
  const items = all.map((name) => ({ name, hit: q.length > 1 && name.toLowerCase().includes(q) }));
  return [...items.filter((item) => item.hit), ...items.filter((item) => !item.hit)];
}

/**
 * Lange Listen (Quelle, Ziel, Dienst) als Liste untereinander: in der Tabelle höchstens drei
 * Einträge und „+ N weitere“, im Detail alle als Liste mit Zahl, ab 12 aufklappbar.
 */
function NameList({
  names,
  open,
  negate = false,
  extra = [],
  query = "",
  limit,
  label,
}: {
  names: string[];
  open: boolean;
  negate?: boolean;
  extra?: string[];
  query?: string;
  /** Tabelle: so viele zeigen, Rest als Zahl; ohne Angabe: Detail mit Aufklappen ab 12 */
  limit?: number;
  label: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const all = ordered([...names, ...extra], query);
  if (all.length === 0) {
    return <span className="fg-muted">–</span>;
  }
  const marked = all.some((item) => OPEN_WORDS.has(item.name.toLowerCase()));
  const cut = limit ?? (expanded ? all.length : DETAIL_LIMIT);
  const shown = all.slice(0, cut);
  const rest = all.length - shown.length;
  return (
    <div className={open && !marked ? "fg-names fg-open-list" : "fg-names"}>
      {negate && <span className="fg-negate">nicht:</span>}
      {limit === undefined && all.length > 1 && (
        <span className="small fg-names-count">{all.length} Einträge</span>
      )}
      <ul aria-label={`${label}${negate ? " (ausgenommen)" : ""}`}>
        {shown.map((item) => {
          const isOpen = OPEN_WORDS.has(item.name.toLowerCase());
          return (
            <li
              key={item.name}
              className={
                [isOpen ? "fg-open" : "", item.hit ? "fg-name-hit" : ""]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
            >
              {item.name}
              {isOpen && <span className="visually-hidden"> (offen)</span>}
            </li>
          );
        })}
      </ul>
      {open && !marked && <span className="visually-hidden"> (offen)</span>}
      {rest > 0 && limit !== undefined && (
        <span className="small fg-names-more">+ {rest} weitere</span>
      )}
      {limit === undefined && all.length > DETAIL_LIMIT && (
        <button
          type="button"
          className="button-link fg-names-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Weniger zeigen" : `Alle ${all.length} zeigen`}
        </button>
      )}
    </div>
  );
}

const TABLE_LIMIT = 3;
const DETAIL_LIMIT = 12;

function actionClass(action: string): string {
  return action === "accept" ? "fg-accept" : "fg-deny";
}

function hits(value: number | null): string {
  return value === null ? "–" : value.toLocaleString("de-DE");
}

function lastUsed(value: string | null): string {
  return value ? `vor ${age(value)}`.replace("vor gerade eben", "gerade eben") : "nie";
}

function selectionKey(row: { device: string; id: number }): string {
  return `${row.device}:${row.id}`;
}

const QUERY_HINT: Record<string, string> = {
  ip: "Gesucht wird nach der IP: Treffer enthalten auch Netze, Bereiche und Gruppen, in denen sie liegt. „all“ zählt dabei nicht mit.",
  port: "Gesucht wird nach dem Port (auch als Policy-ID): Treffer enthalten auch Dienstgruppen. „ALL“ zählt dabei nicht mit.",
  id: "Gesucht wird nach der Policy-ID.",
};

// --- Policies -----------------------------------------------------------------------------

const ACTIONS = [
  { value: "", label: "Alle Aktionen" },
  { value: "accept", label: "accept" },
  { value: "deny", label: "deny" },
];
const STATES = [
  { value: "", label: "Aktiv und deaktiviert" },
  { value: "aktiv", label: "Nur aktive" },
  { value: "deaktiviert", label: "Nur deaktivierte" },
];

type PolicyView = "paare" | "reihenfolge";
type PolicyQuick = "" | "befunde" | "aus" | "kalt" | "offen";

const POLICY_VIEWS: { value: PolicyView; label: string }[] = [
  { value: "paare", label: "Nach Interface-Paar" },
  { value: "reihenfolge", label: "Reihenfolge" },
];

const QUICK: {
  value: Exclude<PolicyQuick, "">;
  label: string;
  test: (row: FgPolicy) => boolean;
}[] = [
  { value: "befunde", label: "Mit Befunden", test: (row) => row.findings.length > 0 },
  { value: "aus", label: "Deaktiviert", test: (row) => !row.status },
  { value: "kalt", label: "Ohne Treffer", test: (row) => row.status && (row.hits ?? 0) === 0 },
  {
    value: "offen",
    label: "„all“ in Quelle, Ziel oder Dienst",
    test: (row) => row.open.srcaddr || row.open.dstaddr || row.open.service,
  },
];

/** So viele Zeilen je Ansicht auf einmal; der Rest über „Weitere anzeigen“. */
const POLICY_ROWS = 200;

function hitsTotal(rows: readonly FgPolicy[]): number {
  return rows.reduce((sum, row) => sum + (row.hits ?? 0), 0);
}

export function FortigatePoliciesPage({ roles }: { roles: readonly string[] }) {
  const overview = useLoaded<FgOverview>(
    fetchFgOverview,
    "Der Stand konnte nicht geladen werden.",
    [],
  );
  const [search, setSearch] = useState(
    () => new URLSearchParams(window.location.search).get("q") ?? "",
  );
  const [device, setDevice] = useState(
    () => new URLSearchParams(window.location.search).get("geraet") ?? "",
  );
  const [action, setAction] = useState("");
  const [state, setState] = useState("");
  const [quick, setQuick] = useState<PolicyQuick>("");
  const [view, setView] = useState<PolicyView>("paare");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = useState(POLICY_ROWS);
  const selected = useSearchParam("auswahl");
  const q = useDebounced(search.trim());
  // Alle Geräte laden: die Reiter zeigen, wie viele Treffer jedes Gerät hat
  const filter: FgPolicyFilter = { q, device: "", pair: "", action, state };
  const { data, error } = useLoaded<FgPolicies>(
    () => fetchFgPolicies(filter),
    "Die Policies konnten nicht geladen werden.",
    [q, action, state],
  );
  const devices = data?.devices ?? [];
  const shownDevice = devices.includes(device) ? device : (devices[0] ?? "");
  const mine = useMemo(
    () => (data?.rows ?? []).filter((row) => row.device === shownDevice),
    [data, shownDevice],
  );
  const quickTest = QUICK.find((entry) => entry.value === quick)?.test;
  const rows = quickTest ? mine.filter(quickTest) : mine;
  const groups = useMemo(() => {
    const byPair = new Map<string, FgPolicy[]>();
    for (const row of rows) {
      byPair.set(row.pair, [...(byPair.get(row.pair) ?? []), row]);
    }
    return [...byPair.entries()];
  }, [rows]);
  const current = data?.rows.find((row) => selectionKey(row) === selected) ?? null;
  const moreActive = [action, state].filter(Boolean).length;

  const pickDevice = (name: string) => {
    setDevice(name);
    setLimit(POLICY_ROWS);
    replaceParams({ geraet: name, auswahl: "" });
  };
  const choose = (row: FgPolicy) => replaceParams({ auswahl: selectionKey(row) });
  const close = () => replaceParams({ auswahl: "" });
  const index = current ? rows.findIndex((row) => selectionKey(row) === selected) : -1;
  const step = (by: number) => {
    const next = rows[index + by];
    if (next) {
      choose(next);
    }
  };
  const toggle = (pair: string) => {
    const key = `${shownDevice}|${pair}`;
    const next = new Set(closed);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    setClosed(next);
  };

  const counts = (name: string) => (data?.rows ?? []).filter((row) => row.device === name).length;
  // Höchstens `limit` Zeilen zeigen, über die offenen Gruppen hinweg
  const parts = new Map<string, FgPolicy[]>();
  let left = limit;
  for (const [pair, list] of groups) {
    if (closed.has(`${shownDevice}|${pair}`)) {
      parts.set(pair, []);
      continue;
    }
    const part = list.slice(0, Math.max(left, 0));
    left -= part.length;
    parts.set(pair, part);
  }
  const flat = rows.slice(0, limit);

  return (
    <div className="page page-wide fg-page">
      <FgHead
        title="Policies"
        sub="Je Gerät in FortiOS-Reihenfolge: Die erste passende Policy greift."
        actions={
          <>
            <a
              className="button button-secondary"
              href={policiesCsvUrl({ ...filter, device: shownDevice })}
              download
            >
              CSV exportieren
            </a>
            {roles.includes(FG_EDITOR) && overview.data?.configured && <RefreshButton />}
          </>
        }
      />
      <DataBar overview={overview.data} />
      {devices.length > 0 && (
        <Tabs
          label="Gerät"
          prefix="fg-policies"
          tabs={devices.map((name) => ({ id: name, label: `${name} (${counts(name)})` }))}
          value={shownDevice}
          onChange={pickDevice}
        />
      )}
      <FilterBar<PolicyQuick>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Name, Adresse, IP wie 10.0.0.1, Port wie 443, #ID",
          onChange: setSearch,
        }}
        status={{
          label: "Zeigen",
          value: quick,
          onChange: setQuick,
          options: [
            { value: "", label: "Alle", count: mine.length },
            ...QUICK.map((entry) => ({
              value: entry.value,
              label: entry.label,
              count: mine.filter(entry.test).length,
            })),
          ],
        }}
        extra={<Segmented label="Ansicht" value={view} options={POLICY_VIEWS} onChange={setView} />}
        moreTitle="Weitere Filter"
        moreActive={moreActive}
        onReset={
          search || moreActive || quick
            ? () => {
                setSearch("");
                setAction("");
                setState("");
                setQuick("");
              }
            : undefined
        }
        more={
          <>
            <label className="filter-field">
              Aktion
              <select value={action} onChange={(event) => setAction(event.target.value)}>
                {ACTIONS.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              Status
              <select value={state} onChange={(event) => setState(event.target.value)}>
                {STATES.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
      />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {data && (
        <p className="small fg-count" role="status">
          {rows.length} von {mine.length} Policies auf {shownDevice || "–"}
          {data.query && QUERY_HINT[data.query] ? ` · ${QUERY_HINT[data.query]}` : ""}
        </p>
      )}
      {!data && !error && <p role="status">Wird geladen …</p>}
      <div
        role={devices.length > 0 ? "tabpanel" : undefined}
        id={devices.length > 0 ? tabIds("fg-policies", shownDevice).panel : undefined}
        aria-labelledby={devices.length > 0 ? tabIds("fg-policies", shownDevice).tab : undefined}
      >
        {data && rows.length === 0 && <p className="empty">Keine Policy passt zur Auswahl.</p>}
        {data && rows.length > 0 && (
          <div className="table-wrap card-wrap fg-policy-wrap">
            <table className="table-cards fg-table fg-policy-table" aria-label="Policies">
              <thead>
                <tr>
                  <th scope="col" className="number">
                    Pos. <InfoTip term="fortigate.position" />
                  </th>
                  <th scope="col">Name</th>
                  <th scope="col">Quelle</th>
                  <th scope="col">Ziel</th>
                  <th scope="col">Dienst</th>
                  <th scope="col">Aktion · NAT</th>
                  <th scope="col" className="number">
                    Treffer
                  </th>
                  <th scope="col">Zuletzt</th>
                </tr>
              </thead>
              {view === "paare" ? (
                groups.map(([pair, list]) => {
                  const open = !closed.has(`${shownDevice}|${pair}`);
                  const part = parts.get(pair) ?? [];
                  return (
                    <tbody key={pair}>
                      <tr className="card-group fg-pair-row">
                        <th scope="rowgroup" colSpan={8}>
                          <button
                            type="button"
                            className="fg-pair-toggle"
                            aria-expanded={open}
                            onClick={() => toggle(pair)}
                          >
                            <span className="fg-pair-name">{pair}</span>
                            <span className="small">
                              {list.length === 1 ? "1 Policy" : `${list.length} Policies`} ·{" "}
                              {hits(hitsTotal(list))} Treffer
                            </span>
                          </button>
                        </th>
                      </tr>
                      {part.map((row) => (
                        <PolicyRow
                          key={selectionKey(row)}
                          row={row}
                          q={q}
                          selected={selectionKey(row) === selected}
                          showPair={false}
                          onPick={() => choose(row)}
                        />
                      ))}
                    </tbody>
                  );
                })
              ) : (
                <tbody>
                  {flat.map((row) => (
                    <PolicyRow
                      key={selectionKey(row)}
                      row={row}
                      q={q}
                      selected={selectionKey(row) === selected}
                      showPair
                      onPick={() => choose(row)}
                    />
                  ))}
                </tbody>
              )}
            </table>
          </div>
        )}
        {rows.length > limit && (
          <p className="detail-body">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setLimit(limit + POLICY_ROWS)}
            >
              Weitere {Math.min(POLICY_ROWS, rows.length - limit)} anzeigen
            </button>
          </p>
        )}
      </div>
      {current && (
        <PolicyDrawer
          row={current}
          onClose={close}
          onPrev={index > 0 ? () => step(-1) : undefined}
          onNext={index >= 0 && index < rows.length - 1 ? () => step(1) : undefined}
        />
      )}
    </div>
  );
}

function PolicyRow({
  row,
  q,
  selected,
  showPair,
  onPick,
}: {
  row: FgPolicy;
  q: string;
  selected: boolean;
  showPair: boolean;
  onPick: () => void;
}) {
  return (
    <LinkRow onOpen={onPick} selected={selected} className={row.status ? "" : "fg-disabled"}>
      <td data-label="Position" className="number fg-pos">
        {row.position}
        <span className="fg-sub">#{row.id}</span>
      </td>
      <th scope="row">
        <button
          type="button"
          className="button-link fg-pick"
          aria-pressed={selected}
          onClick={onPick}
        >
          {row.name || "ohne Namen"}
        </button>
        {!row.status && <span className="pill pill-neutral">deaktiviert</span>}
        {row.findings.length > 0 && (
          <span className="fg-findings">
            <SeverityPill severity={worst(row.findings)} />{" "}
            {row.findings.length === 1 ? "1 Befund" : `${row.findings.length} Befunde`}
          </span>
        )}
        {showPair && (
          <span className="fg-sub">
            <Names names={row.srcintf} open={row.open.srcintf} /> →{" "}
            <Names names={row.dstintf} open={row.open.dstintf} />
          </span>
        )}
        {row.match && row.match !== "Text" && <span className="fg-match">{row.match}</span>}
      </th>
      <td data-label="Quelle">
        <NameList
          label="Quelle"
          names={row.srcaddr}
          open={row.open.srcaddr}
          negate={row.srcaddr_negate}
          query={q}
          limit={TABLE_LIMIT}
        />
      </td>
      <td data-label="Ziel">
        <NameList
          label="Ziel"
          names={row.dstaddr}
          extra={row.internet_service}
          open={row.open.dstaddr}
          negate={row.dstaddr_negate}
          query={q}
          limit={TABLE_LIMIT}
        />
      </td>
      <td data-label="Dienst">
        <NameList
          label="Dienst"
          names={row.service}
          open={row.open.service}
          negate={row.service_negate}
          query={q}
          limit={TABLE_LIMIT}
        />
      </td>
      <td data-label="Aktion · NAT">
        <span className={actionClass(row.action)}>{row.action}</span>
        {row.nat && <span className="fg-sub">{row.nat}</span>}
      </td>
      <td data-label="Treffer" className="number">
        {hits(row.hits)}
      </td>
      <td data-label="Zuletzt">{lastUsed(row.last_used)}</td>
    </LinkRow>
  );
}

/** Detail als Blatt von rechts über der Liste (am Handy volle Breite), mit Blättern. */
function PolicyDrawer({
  row,
  onClose,
  onPrev,
  onNext,
}: {
  row: FgPolicy;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, true, onClose);
  return (
    <div
      className="fg-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="fg-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Detail der Policy"
      >
        <PolicyDetail row={row} onClose={onClose} />
        <div className="fg-drawer-steps">
          <button
            type="button"
            className="button button-secondary"
            disabled={!onPrev}
            onClick={onPrev}
          >
            ‹ Vorherige
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={!onNext}
            onClick={onNext}
          >
            Nächste ›
          </button>
        </div>
      </div>
    </div>
  );
}

const PROFILE_LABELS: Record<string, string> = {
  av: "Virenschutz",
  web: "Web-Filter",
  ips: "IPS",
  app: "Anwendungen",
  dns: "DNS-Filter",
  ssl: "SSL-Prüfung",
  file: "Datei-Filter",
  group: "Profilgruppe",
};

const LOG_LABELS: Record<string, string> = {
  all: "alle Sitzungen",
  utm: "Sicherheitsereignisse",
  disable: "aus",
};

function PolicyDetail({ row, onClose }: { row: FgPolicy; onClose: () => void }) {
  const profiles = Object.entries(row.profiles);
  return (
    <div className="detail-body fg-detail-body">
      <div className="fg-detail-head">
        <div>
          <p className="small fg-sub">
            {row.device} · Policy #{row.id} · Position {row.position}{" "}
            <InfoTip term="fortigate.position" />
          </p>
          <h2 className="fg-detail-title">{row.name || "ohne Namen"}</h2>
        </div>
        <button
          type="button"
          className="button button-secondary fg-detail-close"
          aria-label="Detail schließen"
          title="Detail schließen (Esc)"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <dl className="facts">
        <div>
          <dt>Interfaces</dt>
          <dd>
            <Names names={row.srcintf} open={row.open.srcintf} /> →{" "}
            <Names names={row.dstintf} open={row.open.dstintf} />
          </dd>
        </div>
        <div>
          <dt>Quelle</dt>
          <dd>
            <NameList
              label="Quelle"
              names={row.srcaddr}
              open={row.open.srcaddr}
              negate={row.srcaddr_negate}
            />
            {row.users.length > 0 && (
              <span className="fg-sub">Benutzer: {row.users.join(", ")}</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Ziel</dt>
          <dd>
            <NameList
              label="Ziel"
              names={row.dstaddr}
              extra={row.internet_service}
              open={row.open.dstaddr}
              negate={row.dstaddr_negate}
            />
          </dd>
        </div>
        <div>
          <dt>Dienst</dt>
          <dd>
            <NameList
              label="Dienst"
              names={row.service}
              open={row.open.service}
              negate={row.service_negate}
            />
          </dd>
        </div>
        <div>
          <dt>Aktion · Log</dt>
          <dd>
            <span className={actionClass(row.action)}>{row.action}</span> ·{" "}
            {LOG_LABELS[row.log] ?? (row.log || "–")}
            {!row.status && " · deaktiviert"}
          </dd>
        </div>
        <div>
          <dt>NAT</dt>
          <dd>
            {row.nat || "kein NAT"}
            {row.poolname.length > 0 && ` (${row.poolname.join(", ")})`}
          </dd>
        </div>
        <div>
          <dt>Profile</dt>
          <dd>
            {profiles.length === 0
              ? "keine"
              : profiles
                  .map(([key, value]) => `${PROFILE_LABELS[key] ?? key}: ${value}`)
                  .join(" · ")}
          </dd>
        </div>
        {row.schedule && row.schedule !== "always" && (
          <div>
            <dt>Zeitplan</dt>
            <dd>{row.schedule}</dd>
          </div>
        )}
        <div>
          <dt>
            Treffer <InfoTip term="fortigate.treffer" />
          </dt>
          <dd>
            {hits(row.hits)} · zuletzt {row.last_used ? formatDateTime(row.last_used) : "nie"}
            {row.first_used && (
              <span className="fg-sub">zuerst {formatDateTime(row.first_used)}</span>
            )}
          </dd>
        </div>
        {row.comments && (
          <div>
            <dt>Kommentar</dt>
            <dd className="fg-comment">{row.comments}</dd>
          </div>
        )}
      </dl>
      {row.findings.length > 0 && (
        <section className="fg-detail-findings" aria-label="Befunde zu dieser Policy">
          <h3>Befunde</h3>
          <ul>
            {row.findings.map((item) => (
              <li key={item.code}>
                <SeverityPill severity={item.severity} />{" "}
                <Link
                  to={`${MONITORING_FORTIGATE_FINDINGS_PATH}?geraet=${encodeURIComponent(row.device)}&auswahl=${encodeURIComponent(`${row.device}|${item.code}|policy:${row.id}`)}`}
                >
                  {item.rule}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="small fg-muted">Nur ansehen: Die Werkbank ändert nichts an den FortiGates.</p>
    </div>
  );
}

const SEVERITY_ORDER: FgSeverity[] = ["hoch", "mittel", "hinweis"];

function worst(items: { severity: FgSeverity }[]): FgSeverity {
  return SEVERITY_ORDER.find((level) => items.some((item) => item.severity === level)) ?? "hinweis";
}

// --- Adressen & Dienste -------------------------------------------------------------------

const KIND_LABELS: Record<FgKind, string> = {
  addresses: "Adressen",
  address_groups: "Adressgruppen",
  services: "Dienste",
  service_groups: "Dienstgruppen",
  vips: "VIPs",
};
const KIND_ORDER: FgKind[] = ["addresses", "address_groups", "services", "service_groups", "vips"];

const SYNC_OPTIONS: { value: FgSyncState; label: string }[] = [
  { value: "synchronisiert", label: "synchronisiert" },
  { value: "lokal", label: "lokal" },
  { value: "lokal_mehrfach", label: "lokal, gleicher Name auf mehreren Geräten" },
  { value: "abweichend", label: "Sync abweichend" },
];

const SYNC_CLASS: Record<FgSyncState, string> = {
  synchronisiert: "fg-sync-ok",
  abweichend: "fg-differs",
  lokal: "",
  lokal_mehrfach: "",
};

function isKind(value: string): value is FgKind {
  return (KIND_ORDER as string[]).includes(value);
}

export function FortigateObjectsPage() {
  const overview = useLoaded<FgOverview>(
    fetchFgOverview,
    "Der Stand konnte nicht geladen werden.",
    [],
  );
  const kindParam = useSearchParam("art");
  const kind: FgKind = isKind(kindParam) ? kindParam : "addresses";
  const [search, setSearch] = useState(
    () => new URLSearchParams(window.location.search).get("q") ?? "",
  );
  const [device, setDevice] = useState("");
  const [sync, setSync] = useState("");
  const selected = useSearchParam("auswahl");
  const q = useDebounced(search.trim());
  const { data, error } = useLoaded<FgObjects>(
    () => fetchFgObjects(kind, q, device, sync),
    "Die Objekte konnten nicht geladen werden.",
    [kind, q, device, sync],
  );
  const detailRef = useRef<HTMLElement>(null);
  const current = data?.rows.find((row) => row.name === selected) ?? null;

  return (
    <div className="page page-wide fg-page">
      <FgHead
        title="Adressen & Dienste"
        sub="Objekte aller Geräte, nach Namen zusammengefasst, mit ihren Verwendungen."
        actions={
          <>
            <Link className="button button-secondary" to={MONITORING_FORTIGATE_UNUSED_PATH}>
              Nur unbenutzte anzeigen{data ? ` (${data.unused})` : ""}
            </Link>
            <a
              className="button button-secondary"
              href={objectsCsvUrl(kind, q, device, sync)}
              download
            >
              CSV exportieren
            </a>
          </>
        }
      />
      <DataBar overview={overview.data} />
      {data && kind !== "vips" && <SyncBar devices={data.sync_bar} />}
      <FilterBar<FgKind>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Name, IP, Netz, Port",
          onChange: setSearch,
        }}
        status={{
          label: "Art",
          value: kind,
          onChange: (value) => replaceParams({ art: value, auswahl: "" }),
          options: KIND_ORDER.map((value) => ({
            value,
            label: KIND_LABELS[value],
            count: data ? data.counts[value] : null,
          })),
        }}
        moreActive={[device, sync].filter(Boolean).length}
        onReset={
          search || device || sync
            ? () => {
                setSearch("");
                setDevice("");
                setSync("");
              }
            : undefined
        }
        more={
          <>
            <label className="filter-field">
              Gerät
              <select value={device} onChange={(event) => setDevice(event.target.value)}>
                <option value="">Alle Geräte</option>
                {(data?.devices ?? []).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              Fabric-Sync
              <select value={sync} onChange={(event) => setSync(event.target.value)}>
                <option value="">Alle Zustände</option>
                {SYNC_OPTIONS.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
      />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {data && (
        <p className="small fg-count" role="status">
          {data.rows.length === 1 ? "1 Objekt" : `${data.rows.length} Objekte`}
          {data.query && data.query !== "id" && QUERY_HINT[data.query]
            ? ` · ${(QUERY_HINT[data.query] ?? "").replace(" (auch als Policy-ID)", "")}`
            : ""}
        </p>
      )}
      {!data && !error && <p role="status">Wird geladen …</p>}
      <div className="fg-layout">
        <div className="fg-list">
          {data && data.rows.length === 0 && (
            <p className="empty">Kein Objekt passt zur Auswahl.</p>
          )}
          {data && data.rows.length > 0 && (
            <div className="table-wrap card-wrap">
              <table className="table-cards fg-table" aria-label={KIND_LABELS[kind]}>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Wert</th>
                    <th scope="col">Geräte</th>
                    <th scope="col">Fabric-Sync</th>
                    <th scope="col" className="number">
                      Verwendet
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <ObjectRow
                      key={row.name}
                      row={row}
                      total={data.devices.length}
                      selected={row.name === selected}
                      onPick={() => {
                        replaceParams({ auswahl: row.name });
                        window.setTimeout(() => {
                          if (
                            detailRef.current &&
                            window.matchMedia?.("(max-width: 1023px)").matches
                          ) {
                            detailRef.current.scrollIntoView({ block: "start" });
                          }
                        }, 0);
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <aside ref={detailRef} className="panel fg-detail" aria-label="Detail des Objekts">
          {current ? (
            <ObjectDetail row={current} kind={kind} />
          ) : (
            <p className="small fg-detail-empty">
              Wähle ein Objekt aus der Liste, um Werte je Gerät und die Verwendungen zu sehen.
            </p>
          )}
        </aside>
      </div>
      <p className="small fg-legend">
        Fabric-Sync <InfoTip term="fortigate.fabric-sync" /> · Verwendet{" "}
        <InfoTip term="fortigate.verwendet" />
      </p>
    </div>
  );
}

function ObjectRow({
  row,
  total,
  selected,
  onPick,
}: {
  row: FgObject;
  total: number;
  selected: boolean;
  onPick: () => void;
}) {
  const fabric = row.devices.filter((entry) => entry.fabric).length;
  return (
    <tr {...rowLink({ onOpen: onPick, selected })}>
      <th scope="row">
        <button
          type="button"
          className="button-link fg-pick"
          aria-pressed={selected}
          onClick={onPick}
        >
          {row.name}
        </button>
        {row.match && row.match !== "Text" && <span className="fg-match">{row.match}</span>}
      </th>
      <td data-label="Wert" className={row.same_value ? undefined : "fg-differs"}>
        {row.value}
      </td>
      <td data-label="Geräte">
        {row.devices.length === total && total > 1
          ? `alle ${total}`
          : row.devices.map((entry) => entry.device).join(", ")}
      </td>
      <td data-label="Fabric-Sync">
        {row.sync ? (
          <>
            <span className={SYNC_CLASS[row.sync.state]}>{row.sync.label}</span>
            {row.sync.candidate && <span className="fg-sub">Kandidat für Fabric-Sync</span>}
          </>
        ) : fabric > 0 ? (
          `Fabric-Objekt (${fabric}/${row.devices.length})`
        ) : (
          <span className="fg-muted">Standard oder VIP</span>
        )}
      </td>
      <td data-label="Verwendet" className="number">
        {row.uses}
      </td>
    </tr>
  );
}

function ObjectDetail({ row, kind }: { row: FgObject; kind: FgKind }) {
  const groups = useMemo(
    () => [...new Set(row.devices.flatMap((entry) => entry.groups))].sort(),
    [row],
  );
  const devices = row.devices.map((entry) => entry.device);
  return (
    <div className="detail-body fg-detail-body">
      <p className="small fg-sub">{KIND_LABELS[kind]}</p>
      <h2 className="fg-detail-title">{row.name}</h2>
      {row.same_value ? (
        <p className="fg-value">{row.value}</p>
      ) : (
        <>
          <h3 className="fg-detail-sub">Wert je Gerät</h3>
          <ul className="fg-plain">
            {row.devices.map((entry) => (
              <li key={entry.device}>
                <strong>{entry.device}:</strong> {entry.value}
              </li>
            ))}
          </ul>
        </>
      )}
      {row.member_table && row.member_table.length > 0 && (
        <>
          <h3 className="fg-detail-sub">Mitglieder je Gerät</h3>
          <div className="table-wrap">
            <table className="fg-members">
              <thead>
                <tr>
                  <th scope="col">Mitglied</th>
                  {devices.map((name) => (
                    <th scope="col" key={name}>
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {row.member_table.map((entry) => (
                  <tr key={entry.member}>
                    <th scope="row">{entry.member}</th>
                    {devices.map((name) => (
                      <td key={name} className={entry.devices[name] ? undefined : "fg-missing"}>
                        {entry.devices[name] ? "ja" : "fehlt"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h3 className="fg-detail-sub">Verwendet in</h3>
      {row.used_in.length === 0 && groups.length === 0 ? (
        <p className="small">In keiner Policy und keiner Gruppe.</p>
      ) : (
        <ul className="fg-plain">
          {row.used_in.map((use) => (
            <li key={`${use.device}-${use.id}`}>
              <Link
                to={`${MONITORING_FORTIGATE_POLICIES_PATH}?geraet=${encodeURIComponent(use.device)}&q=%23${use.id}&auswahl=${encodeURIComponent(`${use.device}:${use.id}`)}`}
              >
                {use.device} · Policy #{use.id} {use.name}
              </Link>
              <span className="small fg-sub">
                {use.field}
                {use.via_group ? " (über eine Gruppe)" : ""}
              </span>
            </li>
          ))}
          {groups.map((group) => (
            <li key={`gruppe-${group}`}>
              <Link
                to={`${MONITORING_FORTIGATE_OBJECTS_PATH}?art=${kind.startsWith("service") ? "service_groups" : "address_groups"}&q=${encodeURIComponent(group)}&auswahl=${encodeURIComponent(group)}`}
              >
                Gruppe {group}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {row.devices.some((entry) => entry.comment) && (
        <>
          <h3 className="fg-detail-sub">Kommentar</h3>
          <p className="fg-comment">
            {[...new Set(row.devices.map((entry) => entry.comment).filter(Boolean))].join(" · ")}
          </p>
        </>
      )}
    </div>
  );
}
