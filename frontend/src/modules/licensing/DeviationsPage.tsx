import { useEffect, useRef, useState } from "react";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useSelection } from "../../components/Bulk";
import { CopyButton } from "../../components/CopyButton";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions, type ReviewChoice } from "../../components/ReviewDialog";
import { useReviewSelection, type ReviewSelection } from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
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
import {
  LICENSING_PACKAGES_PATH,
  LICENSING_POSITIONS_PATH,
  LICENSING_QUOTAS_PATH,
} from "../../navigation";
import { AdoptDialog } from "./AdoptDialog";
import {
  acceptDeviation,
  ADOPT_LIMIT,
  exportDeviations,
  fetchDeviations,
  fixDeviation,
  refreshPackages,
  reopenDeviation,
  type Deviation,
  type DeviationGroup as EntraGroup,
  type DeviationList,
} from "./api";
import { ClarifyHead, LicensingReadOnlyNote, useCanEditLicensing } from "./shared";

const PAGE = 200;

type DeviationSort = "art" | "betrifft" | "seit";
type DeviationGroup = "keine" | "art" | "stufe";
type DeviationFilter = "alle" | "warnung" | "hinweis" | "neu" | "gelassen";

const SORTS: readonly SortOption<DeviationSort>[] = [
  { key: "art", label: "Art", up: "feste Reihenfolge", down: "umgekehrt" },
  { key: "betrifft", label: "Betrifft", up: "A–Z", down: "Z–A" },
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
];

const GROUPS: readonly GroupOption<DeviationGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "stufe", label: "nach Stufe" },
];

const LEVEL_LABELS = { warnung: "Warnung", hinweis: "Hinweis" } as const;

/** Genau dieses Kontingent, nicht nur die Liste. */
function quotaHref(id: number): string {
  return `${LICENSING_QUOTAS_PATH}?auswahl=${id}`;
}

/** Wohin eine Abweichung führt: zur Stelle, sonst zu den Paketen. */
export function deviationHref(item: Deviation): string {
  if (item.position_id !== null) {
    return `${LICENSING_POSITIONS_PATH}?auswahl=${item.position_id}`;
  }
  return item.quota_id !== null ? quotaHref(item.quota_id) : LICENSING_PACKAGES_PATH;
}

/** M365 › Lizenzverwaltung › Abgleich: Plan gegen Lizenzgruppen in Entra. */
export function DeviationsPage() {
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "lizenz-abgleich");
  const canEdit = useCanEditLicensing();
  const [data, setData] = useState<DeviationList | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<DeviationFilter>("alle");
  const [kind, setKind] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const sortGroup = useSortGroup<DeviationSort, DeviationGroup>({
    storageKey: "werkbank-lizenz-abgleich-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "art", up: true },
    group: "art",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  const load = () =>
    fetchDeviations().then(
      (result) => {
        setData(result);
        setFailed(false);
      },
      () => setFailed(true),
    );

  useEffect(() => {
    void load();
  }, []);

  const all = data?.entries ?? [];
  // „So gelassen“ nur im eigenen Filter, sonst die offenen
  const entries = all.filter((item) => item.accepted === (status === "gelassen"));
  const accepted = all.filter((item) => item.accepted).length;
  const kindOrder = Object.keys(data?.kinds ?? {});
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = entries.filter(
    (item) =>
      (status === "alle" ||
        status === "gelassen" ||
        (status === "neu" ? item.new : item.level === status)) &&
      (kind === "" || item.kind === kind) &&
      (needle === "" ||
        [item.title, item.subject, item.detail].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const compare = (left: Deviation, right: Deviation): number => {
    switch (sortGroup.sort.key) {
      case "betrifft":
        return left.subject.localeCompare(right.subject, "de", { sensitivity: "base" });
      case "seit":
        return (left.first_seen ?? "").localeCompare(right.first_seen ?? "");
      default:
        return kindOrder.indexOf(left.kind) - kindOrder.indexOf(right.kind);
    }
  };
  const ordered = [...shown].sort(
    compareStable(compare, sortGroup.sort.up, (left, right) => left.key.localeCompare(right.key)),
  );
  const visible = ordered.slice(0, limit);
  const buckets: { key: string; title: string; rows: Deviation[] }[] = [];
  if (sortGroup.group === "keine") {
    buckets.push({ key: "", title: "", rows: visible });
  } else {
    const keys =
      sortGroup.group === "art" ? kindOrder : (["warnung", "hinweis"] as readonly string[]);
    for (const key of keys) {
      const rows = visible.filter((item) =>
        sortGroup.group === "art" ? item.kind === key : item.level === key,
      );
      if (rows.length) {
        buckets.push({
          key,
          title:
            sortGroup.group === "art"
              ? (data?.kinds[key] ?? key)
              : LEVEL_LABELS[key as keyof typeof LEVEL_LABELS],
          rows,
        });
      }
    }
  }
  const filtered = needle !== "" || status !== "alle" || kind !== "";
  const open = all.filter((item) => !item.accepted);
  const counts = {
    warnung: open.filter((item) => item.level === "warnung").length,
    hinweis: open.filter((item) => item.level === "hinweis").length,
    neu: open.filter((item) => item.new).length,
  };
  const review = useReviewSelection(ordered, (item) => item.key);
  // Auswahl nur, wo sich mehrere zusammen entscheiden lassen: nicht bei den gelassenen
  const pickable = canEdit && status !== "gelassen";
  const matchingKeys = ordered.map((item) => item.key);
  const selection = useSelection<string>(
    pickable ? visible.map((item) => item.key) : [],
    pickable ? matchingKeys : [],
  );
  const [adopting, setAdopting] = useState(false);
  const exportRows = (keys?: string[]) =>
    exportDeviations(status === "gelassen", keys ?? (filtered ? matchingKeys : undefined)).catch(
      (problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
        }),
    );
  const changed = (text: string, keep: boolean) => {
    setMessage({ kind: "status", text });
    // Nach einer Korrektur rechnet der Server neu: Liste laden, das Fenster springt weiter
    if (!keep) {
      review.advance();
    }
    void load();
  };

  const refresh = () => {
    setBusy(true);
    refreshPackages()
      .then(() => load())
      .then(() => setMessage({ kind: "status", text: "Der Abgleich mit Entra ist aktuell." }))
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Abgleich mit Entra ist fehlgeschlagen."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="page page-wide fg-page">
      <ClarifyHead
        title="Abgleich mit Entra"
        sub="Wo die Planung und die Lizenzgruppen in Entra nicht zusammenpassen. Die Werkbank gleicht stündlich ab."
        actions={
          canEdit ? (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={refresh}
            >
              {busy ? "Wird abgeglichen …" : "Jetzt abgleichen"}
            </button>
          ) : undefined
        }
      />
      <LicensingReadOnlyNote />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Der Abgleich konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && (
        <p className="small fg-count">
          {data.fetched_at
            ? `Stand der Lizenzgruppen: ${formatDateTime(data.fetched_at)}`
            : "Die Lizenzgruppen wurden noch nicht gelesen."}{" "}
          <InfoTip term="lizenzen.abgleich" />
        </p>
      )}
      {data && all.length === 0 && (
        <p className="panel panel-empty">Planung und Entra passen zusammen.</p>
      )}
      {data && all.length > 0 && (
        <FilterBar<DeviationFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Person, Stelle oder Paket",
            onChange: (value) => {
              setSearch(value);
              setLimit(PAGE);
            },
          }}
          status={{
            label: "Stufe",
            value: status,
            onChange: (value) => {
              setStatus(value);
              setLimit(PAGE);
            },
            options: [
              { value: "alle", label: "Alle offenen", count: open.length },
              { value: "warnung", label: "Warnungen", count: counts.warnung },
              { value: "hinweis", label: "Hinweise", count: counts.hinweis },
              { value: "neu", label: "Neu", count: counts.neu },
              { value: "gelassen", label: "Bewusst so gelassen", count: accepted },
            ],
          }}
          moreActive={kind ? 1 : 0}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setStatus("alle");
                  setKind("");
                  setLimit(PAGE);
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
          more={
            <label className="filter-field">
              Art
              <select value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="">alle</option>
                {kindOrder.map((key) => (
                  <option key={key} value={key}>
                    {data.kinds[key]}
                  </option>
                ))}
              </select>
            </label>
          }
        />
      )}
      {data && all.length > 0 && entries.length === 0 && (
        <p className="empty">
          {status === "gelassen"
            ? "Keine Abweichung ist bewusst so gelassen."
            : "Alle Abweichungen sind bewusst so gelassen."}
        </p>
      )}
      {data && entries.length > 0 && (
        <div className="list-head">
          <p className="small fg-count" role="status">
            {filtered ? `${shown.length} von ${entries.length}` : entries.length}{" "}
            {entries.length === 1 ? "Abweichung" : "Abweichungen"}
          </p>
          <span className="list-head-actions">
            {shown.length > 0 && <ColumnResetButton state={columns} />}
            {pickable && shown.length > 0 && (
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
              disabled={shown.length === 0}
              onClick={() => void exportRows()}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {entries.length > 0 && shown.length === 0 && (
        <p className="empty">Keine Abweichung passt zu Suche und Filter.</p>
      )}
      {shown.length > 0 && (
        <>
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Abweichungen"
            tabIndex={0}
          >
            <table ref={columnsRef} className="table-cards fg-table" aria-label="Abweichungen">
              <thead>
                <tr>
                  {pickable && (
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
                  <SortHeader state={sortGroup} sortKey="art">
                    Art
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="betrifft">
                    Betrifft
                  </SortHeader>
                  <th scope="col">Einzelheiten</th>
                  <SortHeader state={sortGroup} sortKey="seit">
                    Seit
                  </SortHeader>
                </tr>
              </thead>
              {buckets.map((bucket) => (
                <tbody key={bucket.key || "alle"}>
                  {bucket.key && (
                    <GroupHead
                      colSpan={pickable ? 5 : 4}
                      title={bucket.title}
                      meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Abweichung" : "Abweichungen"}`}
                      open={groupsOpen.isOpen(bucket.key)}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {(bucket.key && !groupsOpen.isOpen(bucket.key) ? [] : bucket.rows).map((item) => (
                    <tr key={item.key} {...rowLink({ onOpen: () => review.open(item.key) })}>
                      {pickable && (
                        <td data-label="Auswahl">
                          <input
                            type="checkbox"
                            className="check"
                            aria-label={`${item.subject}: ${item.title} wählen`}
                            checked={selection.has(item.key)}
                            onChange={(event) => selection.toggle(item.key, event.target.checked)}
                          />
                        </td>
                      )}
                      <td data-label="Art">
                        <span
                          className={item.level === "warnung" ? "pill pill-bad" : "pill pill-info"}
                        >
                          {LEVEL_LABELS[item.level]}
                        </span>{" "}
                        {item.title}
                      </td>
                      <th scope="row">
                        <button
                          type="button"
                          className="button-link link-title row-title"
                          onClick={() => review.open(item.key)}
                        >
                          {item.subject}
                        </button>
                      </th>
                      <td data-label="Einzelheiten">{item.detail}</td>
                      <td data-label="Seit" className="nowrap">
                        {item.first_seen ? formatDateTime(item.first_seen) : "–"}
                        {item.new && (
                          <>
                            {" "}
                            <span className="pill pill-todo">neu</span>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </>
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
      <SelectionBar
        selection={selection}
        total={matchingKeys.length}
        noun={["Abweichung", "Abweichungen"]}
      >
        <button
          type="button"
          className="button button-primary"
          onClick={() =>
            selection.count > ADOPT_LIMIT
              ? setMessage({
                  kind: "alert",
                  text: `Höchstens ${ADOPT_LIMIT} Abweichungen auf einmal. Grenz die Auswahl ein, zum Beispiel nach Art.`,
                })
              : setAdopting(true)
          }
        >
          Gruppen aus Entra übernehmen
        </button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => void exportRows(selection.ids)}
        >
          Auswahl exportieren
        </button>
      </SelectionBar>
      {adopting && (
        <AdoptDialog
          keys={selection.ids}
          onClose={() => setAdopting(false)}
          onExport={() => void exportRows(selection.ids)}
          onDone={(text) => {
            setAdopting(false);
            selection.clear();
            setMessage({ kind: "status", text });
            void load();
          }}
        />
      )}
      {review.current && (
        <DeviationDetail
          key={review.current.key}
          item={review.current}
          canEdit={canEdit}
          review={review}
          onChanged={changed}
          onFail={(problem, text) => setMessage({ kind: "alert", text: errorText(problem, text) })}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

const ENTRA_GROUP_URL =
  "https://entra.microsoft.com/#view/Microsoft_AAD_IAM/GroupDetailsMenuBlade/~/Members/groupId/";

function GroupList({ groups, empty }: { groups: EntraGroup[]; empty: string }) {
  if (groups.length === 0) {
    return <p className="small">{empty}</p>;
  }
  return (
    <ul className="review-list">
      {groups.map((group) => (
        <li key={group.package_id}>
          <strong>{group.package_name}</strong>
          {group.group_name && <span className="fg-sub">Gruppe {group.group_name}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Fenster einer Abweichung: was nicht stimmt, geplant gegen Entra, und was gelten soll. */
function DeviationDetail({
  item,
  canEdit,
  review,
  onChanged,
  onFail,
}: {
  item: Deviation;
  canEdit: boolean;
  review: ReviewSelection<Deviation>;
  onChanged: (text: string, keep: boolean) => void;
  onFail: (problem: unknown, text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = (call: () => Promise<Deviation>, text: string, keep: boolean) => {
    setBusy(true);
    call()
      .then(() => onChanged(text, keep))
      .catch((problem: unknown) => onFail(problem, "Das ließ sich nicht speichern."))
      .finally(() => setBusy(false));
  };
  // Gruppen, um die es in Entra geht: die geplanten, die der Person fehlen, und die, in denen
  // sie ohne Plan ist
  const plannedIds = new Set(item.planned.map((group) => group.package_id));
  const entraIds = new Set(item.in_entra.map((group) => group.package_id));
  const missing = item.planned.filter((group) => !entraIds.has(group.package_id));
  const extra = item.in_entra.filter((group) => !plannedIds.has(group.package_id));
  const showEntra = Boolean(item.person_oid) && (missing.length > 0 || extra.length > 0);
  const choices: ReviewChoice[] = item.fixes.map((fix) => ({
    value: fix.action,
    label: fix.label,
    hint:
      fix.action === "aus_kontingent"
        ? "Die Person soll nicht mehr im Kontingent stehen."
        : "Entra stimmt, der Plan war veraltet.",
    body: (
      <>
        <p className="form-effect">
          {fix.action === "aus_kontingent"
            ? `${item.subject} ist danach ${fix.after}. Der Platz wird frei, die Stelle bleibt.`
            : `Danach plant die Stelle „${fix.after}“.`}{" "}
          In Entra ändert sich nichts.
        </p>
        <WindowActions>
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => run(() => fixDeviation(item, fix), "Plan angepasst.", false)}
          >
            Plan anpassen
          </button>
        </WindowActions>
      </>
    ),
  }));
  if (showEntra) {
    choices.push({
      value: "entra",
      label: "Der Plan stimmt, ich ändere Entra",
      hint: "Beim nächsten Abgleich ist die Abweichung weg.",
      body: (
        <>
          <p>
            Die Werkbank schreibt nichts in Entra. Nimm die Person im Entra Admin Center in die
            Gruppe auf bzw. aus ihr heraus.
          </p>
          <ul className="review-copy">
            {item.person_upn && (
              <li>
                Anmeldename: <code>{item.person_upn}</code>{" "}
                <CopyButton value={item.person_upn} label="Anmeldename kopieren" />
              </li>
            )}
            {[
              ...missing.map((group) => ({ group, add: true })),
              ...extra.map((group) => ({ group, add: false })),
            ].map(({ group, add }) => (
              <li key={`${add}-${group.package_id}`}>
                {add ? "Aufnehmen in" : "Herausnehmen aus"}{" "}
                <strong>{group.group_name || group.package_name}</strong>{" "}
                <CopyButton
                  value={group.group_name || group.package_name}
                  label="Gruppennamen kopieren"
                />{" "}
                <a
                  href={`${ENTRA_GROUP_URL}${group.group_oid}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  In Entra öffnen
                </a>
              </li>
            ))}
          </ul>
          {review.next && (
            <WindowActions>
              <button type="button" className="button button-primary" onClick={review.next}>
                Weiter zur nächsten
              </button>
            </WindowActions>
          )}
        </>
      ),
    });
  }
  const hasFacts = Boolean(item.person_oid || item.position || item.quota_name);
  return (
    <ReviewDialog
      label={`Abweichung: ${item.title}`}
      badges={
        <>
          <span className={item.level === "warnung" ? "pill pill-bad" : "pill pill-info"}>
            {LEVEL_LABELS[item.level]}
          </span>
          <span>{item.title}</span>
        </>
      }
      title={item.subject}
      summary={item.detail}
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      compare={
        item.planned.length > 0 || item.in_entra.length > 0
          ? {
              left: {
                title: "Geplant",
                body: <GroupList groups={item.planned} empty="keine Lizenz" />,
              },
              right: {
                title: "In Entra",
                body: (
                  <GroupList
                    groups={item.in_entra}
                    empty={item.person_oid ? "in keiner Lizenzgruppe" : "–"}
                  />
                ),
              },
            }
          : undefined
      }
      facts={
        hasFacts ? (
          <>
            {item.person_oid && (
              <>
                <dt>Person</dt>
                <dd>
                  <PersonName oid={item.person_oid} name={item.subject} />
                  {item.person_upn && <span className="fg-sub">{item.person_upn}</span>}
                </dd>
              </>
            )}
            {item.position && (
              <>
                <dt>Stelle</dt>
                <dd>
                  <Link to={`${LICENSING_POSITIONS_PATH}?auswahl=${item.position.id}`}>
                    {item.position.number} {item.position.title}
                  </Link>
                  {item.position.department && (
                    <span className="fg-sub">{item.position.department}</span>
                  )}
                </dd>
              </>
            )}
            {item.quota_name && (
              <>
                <dt>Kontingent</dt>
                <dd>
                  <Link
                    to={item.quota_id !== null ? quotaHref(item.quota_id) : LICENSING_QUOTAS_PATH}
                  >
                    {item.quota_name}
                  </Link>
                </dd>
              </>
            )}
          </>
        ) : undefined
      }
      choices={canEdit && !item.accepted ? choices : []}
      busy={busy}
      keep={{
        accepted: item.accepted,
        reason: item.accepted_reason,
        by: item.accepted_by,
        at: item.accepted_at ? formatDateTime(item.accepted_at) : "",
        canEdit,
        busy,
        hint: "Zum Beispiel: Stelle wird bald besetzt.",
        effect:
          "Die Abweichung verschwindet aus den offenen und aus den Aufgaben. Ändert sich an ihr etwas, ist sie wieder offen.",
        onAccept: (reason) =>
          run(() => acceptDeviation(item.key, reason), "Bewusst so gelassen.", false),
        onReopen: () => run(() => reopenDeviation(item.key), "Wieder offen.", true),
      }}
    >
      {canEdit && !item.accepted && choices.length === 0 && (
        <p>
          Für diese Art gibt es keine Korrektur auf Knopfdruck.{" "}
          <Link to={deviationHref(item)}>
            {item.position_id !== null
              ? "Stelle öffnen"
              : item.quota_id !== null
                ? "Kontingent öffnen"
                : "Pakete öffnen"}
          </Link>
        </p>
      )}
    </ReviewDialog>
  );
}
