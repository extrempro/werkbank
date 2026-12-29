import { useEffect, useState } from "react";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FilterBar } from "../../components/FilterBar";
import { errorText, formatDateTime } from "../../api";
import { LineChart } from "../../components/LineChart";
import { Link } from "../../components/Link";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { ADMIN_CONNECTIONS_PATH, NETZ_DNS_PATH } from "../../navigation";
import {
  acceptDnsRow,
  adoptPublic,
  adoptSummary,
  dailyHistory,
  fetchDnsOverview,
  filterRows,
  reopenDnsRow,
  runDnsCheckNow,
  STATUS_LABELS,
  viewCounts,
  viewFromSearch,
  type DnsOverview,
  PROBLEM_STATUSES,
  type DnsRow,
  type DnsStatus,
  type DnsView,
} from "./checkApi";
import { Feedback } from "../../components/Feedback";
import { CopyButton } from "../../components/CopyButton";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import {
  groupedBy,
  SortGroupFields,
  SortHeader,
  sortedBy,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import {
  ReviewSheet,
  useReviewSelection,
  type ReviewSelection,
} from "../../components/ReviewSheet";

const numbers = new Intl.NumberFormat("de-DE");

type DnsSort = "name" | "typ" | "status";
type DnsGroup = "zone" | "status" | "typ" | "keine";

const DNS_SORTS: SortOption<DnsSort>[] = [
  { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
  { key: "typ", label: "Typ", up: "A bis Z", down: "Z bis A" },
  { key: "status", label: "Status", up: "Probleme zuerst", down: "in Ordnung zuerst" },
];
const DNS_GROUPS: GroupOption<DnsGroup>[] = [
  { key: "zone", label: "nach Zone" },
  { key: "status", label: "nach Status" },
  { key: "typ", label: "nach Typ" },
  { key: "keine", label: "nicht gruppieren" },
];
const STATUS_ORDER: DnsStatus[] = ["abweichend", "fehlt", "fehler", "uebernommen", "inaktiv", "ok"];

const PILL: Record<DnsStatus, string> = {
  ok: "pill pill-ok",
  abweichend: "pill pill-bad",
  fehlt: "pill pill-bad",
  fehler: "pill pill-todo",
  inaktiv: "pill pill-neutral",
  uebernommen: "pill pill-neutral",
};

/** Nach dem Übernehmen und „Jetzt prüfen“: so oft und in diesem Abstand nach dem neuen Lauf sehen. */
const POLL_MS = 5000;
const POLL_MAX = 60;
/** Größte erlaubte TTL (wie beim Eintrag in der Zone) */
const TTL_MAX = 2_147_483_647;

const VIEWS: { id: DnsView; label: string }[] = [
  { id: "probleme", label: "Probleme" },
  { id: "abweichend", label: "Abweichend" },
  { id: "fehlt", label: "Fehlt im DNS" },
  { id: "fehler", label: "Fehler" },
  { id: "ok", label: "In Ordnung" },
  { id: "neu", label: "Neu" },
  { id: "gelassen", label: "Bewusst so gelassen" },
  { id: "alle", label: "Alle" },
];

/** Kacheln oben; ein Klick filtert die Einträge darunter. */
const TILES: { id: DnsView; label: string; warn: boolean }[] = [
  { id: "alle", label: "Geprüft", warn: false },
  { id: "ok", label: "In Ordnung", warn: false },
  { id: "abweichend", label: "Abweichend", warn: true },
  { id: "fehlt", label: "Fehlt im DNS", warn: true },
  { id: "fehler", label: "Fehler bei der Abfrage", warn: false },
  { id: "neu", label: "Neu seit dem letzten Lauf", warn: true },
];

function Values({ values, marked }: { values: string[]; marked: string[] }) {
  if (values.length === 0) {
    return <span className="small">–</span>;
  }
  return (
    <ul className="dns-values">
      {values.map((value, index) => (
        <li key={`${value}-${index}`} className={marked.includes(value) ? "dns-marked" : ""}>
          <code>{value}</code>
          {marked.includes(value) && <span className="visually-hidden"> (abweichend)</span>}
        </li>
      ))}
    </ul>
  );
}

function RowView({
  row,
  selected,
  onOpen,
}: {
  row: DnsRow;
  selected: boolean;
  onOpen: () => void;
}) {
  return (
    <tr {...rowLink({ onOpen, selected })}>
      <th scope="row" className="dns-name">
        <button type="button" className="button-link link-title row-title" onClick={onOpen}>
          <code>{row.fqdn}</code>
        </button>
        {row.new && <span className="pill pill-todo dns-new">neu</span>}
      </th>
      <td data-label="Typ">{row.type}</td>
      <td data-label="Status">
        <span className={PILL[row.status]}>{STATUS_LABELS[row.status]}</span>
        {row.accepted && <span className="pill pill-neutral">bewusst so gelassen</span>}
      </td>
      <td data-label="Soll">
        <Values values={row.expected.length ? row.expected : row.inactive} marked={row.missing} />
        {row.expected.length === 0 && row.inactive.length > 0 && (
          <span className="small">nicht aktiv eingetragen</span>
        )}
      </td>
      <td data-label="Im DNS">
        <Values values={row.public} marked={row.extra} />
        {row.source === "intern" && <span className="small">interne DNS-Server</span>}
      </td>
      <td data-label="Hinweise">
        {row.notes.map((note) => (
          <p key={note} className="small dns-note">
            {note}
          </p>
        ))}
      </td>
    </tr>
  );
}

/** Was an einem Eintrag nicht stimmt, in einem Satz. */
const SUMMARY: Record<DnsStatus, string> = {
  ok: "Der Eintrag steht im DNS genau so, wie er in der Zone eingetragen ist.",
  abweichend: "Im DNS stehen andere Werte, als in der Zone eingetragen sind.",
  fehlt: "Den eingetragenen Eintrag gibt es im DNS nicht.",
  fehler: "Die Abfrage ist fehlgeschlagen.",
  inaktiv: "Der Eintrag ist als nicht aktiv eingetragen und steht wie erwartet nicht im DNS.",
  uebernommen:
    "Der Stand aus dem DNS ist in die Zone übernommen. Der nächste Abgleich prüft den Eintrag neu.",
};

/** Prüfblatt eines DNS-Eintrags: Soll gegen DNS; dessen Stand übernehmen, Angaben
 *  für den Anbieter kopieren oder bewusst so lassen. */
function DnsSheet({
  row,
  review,
  canEdit,
  onDone,
  onError,
}: {
  row: DnsRow;
  review: ReviewSelection<DnsRow>;
  canEdit: boolean;
  onDone: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const problem = PROBLEM_STATUSES.includes(row.status);
  // Gemessen ist nur die Restzeit aus dem Cache des Resolvers, deshalb änderbar
  const minTtl = row.public_ttl ?? null;
  // Nur die eigene Eingabe merken: Kommt bei offenem Blatt ein neuer Lauf, gilt dessen Vorschlag
  const [typedTtl, setTypedTtl] = useState<string | null>(null);
  const ttl = typedTtl ?? String(row.suggested_ttl ?? minTtl ?? "");
  const ttlValid =
    minTtl === null || (/^[0-9]+$/.test(ttl) && Number(ttl) >= minTtl && Number(ttl) <= TTL_MAX);
  const run = <T,>(call: () => Promise<T>, text: string | ((r: T) => string), failText: string) => {
    setBusy(true);
    call()
      .then(
        (result) => onDone(typeof text === "string" ? text : text(result)),
        (error: unknown) => onError(errorText(error, failText)),
      )
      .finally(() => setBusy(false));
  };
  const expected = row.expected.length ? row.expected : row.inactive;
  const internal = row.source === "intern";
  const adoptText =
    row.status === "fehlt"
      ? `Die Einträge mit diesem Namen und Typ werden „nicht aktiv“.${
          row.cname && row.fqdn !== row.zone
            ? ` Dafür kommt der CNAME auf ${row.cname} in die Zone, falls dort noch keiner steht.`
            : ""
        } Danach prüft der nächste Abgleich den Eintrag neu.`
      : `Werte, die nur in der Zone stehen, fallen weg, Werte aus dem DNS kommen dazu.${
          minTtl === null ? "" : ` Die TTL dieser Einträge wird ${ttl} Sekunden.`
        } Ist „Im Abgleich prüfen“ bei einem der Werte ausgeschaltet, wird es wieder eingeschaltet. Danach prüft der nächste Abgleich den Eintrag neu.`;
  return (
    <ReviewSheet
      label={`DNS-Eintrag: ${row.fqdn} (${row.type})`}
      badges={
        <>
          <span className={PILL[row.status]}>{STATUS_LABELS[row.status]}</span>
          {row.new && <span className="pill pill-todo">neu</span>}
        </>
      }
      title={
        <>
          <code>{row.fqdn}</code> {row.type}
        </>
      }
      summary={SUMMARY[row.status]}
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      compare={{
        left: {
          title:
            row.expected.length === 0 && row.inactive.length > 0
              ? "Soll (nicht aktiv)"
              : "Soll (Werkbank)",
          body: <Values values={expected} marked={row.missing} />,
        },
        right: {
          title: internal ? "DNS-Server (intern)" : "Öffentlich",
          body: (
            <>
              <Values values={row.public} marked={row.extra} />
              {row.second && (
                <p className="small">
                  Zweiter Server:{" "}
                  {row.second.length > 0 ? <code>{row.second.join(", ")}</code> : "kein Eintrag"}
                </p>
              )}
            </>
          ),
        },
      }}
      facts={
        <>
          <div>
            <dt>Zone</dt>
            <dd>
              <code>{row.zone}</code>
            </dd>
          </div>
          <div>
            <dt>Typ</dt>
            <dd>{row.type}</dd>
          </div>
          {row.notes.length > 0 && (
            <div>
              <dt>Hinweise</dt>
              <dd>
                {row.notes.map((note) => (
                  <p key={note} className="small dns-note">
                    {note}
                  </p>
                ))}
              </dd>
            </div>
          )}
        </>
      }
      actions={
        <>
          {problem && (
            <>
              <p className="small">
                {internal
                  ? "Die Werkbank ändert auf den DNS-Servern nichts. War die Änderung dort gewollt, übernimm den Stand der DNS-Server. Stimmt das Soll, trag die Werte auf dem DNS-Server ein; beim nächsten Abgleich ist die Abweichung dann weg."
                  : "Die Werkbank ändert beim DNS-Anbieter nichts. War die Änderung dort gewollt, übernimm den öffentlichen Stand. Stimmt das Soll, trag die Werte beim Anbieter ein; beim nächsten Abgleich ist die Abweichung dann weg."}
              </p>
              <ul className="review-copy">
                <li>
                  Name: <code>{row.fqdn}</code>
                  <CopyButton value={row.fqdn} label="Namen kopieren" />
                </li>
                <li>Typ: {row.type}</li>
                {expected.length > 0 && (
                  <li>
                    Soll: <code>{expected.join(", ")}</code>{" "}
                    <CopyButton value={expected.join("\n")} label="Soll-Werte kopieren" />
                  </li>
                )}
              </ul>
            </>
          )}
          {canEdit && row.adopt_blocked && <p className="small">{row.adopt_blocked}</p>}
          {canEdit && row.can_adopt && minTtl !== null && (
            <Field
              label="Neue TTL in Sekunden"
              info={<InfoTip term="netz.ttl" />}
              className="narrow"
              hint={
                `Im DNS gemessen: ${minTtl}, in der Zone: ${row.zone_ttl ?? "keine"}.` +
                (row.suggested_ttl && row.suggested_ttl !== minTtl
                  ? ` ${minTtl} ist vermutlich nur die Restzeit aus einem Zwischenspeicher. Deshalb ist der nächste übliche Wert vorgeschlagen: ${row.suggested_ttl}. Weißt du die genaue TTL vom Anbieter, trag sie ein.`
                  : "")
              }
              error={ttlValid ? undefined : `Gib eine ganze Zahl ab ${minTtl} an.`}
            >
              {(control) => (
                <input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={minTtl}
                  value={ttl}
                  onChange={(event) => setTypedTtl(event.target.value)}
                />
              )}
            </Field>
          )}
          <div className="actions">
            {canEdit && row.can_adopt && (
              <ConfirmButton
                className="button button-secondary"
                disabled={busy || !ttlValid}
                confirm={{
                  title: internal
                    ? "Stand der DNS-Server übernehmen?"
                    : "Öffentlichen Stand übernehmen?",
                  text: adoptText,
                  action: "Übernehmen",
                }}
                onConfirm={() =>
                  run(
                    () => adoptPublic(row.key, minTtl === null ? null : Number(ttl)),
                    adoptSummary,
                    "Das ließ sich nicht übernehmen.",
                  )
                }
              >
                {internal ? "Stand der DNS-Server übernehmen" : "Öffentlichen Stand übernehmen"}
              </ConfirmButton>
            )}
            {row.link && (
              <Link className="button button-secondary" to={row.link}>
                Zum Eintrag in der Zone
              </Link>
            )}
          </div>
        </>
      }
      keep={
        problem
          ? {
              accepted: Boolean(row.accepted),
              reason: row.accepted_reason ?? "",
              by: row.accepted_by ? (
                <PersonName oid={row.accepted_by_oid ?? null} name={row.accepted_by} />
              ) : (
                ""
              ),
              at: row.accepted_at ? formatDateTime(row.accepted_at) : "",
              canEdit,
              busy,
              hint: "Zum Beispiel: absichtlich anders, Umzug geplant.",
              effect:
                "Der Eintrag zählt nicht mehr als Abweichung und meldet sich nicht in der Glocke. Ändern sich Status oder Werte, ist er wieder offen.",
              onAccept: (reason) =>
                run(
                  () => acceptDnsRow(row.key, reason),
                  "Der Eintrag ist bewusst so gelassen.",
                  "Das ließ sich nicht speichern.",
                ),
              onReopen: () =>
                run(
                  () => reopenDnsRow(row.key),
                  "Der Eintrag ist wieder offen.",
                  "Das ließ sich nicht speichern.",
                ),
            }
          : undefined
      }
    />
  );
}

/** IT-Bestand › Netz › DNS-Abgleich: letzter Stand, Verlauf, Zeilen nach Zone. */
export function CheckPage({ canEdit, isAdmin }: { canEdit: boolean; isAdmin: boolean }) {
  const [data, setData] = useState<DnsOverview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [view, setView] = useState<DnsView>(() => viewFromSearch(window.location.search));
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [reload, setReload] = useState(0);
  // „Jetzt prüfen“: wartet, bis es einen neueren Lauf als diesen gibt
  const [waitingAfter, setWaitingAfter] = useState<number | null>(null);
  const [polls, setPolls] = useState(0);

  useEffect(() => {
    let active = true;
    fetchDnsOverview().then(
      (result) => active && setData(result),
      (error: unknown) =>
        // Beim Nachsehen im Hintergrund bleibt die Seite stehen, der nächste Versuch folgt
        active &&
        setFailed(
          polls > 0 ? null : errorText(error, "Der DNS-Abgleich konnte nicht geladen werden."),
        ),
    );
    return () => {
      active = false;
    };
    // Ein neuer Zählerstand beim Nachsehen (polls) lädt neu
  }, [reload, polls]);

  const pending = data?.rows.filter((row) => row.status === "uebernommen").length ?? 0;
  const waiting =
    data !== null &&
    data.enabled &&
    (pending > 0 || (waitingAfter !== null && (data.last_run?.id ?? 0) <= waitingAfter));
  useEffect(() => {
    if (!waiting || polls >= POLL_MAX) {
      return;
    }
    const timer = window.setTimeout(() => setPolls((value) => value + 1), POLL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, polls]);
  /** Neu laden und danach (wieder) nach dem nächsten Lauf sehen. */
  const refresh = () => {
    setPolls(0);
    setReload((value) => value + 1);
  };

  const sortGroup = useSortGroup<DnsSort, DnsGroup>({
    storageKey: "werkbank-dns-ansicht",
    sorts: DNS_SORTS,
    groups: DNS_GROUPS,
    sort: { key: "name", up: true },
    group: "zone",
  });
  const shown = data ? filterRows(data.rows, view, query) : [];
  const sorted = sortedBy(
    shown,
    sortGroup.sort,
    {
      name: (row) => row.fqdn,
      typ: (row) => row.type,
      status: (row) => STATUS_ORDER.indexOf(row.status),
    },
    (left, right) => left.key.localeCompare(right.key),
  );
  const zones = groupedBy(
    sorted,
    sortGroup.group === "keine"
      ? null
      : sortGroup.group === "zone"
        ? (row) => row.zone
        : sortGroup.group === "typ"
          ? (row) => row.type
          : (row) => String(STATUS_ORDER.indexOf(row.status)),
  ).map(({ key, rows }) => ({
    key,
    title:
      sortGroup.group === "status"
        ? STATUS_LABELS[STATUS_ORDER[Number(key)] ?? "ok"]
        : sortGroup.group === "keine"
          ? "Alle Einträge"
          : key,
    rows,
  }));
  const review = useReviewSelection(
    zones.flatMap((zone) => zone.rows),
    (row) => row.key,
  );

  const onRunNow = () => {
    setBusy(true);
    setMessage(null);
    runDnsCheckNow()
      .then(() => {
        setWaitingAfter(data?.last_run?.id ?? 0);
        setPolls(0);
        setMessage({
          kind: "status",
          text: "Der Abgleich ist vorgezogen und startet gleich. Das neue Ergebnis erscheint hier von selbst.",
        });
      })
      .catch((error: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(error, "Der Abgleich konnte nicht vorgezogen werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  const head = (
    <header className="page-head">
      <p className="module-label">IT-Bestand · Netz</p>
      <h1>DNS-Abgleich</h1>
      <p className="page-sub">
        Alle {data?.interval_hours ?? 4} Stunden prüft die Werkbank, ob das DNS die Einträge aus den{" "}
        <Link to={NETZ_DNS_PATH}>DNS-Zonen</Link> genau so ausliefert.
      </p>
    </header>
  );

  if (failed) {
    return (
      <div className="page">
        {head}
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page">
        {head}
        <p role="status">Wird geladen …</p>
      </div>
    );
  }

  const run = data.result_run;
  const last = data.last_run;
  const counts = viewCounts(data.rows);
  const pick = (next: DnsView) => {
    setView(next);
    document.getElementById("dns-eintraege")?.scrollIntoView?.({ block: "start" });
  };
  const days = dailyHistory(data.history);

  return (
    <div className="page">
      {head}

      {!data.enabled && (
        <p className="hint-box">
          Der Abgleich ist ausgeschaltet.{" "}
          {isAdmin ? (
            <>
              Einschalten kannst du ihn unter{" "}
              <Link to={ADMIN_CONNECTIONS_PATH}>Verwaltung › Verbindungen</Link>.
            </>
          ) : (
            "Die Verwaltung schaltet ihn ein."
          )}
        </p>
      )}

      {last?.status === "fehlgeschlagen" && (
        <p role="alert" className="hint-box hint-bad">
          Der letzte Abgleich am {formatDateTime(last.started_at)} ist fehlgeschlagen:{" "}
          {last.error ?? "unbekannter Fehler"}
          {run ? ` Unten steht das Ergebnis vom ${formatDateTime(run.started_at)}.` : ""}
        </p>
      )}

      <div className="dns-meta">
        <p className="small" role="status">
          {run ? `Stand ${formatDateTime(run.started_at)}` : "Noch kein Ergebnis."}
          {data.next_run_at &&
            data.enabled &&
            ` · nächster Abgleich ${formatDateTime(data.next_run_at)}`}
        </p>
        {canEdit && data.enabled && (
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={onRunNow}
          >
            Jetzt prüfen
          </button>
        )}
      </div>
      {pending > 0 && (
        <p className="hint-box" role="status">
          {pending === 1
            ? "1 Eintrag ist übernommen und noch nicht neu geprüft. Du findest ihn unter „Alle“."
            : `${numbers.format(pending)} Einträge sind übernommen und noch nicht neu geprüft. Du findest sie unter „Alle“.`}{" "}
          {!data.enabled
            ? "Geprüft wird erst, wenn der Abgleich wieder eingeschaltet ist."
            : polls < POLL_MAX
              ? "Das Ergebnis erscheint hier von selbst."
              : "Das dauert länger als sonst. Lade die Seite später neu."}
        </p>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />

      {run && (
        <div className="kpis dns-kpis" role="group" aria-label="Einträge nach Status filtern">
          {TILES.map((tile) => (
            <button
              key={tile.id}
              type="button"
              className="kpi kpi-button"
              aria-pressed={view === tile.id}
              onClick={() => pick(tile.id)}
            >
              <span className="kpi-label">{tile.label}</span>{" "}
              <span
                className={tile.warn && counts[tile.id] > 0 ? "kpi-number kpi-todo" : "kpi-number"}
              >
                {numbers.format(counts[tile.id])}
              </span>
              {tile.id === "alle" && " "}
              {tile.id === "alle" && (
                <span className="small">
                  Namen und Typen in {numbers.format(run.zones)}{" "}
                  {run.zones === 1 ? "Zone" : "Zonen"}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {days.length > 1 && (
        <section className="panel" aria-labelledby="dns-verlauf">
          <div className="panel-head">
            <h2 id="dns-verlauf">Verlauf der letzten 90 Tage</h2>
            <span className="small">je Tag der letzte Lauf</span>
          </div>
          <LineChart
            title="Verlauf der Abweichungen im DNS-Abgleich"
            days={days.map((entry) => entry.day)}
            series={[
              {
                id: "abweichend",
                label: "Abweichend",
                values: days.map((entry) => entry.counts.abweichend ?? 0),
              },
              {
                id: "fehlt",
                label: "Fehlt im DNS",
                values: days.map((entry) => entry.counts.fehlt ?? 0),
              },
              {
                id: "fehler",
                label: "Fehler",
                values: days.map((entry) => entry.counts.fehler ?? 0),
              },
            ]}
          />
        </section>
      )}

      {run && (
        <section className="panel" aria-labelledby="dns-eintraege">
          <div className="panel-head">
            <h2 id="dns-eintraege">Einträge</h2>
          </div>
          <div className="detail-body">
            <FilterBar<DnsView>
              plain
              search={{
                label: "Suchen",
                placeholder: "Name, Zone, Typ oder Wert",
                value: query,
                onChange: setQuery,
              }}
              status={{
                label: "Einträge filtern",
                value: view,
                onChange: setView,
                options: VIEWS.map((entry) => ({
                  value: entry.id,
                  label: entry.label,
                  count: counts[entry.id],
                })),
              }}
              extra={<SortGroupFields state={sortGroup} />}
            />
            <p className="small" role="status">
              {shown.length === 0
                ? view === "probleme" && !query
                  ? "Keine Probleme: Alle eingetragenen Einträge stehen so im DNS."
                  : "Keine Einträge für diese Auswahl."
                : `${numbers.format(shown.length)} ${shown.length === 1 ? "Eintrag" : "Einträge"}`}
            </p>
          </div>
          {zones.map(({ key, title, rows }) => (
            <div key={key || "alle"} className="dns-zone">
              <h3 className="dns-zone-title">
                {sortGroup.group === "zone" ? <code>{title}</code> : title}{" "}
                <span className="small">
                  {numbers.format(rows.length)} {rows.length === 1 ? "Eintrag" : "Einträge"}
                </span>
              </h3>
              <div className="table-wrap card-wrap" tabIndex={0} role="region" aria-label={title}>
                <table className="dns-table table-cards">
                  <caption className="visually-hidden">{title}</caption>
                  <thead>
                    <tr>
                      <SortHeader state={sortGroup} sortKey="name">
                        Name
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="typ">
                        Typ
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="status">
                        Status
                      </SortHeader>
                      <th scope="col">Soll</th>
                      <th scope="col">Im DNS</th>
                      <th scope="col">Hinweise</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <RowView
                        key={row.key}
                        row={row}
                        selected={row.key === review.key}
                        onOpen={() => review.open(row.key)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      )}

      {run && (run.delegations.length > 0 || Object.keys(run.skipped_types).length > 0) && (
        <section className="panel" aria-labelledby="dns-ausgenommen">
          <div className="panel-head">
            <h2 id="dns-ausgenommen">Nicht geprüft</h2>
          </div>
          <div className="detail-body">
            {run.delegations.length > 0 && (
              <>
                <p>
                  Extern verwaltete Subdomains (in der Zone als NS-Delegation eingetragen). Geprüft
                  werden nur ihre NS-Einträge:
                </p>
                <ul>
                  {run.delegations.map((name) => (
                    <li key={name}>
                      <code>{name}</code>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {Object.keys(run.skipped_types).length > 0 && (
              <p>
                Typen, die der Abgleich nicht abfragt:{" "}
                {Object.entries(run.skipped_types)
                  .map(([type, count]) => `${type} (${count})`)
                  .join(", ")}
                .
              </p>
            )}
            <p className="small">
              Zonen ohne Prüfung, Reverse-Zonen privater Adressen und Einträge ohne Prüfung sind
              ausgenommen.
            </p>
          </div>
        </section>
      )}
      {review.current && (
        <DnsSheet
          key={review.current.key}
          row={review.current}
          review={review}
          canEdit={canEdit}
          onDone={(text) => {
            setMessage({ kind: "status", text });
            // Entschieden: der Eintrag fällt aus der Ansicht, weiter zum nächsten
            review.advance();
            refresh();
          }}
          onError={(text) => setMessage({ kind: "alert", text })}
        />
      )}
    </div>
  );
}
