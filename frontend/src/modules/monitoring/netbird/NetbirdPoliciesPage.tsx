import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../../api";
import { FilterBar } from "../../../components/FilterBar";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import { Loading } from "../../../components/Loading";
import { ADMIN_NETBIRD_PATH } from "../../../navigation";
import { LEVEL_LABELS, LevelPill, NbDataBar, NbHead, useLoaded } from "./NetbirdPages";
import { NbEventTable } from "./NetbirdEvents";
import {
  fetchNbEvents,
  fetchNbPolicies,
  type NbEvent,
  type NbLevel,
  type NbPolicies,
  type NbPolicy,
  type NbSetupKey,
} from "./api";
import { NbAreaPicker, useNetbirdArea } from "./NetbirdArea";

/* IT-Monitoring › NetBird › Richtlinien & Ereignisse. Nur lesend. */

const FINDINGS_SHOWN = 6;
const ROWS_SHOWN = 20;
const EVENTS_PAGE = 50;
const EVENT_DAYS = [7, 30, 90] as const;
const KEY_TYPES: Record<string, string> = {
  reusable: "wiederverwendbar",
  "one-off": "einmalig",
};
const KEY_STATES: Record<string, string> = {
  valid: "gültig",
  expired: "abgelaufen",
  revoked: "widerrufen",
  overused: "aufgebraucht",
};

export function NetbirdPoliciesPage() {
  const choice = useNetbirdArea();
  const { data, error } = useLoaded<NbPolicies>(
    () => fetchNbPolicies(choice.area),
    "Richtlinien und Setup-Keys konnten nicht geladen werden.",
    [choice.area],
  );
  return (
    <div className="page page-wide nb-page">
      <NbHead
        title="Richtlinien & Ereignisse"
        sub="Prüfung der Richtlinien, Setup-Keys und das Ereignisprotokoll von NetBird."
      />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      <NbAreaPicker choice={choice} />
      <NbDataBar data={data} />
      {data?.configured && data.data_at && (
        <>
          <Findings data={data} />
          {/* Setup-Keys gehören keinem Bereich: nur in der Sicht auf alles */}
          {!data.scoped && <SetupKeys data={data} />}
          <Policies data={data} />
          <Events data={data} area={choice.area} />
        </>
      )}
    </div>
  );
}

function Findings({ data }: { data: NbPolicies }) {
  const [level, setLevel] = useState("");
  const [all, setAll] = useState(false);
  const shown = data.findings.filter((item) => !level || item.level === level);
  const visible = all ? shown : shown.slice(0, FINDINGS_SHOWN);
  return (
    <section className="panel" aria-labelledby="nb-pruefung">
      <div className="panel-head nb-panel-head">
        <h2 id="nb-pruefung">
          Prüfung der Richtlinien <InfoTip term="netbird.pruefung" />
        </h2>
        <label className="filter-field">
          Stufe
          <select value={level} onChange={(event) => setLevel(event.target.value)}>
            <option value="">Alle ({data.findings.length})</option>
            {(["kritisch", "warnung", "info"] as NbLevel[]).map((key) => (
              <option key={key} value={key}>
                {LEVEL_LABELS[key]} ({data.findings.filter((item) => item.level === key).length})
              </option>
            ))}
          </select>
        </label>
      </div>
      {!data.policies_available ? (
        <p className="empty">
          NetBird liefert keine Richtlinien. Hat das API-Token Leserecht auf Richtlinien?
        </p>
      ) : shown.length === 0 ? (
        <p className="empty">Keine Auffälligkeiten.</p>
      ) : (
        <ul className="nb-hints">
          {visible.map((item) => (
            <li key={item.key}>
              <LevelPill level={item.level} />
              <div>
                <strong>{item.title}</strong>
                <p className="small">{item.text}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {shown.length > FINDINGS_SHOWN && (
        <p className="detail-body">
          <button type="button" className="button button-secondary" onClick={() => setAll(!all)}>
            {all ? "Weniger anzeigen" : `${shown.length - FINDINGS_SHOWN} weitere anzeigen`}
          </button>
        </p>
      )}
      {data.policies_available && data.server_groups.length === 0 && (
        <p className="detail-body small">
          Für die Prüfung „Zugriff auf Server ohne Posture Check“ trägt ein Admin die Server-Gruppen
          in der Verwaltung unter <Link to={ADMIN_NETBIRD_PATH}>NetBird</Link> ein.
        </p>
      )}
    </section>
  );
}

function expiresText(key: NbSetupKey): string {
  if (key.expires === null || key.days_left === null) {
    return "kein Ablauf";
  }
  if (key.days_left < 0) {
    return `abgelaufen am ${formatDateTime(key.expires)}`;
  }
  if (key.days_left === 0) {
    return "heute";
  }
  return key.days_left === 1 ? "in 1 Tag" : `in ${key.days_left} Tagen`;
}

/** Gültig: aktiv und nicht aufgebraucht. Sortiert nach Ablauf, der nächste zuerst. */
function byExpiry(a: NbSetupKey, b: NbSetupKey): number {
  const left = a.days_left ?? Number.MAX_SAFE_INTEGER;
  const right = b.days_left ?? Number.MAX_SAFE_INTEGER;
  return left - right || a.name.localeCompare(b.name, "de");
}

function usage(key: NbSetupKey): string {
  return key.usage_limit > 0 ? `${key.used_times} von ${key.usage_limit}` : String(key.used_times);
}

function expiryClass(key: NbSetupKey): string | undefined {
  if (key.days_left === null) {
    return undefined;
  }
  if (key.days_left <= 7) {
    return "nb-bad";
  }
  return key.days_left <= 30 ? "nb-warn" : undefined;
}

function SetupKeys({ data }: { data: NbPolicies }) {
  const [all, setAll] = useState(false);
  const valid = data.setup_keys.filter((key) => key.active).sort(byExpiry);
  const old = data.setup_keys
    .filter((key) => !key.active)
    .sort((a, b) => (b.expires ?? "").localeCompare(a.expires ?? ""));
  const soon = valid.filter((key) => key.days_left !== null && key.days_left <= 7).length;
  const rows = all ? valid : valid.slice(0, ROWS_SHOWN);
  return (
    <section className="panel" aria-labelledby="nb-setupkeys">
      <div className="panel-head nb-keys-head">
        <h2 id="nb-setupkeys">
          Setup-Keys <InfoTip term="netbird.setupkey" />
        </h2>
        {data.setup_keys_available && data.setup_keys.length > 0 && (
          <span className="nb-keys-counts">
            <span className="pill pill-ok">{valid.length} gültig</span>
            {soon > 0 && (
              <span className="pill pill-bad">
                {soon === 1 ? "1 läuft" : `${soon} laufen`} in 7 Tagen ab
              </span>
            )}
          </span>
        )}
      </div>
      {!data.setup_keys_available ? (
        <p className="empty">NetBird liefert keine Setup-Keys.</p>
      ) : data.setup_keys.length === 0 ? (
        <p className="empty">In NetBird sind keine Setup-Keys angelegt.</p>
      ) : (
        <>
          {valid.length === 0 ? (
            <p className="empty">Kein Setup-Key ist gerade gültig.</p>
          ) : (
            <div className="table-wrap card-wrap">
              <table className="table-cards fg-table" aria-label="Gültige Setup-Keys">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Art</th>
                    <th scope="col">Gruppen</th>
                    <th scope="col">Läuft ab</th>
                    <th scope="col" className="number">
                      Nutzung
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((key) => (
                    <tr key={key.id}>
                      <th scope="row">{key.name}</th>
                      <td data-label="Art">
                        {KEY_TYPES[key.type] ?? key.type}
                        {key.ephemeral && <span className="fg-sub">kurzlebige Peers</span>}
                      </td>
                      <td data-label="Gruppen">{key.groups.join(", ") || "–"}</td>
                      <td data-label="Läuft ab" className={expiryClass(key)}>
                        {expiresText(key)}
                      </td>
                      <td data-label="Nutzung" className="number">
                        {usage(key)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {valid.length > ROWS_SHOWN && (
            <p className="detail-body">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setAll(!all)}
              >
                {all ? "Weniger anzeigen" : `${valid.length - ROWS_SHOWN} weitere anzeigen`}
              </button>
            </p>
          )}
          {old.length > 0 && (
            <details className="nb-keys-old">
              <summary>
                Abgelaufen, widerrufen oder aufgebraucht{" "}
                <span className="nb-count">{old.length}</span>
              </summary>
              <div className="table-wrap card-wrap">
                <table className="table-cards fg-table" aria-label="Nicht mehr gültige Setup-Keys">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Grund</th>
                      <th scope="col">Ablauf</th>
                      <th scope="col">Gruppen</th>
                      <th scope="col" className="number">
                        Nutzung
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {old.map((key) => (
                      <tr key={key.id}>
                        <th scope="row">{key.name}</th>
                        <td data-label="Grund">
                          <span className="pill pill-neutral">
                            {KEY_STATES[key.state] ?? key.state}
                          </span>
                        </td>
                        <td data-label="Ablauf">
                          {key.expires ? formatDateTime(key.expires) : "kein Ablauf"}
                        </td>
                        <td data-label="Gruppen">{key.groups.join(", ") || "–"}</td>
                        <td data-label="Nutzung" className="number">
                          {usage(key)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

type PolicyView = "gruppiert" | "liste";
type PolicyGroupBy = "praefix" | "ziel" | "quelle" | "status";
type PolicySort = "name" | "name-desc" | "geaendert" | "status" | "ziel" | "quellen";

const VIEWS: { value: PolicyView; label: string }[] = [
  { value: "gruppiert", label: "Gruppiert" },
  { value: "liste", label: "Gesamte Liste" },
];

const GROUP_LABELS: Record<PolicyGroupBy, string> = {
  praefix: "Anfang des Namens",
  ziel: "Ziel-Gruppe",
  quelle: "Quell-Gruppe",
  status: "Status",
};

const SORT_LABELS: Record<PolicySort, string> = {
  name: "Name A–Z",
  "name-desc": "Name Z–A",
  geaendert: "Zuletzt geändert",
  status: "Status (Auffällige zuerst)",
  ziel: "Ziel",
  quellen: "Meiste Quell-Gruppen",
};

const SEGMENT = /[-_ ./]+/;

/**
 * Wie viele Namensteile die Gruppe bilden: die kleinste Tiefe, bei der mehr als eine Gruppe
 * entsteht, aber nicht jede Richtlinie allein steht. Gibt es keine, steht alles in einer Gruppe
 * mit dem gemeinsamen Anfang.
 */
export function prefixDepth(names: readonly string[]): number {
  const parts = names.map((name) => name.split(SEGMENT).filter(Boolean));
  const longest = Math.max(0, ...parts.map((p) => p.length));
  for (let depth = 1; depth < longest; depth += 1) {
    const keys = new Set(parts.map((p) => prefixKey(p, depth)));
    if (keys.size > 1 && keys.size < names.length) {
      return depth;
    }
  }
  return Math.max(1, longest - 1);
}

function prefixKey(parts: string[], depth: number): string {
  return parts.length <= depth ? parts.join("-") : `${parts.slice(0, depth).join("-")}-…`;
}

/** Gruppe nach dem Anfang des Namens in der gewählten Tiefe. */
export function prefixGroup(name: string, depth: number): string {
  return prefixKey(name.split(SEGMENT).filter(Boolean), depth);
}

function postureMissing(policy: NbPolicy): boolean {
  return policy.enabled && policy.posture_checks.length === 0;
}

function statusLabel(policy: NbPolicy): string {
  if (!policy.enabled) {
    return "deaktiviert";
  }
  return postureMissing(policy) ? "aktiv, ohne Posture Check" : "aktiv";
}

function statusRank(policy: NbPolicy): number {
  if (postureMissing(policy)) {
    return 0;
  }
  return policy.enabled ? 2 : 1;
}

const byName = (a: NbPolicy, b: NbPolicy) => a.name.localeCompare(b.name, "de");

const SORTS: Record<PolicySort, (a: NbPolicy, b: NbPolicy) => number> = {
  name: byName,
  "name-desc": (a, b) => byName(b, a),
  geaendert: (a, b) => (b.changed_at ?? "").localeCompare(a.changed_at ?? "") || byName(a, b),
  status: (a, b) => statusRank(a) - statusRank(b) || byName(a, b),
  ziel: (a, b) =>
    (a.destinations[0] ?? "").localeCompare(b.destinations[0] ?? "", "de") || byName(a, b),
  quellen: (a, b) => b.sources.length - a.sources.length || byName(a, b),
};

function matches(policy: NbPolicy, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) {
    return true;
  }
  return [
    policy.name,
    policy.ports,
    ...policy.sources,
    ...policy.destinations,
    ...policy.posture_checks,
  ].some((value) => value.toLowerCase().includes(q));
}

export interface PolicyGroup {
  key: string;
  rows: NbPolicy[];
}

export function groupPolicies(
  policies: readonly NbPolicy[],
  by: PolicyGroupBy,
  common: number,
): PolicyGroup[] {
  const keysOf = (policy: NbPolicy): string[] => {
    if (by === "praefix") {
      return [prefixGroup(policy.name, common)];
    }
    if (by === "ziel") {
      return policy.destinations.length ? policy.destinations : ["ohne Ziel"];
    }
    if (by === "quelle") {
      return policy.sources.length ? policy.sources : ["ohne Quelle"];
    }
    return [statusLabel(policy)];
  };
  const groups = new Map<string, NbPolicy[]>();
  for (const policy of policies) {
    for (const key of keysOf(policy)) {
      groups.set(key, [...(groups.get(key) ?? []), policy]);
    }
  }
  const order =
    by === "status"
      ? (key: string) => ["aktiv, ohne Posture Check", "deaktiviert", "aktiv"].indexOf(key)
      : null;
  return [...groups.entries()]
    .map(([key, rows]) => ({ key, rows: [...rows].sort(byName) }))
    .sort((a, b) => (order ? order(a.key) - order(b.key) : a.key.localeCompare(b.key, "de")));
}

function PolicyRow({ policy }: { policy: NbPolicy }) {
  return (
    <tr>
      <th scope="row">{policy.name}</th>
      <td data-label="Quelle">{policy.sources.join(", ") || "–"}</td>
      <td data-label="Ziel">{policy.destinations.join(", ") || "–"}</td>
      <td data-label="Protokoll · Ports">{policy.ports}</td>
      <td data-label="Posture Checks" className={postureMissing(policy) ? "nb-bad" : undefined}>
        {policy.posture_checks.join(", ") || "keiner"}
      </td>
      <td data-label="Status">
        {policy.enabled ? (
          <span className="pill pill-ok">aktiv</span>
        ) : (
          <span className="pill pill-neutral">
            {policy.disabled_days !== null && policy.disabled_days > 0
              ? `deaktiviert seit ${policy.disabled_days} ${policy.disabled_days === 1 ? "Tag" : "Tagen"}`
              : "deaktiviert"}
          </span>
        )}
      </td>
      <td data-label="Geändert">{policy.changed_at ? formatDateTime(policy.changed_at) : "–"}</td>
    </tr>
  );
}

function Policies({ data }: { data: NbPolicies }) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<PolicyView>("gruppiert");
  const [groupBy, setGroupBy] = useState<PolicyGroupBy>("praefix");
  const [sort, setSort] = useState<PolicySort>("name");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  if (!data.policies_available) {
    return null;
  }
  const common = prefixDepth(data.policies.map((policy) => policy.name));
  const shown = data.policies.filter((policy) => matches(policy, query));
  const groups = view === "gruppiert" ? groupPolicies(shown, groupBy, common) : [];
  const flat = view === "liste" ? [...shown].sort(SORTS[sort]) : [];
  const flatRows = all ? flat : flat.slice(0, ROWS_SHOWN);
  const toggle = (key: string) => {
    const next = new Set(closed);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    setClosed(next);
  };
  const head = (
    <thead>
      <tr>
        <th scope="col">Name</th>
        <th scope="col">Quelle</th>
        <th scope="col">Ziel</th>
        <th scope="col">Protokoll · Ports</th>
        <th scope="col">
          Posture Checks <InfoTip term="netbird.posture" />
        </th>
        <th scope="col">Status</th>
        <th scope="col">
          Geändert <InfoTip term="netbird.geaendert" />
        </th>
      </tr>
    </thead>
  );
  return (
    <section className="panel" aria-labelledby="nb-richtlinien">
      <div className="panel-head">
        <h2 id="nb-richtlinien">
          Richtlinien <span className="nb-count">{data.policies.length}</span>
        </h2>
      </div>
      {data.policies.length === 0 ? (
        <p className="empty">In NetBird sind keine Richtlinien angelegt.</p>
      ) : (
        <>
          <FilterBar
            plain
            search={{
              label: "Richtlinien durchsuchen",
              value: query,
              placeholder: "Name, Gruppe, Port, Posture Check",
              onChange: setQuery,
            }}
            status={{
              label: "Ansicht",
              value: view,
              options: VIEWS,
              onChange: setView,
            }}
            extra={
              view === "gruppiert" ? (
                <label className="filter-field">
                  Gruppieren nach
                  <select
                    value={groupBy}
                    onChange={(event) => setGroupBy(event.target.value as PolicyGroupBy)}
                  >
                    {(Object.keys(GROUP_LABELS) as PolicyGroupBy[]).map((key) => (
                      <option key={key} value={key}>
                        {GROUP_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="filter-field">
                  Sortieren nach
                  <select
                    value={sort}
                    onChange={(event) => setSort(event.target.value as PolicySort)}
                  >
                    {(Object.keys(SORT_LABELS) as PolicySort[]).map((key) => (
                      <option key={key} value={key}>
                        {SORT_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </label>
              )
            }
          />
          <p className="small detail-body nb-policy-count" role="status">
            {shown.length === data.policies.length
              ? `${shown.length} Richtlinien`
              : `${shown.length} von ${data.policies.length} Richtlinien`}
            {view === "gruppiert" &&
              (groupBy === "ziel" || groupBy === "quelle") &&
              " · Richtlinien mit mehreren Gruppen stehen in jeder ihrer Gruppen"}
          </p>
          {shown.length === 0 ? (
            <p className="empty">Keine Richtlinie passt zur Suche.</p>
          ) : (
            <div className="table-wrap card-wrap">
              <table className="table-cards fg-table" aria-label="Richtlinien">
                {head}
                {view === "gruppiert" ? (
                  groups.map((group) => {
                    const open = !closed.has(`${groupBy}:${group.key}`);
                    const bare = group.rows.filter(postureMissing).length;
                    return (
                      <tbody key={group.key}>
                        <tr className="card-group nb-group-row">
                          <th scope="rowgroup" colSpan={7}>
                            <button
                              type="button"
                              className="nb-group-toggle"
                              aria-expanded={open}
                              onClick={() => toggle(`${groupBy}:${group.key}`)}
                            >
                              <span className="nb-group-name">{group.key}</span>
                              <span className="small">
                                {group.rows.length === 1
                                  ? "1 Richtlinie"
                                  : `${group.rows.length} Richtlinien`}
                              </span>
                              {bare > 0 && groupBy !== "status" && (
                                <span className="pill pill-bad">{bare} ohne Posture Check</span>
                              )}
                            </button>
                          </th>
                        </tr>
                        {open &&
                          group.rows.map((policy) => (
                            <PolicyRow key={`${group.key}-${policy.id}`} policy={policy} />
                          ))}
                      </tbody>
                    );
                  })
                ) : (
                  <tbody>
                    {flatRows.map((policy) => (
                      <PolicyRow key={policy.id} policy={policy} />
                    ))}
                  </tbody>
                )}
              </table>
            </div>
          )}
          {view === "liste" && flat.length > ROWS_SHOWN && (
            <p className="detail-body">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setAll(!all)}
              >
                {all ? "Weniger anzeigen" : `${flat.length - ROWS_SHOWN} weitere anzeigen`}
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Events({ data, area }: { data: NbPolicies; area: string }) {
  const [kind, setKind] = useState("");
  const [days, setDays] = useState<number>(7);
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<NbEvent[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchNbEvents({ kind, days, offset: 0, limit: EVENTS_PAGE }, area).then(
      (value) => {
        if (active) {
          setEvents(value.items);
          setTotal(value.total);
          setError(null);
        }
      },
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Ereignisse konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [kind, days, data.data_at, area]);
  const more = () => {
    setBusy(true);
    fetchNbEvents({ kind, days, offset: events?.length ?? 0, limit: EVENTS_PAGE }, area)
      .then((value) => {
        setEvents([...(events ?? []), ...value.items]);
        setTotal(value.total);
      })
      .catch((caught: unknown) =>
        setError(errorText(caught, "Die Ereignisse konnten nicht geladen werden.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <section className="panel" aria-labelledby="nb-ereignisse">
      <div className="panel-head">
        <h2 id="nb-ereignisse">
          Ereignisprotokoll <InfoTip term="netbird.ereignisse" />
        </h2>
      </div>
      {!data.events_available ? (
        <p className="empty">
          NetBird liefert kein Ereignisprotokoll. Hat das API-Token Leserecht auf Ereignisse?
        </p>
      ) : (
        <>
          <FilterBar<string>
            plain
            statusSelect
            status={{
              label: "Art",
              value: kind,
              onChange: (value) => {
                setKind(value);
              },
              options: [
                { value: "", label: "Alle Arten" },
                ...data.categories.map((item) => ({ value: item.value, label: item.label })),
              ],
            }}
            moreActive={days !== 7 ? 1 : 0}
            more={
              <label className="filter-field">
                Zeitraum
                <select
                  value={days}
                  onChange={(event) => {
                    setDays(Number(event.target.value));
                  }}
                >
                  {EVENT_DAYS.map((value) => (
                    <option key={value} value={value}>
                      {value} Tage
                    </option>
                  ))}
                </select>
              </label>
            }
            onReset={
              kind || days !== 7
                ? () => {
                    setKind("");
                    setDays(7);
                  }
                : undefined
            }
          />
          {error && (
            <p role="alert" className="hint-box hint-bad">
              {error}
            </p>
          )}
          {events === null && !error ? (
            <Loading />
          ) : events && events.length === 0 ? (
            <p className="empty">Keine Ereignisse in diesem Zeitraum.</p>
          ) : (
            events && <NbEventTable events={events} label="Ereignisse" />
          )}
          {events && total > events.length && (
            <p className="detail-body">
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={more}
              >
                Mehr anzeigen ({total - events.length} weitere)
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}
