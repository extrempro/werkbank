/**
 * Konten ohne Stelle (Lizenzverwaltung): Konten in Entra, die weder auf einer Stelle noch in
 * einem Kontingent stehen. Liste mit Fenster je Konto; einordnen dürfen Lizenz-Verwalter und IT-Admins.
 */
import { useEffect, useState, useRef } from "react";
import { ApiError, errorText, formatDateTime } from "../../api";
import { SelectionBar, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { CopyButton } from "../../components/CopyButton";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { NameList } from "../../components/NameList";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions } from "../../components/ReviewDialog";
import { useReviewSelection, type ReviewSelection } from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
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
import { LICENSING_POSITIONS_PATH, LICENSING_SETTINGS_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import { LegacyOwner } from "../responsibilities/LegacyOwner";
import { PositionPicker, refItem, type PositionItem } from "../responsibilities/PositionPicker";
import { PositionRefView } from "../responsibilities/PositionRefView";
import {
  ACCOUNT_STATUS_LABELS,
  applyAccountBulk,
  classifyAccount,
  exportAccounts,
  fetchAccountEvents,
  fetchAccounts,
  previewAccountBulk,
  refreshAccounts,
  reopenAccount,
  searchAccountPositions,
  type Account,
  type AccountEvent,
  type AccountKind,
  type AccountList,
  type AccountStatus,
  type BulkClassifyBody,
} from "./accountsApi";
import { formatDate } from "./api";
import { ClarifyHead } from "./shared";

const PAGE = 200;
type StatusFilter = "alle" | AccountStatus;
type EnabledFilter = "alle" | "aktiv" | "deaktiviert";
type AccountSort = "name" | "seit";
type AccountGroup = "keine" | "art" | "stand";
/** Mehrfach: je Konto den Vorschlag übernehmen oder eine feste Art */
const SUGGESTION = "vorschlag";

const SORTS: readonly SortOption<AccountSort>[] = [
  { key: "name", label: "Name", up: "A–Z", down: "Z–A" },
  { key: "seit", label: "In Entra seit", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: readonly GroupOption<AccountGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "stand", label: "nach Stand" },
  { key: "art", label: "nach Art" },
];
const STATUS_ORDER: Record<AccountStatus, number> = {
  offen: 1,
  faellig: 2,
  lizenz: 3,
  eingeordnet: 4,
};
const STATUS_PILL: Record<AccountStatus, string> = {
  offen: "pill pill-todo",
  faellig: "pill pill-info",
  lizenz: "pill pill-bad",
  eingeordnet: "pill pill-ok",
};

/** Was an der Lizenz nicht passt, in einem Satz; leer, wenn alles stimmt. */
export function licenseIssueText(item: Account): string {
  const groups = item.packages.join(", ");
  switch (item.license_issue) {
    case "ungewollt":
      return item.license_package_name
        ? `Gewollt ist nur ${item.license_package_name}, in Entra steht das Konto in: ${groups}.`
        : `Gewollt ist keine Lizenz, in Entra steht das Konto aber in: ${groups}.`;
    case "fehlt":
      return `Gewollt ist ${item.license_package_name}, in Entra ist das Konto nicht in dieser Lizenzgruppe.`;
    case "paket_offen":
      return "Eine Lizenz ist gewollt, aber noch kein Paket gewählt. So zählt das Konto nicht als geplant.";
    default:
      return "";
  }
}

function wantedText(item: Account): string {
  if (!item.license_wanted) {
    return "keine Lizenz";
  }
  return item.license_package_name || "Lizenz gewollt, Paket offen";
}

/** Auswahl des gewollten Pakets. „Paket offen“ bleibt sichtbar, bis jemand entscheidet. */
const WANTED_OPEN = "offen";

function kindLabel(item: Account): string {
  return item.kind_name || "noch nicht eingeordnet";
}

export function AccountsPage({
  accountsOnly = false,
}: {
  /** IT-Admin ohne Rechte an der Lizenzverwaltung */
  accountsOnly?: boolean;
}) {
  const [status, setStatus] = useState<StatusFilter>("alle");
  const [kindFilter, setKindFilter] = useState("alle");
  const [enabled, setEnabled] = useState<EnabledFilter>("alle");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<AccountList | null>(null);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [reload, setReload] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const sortGroup = useSortGroup<AccountSort, AccountGroup>({
    storageKey: "werkbank-konten-ohne-stelle-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "name", up: true },
    group: "stand",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchAccounts().then(
      (list) => {
        if (active) {
          setData(list);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [reload]);

  const items = data?.items ?? [];
  const kinds = data?.kinds ?? [];
  const packages = data?.packages ?? [];
  const canEdit = data?.can_edit ?? false;
  const needle = search.trim().toLocaleLowerCase("de");
  const matching = items.filter(
    (item) =>
      (status === "alle" || item.status === status) &&
      (kindFilter === "alle" ||
        (kindFilter === "ohne" ? item.kind_id === null : String(item.kind_id) === kindFilter)) &&
      (enabled === "alle" || item.enabled === (enabled === "aktiv")) &&
      (needle === "" ||
        [item.name, item.upn, item.mail, item.kind_name, item.reason].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const ordered = sortedBy(
    matching,
    sortGroup.sort,
    {
      name: (item) => (item.name || item.upn).toLocaleLowerCase("de"),
      seit: (item) => item.first_seen,
    },
    (left, right) => left.id - right.id,
  );
  const limited = ordered.slice(0, limit);
  const groupKey =
    sortGroup.group === "stand"
      ? (item: Account) => String(STATUS_ORDER[item.status])
      : sortGroup.group === "art"
        ? (item: Account) => kindLabel(item)
        : null;
  const buckets = groupedBy(limited, groupKey);
  const shownIds = limited.map((item) => item.id);
  const matchingIds = ordered.map((item) => item.id);
  const selection = useSelection(canEdit ? shownIds : [], matchingIds);
  const noun = (count: number) => (count === 1 ? "1 Konto" : `${count} Konten`);
  const columns = canEdit ? 6 : 5;
  const exportRows = (ids?: number[]) =>
    exportAccounts(ids ?? (matching.length === items.length ? undefined : matchingIds)).catch(
      (problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
        }),
    );
  const [bulkOpen, setBulkOpen] = useState(false);
  // Stand der gewählten Konten beim Öffnen: Ändert sie inzwischen jemand anderes, lässt der Server
  // sie aus, auch wenn die Liste dahinter neu geladen hat
  const [bulkSeen, setBulkSeen] = useState<Pick<BulkClassifyBody, "seen" | "suggested">>({
    seen: {},
    suggested: {},
  });
  const openBulk = () => {
    const picked = items.filter((item) => selection.ids.includes(item.id));
    setBulkSeen({
      seen: Object.fromEntries(picked.map((item) => [item.id, item.classified_at])),
      suggested: Object.fromEntries(
        picked
          .filter((item) => item.kind_id === null)
          .map((item) => [item.id, item.suggestion?.kind_id ?? null]),
      ),
    });
    setBulkOpen(true);
  };
  const [bulkKind, setBulkKind] = useState(SUGGESTION);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkPackage, setBulkPackage] = useState("");
  const [bulkPosition, setBulkPosition] = useState<PositionItem | null>(null);
  const [bulkRecheck, setBulkRecheck] = useState("");
  const closeBulk = () => {
    setBulkPosition(null);
    setBulkRecheck("");
    setBulkOpen(false);
    setBulkKind(SUGGESTION);
    setBulkReason("");
    setBulkPackage("");
  };
  const bulkBody: Omit<BulkClassifyBody, "reason"> = {
    ids: selection.ids,
    kind_id: bulkKind === SUGGESTION ? null : Number(bulkKind),
    license_package_id: bulkPackage ? Number(bulkPackage) : null,
    responsible_position_id: bulkPosition?.position.id ?? null,
    recheck_on: bulkRecheck || null,
    ...bulkSeen,
  };
  // Blättern in der Reihenfolge, in der die Liste die Konten zeigt (auch gruppiert)
  const inListOrder = groupedBy(ordered, groupKey).flatMap((bucket) => bucket.rows);
  const review = useReviewSelection(inListOrder, (item) => String(item.id));
  const counts = data?.counts;
  const refresh = () => {
    setRefreshing(true);
    refreshAccounts()
      .then((list) => {
        setData(list);
        setMessage({ kind: "status", text: "Die Konten sind neu aus Entra gelesen." });
      })
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Konten ließen sich nicht aus Entra lesen."),
        }),
      )
      .finally(() => setRefreshing(false));
  };
  const decided = (text: string, advance: boolean) => {
    setMessage({ kind: "status", text });
    if (advance) {
      review.advance();
    }
    setReload((value) => value + 1);
  };

  return (
    <div className="page page-wide fg-page">
      <ClarifyHead
        title={
          <>
            Konten ohne Stelle <InfoTip term="lizenzen.konten-ohne-stelle" />
          </>
        }
        sub={
          <>
            Konten in Entra, die weder auf einer Stelle noch in einem Kontingent stehen, etwa
            Testkonten, Admin-Konten oder Raumpostfächer. Ordne sie ein, damit klar ist, warum es
            sie gibt und wer sich kümmert.
            {data?.fetched_at && ` Stand: ${formatDateTime(data.fetched_at)}.`}
          </>
        }
        note={
          accountsOnly ? (
            <p className="hint-box">Mit deinem Recht siehst du hier nur die Konten ohne Stelle.</p>
          ) : undefined
        }
        actions={
          canEdit ? (
            <>
              <Link to={LICENSING_SETTINGS_PATH} className="button button-secondary">
                Arten einstellen
              </Link>
              <button
                type="button"
                className="button button-secondary"
                disabled={refreshing}
                onClick={refresh}
              >
                Aus Entra neu lesen
              </button>
            </>
          ) : undefined
        }
      />
      <FilterBar<StatusFilter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Name, Anmeldename, Art, Grund",
          onChange: (value) => {
            setSearch(value);
            setLimit(PAGE);
          },
        }}
        status={{
          label: "Stand",
          value: status,
          onChange: (value) => {
            setStatus(value);
            setLimit(PAGE);
          },
          options: [
            { value: "alle", label: "Alle", count: items.length },
            ...(Object.keys(ACCOUNT_STATUS_LABELS) as AccountStatus[]).map((key) => ({
              value: key,
              label: ACCOUNT_STATUS_LABELS[key],
              count: counts?.[key] ?? 0,
            })),
          ],
        }}
        statusSelect
        extra={
          <>
            <label className="filter-field">
              Art
              <select
                value={kindFilter}
                onChange={(event) => {
                  setKindFilter(event.target.value);
                  setLimit(PAGE);
                }}
              >
                <option value="alle">alle</option>
                <option value="ohne">noch nicht eingeordnet</option>
                {kinds.map((kind) => (
                  <option key={kind.id} value={String(kind.id)}>
                    {kind.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              Konto
              <select
                value={enabled}
                onChange={(event) => {
                  setEnabled(event.target.value as EnabledFilter);
                  setLimit(PAGE);
                }}
              >
                <option value="alle">alle</option>
                <option value="aktiv">aktiv</option>
                <option value="deaktiviert">deaktiviert</option>
              </select>
            </label>
            <SortGroupFields state={sortGroup} />
          </>
        }
        onReset={
          status !== "alle" ||
          kindFilter !== "alle" ||
          enabled !== "alle" ||
          search ||
          sortGroup.changed
            ? () => {
                setStatus("alle");
                setKindFilter("alle");
                setEnabled("alle");
                setSearch("");
                sortGroup.reset();
              }
            : undefined
        }
      />
      <Feedback message={message} onClose={() => setMessage(null)} />
      {failed && <p className="hint-box hint-bad">Die Konten ließen sich nicht laden.</p>}
      {!data && !failed && <Loading page />}
      {data && items.length === 0 && (
        <p className="empty">
          {data.fetched_at
            ? "Jedes Konto hat eine Stelle oder einen Platz in einem Kontingent."
            : "Die Konten sind noch nicht aus Entra gelesen. Das passiert stündlich oder über „Aus Entra neu lesen“."}
        </p>
      )}
      {items.length > 0 && (
        <div className="list-head">
          <p className="small" role="status">
            {matching.length === items.length
              ? matching.length
              : `${matching.length} von ${items.length}`}{" "}
            {items.length === 1 ? "Konto" : "Konten"}
          </p>
          <span className="list-head-actions">
            {canEdit && shownIds.length > 0 && (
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
              onClick={() => void exportRows()}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {items.length > 0 && matching.length === 0 && (
        <p className="empty">Kein Konto passt zu Suche und Filter.</p>
      )}
      {limited.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky"
          role="region"
          aria-label="Liste der Konten"
          tabIndex={0}
        >
          <table className="table-cards fg-table" aria-label="Konten ohne Stelle">
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle angezeigten wählen"
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey="name">
                  Konto
                </SortHeader>
                <th scope="col">Art</th>
                <th scope="col">Zuständig</th>
                <th scope="col">Lizenzgruppen</th>
                <SortHeader state={sortGroup} sortKey="seit">
                  In Entra seit
                </SortHeader>
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const first = bucket.rows[0];
              const open = groupsOpen.isOpen(bucket.key);
              return (
                <tbody key={bucket.key || "alle"}>
                  {bucket.key && first && (
                    <GroupHead
                      colSpan={columns}
                      title={
                        sortGroup.group === "stand"
                          ? ACCOUNT_STATUS_LABELS[first.status]
                          : kindLabel(first)
                      }
                      meta={noun(bucket.rows.length)}
                      open={open}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {(bucket.key && !open ? [] : bucket.rows).map((item) => (
                    <tr key={item.id} {...rowLink({ onOpen: () => review.open(String(item.id)) })}>
                      {canEdit && (
                        <td data-label="Auswahl">
                          <input
                            type="checkbox"
                            className="check"
                            aria-label={`${item.name || item.upn} wählen`}
                            checked={selection.has(item.id)}
                            onChange={(event) => selection.toggle(item.id, event.target.checked)}
                          />
                        </td>
                      )}
                      <th scope="row">
                        <button
                          type="button"
                          className="button-link link-title row-title"
                          onClick={() => review.open(String(item.id))}
                        >
                          {item.name || item.upn}
                        </button>
                        <span className="fg-sub">
                          {item.upn}
                          {!item.enabled && " · deaktiviert"}
                        </span>
                      </th>
                      <td data-label="Art">
                        <span className={STATUS_PILL[item.status]}>
                          {ACCOUNT_STATUS_LABELS[item.status]}
                        </span>{" "}
                        {item.kind_name}
                        {item.license_issue && (
                          <span className="fg-sub">{licenseIssueText(item)}</span>
                        )}
                        {item.suggestion && (
                          <span className="fg-sub">Vorschlag: {item.suggestion.kind_name}</span>
                        )}
                        {item.recheck_on && (
                          <span className="fg-sub">
                            erneut prüfen am {formatDate(item.recheck_on)}
                          </span>
                        )}
                      </td>
                      <td data-label="Zuständig">
                        {item.responsible ? (
                          <PositionRefView position={item.responsible} link={false} />
                        ) : item.responsible_name ? (
                          <PersonName
                            oid={item.responsible_oid}
                            name={item.responsible_name}
                            link={false}
                          />
                        ) : (
                          "–"
                        )}
                      </td>
                      <td data-label="Lizenzgruppen">
                        {item.packages.length > 0 ? (
                          <NameList
                            names={item.packages}
                            open={false}
                            query={search}
                            label={`Lizenzgruppen von ${item.name || item.upn}`}
                          />
                        ) : (
                          "keine"
                        )}
                      </td>
                      <td data-label="In Entra seit" className="nowrap">
                        {formatDate(item.first_seen)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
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
      {canEdit && (
        <SelectionBar selection={selection} total={matchingIds.length} noun={["Konto", "Konten"]}>
          <button type="button" className="button button-primary" onClick={openBulk}>
            Einordnen
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void exportRows(selection.ids)}
          >
            Auswahl exportieren
          </button>
        </SelectionBar>
      )}
      {bulkOpen && selection.count > 0 && (
        <BulkDialog<BulkClassifyBody>
          title={`${noun(selection.count)} einordnen`}
          sub="Alles hier gilt für jedes gewählte Konto."
          dirty={
            bulkKind !== SUGGESTION ||
            [bulkReason, bulkPackage, bulkRecheck].some((value) => value !== "") ||
            bulkPosition !== null
          }
          body={bulkReason.trim().length < 3 ? null : { ...bulkBody, reason: bulkReason.trim() }}
          // Der Grund ändert die Vorschau nicht, sie steht deshalb sofort da
          previewBody={{ ...bulkBody, reason: "Vorschau" }}
          preview={(body) =>
            previewAccountBulk(body).then((result) => {
              // Geht etwas nicht, ist die Liste vielleicht veraltet: im Hintergrund neu laden
              if (result.groups.some((group) => group.kind === "nicht_moeglich")) {
                setReload((value) => value + 1);
              }
              return result;
            })
          }
          apply={applyAccountBulk}
          noun={noun}
          action="{n} einordnen"
          verb="eingeordnet"
          onClose={closeBulk}
          onDone={() => {
            selection.clear();
            closeBulk();
            setReload((value) => value + 1);
          }}
          onMessage={setMessage}
          onExport={() => void exportRows(selection.ids)}
          failText="Die Konten ließen sich nicht einordnen."
        >
          <Field
            label="Art"
            required
            hint="„Vorschlag“ nimmt je Konto die Art, die zu seinem Namen passt; Konten ohne Vorschlag bleiben offen."
          >
            {(control) => (
              <select
                {...control}
                value={bulkKind}
                onChange={(event) => setBulkKind(event.target.value)}
              >
                <option value={SUGGESTION}>Vorschlag übernehmen</option>
                {kinds.map((kind) => (
                  <option key={kind.id} value={String(kind.id)}>
                    {kind.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Grund" required hint="Zum Beispiel: Testkonten für Updates der Clients.">
            {(control) => (
              <input
                {...control}
                type="text"
                value={bulkReason}
                maxLength={300}
                onChange={(event) => setBulkReason(event.target.value)}
              />
            )}
          </Field>
          <Field label="Gewollte Lizenz" info={<InfoTip term="lizenzen.lizenz-gewollt" />}>
            {(control) => (
              <select
                {...control}
                value={bulkPackage}
                onChange={(event) => setBulkPackage(event.target.value)}
              >
                <option value="">keine Lizenz</option>
                {packages.map((pack) => (
                  <option key={pack.id} value={String(pack.id)}>
                    {pack.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <PositionPicker
            label="Zuständige Stelle (freiwillig)"
            value={bulkPosition}
            onChange={setBulkPosition}
            search={searchAccountPositions}
            required={false}
            hint="Leer lassen: Je Konto bleibt, was dort steht."
          />
          <Field
            label="Erneut prüfen am (freiwillig)"
            hint="Leer lassen: Je Konto bleibt, was dort steht."
          >
            {(control) => (
              <input
                {...control}
                type="date"
                value={bulkRecheck}
                onChange={(event) => setBulkRecheck(event.target.value)}
              />
            )}
          </Field>
          <p className="form-effect">
            Wirkt auf „Konten ohne Stelle“, die Aufgaben und mit gewollter Lizenz auf die geplanten
            Zahlen. In Entra ändert sich nichts.
          </p>
        </BulkDialog>
      )}
      {review.current && (
        <AccountDetail
          // Nach jeder Entscheidung neu aufbauen: Felder und Verlauf zeigen den neuen Stand
          key={`${review.current.id}-${review.current.classified_at ?? "offen"}`}
          item={review.current}
          kinds={kinds}
          packages={packages}
          canEdit={canEdit}
          review={review}
          onDone={decided}
          onFail={(problem, text) => {
            setMessage({ kind: "alert", text: errorText(problem, text) });
            // Inzwischen geändert: den neuen Stand zeigen
            if (problem instanceof ApiError && problem.status === 409) {
              setReload((value) => value + 1);
            }
          }}
        />
      )}
    </div>
  );
}

function wantedOf(item: Account): string {
  if (item.license_package_id !== null) {
    return String(item.license_package_id);
  }
  return item.license_wanted ? WANTED_OPEN : "";
}

/** Fenster eines Kontos: was es ist, Lizenzgruppen, einordnen und Verlauf. */
function AccountDetail({
  item,
  kinds,
  packages,
  canEdit,
  review,
  onDone,
  onFail,
}: {
  item: Account;
  kinds: readonly AccountKind[];
  packages: AccountList["packages"];
  canEdit: boolean;
  review: ReviewSelection<Account>;
  onDone: (text: string, advance: boolean) => void;
  onFail: (problem: unknown, text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [events, setEvents] = useState<AccountEvent[] | null>(null);
  const initialKind = String(item.kind_id ?? item.suggestion?.kind_id ?? "");
  const [kindId, setKindId] = useState(initialKind);
  const [reason, setReason] = useState(item.reason);
  const [responsible, setResponsible] = useState<PositionItem | null>(() =>
    refItem(item.responsible),
  );
  const [keptPerson, setKeptPerson] = useState(item.responsible_oid);
  const [recheck, setRecheck] = useState(item.recheck_on ?? "");
  const [wanted, setWanted] = useState(() => wantedOf(item));

  useEffect(() => {
    let active = true;
    fetchAccountEvents(item.id).then(
      (rows) => active && setEvents(rows),
      () => active && setEvents([]),
    );
    return () => {
      active = false;
    };
  }, [item.id]);

  const decide = useRef<HTMLDivElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const [toggled, setToggled] = useState(false);
  // Der geklickte Knopf verschwindet: Fokus auf das erste Feld bzw. zurück auf „ändern“
  useEffect(() => {
    if (toggled) {
      (editing ? decide.current?.querySelector("select") : change.current)?.focus();
    }
  }, [editing, toggled]);
  const startEdit = () => {
    setToggled(true);
    setEditing(true);
  };
  const cancelEdit = () => {
    setKindId(initialKind);
    setReason(item.reason);
    setResponsible(refItem(item.responsible));
    setKeptPerson(item.responsible_oid);
    setRecheck(item.recheck_on ?? "");
    setWanted(wantedOf(item));
    setEditing(false);
  };

  const chosen = kinds.find((kind) => String(kind.id) === kindId);
  const title = item.name || item.upn;
  const run = (call: () => Promise<unknown>, text: string, advance: boolean) => {
    setBusy(true);
    call()
      .then(() => {
        // Gespeichert: Der Wechsel zum nächsten Konto fragt nicht mehr nach
        setLeaveGuard(null);
        onDone(text, advance);
      })
      .catch((problem: unknown) => onFail(problem, "Das ließ sich nicht speichern."))
      .finally(() => setBusy(false));
  };
  const valid = chosen !== undefined && reason.trim().length >= 3 && wanted !== WANTED_OPEN;
  const wantedName = packages.find((pack) => String(pack.id) === wanted)?.name;
  const issue = licenseIssueText(item);
  // Eingeordnete zeigen ihr Ergebnis, alles andere gleich die Entscheidung
  const deciding = canEdit && (editing || item.status !== "eingeordnet");
  const dirty =
    deciding &&
    (kindId !== initialKind ||
      reason !== item.reason ||
      (responsible?.position.id ?? null) !== (item.responsible?.id ?? null) ||
      keptPerson !== item.responsible_oid ||
      recheck !== (item.recheck_on ?? "") ||
      wanted !== wantedOf(item));
  const reopen = (
    <ConfirmButton
      className="button button-secondary"
      disabled={busy}
      confirm={{
        title: "Einordnung aufheben?",
        text: "Das Konto ist danach wieder offen und erscheint in den Aufgaben.",
        action: "Aufheben",
      }}
      onConfirm={() =>
        run(
          () => reopenAccount(item.id, item.classified_at),
          "Die Einordnung ist aufgehoben.",
          false,
        )
      }
    >
      Einordnung aufheben
    </ConfirmButton>
  );
  const form = (
    <div className="settings-form lz-decide">
      <Field label="Art" required>
        {(control) => (
          <select {...control} value={kindId} onChange={(event) => setKindId(event.target.value)}>
            <option value="">bitte wählen</option>
            {kinds.map((kind) => (
              <option key={kind.id} value={String(kind.id)}>
                {kind.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Grund" required hint="Zum Beispiel: Testkonto für Updates der Clients.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={reason}
            maxLength={300}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="Gewollte Lizenz"
        info={<InfoTip term="lizenzen.lizenz-gewollt" />}
        hint="Zählt in der Übersicht als geplant, wie eine Stelle mit Paket."
      >
        {(control) => (
          <select {...control} value={wanted} onChange={(event) => setWanted(event.target.value)}>
            {wanted === WANTED_OPEN && <option value={WANTED_OPEN}>bitte wählen</option>}
            <option value="">keine Lizenz</option>
            {packages.map((pack) => (
              <option key={pack.id} value={String(pack.id)}>
                {pack.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <details
        className="more"
        open={Boolean(item.responsible || item.responsible_oid || item.recheck_on)}
      >
        <summary>Weitere Angaben</summary>
        <div className="settings-form lz-decide">
          <PositionPicker
            label="Zuständige Stelle"
            value={responsible}
            onChange={setResponsible}
            search={searchAccountPositions}
            required={false}
            hint="Zuständig ist, wer die Stelle gerade besetzt."
          />
          {responsible === null && keptPerson && (
            <LegacyOwner name={item.responsible_name} onRemove={() => setKeptPerson(null)} />
          )}
          <Field label="Erneut prüfen am" hint="Leer lassen, wenn keine Prüfung nötig ist.">
            {(control) => (
              <input
                {...control}
                type="date"
                value={recheck}
                onChange={(event) => setRecheck(event.target.value)}
              />
            )}
          </Field>
        </div>
      </details>
      <p className="form-effect">
        {wantedName
          ? `Das Konto gilt als eingeordnet und zählt als geplant für ${wantedName}.`
          : "Das Konto gilt als eingeordnet, ohne Lizenz."}{" "}
        In Entra ändert sich nichts.
      </p>
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !valid}
          onClick={() =>
            chosen &&
            run(
              () =>
                classifyAccount(item.id, {
                  kind_id: chosen.id,
                  reason: reason.trim(),
                  responsible_position_id: responsible?.position.id ?? null,
                  responsible_oid: responsible ? null : keptPerson,
                  recheck_on: recheck || null,
                  license_package_id: wanted ? Number(wanted) : null,
                  seen: item.classified_at,
                }),
              `${title} ist als ${chosen.name} eingeordnet.`,
              item.status !== "eingeordnet",
            )
          }
        >
          {item.kind_id === null ? "Einordnen" : "Einordnung speichern"}
        </button>
        {editing ? (
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={cancelEdit}
          >
            Verwerfen
          </button>
        ) : (
          item.kind_id !== null && reopen
        )}
      </WindowActions>
      <p className="small">
        Gehört das Konto einer Person mit Stelle, trag die Person unter{" "}
        <Link to={LICENSING_POSITIONS_PATH}>Stellen</Link> ein; dann verschwindet es von hier.
      </p>
    </div>
  );
  const result = (
    <>
      <dl className="facts">
        <dt>Art</dt>
        <dd>{item.kind_name}</dd>
        <dt>Grund</dt>
        <dd>{item.reason}</dd>
        <dt>Zuständig</dt>
        <dd>
          {item.responsible ? (
            <PositionRefView position={item.responsible} />
          ) : item.responsible_name ? (
            <PersonName oid={item.responsible_oid} name={item.responsible_name} />
          ) : (
            "–"
          )}
        </dd>
        <dt>Erneut prüfen am</dt>
        <dd>{formatDate(item.recheck_on) || "–"}</dd>
        <dt>
          Gewollte Lizenz <InfoTip term="lizenzen.lizenz-gewollt" />
        </dt>
        <dd>{wantedText(item)}</dd>
      </dl>
      {canEdit && (
        <WindowActions>
          <button ref={change} type="button" className="button button-primary" onClick={startEdit}>
            Einordnung ändern
          </button>
          {reopen}
        </WindowActions>
      )}
    </>
  );
  return (
    <ReviewDialog
      label={`Konto ohne Stelle: ${title}`}
      badges={
        <span className={STATUS_PILL[item.status]}>{ACCOUNT_STATUS_LABELS[item.status]}</span>
      }
      title={title}
      summary={
        item.status === "offen"
          ? "Dieses Konto hat weder eine Stelle noch einen Platz in einem Kontingent und ist noch nicht eingeordnet."
          : item.status === "faellig"
            ? `Eingeordnet als ${item.kind_name}; die erneute Prüfung ist fällig.`
            : issue
              ? `Eingeordnet als ${item.kind_name}. ${issue}`
              : `Eingeordnet als ${item.kind_name}.`
      }
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      busy={busy}
      dirty={dirty}
      question={
        !deciding ? "Einordnung" : item.kind_id === null ? "Einordnen" : "Einordnung ändern"
      }
      decide={
        deciding || item.kind_id !== null ? (
          <div ref={decide}>{deciding ? form : result}</div>
        ) : undefined
      }
      facts={
        <>
          <dt>Anmeldename</dt>
          <dd>
            {item.upn} <CopyButton value={item.upn} label="Anmeldename kopieren" />
          </dd>
          {item.mail && item.mail !== item.upn && (
            <>
              <dt>Mailadresse</dt>
              <dd>{item.mail}</dd>
            </>
          )}
          <dt>Konto</dt>
          <dd>{item.enabled ? "aktiv" : "deaktiviert"}</dd>
          <dt>In Entra seit</dt>
          <dd>{formatDate(item.first_seen)}</dd>
          <dt>Lizenzgruppen</dt>
          <dd>{item.packages.join(", ") || "keine"}</dd>
          {item.suggestion && (
            <>
              <dt>
                Vorschlag <InfoTip term="lizenzen.kontoart" />
              </dt>
              <dd>{item.suggestion.kind_name} (nach dem Namen)</dd>
            </>
          )}
        </>
      }
      history={
        events === null ? (
          <Loading />
        ) : events.length === 0 ? (
          <p className="small">Noch nichts entschieden.</p>
        ) : (
          <ul className="timeline">
            {events.map((event, index) => (
              <li key={`${event.at}-${index}`}>
                {event.text}
                <span className="fg-sub">
                  <PersonName oid={event.user_oid} name={event.user_name} /> ·{" "}
                  {formatDateTime(event.at)}
                </span>
              </li>
            ))}
          </ul>
        )
      }
    />
  );
}
