import { useEffect, useState, type ReactNode } from "react";
import { errorText, formatDateTime } from "../../api";
import { BackLink } from "../../components/BackLink";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { CopyButton } from "../../components/CopyButton";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field, Segmented } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions } from "../../components/ReviewDialog";
import { useReviewSelection, type ReviewSelection } from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import {
  compareStable,
  GroupHead,
  groupedBy,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { NETZ_VLANS_PATH } from "../../navigation";
import { navigate } from "../../router";
import { FoundVlans, vlans as vlanCount } from "../network/VlanForms";
import { fetchVlans, placeOptions, type VlansData } from "../network/vlansApi";
import { devicePath } from "./api";
import { portCount } from "./portVlans";
import {
  applyVlanDecision,
  decideVlan,
  exportVlanCheck,
  fetchVlanCheck,
  fetchVlanDecisions,
  KIND_NAMES,
  previewVlanDecision,
  saveVlanSource,
  sourceText,
  STATE_NAMES,
  takeSwitchVlans,
  type DecideAction,
  type DecideBulk,
  type Deviation,
  type SwitchVlans,
  type VlanCheck,
  type VlanDecision,
  type VlanSide,
} from "./vlanCheckApi";
import { SourceForm, SourceStatus } from "./VlanSource";

const FILTERS = ["offen", "meine", "gelassen"] as const;
type Filter = (typeof FILTERS)[number];
type Sort = "anschluss" | "seit";
type Group = "switch" | "keine";
type Shown = "offen" | "alle";

const SORTS: SortOption<Sort>[] = [
  { key: "anschluss", label: "Anschluss", up: "kleinste Nummer zuerst", down: "größte zuerst" },
  { key: "seit", label: "Gemeldet", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "switch", label: "nach Switch" },
  { key: "keine", label: "nicht gruppieren" },
];
const STEP = 200;
/** So viele Angebote stehen einzeln über der Liste */
const OFFERS = 5;
const DECISIONS: Record<VlanDecision["action"], string> = {
  uebernommen: "übernommen",
  gelassen: "bewusst so gelassen",
  geoeffnet: "wieder geöffnet",
};

const text = (value: string) => value.toLocaleLowerCase("de");
const natural = (left: string, right: string) => left.localeCompare(right, "de", { numeric: true });
const byPort = (left: Deviation, right: Deviation) =>
  natural(left.device, right.device) || natural(left.port, right.port) || left.id - right.id;
const COMPARE: Record<Sort, (left: Deviation, right: Deviation) => number> = {
  anschluss: byPort,
  seit: (left, right) => (left.since ?? "").localeCompare(right.since ?? ""),
};
const matches: Record<Filter, (row: Deviation) => boolean> = {
  offen: (row) => row.kept === null,
  meine: (row) => row.kept === null && row.can_edit,
  gelassen: (row) => row.kept !== null,
};
const deviations = (count: number) => (count === 1 ? "1 Abweichung" : `${count} Abweichungen`);
const taggedText = (side: VlanSide) =>
  side.everything
    ? "alle"
    : [...side.tagged, side.more > 0 && `+ ${side.more} weitere`].filter(Boolean).join(", ");
/** Zum Kopieren, z. B. in die Oberfläche des Switches */
const sideText = (side: VlanSide) =>
  `Untagged: ${side.untagged || "keins"}, tagged: ${taggedText(side) || "keine"}`;

function startFilter(): Filter {
  const wanted = new URLSearchParams(window.location.search).get("filter") ?? "";
  return FILTERS.find((entry) => entry === wanted) ?? "offen";
}

function Side({ side }: { side: VlanSide }) {
  if (!side.untagged && !side.everything && side.tagged.length === 0) {
    return <span className="budget-muted">kein VLAN</span>;
  }
  return (
    <div className="dns-wrap">
      {side.untagged && <div>Untagged: {side.untagged}</div>}
      {taggedText(side) && <div>Tagged: {taggedText(side)}</div>}
    </div>
  );
}

// --- Eine Abweichung ------------------------------------------------------------------------

function Decisions({ port }: { port: number }) {
  const [rows, setRows] = useState<VlanDecision[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetchVlanDecisions(port).then(
      (found) => active && setRows(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [port]);
  if (failed || rows === null) {
    return (
      <p className="small">
        {failed ? "Der Verlauf konnte nicht geladen werden." : "Wird geladen …"}
      </p>
    );
  }
  if (rows.length === 0) {
    return <p className="small">Noch keine Entscheidung.</p>;
  }
  return (
    <ol className="ip-history-list">
      {rows.map((row, index) => (
        <li key={`${row.at}-${index}`}>
          <div>
            <strong>{DECISIONS[row.action]}</strong>{" "}
            <span className="small budget-muted">{formatDateTime(row.at)}</span>
          </div>
          {row.reason && <div className="dns-wrap">{row.reason}</div>}
          <div className="small dns-wrap">
            Eingetragen: {row.entered} · Gelesen: {row.found}
          </div>
          <PersonName oid={row.by_oid} name={row.by} />
        </li>
      ))}
    </ol>
  );
}

/** Fenster einer Abweichung: links eingetragen und gelesen, rechts „Was soll gelten?“. */
function DeviationDialog({
  row,
  review,
  source,
  onMissing,
  onDone,
  onError,
}: {
  row: Deviation;
  review: ReviewSelection<Deviation>;
  source: SwitchVlans["source"];
  /** VLANs zuerst anlegen; null: Dafür fehlt das Recht */
  onMissing: (() => void) | null;
  onDone: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const name = `${row.device}, Anschluss ${row.port}`;
  const decide = (action: DecideAction, reason: string, done: string) => {
    setBusy(true);
    decideVlan(row, action, reason).then(
      () => onDone(done),
      (problem: unknown) => {
        setBusy(false);
        onError(errorText(problem, "Das ließ sich nicht speichern."));
      },
    );
  };
  const open = row.kept === null && row.can_edit;
  const take = (
    <>
      <p className="form-effect">
        Das Gelesene ersetzt, was in der Werkbank eingetragen ist. Am Switch ändert sich nichts.
      </p>
      {row.problem && (
        <p className="hint-box hint-warn">
          {row.problem}.
          {row.missing.length > 0 &&
            (onMissing
              ? " Leg es zuerst an, danach geht es hier weiter."
              : " Anlegen kann es, wer VLANs pflegt.")}
        </p>
      )}
      <WindowActions>
        {row.missing.length > 0 && onMissing ? (
          <button type="button" className="button button-primary" onClick={onMissing}>
            {row.missing.length === 1 ? "VLAN anlegen" : "VLANs anlegen"}
          </button>
        ) : (
          <button
            type="button"
            className="button button-primary"
            disabled={busy || row.problem !== ""}
            onClick={() => decide("uebernehmen", "", `${name}: Das Gelesene ist übernommen.`)}
          >
            Übernehmen
          </button>
        )}
      </WindowActions>
    </>
  );
  const change = (
    <>
      <p className="form-effect">
        Die Werkbank ändert am Switch nichts. Stell den Anschluss dort so ein; nach dem nächsten
        Lesen ist die Abweichung weg.
      </p>
      <ul className="review-copy">
        <li>
          Anschluss am Switch: <code>{row.read_port}</code>
          <CopyButton value={row.read_port} label="Anschluss kopieren" />
        </li>
        <li>
          {sideText(row.entered)}
          <CopyButton value={sideText(row.entered)} label="Eingetragene VLANs kopieren" />
        </li>
      </ul>
    </>
  );
  return (
    <ReviewDialog
      label={`Abweichung: ${name}`}
      badges={<span className="pill pill-todo">VLANs weichen ab</span>}
      title={name}
      summary={
        <>
          Der Switch meldet an diesem Anschluss andere VLANs, als eingetragen sind.{" "}
          <InfoTip term="racks.vlan-abgleich" />
        </>
      }
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      busy={busy}
      compare={{
        left: { title: "Eingetragen", body: <Side side={row.entered} /> },
        right: { title: "Gelesen", body: <Side side={row.found} /> },
      }}
      facts={
        <>
          <dt>Switch</dt>
          <dd>
            <Link to={devicePath(row.device_id)}>{row.device}</Link>
          </dd>
          <dt>Anschluss am Switch</dt>
          <dd>
            {row.read_port}
            {row.lag && `, im Bündel ${row.lag}`}
          </dd>
          {source && (
            <>
              <dt>Gelesen aus</dt>
              <dd>
                {sourceText(source)}
                {source.read_at && `, ${formatDateTime(source.read_at)}`}
              </dd>
            </>
          )}
          {row.since && (
            <>
              <dt>Gemeldet</dt>
              <dd>{formatDateTime(row.since)}</dd>
            </>
          )}
        </>
      }
      choices={
        open
          ? [
              {
                value: "uebernehmen",
                label: "Das Gelesene",
                hint: "Der Switch ist richtig eingestellt, die Werkbank wird angepasst.",
                body: take,
              },
              {
                value: "switch",
                label: "Das Eingetragene",
                hint: "Die Werkbank stimmt, der Switch muss umgestellt werden.",
                body: change,
              },
            ]
          : []
      }
      keep={{
        accepted: row.kept !== null,
        reason: row.kept?.reason ?? "",
        by: row.kept ? <PersonName oid={row.kept.by_oid} name={row.kept.by} /> : "",
        at: row.kept ? formatDateTime(row.kept.at) : "",
        canEdit: row.can_edit,
        busy,
        hint: "Zum Beispiel: Anschluss wird gerade umgebaut.",
        effect:
          "Die Abweichung ist nicht mehr offen, bis sich das Eingetragene oder das Gelesene ändert.",
        onAccept: (reason) => decide("lassen", reason, `${name} ist bewusst so gelassen.`),
        onReopen: () => decide("oeffnen", "", `${name} ist wieder offen.`),
      }}
      history={<Decisions port={row.id} />}
    />
  );
}

// --- Fehlende VLANs -------------------------------------------------------------------------

/** VLANs anlegen, die ein Switch meldet; Bereiche und Standorte lädt das Fenster selbst. */
function MissingVlans({
  numbers,
  site,
  onDone,
  onCancel,
  onError,
}: {
  numbers: number[];
  site: number | null;
  onDone: (count: number) => void;
  onCancel: () => void;
  onError: (text: string) => void;
}) {
  const [data, setData] = useState<VlansData | null>(null);
  const [fail] = useState(() => onError);
  useEffect(() => {
    let active = true;
    fetchVlans().then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && fail(errorText(problem, "Die VLANs konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [fail]);
  if (!data) {
    return <p role="status">Wird geladen …</p>;
  }
  return (
    <FoundVlans
      origin="switches"
      options={placeOptions(data)}
      start={numbers}
      site={site}
      onDone={onDone}
      onCancel={onCancel}
    />
  );
}

interface Missing {
  numbers: number[];
  site: number | null;
}

// --- Angebote -------------------------------------------------------------------------------

/** Switches, an denen noch nichts steht: alles auf einmal übernehmen, zählt nicht als Abweichung. */
function Offers({
  rows,
  canCreate,
  busy,
  onTake,
  onMissing,
}: {
  rows: SwitchVlans[];
  canCreate: boolean;
  busy: boolean;
  onTake: (entry: SwitchVlans) => void;
  onMissing: (missing: Missing) => void;
}) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) {
    return null;
  }
  const shown = all ? rows : rows.slice(0, OFFERS);
  return (
    <section aria-labelledby="vlan-angebote">
      <h2 id="vlan-angebote">Noch ohne VLANs</h2>
      <p className="small">
        An diesen Switches ist noch nichts eingetragen. Das ist nur ein Angebot und zählt nicht als
        Abweichung.
      </p>
      <ul className="vlan-offers">
        {shown.map((entry) => (
          <li key={entry.id} className="panel vlan-offer">
            <div>
              <Link to={devicePath(entry.id)}>{entry.name}</Link>
              <p className="small">
                Gelesen: {portCount(entry.offer)} mit VLANs.
                {entry.offer_blocked > 0 &&
                  (entry.missing.length > 0
                    ? ` ${entry.offer_blocked === entry.offer ? "Dafür" : `Für ${entry.offer_blocked} davon`} fehlt noch VLAN ${entry.missing.join(", ")}.`
                    : ` ${entry.offer_blocked} davon lassen sich nicht zuordnen: Bau den Switch zuerst an seinem Standort ein.`)}
              </p>
            </div>
            <div className="actions">
              {entry.missing.length > 0 && canCreate && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() =>
                    onMissing({ numbers: entry.missing, site: entry.site?.id ?? null })
                  }
                >
                  {entry.missing.length === 1 ? "VLAN anlegen" : "VLANs anlegen"}
                </button>
              )}
              {entry.can_edit && entry.offer > entry.offer_blocked && (
                <button
                  type="button"
                  className="button button-secondary"
                  aria-label={`Alle übernehmen: ${entry.name}`}
                  disabled={busy}
                  onClick={() => onTake(entry)}
                >
                  Alle übernehmen
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {rows.length > shown.length && (
        <button type="button" className="button button-ghost" onClick={() => setAll(true)}>
          Weitere {rows.length - shown.length} anzeigen
        </button>
      )}
    </section>
  );
}

// --- Switches und ihre Quellen --------------------------------------------------------------

/** Woher die VLANs jedes Switches kommen, was dazu noch fehlt und wo etwas passen könnte. */
function Sources({
  rows,
  busy,
  onChoose,
  onConfirm,
}: {
  rows: SwitchVlans[];
  busy: boolean;
  onChoose: (entry: SwitchVlans) => void;
  onConfirm: (entry: SwitchVlans) => void;
}) {
  const open = rows.filter((entry) => !entry.source && !entry.declined);
  const [picked, setPicked] = useState<Shown | null>(null);
  const shown = picked ?? (open.length > 0 ? "offen" : "alle");
  const list = shown === "offen" ? open : rows;
  const more = useShowMore(STEP, shown);
  const canLink = list.some((entry) => entry.can_link);
  return (
    <section aria-labelledby="vlan-quellen">
      <div className="list-head">
        <h2 id="vlan-quellen">
          Switches <InfoTip term="racks.vlan-quelle" />
        </h2>
        <Segmented<Shown>
          compact
          label="Switches anzeigen"
          value={shown}
          options={[
            { value: "offen", label: `Noch nicht verknüpft (${open.length})` },
            { value: "alle", label: `Alle (${rows.length})` },
          ]}
          onChange={setPicked}
        />
      </div>
      {list.length === 0 && <p className="panel panel-empty">Alle Switches sind verknüpft.</p>}
      {list.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label="Switches"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Switches und woher ihre VLANs kommen</caption>
            <thead>
              <tr>
                <th scope="col">Switch</th>
                <th scope="col">VLANs gelesen aus</th>
                <th scope="col">Stand</th>
                {canLink && <th scope="col">Aktionen</th>}
              </tr>
            </thead>
            <tbody>
              {list.slice(0, more.limit).map((entry) => (
                <SourceRow
                  key={entry.id}
                  entry={entry}
                  busy={busy}
                  actions={canLink}
                  onChoose={() => onChoose(entry)}
                  onConfirm={() => onConfirm(entry)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore
        shown={Math.min(more.limit, list.length)}
        total={list.length}
        onMore={more.more}
        onAll={more.all}
      />
    </section>
  );
}

function SourceRow({
  entry,
  busy,
  actions,
  onChoose,
  onConfirm,
}: {
  entry: SwitchVlans;
  busy: boolean;
  actions: boolean;
  onChoose: () => void;
  onConfirm: () => void;
}) {
  const { source, suggestion } = entry;
  const linked = Boolean(source) || entry.declined;
  return (
    <tr {...rowLink({ onOpen: () => navigate(devicePath(entry.id)) })}>
      <th scope="row">
        <Link to={devicePath(entry.id)} className="dns-wrap">
          {entry.name}
        </Link>
        <div className="cell-sub">
          {[entry.place || "nicht eingebaut", entry.stack?.name].filter(Boolean).join(" · ")}
        </div>
      </th>
      <td data-label="Gelesen aus" className="dns-wrap">
        {!linked && suggestion ? (
          <>
            Könnte passen: {sourceText(suggestion)}
            <span className="cell-sub">{suggestion.reason}</span>
          </>
        ) : (
          <SourceStatus entry={entry} />
        )}
      </td>
      <td data-label="Stand">
        {source ? (
          <>
            <span className={source.state === "aktuell" ? "pill pill-ok" : "pill pill-todo"}>
              {STATE_NAMES[source.state]}
            </span>
            {entry.loose.length > 0 && (
              <span className="cell-sub">{portCount(entry.loose.length)} nicht zugeordnet</span>
            )}
          </>
        ) : (
          <span className="budget-muted">–</span>
        )}
      </td>
      {actions && (
        <td data-label="Aktionen">
          {entry.can_link && (
            <div className="row-actions">
              {!linked && suggestion && (
                <button
                  type="button"
                  className="button button-secondary button-dense"
                  aria-label={`Passt: ${entry.name} mit ${suggestion.name} verknüpfen`}
                  disabled={busy}
                  onClick={onConfirm}
                >
                  Passt
                </button>
              )}
              <button
                type="button"
                className="button button-secondary button-dense"
                aria-label={`${linked ? "Quelle ändern" : "Quelle wählen"}: ${entry.name}`}
                onClick={onChoose}
              >
                {linked ? "Quelle ändern" : "Quelle wählen"}
              </button>
            </div>
          )}
        </td>
      )}
    </tr>
  );
}

// --- Seite ----------------------------------------------------------------------------------

/** IT-Bestand › Netz › VLANs › Abgleich: eingetragene VLANs gegen die, die Switches melden.
 *  Bleibt trotz der Länge zusammen: Alle Teile teilen Auswahl, Filter und Rückmeldung. */
export function VlanCheckPage() {
  const [data, setData] = useState<VlanCheck | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState(
    () => new URLSearchParams(window.location.search).get("suche") ?? "",
  );
  const [filter, setFilter] = useState<Filter>(startFilter);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [missing, setMissing] = useState<Missing | null>(null);
  const [choosing, setChoosing] = useState<SwitchVlans | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-vlan-abgleich-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "anschluss", up: true },
    group: "switch",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchVlanCheck().then(
      (result) => {
        if (active) {
          setData(result);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Der Abgleich konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [round]);
  const reload = () => setRound((current) => current + 1);
  const done = (value: string) => {
    setMessage({ kind: "status", text: value });
    reload();
  };
  const fail = (value: string) => setMessage({ kind: "alert", text: value });

  const needle = text(search.trim());
  const has = (values: (string | undefined)[]) =>
    needle === "" || values.some((value) => value && text(value).includes(needle));
  const all = data?.deviations ?? [];
  const found = all.filter((row) =>
    has([
      `${row.device}, Anschluss ${row.port}`,
      row.read_port,
      sideText(row.entered),
      sideText(row.found),
      row.kept?.reason,
    ]),
  );
  const shown = found
    .filter(matches[filter])
    .sort(compareStable(COMPARE[sortGroup.sort.key], sortGroup.sort.up, byPort));
  if (sortGroup.group === "switch") {
    shown.sort(
      (left, right) => natural(left.device, right.device) || left.device_id - right.device_id,
    );
  }
  const more = useShowMore(STEP, `${needle}|${filter}|${sortGroup.sort.key}|${sortGroup.group}`);
  const visible = shown.slice(0, more.limit);
  const groups = groupedBy(
    visible,
    sortGroup.group === "keine" ? null : (row) => String(row.device_id),
  );
  const switchRows = (data?.switches ?? [])
    .filter((entry) =>
      has([entry.name, entry.place, entry.stack?.name, entry.source?.name, entry.suggestion?.name]),
    )
    .sort((left, right) => natural(left.name, right.name));
  const switchOf = (row: Deviation) => data?.switches.find((entry) => entry.id === row.device_id);

  const editable = (rows: Deviation[]) => rows.filter((row) => row.can_edit).map((row) => row.id);
  const selection = useSelection(editable(visible), editable(shown));
  const values = new Map(all.map((row) => [row.id, row.value]));
  const bodyOf = (action: DecideAction, grund = ""): DecideBulk => ({
    ids: selection.ids,
    values: selection.ids.map((id) => values.get(id) ?? ""),
    action,
    reason: grund,
  });
  const exportRows = (ids: number[] | null) =>
    void exportVlanCheck(ids).catch((problem: unknown) =>
      fail(errorText(problem, "Der Excel-Export ist fehlgeschlagen.")),
    );
  const bulkActions = {
    preview: previewVlanDecision,
    apply: applyVlanDecision,
    noun: portCount,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      setLeaving(false);
      setReason("");
      reload();
    },
    failText: "Das ließ sich nicht speichern.",
  };
  const bulk = useBulkRun<DecideBulk>({ ...bulkActions, onExport: exportRows, ask });
  const review = useReviewSelection(shown, (row) => String(row.id));

  const takeAll = (entry: SwitchVlans) => {
    const count = entry.offer - entry.offer_blocked;
    ask(
      {
        title: `Gelesene VLANs von ${entry.name} übernehmen?`,
        text: `${portCount(count)} ${count === 1 ? "bekommt" : "bekommen"} die VLANs, die der Switch meldet. Eingetragen wird nur in der Werkbank, am Switch ändert sich nichts.`,
        action: `${portCount(count)} übernehmen`,
      },
      () => {
        setBusy(true);
        return takeSwitchVlans(entry.id)
          .then(
            (result) => done(`${entry.name}: ${portCount(result.count)} übernommen.`),
            (problem: unknown) => fail(errorText(problem, "Das ließ sich nicht übernehmen.")),
          )
          .finally(() => setBusy(false));
      },
    );
  };
  const confirmSource = (entry: SwitchVlans) => {
    if (!entry.suggestion) {
      return;
    }
    setBusy(true);
    saveVlanSource(entry.id, "quelle", entry.suggestion.reading_id)
      .then(
        () => done(`${entry.name} ist verknüpft.`),
        (problem: unknown) => fail(errorText(problem, "Das ließ sich nicht verknüpfen.")),
      )
      .finally(() => setBusy(false));
  };

  const head = (
    <>
      <BackLink to={NETZ_VLANS_PATH}>VLANs</BackLink>
      <header className="page-head">
        <p className="module-label">IT-Bestand · Netz</p>
        <h1>VLAN-Abgleich</h1>
        <p className="page-sub">
          Eingetragen ist, was in der Werkbank steht, gelesen, was der Switch meldet. Von allein
          ändert sich nichts. <InfoTip term="racks.vlan-abgleich" />
        </p>
      </header>
    </>
  );
  const page = (body: ReactNode) => (
    <div className="page page-wide">
      {head}
      {body}
    </div>
  );
  if (failed) {
    return page(
      <p role="alert" className="hint-box hint-bad">
        {failed}
      </p>,
    );
  }
  if (!data) {
    return page(<p role="status">Wird geladen …</p>);
  }
  if (!data.has_readings) {
    return page(
      <div className="panel panel-empty">
        <p>
          Noch hat kein Switch VLANs gemeldet. Gelesen wird über {KIND_NAMES.zabbix} oder{" "}
          {KIND_NAMES.fortigate}, sobald dort die Voraussetzungen stimmen; sie stehen im Handbuch.
          VLANs kannst du auch ohne Abgleich pflegen.
        </p>
      </div>,
    );
  }
  const pick = (row: Deviation) => ({
    checked: selection.has(row.id),
    onChange: (checked: boolean) => selection.toggle(row.id, checked),
  });
  const filtered = needle !== "" || filter !== "offen";
  const total = found.filter(matches[filter]).length;
  const offers = switchRows.filter((entry) => entry.offer > 0);
  const columns = data.can_edit ? 4 : 3;

  return page(
    <>
      <FilterBar<Filter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Switch, Anschluss, VLAN …",
          onChange: setSearch,
        }}
        status={{
          label: "Abweichungen anzeigen",
          value: filter,
          onChange: setFilter,
          options: [
            { value: "offen", label: "Offen", count: all.filter(matches.offen).length },
            ...(data.can_edit && all.some((row) => !row.can_edit)
              ? [
                  {
                    value: "meine" as const,
                    label: "Pflege ich",
                    count: all.filter(matches.meine).length,
                  },
                ]
              : []),
            {
              value: "gelassen",
              label: "Bewusst so gelassen",
              count: all.filter(matches.gelassen).length,
            },
          ],
        }}
        onReset={
          filtered || sortGroup.changed
            ? () => {
                setSearch("");
                setFilter("offen");
                sortGroup.reset();
              }
            : undefined
        }
        extra={<SortGroupFields state={sortGroup} />}
      />
      {filter !== "gelassen" && (
        <Offers
          rows={offers}
          canCreate={data.can_create}
          busy={busy}
          onTake={takeAll}
          onMissing={setMissing}
        />
      )}
      <section aria-labelledby="vlan-abweichungen">
        <h2 id="vlan-abweichungen">
          {filter === "gelassen" ? "Bewusst so gelassen" : "Abweichungen"}
        </h2>
        {shown.length === 0 ? (
          <p className="panel panel-empty">
            {needle
              ? "Nichts passt zur Suche."
              : filter === "gelassen"
                ? "Es gibt keine Ausnahmen."
                : "Alles stimmt überein."}
          </p>
        ) : (
          <>
            <div className="list-head">
              <p role="status" className="small budget-muted">
                {needle
                  ? `${total} von ${deviations(all.filter(matches[filter]).length)}`
                  : deviations(total)}
              </p>
              <span className="list-head-actions">
                {editable(visible).length > 0 && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => selection.toggleVisible(!selection.allVisible)}
                  >
                    {selection.allVisible
                      ? "Auswahl der angezeigten aufheben"
                      : "Angezeigte wählen"}
                  </button>
                )}
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => exportRows(shown.map((row) => row.id))}
                >
                  Excel-Export
                </button>
              </span>
            </div>
            <div
              className="table-wrap card-wrap table-sticky table-adapt"
              tabIndex={0}
              role="region"
              aria-label="Abweichungen"
            >
              <table className="table-cards">
                <caption className="visually-hidden">Abweichungen</caption>
                <thead>
                  <tr>
                    {data.can_edit && (
                      <th scope="col" className="col-pick">
                        <input
                          type="checkbox"
                          className="check"
                          aria-label="Alle angezeigten Abweichungen auswählen"
                          checked={selection.allVisible}
                          onChange={(event) => selection.toggleVisible(event.target.checked)}
                        />
                      </th>
                    )}
                    <SortHeader state={sortGroup} sortKey="anschluss">
                      Anschluss
                    </SortHeader>
                    <th scope="col">Eingetragen</th>
                    <th scope="col">Gelesen</th>
                  </tr>
                </thead>
                {groups.map(({ key, rows }) => {
                  const open = groupsOpen.isOpen(key);
                  const [first] = rows;
                  return (
                    <tbody key={key || "alle"}>
                      {sortGroup.group === "switch" && first && (
                        <GroupHead
                          colSpan={columns}
                          title={first.device}
                          meta={deviations(
                            shown.filter((row) => row.device_id === first.device_id).length,
                          )}
                          open={open}
                          onToggle={() => groupsOpen.toggle(key)}
                        />
                      )}
                      {open &&
                        rows.map((row) => (
                          <DeviationRow
                            key={row.id}
                            row={row}
                            source={switchOf(row)?.source ?? null}
                            selected={review.key === String(row.id)}
                            pick={data.can_edit ? pick(row) : null}
                            onOpen={() => review.open(String(row.id))}
                          />
                        ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
            <ShowMore
              shown={visible.length}
              total={shown.length}
              onMore={more.more}
              onAll={more.all}
            />
          </>
        )}
      </section>
      <SelectionBar
        selection={selection}
        total={editable(shown).length}
        noun={["Abweichung", "Abweichungen"]}
      >
        {filter === "gelassen" ? (
          <button
            type="button"
            className="button button-secondary"
            disabled={bulk.busy}
            onClick={() =>
              bulk.run(bodyOf("oeffnen"), {
                title: `${deviations(selection.count)} wieder öffnen?`,
                action: "{n} wieder öffnen",
                verb: "wieder geöffnet",
              })
            }
          >
            Wieder öffnen
          </button>
        ) : (
          <>
            <button
              type="button"
              className="button button-primary"
              disabled={bulk.busy}
              onClick={() =>
                bulk.run(bodyOf("uebernehmen"), {
                  title: `Gelesene VLANs von ${portCount(selection.count)} übernehmen?`,
                  action: "{n} übernehmen",
                  verb: "übernommen",
                })
              }
            >
              Übernehmen
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setLeaving(true)}
            >
              Bewusst so lassen
            </button>
          </>
        )}
        <button
          type="button"
          className="button button-secondary"
          onClick={() => exportRows(selection.ids)}
        >
          Auswahl exportieren
        </button>
      </SelectionBar>
      <Sources rows={switchRows} busy={busy} onChoose={setChoosing} onConfirm={confirmSource} />
      {leaving && selection.count > 0 && (
        <BulkDialog<DecideBulk>
          {...bulkActions}
          title={`${deviations(selection.count)} bewusst so lassen`}
          sub="Sie sind nicht mehr offen, bis sich das Eingetragene oder das Gelesene ändert."
          dirty={reason !== ""}
          body={reason.trim() ? bodyOf("lassen", reason.trim()) : null}
          // Was sich ändert, hängt nicht am Grund: Die Vorschau steht schon vorher da
          previewBody={bodyOf("lassen", "-")}
          action="{n} so lassen"
          verb="bewusst so gelassen"
          onExport={() => exportRows(selection.ids)}
          onClose={() => {
            setLeaving(false);
            setReason("");
          }}
        >
          <Field
            label="Grund"
            required
            wide
            hint="Zum Beispiel: Die Anschlüsse werden gerade umgebaut."
          >
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </BulkDialog>
      )}
      {review.current && !missing && (
        <DeviationDialog
          key={review.current.id}
          row={review.current}
          review={review}
          source={switchOf(review.current)?.source ?? null}
          onMissing={data.can_create ? () => setMissing(missingOf(review.current)) : null}
          onDone={(value) => {
            review.advance();
            done(value);
          }}
          onError={fail}
        />
      )}
      {missing && (
        <MissingVlans
          numbers={missing.numbers}
          site={missing.site}
          onCancel={() => setMissing(null)}
          onError={(value) => {
            setMissing(null);
            fail(value);
          }}
          onDone={(count) => {
            setMissing(null);
            done(`${vlanCount(count)} ${count === 1 ? "ist" : "sind"} angelegt.`);
          }}
        />
      )}
      {choosing && (
        <SourceForm
          entry={choosing}
          onCancel={() => setChoosing(null)}
          onSaved={(value) => {
            setChoosing(null);
            done(value);
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </>,
  );

  function missingOf(row: Deviation | null): Missing | null {
    return row && { numbers: row.missing, site: switchOf(row)?.site?.id ?? null };
  }
}

function DeviationRow({
  row,
  source,
  selected,
  pick,
  onOpen,
}: {
  row: Deviation;
  source: SwitchVlans["source"];
  selected: boolean;
  /** Spalte mit Kästchen; null: Die Person pflegt hier nichts */
  pick: { checked: boolean; onChange: (checked: boolean) => void } | null;
  onOpen: () => void;
}) {
  const name = `${row.device}, Anschluss ${row.port}`;
  return (
    <tr {...rowLink({ onOpen, selected })}>
      {pick && (
        <td className="col-pick">
          {row.can_edit && (
            <input
              type="checkbox"
              className="check"
              aria-label={`${name}, auswählen`}
              checked={pick.checked}
              onChange={(event) => pick.onChange(event.target.checked)}
            />
          )}
        </td>
      )}
      <th scope="row">
        <button type="button" className="button-link link-title row-title" onClick={onOpen}>
          {name}
        </button>
        <div className="cell-sub dns-wrap">
          {[
            source && `gelesen über ${KIND_NAMES[source.kind]}`,
            row.lag && `Bündel ${row.lag}`,
            row.kept?.reason,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </th>
      <td data-label="Eingetragen">
        <Side side={row.entered} />
      </td>
      <td data-label="Gelesen">
        <Side side={row.found} />
        {row.problem && row.kept === null && <div className="cell-sub">{row.problem}</div>}
      </td>
    </tr>
  );
}
