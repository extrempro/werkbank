import { useEffect, useState } from "react";
import { ApiError, errorText, formatDateTime } from "../../api";
import { BackLink } from "../../components/BackLink";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar, PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { HeadCard } from "../../components/HeadCard";
import { InfoTip } from "../../components/InfoTip";
import { MenuButton } from "../../components/MenuButton";
import { Link } from "../../components/Link";
import { FixedChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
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
import { NETZ_SUBNETS_PATH } from "../../navigation";
import { leaveMessage } from "../../components/nextMessage";
import { navigate, setLeaveGuard, useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { DeviceFact } from "./DeviceLinkField";
import { HistoryList } from "./HistoryList";
import { PurposeField } from "./PurposeField";
import { DeviceCard, DeviceMark } from "./BehindDevice";
import { deviceGroup, deviceWords, isLinked } from "./behindApi";
import { deviceLinker } from "./deviceLinker";
import { SubnetHead } from "./SubnetHead";
import { addressKey, edgeLabel, fetchIpHistory, ipv4Range } from "./ipsApi";
import { adressen, HostForm, ListImport, SubnetForm } from "./SubnetForms";
import {
  applyHostBulk,
  applyHostList,
  deleteHost,
  deleteSubnet,
  exportSubnets,
  fetchSubnet,
  fetchSubnetHistory,
  fetchSubnets,
  HOST_KINDS,
  previewHostBulk,
  previewHostList,
  type Host,
  type HostBulk,
  type HostKind,
  type SeenAddress,
  type SubnetDetail,
  type SubnetsData,
} from "./subnetsApi";

type Filter = "alle" | "hinweis" | "ohne" | "vorschlag";
type Sort = "adresse" | "name" | "eingetragen";
type Group = "keine" | "art" | "zweck" | "geraet";

const SORTS: SortOption<Sort>[] = [
  { key: "adresse", label: "Adresse", up: "aufsteigend", down: "absteigend" },
  { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "zweck", label: "nach Zweck" },
  { key: "geraet", label: "nach Gerät" },
];
const STEP = 200;
const text = (value: string) => value.toLocaleLowerCase("de");
const FILTERS: Record<Filter, (host: Host) => boolean> = {
  alle: () => true,
  hinweis: (host) => host.hints.length > 0,
  ohne: (host) => !isLinked(host.behind),
  vorschlag: (host) => host.behind.hint !== null,
};

type TileState = "vergeben" | "gateway" | "reserviert" | "frei" | "dhcp" | "rand" | "hinweis";

const LEGEND: { state: TileState; label: string }[] = [
  { state: "frei", label: "frei" },
  { state: "vergeben", label: "vergeben" },
  { state: "gateway", label: "Gateway" },
  { state: "reserviert", label: "reserviert" },
  { state: "dhcp", label: "DHCP" },
  { state: "hinweis", label: "Hinweis" },
];

/** Alle Adressen eines kleinen IPv4-Netzes als Raster; der Zustand steht auch im Namen. */
function Tiles({ detail, onOpen }: { detail: SubnetDetail; onOpen: (address: string) => void }) {
  const { subnet } = detail;
  const all = ipv4Range(subnet.cidr);
  const hosts = new Map(detail.hosts.map((host) => [host.address, host]));
  const seen = new Set(detail.seen.map((entry) => entry.address));
  const from = subnet.dhcp_from ? addressKey(subnet.dhcp_from) : null;
  const to = subnet.dhcp_to ? addressKey(subnet.dhcp_to) : null;
  return (
    <>
      <ul className="net-legend" aria-hidden="true">
        {LEGEND.map((entry) => (
          <li key={entry.state}>
            <span className="net-tile" data-state={entry.state} />
            {entry.label}
          </li>
        ))}
      </ul>
      <ul className="net-tiles" aria-label={`Adressen von ${subnet.cidr}`}>
        {all.map((address) => {
          const host = hosts.get(address);
          const edge = edgeLabel(subnet.cidr, address, all);
          const key = addressKey(address);
          const dhcp = from !== null && to !== null && key >= from && key <= to;
          const hint = seen.has(address) || (host?.hints.length ?? 0) > 0;
          const state: TileState = hint
            ? "hinweis"
            : host
              ? host.kind
              : edge
                ? "rand"
                : dhcp
                  ? "dhcp"
                  : "frei";
          const label = host
            ? `${host.name}, ${detail.kinds[host.kind]}${hint ? ", mit Hinweis" : ""}`
            : edge
              ? `${edge}-Adresse`
              : seen.has(address)
                ? "nicht eingetragen, aber genutzt"
                : dhcp
                  ? "DHCP-Bereich"
                  : "frei";
          const short = `.${address.split(".")[3] ?? ""}`;
          const opens = host || seen.has(address) || (!edge && subnet.can_edit);
          return (
            <li key={address}>
              {opens ? (
                <button
                  type="button"
                  className="net-tile"
                  data-state={state}
                  aria-label={`${address} ${label}`}
                  title={`${address} ${label}`}
                  onClick={() => onOpen(address)}
                >
                  {short}
                </button>
              ) : (
                <span className="net-tile" data-state={state} title={`${address} ${label}`}>
                  {short}
                  <span className="visually-hidden"> {label}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Hints({ hints }: { hints: string[] }) {
  return hints.length === 0 ? null : (
    <div className="hint-box hint-warn field-wide">
      {hints.map((hint) => (
        <p key={hint}>{hint}</p>
      ))}
    </div>
  );
}

/** IT-Bestand › Netz › IP-Adressen › ein Netz mit seinen Adressen. */
export function SubnetPage({ id }: { id: number }) {
  const [detail, setDetail] = useState<SubnetDetail | null>(null);
  const [lists, setLists] = useState<SubnetsData | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useKept("suche");
  const [filter, setFilter] = useState<Filter>("alle");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  // Die Adresse im Blatt wird gerade im Fenster bearbeitet
  const [editing, setEditing] = useState(false);
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
    round: 0,
    notice: null,
  });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkField, setBulkField] = useState<"zweck" | "art">("zweck");
  const [bulkPurpose, setBulkPurpose] = useState("");
  const [bulkKind, setBulkKind] = useState<HostKind>("reserviert");
  const [ask, confirmDialog] = useConfirm();
  const phone = useMediaQuery(PHONE_QUERY);
  const selected = useSearchParam("auswahl");
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-netz-adressen-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "adresse", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchSubnet(id).then(
      (result) => {
        if (active) {
          setDetail(result);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailed(problem instanceof ApiError && problem.status === 404 ? "fehlt" : "fehler"),
    );
    return () => {
      active = false;
    };
  }, [id, round]);

  // Bereiche und Standorte braucht nur das Fenster „Netz bearbeiten“
  const editNet = selected === "netz" && (detail?.subnet.can_edit ?? false);
  useEffect(() => {
    if (!editNet) {
      return;
    }
    let active = true;
    fetchSubnets().then(
      (result) => active && setLists(result),
      (problem: unknown) =>
        active &&
        setMessage({
          kind: "alert",
          text: errorText(problem, "Bereiche und Standorte konnten nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [editNet]);

  const reload = () => setRound((current) => current + 1);
  const open = (value: string) => {
    setEditing(false);
    replaceParams({ auswahl: value });
  };
  const close = () => {
    setEditing(false);
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
  };

  const all = detail?.hosts ?? [];
  const canEdit = detail?.subnet.can_edit ?? false;
  const needle = text(search.trim());
  const groupNames: Record<Group, (host: Host) => string> = {
    keine: () => "",
    art: (host) => detail?.kinds[host.kind] ?? "",
    zweck: (host) => host.purpose || "ohne Zweck",
    geraet: (host) => deviceGroup(host.behind),
  };
  const groupOf = groupNames[sortGroup.group];
  const byAddress = (left: Host, right: Host) =>
    addressKey(left.address).localeCompare(addressKey(right.address));
  const compare: Record<Sort, (left: Host, right: Host) => number> = {
    adresse: byAddress,
    name: (left, right) => left.name.localeCompare(right.name, "de"),
    eingetragen: (left, right) => left.created_at.localeCompare(right.created_at),
  };
  const shown = all
    .filter(
      (host) =>
        FILTERS[filter](host) &&
        (needle === "" ||
          [
            host.address,
            host.name,
            host.purpose,
            ...deviceWords(host.behind),
            host.device?.name ?? "",
            host.note,
            host.hardware?.label ?? "",
            ...host.dns.names,
            ...host.dns.via_cname,
          ].some((value) => text(value).includes(needle))),
    )
    .sort(compareStable(compare[sortGroup.sort.key], sortGroup.sort.up, byAddress));
  if (sortGroup.group !== "keine") {
    shown.sort((left, right) => groupOf(left).localeCompare(groupOf(right), "de"));
  }
  const more = useShowMore(STEP, `${needle}|${filter}|${sortGroup.sort.key}|${sortGroup.group}`);
  const visible = shown.slice(0, more.limit);
  const totals = new Map<string, number>();
  for (const host of shown) {
    totals.set(groupOf(host), (totals.get(groupOf(host)) ?? 0) + 1);
  }
  const buckets: { key: string; rows: Host[] }[] = [];
  for (const host of visible) {
    const key = groupOf(host);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(host);
    } else {
      buckets.push({ key, rows: [host] });
    }
  }
  const selection = useSelection(
    visible.map((host) => host.id),
    shown.map((host) => host.id),
  );
  const filtered = needle !== "" || filter !== "alle";
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkPurpose("");
  };
  const exportNet = () =>
    void exportSubnets([id]).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const bulkActions = {
    preview: previewHostBulk,
    apply: applyHostBulk,
    noun: adressen,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      setFilter((current) => (current === "vorschlag" ? "alle" : current));
      reload();
    },
    onExport: exportNet,
    failText: "Die Adressen ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<HostBulk>({ ...bulkActions, ask });

  if (failed || !detail) {
    return (
      <div className="page">
        <BackLink toOrigin to={NETZ_SUBNETS_PATH}>
          IP-Adressen
        </BackLink>
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Dieses Netz gibt es nicht mehr."
              : "Das Netz konnte nicht geladen werden."}
          </p>
        ) : (
          <Loading page />
        )}
      </div>
    );
  }

  const { subnet } = detail;
  const selectedHost = all.find((host) => host.address === selected) ?? null;
  const plain = /^[0-9a-f:.]+$/i.test(selected) ? selected : null;
  // Freie Adresse: aus einer Kachel, der Suche oder als nächste freie
  const freeAddress = plain && !selectedHost ? plain : null;
  const seen: SeenAddress | null =
    detail.seen.find((entry) => entry.address === freeAddress) ?? null;
  const columns = canEdit ? 6 : 5;

  const hinted = all.filter(FILTERS.vorschlag);
  const linkable = hinted.filter((host) => host.behind.can_link);
  const connect = deviceLinker(setMessage, () => {
    // Nach dem letzten Vorschlag wäre die Liste sonst leer
    if (filter === "vorschlag" && hinted.length === 1) {
      setFilter("alle");
    }
    reload();
  });
  const linkAll = () =>
    bulk.run(
      { ids: linkable.map((host) => host.id), action: "verknuepfen" },
      {
        title: `${adressen(linkable.length)} mit Geräten verknüpfen?`,
        action: "{n} verknüpfen",
        verb: "verknüpft",
      },
    );

  const removeNet = () =>
    ask(
      {
        title: "Netz löschen?",
        text:
          subnet.used > 0
            ? `${subnet.cidr} und ${adressen(subnet.used)} werden samt Verlauf aus der Werkbank entfernt.`
            : `${subnet.cidr} wird aus der Werkbank entfernt.`,
        action: "Löschen",
        danger: true,
        typeToConfirm: subnet.used >= 50 ? subnet.cidr : undefined,
      },
      () =>
        deleteSubnet(subnet.id).then(
          () => {
            setLeaveGuard(null);
            leaveMessage(`${subnet.cidr} ist gelöscht.`);
            navigate(NETZ_SUBNETS_PATH);
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Das Netz ließ sich nicht löschen."),
            }),
        ),
    );

  const release = (host: Host) => {
    const names = host.dns.names.slice(0, 3).join(", ");
    ask(
      {
        title: "Adresse freigeben?",
        text: `${host.address} (${host.name}) gilt danach als frei.${
          names ? ` Im DNS zeigt ${names} weiter hierher; den Eintrag löschst du in der Zone.` : ""
        }`,
        action: "Freigeben",
        danger: true,
      },
      () =>
        deleteHost(host.id).then(
          () => {
            close();
            setMessage({ kind: "status", text: `${host.address} ist freigegeben.` });
            reload();
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Die Adresse ließ sich nicht freigeben."),
            }),
        ),
    );
  };

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={NETZ_SUBNETS_PATH}>
        IP-Adressen
      </BackLink>
      <HeadCard
        icon="netzwerk"
        title={<h1 className="mono dns-wrap">{subnet.cidr}</h1>}
        sub={subnet.name}
        actions={
          canEdit && (
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => open("netz")}
              >
                Netz bearbeiten
              </button>
              <button type="button" className="button button-primary" onClick={() => open("neu")}>
                Adresse vergeben
              </button>
              <MenuButton
                actions={[{ label: "Liste einfügen", icon: "import", run: () => open("liste") }]}
              />
            </>
          )
        }
      >
        <SubnetHead detail={detail} />
      </HeadCard>
      {detail.seen.length > 0 && (
        <section className="hint-box hint-warn" aria-labelledby="net-hinweise">
          <h2 id="net-hinweise" className="net-hint-title">
            Nicht eingetragen, aber genutzt <InfoTip term="netz.hinweis" />
          </h2>
          <ul className="net-seen">
            {detail.seen.map((entry) => (
              <li key={entry.address}>
                <button
                  type="button"
                  className="button button-ghost button-dense mono"
                  onClick={() => open(entry.address)}
                >
                  {entry.address}
                </button>
                <span className="small dns-wrap">
                  {entry.names.length > 0 ? entry.names.slice(0, 3).join(", ") : "im Monitoring"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {detail.tiles && (
        <details className="panel net-map" open={!phone}>
          <summary>Alle Adressen auf einen Blick</summary>
          <Tiles detail={detail} onOpen={open} />
        </details>
      )}
      <h2>Vergebene Adressen</h2>
      {hinted.length > 0 && (
        <div className="hint-box">
          <div className="device-tip">
            {filter === "vorschlag" ? (
              <span>
                Stimmen die Vorschläge? Der Name ist genau gleich, mehr wurde nicht geprüft.
              </span>
            ) : (
              <span>
                {hinted.length === 1
                  ? "1 Adresse heißt genau wie ein Gerät, ist aber nicht verknüpft."
                  : `${hinted.length} Adressen heißen genau wie ein Gerät, sind aber nicht verknüpft.`}
              </span>
            )}
            {filter !== "vorschlag" && (
              <button
                type="button"
                className="button button-secondary button-dense"
                onClick={() => setFilter("vorschlag")}
              >
                Ansehen
              </button>
            )}
            {filter === "vorschlag" && linkable.length > 1 && (
              <button
                type="button"
                className="button button-secondary button-dense"
                disabled={bulk.busy}
                onClick={linkAll}
              >
                Alle {linkable.length} verknüpfen
              </button>
            )}
          </div>
        </div>
      )}
      {all.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch keine Adresse eingetragen.
          {canEdit && " Vergib die erste oder füg eine Liste aus Excel ein."}
        </p>
      )}
      {all.length > 0 && (
        <>
          <FilterBar<Filter>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Adresse, Name, Zweck, Gerät, DNS-Name …",
              onChange: setSearch,
            }}
            status={{
              label: "Anzeigen",
              value: filter,
              onChange: setFilter,
              options: [
                { value: "alle", label: "Alle", count: all.length },
                {
                  value: "hinweis",
                  label: "Mit Hinweis",
                  count: all.filter(FILTERS.hinweis).length,
                },
                { value: "ohne", label: "Ohne Gerät", count: all.filter(FILTERS.ohne).length },
                ...(hinted.length > 0 || filter === "vorschlag"
                  ? [
                      {
                        value: "vorschlag" as const,
                        label: "Gerät vorgeschlagen",
                        count: hinted.length,
                      },
                    ]
                  : []),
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
          <div className="list-head">
            <p role="status" className="small budget-muted">
              {filtered ? `${shown.length} von ${all.length}` : all.length} Adressen
            </p>
            <span className="list-head-actions">
              {canEdit && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => selection.toggleVisible(!selection.allVisible)}
                >
                  {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
                </button>
              )}
              <button type="button" className="button button-secondary" onClick={exportNet}>
                Excel-Export
              </button>
            </span>
          </div>
        </>
      )}
      {all.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">Keine Adresse passt zu Suche und Filter.</p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label="Vergebene Adressen"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Vergebene Adressen</caption>
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle angezeigten Adressen auswählen"
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey="adresse">
                  Adresse
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="name">
                  Name
                </SortHeader>
                <th scope="col">Gerät</th>
                <th scope="col">DNS</th>
                <th scope="col">Hinweise</th>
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
                      meta={adressen(totals.get(bucket.key) ?? bucket.rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {groupOpen &&
                    bucket.rows.map((host) => (
                      <tr
                        key={host.id}
                        {...rowLink({
                          onOpen: () => open(host.address),
                          selected: selectedHost?.id === host.id,
                        })}
                      >
                        {canEdit && (
                          <td className="col-pick">
                            <input
                              type="checkbox"
                              className="check"
                              aria-label={`${host.address} auswählen`}
                              checked={selection.has(host.id)}
                              onChange={(event) => selection.toggle(host.id, event.target.checked)}
                            />
                          </td>
                        )}
                        <th scope="row">
                          <button
                            type="button"
                            className="button-link link-title mono dns-wrap"
                            onClick={() => open(host.address)}
                          >
                            {host.address}
                          </button>
                          {host.kind !== "vergeben" && (
                            <div className="cell-sub">{detail.kinds[host.kind]}</div>
                          )}
                        </th>
                        <td data-label="Name" className="dns-wrap col-words">
                          {host.name}
                          {host.purpose && <div className="cell-sub">{host.purpose}</div>}
                        </td>
                        <td data-label="Gerät">
                          <DeviceMark behind={host.behind} onLink={connect} />
                        </td>
                        <td data-label="DNS" className="mono dns-wrap">
                          {host.dns.names.length > 0 ? (
                            host.dns.names.slice(0, 3).join(", ") +
                            (host.dns.names.length > 3
                              ? ` + ${host.dns.names.length - 3} weitere`
                              : "")
                          ) : (
                            <span className="budget-muted">–</span>
                          )}
                        </td>
                        <td data-label="Hinweise">
                          {host.hints.length > 0 ? (
                            <span className="pill pill-todo">{host.hints.length}</span>
                          ) : (
                            <span className="pill pill-ok">keine</span>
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
        <SelectionBar selection={selection} total={shown.length} noun={["Adresse", "Adressen"]}>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setBulkOpen(true)}
          >
            Bearbeiten
          </button>
          <button
            type="button"
            className="button button-secondary button-danger"
            disabled={bulk.busy}
            onClick={() =>
              bulk.run(
                { ids: selection.ids, action: "freigeben" },
                {
                  title: `${adressen(selection.count)} freigeben?`,
                  action: "{n} freigeben",
                  verb: "freigegeben",
                  danger: true,
                },
              )
            }
          >
            Freigeben
          </button>
        </SelectionBar>
      )}
      <HistoryList key={`netz-${round}`} id="net-verlauf" load={() => fetchSubnetHistory(id)} />
      {canEdit && bulkOpen && selection.count > 0 && (
        <BulkDialog<HostBulk>
          {...bulkActions}
          title={`${adressen(selection.count)} bearbeiten`}
          dirty={bulkPurpose !== ""}
          body={
            bulkField === "art"
              ? { ids: selection.ids, action: "art", kind: bulkKind }
              : { ids: selection.ids, action: "zweck", purpose: bulkPurpose.trim() }
          }
          action="{n} ändern"
          verb="geändert"
          onClose={closeBulk}
        >
          <FixedChoice<"zweck" | "art">
            label="Feld"
            wide
            value={bulkField}
            options={[
              { value: "zweck", label: "Zweck" },
              { value: "art", label: "Art" },
            ]}
            onChange={setBulkField}
          />
          {bulkField === "art" ? (
            <FixedChoice<HostKind>
              label="Neue Art"
              wide
              value={bulkKind}
              options={HOST_KINDS.map((key) => ({ value: key, label: detail.kinds[key] }))}
              onChange={setBulkKind}
            />
          ) : (
            <PurposeField
              label="Neuer Zweck (leer: entfernen)"
              value={bulkPurpose}
              onChange={setBulkPurpose}
            />
          )}
        </BulkDialog>
      )}
      {editNet && lists && (
        <SubnetForm
          subnet={subnet}
          options={{
            ownAreas: lists.own_areas,
            departments: lists.departments,
            withoutArea: lists.without_area,
            sites: lists.sites,
          }}
          vlans={lists.vlans}
          onCancel={close}
          onDelete={removeNet}
          onSaved={() => {
            close();
            setMessage({ kind: "status", text: "Das Netz ist gespeichert." });
            reload();
          }}
        />
      )}
      {canEdit && selected === "liste" && (
        <ListImport
          title="Adressen aus einer Liste eintragen"
          sub={`${subnet.cidr} ${subnet.name}`}
          columns="Adresse, Name, Notiz"
          example={"10.0.0.10; drucker-01; Etage 1\n10.0.0.11; drucker-02"}
          noun={adressen}
          check={(value) => previewHostList(id, value)}
          apply={(value) => applyHostList(id, value)}
          onCancel={close}
          onDone={(count) => {
            close();
            setMessage({
              kind: "status",
              text: count === 1 ? "1 Adresse ist vergeben." : `${count} Adressen sind vergeben.`,
            });
            reload();
          }}
        />
      )}
      {(selectedHost || (freeAddress && !canEdit)) && (
        <DetailSheet label={`Adresse ${selected}`} onClose={close}>
          <div className="detail-body">
            <p className="module-label">{`${subnet.cidr} ${subnet.name}`}</p>
            <h2 className="mono dns-wrap">{selected}</h2>
            <Hints hints={selectedHost?.hints ?? seen?.hints ?? []} />
            {!selectedHost && !seen && <p>Diese Adresse ist nicht eingetragen.</p>}
            {/* Ohne Leserecht steht unten, in welchem Bereich das Gerät geführt wird */}
            {selectedHost && selectedHost.behind.state !== "verdeckt" && (
              <DeviceCard behind={selectedHost.behind} onLink={connect} />
            )}
            {selectedHost && (
              <dl className="facts">
                <div>
                  <dt>Name</dt>
                  <dd className="dns-wrap">{selectedHost.name}</dd>
                </div>
                <div>
                  <dt>Art</dt>
                  <dd>
                    {detail.kinds[selectedHost.kind]}
                    {selectedHost.in_dhcp && ", liegt im DHCP-Bereich"}
                  </dd>
                </div>
                {selectedHost.purpose && (
                  <div>
                    <dt>Zweck</dt>
                    <dd>{selectedHost.purpose}</dd>
                  </div>
                )}
                {/* Die Karte oben zeigt ein Gerät. Ein zweites oder verborgenes steht hier */}
                <DeviceFact device={null} hidden={selectedHost.device_hidden} />
                {(selectedHost.hardware_hidden ||
                  (selectedHost.hardware && selectedHost.behind.device?.source === "rack")) && (
                  <div>
                    <dt>Gerät im IT-Bestand</dt>
                    <dd>
                      {selectedHost.hardware ? (
                        <Link to={selectedHost.hardware.link}>{selectedHost.hardware.label}</Link>
                      ) : (
                        "verknüpft, sichtbar mit Leserecht im IT-Bestand"
                      )}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Namen im DNS</dt>
                  <dd className="mono dns-wrap">
                    {[...selectedHost.dns.names, ...selectedHost.dns.via_cname].join(", ") ||
                      "keine"}
                  </dd>
                </div>
                {selectedHost.dns.ptr.length > 0 && (
                  <div>
                    <dt>
                      Reverse (PTR) <InfoTip term="netz.ptr" />
                    </dt>
                    <dd className="mono dns-wrap">{selectedHost.dns.ptr.join(", ")}</dd>
                  </div>
                )}
                {selectedHost.note && (
                  <div>
                    <dt>Notiz</dt>
                    <dd className="net-note">{selectedHost.note}</dd>
                  </div>
                )}
                {selectedHost.updated_by && (
                  <div>
                    <dt>Zuletzt geändert</dt>
                    <dd>
                      <PersonName
                        name={selectedHost.updated_by}
                        oid={selectedHost.updated_by_oid}
                      />{" "}
                      <span className="small budget-muted">
                        {formatDateTime(selectedHost.updated_at)}
                      </span>
                    </dd>
                  </div>
                )}
              </dl>
            )}
            {selectedHost && canEdit && (
              <div className="actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    setMessage(null);
                    setEditing(true);
                  }}
                >
                  Bearbeiten
                </button>
                <button
                  type="button"
                  className="button button-secondary button-danger"
                  onClick={() => release(selectedHost)}
                >
                  Adresse freigeben
                </button>
              </div>
            )}
            <HistoryList
              key={`${selected}-${round}`}
              id="adresse-verlauf"
              load={() => fetchIpHistory(selected)}
            />
          </div>
        </DetailSheet>
      )}
      {canEdit && selectedHost && editing && (
        <HostForm
          key={`bearbeiten-${selectedHost.id}`}
          detail={detail}
          host={selectedHost}
          address=""
          onCancel={() => setEditing(false)}
          onSaved={(address) => {
            open(address);
            setMessage({ kind: "status", text: "Die Adresse ist gespeichert." });
            reload();
          }}
        />
      )}
      {canEdit && (freeAddress !== null || selected === "neu") && (
        <HostForm
          key={`neu-${created.round}-${created.round > 0 ? detail.next_free : selected}`}
          detail={detail}
          host={null}
          address={freeAddress ?? detail.next_free ?? ""}
          notice={created.notice}
          context={seen && <Hints hints={seen.hints} />}
          onCancel={close}
          onSaved={(address, next) => {
            const done = `${address} ist vergeben.`;
            if (next) {
              setCreated({ round: created.round + 1, notice: done });
              replaceParams({ auswahl: "neu" });
            } else {
              close();
              setMessage({ kind: "status", text: done });
            }
            reload();
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
