import { useEffect, useState } from "react";
import { Loading } from "../../../components/Loading";
import { PersonName } from "../../../components/PersonName";
import { LinkRow } from "../../../components/rowLink";
import { errorText, formatDateTime } from "../../../api";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { ChoiceCards } from "../../../components/Field";
import { FilterBar } from "../../../components/FilterBar";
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
} from "../../../components/SortGroup";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import { replaceParams } from "./params";
import {
  createFgException,
  deleteFgException,
  fetchFgFindings,
  findingsExportUrl,
  type FgFinding,
  type FgFindingFilter,
  type FgFindings,
  type FgSeverity,
} from "./api";
import {
  ReviewSheet,
  useReviewSelection,
  type ReviewSelection,
} from "../../../components/ReviewSheet";

/* IT-Monitoring › FortiGate › Befunde: Prüfregeln über alle Geräte, mit Ausnahmen. */

export const SEVERITY_LABELS: Record<FgSeverity, string> = {
  hoch: "Hoch",
  mittel: "Mittel",
  hinweis: "Hinweis",
};
export const SEVERITY_CLASS: Record<FgSeverity, string> = {
  hoch: "pill pill-bad",
  mittel: "pill pill-todo",
  hinweis: "pill pill-info",
};
const SEVERITIES: FgSeverity[] = ["hoch", "mittel", "hinweis"];
type Duration = "6" | "12" | "0";
const DURATIONS: { value: Duration; label: string; hint?: string }[] = [
  { value: "6", label: "6 Monate" },
  { value: "12", label: "12 Monate" },
  { value: "0", label: "unbegrenzt", hint: "bis sich der Gegenstand ändert" },
];

export function SeverityPill({ severity }: { severity: FgSeverity }) {
  return <span className={SEVERITY_CLASS[severity]}>{SEVERITY_LABELS[severity]}</span>;
}

function initial(name: string): string {
  return new URLSearchParams(window.location.search).get(name) ?? "";
}

type FindingSort = "stufe" | "befund" | "geraet" | "gegenstand" | "seit";
type FindingGroup = "keine" | "geraet" | "befund" | "stufe";

const FINDING_SORTS: SortOption<FindingSort>[] = [
  { key: "stufe", label: "Stufe", up: "höchste zuerst", down: "niedrigste zuerst" },
  { key: "befund", label: "Befund", up: "A bis Z", down: "Z bis A" },
  { key: "geraet", label: "Gerät", up: "A bis Z", down: "Z bis A" },
  { key: "gegenstand", label: "Gegenstand", up: "A bis Z", down: "Z bis A" },
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
];
const FINDING_GROUPS: GroupOption<FindingGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "geraet", label: "nach Gerät" },
  { key: "befund", label: "nach Befund" },
  { key: "stufe", label: "nach Stufe" },
];

export function FortigateFindingsPage() {
  const [filter, setFilter] = useState<FgFindingFilter>(() => ({
    severity: initial("stufe"),
    device: initial("geraet"),
    code: initial("regel"),
    excepted: initial("ausnahmen") === "1",
  }));
  const [data, setData] = useState<FgFindings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    fetchFgFindings(filter).then(
      (value) => {
        if (active) {
          setData(value);
          setError(null);
        }
      },
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Befunde konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [filter, reload]);

  const change = (next: Partial<FgFindingFilter>) => {
    setFilter((current) => ({ ...current, ...next }));
    replaceParams({ auswahl: "" });
  };
  const sortGroup = useSortGroup<FindingSort, FindingGroup>({
    storageKey: "werkbank-fortigate-befunde-ansicht",
    sorts: FINDING_SORTS,
    groups: FINDING_GROUPS,
    sort: { key: "stufe", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const rows = sortedBy(
    data?.rows ?? [],
    sortGroup.sort,
    {
      stufe: (row) => SEVERITIES.indexOf(row.severity),
      befund: (row) => row.rule,
      geraet: (row) => row.device,
      gegenstand: (row) => row.label,
      seit: (row) => row.since,
    },
    (left, right) => left.key.localeCompare(right.key),
  );
  const groupKey =
    sortGroup.group === "keine"
      ? null
      : (row: FgFinding) =>
          sortGroup.group === "geraet"
            ? row.device || "alle Geräte"
            : sortGroup.group === "befund"
              ? row.rule
              : SEVERITY_LABELS[row.severity];
  const buckets = groupedBy(rows, groupKey);
  // Reihenfolge der Tabelle, auch über Gruppen hinweg, fürs Blättern
  const review = useReviewSelection(
    buckets.flatMap((bucket) => bucket.rows),
    (row) => row.key,
  );
  const selected = review.key;
  const current = review.current;
  const moreActive = [filter.device, filter.code].filter(Boolean).length;
  const total = data ? SEVERITIES.reduce((sum, key) => sum + data.counts[key], 0) : null;

  const choose = (row: FgFinding) => review.open(row.key);
  const done = (text: string, next: boolean) => {
    setMessage({ kind: "status", text });
    // Entschieden: der Befund fällt aus der Liste, das Blatt springt zum nächsten
    if (next) {
      review.advance();
    }
    setReload((value) => value + 1);
  };

  return (
    <div className="page page-wide fg-page">
      <header className="page-head fg-head">
        <div>
          <p className="module-label">IT-Monitoring · FortiGate</p>
          <h1>Befunde</h1>
          <p className="page-sub">
            Was die Prüfregeln in den Policies und Objekten aller Geräte finden. Bewusst
            hingenommene Befunde stehen als Ausnahme mit Begründung und Frist.
          </p>
        </div>
        <div className="fg-head-actions">
          <a className="button button-secondary" href={findingsExportUrl(filter)} download>
            Excel-Export
          </a>
        </div>
      </header>
      <FilterBar<string>
        status={{
          label: "Stufe",
          value: filter.severity,
          onChange: (value) => change({ severity: value }),
          options: [
            { value: "", label: "Alle", count: total },
            ...SEVERITIES.map((value) => ({
              value,
              label: SEVERITY_LABELS[value],
              count: data ? data.counts[value] : null,
            })),
          ],
        }}
        moreActive={moreActive}
        onReset={
          moreActive || filter.severity || sortGroup.changed
            ? () => {
                change({ device: "", code: "", severity: "" });
                sortGroup.reset();
              }
            : undefined
        }
        extra={<SortGroupFields state={sortGroup} />}
        more={
          <>
            <label className="filter-field">
              Gerät
              <select
                value={filter.device}
                onChange={(event) => change({ device: event.target.value })}
              >
                <option value="">Alle Geräte</option>
                {(data?.devices ?? []).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              Regel
              <select
                value={filter.code}
                onChange={(event) => change({ code: event.target.value })}
              >
                <option value="">Alle Regeln</option>
                {(data?.rules ?? []).map((rule) => (
                  <option key={rule.code} value={rule.code}>
                    {rule.title}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
      />
      <div className="fg-switches">
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={filter.excepted}
            onChange={(event) => change({ excepted: event.target.checked })}
          />
          Bewusst so gelassene zeigen{data ? ` (${data.excepted})` : ""}
        </label>
        <InfoTip term="fortigate.ausnahme" />
      </div>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {data && (
        <p className="small fg-count" role="status">
          {filter.excepted
            ? `${rows.length} bewusst so gelassen`
            : `${rows.length} ${rows.length === 1 ? "Befund" : "Befunde"}`}
          {data.rules.some((rule) => !rule.active) &&
            " · einige Regeln sind in der Verwaltung abgeschaltet"}{" "}
          <InfoTip term="fortigate.befund-stufe" />
        </p>
      )}
      {!data && !error && <Loading page />}
      <div className="fg-list">
        {data && rows.length === 0 && (
          <p className="empty">
            {filter.excepted
              ? "Keine Ausnahme passt zur Auswahl."
              : "Kein Befund passt zur Auswahl."}
          </p>
        )}
        {rows.length > 0 && (
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Befunde"
            tabIndex={0}
          >
            <table className="table-cards fg-table" aria-label="Befunde">
              <thead>
                <tr>
                  <SortHeader state={sortGroup} sortKey="stufe">
                    Stufe
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="befund">
                    Befund
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="geraet">
                    Gerät
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="gegenstand">
                    Gegenstand
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="seit">
                    Seit
                  </SortHeader>
                </tr>
              </thead>
              {buckets.map((bucket) => {
                const open = groupsOpen.isOpen(bucket.key);
                return (
                  <tbody key={bucket.key || "alle"}>
                    {groupKey && (
                      <GroupHead
                        colSpan={5}
                        title={bucket.key}
                        meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Befund" : "Befunde"}`}
                        open={open}
                        onToggle={() => groupsOpen.toggle(bucket.key)}
                      />
                    )}
                    {open &&
                      bucket.rows.map((row) => {
                        const isSelected = row.key === selected;
                        return (
                          <LinkRow key={row.key} onOpen={() => choose(row)} selected={isSelected}>
                            <td data-label="Stufe">
                              <SeverityPill severity={row.severity} />
                            </td>
                            <th scope="row">
                              <button
                                type="button"
                                className="button-link link-title fg-pick"
                                aria-pressed={isSelected}
                                onClick={() => choose(row)}
                              >
                                {row.rule}
                              </button>
                              <span className="fg-sub">{row.detail}</span>
                            </th>
                            <td data-label="Gerät">{row.device || "alle Geräte"}</td>
                            <td data-label="Gegenstand">{row.label}</td>
                            <td data-label="Seit">{row.since ? formatDateTime(row.since) : "–"}</td>
                          </LinkRow>
                        );
                      })}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
      </div>
      {current && (
        <FindingDetail
          key={current.key}
          row={current}
          review={review}
          description={data?.rules.find((rule) => rule.code === current.code)?.description ?? ""}
          canExcept={Boolean(data?.can_except)}
          onDone={done}
          onError={(text) => setMessage({ kind: "alert", text })}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

/** Prüfblatt eines Befunds: was gefunden wurde, wo, und „Bewusst so lassen“ als Ausnahme. */
function FindingDetail({
  row,
  review,
  description,
  canExcept,
  onDone,
  onError,
}: {
  row: FgFinding;
  review: ReviewSelection<FgFinding>;
  description: string;
  canExcept: boolean;
  onDone: (text: string, next: boolean) => void;
  onError: (text: string) => void;
}) {
  const [duration, setDuration] = useState<Duration>("12");
  const [busy, setBusy] = useState(false);
  const label = DURATIONS.find((entry) => entry.value === duration)?.label ?? "";
  const run = (call: () => Promise<unknown>, text: string, failText: string, next: boolean) => {
    setBusy(true);
    call()
      .then(
        () => onDone(text, next),
        (caught: unknown) => onError(errorText(caught, failText)),
      )
      .finally(() => setBusy(false));
  };
  const exception = row.exception;
  return (
    <ReviewSheet
      label={`Befund: ${row.rule}`}
      badges={
        <>
          <SeverityPill severity={row.severity} />
          <span>{row.device || "alle Geräte"}</span>
        </>
      }
      title={row.rule}
      summary={row.detail}
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      facts={
        <>
          <div>
            <dt>Gegenstand</dt>
            <dd>
              <Link to={row.link}>{row.label}</Link>
            </dd>
          </div>
          <div>
            <dt>Gerät</dt>
            <dd>{row.device || "alle Geräte"}</dd>
          </div>
          <div>
            <dt>Regel</dt>
            <dd>{description}</dd>
          </div>
          <div>
            <dt>Seit</dt>
            <dd>{row.since ? formatDateTime(row.since) : "–"}</dd>
          </div>
        </>
      }
      actions={
        <>
          <p className="small">
            Die Werkbank ändert nichts an den FortiGates. Beheben kannst du den Befund am Gerät;
            beim nächsten Abruf ist er dann weg.
          </p>
          <div className="actions">
            <Link className="button button-secondary" to={row.link}>
              {row.policy_id !== null
                ? "Policy ansehen"
                : row.code === "unused_objects"
                  ? "Unbenutzte Objekte ansehen"
                  : "Objekt ansehen"}
            </Link>
          </div>
        </>
      }
      keep={{
        accepted: Boolean(exception),
        reason: exception?.reason ?? "",
        by: exception?.created_by ? (
          <PersonName oid={exception.created_by_oid} name={exception.created_by} />
        ) : (
          ""
        ),
        at: exception
          ? `${formatDateTime(exception.created_at)} · ${
              exception.expires_at
                ? `gilt bis ${formatDateTime(exception.expires_at)}`
                : "unbegrenzt, bis sich der Gegenstand ändert"
            }`
          : "",
        canEdit: canExcept,
        busy,
        hint: "Warum ist das so gewollt? Steht im Audit.",
        effect: `Der Befund erscheint dann nicht mehr bei den offenen (${label}). Ändert sich der Gegenstand, gilt die Ausnahme nicht mehr.`,
        extra: (
          <ChoiceCards<Duration>
            legend="Gültig"
            value={duration}
            options={DURATIONS}
            onChange={setDuration}
          />
        ),
        onAccept: (reason) =>
          run(
            () => createFgException(row.key, reason, Number(duration) as 0 | 6 | 12),
            "Der Befund ist bewusst so gelassen.",
            "Die Ausnahme konnte nicht gespeichert werden.",
            true,
          ),
        onReopen: () =>
          exception &&
          run(
            () => deleteFgException(exception.id),
            "Der Befund ist wieder offen.",
            "Die Ausnahme konnte nicht aufgehoben werden.",
            true,
          ),
      }}
    />
  );
}
