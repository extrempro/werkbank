/**
 * Zusammenführung prüfen (IT-Bestand und Lizenzverwaltung): was beim Zusammenlegen der
 * Stellenpläne eine Entscheidung braucht. Liste mit Fenster je Vorgang; die Aktionen je Vorgang kommen
 * vom Server.
 */
import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { ChoiceCards, Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions, type ReviewChoice } from "../../components/ReviewDialog";
import { useReviewSelection, type ReviewSelection } from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
import { ClarifyHead } from "../licensing/shared";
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
import { LICENSING_POSITIONS_PATH } from "../../navigation";
import { positionPath } from "./api";
import {
  applyReviewBulk,
  exportReviews,
  fetchReviewDepartments,
  fetchReviews,
  keepReview,
  mergeReview,
  moveReviewQuotas,
  previewReviewBulk,
  type ReviewBulk,
  renameReviewDepartment,
  reopenReview,
  REVIEW_KIND_LABELS,
  searchDuplicates,
  setReviewDepartment,
  type PositionReview,
  type ReviewKind,
  type ReviewList,
  type ReviewPosition,
} from "./reviewsApi";

const PAGE = 200;
type KindFilter = "alle" | ReviewKind;
type StatusFilter = "offen" | "erledigt";
type ReviewSort = "art" | "angelegt";
type ReviewGroup = "keine" | "art";

const SORTS: readonly SortOption<ReviewSort>[] = [
  { key: "art", label: "Art", up: "A–Z", down: "Z–A" },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: readonly GroupOption<ReviewGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
];
const KIND_ORDER: Record<ReviewKind, number> = {
  doppelt: 0,
  gleiche_person: 1,
  verknuepfung: 2,
  kostenstelle: 3,
  kontingente: 4,
};

function positionsText(item: PositionReview): string {
  return item.positions.map((ref) => `${ref.number} ${ref.name}`).join(", ");
}

export function MergeReviewPage({
  area,
}: {
  /** Wo die Seite geöffnet ist: bestimmt Modul-Label und die Links zu den Stellen */
  area: "IT-Bestand" | "Lizenzverwaltung";
}) {
  const [status, setStatus] = useState<StatusFilter>("offen");
  const [kind, setKind] = useState<KindFilter>("alle");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<ReviewList | null>(null);
  const [departments, setDepartments] = useState<{ id: number; name: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [reload, setReload] = useState(0);
  const [searching, setSearching] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const sortGroup = useSortGroup<ReviewSort, ReviewGroup>({
    storageKey: "werkbank-stellenplan-pruefen-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "art", up: true },
    group: "art",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    Promise.all([fetchReviews(status), fetchReviewDepartments()]).then(
      ([list, depts]) => {
        if (active) {
          setData(list);
          setDepartments(depts);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [status, reload]);

  const items = data?.items ?? [];
  const needle = search.trim().toLocaleLowerCase("de");
  const matching = items.filter(
    (item) =>
      (kind === "alle" || item.kind === kind) &&
      (needle === "" ||
        [item.summary, positionsText(item), item.department].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const ordered = sortedBy(
    matching,
    sortGroup.sort,
    { art: (item) => KIND_ORDER[item.kind], angelegt: (item) => item.created_at },
    (left, right) => left.id - right.id,
  );
  const limited = ordered.slice(0, limit);
  const buckets = groupedBy(
    limited,
    sortGroup.group === "art" ? (item) => String(KIND_ORDER[item.kind]) : null,
  );
  const shownIds = limited.map((item) => item.id);
  const matchingIds = ordered.map((item) => item.id);
  const selection = useSelection(status === "offen" ? shownIds : [], matchingIds);
  const noun = (count: number) => (count === 1 ? "1 Vorgang" : `${count} Vorgänge`);
  const exportRows = (ids?: number[]) =>
    exportReviews(status, ids ?? (kind === "alle" && !needle ? undefined : matchingIds)).catch(
      (problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
        }),
    );
  // Offenes Fenster für die Auswahl
  const [bulkForm, setBulkForm] = useState<"lassen" | "abteilung" | null>(null);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkDept, setBulkDept] = useState("");
  const bulkChosen = departments.find((dept) => String(dept.id) === bulkDept);
  const closeBulk = () => {
    setBulkForm(null);
    setBulkReason("");
    setBulkDept("");
  };
  const bulk = useBulkRun<ReviewBulk>({
    preview: previewReviewBulk,
    apply: applyReviewBulk,
    noun,
    ask,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      setReload((value) => value + 1);
    },
    onExport: (ids) => void exportRows(ids),
    failText: "Die Vorgänge ließen sich nicht ändern.",
  });
  const review = useReviewSelection(ordered, (item) => String(item.id));
  const counts = data?.open_counts ?? {};
  const openTotal = Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0);
  const decided = (text: string) => {
    setMessage({ kind: "status", text });
    review.advance();
    setReload((value) => value + 1);
  };

  const title = (
    <>
      Zusammenführung prüfen <InfoTip term="stellenplan.zusammenfuehrung" />
    </>
  );
  const sub =
    "Fragen zum gemeinsamen Stellenplan von IT-Bestand und Lizenzverwaltung: doppelte Stellen, Kostenstellen ohne Abteilung und anderes, das du entscheiden musst. Nach jedem Abgleich mit der Personalliste sucht die Werkbank neue doppelte Stellen.";
  const searchButton = (
    <button
      type="button"
      className="button button-secondary"
      disabled={searching}
      onClick={() => {
        setSearching(true);
        searchDuplicates()
          .then((found) => {
            setMessage({
              kind: "status",
              text:
                found.created === 0
                  ? "Keine neuen doppelten Stellen gefunden."
                  : `${found.created} ${found.created === 1 ? "neuer Vorgang" : "neue Vorgänge"} „Doppelte Stelle“.`,
            });
            setReload((value) => value + 1);
          })
          .catch((problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Die Suche ist fehlgeschlagen."),
            }),
          )
          .finally(() => setSearching(false));
      }}
    >
      Doppelte Stellen suchen
    </button>
  );

  return (
    <div className="page page-wide fg-page">
      {area === "Lizenzverwaltung" ? (
        <ClarifyHead title={title} sub={sub} actions={searchButton} />
      ) : (
        <header className="page-head fg-head">
          <div>
            <p className="module-label">{area}</p>
            <h1>{title}</h1>
            <p className="page-sub">{sub}</p>
          </div>
          <div className="fg-head-actions">{searchButton}</div>
        </header>
      )}
      <FilterBar<KindFilter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Stelle, Nummer, Abteilung",
          onChange: (value) => {
            setSearch(value);
            setLimit(PAGE);
          },
        }}
        status={{
          label: "Art",
          value: kind,
          onChange: (value) => {
            setKind(value);
            setLimit(PAGE);
          },
          options: [
            { value: "alle", label: "Alle", count: status === "offen" ? openTotal : undefined },
            ...(Object.keys(REVIEW_KIND_LABELS) as ReviewKind[]).map((key) => ({
              value: key,
              label: REVIEW_KIND_LABELS[key],
              count: status === "offen" ? (counts[key] ?? 0) : undefined,
            })),
          ],
        }}
        statusSelect
        extra={
          <>
            <label className="filter-field">
              Stand
              <select
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value as StatusFilter);
                  selection.clear();
                  setLimit(PAGE);
                }}
              >
                <option value="offen">offen</option>
                <option value="erledigt">entschieden</option>
              </select>
            </label>
            <SortGroupFields state={sortGroup} />
          </>
        }
        onReset={
          kind !== "alle" || search || status !== "offen" || sortGroup.changed
            ? () => {
                setKind("alle");
                setSearch("");
                setStatus("offen");
                sortGroup.reset();
              }
            : undefined
        }
      />
      <Feedback message={message} onClose={() => setMessage(null)} />
      {confirmDialog}
      {failed && <p className="hint-box hint-bad">Die Vorgänge ließen sich nicht laden.</p>}
      {!data && !failed && <p role="status">Wird geladen …</p>}
      {data && items.length === 0 && (
        <p className="empty">
          {status === "offen"
            ? "Nichts mehr zu prüfen. Der gemeinsame Stellenplan ist zusammengeführt."
            : "Noch nichts entschieden."}
        </p>
      )}
      {items.length > 0 && (
        <div className="list-head">
          <p className="small" role="status">
            {matching.length === items.length
              ? matching.length
              : `${matching.length} von ${items.length}`}{" "}
            {matching.length === 1 ? "Vorgang" : "Vorgänge"}
          </p>
          <span className="list-head-actions">
            {status === "offen" && shownIds.length > 0 && (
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
        <p className="empty">Kein Vorgang passt zu Suche und Filter.</p>
      )}
      {limited.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky"
          role="region"
          aria-label="Liste der Vorgänge"
          tabIndex={0}
        >
          <table className="table-cards fg-table" aria-label="Vorgänge">
            <thead>
              <tr>
                {status === "offen" && (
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
                  Vorgang
                </SortHeader>
                <th scope="col">Stellen</th>
                <SortHeader state={sortGroup} sortKey="angelegt">
                  {status === "offen" ? "Seit" : "Entschieden"}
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
                      colSpan={status === "offen" ? 4 : 3}
                      title={REVIEW_KIND_LABELS[first.kind]}
                      meta={noun(bucket.rows.length)}
                      open={open}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {(bucket.key && !open ? [] : bucket.rows).map((item) => (
                    <tr key={item.id} {...rowLink({ onOpen: () => review.open(String(item.id)) })}>
                      {status === "offen" && (
                        <td data-label="Auswahl">
                          <input
                            type="checkbox"
                            className="check"
                            aria-label={`${item.kind_label} ${item.id} wählen`}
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
                          {item.kind_label}
                        </button>
                        <span className="fg-sub">{item.summary}</span>
                        {item.status !== "offen" && (
                          <span className="fg-sub">
                            <span
                              className={
                                item.status === "gelassen" ? "pill pill-neutral" : "pill pill-ok"
                              }
                            >
                              {item.status === "gelassen" ? "bewusst so gelassen" : "erledigt"}
                            </span>{" "}
                            {item.resolution}
                          </span>
                        )}
                      </th>
                      <td data-label="Stellen">{positionsText(item) || item.department || "–"}</td>
                      <td
                        data-label={status === "offen" ? "Seit" : "Entschieden"}
                        className="nowrap"
                      >
                        {formatDateTime(
                          status === "offen"
                            ? item.created_at
                            : (item.closed_at ?? item.created_at),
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
      {status === "offen" && (
        <SelectionBar
          selection={selection}
          total={matchingIds.length}
          noun={["Vorgang", "Vorgänge"]}
        >
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setBulkForm("lassen")}
          >
            Bewusst so lassen
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setBulkForm("abteilung")}
          >
            Abteilung zuordnen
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
      {bulkForm === "lassen" && selection.count > 0 && (
        <FormDialog
          narrow
          title={`Bewusst so lassen: ${noun(selection.count)}`}
          dirty={bulkReason !== ""}
          busy={bulk.busy}
          onClose={closeBulk}
          onSubmit={(event) => {
            event.preventDefault();
            bulk.run(
              { ids: selection.ids, action: "lassen", reason: bulkReason.trim() },
              {
                title: `Bewusst so lassen: ${noun(selection.count)}?`,
                action: "{n} so lassen",
                verb: "so gelassen",
              },
            );
          }}
          actions={
            <button
              type="submit"
              className="button button-primary"
              disabled={bulk.busy || bulkReason.trim().length < 3}
            >
              Weiter zur Vorschau
            </button>
          }
        >
          <Field label="Grund" required hint="Gilt für alle gewählten Vorgänge.">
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
          <p className="form-effect">
            Die Vorgänge verschwinden aus den offenen und aus den Aufgaben. Du findest sie unter
            „entschieden“ und kannst sie dort wieder öffnen.
          </p>
        </FormDialog>
      )}
      {bulkForm === "abteilung" && selection.count > 0 && (
        <FormDialog
          narrow
          title={`Abteilung zuordnen: ${noun(selection.count)}`}
          dirty={bulkDept !== ""}
          busy={bulk.busy}
          onClose={closeBulk}
          onSubmit={(event) => {
            event.preventDefault();
            if (!bulkChosen) {
              return;
            }
            bulk.run(
              {
                ids: selection.ids,
                action: "abteilung",
                department_id: bulkChosen.id,
                remember: true,
              },
              {
                title: `Abteilung „${bulkChosen.name}“ für ${noun(selection.count)}?`,
                action: "{n} zuordnen",
                verb: "zugeordnet",
              },
            );
          }}
          actions={
            <button
              type="submit"
              className="button button-primary"
              disabled={bulk.busy || !bulkChosen}
            >
              Weiter zur Vorschau
            </button>
          }
        >
          <Field label="Abteilung" required hint="Nur für Vorgänge „Kostenstelle ohne Abteilung“.">
            {(control) => (
              <select
                {...control}
                value={bulkDept}
                onChange={(event) => setBulkDept(event.target.value)}
              >
                <option value="">bitte wählen</option>
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <p className="form-effect">
            Stellen ohne Abteilung bekommen diese Abteilung. Die Werkbank merkt sich die
            Kostenstellen für den nächsten Abgleich mit der Personalliste.
          </p>
        </FormDialog>
      )}
      {review.current && (
        <ReviewDetail
          key={review.current.id}
          item={review.current}
          area={area}
          departments={departments}
          review={review}
          onDone={decided}
          onFail={(problem, text) => setMessage({ kind: "alert", text: errorText(problem, text) })}
        />
      )}
    </div>
  );
}

function PositionCard({
  position,
  area,
}: {
  position: ReviewPosition;
  area: "IT-Bestand" | "Lizenzverwaltung";
}) {
  const href =
    area === "Lizenzverwaltung" && position.license_id
      ? `${LICENSING_POSITIONS_PATH}?auswahl=${position.license_id}`
      : positionPath(position.id);
  return (
    <dl className="facts">
      <dt>Stelle</dt>
      <dd>
        <Link to={href}>
          {position.number} {position.name}
        </Link>
      </dd>
      <dt>Person</dt>
      <dd>
        {position.person_oid ? (
          <PersonName oid={position.person_oid} name={position.person_name} />
        ) : (
          position.person_text || "frei"
        )}
        {!position.person_oid && position.person_text && (
          <span className="fg-sub">ohne Konto in Entra</span>
        )}
      </dd>
      <dt>Abteilung</dt>
      <dd>{position.department || "–"}</dd>
      <dt>IT-Bestand</dt>
      <dd>
        {position.workplaces} Arbeitsplätze, {position.hardware} Geräte
      </dd>
      <dt>Lizenzpakete</dt>
      <dd>{position.packages.join(", ") || "keine"}</dd>
    </dl>
  );
}

type Run = (call: () => Promise<unknown>, text: string) => void;

/** Fenster eines Vorgangs: was nicht stimmt, die Stellen und was gelten soll. */
function ReviewDetail({
  item,
  area,
  departments,
  review,
  onDone,
  onFail,
}: {
  item: PositionReview;
  area: "IT-Bestand" | "Lizenzverwaltung";
  departments: readonly { id: number; name: string }[];
  review: ReviewSelection<PositionReview>;
  onDone: (text: string) => void;
  onFail: (problem: unknown, text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const run: Run = (call, text) => {
    setBusy(true);
    call()
      .then(() => onDone(text))
      .catch((problem: unknown) => onFail(problem, "Das ließ sich nicht speichern."))
      .finally(() => setBusy(false));
  };
  const offered = new Set(item.actions.map((entry) => entry.action));
  const [first, second] = item.positions;
  const choices: ReviewChoice[] = [];
  if (item.status === "offen") {
    if (offered.has("zusammenfuehren") && first && second) {
      choices.push({
        value: "zusammenfuehren",
        label: "Zusammenführen",
        hint: "Es ist dieselbe Stelle, eine davon geht in der anderen auf.",
        body: <MergeAction item={item} busy={busy} run={run} />,
      });
    }
    if (offered.has("abteilung")) {
      choices.push({
        value: "abteilung",
        label: "Abteilung setzen",
        hint: "Die Kostenstelle gehört zu einer vorhandenen Abteilung.",
        body: <DepartmentAction item={item} departments={departments} busy={busy} run={run} />,
      });
    }
    if (offered.has("umbenennen")) {
      choices.push({
        value: "umbenennen",
        label: "Abteilung umbenennen",
        hint: "Die Abteilung ist richtig, nur der Name passt nicht.",
        body: <RenameAction item={item} busy={busy} run={run} />,
      });
    }
    if (offered.has("kontingente")) {
      choices.push({
        value: "kontingente",
        label: "Kontingente verschieben",
        hint: "Sie gehören zu einer anderen Abteilung.",
        body: <QuotaAction item={item} departments={departments} busy={busy} run={run} />,
      });
    }
  }
  return (
    <ReviewDialog
      label={`Vorgang: ${item.kind_label}`}
      badges={
        <span className={item.status === "offen" ? "pill pill-todo" : "pill pill-ok"}>
          {item.kind_label}
        </span>
      }
      title={item.kind_label}
      summary={item.summary}
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      compare={
        first && second
          ? {
              left: {
                title: `${first.number}`,
                body: <PositionCard position={first} area={area} />,
              },
              right: {
                title: `${second.number}`,
                body: <PositionCard position={second} area={area} />,
              },
            }
          : undefined
      }
      facts={
        first && !second ? (
          <>
            <dt>Stelle</dt>
            <dd>
              <PositionCard position={first} area={area} />
            </dd>
          </>
        ) : item.kind === "kontingente" ? (
          <>
            <dt>Frühere Organisation</dt>
            <dd>{String(item.detail.organisation ?? "")}</dd>
            <dt>Neue Abteilung</dt>
            <dd>{item.department || "–"}</dd>
          </>
        ) : undefined
      }
      busy={busy}
      choices={choices}
      keep={
        offered.has("lassen") || item.status === "gelassen"
          ? {
              accepted: item.status === "gelassen",
              reason: item.resolution,
              by: item.closed_by,
              at: item.closed_at ? formatDateTime(item.closed_at) : "",
              canEdit: true,
              busy,
              hint: "Zum Beispiel: Die Person hat wirklich zwei Stellen.",
              effect: "Der Vorgang verschwindet aus den offenen und aus den Aufgaben.",
              onAccept: (reason) => run(() => keepReview(item.id, reason), "Bewusst so gelassen."),
              onReopen: () => run(() => reopenReview(item.id), "Wieder offen."),
            }
          : undefined
      }
      history={
        item.status === "erledigt" ? (
          <p>
            {item.resolution}
            <span className="fg-sub">
              {item.closed_by}
              {item.closed_at ? ` · ${formatDateTime(item.closed_at)}` : ""}
            </span>
          </p>
        ) : undefined
      }
    />
  );
}

function MergeAction({ item, busy, run }: { item: PositionReview; busy: boolean; run: Run }) {
  const [keep, setKeep] = useState<number | null>(null);
  const others = item.positions.filter((ref) => ref.id !== keep);
  const [merge, setMerge] = useState<number | null>(null);
  const kept = item.positions.find((ref) => ref.id === keep);
  const gone = item.positions.find((ref) => ref.id === merge);
  return (
    <div className="settings-form">
      <ChoiceCards
        legend="Welche Stelle bleibt?"
        value={keep === null ? null : String(keep)}
        options={item.positions.map((ref) => ({
          value: String(ref.id),
          label: `${ref.number} ${ref.name}`,
          hint: `${ref.workplaces} Arbeitsplätze, ${ref.hardware} Geräte, Pakete: ${ref.packages.join(", ") || "keine"}`,
        }))}
        onChange={(value) => {
          setKeep(Number(value));
          const rest = item.positions.filter((ref) => ref.id !== Number(value));
          setMerge(rest.length === 1 ? (rest[0]?.id ?? null) : null);
        }}
      />
      {keep !== null && others.length > 1 && (
        <Field label="Welche Stelle geht darin auf?">
          {(control) => (
            <select
              {...control}
              value={merge ?? ""}
              onChange={(event) => setMerge(event.target.value ? Number(event.target.value) : null)}
            >
              <option value="">bitte wählen</option>
              {others.map((ref) => (
                <option key={ref.id} value={ref.id}>
                  {ref.number} {ref.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <WindowActions>
        <ConfirmButton
          className="button button-primary"
          disabled={busy || !kept || !gone}
          confirm={{
            title: `${gone?.number ?? ""} in ${kept?.number ?? ""} zusammenführen?`,
            text: `Geräte, Arbeitsplätze, Ausgaben, Lizenzpakete und Verlauf von ${gone?.number ?? ""} wandern zu ${kept?.number ?? ""}; ${gone?.number ?? ""} wird danach gelöscht. Plant ${gone?.number ?? ""} ein anderes Basispaket, entfällt es.`,
            action: "Zusammenführen",
            danger: true,
          }}
          onConfirm={() =>
            kept &&
            gone &&
            run(
              () => mergeReview(item.id, kept.id, gone.id),
              `${gone.number} ist in ${kept.number} zusammengeführt.`,
            )
          }
        >
          Zusammenführen
        </ConfirmButton>
      </WindowActions>
    </div>
  );
}

function DepartmentAction({
  item,
  departments,
  busy,
  run,
}: {
  item: PositionReview;
  departments: readonly { id: number; name: string }[];
  busy: boolean;
  run: Run;
}) {
  const [department, setDepartment] = useState("");
  const [remember, setRemember] = useState(true);
  const cost = String(item.detail.kostenstelle ?? item.detail.abteilung ?? "");
  const chosen = departments.find((dept) => String(dept.id) === department);
  const free = item.positions.filter((position) => !position.department).length;
  const kept = item.positions.length - free;
  const others = item.same_cost ?? 0;
  const effect = [
    free === 1
      ? "Die Stelle ohne Abteilung bekommt die Abteilung."
      : free > 1
        ? `Die ${free} Stellen ohne Abteilung bekommen die Abteilung.`
        : "",
    kept > 0
      ? `${kept === 1 ? "Eine Stelle hat" : `${kept} Stellen haben`} schon eine Abteilung und ${kept === 1 ? "behält" : "behalten"} sie.`
      : "",
    others > 0
      ? `Das gilt auch für ${others === 1 ? "einen weiteren offenen Vorgang" : `${others} weitere offene Vorgänge`} mit derselben Kostenstelle; sie werden mit erledigt; ihre Stellen ohne Abteilung bekommen sie auch.`
      : "",
    remember ? `Beim nächsten Abgleich gilt „${cost}“ als „${chosen?.name ?? ""}“.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="settings-form">
      {others > 0 && (
        <p className="small">
          {others === 1
            ? "Ein weiterer offener Vorgang hat dieselbe Kostenstelle und wird mitentschieden."
            : `${others} weitere offene Vorgänge haben dieselbe Kostenstelle und werden mitentschieden.`}
        </p>
      )}
      <Field label="Abteilung" hint={`Kostenstelle in der früheren Liste: „${cost}“`}>
        {(control) => (
          <select
            {...control}
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
          >
            <option value="">bitte wählen</option>
            {departments.map((dept) => (
              <option key={dept.id} value={dept.id}>
                {dept.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <label className="check-label">
        <input
          type="checkbox"
          className="check"
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
        />
        Kostenstelle für den Abgleich mit der Personalliste merken
      </label>
      <WindowActions>
        <ConfirmButton
          className="button button-primary"
          disabled={busy || !chosen}
          confirm={{
            title: `Abteilung „${chosen?.name ?? ""}“ setzen?`,
            text: effect,
            action: "Abteilung setzen",
          }}
          onConfirm={() =>
            chosen &&
            run(
              () => setReviewDepartment(item.id, chosen.id, remember),
              `Abteilung ${chosen.name} gesetzt.`,
            )
          }
        >
          Abteilung setzen
        </ConfirmButton>
      </WindowActions>
    </div>
  );
}

function RenameAction({ item, busy, run }: { item: PositionReview; busy: boolean; run: Run }) {
  const [name, setName] = useState(item.department);
  return (
    <div className="settings-form">
      <Field label="Neuer Name der Abteilung">
        {(control) => (
          <input
            {...control}
            type="text"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <WindowActions>
        <ConfirmButton
          className="button button-primary"
          disabled={busy || !name.trim() || name.trim() === item.department}
          confirm={{
            title: `Abteilung in „${name.trim()}“ umbenennen?`,
            text: "Der Name gilt im ganzen Stellenplan, also auch im IT-Bestand.",
            action: "Umbenennen",
          }}
          onConfirm={() =>
            run(() => renameReviewDepartment(item.id, name.trim()), "Abteilung umbenannt.")
          }
        >
          Umbenennen
        </ConfirmButton>
      </WindowActions>
    </div>
  );
}

function QuotaAction({
  item,
  departments,
  busy,
  run,
}: {
  item: PositionReview;
  departments: readonly { id: number; name: string }[];
  busy: boolean;
  run: Run;
}) {
  const [department, setDepartment] = useState("");
  const chosen = departments.find((dept) => String(dept.id) === department);
  return (
    <div className="settings-form">
      <Field label="Kontingente einer vorhandenen Abteilung geben">
        {(control) => (
          <select
            {...control}
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
          >
            <option value="">bitte wählen</option>
            {departments
              .filter((dept) => dept.id !== item.department_id)
              .map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name}
                </option>
              ))}
          </select>
        )}
      </Field>
      <WindowActions>
        <ConfirmButton
          className="button button-primary"
          disabled={busy || !chosen}
          confirm={{
            title: `Kontingente an „${chosen?.name ?? ""}“ geben?`,
            text: `Die Kontingente hängen danach an „${chosen?.name ?? ""}“. Die Abteilung „${item.department}“ bleibt; löschen kannst du sie im IT-Bestand unter Stammdaten.`,
            action: "Kontingente verschieben",
          }}
          onConfirm={() =>
            chosen &&
            run(
              () => moveReviewQuotas(item.id, chosen.id),
              `Kontingente an ${chosen.name} gegeben.`,
            )
          }
        >
          Kontingente verschieben
        </ConfirmButton>
      </WindowActions>
    </div>
  );
}
