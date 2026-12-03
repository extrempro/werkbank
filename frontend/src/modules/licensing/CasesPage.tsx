import { useCallback, useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { ChoiceCards, Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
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
  type CaseBulkAction,
  type CaseKind,
  type CaseStatus,
  type LicenseCase,
  type LicenseCaseList,
} from "./api";
import { LicensingHead } from "./shared";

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
type CaseSort = "seit" | "stelle" | "organisation" | "art";
type CaseGroup = "keine" | "art" | "organisation";

const SORTS: readonly SortOption<CaseSort>[] = [
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "stelle", label: "Stelle", up: "A–Z", down: "Z–A" },
  { key: "organisation", label: "Organisation", up: "A–Z", down: "Z–A" },
  { key: "art", label: "Art", up: "A–Z", down: "Z–A" },
];

const GROUPS: readonly GroupOption<CaseGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "organisation", label: "nach Organisation" },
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
  const [openId, setOpenId] = useState<number | null>(null);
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
        [item.title, personOf(item), item.cost_center, item.org_name].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const ordered = sortedBy(
    matching,
    sortGroup.sort,
    {
      seit: (item) => item.created_at,
      stelle: (item) => item.title,
      organisation: (item) => item.org_name,
      art: (item) => KIND_ORDER[item.kind],
    },
    (left, right) => left.id - right.id,
  );
  const limited = ordered.slice(0, limit);
  const buckets = groupedBy(
    limited,
    sortGroup.group === "art"
      ? (item) => String(KIND_ORDER[item.kind])
      : sortGroup.group === "organisation"
        ? (item) => item.org_name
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
  const bulk = useBulkRun<{ ids: number[]; action: CaseBulkAction }>({
    preview: previewCaseBulk,
    apply: applyCaseBulk,
    noun,
    ask,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      setReload((value) => value + 1);
    },
    onExport: (ids) => void exportRows(ids),
    failText: "Die Vorgänge ließen sich nicht erledigen.",
  });
  const opened = cases.find((item) => item.id === openId) ?? null;
  const counts = data?.open_counts ?? {};
  const openTotal = Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0);

  const decided = useCallback((saved: LicenseCase, text: string) => {
    setData((current) =>
      current
        ? {
            cases: current.cases.map((item) => (item.id === saved.id ? saved : item)),
            open_counts: {
              ...current.open_counts,
              [saved.kind]: Math.max((current.open_counts[saved.kind] ?? 1) - 1, 0),
            },
          }
        : current,
    );
    setOpenId(null);
    setMessage({ kind: "status", text });
  }, []);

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
      <LicensingHead
        title="Vorgänge"
        sub="Was der Abgleich mit der Personalliste nicht allein entscheiden kann. Eindeutiges übernimmt der Abgleich selbst; ein Vorgang schließt sich, sobald das Problem an der Stelle erledigt ist."
      />
      <FilterBar<KindFilter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Stelle, Person, Kostenstelle",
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
      {!data && !failed && <p role="status">Wird geladen …</p>}
      {data && cases.length === 0 && (
        <p className="empty">
          {status === "offen" ? (
            <>
              Keine offenen Vorgänge. Neue entstehen beim{" "}
              <Link to={LICENSING_IMPORT_PATH}>Abgleich mit der Personalliste</Link>.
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
                <SortHeader state={sortGroup} sortKey="stelle">
                  Stelle
                </SortHeader>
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
                      colSpan={status === "offen" ? 5 : 4}
                      title={
                        sortGroup.group === "art" ? CASE_KIND_LABELS[first.kind] : first.org_name
                      }
                      meta={noun(bucket.rows.length)}
                      open={open}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {(bucket.key && !open ? [] : bucket.rows).map((item) => (
                    <tr key={item.id} {...rowLink({ onOpen: () => setOpenId(item.id) })}>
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
                          className="button-link row-title"
                          onClick={() => setOpenId(item.id)}
                        >
                          {item.title}
                        </button>
                        <span className="fg-sub">
                          {[item.org_name, item.cost_center].filter(Boolean).join(" · ")}
                        </span>
                      </th>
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
          {bulkButton("austragen", "Person austragen", "erledigt", true)}
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void exportRows(selection.ids)}
          >
            Auswahl exportieren
          </button>
        </SelectionBar>
      )}
      {opened && (
        <DetailSheet label={`Vorgang: ${opened.title}`} onClose={() => setOpenId(null)}>
          <CaseDetail
            item={opened}
            onDone={decided}
            onFail={(problem, text) =>
              setMessage({ kind: "alert", text: errorText(problem, text) })
            }
          />
        </DetailSheet>
      )}
    </div>
  );
}

/** Detail eines Vorgangs: was nicht stimmt und was du tun kannst. */
function CaseDetail({
  item,
  onDone,
  onFail,
}: {
  item: LicenseCase;
  onDone: (saved: LicenseCase, text: string) => void;
  onFail: (problem: unknown, text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = (call: () => Promise<LicenseCase>, text: string) => {
    setBusy(true);
    call()
      .then((saved) => onDone(saved, text))
      .catch((problem: unknown) => onFail(problem, "Das ließ sich nicht speichern."))
      .finally(() => setBusy(false));
  };
  const positionHref = `${LICENSING_POSITIONS_PATH}?auswahl=${item.position_id}`;
  return (
    <div className="detail-body lz-case">
      <p className="small">{CASE_KIND_LABELS[item.kind]}</p>
      <h2>{item.title}</h2>
      <dl className="facts">
        <dt>Organisation</dt>
        <dd>{item.org_name}</dd>
        <dt>Kostenstelle</dt>
        <dd>{item.cost_center || "–"}</dd>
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
      </dl>
      <p>
        <Link to={positionHref}>Stelle öffnen</Link>
      </p>
      {item.status === "erledigt" ? (
        <p className="hint-box">
          Erledigt am {formatDateTime(item.closed_at ?? item.created_at)}
          {item.closed_by ? ` von ${item.closed_by}` : " (von selbst)"}: {item.resolution}
        </p>
      ) : item.kind === "person" ? (
        <PersonDecision item={item} busy={busy} run={run} />
      ) : item.kind === "bezeichnung" ? (
        <TitleDecision item={item} busy={busy} run={run} />
      ) : (
        <MissingDecision item={item} busy={busy} run={run} />
      )}
    </div>
  );
}

type Run = (call: () => Promise<LicenseCase>, text: string) => void;

function PersonDecision({ item, busy, run }: { item: LicenseCase; busy: boolean; run: Run }) {
  const [choice, setChoice] = useState<string | null>(
    item.candidates.length === 1 ? (item.candidates[0]?.oid ?? null) : null,
  );
  const [other, setOther] = useState<Person | null>(null);
  const picked =
    choice === "andere"
      ? other
      : (item.candidates.find((candidate) => candidate.oid === choice) ?? null);
  return (
    <section aria-labelledby="lz-case-person">
      <h3 id="lz-case-person">
        Was du tun kannst <InfoTip term="lizenzen.vorgang-person" />
      </h3>
      <p className="small">
        {MATCH_TEXT[item.match] ?? "Die Person ließ sich nicht eindeutig zuordnen."} Bis zur
        Entscheidung steht der Name als Text auf der Stelle.
      </p>
      <ChoiceCards<string>
        legend="Konto in Entra"
        value={choice}
        options={[
          ...item.candidates.map((candidate) => ({
            value: candidate.oid,
            label: candidate.name,
            hint: `${candidate.upn}${candidate.enabled ? "" : " · deaktiviert"}`,
          })),
          { value: "andere", label: "Andere Person suchen" },
        ]}
        onChange={setChoice}
      />
      {choice === "andere" && (
        <PersonPicker
          id="lz-case-andere"
          label="Person aus Entra"
          hint="Name oder Anmeldename"
          find={searchLicensePeople}
          value={other}
          onChange={setOther}
        />
      )}
      <div className="actions">
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !picked}
          onClick={() =>
            picked &&
            run(
              () =>
                linkCasePerson(item.id, {
                  oid: picked.oid,
                  name: picked.name,
                  upn: picked.upn,
                }),
              "Person verknüpft.",
            )
          }
        >
          Verknüpfen
        </button>
        <ConfirmButton
          className="button button-secondary"
          disabled={busy}
          confirm={{
            title: "Ohne Konto lassen?",
            text: "Der Name bleibt als Text auf der Stelle, auch beim nächsten Abgleich. Du kannst die Person später an der Stelle mit Entra verknüpfen.",
            action: "Ohne Konto lassen",
          }}
          onConfirm={() => run(() => caseWithoutAccount(item.id), "Vorgang erledigt.")}
        >
          Ohne Konto lassen
        </ConfirmButton>
      </div>
    </section>
  );
}

function TitleDecision({ item, busy, run }: { item: LicenseCase; busy: boolean; run: Run }) {
  const [title, setTitle] = useState(item.title);
  const clean = title.trim();
  return (
    <section aria-labelledby="lz-case-title">
      <h3 id="lz-case-title">
        Was du tun kannst <InfoTip term="lizenzen.vorgang-bezeichnung" />
      </h3>
      <p className="small">
        In der Personalliste fehlt die Beschäftigungsgruppe. Vorläufig heißt die Stelle wie die
        Kostenstelle („{item.provisional_title || item.cost_center}“).
      </p>
      <div className="actions">
        <ConfirmButton
          className="button button-secondary"
          disabled={busy}
          confirm={{
            title: "Bezeichnung der Kostenstelle behalten?",
            text: `Die Stelle heißt weiter „${item.title}“.`,
            action: "Behalten",
          }}
          onConfirm={() =>
            run(() => setCaseTitle(item.id, item.title), "Bezeichnung der Kostenstelle behalten.")
          }
        >
          Bezeichnung der Kostenstelle behalten
        </ConfirmButton>
      </div>
      <Field label="Oder von Hand eintragen" required>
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
      <div className="actions">
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !clean || clean === item.title}
          onClick={() => run(() => setCaseTitle(item.id, clean), "Bezeichnung gespeichert.")}
        >
          Bezeichnung speichern
        </button>
      </div>
    </section>
  );
}

function MissingDecision({ item, busy, run }: { item: LicenseCase; busy: boolean; run: Run }) {
  return (
    <section aria-labelledby="lz-case-missing">
      <h3 id="lz-case-missing">
        Was du tun kannst <InfoTip term="lizenzen.vorgang-nicht-in-liste" />
      </h3>
      <p className="small">
        Die Person auf dieser Stelle steht nicht in der Personalliste, zum Beispiel weil sie
        ausgeschieden ist. Gelöscht wird nichts.
      </p>
      <div className="actions">
        <ConfirmButton
          className="button button-primary"
          disabled={busy}
          confirm={{
            title: "Person austragen?",
            text: "Die Person wird von der Stelle genommen. Die Stelle bleibt mit ihren Paketen und ist danach frei.",
            action: "Austragen",
          }}
          onConfirm={() => run(() => freeCasePosition(item.id), "Person ausgetragen, Stelle frei.")}
        >
          Person austragen
        </ConfirmButton>
        <ConfirmButton
          className="button button-secondary"
          disabled={busy}
          confirm={{
            title: "So lassen?",
            text: "Die Person bleibt auf der Stelle. Auch beim nächsten Abgleich entsteht dafür kein neuer Vorgang.",
            action: "So lassen",
          }}
          onConfirm={() => run(() => keepCase(item.id), "Vorgang erledigt.")}
        >
          So lassen
        </ConfirmButton>
      </div>
    </section>
  );
}
