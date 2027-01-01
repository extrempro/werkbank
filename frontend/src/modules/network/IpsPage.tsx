import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { Field } from "../../components/Field";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import {
  atSite,
  DEPT_PARAM,
  deptOptions,
  inDept,
  PickField,
  SITE_PARAM,
  usePick,
} from "../../components/PickFilter";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { MenuButton } from "../../components/MenuButton";
import { Tabs, tabIds } from "../../components/Tabs";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { ReviewSheet, useReviewSelection } from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
import { countedSites, SiteBar } from "../../components/SiteTag";
import { TodoPanel, type TodoItem } from "../../components/TodoPanel";
import {
  compareStable,
  SortGroupFields,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { MONITORING_FORTIGATE_OBJECTS_PATH, NETZ_DNS_PATH } from "../../navigation";
import { setLeaveGuard, useSearchParam, useKept, viewParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { DeviceFact } from "./DeviceLinkField";
import { DeviceCard } from "./BehindDevice";
import { DepartmentBulkDialog } from "./DepartmentBulkDialog";
import { deviceLinker } from "./deviceLinker";
import { IpBlockSection } from "./IpBlockSection";
import { AddressForm, BlockForm } from "./IpForms";
import {
  acceptExternal,
  addressKey,
  applyAddressBulk,
  applyBlockBulk,
  deleteAddress,
  deleteBlock,
  exportAddresses,
  fetchIpHistory,
  fetchIps,
  previewAddressBulk,
  previewBlockBulk,
  PURPOSES,
  reopenExternal,
  type AddressBulk,
  type ExternalUse,
  type IpAddress,
  type IpBlock,
  type IpDns,
  type IpFirewall,
  type IpHistory,
  type IpSort,
  type IpsData,
  type Purpose,
} from "./ipsApi";

type Tab = "bloecke" | "fremde";

const SORTS: SortOption<IpSort>[] = [
  { key: "adresse", label: "Adresse", up: "aufsteigend", down: "absteigend" },
  { key: "zweck", label: "Zweck", up: "A bis Z", down: "Z bis A" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<"keine">[] = [{ key: "keine", label: "nicht gruppieren" }];

const text = (value: string) => value.toLocaleLowerCase("de");
const bloecke = (count: number) => (count === 1 ? "1 Block" : `${count} Blöcke`);
const adressen = (count: number) => (count === 1 ? "1 Adresse" : `${count} Adressen`);

const FILTERS = ["alle", "ohne-abteilung"] as const;
type Filter = (typeof FILTERS)[number];

/** Blöcke ankreuzen und einer Abteilung zuordnen; vorab gewählt sind die ohne Abteilung. */
function BlockDepartments({
  data,
  onClose,
  onDone,
  onMessage,
}: {
  data: IpsData;
  onClose: () => void;
  onDone: () => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [picked, setPicked] = useState<readonly number[]>(() =>
    data.blocks.filter((block) => !block.department).map((block) => block.id),
  );
  return (
    <DepartmentBulkDialog
      title="Abteilung für mehrere Blöcke"
      ids={[...picked]}
      departments={data.departments}
      preview={previewBlockBulk}
      apply={applyBlockBulk}
      noun={bloecke}
      failText="Die Blöcke ließen sich nicht ändern."
      onClose={onClose}
      onDone={onDone}
      onMessage={onMessage}
    >
      <fieldset className="field field-wide block-picks">
        <legend>Blöcke</legend>
        {data.blocks.map((block) => (
          <label key={block.id} className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={picked.includes(block.id)}
              onChange={(event) =>
                setPicked((current) =>
                  event.target.checked
                    ? [...current, block.id]
                    : current.filter((id) => id !== block.id),
                )
              }
            />
            <span>
              <span className="mono">{block.cidr}</span> {block.label || block.provider}{" "}
              <span className="budget-muted">({block.department?.name ?? "ohne Abteilung"})</span>
            </span>
          </label>
        ))}
      </fieldset>
    </DepartmentBulkDialog>
  );
}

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
      {!failed && rows === null && <Loading />}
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

/** Ob an der Adresse selbst ein anderes Gerät hängt, als die Karte zeigt */
function ownDevice({ device, device_hidden: hidden, behind }: IpAddress): boolean {
  return hidden
    ? behind.state !== "verdeckt"
    : device !== null && !(behind.device?.source === "rack" && behind.device.id === device.id);
}

/** IT-Bestand › Netz › Öffentliche IPs: Blöcke, vergebene Adressen, fremde Adressen. */
export function IpsPage() {
  const [data, setData] = useState<IpsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useKept("suche");
  const [site, setSite] = usePick(SITE_PARAM);
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const [filter, setFilter] = useState<Filter>(() => viewParam(FILTERS, "alle"));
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
  const sortGroup = useSortGroup<IpSort, "keine">({
    storageKey: "werkbank-netz-ips-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "adresse", up: true },
    group: "keine",
  });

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
  const connect = deviceLinker(setMessage, reload);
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
  const hasDepartments = (data?.departments.length ?? 0) > 0;
  const withoutDepartment = (data?.blocks ?? []).filter((block) => !block.department).length;
  const purposes = data?.purposes ?? ({} as Record<Purpose, string>);
  const all = data?.addresses ?? [];
  const needle = text(search.trim());
  const matches = (values: readonly string[]) =>
    needle === "" || values.some((value) => text(value).includes(needle));
  const blockTexts = (block: IpBlock) => [
    block.cidr,
    block.label,
    block.provider,
    block.site?.name ?? "",
    block.department?.name ?? "",
  ];
  const inFilter = (block: IpBlock) =>
    atSite(site, block.site?.id) &&
    inDept(department, block.department?.id) &&
    (filter === "alle" || !block.department);
  const filteredBlocks = new Set((data?.blocks ?? []).filter(inFilter).map((block) => block.id));
  const blockOf = new Map((data?.blocks ?? []).map((block) => [block.id, blockTexts(block)]));
  const shown = all
    .filter((item) => filteredBlocks.has(item.block_id))
    .filter((item) =>
      matches([
        item.address,
        ...(blockOf.get(item.block_id) ?? []),
        purposes[item.purpose] ?? "",
        item.service,
        item.target,
        item.note,
        ...item.dns.names,
        ...item.dns.via_cname,
      ]),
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
  const shownIds = shown.map((item) => item.id);
  const selection = useSelection(shownIds, shownIds);
  const filtered = needle !== "" || site !== "" || department !== "" || filter !== "alle";
  /** Nicht eingetragene, aber genutzte Adressen; nur bei einer Suche nötig, sonst stehen sie im Block */
  const matchingUses = (block: IpBlock) =>
    block.free_used.filter((use) => matches([use.address, ...use.dns.names]));
  const shownBlocks = (data?.blocks ?? []).filter(
    (block) =>
      inFilter(block) &&
      (matches(blockTexts(block)) ||
        shown.some((item) => item.block_id === block.id) ||
        matchingUses(block).length > 0),
  );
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
  const [tab, setTab] = useState<Tab>("bloecke");
  const foreign = external.filter((row) => !row.accepted);
  const todo: TodoItem[] = [
    ...all.flatMap((item) =>
      item.hints.map((hint) => ({
        key: `${item.id}${hint}`,
        what: item.address,
        text: `${item.service || purposes[item.purpose]}: ${hint}`,
        action: "Ansehen",
        run: () => open(`ip-${item.id}`),
      })),
    ),
    ...(data?.blocks ?? []).flatMap((block) =>
      block.free_used.flatMap((use) =>
        use.hints.map((hint) => ({
          key: use.address + hint,
          what: use.address,
          text: hint,
          action: canEdit ? "Eintragen" : "Ansehen",
          run: () => open(`frei-${use.address}`),
        })),
      ),
    ),
    ...foreign.map((row) => ({
      key: row.key,
      what: row.name,
      text: `zeigt auf ${row.address}, das ist keine eurer Adressen.`,
      action: "Prüfen",
      run: () => review.open(`extern:${row.key}`),
    })),
  ];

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
            Blöcke vom Provider und wofür jede Adresse da ist. <InfoTip term="netz.zweck" />
          </p>
        </div>
        {canEdit && (
          <div className="actions">
            {data && data.blocks.length > 0 ? (
              <>
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => open("ip-neu")}
                >
                  Adresse eintragen
                </button>
                <MenuButton
                  actions={[
                    { label: "Block anlegen", icon: "plus", run: () => open("block-neu") },
                    ...(hasDepartments && data.blocks.length > 1
                      ? [
                          {
                            label: "Abteilung für mehrere Blöcke",
                            icon: "stellen",
                            run: () => open("bloecke-abteilung"),
                          } as const,
                        ]
                      : []),
                  ]}
                />
              </>
            ) : (
              <button
                type="button"
                className="button button-primary"
                onClick={() => open("block-neu")}
              >
                Block anlegen
              </button>
            )}
          </div>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die öffentlichen IPs konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && data.blocks.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Block eingetragen.
          {canEdit && " Leg den ersten Block deines Providers an."}
        </p>
      )}
      <TodoPanel items={todo} />
      {data && (
        <Tabs
          label="Ansicht"
          prefix="ips"
          value={tab}
          onChange={(next) => {
            // Im anderen Reiter wäre die Auswahl nicht zu sehen
            selection.clear();
            setTab(next);
          }}
          tabs={[
            { id: "bloecke", label: "Blöcke und Adressen" },
            {
              id: "fremde",
              label:
                foreign.length > 0
                  ? `Fremde Adressen (${foreign.length} offen)`
                  : "Fremde Adressen",
            },
          ]}
        />
      )}
      {tab === "bloecke" && data && (
        <div
          role="tabpanel"
          id={tabIds("ips", "bloecke").panel}
          aria-labelledby={tabIds("ips", "bloecke").tab}
        >
          <SiteBar
            value={site}
            onChange={setSite}
            total={data.blocks.length}
            sites={countedSites(
              data.sites,
              site,
              (id) => data.blocks.filter((block) => block.site?.id === id).length,
            )}
            none={data.blocks.filter((block) => !block.site).length}
            note="Anzahl der Blöcke"
          />
          <FilterBar<Filter>
            status={
              hasDepartments && (withoutDepartment > 0 || filter !== "alle")
                ? {
                    label: "Blöcke anzeigen",
                    value: filter,
                    onChange: setFilter,
                    options: [
                      { value: "alle", label: "Alle", count: data.blocks.length },
                      {
                        value: "ohne-abteilung",
                        label: "Ohne Abteilung",
                        count: withoutDepartment,
                      },
                    ],
                  }
                : undefined
            }
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Adresse, Dienst, Standort, Name oder Notiz …",
              onChange: setSearch,
            }}
            more={
              (hasDepartments || department !== "") && (
                <PickField
                  label="Abteilung"
                  value={department}
                  options={deptOptions(data.departments)}
                  onChange={setDepartment}
                />
              )
            }
            moreActive={department === "" ? 0 : 1}
            onReset={
              filtered || sortGroup.changed
                ? () => {
                    setSearch("");
                    replaceParams({ [SITE_PARAM]: "", [DEPT_PARAM]: "" });
                    setFilter("alle");
                    sortGroup.reset();
                  }
                : undefined
            }
            extra={<SortGroupFields state={sortGroup} />}
          />
          {all.length > 0 && (
            <div className="list-head">
              <p role="status" className="small budget-muted">
                {filtered ? `${shown.length} von ${all.length}` : all.length} Adressen
              </p>
              <span className="list-head-actions">
                {canEdit && (
                  <button
                    type="button"
                    className="button button-ghost button-dense"
                    onClick={() => selection.toggleVisible(!selection.allVisible)}
                  >
                    {selection.allVisible
                      ? "Auswahl der angezeigten aufheben"
                      : "Angezeigte wählen"}
                  </button>
                )}
                <button
                  type="button"
                  className="button button-ghost button-dense"
                  onClick={() => exportRows(filtered ? shown.map((item) => item.id) : null)}
                >
                  Excel-Export
                </button>
              </span>
            </div>
          )}
          {filtered && shownBlocks.length === 0 && (
            <p className="panel panel-empty">
              {filter === "alle" && department === ""
                ? "Keine Adresse passt zu Suche und Filter."
                : "Kein Block passt zu Suche und Filter."}
            </p>
          )}
          {shownBlocks.map((block) => (
            <IpBlockSection
              key={block.id}
              block={block}
              rows={shown.filter((item) => item.block_id === block.id)}
              uses={needle !== "" || sortGroup.changed ? matchingUses(block) : block.free_used}
              free={needle === "" && !sortGroup.changed}
              resetKey={`${needle}|${sortGroup.sort.key}`}
              sort={sortGroup}
              purposes={purposes}
              sites={data.sites}
              hasDepartments={hasDepartments}
              canEdit={canEdit}
              selection={selection}
              selected={selectedItem?.id ?? null}
              onOpen={open}
            />
          ))}
        </div>
      )}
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
      {data && tab === "fremde" && (
        <section
          role="tabpanel"
          id={tabIds("ips", "fremde").panel}
          aria-labelledby="ip-extern-titel"
        >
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
          sites={data.sites}
          departments={data.departments}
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
      {data && canEdit && selected === "bloecke-abteilung" && (
        <BlockDepartments
          data={data}
          onClose={close}
          onDone={() => {
            close();
            reload();
          }}
          onMessage={setMessage}
        />
      )}
      {data && (selectedItem || (freeAddress !== null && !canEdit)) && (
        <DetailSheet label={`Adresse ${selectedItem?.address ?? freeAddress}`} onClose={close}>
          <div className="detail-body">
            <p className="module-label">{selectedItem ? selectedItem.block : "Öffentliche IPs"}</p>
            <h2 className="mono dns-wrap">{selectedItem?.address ?? freeAddress}</h2>
            {selectedItem ? <Hints hints={selectedItem.hints} /> : freeFacts}
            {selectedItem && (
              <DeviceCard
                behind={selectedItem.behind}
                start={selectedItem.address}
                onLink={connect}
              />
            )}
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
                {/* Die Karte oben zeigt das Gerät am Ziel; hier steht, was an der Adresse selbst hängt */}
                {ownDevice(selectedItem) && (
                  <DeviceFact device={selectedItem.device} hidden={selectedItem.device_hidden} />
                )}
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
