import { EntrySheet, sheetPaging } from "../../../components/EntrySheet";
import type { SheetPaging } from "../../../components/DetailSheet";
import { CopyButton } from "../../../components/CopyButton";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ColumnResetButton, useColumnResize } from "../../../components/ColumnResize";
import { Loading } from "../../../components/Loading";
import { rowLink } from "../../../components/rowLink";
import { errorText, formatDateTime } from "../../../api";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { FilterBar } from "../../../components/FilterBar";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import {
  ADMIN_FORTIGATE_PATH,
  MONITORING_FORTIGATE_FINDINGS_PATH,
  MONITORING_FORTIGATE_OBJECTS_PATH,
  MONITORING_FORTIGATE_POLICIES_PATH,
  MONITORING_FORTIGATE_UNUSED_PATH,
  RACK_ACCESS_POINTS_PATH,
  RACK_ROLES,
} from "../../../navigation";
import { useSearchParam } from "../../../router";
import { replaceParams } from "./params";
import { useDebounced } from "../../inventory/paged";
import { fetchAccessPointList, stateOf, type ListedPoint } from "../../racks/accessPoints";
import {
  FG_EDITOR,
  fetchFgObjects,
  fetchFgOverview,
  objectsExportUrl,
  refreshFortigate,
  type FgKind,
  type FgObject,
  type FgObjects,
  type FgOverview,
  type FgSyncDevice,
  type FgSyncState,
} from "./api";

/* IT-Monitoring › FortiGate: Übersicht, Policies, Adressen & Dienste. Nur lesend. */

const REFRESH_MS = 60_000;
const LABEL = "IT-Monitoring · FortiGate";

export function useLoaded<T>(load: () => Promise<T>, message: string, deps: unknown[]) {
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

export function FgHead({
  title,
  sub,
  actions,
}: {
  title: string;
  sub: string;
  actions?: ReactNode;
}) {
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

export function RefreshButton() {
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
export function DataBar({ overview }: { overview: FgOverview | null }) {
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

/** Zahl der Access Points einer FortiGate; führt in die Liste, dort nach ihr gesucht */
function DevicePoints({ name, count }: { name: string; count: number }) {
  return count === 0 ? (
    "0"
  ) : (
    <Link to={`${RACK_ACCESS_POINTS_PATH}?q=${encodeURIComponent(name)}`}>
      {count} <span className="visually-hidden">Access Points an {name}</span> ansehen
    </Link>
  );
}

export function FortigateOverviewPage({ roles }: { roles: readonly string[] }) {
  const { data, error } = useLoaded<FgOverview>(
    fetchFgOverview,
    "Die Übersicht konnte nicht geladen werden.",
    [],
  );
  // Die Liste gehört zu „Racks & Kabel“; ohne das Recht bleibt die Übersicht, wie sie war
  const racks = RACK_ROLES.some((role) => roles.includes(role));
  const listed = useLoaded<ListedPoint[] | null>(
    () => (racks ? fetchAccessPointList() : Promise.resolve(null)),
    "",
    [racks],
  ).data;
  const points = listed?.filter((point) => point.device?.firewall) ?? [];
  const away = points.filter((point) => ["offline", "fehlt"].includes(stateOf(point))).length;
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
      {!data && !error && <Loading page />}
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
            {points.length > 0 && (
              <div className="kpi">
                <dt>Access Points</dt>
                <dd className="kpi-number">{points.length}</dd>
                <dd className="small">
                  <span>
                    <Link to={RACK_ACCESS_POINTS_PATH}>Liste öffnen</Link>
                    {away > 0 && (
                      <>
                        {" · "}
                        <Link to={`${RACK_ACCESS_POINTS_PATH}?ansicht=offline`}>
                          {away} offline oder fehlt
                        </Link>
                      </>
                    )}
                  </span>
                </dd>
              </div>
            )}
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
                    {points.length > 0 && <th scope="col">Access Points</th>}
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
                      {points.length > 0 && (
                        <td data-label="Access Points">
                          <DevicePoints
                            name={device.name}
                            count={
                              points.filter((point) => point.device?.firewall === device.name)
                                .length
                            }
                          />
                        </td>
                      )}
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

// --- Suche ---------------------------------------------------------------------------------

export const QUERY_HINT: Record<string, string> = {
  ip: "Gesucht wird nach der IP: Treffer enthalten auch Netze, Bereiche und Gruppen, in denen sie liegt. „all“ zählt dabei nicht mit.",
  port: "Gesucht wird nach dem Port (auch als Policy-ID): Treffer enthalten auch Dienstgruppen. „ALL“ zählt dabei nicht mit.",
  id: "Gesucht wird nach der Policy-ID.",
};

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
  const kindForColumns = useSearchParam("art");
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, `fortigate-objekte-${kindForColumns || "addresses"}`);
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
  const current = data?.rows.find((row) => row.name === selected) ?? null;
  const closeObject = () => replaceParams({ auswahl: "" });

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
              href={objectsExportUrl(kind, q, device, sync)}
              download
            >
              Excel-Export
            </a>
          </>
        }
      />
      <DataBar overview={overview.data} />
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
        <div className="list-head">
          <p className="small fg-count" role="status">
            {data.rows.length === 1 ? "1 Objekt" : `${data.rows.length} Objekte`}
            {data.query && data.query !== "id" && QUERY_HINT[data.query]
              ? ` · ${(QUERY_HINT[data.query] ?? "").replace(" (auch als Policy-ID)", "")}`
              : ""}
          </p>
          {data.rows.length > 0 && <ColumnResetButton state={columns} />}
        </div>
      )}
      {!data && !error && <Loading page />}
      <div className="fg-list">
        {data && data.rows.length === 0 && <p className="empty">Kein Objekt passt zur Auswahl.</p>}
        {data && data.rows.length > 0 && (
          <>
            <div className="table-wrap card-wrap">
              <table
                ref={columnsRef}
                className="table-cards fg-table"
                aria-label={KIND_LABELS[kind]}
              >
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
                      onPick={() => replaceParams({ auswahl: row.name })}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {current && (
        <ObjectDetail
          row={current}
          kind={kind}
          onClose={closeObject}
          paging={sheetPaging(
            data?.rows ?? [],
            (row) => row.name === selected,
            (row) => replaceParams({ auswahl: row.name }),
          )}
        />
      )}
      {data && kind !== "vips" && <SyncBar devices={data.sync_bar} />}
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
          className="button-link link-title fg-pick"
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

/** Art eines einzelnen Objekts */
const KIND_ONE: Record<FgKind, string> = {
  addresses: "Adresse",
  address_groups: "Adressgruppe",
  services: "Dienst",
  service_groups: "Dienstgruppe",
  vips: "VIP",
};

function ObjectDetail({
  row,
  kind,
  paging,
  onClose,
}: {
  row: FgObject;
  kind: FgKind;
  paging: SheetPaging;
  onClose: () => void;
}) {
  const groups = useMemo(
    () => [...new Set(row.devices.flatMap((entry) => entry.groups))].sort(),
    [row],
  );
  const devices = row.devices.map((entry) => entry.device);
  return (
    <EntrySheet
      id={row.name}
      label={`Objekt ${row.name}`}
      onClose={onClose}
      paging={paging}
      icon={kind.startsWith("service") ? "software" : kind === "vips" ? "extern" : "netzwerk"}
      title={row.name}
      sub={KIND_ONE[kind]}
      figures={[
        row.same_value && {
          label: "Wert",
          value: (
            <>
              <span className="mono">{row.value}</span>
              <CopyButton value={row.value} label="Wert kopieren" />
            </>
          ),
        },
        { label: "Verwendet", value: row.uses === 0 ? "nirgends" : `${row.uses}-mal` },
      ]}
      facts={{
        facts: [
          { label: "Geräte", value: devices.join(", ") },
          row.sync
            ? {
                label: "Fabric-Sync",
                value: <span className={SYNC_CLASS[row.sync.state]}>{row.sync.label}</span>,
              }
            : null,
        ],
        note: [...new Set(row.devices.map((entry) => entry.comment).filter(Boolean))].join(" · "),
      }}
      hints={
        row.same_value
          ? []
          : [{ key: "wert", text: "Der Wert ist nicht auf allen Geräten gleich." }]
      }
    >
      {row.same_value ? null : (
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
    </EntrySheet>
  );
}
