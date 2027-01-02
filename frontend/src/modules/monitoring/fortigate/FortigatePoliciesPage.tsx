import { sheetPaging } from "../../../components/EntrySheet";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ColumnResetButton, useColumnResize } from "../../../components/ColumnResize";
import { Segmented } from "../../../components/Field";
import { FilterBar } from "../../../components/FilterBar";
import { InfoTip } from "../../../components/InfoTip";
import { Loading } from "../../../components/Loading";
import { useSortGroup, type GroupOption, type SortOption } from "../../../components/SortGroup";
import { tabIds, Tabs } from "../../../components/Tabs";
import { useSearchParam } from "../../../router";
import { useDebounced } from "../../inventory/paged";
import { DataBar, FgHead, QUERY_HINT, RefreshButton, useLoaded } from "./FortigatePages";
import { FiltersFolded, useFilterFold } from "../../../components/filterFold";
import { FilterFoldButton } from "../../../components/FilterFoldButton";
import { PolicyDrawer } from "./PolicyDrawer";
import { ImplicitDeny, PolicyGroupHead, PolicyHead, PolicyRow } from "./PolicyParts";
import {
  FG_EDITOR,
  fetchFgOverview,
  fetchFgPolicies,
  policiesExportUrl,
  type FgOverview,
  type FgPolicies,
  type FgPolicy,
  type FgPolicyFilter,
} from "./api";
import { replaceParams } from "./params";
import { byPair, bySection, selectionKey, type PolicyBlock, type PolicyView } from "./policies";

/* IT-Monitoring › FortiGate › Policies: je Gerät nach Sequence Group, Interface-Paar oder
   durchgehend, Detail als Blatt von rechts. Nur lesend. */

const ACTIONS = [
  { value: "", label: "Alle Aktionen" },
  { value: "accept", label: "Erlaubt" },
  { value: "deny", label: "Gesperrt" },
];
const STATES = [
  { value: "", label: "Aktiv und deaktiviert" },
  { value: "aktiv", label: "Nur aktive" },
  { value: "deaktiviert", label: "Nur deaktivierte" },
];

type PolicyQuick = "" | "befunde" | "aus" | "kalt" | "offen";

const VIEWS: readonly GroupOption<PolicyView>[] = [
  { key: "gruppe", label: "Nach Gruppe" },
  { key: "paare", label: "Nach Interface-Paar" },
  { key: "keine", label: "Ohne Gruppen" },
];
/** Die Reihenfolge des Geräts ist fest, sie entscheidet, welche Policy greift. */
const SORTS: readonly SortOption<"position">[] = [
  { key: "position", label: "Position", up: "erste zuerst", down: "letzte zuerst" },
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

/**
 * Höhe des Spaltenkopfs für die Gruppenköpfe, die darunter stehen bleiben. Sie hängt von Schrift
 * und Spaltenbreite ab und lässt sich nicht fest vorgeben.
 */
function useHeadHeight(table: RefObject<HTMLTableElement | null>, ready: boolean) {
  useEffect(() => {
    const node = table.current;
    const head = node?.tHead;
    if (!ready || !node || !head || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() =>
      node.style.setProperty("--fg-kopf", `${head.offsetHeight}px`),
    );
    observer.observe(head);
    return () => observer.disconnect();
  }, [table, ready]);
}

/** So viele Zeilen je Block zeigen, dass über die offenen Blöcke hinweg `limit` nicht überschritten wird. */
function cutBlocks(
  blocks: readonly PolicyBlock[],
  isOpen: (block: PolicyBlock) => boolean,
  limit: number,
): Map<string, FgPolicy[]> {
  const parts = new Map<string, FgPolicy[]>();
  let left = limit;
  for (const block of blocks) {
    const part = isOpen(block) ? block.rows.slice(0, Math.max(left, 0)) : [];
    left -= part.length;
    parts.set(block.key, part);
  }
  return parts;
}

export function FortigatePoliciesPage({ roles }: { roles: readonly string[] }) {
  const columnsRef = useRef<HTMLTableElement>(null);
  const [folded, toggleFold] = useFilterFold("werkbank-fortigate-policies-filter-ansicht");
  const columns = useColumnResize(columnsRef, "fortigate-policies");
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
  const [showContents, setShowContents] = useState(false);
  const layout = useSortGroup<"position", PolicyView>({
    storageKey: "werkbank-fortigate-policies-ansicht",
    sorts: SORTS,
    groups: VIEWS,
    sort: { key: "position", up: true },
    group: "gruppe",
  });
  const view = layout.group;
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
  const sections = data?.sections[shownDevice];
  const blocks =
    view === "gruppe" ? bySection(rows, sections ?? []) : view === "paare" ? byPair(rows) : [];
  // In dieser Reihenfolge stehen die Zeilen da, danach blättert auch das Detail
  const ordered = view === "keine" ? rows : blocks.flatMap((block) => block.rows);
  const current = data?.rows.find((row) => selectionKey(row) === selected) ?? null;
  const moreActive = [action, state].filter(Boolean).length;

  const pickDevice = (name: string) => {
    setDevice(name);
    setLimit(POLICY_ROWS);
    replaceParams({ geraet: name, auswahl: "" });
  };
  const choose = (row: FgPolicy) => replaceParams({ auswahl: selectionKey(row) });
  const close = () => replaceParams({ auswahl: "" });
  const closedKey = (block: PolicyBlock) => `${shownDevice}|${block.key}`;
  const isOpen = (block: PolicyBlock) => !closed.has(closedKey(block));
  const anyOpen = blocks.some(isOpen);
  const setOpen = (list: readonly PolicyBlock[], open: boolean) => {
    const next = new Set(closed);
    for (const block of list) {
      if (open) {
        next.delete(closedKey(block));
      } else {
        next.add(closedKey(block));
      }
    }
    setClosed(next);
  };

  const counts = (name: string) => (data?.rows ?? []).filter((row) => row.device === name).length;
  const parts = cutBlocks(blocks, isOpen, limit);
  // Zeilen in zugeklappten Blöcken zählen nicht für „Weitere anzeigen“
  const openRows =
    view === "keine" ? rows.length : blocks.filter(isOpen).flatMap((block) => block.rows).length;
  const contents = data?.contents[shownDevice];
  const filtered = Boolean(q || moreActive || quick);
  const noGroups = view === "gruppe" && sections?.every((section) => !section.name);
  useHeadHeight(columnsRef, rows.length > 0);
  const policyRow = (row: FgPolicy) => (
    <PolicyRow
      key={selectionKey(row)}
      row={row}
      q={q}
      selected={selectionKey(row) === selected}
      showGroup={view !== "gruppe"}
      contents={showContents ? contents : undefined}
      onPick={() => choose(row)}
    />
  );

  return (
    <div className="page page-wide fg-page">
      <FgHead
        title="Policies"
        sub="Je Gerät in FortiOS-Reihenfolge: Die erste passende Policy greift."
        actions={
          <>
            <a
              className="button button-secondary"
              href={policiesExportUrl({ ...filter, device: shownDevice })}
              download
            >
              Excel-Export
            </a>
            {roles.includes(FG_EDITOR) && overview.data?.configured && <RefreshButton />}
          </>
        }
      />
      <DataBar overview={overview.data} />
      <FiltersFolded value={folded}>
        {devices.length > 0 && (
          <div className="tabs-row">
            <Tabs
              label="Gerät"
              prefix="fg-policies"
              tabs={devices.map((name) => ({ id: name, label: `${name} (${counts(name)})` }))}
              value={shownDevice}
              onChange={pickDevice}
            />
            <FilterFoldButton folded={folded} onToggle={toggleFold} />
          </div>
        )}
        <FilterBar<PolicyQuick>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Name, IP, Port, #ID",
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
          extra={
            <Segmented
              label="Ansicht"
              info={<InfoTip term="fortigate.gruppe" />}
              value={view}
              options={VIEWS.map(({ key, label }) => ({ value: key, label }))}
              onChange={layout.setGroup}
            />
          }
          moreTitle="Weitere Filter"
          moreActive={moreActive}
          onReset={
            search || moreActive || quick || layout.changed
              ? () => {
                  setSearch("");
                  setAction("");
                  setState("");
                  setQuick("");
                  layout.reset();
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
      </FiltersFolded>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {data && (
        <div className="list-head">
          <p className="small fg-count" role="status">
            {rows.length} von {mine.length} Policies auf {shownDevice || "–"}
            {data.query && QUERY_HINT[data.query] ? ` · ${QUERY_HINT[data.query]}` : ""}
          </p>
          {rows.length > 0 && (
            <div className="list-head-actions">
              <label className="check-label">
                <input
                  className="check"
                  type="checkbox"
                  checked={showContents}
                  onChange={(event) => setShowContents(event.target.checked)}
                />
                IPs und Ports zeigen
              </label>
              {blocks.length > 0 && (
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => setOpen(blocks, !anyOpen)}
                >
                  {anyOpen ? "Alle zuklappen" : "Alle aufklappen"}
                </button>
              )}
              <ColumnResetButton state={columns} />
            </div>
          )}
        </div>
      )}
      {!data && !error && <Loading page />}
      {noGroups && rows.length > 0 && (
        <p className="hint-box">
          Für {shownDevice} liegen keine Gruppen vor: Entweder sind dort keine angelegt, oder der
          nächste Abruf liest sie erst noch ein.
        </p>
      )}
      {view === "paare" && rows.length > 0 && (
        <p className="small">
          Innerhalb eines Paars stimmt die Reihenfolge. Über die Paare hinweg gilt die Position.
        </p>
      )}
      <div
        role={devices.length > 0 ? "tabpanel" : undefined}
        id={devices.length > 0 ? tabIds("fg-policies", shownDevice).panel : undefined}
        aria-labelledby={devices.length > 0 ? tabIds("fg-policies", shownDevice).tab : undefined}
      >
        {data && rows.length === 0 && <p className="empty">Keine Policy passt zur Auswahl.</p>}
        {data && rows.length > 0 && (
          <>
            <div
              className="table-wrap card-wrap table-sticky fg-policy-wrap"
              role="region"
              aria-label="Liste der Policies"
              tabIndex={0}
            >
              <table
                ref={columnsRef}
                className="table-cards fg-table fg-policy-table"
                aria-label="Policies"
              >
                <PolicyHead />
                {view === "keine" ? (
                  <tbody>{rows.slice(0, limit).map(policyRow)}</tbody>
                ) : (
                  blocks.map((block) => (
                    <tbody key={block.key}>
                      <PolicyGroupHead
                        title={block.title}
                        info={block.info}
                        rows={block.rows}
                        open={isOpen(block)}
                        onToggle={() => setOpen([block], !isOpen(block))}
                      />
                      {parts.get(block.key)?.map(policyRow)}
                    </tbody>
                  ))
                )}
                {!filtered && view !== "paare" && openRows <= limit && <ImplicitDeny />}
              </table>
            </div>
          </>
        )}
        {openRows > limit && (
          <p className="detail-body">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setLimit(limit + POLICY_ROWS)}
            >
              Weitere {Math.min(POLICY_ROWS, openRows - limit)} anzeigen
            </button>
          </p>
        )}
      </div>
      {current && (
        <PolicyDrawer
          row={current}
          contents={contents}
          onClose={close}
          paging={sheetPaging(ordered, (row) => selectionKey(row) === selected, choose)}
        />
      )}
    </div>
  );
}
