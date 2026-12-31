import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../../api";
import { SelectionBar, useSelection } from "../../../components/Bulk";
import { BulkDialog } from "../../../components/BulkDialog";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { ChoiceCards, Field } from "../../../components/Field";
import { FilterBar } from "../../../components/FilterBar";
import { Loading } from "../../../components/Loading";
import { PersonName } from "../../../components/PersonName";
import { useReviewSelection } from "../../../components/ReviewSheet";
import { rowLink } from "../../../components/rowLink";
import { ShowMore, useShowMore } from "../../../components/ShowMore";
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
import { useSearchParam } from "../../../router";
import { today } from "../../inventory/api";
import { RulesHead, RulesNotConfigured } from "./FortigateRulesPage";
import { replaceParams } from "./params";
import { dayText, MONTHS, RuleEntryDialog, StatusPill } from "./RuleEntryDialog";
import {
  applyRulesBulk,
  exportRules,
  fetchRulePeople,
  fetchRules,
  previewRulesBulk,
  type KeepMonths,
  type RuleEntry,
  type RuleOverview,
  type RulePerson,
  type RulesBulk,
} from "./rulesApi";

/* IT-Monitoring › FortiGate › Regelwerk › Offene Punkte: eine Zeile je Policy. */

type Stand = "jetzt" | "altbestand" | "alle" | "gelassen";
type Sort = "frist" | "seit" | "policy" | "geraet" | "gruppe" | "punkte" | "zustaendig";
type Group = "keine" | "geraet" | "gruppe" | "zustaendig";

const SORTS: SortOption<Sort>[] = [
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "policy", label: "Policy", up: "A bis Z", down: "Z bis A" },
  { key: "geraet", label: "Gerät", up: "A bis Z", down: "Z bis A" },
  { key: "gruppe", label: "Gruppe", up: "A bis Z", down: "Z bis A" },
  { key: "punkte", label: "Offene Punkte", up: "wenigste zuerst", down: "meiste zuerst" },
  { key: "zustaendig", label: "Zuständig", up: "A bis Z", down: "Z bis A" },
  { key: "frist", label: "Frist", up: "früheste zuerst", down: "späteste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "geraet", label: "nach Gerät" },
  { key: "gruppe", label: "nach Gruppe" },
  { key: "zustaendig", label: "nach Zuständigkeit" },
];
/** Ab so vielen Zeilen zeigt die Liste nicht alles auf einmal (design.md „Lange Listen“). */
const STEP = 200;
/** So viele Punkte stehen in der Zelle, der Rest als „+ N weitere“. */
const CELL_ISSUES = 3;

const noun = (count: number) => (count === 1 ? "1 Policy" : `${count} Policies`);

function inStand(entry: RuleEntry, stand: Stand): boolean {
  return stand === "alle" ? entry.status !== "gelassen" : entry.status === stand;
}

function groupOf(entry: RuleEntry, group: Group): string {
  switch (group) {
    case "geraet":
      return entry.device;
    case "gruppe":
      return entry.group || "ohne Gruppe";
    case "zustaendig":
      return entry.owner?.name ?? "niemand zuständig";
    case "keine":
      return "";
  }
}

/** Die ersten drei Vorgaben, die gefilterte zuerst, der Rest als Zahl. */
function IssueCell({ entry, rule }: { entry: RuleEntry; rule: string }) {
  const titles = new Map(entry.issues.map((issue) => [issue.code, issue.title]));
  const all = [...titles].sort(([left], [right]) => Number(right === rule) - Number(left === rule));
  const rest = all.length - CELL_ISSUES;
  return (
    <span className="fg-rule-pills">
      {all.slice(0, CELL_ISSUES).map(([code, title]) => (
        <span key={code} className="pill pill-neutral">
          {title}
        </span>
      ))}
      {rest > 0 && <span className="small">+ {rest} weitere</span>}
    </span>
  );
}

function DueCell({ entry }: { entry: RuleEntry }) {
  if (!entry.due_on) {
    return <span className="fg-muted">–</span>;
  }
  const late = entry.due_on < today();
  return (
    <span className={late ? "pill pill-bad" : undefined}>
      <span className="fg-rule-due">{dayText(entry.due_on)}</span>
      {late && " überfällig"}
    </span>
  );
}

export function FortigateRuleEntriesPage({ admin }: { admin: boolean }) {
  const [data, setData] = useState<RuleOverview | null>(null);
  const [people, setPeople] = useState<RulePerson[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const wanted = useSearchParam("stand");
  const device = useSearchParam("geraet");
  const rule = useSearchParam("vorgabe");
  const owner = useSearchParam("zustaendig");

  useEffect(() => {
    let active = true;
    fetchRules().then(
      (value) => {
        if (active) {
          setData(value);
          setError(null);
        }
      },
      (caught: unknown) =>
        active && setError(errorText(caught, "Die offenen Punkte konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [round]);
  const canEdit = data?.can_edit ?? false;
  useEffect(() => {
    if (!canEdit) {
      return;
    }
    let active = true;
    fetchRulePeople().then(
      (value) => active && setPeople(value),
      (caught: unknown) =>
        active &&
        setMessage({
          kind: "alert",
          text: errorText(caught, "Die Liste der Zuständigen konnte nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [canEdit]);

  const separate = data?.separate_legacy ?? true;
  const stand: Stand =
    wanted === "alle" || wanted === "gelassen" || (wanted === "altbestand" && separate)
      ? wanted
      : "jetzt";
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-fortigate-regelwerk-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "seit", up: false },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const needle = search.trim().toLocaleLowerCase("de");
  const all = data?.rows ?? [];
  // Alles außer dem Stand: daraus zählen die Chips
  const matching = all.filter(
    (entry) =>
      (!device || entry.device === device) &&
      (!rule || entry.issues.some((issue) => issue.code === rule)) &&
      (!owner ||
        (owner === "niemand"
          ? entry.owner === null
          : entry.owner?.oid === (owner === "ich" ? data?.me : owner))) &&
      (!needle ||
        [
          entry.title,
          entry.device,
          entry.group,
          entry.policy_id === null ? "" : `policy ${entry.policy_id}`,
          entry.owner?.name ?? "",
          ...entry.issues.map((issue) => issue.actual),
        ].some((value) => value.toLocaleLowerCase("de").includes(needle))),
  );
  const rows = sortedBy(
    matching.filter((entry) => inStand(entry, stand)),
    sortGroup.sort,
    {
      seit: (entry) => entry.since,
      policy: (entry) => entry.title,
      geraet: (entry) => entry.device,
      gruppe: (entry) => entry.group,
      punkte: (entry) => entry.issues.length,
      zustaendig: (entry) => entry.owner?.name,
      frist: (entry) => entry.due_on,
    },
    (left, right) => left.key.localeCompare(right.key, "de", { numeric: true }),
  );
  const ordered = groupedBy(
    rows,
    sortGroup.group === "keine" ? null : (entry) => groupOf(entry, sortGroup.group),
  );
  const flat = ordered.flatMap((bucket) => bucket.rows);
  const more = useShowMore(
    STEP,
    [needle, stand, device, rule, owner, sortGroup.sort.key, sortGroup.group].join("|"),
  );
  const visible = new Set(flat.slice(0, more.limit).map((entry) => entry.key));
  const buckets = ordered
    .map((bucket) => ({
      ...bucket,
      total: bucket.rows.length,
      rows: bucket.rows.filter((entry) => visible.has(entry.key)),
    }))
    .filter((bucket) => bucket.rows.length > 0);
  const review = useReviewSelection(flat, (entry) => entry.key);
  const selection = useSelection<string>(
    [...visible],
    flat.map((entry) => entry.key),
  );
  const moreActive = [device, rule, owner].filter(Boolean).length;
  const total = all.filter((entry) => inStand(entry, stand)).length;
  const reload = () => setRound((value) => value + 1);
  const change = (values: Record<string, string>) => replaceParams({ ...values, auswahl: "" });
  const exportKeys = (keys: string[]) =>
    void exportRules(keys).catch((caught: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(caught, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const statusOption = (value: Stand, label: string) => ({
    value,
    label,
    count: data ? matching.filter((entry) => inStand(entry, value)).length : null,
  });
  // „bewusst so gelassen“ kennt weder Zuständige noch Frist
  const editable = canEdit && stand !== "gelassen";
  const columns = editable ? 6 : 5;

  return (
    <div className="page page-wide fg-page">
      <RulesHead />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      {data && !data.configured && <RulesNotConfigured admin={admin} />}
      {data?.configured && (
        <>
          <FilterBar<Stand>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Policy, Nummer, Gerät, Gruppe oder Person …",
              onChange: setSearch,
            }}
            status={{
              label: "Anzeigen",
              value: stand,
              onChange: (value) => change({ stand: value }),
              options: [
                statusOption("jetzt", "Jetzt zu erledigen"),
                ...(separate ? [statusOption("altbestand", "Altbestand")] : []),
                statusOption("alle", "Alle offenen"),
                statusOption("gelassen", "Bewusst so gelassen"),
              ],
            }}
            moreActive={moreActive}
            onReset={
              moreActive || needle || stand !== "jetzt" || sortGroup.changed
                ? () => {
                    setSearch("");
                    change({ stand: "", geraet: "", vorgabe: "", zustaendig: "" });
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
                    value={device}
                    onChange={(event) => change({ geraet: event.target.value })}
                  >
                    <option value="">Alle Geräte</option>
                    {data.devices.map((entry) => (
                      <option key={entry.name} value={entry.name}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="filter-field">
                  Vorgabe
                  <select
                    value={rule}
                    onChange={(event) => change({ vorgabe: event.target.value })}
                  >
                    <option value="">Alle Vorgaben</option>
                    {data.rules.map((entry) => (
                      <option key={entry.code} value={entry.code}>
                        {entry.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="filter-field">
                  Zuständig
                  <select
                    value={owner}
                    onChange={(event) => change({ zustaendig: event.target.value })}
                  >
                    <option value="">alle</option>
                    <option value="ich">ich</option>
                    <option value="niemand">niemand</option>
                    {[
                      ...new Map(
                        all.flatMap((entry) =>
                          entry.owner ? [[entry.owner.oid, entry.owner.name] as const] : [],
                        ),
                      ),
                    ].map(([oid, name]) => (
                      <option key={oid} value={oid}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            }
          />
          <div className="list-head">
            <p role="status" className="small budget-muted">
              {flat.length === total ? noun(total) : `${flat.length} von ${noun(total)}`}
            </p>
            <span className="list-head-actions">
              {editable && flat.length > 0 && (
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
                disabled={flat.length === 0}
                onClick={() => exportKeys(flat.map((entry) => entry.key))}
              >
                Excel-Export
              </button>
            </span>
          </div>
          {flat.length === 0 && (
            <p className="panel panel-empty">
              {moreActive || needle
                ? "Kein Eintrag passt zu Suche und Filter."
                : stand === "jetzt"
                  ? "Es gibt gerade nichts zu erledigen."
                  : stand === "gelassen"
                    ? "Es ist keine Policy bewusst so gelassen."
                    : "Es gibt keine offenen Punkte."}
            </p>
          )}
          {flat.length > 0 && (
            <div
              className="table-wrap card-wrap table-sticky table-adapt"
              role="region"
              aria-label="Offene Punkte"
              tabIndex={0}
            >
              <table className="table-cards" aria-label="Policies mit offenen Punkten">
                <thead>
                  <tr>
                    {editable && (
                      <th scope="col" className="col-pick">
                        <input
                          type="checkbox"
                          className="check"
                          aria-label="Alle angezeigten Policies auswählen"
                          checked={selection.allVisible}
                          onChange={(event) => selection.toggleVisible(event.target.checked)}
                        />
                      </th>
                    )}
                    <SortHeader state={sortGroup} sortKey="policy">
                      Policy
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="punkte">
                      Offene Punkte
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="seit" className="col-wide">
                      Seit
                    </SortHeader>
                    {stand === "gelassen" ? (
                      <>
                        <th scope="col">Grund</th>
                        <th scope="col">Gültig bis</th>
                      </>
                    ) : (
                      <>
                        <SortHeader state={sortGroup} sortKey="zustaendig">
                          Zuständig
                        </SortHeader>
                        <SortHeader state={sortGroup} sortKey="frist">
                          Frist
                        </SortHeader>
                      </>
                    )}
                  </tr>
                </thead>
                {buckets.map((bucket) => {
                  const open = groupsOpen.isOpen(bucket.key);
                  return (
                    <tbody key={bucket.key || "alle"}>
                      {sortGroup.group !== "keine" && (
                        <GroupHead
                          colSpan={columns}
                          title={bucket.key}
                          meta={noun(bucket.total)}
                          open={open}
                          onToggle={() => groupsOpen.toggle(bucket.key)}
                        />
                      )}
                      {open &&
                        bucket.rows.map((entry) => (
                          <EntryRow
                            key={entry.key}
                            entry={entry}
                            rule={rule}
                            selected={review.key === entry.key}
                            onOpen={() => review.open(entry.key)}
                            showStatus={stand === "alle" && separate}
                            pick={
                              editable
                                ? {
                                    checked: selection.has(entry.key),
                                    onChange: (on) => selection.toggle(entry.key, on),
                                  }
                                : null
                            }
                          />
                        ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
          <ShowMore
            shown={Math.min(more.limit, flat.length)}
            total={flat.length}
            onMore={more.more}
            onAll={more.all}
          />
          <p className="small">
            Eine Zeile je Policy, auch wenn mehrere Vorgaben verletzt sind. Behoben wird am Gerät.
            Nach dem nächsten Abruf verschwindet die Zeile von selbst.
          </p>
          {editable && (
            <SelectionBar selection={selection} total={flat.length} noun={["Policy", "Policies"]}>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setBulkOpen(true)}
              >
                Bearbeiten
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => exportKeys(selection.ids)}
              >
                Auswahl exportieren
              </button>
            </SelectionBar>
          )}
        </>
      )}
      {bulkOpen && (
        <EntriesBulk
          entries={flat.filter((entry) => selection.has(entry.key))}
          people={people}
          onClose={() => setBulkOpen(false)}
          onDone={() => {
            setBulkOpen(false);
            selection.clear();
            reload();
          }}
          onMessage={setMessage}
          onExport={() => exportKeys(selection.ids)}
        />
      )}
      {review.current && (
        <RuleEntryDialog
          key={review.current.key}
          entry={review.current}
          review={review}
          people={people}
          canEdit={canEdit}
          onMessage={setMessage}
          onDone={(text, next) => {
            setMessage({ kind: "status", text });
            // Entschieden: Der Eintrag fällt aus der Liste, das Fenster springt zum nächsten
            if (next) {
              review.advance();
            }
            reload();
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function EntryRow({
  entry,
  rule,
  selected,
  onOpen,
  showStatus,
  pick,
}: {
  entry: RuleEntry;
  rule: string;
  selected: boolean;
  onOpen: () => void;
  showStatus: boolean;
  pick: { checked: boolean; onChange: (on: boolean) => void } | null;
}) {
  const place = [
    entry.device,
    entry.policy_id === null ? "betrifft das ganze Gerät" : `Policy ${entry.policy_id}`,
    entry.group,
  ].filter(Boolean);
  return (
    <tr {...rowLink({ onOpen, selected })}>
      {pick && (
        <td className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${entry.title} auswählen`}
            checked={pick.checked}
            onChange={(event) => pick.onChange(event.target.checked)}
          />
        </td>
      )}
      <th scope="row">
        <button type="button" className="button-link link-title fg-rule-title" onClick={onOpen}>
          {entry.title}
        </button>
        <div className="cell-sub">{place.join(" · ")}</div>
        {showStatus && (
          <div className="cell-sub">
            <StatusPill entry={entry} />
          </div>
        )}
        <div className="cell-sub when-narrow">
          {entry.since ? `seit ${dayText(entry.since)}` : ""}
        </div>
      </th>
      <td data-label="Offene Punkte">
        <IssueCell entry={entry} rule={rule} />
      </td>
      <td data-label="Seit" className="col-wide">
        {entry.since ? formatDateTime(entry.since) : "–"}
      </td>
      {entry.kept ? (
        <>
          <td data-label="Grund">{entry.kept.reason}</td>
          <td data-label="Gültig bis">
            {entry.kept.until ? dayText(entry.kept.until) : "unbegrenzt"}
          </td>
        </>
      ) : (
        <>
          <td data-label="Zuständig">
            {entry.owner ? (
              <PersonName oid={entry.owner.oid} name={entry.owner.name} link={false} />
            ) : (
              <span className="fg-muted">niemand</span>
            )}
          </td>
          <td data-label="Frist">
            <DueCell entry={entry} />
          </td>
        </>
      )}
    </tr>
  );
}

const NOBODY = "niemand";

/** Mehrere Policies: Zuständig, Frist oder „Bewusst so lassen“, mit der Vorschau des Servers. */
function EntriesBulk({
  entries,
  people,
  onClose,
  onDone,
  onMessage,
  onExport,
}: {
  entries: RuleEntry[];
  people: RulePerson[];
  onClose: () => void;
  onDone: () => void;
  onMessage: (message: FeedbackMessage) => void;
  onExport: () => void;
}) {
  const [field, setField] = useState<RulesBulk["field"] | "">("");
  const [owner, setOwner] = useState("");
  const [due, setDue] = useState("");
  const [reason, setReason] = useState("");
  const [months, setMonths] = useState<"6" | "12" | "0">("12");
  const make = (value: string): RulesBulk | null =>
    field === ""
      ? null
      : {
          keys: entries.map((entry) => entry.key),
          field,
          value,
          months: Number(months) as KeepMonths,
          ...(field === "keep" && {
            versions: Object.fromEntries(entries.map((entry) => [entry.key, entry.version])),
          }),
        };
  const body =
    field === "owner"
      ? owner
        ? make(owner === NOBODY ? "" : owner)
        : null
      : field === "keep"
        ? reason.trim().length >= 3
          ? make(reason.trim())
          : null
        : make(due);
  return (
    <BulkDialog<RulesBulk>
      title={`${noun(entries.length)} bearbeiten`}
      dirty={field !== ""}
      body={body}
      // Der Grund ändert die Folgen nicht: Vorschau schon vorher zeigen
      previewBody={field === "keep" ? make("Vorschau") : body}
      preview={previewRulesBulk}
      apply={applyRulesBulk}
      noun={noun}
      action={field === "keep" ? "{n} so lassen" : "{n} ändern"}
      verb={field === "keep" ? "bewusst so gelassen" : "geändert"}
      onClose={onClose}
      onDone={onDone}
      onMessage={onMessage}
      onExport={onExport}
      failText="Die Policies ließen sich nicht ändern."
    >
      <Field label="Was möchtest du ändern?" required>
        {(control) => (
          <select
            {...control}
            value={field}
            onChange={(event) => setField(event.target.value as RulesBulk["field"] | "")}
          >
            <option value="">Bitte wählen</option>
            <option value="owner">Zuständig</option>
            <option value="due">Frist</option>
            <option value="keep">Bewusst so lassen</option>
          </select>
        )}
      </Field>
      {field === "owner" && (
        <Field label="Zuständig" required>
          {(control) => (
            <select {...control} value={owner} onChange={(event) => setOwner(event.target.value)}>
              <option value="">Bitte wählen</option>
              <option value={NOBODY}>niemand</option>
              {people.map((person) => (
                <option key={person.oid} value={person.oid}>
                  {person.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {field === "due" && (
        <Field label="Frist" hint="Leer lassen, um die Frist zu entfernen.">
          {(control) => (
            <input
              {...control}
              type="date"
              min={today()}
              value={due}
              onChange={(event) => setDue(event.target.value)}
            />
          )}
        </Field>
      )}
      {field === "keep" && (
        <>
          <Field label="Grund" required hint="Warum ist das so gewollt? Am besten mit Ticket.">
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
          <ChoiceCards<"6" | "12" | "0">
            legend="Gültig"
            value={months}
            options={MONTHS}
            onChange={setMonths}
          />
        </>
      )}
    </BulkDialog>
  );
}
