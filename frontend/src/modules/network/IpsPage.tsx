import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { Field } from "../../components/Field";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { ReviewSheet, useReviewSelection } from "../../components/ReviewSheet";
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
import { MONITORING_FORTIGATE_OBJECTS_PATH, NETZ_DNS_PATH } from "../../navigation";
import { setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { DeviceFact } from "./DeviceLinkField";
import { AddressForm, BlockForm } from "./IpForms";
import {
  acceptExternal,
  addressKey,
  applyAddressBulk,
  deleteAddress,
  deleteBlock,
  edgeLabel,
  exportAddresses,
  fetchIpHistory,
  fetchIps,
  ipv4Range,
  previewAddressBulk,
  PURPOSES,
  reopenExternal,
  type AddressBulk,
  type ExternalUse,
  type IpAddress,
  type IpBlock,
  type IpDns,
  type IpFirewall,
  type IpHistory,
  type IpsData,
  type Purpose,
} from "./ipsApi";

type Filter = "alle" | "hinweis";
type Sort = "adresse" | "zweck" | "eingetragen";
type Group = "keine" | "block" | "zweck";

const SORTS: SortOption<Sort>[] = [
  { key: "adresse", label: "Adresse", up: "aufsteigend", down: "absteigend" },
  { key: "zweck", label: "Zweck", up: "A bis Z", down: "Z bis A" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "block", label: "nach Block" },
  { key: "zweck", label: "nach Zweck" },
];
const STEP = 200;

const text = (value: string) => value.toLocaleLowerCase("de");
const adressen = (count: number) => (count === 1 ? "1 Adresse" : `${count} Adressen`);

/** DNS zu einer Adresse als Angaben (Inhalt einer `dl.facts`). */
function DnsFacts({ dns }: { dns: IpDns }) {
  return (
    <>
      <div>
        <dt>Zeigt hierher (A/AAAA)</dt>
        <dd>
          {dns.names.length === 0 ? (
            "kein Name"
          ) : (
            <span className="mono dns-wrap">{dns.names.join(", ")}</span>
          )}
          {dns.via_cname.length > 0 && (
            <div className="small budget-muted">
              über CNAME: <span className="mono dns-wrap">{dns.via_cname.join(", ")}</span>
            </div>
          )}
        </dd>
      </div>
      <div>
        <dt>
          Reverse (PTR) <InfoTip term="netz.ptr" />
        </dt>
        <dd>
          {dns.ptr.length > 0 ? (
            <span className="mono dns-wrap">{dns.ptr.join(", ")}</span>
          ) : dns.reverse_zone ? (
            "kein Eintrag"
          ) : (
            "Reverse-Zone nicht in der Werkbank"
          )}
        </dd>
      </div>
    </>
  );
}

const FW_KIND: Record<string, string> = { vip: "VIP", ippool: "IP-Pool", interface: "Interface" };

/** Nutzung auf der Firewall (Inhalt einer `dl.facts`). */
function FirewallFacts({
  firewall,
  details,
  at,
}: {
  firewall: IpFirewall;
  details: boolean;
  at: string | null;
}) {
  return (
    <div>
      <dt>
        Firewall <InfoTip term="netz.firewall" />
      </dt>
      <dd>
        {firewall.count === 0 ? (
          at ? (
            "nicht genutzt"
          ) : (
            "kein FortiGate-Abruf"
          )
        ) : details ? (
          <>
            {firewall.uses.map((use) => (
              <div key={`${use.device}|${use.kind}|${use.name}`}>
                {FW_KIND[use.kind] ?? use.kind}{" "}
                {use.kind === "vip" ? (
                  <Link
                    to={`${MONITORING_FORTIGATE_OBJECTS_PATH}?art=vips&q=${encodeURIComponent(use.name)}&auswahl=${encodeURIComponent(use.name)}`}
                    className="mono"
                  >
                    {use.name}
                  </Link>
                ) : (
                  <span className="mono">{use.name}</span>
                )}{" "}
                auf {use.device}
                {use.detail && <span className="mono"> {use.detail}</span>}
              </div>
            ))}
          </>
        ) : (
          `Auf der Firewall genutzt (${firewall.count}). Einzelheiten siehst du mit „FortiGate lesen“.`
        )}
        {at && firewall.count > 0 && (
          <div className="small budget-muted">
            aus dem FortiGate-Abruf vom {formatDateTime(at)}, nur zur Anzeige
          </div>
        )}
      </dd>
    </div>
  );
}

/** Software und wer zuständig ist (Inhalt einer `dl.facts`). */
function ResponsibleFacts({ item }: { item: IpAddress }) {
  if (!item.software) {
    return null;
  }
  return (
    <div>
      <dt>
        Zuständig <InfoTip term="netz.zustaendig" />
      </dt>
      <dd>
        <div>
          Software:{" "}
          {item.software.link ? (
            <Link to={item.software.link}>{item.software.name}</Link>
          ) : (
            item.software.name
          )}
        </div>
        {item.responsible !== null &&
          (item.responsible.length === 0 ? (
            <div className="small budget-muted">Noch niemand zuständig.</div>
          ) : (
            item.responsible.map((person, index) => (
              <div key={`${person.role}-${person.oid ?? person.name}-${index}`}>
                {person.role}:{" "}
                {person.vacant ? (
                  <span className="budget-muted">unbesetzt ({person.position})</span>
                ) : (
                  <PersonName
                    name={person.name || "Unbekannt"}
                    oid={person.oid}
                    external={person.external}
                  />
                )}
              </div>
            ))
          ))}
        {item.responsible_link && (
          <div className="small">
            <Link to={item.responsible_link}>In den Zuständigkeiten</Link>
          </div>
        )}
      </dd>
    </div>
  );
}

const HISTORY_ACTION: Record<IpHistory["action"], string> = {
  eingetragen: "eingetragen",
  geaendert: "geändert",
  freigegeben: "freigegeben",
};

/** Verlauf einer Adresse (auch über Freigeben und neues Eintragen hinweg). */
function AddressHistory({ address }: { address: string }) {
  const [rows, setRows] = useState<IpHistory[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetchIpHistory(address).then(
      (found) => active && setRows(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [address]);
  return (
    <section className="ip-history" aria-labelledby="ip-verlauf-titel">
      <h3 id="ip-verlauf-titel">Verlauf</h3>
      {failed && <p className="small">Der Verlauf konnte nicht geladen werden.</p>}
      {!failed && rows === null && <p className="small">Wird geladen …</p>}
      {rows !== null && rows.length === 0 && <p className="small">Noch kein Eintrag.</p>}
      {rows !== null && rows.length > 0 && (
        <ol className="ip-history-list">
          {rows.map((row, index) => (
            <li key={`${row.at}-${index}`}>
              <div>
                <strong>{HISTORY_ACTION[row.action]}</strong>{" "}
                <span className="small budget-muted">{formatDateTime(row.at)}</span>
              </div>
              {row.by && <PersonName name={row.by} oid={row.by_oid} />}
              {row.action === "geaendert" &&
                row.changes.map((change) => (
                  <div key={change.feld} className="small">
                    {change.feld}: {change.vorher || "–"} → {change.nachher || "–"}
                  </div>
                ))}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Hints({ hints }: { hints: string[] }) {
  if (hints.length === 0) {
    return null;
  }
  return (
    <div className="hint-box hint-warn">
      {hints.map((hint) => (
        <p key={hint}>{hint}</p>
      ))}
    </div>
  );
}

/** Kacheln eines kleinen IPv4-Blocks: eingetragen, frei, Randadresse, Hinweis. */
function Tiles({
  block,
  byAddress,
  purposes,
  canEdit,
  onOpen,
}: {
  block: IpBlock;
  byAddress: Map<string, IpAddress>;
  purposes: Record<Purpose, string>;
  canEdit: boolean;
  onOpen: (key: string) => void;
}) {
  const all = ipv4Range(block.cidr);
  const freeDns = new Map(block.free_used.map((use) => [use.address, use]));
  return (
    <ul className="ip-tiles" aria-label={`Adressen von ${block.cidr}`}>
      {all.map((address) => {
        const item = byAddress.get(address);
        const edge = edgeLabel(block.cidr, address, all);
        const dnsOnly = freeDns.get(address);
        const hint = (item?.hints.length ?? 0) > 0 || dnsOnly !== undefined;
        const state = hint ? "hinweis" : item ? "vergeben" : edge ? "rand" : "frei";
        const label = item
          ? item.service || purposes[item.purpose]
          : edge
            ? edge
            : dnsOnly
              ? "frei, genutzt"
              : "frei";
        const open = item
          ? () => onOpen(`ip-${item.id}`)
          : edge && !dnsOnly
            ? null
            : canEdit || dnsOnly
              ? () => onOpen(`frei-${address}`)
              : null;
        return (
          <li key={address}>
            {open ? (
              <button type="button" className="ip-tile" data-state={state} onClick={open}>
                <span className="mono ip-tile-address">{address}</span>
                {/* Leerzeichen im Text, damit der Name „Adresse Zweck“ lautet */}
                <span className="ip-tile-label">{` ${label}`}</span>
              </button>
            ) : (
              <span className="ip-tile" data-state={state}>
                <span className="mono ip-tile-address">{address}</span>
                {/* Leerzeichen im Text, damit der Name „Adresse Zweck“ lautet */}
                <span className="ip-tile-label">{` ${label}`}</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ExternalReview({
  row,
  review,
  canEdit,
  onDone,
  onError,
}: {
  row: ExternalUse;
  review: ReturnType<typeof useReviewSelection<ExternalUse>>;
  canEdit: boolean;
  onDone: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    action()
      .then(
        () => onDone(done),
        (error: unknown) => onError(errorText(error, "Das ließ sich nicht speichern.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <ReviewSheet
      label={`Fremde Adresse: ${row.name}`}
      badges={
        <span className={row.accepted ? "pill pill-ok" : "pill pill-todo"}>
          {row.accepted ? "bestätigt" : "unbekannt"}
        </span>
      }
      title={<code>{row.name}</code>}
      summary="Der Name zeigt auf eine Adresse, die in keinem eurer Blöcke liegt. Meist gewollt (Hoster, Cloud), aber einmal bestätigen."
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      facts={
        <>
          <div>
            <dt>Adresse</dt>
            <dd className="mono">{row.address}</dd>
          </div>
          <div>
            <dt>Zone</dt>
            <dd className="mono dns-wrap">{row.zone}</dd>
          </div>
        </>
      }
      actions={
        <>
          <p className="small">
            Gehört die Adresse doch euch, leg ihren Block an. Ist der Eintrag veraltet, ändere ihn
            in der Zone.
          </p>
          <div className="actions">
            <Link className="button button-secondary" to={NETZ_DNS_PATH}>
              Zu den DNS-Zonen
            </Link>
          </div>
        </>
      }
      keep={{
        accepted: row.accepted,
        reason: row.reason,
        by: row.accepted_by ? <PersonName oid={row.accepted_by_oid} name={row.accepted_by} /> : "",
        at: row.accepted_at ? formatDateTime(row.accepted_at) : "",
        canEdit,
        busy,
        hint: "Zum Beispiel: Webshop beim Hoster.",
        effect:
          "Der Eintrag gilt als bestätigt. Ändern sich Name oder Adresse, ist er wieder offen.",
        onAccept: (reason) =>
          run(() => acceptExternal(row.key, reason), "Die Adresse ist bestätigt."),
        onReopen: () => run(() => reopenExternal(row.key), "Der Eintrag ist wieder offen."),
      }}
    />
  );
}

/** IT-Bestand › Netz › Öffentliche IPs: Blöcke, vergebene Adressen, fremde Adressen. */
export function IpsPage() {
  const [data, setData] = useState<IpsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("alle");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPurpose, setBulkPurpose] = useState<Purpose | "">("");
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl") ?? "";
  // Die Adresse im Blatt wird gerade im Fenster bearbeitet
  const [editing, setEditing] = useState(false);
  // Neue Adresse: je Runde eine leere Maske, mit Rückmeldung zur vorigen
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
    round: 0,
    notice: null,
  });
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-netz-ips-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "adresse", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchIps()
      .then((result) => {
        if (active) {
          setData(result);
          setFailed(false);
        }
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [round]);

  const reload = () => setRound((current) => current + 1);
  const open = (value: string) => {
    setEditing(false);
    replaceParams({ auswahl: value });
  };
  const close = () => {
    setEditing(false);
    replaceParams({ auswahl: "" });
  };
  const closeCreate = () => {
    setCreated({ round: 0, notice: null });
    close();
  };
  const canEdit = data?.can_edit ?? false;
  const purposes = data?.purposes ?? ({} as Record<Purpose, string>);
  const all = data?.addresses ?? [];
  const byAddress = new Map(all.map((item) => [item.address, item]));
  const needle = text(search.trim());
  const groupOf = (item: IpAddress, group: Group) =>
    group === "block" ? item.block : group === "zweck" ? (purposes[item.purpose] ?? "") : "";
  const shown = all
    .filter(
      (item) =>
        (filter === "alle" || item.hints.length > 0) &&
        (needle === "" ||
          [
            item.address,
            item.block,
            purposes[item.purpose] ?? "",
            item.service,
            item.target,
            item.note,
            ...item.dns.names,
            ...item.dns.via_cname,
          ].some((value) => text(value).includes(needle))),
    )
    .sort(
      compareStable(
        sortGroup.sort.key === "adresse"
          ? (left, right) => addressKey(left.address).localeCompare(addressKey(right.address))
          : sortGroup.sort.key === "zweck"
            ? (left, right) =>
                (purposes[left.purpose] ?? "").localeCompare(purposes[right.purpose] ?? "", "de")
            : (left, right) => left.created_at.localeCompare(right.created_at),
        sortGroup.sort.up,
        (left, right) => addressKey(left.address).localeCompare(addressKey(right.address)),
      ),
    );
  if (sortGroup.group !== "keine") {
    const group = sortGroup.group;
    shown.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(STEP, `${needle}|${filter}|${sortGroup.sort.key}|${sortGroup.group}`);
  const visible = shown.slice(0, more.limit);
  const buckets: { key: string; rows: IpAddress[] }[] = [];
  for (const item of visible) {
    const key = groupOf(item, sortGroup.group);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(item);
    } else {
      buckets.push({ key, rows: [item] });
    }
  }
  const selection = useSelection(
    visible.map((item) => item.id),
    shown.map((item) => item.id),
  );
  const filtered = needle !== "" || filter !== "alle";
  const exportRows = (ids: number[] | null) =>
    void exportAddresses(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkPurpose("");
  };
  const bulkActions = {
    preview: previewAddressBulk,
    apply: applyAddressBulk,
    noun: adressen,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      reload();
    },
    onExport: () => void exportRows(selection.ids),
    failText: "Die Adressen ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<AddressBulk>({ ...bulkActions, ask });
  const external = data?.external ?? [];
  const review = useReviewSelection(external, (row) => `extern:${row.key}`);

  const selectedBlock = data?.blocks.find((block) => selected === `block-${block.id}`) ?? null;
  const selectedItem = all.find((item) => selected === `ip-${item.id}`) ?? null;
  const freeAddress = selected.startsWith("frei-") ? selected.slice(5) : null;
  const freeUse =
    freeAddress === null
      ? undefined
      : data?.blocks.flatMap((block) => block.free_used).find((use) => use.address === freeAddress);
  // Freie Adresse: was DNS und Firewall schon über sie sagen
  const freeFacts = data && freeUse && (
    <div className="field-wide">
      <Hints hints={freeUse.hints} />
      <dl className="facts">
        <DnsFacts dns={freeUse.dns} />
        <FirewallFacts
          firewall={freeUse.firewall}
          details={data.firewall_details}
          at={data.firewall_at}
        />
      </dl>
    </div>
  );
  const columns = canEdit ? 6 : 5;

  const removeBlock = (block: IpBlock) =>
    ask(
      {
        title: "Block löschen?",
        text:
          block.used > 0
            ? `${block.cidr} und ${adressen(block.used)} werden aus der Werkbank entfernt.`
            : `${block.cidr} wird aus der Werkbank entfernt.`,
        action: "Löschen",
        danger: true,
        typeToConfirm: block.used >= 50 ? block.cidr : undefined,
      },
      () =>
        deleteBlock(block.id)
          .then(() => {
            setLeaveGuard(null);
            close();
            setMessage({ kind: "status", text: "Der Block ist gelöscht." });
            reload();
          })
          .catch((problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Der Block ließ sich nicht löschen."),
            }),
          ),
    );

  const releaseAddress = (item: IpAddress) =>
    ask(
      {
        title: "Adresse freigeben?",
        text: `${item.address} gilt danach als frei; Zweck, Dienst und Notiz gehen verloren. Im DNS und auf der Firewall ändert sich nichts.`,
        action: "Freigeben",
        danger: true,
      },
      () =>
        deleteAddress(item.id)
          .then(() => {
            close();
            setMessage({ kind: "status", text: "Die Adresse ist freigegeben." });
            reload();
          })
          .catch((problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Die Adresse ließ sich nicht freigeben."),
            }),
          ),
    );

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1>Öffentliche IPs</h1>
          <p className="page-sub">
            Blöcke vom Provider, je Adresse Zweck und Dienst. DNS aus den{" "}
            <Link to={NETZ_DNS_PATH}>DNS-Zonen</Link> und Firewall aus dem FortiGate-Abruf werden
            dazugelesen, nicht gepflegt.
          </p>
        </div>
        {canEdit && (
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => open("ip-neu")}
            >
              Adresse eintragen
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => open("block-neu")}
            >
              Block anlegen
            </button>
          </div>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die öffentlichen IPs konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && data.blocks.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Block eingetragen.
          {canEdit && " Leg den ersten Block deines Providers an."}
        </p>
      )}
      {data?.blocks.map((block) => {
        const own = all.filter((item) => item.block_id === block.id);
        const hints = [
          ...own.flatMap((item) => item.hints.map((hint) => `${item.address}: ${hint}`)),
          ...block.free_used.flatMap((use) => use.hints.map((hint) => `${use.address}: ${hint}`)),
        ];
        const free = block.usable - block.used;
        return (
          <section
            key={block.id}
            className="panel ip-block"
            aria-labelledby={`ip-block-${block.id}`}
          >
            <div className="panel-head">
              <div>
                <h2 id={`ip-block-${block.id}`} className="mono dns-wrap">
                  {block.cidr}
                </h2>
                <p className="small budget-muted">
                  {[block.label, block.provider].filter(Boolean).join(" · ") || "ohne Bezeichnung"}
                  {block.contract &&
                    (block.contract.title && block.contract.link ? (
                      <>
                        {" · "}
                        <Link to={block.contract.link}>{block.contract.title}</Link>
                      </>
                    ) : (
                      " · Vertrag verknüpft"
                    ))}
                </p>
              </div>
              <div className="actions ip-block-meta">
                <span className="pill pill-neutral">
                  {block.version === 4
                    ? `${block.usable.toLocaleString("de")} nutzbar`
                    : `IPv6 /${block.cidr.split("/")[1] ?? ""}`}
                </span>
                <span className="pill pill-ok">{block.used} vergeben</span>
                {block.tiles && <span className="pill pill-neutral">{free} frei</span>}
                {block.hints > 0 && (
                  <span className="pill pill-todo">
                    {block.hints === 1 ? "1 Hinweis" : `${block.hints} Hinweise`}
                  </span>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => open(`block-${block.id}`)}
                  >
                    Block bearbeiten
                  </button>
                )}
              </div>
            </div>
            <div className="detail-body">
              {block.tiles ? (
                <Tiles
                  block={block}
                  byAddress={byAddress}
                  purposes={purposes}
                  canEdit={canEdit}
                  onOpen={open}
                />
              ) : (
                <p className="small">
                  {adressen(block.used)} eingetragen; sie stehen in der Liste unten.
                </p>
              )}
              <Hints hints={hints} />
            </div>
          </section>
        );
      })}
      {data && data.blocks.length > 0 && (
        <>
          <h2>
            Eingetragene Adressen <InfoTip term="netz.zweck" />
          </h2>
          <FilterBar<Filter>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Adresse, Dienst, Ziel, Name oder Notiz …",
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
                  count: all.filter((item) => item.hints.length > 0).length,
                },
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
        </>
      )}
      {all.length > 0 && (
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
            <button
              type="button"
              className="button button-secondary"
              onClick={() => exportRows(filtered ? shown.map((item) => item.id) : null)}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {data && data.blocks.length > 0 && all.length === 0 && (
        <p className="panel panel-empty">Es ist noch keine Adresse eingetragen.</p>
      )}
      {all.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">Keine Adresse passt zu Suche und Filter.</p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label="Eingetragene Adressen"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Eingetragene Adressen</caption>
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
                <SortHeader state={sortGroup} sortKey="zweck">
                  Zweck
                </SortHeader>
                <th scope="col" className="col-wide">
                  Dienst
                </th>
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
                      meta={adressen(bucket.rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {groupOpen &&
                    bucket.rows.map((item) => (
                      <tr
                        key={item.id}
                        {...rowLink({
                          onOpen: () => open(`ip-${item.id}`),
                          selected: selectedItem?.id === item.id,
                        })}
                      >
                        {canEdit && (
                          <td className="col-pick">
                            <input
                              type="checkbox"
                              className="check"
                              aria-label={`${item.address} auswählen`}
                              checked={selection.has(item.id)}
                              onChange={(event) => selection.toggle(item.id, event.target.checked)}
                            />
                          </td>
                        )}
                        <th scope="row">
                          <button
                            type="button"
                            className="button-link link-title mono dns-wrap"
                            onClick={() => open(`ip-${item.id}`)}
                          >
                            {item.address}
                          </button>
                          <div className="cell-sub mono dns-wrap">{item.block}</div>
                        </th>
                        <td data-label="Zweck">
                          {purposes[item.purpose]}
                          {item.service && (
                            <div className="cell-sub when-narrow">{item.service}</div>
                          )}
                        </td>
                        <td data-label="Dienst" className="col-wide">
                          {item.service || <span className="budget-muted">–</span>}
                          {item.target && <div className="cell-sub">{item.target}</div>}
                        </td>
                        <td data-label="DNS" className="mono dns-wrap">
                          {item.dns.names.length > 0 ? (
                            item.dns.names.slice(0, 3).join(", ") +
                            (item.dns.names.length > 3
                              ? ` + ${item.dns.names.length - 3} weitere`
                              : "")
                          ) : (
                            <span className="budget-muted">–</span>
                          )}
                        </td>
                        <td data-label="Hinweise">
                          {item.hints.length > 0 ? (
                            <span className="pill pill-todo">{item.hints.length}</span>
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
            className="button button-secondary"
            onClick={() => exportRows(selection.ids)}
          >
            Auswahl exportieren
          </button>
          <button
            type="button"
            className="button button-secondary button-danger"
            disabled={bulk.busy}
            onClick={() =>
              bulk.run(
                { ids: selection.ids, action: "loeschen" },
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
      {canEdit && bulkOpen && selection.count > 0 && (
        <BulkDialog<AddressBulk>
          {...bulkActions}
          title={`${adressen(selection.count)} bearbeiten`}

          dirty={bulkPurpose !== ""}
          body={
            bulkPurpose === ""
              ? null
              : { ids: selection.ids, action: "zweck", purpose: bulkPurpose }
          }
          action="{n} ändern"
          verb="geändert"
          onClose={closeBulk}
        >
          <Field label="Neuer Zweck">
            {(control) => (
              <select
                {...control}
                value={bulkPurpose}
                onChange={(event) => setBulkPurpose(event.target.value as Purpose | "")}
              >
                <option value="">bitte wählen</option>
                {PURPOSES.map((key) => (
                  <option key={key} value={key}>
                    {purposes[key]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </BulkDialog>
      )}
      {data && (
        <section className="ip-external" aria-labelledby="ip-extern-titel">
          <h2 id="ip-extern-titel">
            Außerhalb eurer Blöcke <InfoTip term="netz.fremde_adressen" />
          </h2>
          <p className="small">
            A- und AAAA-Einträge eurer öffentlichen Zonen, die auf fremde Adressen zeigen. Meist
            gewollt (Hoster, Cloud), aber einmal bestätigen.
          </p>
          {external.length === 0 ? (
            <p className="panel panel-empty">Kein Eintrag zeigt auf eine fremde Adresse.</p>
          ) : (
            <>
              <p role="status" className="small budget-muted">
                {external.length} Einträge, {external.filter((row) => !row.accepted).length} offen
              </p>
              <div
                className="table-wrap card-wrap table-sticky table-adapt"
                tabIndex={0}
                role="region"
                aria-label="Außerhalb eurer Blöcke"
              >
                <table className="table-cards">
                  <caption className="visually-hidden">Außerhalb eurer Blöcke</caption>
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Adresse</th>
                      <th scope="col" className="col-wide">
                        Zone
                      </th>
                      <th scope="col">Stand</th>
                    </tr>
                  </thead>
                  <tbody>
                    {external.map((row) => (
                      <tr
                        key={row.key}
                        {...rowLink({
                          onOpen: () => review.open(`extern:${row.key}`),
                          selected: review.current?.key === row.key,
                        })}
                      >
                        <th scope="row">
                          <button
                            type="button"
                            className="button-link link-title mono dns-wrap"
                            onClick={() => review.open(`extern:${row.key}`)}
                          >
                            {row.name}
                          </button>
                        </th>
                        <td data-label="Adresse" className="mono">
                          {row.address}
                        </td>
                        <td data-label="Zone" className="col-wide mono dns-wrap">
                          {row.zone}
                        </td>
                        <td data-label="Stand">
                          <span className={row.accepted ? "pill pill-ok" : "pill pill-todo"}>
                            {row.accepted ? "bestätigt" : "unbekannt"}
                          </span>
                          {row.accepted && row.reason && (
                            <div className="cell-sub">{row.reason}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
      {review.current && (
        <ExternalReview
          key={review.current.key}
          row={review.current}
          review={review}
          canEdit={canEdit}
          onDone={(done) => {
            setMessage({ kind: "status", text: done });
            reload();
          }}
          onError={(problem) => setMessage({ kind: "alert", text: problem })}
        />
      )}
      {data && canEdit && (selected === "block-neu" || selectedBlock) && (
        <BlockForm
          key={selected}
          block={selectedBlock}
          canPickContract={data.can_pick_contract}
          onCancel={close}
          onDelete={selectedBlock ? () => removeBlock(selectedBlock) : undefined}
          onSaved={(note) => {
            close();
            setMessage({ kind: "status", text: note });
            reload();
          }}
        />
      )}
      {data && (selectedItem || (freeAddress !== null && !canEdit)) && (
        <DetailSheet label={`Adresse ${selectedItem?.address ?? freeAddress}`} onClose={close}>
          <div className="detail-body">
            <p className="module-label">{selectedItem ? selectedItem.block : "Öffentliche IPs"}</p>
            <h2 className="mono dns-wrap">{selectedItem?.address ?? freeAddress}</h2>
            {selectedItem ? <Hints hints={selectedItem.hints} /> : freeFacts}
            {selectedItem && (
              <dl className="facts">
                <div>
                  <dt>Zweck</dt>
                  <dd>{purposes[selectedItem.purpose]}</dd>
                </div>
                {selectedItem.service && (
                  <div>
                    <dt>Dienst</dt>
                    <dd>{selectedItem.service}</dd>
                  </div>
                )}
                {selectedItem.target && (
                  <div>
                    <dt>Ziel intern</dt>
                    <dd>{selectedItem.target}</dd>
                  </div>
                )}
                <DnsFacts dns={selectedItem.dns} />
                <FirewallFacts
                  firewall={selectedItem.firewall}
                  details={data.firewall_details}
                  at={data.firewall_at}
                />
                <DeviceFact device={selectedItem.device} hidden={selectedItem.device_hidden} />
                <ResponsibleFacts item={selectedItem} />
                {selectedItem.note && (
                  <div>
                    <dt>Notiz</dt>
                    <dd>{selectedItem.note}</dd>
                  </div>
                )}
                {selectedItem.updated_by && (
                  <div>
                    <dt>Zuletzt geändert</dt>
                    <dd>
                      <PersonName
                        name={selectedItem.updated_by}
                        oid={selectedItem.updated_by_oid}
                      />{" "}
                      <span className="small budget-muted">
                        {formatDateTime(selectedItem.updated_at)}
                      </span>
                    </dd>
                  </div>
                )}
              </dl>
            )}
            {selectedItem && canEdit && (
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
                  onClick={() => releaseAddress(selectedItem)}
                >
                  Adresse freigeben
                </button>
              </div>
            )}
            {selectedItem && (
              <DokuBacklinks key={`doku-${selectedItem.id}`} kind="ip" id={selectedItem.id} />
            )}
            {(selectedItem || freeAddress) && (
              <AddressHistory
                key={`verlauf-${selectedItem?.address ?? freeAddress}-${round}`}
                address={(selectedItem?.address ?? freeAddress) as string}
              />
            )}
          </div>
        </DetailSheet>
      )}
      {data && canEdit && selectedItem && editing && (
        <AddressForm
          key={`bearbeiten-${selectedItem.id}`}
          item={selectedItem}
          address=""
          purposes={purposes}
          canPickDevice={data.can_pick_device}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setMessage({ kind: "status", text: "Die Adresse ist gespeichert." });
            reload();
          }}
        />
      )}
      {data && canEdit && (freeAddress !== null || selected === "ip-neu") && (
        <AddressForm
          key={`${selected}-${created.round}`}
          item={null}
          address={freeAddress ?? ""}
          purposes={purposes}
          canPickDevice={data.can_pick_device}
          notice={created.notice}
          context={freeFacts}
          history={
            freeAddress && <AddressHistory key={`verlauf-${freeAddress}`} address={freeAddress} />
          }
          onCancel={closeCreate}
          onSaved={(address, next) => {
            const text = `Die Adresse ${address} ist eingetragen.`;
            if (next) {
              setCreated({ round: created.round + 1, notice: text });
            } else {
              closeCreate();
              setMessage({ kind: "status", text });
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
