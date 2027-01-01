import { DeptTag } from "../../components/DeptTag";
import { useEffect, useRef, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import {
  ReviewSheet,
  useReviewSelection,
  type ReviewSelection,
} from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
import {
  compareStable,
  SortGroupFields,
  SortHeader,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { ENTRY_TEMPLATES_PATH, LICENSING_POSITIONS_PATH } from "../../navigation";
import { viewParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { createWorkplace, formatDate, positionPath, today, workplaceName } from "./api";
import {
  cancelEntry,
  ENTRY_AREAS,
  ENTRY_STATES,
  exportEntries,
  fetchEntries,
  fetchEntry,
  setEntryTask,
  undoAccount,
  type Entry,
  type EntryArea,
  type EntrySummary,
  type EntryTask,
} from "./entriesApi";
import { newIssuePath, ReportedPeople, TaskLinks, WorkplaceLinks } from "./EntryLinks";
import {
  EntryAccountDialog,
  EntryChangeDialog,
  EntryCreateDialog,
  EntryTaskDialog,
  WithEntryOptions,
} from "./EntryDialogs";
import { EntryMailSection } from "./EntryMailSection";
import { SuccessionNote, TakeoverDialog } from "./EntrySuccession";
import { ProcessTickets } from "./ProcessTickets";
import { EMPTY_WORKPLACE, loadChoices, WorkplaceForm, type Choices } from "./WorkplacesPage";

type EntrySort = "tag" | "person" | "angelegt";
type EntryFilter = "offen" | "dein" | "geschlossen" | "alle";

/** Wer Eintritte anlegen, ändern und absagen darf (der Server prüft es noch einmal). */
const CREATORS = ["Bestand.Editor", "Lizenzen.Verwaltung"];

const SORTS: readonly SortOption<EntrySort>[] = [
  { key: "tag", label: "Erster Tag", up: "nächster zuerst", down: "letzter zuerst" },
  { key: "person", label: "Person", up: "A–Z", down: "Z–A" },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];
const NO_GROUPS: readonly GroupOption<"keine">[] = [{ key: "keine", label: "nicht gruppieren" }];

const FILTERS: Record<EntryFilter, { label: string; test: (row: EntrySummary) => boolean }> = {
  offen: { label: "Offen", test: (row) => row.state === "offen" },
  dein: { label: "Für dich offen", test: (row) => row.mine },
  geschlossen: { label: "Geschlossen", test: (row) => row.state !== "offen" },
  alle: { label: "Alle", test: () => true },
};
const FILTER_KEYS = Object.keys(FILTERS) as EntryFilter[];

const COMPARE: Record<EntrySort, (left: EntrySummary, right: EntrySummary) => number> = {
  tag: (left, right) => left.first_day.localeCompare(right.first_day),
  person: (left, right) => left.name.localeCompare(right.name, "de", { sensitivity: "base" }),
  angelegt: (left, right) => left.created_at.localeCompare(right.created_at),
};

const searchText = (row: EntrySummary) =>
  `${row.name} ${row.person_upn} ${row.position?.number ?? ""} ${row.position?.name ?? ""} ${row.position?.department ?? ""} ${row.succession?.replaces ?? ""}`.toLocaleLowerCase(
    "de",
  );

/** Was noch fehlt, als Schildchen je Bereich mit Zahl. */
function OpenAreas({ row }: { row: EntrySummary }) {
  if (row.state !== "offen") {
    const state = ENTRY_STATES[row.state];
    return <span className={`pill ${state.pill}`}>{state.label}</span>;
  }
  return (
    <>
      <span className="exit-parts">
        {row.areas
          .filter((part) => part.open > 0)
          .map((part) => (
            <span key={part.area} className="pill pill-todo">
              {ENTRY_AREAS[part.area]} {part.open}
            </span>
          ))}
      </span>
      {row.due > 0 && <span className="fg-sub entry-late">{row.due} fällig</span>}
    </>
  );
}

/** Die geladene Liste mit Suche, Filter und Reihenfolge. */
function useEntryList() {
  const [rows, setRows] = useState<EntrySummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useKept("suche");
  const [filter, setFilter] = useState<EntryFilter>(() => viewParam(FILTER_KEYS, "offen"));
  const sortGroup = useSortGroup<EntrySort, "keine">({
    storageKey: "werkbank-eintritte-ansicht",
    sorts: SORTS,
    groups: NO_GROUPS,
    sort: { key: "tag", up: true },
    group: "keine",
  });
  const load = () =>
    fetchEntries().then(
      (result) => {
        setRows(result.entries);
        setFailed(false);
      },
      () => setFailed(true),
    );
  useEffect(() => {
    void load();
  }, []);
  const all = rows ?? [];
  const needle = search.trim().toLocaleLowerCase("de");
  const ordered = all
    .filter((row) => FILTERS[filter].test(row) && searchText(row).includes(needle))
    .sort(
      compareStable(
        COMPARE[sortGroup.sort.key],
        sortGroup.sort.up,
        (left, right) => left.id - right.id,
      ),
    );
  return {
    loaded: rows !== null,
    failed,
    all,
    ordered,
    load,
    search,
    setSearch,
    filter,
    setFilter,
    sortGroup,
    /** Ohne Suche in der Vorgabe: dann ist wirklich nichts offen */
    plain: needle === "" && filter === "offen",
    reset:
      needle !== "" || filter !== "offen" || sortGroup.changed
        ? () => {
            setSearch("");
            setFilter("offen");
            sortGroup.reset();
          }
        : undefined,
  };
}

/** Aus einem Ticket geöffnet: gleich mit dem Fenster zum Anlegen beginnen. */
const ticketStart = () => new URLSearchParams(window.location.search).get("neu") === "1";

/** IT-Bestand › Eintritte: wer neu anfängt und was die IT bis dahin noch zu tun hat. */
export function StaffEntriesPage({ roles }: { roles: readonly string[] }) {
  const table = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(table, "eintritte");
  const list = useEntryList();
  const { all, ordered } = list;
  const canCreate = CREATORS.some((role) => roles.includes(role));
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  // Aus einem Ticket (`?neu=1&ticket=…`) oder aus der Personalliste mit ihrer Stelle
  const [creating, setCreating] = useState(() => canCreate && ticketStart());
  const [startAt, setStartAt] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  // Ein Verweis aus der Glocke zeigt den Eintritt auch, wenn der Filter ihn gerade ausblendet
  const review = useReviewSelection(ordered, (row) => String(row.id));
  const linked = review.current ?? all.find((row) => String(row.id) === review.key) ?? null;
  const fail = (text: string) => setMessage({ kind: "alert", text });
  const stopCreating = () => {
    setCreating(false);
    setStartAt(null);
    replaceParams({ neu: "", ticket: "" });
  };

  return (
    <div className="page page-wide fg-page">
      <header className="page-head project-head">
        <div>
          <h1>
            Eintritte <InfoTip term="bestand.eintritt" />
          </h1>
          <p className="page-sub">
            Wer neu anfängt und was die IT bis zum ersten Tag noch zu tun hat. Jeder Bereich
            erledigt seinen Teil.
          </p>
        </div>
        <div className="actions">
          {canCreate && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => setCreating(true)}
            >
              Eintritt anlegen
            </button>
          )}
          {roles.includes("Bestand.Editor") && (
            <Link to={ENTRY_TEMPLATES_PATH} className="button button-secondary">
              Vorlagen
            </Link>
          )}
        </div>
      </header>
      {list.failed && (
        <p role="alert" className="panel panel-empty">
          Die Eintritte konnten nicht geladen werden.
        </p>
      )}
      {!list.failed && !list.loaded && <Loading page />}
      {canCreate && (
        <ReportedPeople
          key={version}
          onStart={(positionId) => {
            setStartAt(positionId);
            setCreating(true);
          }}
          onFail={fail}
        />
      )}
      {list.loaded && all.length === 0 && (
        <p className="panel panel-empty">Bisher gibt es keinen Eintritt.</p>
      )}
      {all.length > 0 && (
        <FilterBar<EntryFilter>
          search={{
            label: "Suchen",
            value: list.search,
            placeholder: "Name, Anmeldename oder Stelle",
            onChange: list.setSearch,
          }}
          status={{
            label: "Stand",
            value: list.filter,
            onChange: list.setFilter,
            options: FILTER_KEYS.map((value) => ({
              value,
              label: FILTERS[value].label,
              count: all.filter(FILTERS[value].test).length,
            })),
          }}
          onReset={list.reset}
          extra={<SortGroupFields state={list.sortGroup} />}
        />
      )}
      {all.length > 0 && ordered.length === 0 && (
        <p className="empty">
          {list.plain ? "Kein Eintritt ist offen." : "Kein Eintritt passt zu Suche und Filter."}
        </p>
      )}
      {ordered.length > 0 && (
        <>
          <div className="list-head">
            <p className="small fg-count" role="status">
              {ordered.length} von {all.length} {all.length === 1 ? "Eintritt" : "Eintritten"}
            </p>
            <div className="actions">
              <button
                type="button"
                className="button button-secondary button-dense"
                onClick={() =>
                  exportEntries(ordered.map((row) => row.id)).catch((problem: unknown) =>
                    fail(errorText(problem, "Der Excel-Export ist fehlgeschlagen.")),
                  )
                }
              >
                Excel-Export
              </button>
              <ColumnResetButton state={columns} />
            </div>
          </div>
          <div
            className="table-wrap card-wrap table-sticky table-dept"
            role="region"
            aria-label="Liste der Eintritte"
            tabIndex={0}
          >
            <table ref={table} className="table-cards fg-table" aria-label="Eintritte">
              <thead>
                <tr>
                  <SortHeader state={list.sortGroup} sortKey="person">
                    Person
                  </SortHeader>
                  <SortHeader state={list.sortGroup} sortKey="tag">
                    Erster Tag
                  </SortHeader>
                  <th scope="col">Stelle</th>
                  <th scope="col">Abteilung</th>
                  <th scope="col">Noch offen</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map((row) => (
                  <EntryRow key={row.id} row={row} onOpen={() => review.open(String(row.id))} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {creating && (
        <WithEntryOptions
          onFail={(text) => {
            stopCreating();
            fail(text);
          }}
        >
          {(options) => (
            <EntryCreateDialog
              options={options}
              open={all.filter(FILTERS.offen.test)}
              positionId={startAt}
              onClose={stopCreating}
              onSaved={(entry) => {
                stopCreating();
                setVersion((value) => value + 1);
                setMessage({
                  kind: "status",
                  text: "Eintritt angelegt. Die Bereiche sehen ihre Aufgaben jetzt.",
                });
                void list.load().then(() => review.open(String(entry.id)));
              }}
            />
          )}
        </WithEntryOptions>
      )}
      {linked && (
        <EntrySheet
          key={linked.id}
          row={linked}
          roles={roles}
          review={review}
          onChanged={(text) => {
            setMessage({ kind: "status", text });
            void list.load();
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function EntryRow({ row, onOpen }: { row: EntrySummary; onOpen: () => void }) {
  return (
    <tr {...rowLink({ onOpen })}>
      <th scope="row">
        <button type="button" className="button-link link-title row-title" onClick={onOpen}>
          {row.name}
        </button>
        <span className="fg-sub">{row.person_upn || "noch kein Konto"}</span>
      </th>
      <td data-label="Erster Tag" className="nowrap">
        {formatDate(row.first_day)}
      </td>
      <td data-label="Stelle">
        {row.position ? (
          <>
            {row.position.number} {row.position.name}
            {row.succession && (
              <span className="fg-sub">
                Nachfolge für{" "}
                <PersonName
                  oid={row.succession.replaces_oid}
                  name={row.succession.replaces}
                  link={false}
                />
              </span>
            )}
          </>
        ) : (
          "–"
        )}
      </td>
      <td data-label="Abteilung">
        {row.position ? (
          <DeptTag department={row.position.department_ref} none="ohne Abteilung" />
        ) : (
          "–"
        )}
      </td>
      <td data-label="Noch offen">
        <OpenAreas row={row} />
      </td>
    </tr>
  );
}

type Run = (action: () => Promise<Entry>, text: string, failed?: string) => Promise<void>;
type SheetDialog = "angaben" | "aufgabe" | "konto" | "uebergabe" | null;

/** Lädt einen Eintritt und führt Schritte daran aus; jede Antwort ist der neue Stand. */
function useEntry(id: number, onChanged: (text: string) => void) {
  const [data, setData] = useState<Entry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetchEntry(id).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setError(errorText(problem, "Der Eintritt konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [id]);
  const saved = (entry: Entry, text: string) => {
    setError(null);
    setData(entry);
    onChanged(
      entry.state === "abgeschlossen" && data?.state === "offen"
        ? "Alles erledigt, der Eintritt ist abgeschlossen."
        : text,
    );
  };
  const run: Run = (action, text, failed) => {
    setBusy(true);
    setError(null);
    return action()
      .then(
        (entry) => saved(entry, text),
        (problem: unknown) => {
          const reason = errorText(problem, "Das hat nicht geklappt.");
          setError(failed ? `${failed} ${reason}` : reason);
          // Vielleicht hat inzwischen jemand anderes etwas geändert
          return fetchEntry(id).then(setData, () => undefined);
        },
      )
      .finally(() => setBusy(false));
  };
  return { data, error, busy, run, saved, setError };
}

function summaryText(row: EntrySummary): string {
  const open = row.areas.reduce((sum, part) => sum + part.open, 0);
  const total = row.areas.reduce((sum, part) => sum + part.total, 0);
  const day = `Erster Tag: ${formatDate(row.first_day)}.`;
  if (row.state === "abgesagt") {
    return `${day} Abgesagt, die offenen Aufgaben sind entfallen.`;
  }
  return open > 0
    ? `${day} ${total - open} von ${total} Aufgaben erledigt.`
    : `${day} Alles erledigt.`;
}

/** Ein Eintritt: Angaben, je Bereich die Aufgaben, Verlauf. */
function EntrySheet({
  row,
  roles,
  review,
  onChanged,
}: {
  row: EntrySummary;
  roles: readonly string[];
  review: ReviewSelection<EntrySummary>;
  onChanged: (text: string) => void;
}) {
  const { data, error, busy, run, saved, setError } = useEntry(row.id, onChanged);
  const [dialog, setDialog] = useState<SheetDialog>(null);
  // Aufgabe „Arbeitsplatz einrichten“, für die gerade einer angelegt wird
  const [placing, setPlacing] = useState<{ task: EntryTask; choices: Choices } | null>(null);
  const shown = data ?? row;
  const done = (text: string) => (entry: Entry) => {
    setDialog(null);
    saved(entry, text);
  };
  const close = () => setDialog(null);
  return (
    <>
      <ReviewSheet
        label={`Eintritt: ${shown.name}`}
        badges={
          <span className={`pill ${ENTRY_STATES[shown.state].pill}`}>
            {ENTRY_STATES[shown.state].label}
          </span>
        }
        title={<PersonName oid={shown.person_oid} name={shown.name} />}
        summary={summaryText(shown)}
        position={review.position}
        total={review.total}
        onPrev={review.prev}
        onNext={review.next}
        onClose={review.close}
        history={data && <EntryHistory entry={data} />}
      >
        <div aria-busy={busy} className="exit-sections">
          {error && (
            <p role="alert" className="hint-box hint-bad">
              {error}
            </p>
          )}
          {!data && !error && <Loading />}
          {data && <EntryFacts entry={data} roles={roles} />}
          {data?.state === "offen" && data.account_inactive && (
            <p className="hint-box hint-warn">
              Das Konto ist in Entra deaktiviert oder gelöscht. Kommt die Person doch nicht, sag den
              Eintritt ab.
            </p>
          )}
          {data?.can_decide && (
            <DecideActions entry={data} busy={busy} run={run} onDialog={setDialog} />
          )}
          {data?.areas.map((part) => (
            <AreaSection
              key={part.area}
              area={part.area}
              open={part.open}
              entry={data}
              roles={roles}
              busy={busy}
              run={run}
              onAccount={() => setDialog("konto")}
              onTakeover={() => setDialog("uebergabe")}
              onWorkplace={(task) => {
                setError(null);
                loadChoices().then(
                  (choices) => setPlacing({ task, choices }),
                  (problem: unknown) =>
                    setError(errorText(problem, "Die Auswahllisten konnten nicht geladen werden.")),
                );
              }}
            />
          ))}
          {data?.mail && <EntryMailSection entry={data} mail={data.mail} busy={busy} run={run} />}
          {data && roles.some((role) => role.startsWith("Bestand.")) && (
            <ProcessTickets
              kind="eintritt"
              id={data.id}
              number={data.number}
              mail=""
              canEdit={roles.includes("Bestand.Editor")}
              version={data.state === "offen" ? 0 : 1}
            />
          )}
        </div>
      </ReviewSheet>
      {data?.position && placing && (
        <WorkplaceForm
          title="Arbeitsplatz anlegen"
          sub={`Für den Eintritt von ${data.name}. Die Stelle ist schon gewählt, die Aufgabe ist danach erledigt.`}
          choices={placing.choices}
          initial={{ ...EMPTY_WORKPLACE, position_ids: [data.position.id] }}
          creating
          single
          save={createWorkplace}
          onSaved={(place) => {
            setPlacing(null);
            const name = `Arbeitsplatz ${workplaceName(place)}`;
            if (!place.positions.some((entry) => entry.id === data.position?.id)) {
              // In der Maske wurde die Stelle wieder herausgenommen
              void run(
                () => fetchEntry(data.id),
                `${name} ist angelegt, gehört aber nicht zur Stelle. Die Aufgabe bleibt offen.`,
              );
              return;
            }
            void run(
              () => setEntryTask(data.id, placing.task.id, "done"),
              `${name} ist angelegt, die Aufgabe ist erledigt.`,
              `${name} ist angelegt, die Aufgabe ließ sich aber nicht abhaken.`,
            );
          }}
          onCancel={() => setPlacing(null)}
        />
      )}
      {data && dialog === "angaben" && (
        <WithEntryOptions
          onFail={(text) => {
            close();
            setError(text);
          }}
        >
          {(options) => (
            <EntryChangeDialog
              entry={data}
              options={options}
              onClose={close}
              onSaved={done("Geändert. Offene Fristen richten sich nach dem ersten Tag.")}
            />
          )}
        </WithEntryOptions>
      )}
      {data && dialog === "aufgabe" && (
        <EntryTaskDialog entry={data} onClose={close} onSaved={done("Aufgabe ergänzt.")} />
      )}
      {data && dialog === "uebergabe" && (
        <TakeoverDialog entry={data} onClose={close} onSaved={done("Die Stelle ist übergeben.")} />
      )}
      {data && dialog === "konto" && (
        <EntryAccountDialog
          entry={data}
          onClose={close}
          onSaved={done("Konto übernommen. Was darauf gewartet hat, lässt sich jetzt erledigen.")}
        />
      )}
    </>
  );
}

function EntryFacts({ entry, roles }: { entry: Entry; roles: readonly string[] }) {
  const position = entry.position;
  const inventory = roles.some((role) => role.startsWith("Bestand."));
  const seesLicenses = roles.some((role) => role.startsWith("Lizenzen."));
  const license = seesLicenses && position?.license_id;
  const label = position
    ? `${position.number} ${position.name}`
    : inventory || seesLicenses
      ? "gelöscht"
      : "sehen nur IT-Bestand und Lizenzverwaltung";
  const target =
    position && inventory
      ? positionPath(position.id)
      : license
        ? `${LICENSING_POSITIONS_PATH}?auswahl=${license}`
        : null;
  return (
    <dl className="facts entry-facts">
      <div>
        <dt>Stelle</dt>
        <dd>
          {target ? <Link to={target}>{label}</Link> : label}
          {position?.department_ref && (
            <>
              {" "}
              <DeptTag department={position.department_ref} small />
            </>
          )}
          {entry.succession && (
            <SuccessionNote firstDay={entry.first_day} succession={entry.succession} />
          )}
          {position && entry.state === "offen" && !entry.person_oid && !entry.succession && (
            <span className="fg-sub">Bis das Konto da ist, steht dort nur der Name.</span>
          )}
        </dd>
      </div>
      <div>
        <dt>Konto</dt>
        <dd>{entry.person_upn || "noch keins"}</dd>
      </div>
      <div>
        <dt>Führungskraft</dt>
        <dd>
          {entry.lead_name ? <PersonName oid={entry.lead_oid} name={entry.lead_name} /> : "–"}
        </dd>
      </div>
      <div>
        <dt>Vorlage</dt>
        <dd>{entry.template_name}</dd>
      </div>
    </dl>
  );
}

/** Was beim Absagen mit Stelle, Geräten und Konto passiert. */
function cancelText(entry: Entry): string {
  if (entry.succession && !entry.succession.taken_over) {
    return [
      "Offene Aufgaben und die Nachfolge entfallen, die Stelle behält, wer jetzt dort steht.",
      entry.issues.some((issue) => issue.state !== "uebergeben") &&
        "Die angelegte Ausgabe brichst du vorher unter „Ausgabe“ ab.",
      entry.person_oid &&
        "Deaktivierst du das Konto in Entra, entsteht ein Austritt, der auch schon ausgegebene Geräte zurückholt.",
    ]
      .filter(Boolean)
      .join(" ");
  }
  return entry.issues.some((issue) => issue.state !== "uebergeben")
    ? "Offene Aufgaben entfallen. Die angelegte Ausgabe bleibt bestehen: Brich sie unter „Ausgabe“ ab. Die Person bleibt an der Stelle, bis du ihr Konto in Entra deaktivierst: Dann entsteht ein Austritt."
    : entry.person_oid
      ? "Offene Aufgaben entfallen. Die Person bleibt an der Stelle, bis du ihr Konto in Entra deaktivierst: Dann entsteht ein Austritt, über den Stelle, Geräte und Lizenz frei werden."
      : "Offene Aufgaben entfallen, und die Stelle ist wieder frei. Das lässt sich nicht zurücknehmen.";
}

function DecideActions({
  entry,
  busy,
  run,
  onDialog,
}: {
  entry: Entry;
  busy: boolean;
  run: Run;
  onDialog: (dialog: SheetDialog) => void;
}) {
  return (
    <div className="actions">
      <button
        type="button"
        className="button button-secondary"
        disabled={busy}
        onClick={() => onDialog("angaben")}
      >
        Angaben ändern
      </button>
      <button
        type="button"
        className="button button-secondary"
        disabled={busy}
        onClick={() => onDialog("aufgabe")}
      >
        Aufgabe ergänzen
      </button>
      <ConfirmButton
        className="button button-secondary button-danger"
        disabled={busy}
        confirm={{
          title: "Eintritt absagen?",
          text: cancelText(entry),
          action: "Absagen",
          danger: true,
        }}
        onConfirm={() => run(() => cancelEntry(entry.id), "Eintritt abgesagt.")}
      >
        Eintritt absagen
      </ConfirmButton>
    </div>
  );
}

function AreaSection({
  area,
  open,
  entry,
  roles,
  busy,
  run,
  onAccount,
  onTakeover,
  onWorkplace,
}: {
  area: EntryArea;
  open: number;
  entry: Entry;
  roles: readonly string[];
  busy: boolean;
  run: Run;
  onAccount: () => void;
  onTakeover: () => void;
  onWorkplace: (task: EntryTask) => void;
}) {
  const id = `eintritt-${area}`;
  const tasks = entry.tasks.filter((task) => task.area === area);
  return (
    <section className="exit-part" aria-labelledby={id}>
      <div className="exit-part-head">
        <h3 id={id}>{ENTRY_AREAS[area]}</h3>
        {entry.state !== "abgesagt" && (
          <span className={`pill ${open > 0 ? "pill-todo" : "pill-ok"}`}>
            {open > 0 ? `${open} offen` : "erledigt"}
          </span>
        )}
      </div>
      {tasks.length > 0 ? (
        <ul className="exit-list">
          {tasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              entry={entry}
              roles={roles}
              busy={busy}
              run={run}
              onAccount={onAccount}
              onTakeover={onTakeover}
              onWorkplace={onWorkplace}
            />
          ))}
        </ul>
      ) : (
        open > 0 && (
          <p className="small">Einzelheiten sieht nur, wer in diesem Bereich lesen darf.</p>
        )
      )}
    </section>
  );
}

function DueText({ due }: { due: string }) {
  const now = today();
  return due > now ? (
    <span className="small">bis {formatDate(due)}</span>
  ) : (
    <span className="small entry-late">
      {due === now ? "heute fällig" : `überfällig seit ${formatDate(due)}`}
    </span>
  );
}

/** Wo eine Aufgabe außerhalb dieser Seite erledigt wird. */
const TASK_NOTES: Partial<Record<EntryTask["kind"], string>> = {
  konto: "Du legst es in Entra an. Danach suchst du es hier und bestätigst die Person.",
  lizenz:
    "Nimm die Person in Entra in die Gruppe des geplanten Pakets auf. Die Werkbank hakt das nach dem nächsten Abgleich ab.",
  wechsel:
    "Bis dahin steht dort die bisherige Person. Beim Übergeben entscheidest du über die Geräte der bisherigen Person.",
  geraete: "Die Werkbank hakt das ab, sobald die Geräte übergeben sind.",
};

function TaskRow({
  task,
  entry,
  roles,
  busy,
  run,
  onAccount,
  onTakeover,
  onWorkplace,
}: {
  task: EntryTask;
  entry: Entry;
  roles: readonly string[];
  busy: boolean;
  run: Run;
  onAccount: () => void;
  onTakeover: () => void;
  onWorkplace: (task: EntryTask) => void;
}) {
  const isDone = task.done_at !== null;
  const issuePath = newIssuePath(task, entry, roles);
  const active = entry.state === "offen";
  const act = (action: "done" | "reopen" | "drop" | "assign", text: string) =>
    run(() => setEntryTask(entry.id, task.id, action), text);
  return (
    <li>
      <div className="exit-device">
        <strong>{task.title}</strong>
        {isDone ? (
          <span className="pill pill-ok">erledigt</span>
        ) : (
          active && <DueText due={task.due} />
        )}
      </div>
      {isDone && task.done_at ? (
        <p className="small">
          {task.done_by ? (
            <PersonName oid={task.done_by_oid} name={task.done_by} />
          ) : (
            "Von der Werkbank erledigt"
          )}
          {" · "}
          {formatDateTime(task.done_at)}
        </p>
      ) : (
        active && (
          <TaskNote
            text={task.waiting ? "Wartet auf das Konto in Entra." : TASK_NOTES[task.kind]}
          />
        )
      )}
      {active && !isDone && <TaskLinks task={task} entry={entry} />}
      <WorkplaceLinks task={task} />
      <div className="actions">
        {task.kind === "konto" && !isDone && entry.can_account && active && (
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={onAccount}
          >
            Konto suchen
          </button>
        )}
        {task.kind === "konto" && isDone && entry.can_account && entry.person_oid && (
          <ConfirmButton
            className="button button-secondary"
            disabled={busy}
            confirm={{
              title: "Konto wieder lösen?",
              text: "Nur, wenn es das falsche Konto war. Steht es schon an der Stelle, bleibt dort nur der Name, und alle Aufgaben, die am Konto hängen, sind wieder offen. In Entra ändert sich nichts: Lizenz und Zugänge des falschen Kontos nimmst du dort selbst zurück.",
              action: "Lösen",
            }}
            onConfirm={() => run(() => undoAccount(entry.id), "Das Konto ist wieder gelöst.")}
          >
            Falsches Konto
          </ConfirmButton>
        )}
        {task.can_take_over && active && (
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={onTakeover}
          >
            Stelle übergeben
          </button>
        )}
        {task.can_add_workplace && active && (
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => onWorkplace(task)}
          >
            Arbeitsplatz anlegen
          </button>
        )}
        {issuePath && active && (
          <Link to={issuePath} className="button button-primary">
            Ausgabe anlegen
          </Link>
        )}
        {task.can_assign && active && (
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            aria-label={`Auf die Nutzerliste setzen: ${task.title}`}
            onClick={() => void act("assign", "Die Person steht jetzt auf der Nutzerliste.")}
          >
            Auf die Nutzerliste setzen
          </button>
        )}
        {task.can_finish && active && (
          <button
            type="button"
            className={
              task.can_assign || task.can_add_workplace || issuePath
                ? "button button-secondary"
                : "button button-primary"
            }
            disabled={busy}
            aria-label={`Erledigt: ${task.title}`}
            onClick={() => void act("done", "Erledigt.")}
          >
            Erledigt
          </button>
        )}
        {task.can_reopen && (
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            aria-label={`Wieder öffnen: ${task.title}`}
            onClick={() => void act("reopen", "Die Aufgabe ist wieder offen.")}
          >
            Wieder öffnen
          </button>
        )}
        {task.can_drop && active && (
          <ConfirmButton
            className="button button-secondary"
            disabled={busy}
            aria-label={`Entfällt: ${task.title}`}
            confirm={{
              title: "Aufgabe entfällt?",
              text: `„${task.title}“ ist bei ${entry.name} nicht nötig. Die Vorlage ändert sich nicht.`,
              action: "Entfällt",
            }}
            onConfirm={() => act("drop", "Die Aufgabe entfällt.")}
          >
            Entfällt
          </ConfirmButton>
        )}
      </div>
    </li>
  );
}

function TaskNote({ text }: { text?: string }) {
  return text ? <p className="small">{text}</p> : null;
}

function EntryHistory({ entry }: { entry: Entry }) {
  return (
    <ul className="exit-list">
      {entry.events.map((event, index) => (
        <li key={`${event.at}-${index}`}>
          {event.text}
          <span className="fg-sub">
            {event.user_name ? (
              <PersonName oid={event.user_oid} name={event.user_name} />
            ) : (
              "Werkbank"
            )}
            {" · "}
            {formatDateTime(event.at)}
          </span>
        </li>
      ))}
    </ul>
  );
}
