import { InfoTip } from "../../components/InfoTip";
import { useEffect, useState } from "react";
import { FilterBar } from "../../components/FilterBar";
import { Loading } from "../../components/Loading";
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
import { formatDateTime } from "../../api";
import { formatDay } from "../../components/LineChart";
import {
  credentialKind,
  fetchCredentials,
  formatCount,
  LEVEL_INFO,
  remainingText,
  type CredentialList,
  type CredentialLevel,
} from "./api";
import { Honeycomb } from "./Honeycomb";

type View = "handlungsbedarf" | "alle";
type Display = "liste" | "waben";
type CredentialSort = "ablauf" | "anwendung" | "art" | "bezeichnung" | "stand";
type CredentialGroup = "keine" | "anwendung" | "art";

const CREDENTIAL_SORTS: SortOption<CredentialSort>[] = [
  { key: "ablauf", label: "Läuft ab", up: "früheste zuerst", down: "späteste zuerst" },
  { key: "anwendung", label: "Anwendung", up: "A bis Z", down: "Z bis A" },
  { key: "art", label: "Art", up: "A bis Z", down: "Z bis A" },
  { key: "bezeichnung", label: "Bezeichnung", up: "A bis Z", down: "Z bis A" },
  { key: "stand", label: "Stand", up: "dringendste zuerst", down: "in Ordnung zuerst" },
];
const CREDENTIAL_GROUPS: GroupOption<CredentialGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "anwendung", label: "nach Anwendung" },
  { key: "art", label: "nach Art" },
];
const LEVELS: CredentialLevel[] = ["abgelaufen", "dringend", "warnung", "hinweis", "ok"];

/** Microsoft 365 › Tenant › Zertifikate und Secrets: Ablaufdaten der Anwendungen im Tenant. */
export function CredentialsPage() {
  const [list, setList] = useState<CredentialList | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>("handlungsbedarf");
  const [display, setDisplay] = useState<Display>("liste");
  const sortGroup = useSortGroup<CredentialSort, CredentialGroup>({
    storageKey: "werkbank-zertifikate-ansicht",
    sorts: CREDENTIAL_SORTS,
    groups: CREDENTIAL_GROUPS,
    sort: { key: "ablauf", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchCredentials()
      .then((result) => {
        if (active) {
          setList(result);
          // Ohne Handlungsbedarf ist die Liste leer; die Waben zeigen dann den Überblick.
          if (result.attention === 0 && result.entries.length > 0) {
            setDisplay("waben");
          }
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const all = list?.entries ?? [];
  const shown = sortedBy(
    view === "alle" ? all : all.filter((entry) => entry.level !== "ok"),
    sortGroup.sort,
    {
      ablauf: (entry) => entry.expires_at,
      anwendung: (entry) => entry.owner_name,
      art: (entry) => credentialKind(entry),
      bezeichnung: (entry) => entry.name,
      stand: (entry) => LEVELS.indexOf(entry.level),
    },
    (left, right) => String(left.id).localeCompare(String(right.id)),
  );
  const groupKey =
    sortGroup.group === "keine"
      ? null
      : sortGroup.group === "anwendung"
        ? (entry: (typeof all)[number]) => entry.owner_name
        : (entry: (typeof all)[number]) => credentialKind(entry);
  const buckets = groupedBy(shown, groupKey);
  const [notice = 60, warn = 30, urgent = 7] = list?.warn_days ?? [];

  return (
    <div className="page page-wide">
      <header className="page-head">
        <p className="module-label">Microsoft 365 › Tenant</p>
        <h1>Zertifikate und Secrets</h1>
        <p className="page-sub">
          Ablaufdaten der Zertifikate und Secrets von App-Registrierungen und der
          Signaturzertifikate von Unternehmensanwendungen (SAML). Die Werkbank liest nur Bezeichnung
          und Daten, nie den geheimen Wert.
        </p>
      </header>

      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Zertifikate und Secrets konnten nicht geladen werden.
        </p>
      )}
      {!failed && !list && <Loading page />}
      {list && all.length === 0 && (
        <p className="panel panel-empty">
          {list.enabled
            ? "Es wurden noch keine Zertifikate und Secrets gelesen. Der erste Abruf läuft innerhalb einer Stunde nach dem Einschalten."
            : "Der Abruf von Zertifikaten und Secrets ist in dieser Installation nicht eingeschaltet (siehe Anleitung zur Einrichtung)."}
        </p>
      )}
      {list && all.length > 0 && (
        <>
          <dl className="kpis">
            <div className="kpi">
              <dt>Einträge</dt>
              <dd className="kpi-number">{formatCount(list.total)}</dd>
            </div>
            <div className={list.attention > 0 ? "kpi kpi-warn" : "kpi kpi-ok"}>
              <dt>
                Handlungsbedarf <InfoTip term="tenant.handlungsbedarf" />
              </dt>
              <dd className="kpi-number">{formatCount(list.attention)}</dd>
            </div>
          </dl>
          <p className="small" role="status">
            Stand {formatDateTime(list.fetched_at)} · Hinweis ab {notice} Tagen, Warnung ab {warn},
            dringend ab {urgent} Tagen vor dem Ablauf
          </p>
          <div className="chips" role="group" aria-label="Ansicht">
            <button
              type="button"
              className="chip chip-filter"
              aria-pressed={display === "liste"}
              onClick={() => setDisplay("liste")}
            >
              Liste
            </button>
            <button
              type="button"
              className="chip chip-filter"
              aria-pressed={display === "waben"}
              onClick={() => setDisplay("waben")}
            >
              Waben
            </button>
          </div>
          {display === "waben" && <Honeycomb entries={all} />}
          {display === "liste" && (
            <>
              <FilterBar
                status={{
                  label: "Einträge filtern",
                  value: view,
                  onChange: setView,
                  options: [
                    { value: "handlungsbedarf", label: "Handlungsbedarf", count: list.attention },
                    { value: "alle", label: "Alle", count: list.total },
                  ],
                }}
                extra={<SortGroupFields state={sortGroup} />}
                onReset={
                  view !== "handlungsbedarf" || sortGroup.changed
                    ? () => {
                        setView("handlungsbedarf");
                        sortGroup.reset();
                      }
                    : undefined
                }
              />
              {shown.length === 0 ? (
                <p className="panel panel-empty">
                  Kein Handlungsbedarf: In den nächsten {notice} Tagen läuft nichts ab.
                </p>
              ) : (
                <div
                  className="table-wrap table-sticky card-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Zertifikate und Secrets"
                >
                  <table className="table-cards">
                    <caption className="visually-hidden">Zertifikate und Secrets</caption>
                    <thead>
                      <tr>
                        <SortHeader state={sortGroup} sortKey="anwendung">
                          Anwendung
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="art">
                          Art
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="bezeichnung">
                          Bezeichnung
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="ablauf">
                          Läuft ab
                        </SortHeader>
                        <th scope="col">Restlaufzeit</th>
                        <SortHeader state={sortGroup} sortKey="stand">
                          Stand
                        </SortHeader>
                      </tr>
                    </thead>
                    {buckets.map((bucket) => {
                      const open = groupsOpen.isOpen(bucket.key);
                      return (
                        <tbody key={bucket.key || "alle"}>
                          {groupKey && (
                            <GroupHead
                              colSpan={6}
                              title={bucket.key || "ohne Anwendung"}
                              meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Eintrag" : "Einträge"}`}
                              open={open}
                              onToggle={() => groupsOpen.toggle(bucket.key)}
                            />
                          )}
                          {open &&
                            bucket.rows.map((entry) => (
                              <tr key={entry.id}>
                                <th scope="row">
                                  {entry.owner_name}
                                  {entry.app_id && (
                                    <span className="small mono tenant-part">{entry.app_id}</span>
                                  )}
                                </th>
                                <td data-label="Art">{credentialKind(entry)}</td>
                                <td data-label="Bezeichnung">{entry.name ?? "–"}</td>
                                <td data-label="Läuft ab">
                                  {entry.expires_at
                                    ? formatDay(entry.expires_at.slice(0, 10))
                                    : "–"}
                                </td>
                                <td data-label="Restlaufzeit">{remainingText(entry.days_left)}</td>
                                <td data-label="Stand">
                                  <span className={`pill pill-${LEVEL_INFO[entry.level].tone}`}>
                                    {LEVEL_INFO[entry.level].text}
                                  </span>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      );
                    })}
                  </table>
                </div>
              )}
            </>
          )}
          <p className="small">
            Erneuert wird in Entra bei der jeweiligen Anwendung. Ein neues Secret oder Zertifikat
            erscheint hier nach dem nächsten Abruf; das alte verschwindet, sobald es in Entra
            entfernt ist.
          </p>
        </>
      )}
    </div>
  );
}
