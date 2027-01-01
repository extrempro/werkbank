import { DeptTag } from "../../components/DeptTag";
import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions, type ReviewChoice } from "../../components/ReviewDialog";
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
import { LICENSING_IMPORT_PATH, LICENSING_POSITIONS_PATH } from "../../navigation";
import { LeavingSoftware } from "../inventory/LeavingSoftware";
import {
  deviceProblems,
  DevicesError,
  PersonDevices,
  toDeviceChoices,
  useLeavingDevices,
  type DeviceSource,
} from "../inventory/PersonDevices";
import { PersonPicker } from "../inventory/PersonPicker";
import type { Person } from "../inventory/api";
import {
  applyCaseBulk,
  caseWithoutAccount,
  exportCases,
  fetchCases,
  freeCasePosition,
  keepCase,
  linkCasePerson,
  previewCaseBulk,
  searchLicensePeople,
  setCaseTitle,
  type CaseBulk,
  type CaseBulkAction,
  type CaseKind,
  type CaseStatus,
  type LicenseCase,
  type LicenseCaseList,
} from "./api";
import { ClarifyHead } from "./shared";

const PAGE = 200;

export const CASE_KIND_LABELS: Record<CaseKind, string> = {
  person: "Person nicht eindeutig",
  bezeichnung: "Bezeichnung fehlt",
  nicht_in_liste: "Nicht in der Personalliste",
};

const MATCH_TEXT: Record<string, string> = {
  mehrdeutig: "Es gibt mehrere Konten mit diesem Namen.",
  aehnlich: "Es gibt nur ähnliche Namen.",
  nicht_gefunden: "Niemand mit diesem Namen.",
  deaktiviert: "Das Konto ist deaktiviert.",
};

type KindFilter = "alle" | CaseKind;
type CaseSort = "seit" | "stelle" | "abteilung" | "art";
type CaseGroup = "keine" | "art" | "abteilung";

const SORTS: readonly SortOption<CaseSort>[] = [
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "stelle", label: "Stelle", up: "A–Z", down: "Z–A" },
  { key: "abteilung", label: "Abteilung", up: "A–Z", down: "Z–A" },
  { key: "art", label: "Art", up: "A–Z", down: "Z–A" },
];

const GROUPS: readonly GroupOption<CaseGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "abteilung", label: "nach Abteilung" },
];

const KIND_ORDER: Record<CaseKind, number> = { person: 1, bezeichnung: 2, nicht_in_liste: 3 };

function personOf(item: LicenseCase): string {
  return item.person_name || item.person_text || item.list_name;
}

/** M365 › Lizenzverwaltung › Vorgänge: was der Abgleich mit der Personalliste offen lässt. */
export function CasesPage() {
  const [status, setStatus] = useState<CaseStatus>("offen");
  const [kind, setKind] = useState<KindFilter>("alle");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<LicenseCaseList | null>(null);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [reload, setReload] = useState(0);
  const [ask, confirmDialog] = useConfirm();
  const sortGroup = useSortGroup<CaseSort, CaseGroup>({
    storageKey: "werkbank-lizenz-vorgaenge-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "seit", up: true },
    group: "art",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchCases(status).then(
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
  }, [status, reload]);

  const cases = data?.cases ?? [];
  const needle = search.trim().toLocaleLowerCase("de");
  const matching = cases.filter(
    (item) =>
      (kind === "alle" || item.kind === kind) &&
      (needle === "" ||
        [item.number, item.title, personOf(item), item.department].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const ordered = sortedBy(
    matching,
    sortGroup.sort,
    {
      seit: (item) => item.created_at,
      stelle: (item) => item.title,
      abteilung: (item) => item.department,
      art: (item) => KIND_ORDER[item.kind],
    },
    (left, right) => left.id - right.id,
  );
  const limited = ordered.slice(0, limit);
  const byDepartment = sortGroup.group === "abteilung";
  const buckets = groupedBy(
    limited,
    sortGroup.group === "art"
      ? (item) => String(KIND_ORDER[item.kind])
      : byDepartment
        ? // Nie leer, sonst fehlte der Gruppe der Kopf
          (item) => item.department || "Ohne Abteilung"
        : null,
  );
  const shownIds = limited.map((item) => item.id);
  const matchingIds = ordered.map((item) => item.id);
  const selection = useSelection(status === "offen" ? shownIds : [], matchingIds);
  const noun = (count: number) => (count === 1 ? "1 Vorgang" : `${count} Vorgänge`);
  const exportRows = (ids?: number[]) =>
    exportCases(status, ids ?? (kind === "alle" && !needle ? undefined : matchingIds)).catch(
      (problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
        }),
    );
  const [freeing, setFreeing] = useState(false);
  const bulkDone = () => {
    setFreeing(false);
    selection.clear();
    setReload((value) => value + 1);
  };
  const bulk = useBulkRun<CaseBulk>({
    preview: previewCaseBulk,
    apply: applyCaseBulk,
    noun,
    ask,
    onMessage: setMessage,
    onDone: bulkDone,
    onExport: (ids) => void exportRows(ids),
    failText: "Die Vorgänge ließen sich nicht erledigen.",
  });
  const chosen = new Set(selection.ids);
  const left: DeviceSource | null =
    freeing && selection.count > 0
      ? {
          area: "lizenz",
          ids: [
            ...new Set(
              cases
                .filter((item) => item.kind === "nicht_in_liste" && chosen.has(item.id))
                .map((item) => item.position_id),
            ),
          ],
        }
      : null;
  const leaving = useLeavingDevices(left);
  const review = useReviewSelection(ordered, (item) => String(item.id));
  const counts = data?.open_counts ?? {};
  const openTotal = Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0);

  // Nach einer Entscheidung: Rückmeldung, das Fenster springt zum nächsten offenen Vorgang,
  // die Liste lädt neu
  const decided = (text: string) => {
    setMessage({ kind: "status", text });
    review.advance();
    setReload((value) => value + 1);
  };

  const bulkButton = (action: CaseBulkAction, label: string, verb: string, danger = false) => (
    <button
      type="button"
      className="button button-secondary"
      disabled={bulk.busy}
      onClick={() =>
        bulk.run(
          { ids: selection.ids, action },
          { title: `${label}: ${noun(selection.count)}?`, action: `{n} erledigen`, verb, danger },
        )
      }
    >
      {label}
    </button>
  );

  return (
    <div className="page page-wide fg-page">
      <ClarifyHead
        title="Vorgänge"
        sub="Offene Fragen aus früheren Abgleichen der Lizenzverwaltung mit der Personalliste. Neue entstehen hier nicht mehr: der gemeinsame Abgleich klärt sie gleich in der Vorschau. Ein Vorgang schließt sich, sobald das Problem an der Stelle erledigt ist."
      />
      <FilterBar<KindFilter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Nummer, Stelle, Person, Abteilung",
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
            ...(Object.keys(CASE_KIND_LABELS) as CaseKind[]).map((key) => ({
              value: key,
              label: CASE_KIND_LABELS[key],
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
                  setStatus(event.target.value as CaseStatus);
                  selection.clear();
                  setLimit(PAGE);
                }}
              >
                <option value="offen">offen</option>
                <option value="erledigt">erledigt</option>
              </select>
            </label>
            <SortGroupFields state={sortGroup} />
          </>
        }
        onReset={
          kind !== "alle" || search || status !== "offen"
            ? () => {
                setKind("alle");
                setSearch("");
                setStatus("offen");
              }
            : undefined
        }
      />
      <Feedback message={message} onClose={() => setMessage(null)} />
      {confirmDialog}
      {failed && <p className="hint-box hint-bad">Die Vorgänge ließen sich nicht laden.</p>}
      {!data && !failed && <Loading page />}
      {data && cases.length === 0 && (
        <p className="empty">
          {status === "offen" ? (
            <>
              Keine offenen Vorgänge. Der{" "}
              <Link to={LICENSING_IMPORT_PATH}>Abgleich mit der Personalliste</Link> klärt Fragen
              jetzt gleich in seiner Vorschau.
            </>
          ) : (
            "Noch keine erledigten Vorgänge."
          )}
        </p>
      )}
      {cases.length > 0 && (
        <div className="list-head">
          <p className="small" role="status">
            {matching.length === cases.length
              ? matching.length
              : `${matching.length} von ${cases.length}`}{" "}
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
      {cases.length > 0 && matching.length === 0 && (
        <p className="empty">Kein Vorgang passt zu Suche und Filter.</p>
      )}
      {limited.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-dept"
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
                <SortHeader state={sortGroup} sortKey="stelle">
                  Stelle
                </SortHeader>
                {!byDepartment && (
                  <SortHeader state={sortGroup} sortKey="abteilung">
                    Abteilung
                  </SortHeader>
                )}
                <SortHeader state={sortGroup} sortKey="art">
                  Vorgang
                </SortHeader>
                <th scope="col">Person</th>
                <SortHeader state={sortGroup} sortKey="seit">
                  {status === "offen" ? "Seit" : "Erledigt"}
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
                      colSpan={(status === "offen" ? 5 : 4) + (byDepartment ? 0 : 1)}
                      title={
                        sortGroup.group === "art" ? (
                          CASE_KIND_LABELS[first.kind]
                        ) : (
                          <DeptTag department={first.department_ref} none="ohne Abteilung" />
                        )
                      }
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
                            aria-label={`${item.title} wählen`}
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
                          {item.title}
                        </button>
                        <span className="fg-sub">{item.number}</span>
                      </th>
                      {!byDepartment && (
                        <td data-label="Abteilung">
                          <DeptTag department={item.department_ref} none="ohne Abteilung" />
                        </td>
                      )}
                      <td data-label="Vorgang">
                        <span
                          className={item.status === "offen" ? "pill pill-todo" : "pill pill-ok"}
                        >
                          {CASE_KIND_LABELS[item.kind]}
                        </span>
                        {item.status === "erledigt" && (
                          <span className="fg-sub">{item.resolution}</span>
                        )}
                      </td>
                      <td data-label="Person">
                        {personOf(item) ? (
                          <PersonName oid={item.person_oid} name={personOf(item)} link={false} />
                        ) : (
                          "–"
                        )}
                      </td>
                      <td data-label={status === "offen" ? "Seit" : "Erledigt"} className="nowrap">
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
          {bulkButton("bezeichnung_behalten", "Bezeichnung der Kostenstelle behalten", "erledigt")}
          {bulkButton("ohne_konto", "Ohne Konto lassen", "erledigt")}
          {bulkButton("lassen", "So lassen", "erledigt")}
          <button
            type="button"
            className="button button-secondary"
            disabled={bulk.busy}
            onClick={() => setFreeing(true)}
          >
            Person austragen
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
      {status === "offen" && freeing && selection.count > 0 && (
        <BulkDialog<CaseBulk>
          title={`Person austragen: ${noun(selection.count)}`}
          sub="Die Personen werden von ihren Stellen genommen. Die Stellen bleiben mit ihren Paketen und sind danach frei."
          narrow={false}
          dirty={Object.keys(leaving.choices).length > 0}
          ready={leaving.ready}
          body={
            deviceProblems(leaving.places, leaving.choices).length > 0
              ? null
              : {
                  ids: selection.ids,
                  action: "austragen",
                  devices: toDeviceChoices(leaving.places, leaving.choices),
                }
          }
          preview={previewCaseBulk}
          apply={applyCaseBulk}
          noun={noun}
          action="{n} erledigen"
          verb="erledigt"
          danger
          onClose={() => setFreeing(false)}
          onDone={bulkDone}
          onMessage={setMessage}
          onExport={() => void exportRows(selection.ids)}
          failText="Die Vorgänge ließen sich nicht erledigen."
        >
          {!leaving.ready && !leaving.error && <Loading text="Geräte werden geladen …" />}
          {leaving.ready && leaving.places.length === 0 && (
            <p>An diesen Stellen hängen keine Geräte.</p>
          )}
          <PersonDevices
            places={leaving.places}
            choices={leaving.choices}
            onChange={leaving.setChoices}
            leaving={leaving.places.map((place) => place.id)}
          />
          <DevicesError error={leaving.error} reload={leaving.reload} />
          <LeavingSoftware source={left} />
        </BulkDialog>
      )}
      {review.current && (
        <CaseDetail
          key={review.current.id}
          item={review.current}
          review={review}
          onDone={decided}
          onFail={(problem, text) => setMessage({ kind: "alert", text: errorText(problem, text) })}
        />
      )}
    </div>
  );
}

/** Was an einem Vorgang nicht stimmt, in einem Satz. */
function caseSummary(item: LicenseCase) {
  switch (item.kind) {
    case "person":
      return (
        <>
          {MATCH_TEXT[item.match] ?? "Die Person ließ sich nicht eindeutig zuordnen."} Bis zur
          Entscheidung steht der Name als Text auf der Stelle.{" "}
          <InfoTip term="lizenzen.vorgang-person" />
        </>
      );
    case "bezeichnung":
      return (
        <>
          In der Personalliste fehlt die Beschäftigungsgruppe. Vorläufig heißt die Stelle wie die
          Kostenstelle („{item.provisional_title}“). <InfoTip term="lizenzen.vorgang-bezeichnung" />
        </>
      );
    default:
      return (
        <>
          Die Person auf dieser Stelle steht nicht in der Personalliste, zum Beispiel weil sie
          ausgeschieden ist. Gelöscht wird nichts.{" "}
          <InfoTip term="lizenzen.vorgang-nicht-in-liste" />
        </>
      );
  }
}

/** Fenster eines Vorgangs: was nicht stimmt und was gelten soll. */
function CaseDetail({
  item,
  review,
  onDone,
  onFail,
}: {
  item: LicenseCase;
  review: ReviewSelection<LicenseCase>;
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
  const positionHref = `${LICENSING_POSITIONS_PATH}?auswahl=${item.position_id}`;
  const open = item.status === "offen";
  return (
    <ReviewDialog
      label={`Vorgang: ${item.title}`}
      badges={
        <span className={open ? "pill pill-todo" : "pill pill-ok"}>
          {CASE_KIND_LABELS[item.kind]}
        </span>
      }
      title={item.title}
      summary={open ? caseSummary(item) : undefined}
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      facts={
        <>
          <dt>Stelle</dt>
          <dd>
            <Link to={positionHref}>{item.title}</Link>
          </dd>
          <dt>Nummer</dt>
          <dd>{item.number}</dd>
          <dt>Abteilung</dt>
          <dd>
            <DeptTag department={item.department_ref} none="ohne Abteilung" />
          </dd>
          <dt>Person auf der Stelle</dt>
          <dd>
            {item.person_name || item.person_text ? (
              <PersonName oid={item.person_oid} name={item.person_name || item.person_text} />
            ) : (
              "frei"
            )}
            {item.person_text && !item.person_oid && (
              <span className="fg-sub">ohne Konto in Entra</span>
            )}
          </dd>
          {item.list_name && (
            <>
              <dt>In der Personalliste</dt>
              <dd>{item.list_name}</dd>
            </>
          )}
        </>
      }
      busy={busy}
      choices={
        !open
          ? []
          : item.kind === "person"
            ? personChoices(item, busy, run)
            : item.kind === "bezeichnung"
              ? titleChoices(item, busy, run)
              : [
                  {
                    value: "austragen",
                    label: "Person austragen",
                    hint: "Sie ist ausgeschieden, die Stelle wird frei.",
                    body: <MissingDecision item={item} busy={busy} run={run} />,
                  },
                ]
      }
      keep={
        open && item.kind === "nicht_in_liste"
          ? {
              accepted: false,
              reason: "",
              by: "",
              at: "",
              canEdit: true,
              busy,
              final: true,
              hint: "Zum Beispiel: Elternzeit, steht bald wieder in der Liste.",
              effect:
                "Die Person bleibt auf der Stelle. Auch beim nächsten Abgleich entsteht dafür kein neuer Vorgang.",
              onAccept: (reason) => run(() => keepCase(item.id, reason), "Vorgang erledigt."),
              onReopen: () => undefined,
            }
          : undefined
      }
      history={
        <p>
          Angelegt am {formatDateTime(item.created_at)}
          {!open && (
            <>
              <br />
              Erledigt am {formatDateTime(item.closed_at ?? item.created_at)}
              {item.closed_by ? ` von ${item.closed_by}` : " (von selbst)"}: {item.resolution}
            </>
          )}
        </p>
      }
    />
  );
}

type Run = (call: () => Promise<LicenseCase>, text: string) => void;

/** Je gefundenes Konto eine Karte, dazu eine andere Person und „Ohne Konto lassen“. */
function personChoices(item: LicenseCase, busy: boolean, run: Run): ReviewChoice[] {
  return [
    ...item.candidates.map((candidate) => ({
      value: candidate.oid,
      label: candidate.name,
      hint: [candidate.upn, candidate.reason, candidate.enabled ? "" : "deaktiviert"]
        .filter(Boolean)
        .join(" · "),
      body: <LinkPerson item={item} person={candidate} busy={busy} run={run} />,
    })),
    {
      value: "andere",
      label: "Andere Person suchen",
      hint: "Ein anderes Konto aus Entra verknüpfen.",
      body: <OtherPerson item={item} busy={busy} run={run} />,
    },
    {
      value: "ohne-konto",
      label: "Ohne Konto lassen",
      hint: "Die Person hat kein Konto in Entra.",
      body: (
        <>
          <p className="form-effect">
            Der Name bleibt als Text auf der Stelle, auch beim nächsten Abgleich. Du kannst die
            Person später an der Stelle mit Entra verknüpfen.
          </p>
          <WindowActions>
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() => run(() => caseWithoutAccount(item.id), "Vorgang erledigt.")}
            >
              Ohne Konto lassen
            </button>
          </WindowActions>
        </>
      ),
    },
  ];
}

function LinkPerson({
  item,
  person,
  busy,
  run,
}: {
  item: LicenseCase;
  person: { oid: string; name: string; upn: string } | null;
  busy: boolean;
  run: Run;
}) {
  return (
    <>
      {item.list_name && (
        <p className="form-effect">
          Die Werkbank merkt sich die Zuordnung: Beim nächsten Abgleich ist „{item.list_name}“ dann
          eindeutig. Gemerkte Zuordnungen findest du unter „Abgleich Personalliste“.
        </p>
      )}
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !person}
          onClick={() =>
            person &&
            run(
              () =>
                linkCasePerson(item.id, { oid: person.oid, name: person.name, upn: person.upn }),
              "Person verknüpft.",
            )
          }
        >
          Verknüpfen
        </button>
      </WindowActions>
    </>
  );
}

function OtherPerson({ item, busy, run }: { item: LicenseCase; busy: boolean; run: Run }) {
  const [other, setOther] = useState<Person | null>(null);
  return (
    <>
      <PersonPicker
        id="lz-case-andere"
        label="Person aus Entra"
        hint="Name oder Anmeldename"
        find={searchLicensePeople}
        value={other}
        onChange={setOther}
      />
      <LinkPerson item={item} person={other} busy={busy} run={run} />
    </>
  );
}

function titleChoices(item: LicenseCase, busy: boolean, run: Run): ReviewChoice[] {
  return [
    {
      value: "behalten",
      label: "Bezeichnung der Kostenstelle behalten",
      hint: `Die Stelle heißt weiter „${item.title}“.`,
      body: (
        <WindowActions>
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() =>
              run(() => setCaseTitle(item.id, item.title), "Bezeichnung der Kostenstelle behalten.")
            }
          >
            Bezeichnung behalten
          </button>
        </WindowActions>
      ),
    },
    {
      value: "eigene",
      label: "Eigene Bezeichnung eintragen",
      hint: "Zum Beispiel, was die Person dort macht.",
      body: <OwnTitle item={item} busy={busy} run={run} />,
    },
  ];
}

function OwnTitle({ item, busy, run }: { item: LicenseCase; busy: boolean; run: Run }) {
  const [title, setTitle] = useState(item.title);
  const clean = title.trim();
  return (
    <>
      <Field label="Bezeichnung" required>
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={160}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        )}
      </Field>
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !clean || clean === item.title}
          onClick={() => run(() => setCaseTitle(item.id, clean), "Bezeichnung gespeichert.")}
        >
          Bezeichnung speichern
        </button>
      </WindowActions>
    </>
  );
}

function MissingDecision({ item, busy, run }: { item: LicenseCase; busy: boolean; run: Run }) {
  const left: DeviceSource = { area: "lizenz", ids: [item.position_id] };
  const leaving = useLeavingDevices(left);
  const open = deviceProblems(leaving.places, leaving.choices).length;
  return (
    <>
      <PersonDevices
        places={leaving.places}
        choices={leaving.choices}
        onChange={leaving.setChoices}
        disabled={busy}
      />
      <DevicesError error={leaving.error} reload={leaving.reload} />
      <LeavingSoftware source={left} />
      <WindowActions>
        <ConfirmButton
          className="button button-primary"
          disabled={busy || !leaving.ready || open > 0}
          confirm={{
            title: "Person austragen?",
            text: "Die Person wird von der Stelle genommen. Die Stelle bleibt mit ihren Paketen und ist danach frei.",
            action: "Austragen",
          }}
          onConfirm={() =>
            run(
              () => freeCasePosition(item.id, toDeviceChoices(leaving.places, leaving.choices)),
              "Person ausgetragen, Stelle frei.",
            )
          }
        >
          Person austragen
        </ConfirmButton>
      </WindowActions>
    </>
  );
}
