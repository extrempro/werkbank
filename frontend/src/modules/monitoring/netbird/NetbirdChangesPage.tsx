import { useEffect, useState } from "react";
import { Loading } from "../../../components/Loading";
import { PersonName } from "../../../components/PersonName";
import { LinkRow } from "../../../components/rowLink";
import { errorText, formatDateTime } from "../../../api";
import { useConfirm } from "../../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { Field } from "../../../components/Field";
import { FilterBar } from "../../../components/FilterBar";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import { ADMIN_NETBIRD_PATH } from "../../../navigation";
import { useDebounced } from "../../inventory/paged";
import { NbDataBar, NbHead, useLoaded } from "./NetbirdPages";
import {
  confirmAllNbChanges,
  confirmNbChange,
  fetchNbChange,
  fetchNbChanges,
  type NbChange,
  type NbChangeDetail,
  type NbChangeFilter,
  type NbChangeStatus,
  type NbChanges,
} from "./api";
import { NbAreaPicker, useNetbirdArea } from "./NetbirdArea";
import {
  ReviewSheet,
  useReviewSelection,
  type ReviewSelection,
} from "../../../components/ReviewSheet";

/* IT-Monitoring › NetBird › Gruppen & Policies: erkannte Änderungen, melden, bestätigen. */

const PAGE = 50;
const STATUS_LABELS: Record<NbChangeStatus, string> = {
  offen: "offen",
  bestaetigt: "bestätigt",
  automatisch: "automatisch",
};
const STATUS_CLASS: Record<NbChangeStatus, string> = {
  offen: "pill pill-todo",
  bestaetigt: "pill pill-ok",
  automatisch: "pill pill-neutral",
};
const KIND_LABELS = { group: "Gruppe", policy: "Policy" } as const;
const FLAG_LABELS = { fremde_gruppe: "fremde Gruppe", von_hand: "von Hand" } as const;
const COMMENT_MAX = 500;

function initial(name: string, fallback = ""): string {
  return new URLSearchParams(window.location.search).get(name) ?? fallback;
}

function dayLabel(iso: string): string {
  const day = new Date(iso);
  const today = new Date();
  const start = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diff = Math.round((start(today) - start(day)) / (24 * 3600 * 1000));
  if (diff === 0) {
    return "Heute";
  }
  if (diff === 1) {
    return "Gestern";
  }
  return day.toLocaleDateString("de-DE", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

export function NetbirdChangesPage() {
  const [search, setSearch] = useState(() => initial("q"));
  const [filter, setFilter] = useState<Omit<NbChangeFilter, "q">>(() => ({
    state: initial("status", "offen"),
    kind: initial("objekt"),
    action: initial("art"),
    initiator: initial("von"),
    days: initial("zeitraum", "30"),
    object: initial("objekt_id"),
  }));
  const [limit, setLimit] = useState(PAGE);
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, dialog] = useConfirm();
  const q = useDebounced(search.trim());
  const choice = useNetbirdArea();
  const { data, error } = useLoaded<NbChanges>(
    () => fetchNbChanges({ ...filter, q }, limit, choice.area),
    "Die Änderungen konnten nicht geladen werden.",
    [
      q,
      filter.state,
      filter.kind,
      filter.action,
      filter.initiator,
      filter.days,
      filter.object,
      limit,
      version,
      choice.area,
    ],
  );
  const change = (next: Partial<Omit<NbChangeFilter, "q">>) => {
    setFilter((current) => ({ ...current, ...next }));
    setLimit(PAGE);
  };
  const moreActive = [
    filter.kind,
    filter.action,
    filter.initiator,
    filter.days !== "30" ? "1" : "",
    filter.object,
  ].filter(Boolean).length;
  const items = data?.items ?? [];
  const days: { label: string; rows: NbChange[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.detected_at);
    const last = days[days.length - 1];
    if (last && last.label === label) {
      last.rows.push(item);
    } else {
      days.push({ label, rows: [item] });
    }
  }

  const review = useReviewSelection(items, (row) => String(row.id));
  const selected = review.key;
  const choose = (id: number) => review.open(String(id));

  const confirmAll = () =>
    ask(
      {
        title: `${data?.confirmable_count ?? data?.open_count ?? 0} offene Änderungen bestätigen?`,
        text: "Alle offenen Änderungen dieser Ansicht, die du bestätigen darfst, gelten dann als geprüft. Person und Zeitpunkt werden gespeichert und lassen sich nicht mehr ändern.",
        action: "Bestätigen",
      },
      () =>
        confirmAllNbChanges(choice.area).then(
          (result) => {
            setMessage({
              kind: "status",
              text:
                result.confirmed === 1
                  ? "Die offene Änderung ist bestätigt."
                  : `${result.confirmed} offene Änderungen sind bestätigt.`,
            });
            setVersion((value) => value + 1);
          },
          (caught: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(caught, "Die Änderungen konnten nicht bestätigt werden."),
            }),
        ),
    );

  return (
    <div className="page page-wide fg-page">
      <NbHead
        title="Gruppen & Policies"
        sub="Änderungen an überwachten Gruppen und Policies in NetBird erkennen, melden und bestätigen."
      />
      <NbAreaPicker choice={choice} />
      <NbDataBar data={data} />
      {data && <Watched data={data} />}
      <FilterBar<string>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Objekt, Änderung, Person",
          onChange: (value) => {
            setSearch(value);
            setLimit(PAGE);
          },
        }}
        status={{
          label: "Status",
          value: filter.state,
          onChange: (value) => change({ state: value }),
          options: [
            { value: "offen", label: "offen", count: data ? data.open_count : null },
            { value: "bestaetigt", label: "bestätigt" },
            { value: "automatisch", label: "automatisch" },
            { value: "", label: "alle" },
          ],
        }}
        statusSelect
        moreActive={moreActive}
        onReset={
          search || filter.state !== "offen" || moreActive
            ? () => {
                setSearch("");
                change({
                  state: "offen",
                  kind: "",
                  action: "",
                  initiator: "",
                  days: "30",
                  object: "",
                });
              }
            : undefined
        }
        more={
          <>
            <label className="filter-field">
              Objekt
              <select
                value={filter.kind}
                onChange={(event) => change({ kind: event.target.value })}
              >
                <option value="">Gruppen und Policies</option>
                <option value="group">Gruppen</option>
                <option value="policy">Policies</option>
              </select>
            </label>
            <label className="filter-field">
              Art
              <select
                value={filter.action}
                onChange={(event) => change({ action: event.target.value })}
              >
                <option value="">Alle Arten</option>
                <option value="angelegt">angelegt</option>
                <option value="geaendert">geändert</option>
                <option value="geloescht">gelöscht</option>
                <option value="mitglieder">Mitglieder</option>
              </select>
            </label>
            <label className="filter-field">
              Ausgelöst von
              <select
                value={filter.initiator}
                onChange={(event) => change({ initiator: event.target.value })}
              >
                <option value="">Alle</option>
                <option value="person">Personen</option>
                <option value="scim">Entra (SCIM)</option>
                <option value="unbekannt">unbekannt</option>
              </select>
            </label>
            <label className="filter-field">
              Zeitraum
              <select
                value={filter.days}
                onChange={(event) => change({ days: event.target.value })}
              >
                <option value="7">7 Tage</option>
                <option value="30">30 Tage</option>
                <option value="90">90 Tage</option>
                <option value="0">alles</option>
              </select>
            </label>
          </>
        }
      />
      {filter.object && (
        <p className="small">
          Nur Änderungen an einem Objekt.{" "}
          <button
            type="button"
            className="button button-ghost button-dense"
            onClick={() => change({ object: "" })}
          >
            Alle Objekte zeigen
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      {data && (
        <div className="nb-open-bar">
          <p className="small fg-count" role="status">
            {items.length < data.total ? `${items.length} von ${data.total}` : data.total}{" "}
            {data.total === 1 ? "Änderung" : "Änderungen"} ·{" "}
            {data.open_count === 1 ? "1 offen" : `${data.open_count} offen`}
            {!data.can_confirm &&
              (data.foreign
                ? " · fremder Bereich, nur lesend"
                : " · bestätigen nur mit „Bestätigen“ im Bereich")}
          </p>
          {data.can_confirm && (data.confirmable_count ?? data.open_count) > 0 && (
            <button type="button" className="button button-secondary" onClick={confirmAll}>
              Alle offenen bestätigen
            </button>
          )}
        </div>
      )}
      <div className="fg-list">
        {data && items.length === 0 && (
          <p className="empty">
            {data.watch.active
              ? "Keine Änderung passt zur Auswahl."
              : "Es wird noch nichts überwacht. Überwacht werden die Gruppen und Policies der NetBird-Bereiche."}
          </p>
        )}
        {items.length > 0 && (
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Änderungen"
            tabIndex={0}
          >
            <table className="table-cards fg-table" aria-label="Änderungen">
              <thead>
                <tr>
                  <th scope="col">Uhrzeit</th>
                  <th scope="col">Objekt</th>
                  <th scope="col">Änderung</th>
                  <th scope="col">Ausgelöst von</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              {days.map((day) => (
                <tbody key={day.label}>
                  <tr className="nb-day-row">
                    <th scope="colgroup" colSpan={5}>
                      {day.label}
                    </th>
                  </tr>
                  {day.rows.map((row) => {
                    const isSelected = String(row.id) === selected;
                    return (
                      <LinkRow key={row.id} onOpen={() => choose(row.id)} selected={isSelected}>
                        <td data-label="Uhrzeit">{timeLabel(row.detected_at)}</td>
                        <th scope="row">
                          <button
                            type="button"
                            className="button-link link-title fg-pick"
                            aria-pressed={isSelected}
                            onClick={() => choose(row.id)}
                          >
                            {row.object_name}
                          </button>
                          <span className="fg-sub">{KIND_LABELS[row.kind]}</span>
                        </th>
                        <td data-label="Änderung">
                          {row.summary}
                          {row.flag && (
                            <span
                              className={
                                row.flag === "fremde_gruppe" ? "fg-sub nb-bad" : "fg-sub nb-warn"
                              }
                            >
                              {FLAG_LABELS[row.flag]}
                            </span>
                          )}
                        </td>
                        <td data-label="Ausgelöst von">{row.initiator}</td>
                        <td data-label="Status">
                          <span className={STATUS_CLASS[row.status]}>
                            {STATUS_LABELS[row.status]}
                          </span>
                        </td>
                      </LinkRow>
                    );
                  })}
                </tbody>
              ))}
            </table>
            {data && data.total > items.length && (
              <p className="detail-body">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setLimit(limit + PAGE)}
                >
                  Weitere {Math.min(PAGE, data.total - items.length)} anzeigen
                </button>
              </p>
            )}
          </div>
        )}
      </div>
      {/^\d+$/.test(selected) && (
        <ChangeDetail
          key={selected}
          id={Number(selected)}
          review={review}
          dashboard={data?.dashboard_url ?? ""}
          onConfirmed={(text) => {
            setMessage({ kind: "status", text });
            // Bestätigt: das Blatt springt zur nächsten Änderung, die Liste lädt neu
            review.advance();
            setVersion((value) => value + 1);
          }}
          onError={(text) => setMessage({ kind: "alert", text })}
          onObject={(objectId) => {
            review.close();
            change({ object: objectId, state: "" });
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
      {dialog}
    </div>
  );
}

/** Eine Kachel unter „Überwacht“: Zahl, Art, Präfixe und auf Wunsch die Namen. */
function WatchTile({
  count,
  label,
  prefixes,
  names,
  rule,
}: {
  count: number | null;
  label: string;
  prefixes: string[];
  names: string[];
  /** Zusatz, wenn nicht nur Präfixe zählen (z. B. direkt gewählte Gruppen) */
  rule?: string;
}) {
  return (
    <li className="nb-watch-tile">
      <span className="nb-watch-count">{count ?? "–"}</span>
      <span className="nb-watch-label">{label}</span>
      <span className="small nb-watch-rule">
        {prefixes.length > 0 && "Name beginnt mit "}
        {prefixes.map((prefix, index) => (
          <span key={prefix}>
            {index > 0 && (index === prefixes.length - 1 ? " oder " : ", ")}
            <code className="nb-watch-prefix">{prefix}</code>
          </span>
        ))}
        {rule && (prefixes.length > 0 ? ` · ${rule}` : rule)}
      </span>
      {names.length > 0 && (
        <details className="nb-watch-names">
          <summary>Namen zeigen</summary>
          <ul>
            {names.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function Watched({ data }: { data: NbChanges }) {
  const watch = data.watch;
  const groupsActive = watch.groups_active ?? watch.group_prefixes.length > 0;
  return (
    <section className="panel nb-watched" aria-labelledby="nb-ueberwacht">
      <div className="panel-head nb-panel-head">
        <h2 id="nb-ueberwacht">
          Überwacht <InfoTip term="netbird.ueberwacht" />
        </h2>
        {data.can_configure && <Link to={ADMIN_NETBIRD_PATH}>Einstellungen</Link>}
      </div>
      {watch.active ? (
        <div className="detail-body nb-watch">
          <ul className="nb-watch-tiles">
            {groupsActive && (
              <WatchTile
                count={watch.groups.length}
                label={watch.groups.length === 1 ? "Gruppe" : "Gruppen"}
                prefixes={watch.group_prefixes}
                names={watch.groups}
                rule="aus den NetBird-Bereichen"
              />
            )}
            {watch.policy_prefixes.length > 0 && (
              <WatchTile
                count={watch.policies_known ? watch.policies_by_prefix : null}
                label={watch.policies_by_prefix === 1 ? "Policy" : "Policies"}
                prefixes={watch.policy_prefixes}
                names={watch.policies_known ? watch.policies : []}
              />
            )}
            {watch.by_group && groupsActive && (
              <li className="nb-watch-tile">
                <span className="nb-watch-count">
                  {watch.policies_known ? `+${watch.policies_by_group}` : "–"}
                </span>
                <span className="nb-watch-label">
                  {watch.policies_by_group === 1 ? "Policy" : "Policies"} über Gruppe
                </span>
                <span className="small nb-watch-rule">
                  nutzen eine überwachte Gruppe, auch ohne Präfix im Namen
                </span>
              </li>
            )}
          </ul>
          {!watch.policies_known && (
            <p className="small">
              NetBird liefert keine Richtlinien, Policies werden nicht gezählt.
            </p>
          )}
        </div>
      ) : (
        <p className="detail-body small">
          Noch nichts eingetragen. Gruppen und Policies kommen aus den NetBird-Bereichen.{" "}
          {data.can_configure ? (
            <Link to="/monitoring/netbird/bereiche">Zu den Bereichen</Link>
          ) : (
            "Ein Admin legt sie fest."
          )}
        </p>
      )}
    </section>
  );
}

/** Prüfblatt einer Änderung: was geändert wurde, vorher gegen nachher, bestätigen. */
function ChangeDetail({
  id,
  review,
  dashboard,
  onConfirmed,
  onError,
  onObject,
}: {
  id: number;
  review: ReviewSelection<NbChange>;
  dashboard: string;
  onConfirmed: (text: string) => void;
  onError: (text: string) => void;
  onObject: (objectId: string) => void;
}) {
  const [data, setData] = useState<NbChangeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [ask, dialog] = useConfirm();
  useEffect(() => {
    let active = true;
    fetchNbChange(id).then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Änderung konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [id]);
  const nav = {
    position: review.position,
    total: review.total,
    onPrev: review.prev,
    onNext: review.next,
    onClose: review.close,
  };
  if (!data) {
    return (
      <ReviewSheet label="Änderung" title="Änderung" {...nav}>
        {error ? (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        ) : (
          <Loading />
        )}
      </ReviewSheet>
    );
  }
  const confirm = () =>
    ask(
      {
        title: "Änderung bestätigen?",
        text: "Die Änderung gilt dann als geprüft. Person, Zeitpunkt und Kommentar werden gespeichert und lassen sich danach nicht mehr ändern.",
        action: "Bestätigen",
      },
      () =>
        confirmNbChange(data.id, comment.trim()).then(
          () => onConfirmed("Die Änderung ist bestätigt."),
          (caught: unknown) =>
            onError(errorText(caught, "Die Änderung konnte nicht bestätigt werden.")),
        ),
    );
  const path = data.kind === "policy" ? "/access-control" : "/groups";
  const canConfirm = data.status === "offen" && data.can_confirm;
  const links = (data.related > 1 || dashboard) && (
    <div className="actions">
      {data.related > 1 && (
        <button
          type="button"
          className="button button-secondary"
          onClick={() => onObject(data.object_id)}
        >
          Alle Änderungen an diesem Objekt ({data.related})
        </button>
      )}
      {dashboard && (
        <a
          className="button button-secondary"
          href={`${dashboard}${path}`}
          target="_blank"
          rel="noreferrer noopener"
        >
          In NetBird öffnen
        </a>
      )}
    </div>
  );
  return (
    <ReviewSheet
      label={`Änderung: ${data.object_name}`}
      badges={
        <>
          <span>{KIND_LABELS[data.kind]}</span>
          <span className={STATUS_CLASS[data.status]}>{STATUS_LABELS[data.status]}</span>
          {data.flag && (
            <span className={data.flag === "fremde_gruppe" ? "pill pill-bad" : "pill pill-todo"}>
              {FLAG_LABELS[data.flag]}
            </span>
          )}
        </>
      }
      title={data.object_name}
      summary={data.summary}
      {...nav}
      facts={
        <>
          <div>
            <dt>Erkannt</dt>
            <dd>
              {dayLabel(data.detected_at)} {timeLabel(data.detected_at)}
            </dd>
          </div>
          <div>
            <dt>Ausgelöst von</dt>
            <dd>{data.initiator}</dd>
          </div>
          <div>
            <dt>Erkannt über</dt>
            <dd>{data.via}</dd>
          </div>
          <div>
            <dt>Gemeldet an</dt>
            <dd>{data.notified}</dd>
          </div>
        </>
      }
      actions={
        canConfirm || links ? (
          <>
            {canConfirm && (
              <div className="nb-confirm">
                <Field
                  label="Kommentar (freiwillig)"
                  hint={`Höchstens ${COMMENT_MAX} Zeichen. Wird mit der Bestätigung gespeichert.`}
                >
                  {(control) => (
                    <textarea
                      {...control}
                      rows={3}
                      value={comment}
                      maxLength={COMMENT_MAX}
                      onChange={(event) => setComment(event.target.value)}
                    />
                  )}
                </Field>
                <button type="button" className="button button-primary" onClick={confirm}>
                  Änderung bestätigen
                </button>
              </div>
            )}
            {links}
          </>
        ) : undefined
      }
      history={
        data.status === "bestaetigt" ? (
          <p>
            Bestätigt von{" "}
            {data.confirmed_by_name ? (
              <PersonName oid={data.confirmed_by_oid} name={data.confirmed_by_name} />
            ) : (
              "unbekannt"
            )}
            {data.confirmed_at ? `, ${formatDateTime(data.confirmed_at)}` : ""}
            {data.comment ? `: „${data.comment}“` : "."} Nicht mehr änderbar.
          </p>
        ) : data.status === "automatisch" ? (
          <p className="small">Nur protokolliert, nicht gemeldet: automatisch bestätigt.</p>
        ) : (
          <p className="small">
            Noch offen.
            {!data.can_confirm &&
              " Bestätigen kann nur, wer im Bereich der Änderung „Bestätigen“ hat."}
          </p>
        )
      }
    >
      {data.flag && (
        <p className={data.flag === "fremde_gruppe" ? "hint-box hint-bad" : "hint-box hint-warn"}>
          <strong>{FLAG_LABELS[data.flag]}:</strong> {data.flag_text}{" "}
          <InfoTip
            term={data.flag === "fremde_gruppe" ? "netbird.fremde_gruppe" : "netbird.von_hand"}
          />
        </p>
      )}
      {/* Gegenüberstellung je Feld: vorher gegen nachher */}
      <div className="table-wrap">
        <table className="nb-mini-table nb-diff" aria-label="Vorher und Nachher">
          <thead>
            <tr>
              <th scope="col">Feld</th>
              <th scope="col">Vorher</th>
              <th scope="col">Nachher</th>
            </tr>
          </thead>
          <tbody>
            {data.fields.map(([field, before, after, changed]) => (
              <tr key={field} className={changed ? "nb-diff-changed" : undefined}>
                <th scope="row">
                  {field}
                  {changed && <span className="visually-hidden"> (geändert)</span>}
                </th>
                <td className="nb-break">{before}</td>
                <td className="nb-break">{after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="nb-window-events" aria-labelledby="nb-window-events">
        <h3 id="nb-window-events">
          Ereignisse im Zeitraum <InfoTip term="netbird.ereignisse_zeitraum" />
        </h3>
        {(data.events ?? []).length === 0 ? (
          <p className="small">
            NetBird hat zwischen dem letzten Abruf und dieser Änderung nichts zu dieser Gruppe oder
            diesen Geräten protokolliert.
          </p>
        ) : (
          <ul className="timeline">
            {(data.events ?? []).map((event, index) => (
              <li key={`${event.at}-${event.code}-${index}`}>
                {event.activity || event.code}
                {event.target ? `: ${event.target}` : ""}
                <span className="small nb-event-meta">
                  {event.initiator} · {formatDateTime(event.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {dialog}
    </ReviewSheet>
  );
}
