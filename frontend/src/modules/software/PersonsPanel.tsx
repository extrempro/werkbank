import { DeptTag } from "../../components/DeptTag";
/**
 * Personen eines Kontingents: Nutzerliste und Lizenzgruppe in einer Liste, mit Prüfblatt und
 * Mehrfachaktionen. Was geht und was es bewirkt, sagt der Server.
 */
import { useState, type ComponentProps, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FilterBar, PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { PersonName } from "../../components/PersonName";
import {
  ReviewSheet,
  useReviewSelection,
  type ReviewSelection,
} from "../../components/ReviewSheet";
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
import { ProjectPeoplePicker } from "../projects/ProjectTeam";
import { formatDay, type PersonHit } from "../projects/api";
import {
  addPersons,
  applyPersons,
  decidePerson,
  exportPersons,
  previewPersons,
  searchSoftwarePeople,
  updatePerson,
  type PersonActionKey,
  type PersonBulk,
  type PersonDecision,
  type Quota,
  type QuotaPerson,
  type QuotaPersons,
} from "./api";
import { ChangeHistory } from "./ChangeHistory";
import { Dialog } from "./parts";

const PAGE = 200;
/** So viele nimmt der Server auf einmal auf */
const ADD_MAX = 100;

type Filter = "alle" | "offen" | "bewusst";
type Sort = "stand" | "name" | "seit";
type Group = "keine" | "stand" | "abteilung";
type BulkAction = Exclude<PersonActionKey, "wieder_oeffnen">;

const SORTS: readonly SortOption<Sort>[] = [
  { key: "stand", label: "Status", up: "zu klären zuerst", down: "zu klären zuletzt" },
  { key: "name", label: "Name", up: "A–Z", down: "Z–A" },
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: readonly GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "stand", label: "nach Status" },
  { key: "abteilung", label: "nach Abteilung" },
];
const STATUS: Record<QuotaPerson["status"], { order: number; label: string; pill: string }> = {
  offen: { order: 1, label: "zu klären", pill: "pill pill-todo" },
  bewusst: { order: 2, label: "bewusst so gelassen", pill: "pill pill-neutral" },
  ungeprueft: { order: 3, label: "nicht abgeglichen", pill: "pill pill-neutral" },
  passt: { order: 4, label: "passt", pill: "pill pill-ok" },
};
const SENTENCES: Record<QuotaPerson["issues"][number]["kind"], string> = {
  nur_liste: "Steht in der Liste, ist in Entra aber nicht in der Lizenzgruppe.",
  nur_gruppe:
    "Ist in der Lizenzgruppe, steht aber nicht in der Liste und zählt nicht als vergeben.",
  zugang: "Ist neu in der Lizenzgruppe und zählt schon als vergeben.",
  abgang: "Ist nicht mehr in der Lizenzgruppe und zählt nicht mehr als vergeben.",
  deaktiviert: "Das Konto ist in Entra deaktiviert, belegt aber noch eine Lizenz.",
  gast: "Das Konto ist in Entra kein Mitglied, sondern ein Gast. Es belegt weiter eine Lizenz.",
};
const BULK: Record<BulkAction, { label: string; title: string; action: string; verb: string }> = {
  bestaetigen: {
    label: "Bestätigen",
    title: "bestätigen?",
    action: "{n} bestätigen",
    verb: "bestätigt",
  },
  in_liste: {
    label: "In die Liste aufnehmen",
    title: "in die Liste aufnehmen?",
    action: "{n} aufnehmen",
    verb: "in die Liste aufgenommen",
  },
  aus_liste: {
    label: "Aus der Liste nehmen",
    title: "aus der Liste nehmen?",
    action: "{n} aus der Liste nehmen",
    verb: "aus der Liste genommen",
  },
  verschieben: {
    label: "Verschieben",
    title: "verschieben?",
    action: "{n} verschieben",
    verb: "verschoben",
  },
  bewusst: {
    label: "Bewusst so lassen",
    title: "bewusst so lassen?",
    action: "{n} so lassen",
    verb: "bewusst so gelassen",
  },
};
const DONE: Record<PersonActionKey, string> = {
  bestaetigen: "ist bestätigt.",
  in_liste: "steht jetzt in der Liste.",
  aus_liste: "ist aus der Liste genommen.",
  verschieben: "ist verschoben.",
  bewusst: "ist bewusst so gelassen.",
  wieder_oeffnen: "steht wieder unter „Zu klären“.",
};

function noun(count: number): string {
  return count === 1 ? "1 Person" : `${count} Personen`;
}

function titleOf(person: QuotaPerson): string {
  return person.name || person.upn || person.oid;
}

/** Kennzeichen einer Person: was zu klären ist, sonst ihr Stand. */
function StatusPills({ person }: { person: QuotaPerson }) {
  return (
    <span className="sw-pills">
      {person.status === "offen" ? (
        person.issues.map((issue) => (
          <span
            key={issue.kind}
            className={issue.kind === "deaktiviert" ? "pill pill-bad" : "pill pill-todo"}
          >
            {issue.label}
          </span>
        ))
      ) : (
        <span className={STATUS[person.status].pill}>{STATUS[person.status].label}</span>
      )}
      {person.entra_state === "geloescht" && (
        <span className="pill pill-neutral">in Entra gelöscht</span>
      )}
      {person.entra_state === "deaktiviert" &&
        !person.issues.some((issue) => issue.kind === "deaktiviert") && (
          <span className="pill pill-bad">Konto deaktiviert</span>
        )}
      {person.entra_state === "gast" &&
        !(person.status === "offen" && person.issues.some((issue) => issue.kind === "gast")) && (
          <span className="pill pill-neutral">Konto ist Gast</span>
        )}
    </span>
  );
}

export function PersonsPanel({
  softwareId,
  quota,
  otherQuotas,
  data,
  canManage,
  onChanged,
  setMessage,
}: {
  softwareId: number;
  quota: Quota;
  /** Kontingente, in die sich verschieben lässt */
  otherQuotas: readonly Quota[];
  data: QuotaPersons;
  canManage: boolean;
  onChanged: () => void;
  setMessage: (message: FeedbackMessage | null) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [filter, setFilter] = useState<Filter>("alle");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [dialog, setDialog] = useState<"neu" | "verschieben" | "bewusst" | null>(null);
  const [phoneAction, setPhoneAction] = useState<BulkAction | "exportieren" | "">("");
  const [ask, confirmDialog] = useConfirm();
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-software-personen-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "stand", up: true },
    group: "keine",
  });
  const closed = useClosedGroups(sortGroup.group);

  const { items } = data;
  // Folgt das Kontingent der Gruppe, ändert man die Personen nur in Entra
  const follows = data.leader === "gruppe";
  const needle = query.trim().toLocaleLowerCase("de");
  const matching = items.filter(
    (person) =>
      (filter === "alle" || person.status === filter) &&
      (needle === "" ||
        [person.name, person.upn, person.position, person.department, person.note].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const byName = (left: QuotaPerson, right: QuotaPerson) =>
    titleOf(left).localeCompare(titleOf(right), "de") || left.oid.localeCompare(right.oid);
  const ordered = sortedBy(
    matching,
    sortGroup.sort,
    {
      stand: (person) => STATUS[person.status].order,
      name: titleOf,
      seit: (person) => person.since,
    },
    byName,
  );
  const byDepartment = sortGroup.group === "abteilung";
  const groupKey =
    sortGroup.group === "stand"
      ? (person: QuotaPerson) => String(STATUS[person.status].order)
      : sortGroup.group === "abteilung"
        ? (person: QuotaPerson) => person.department || "ohne Stelle"
        : null;
  // Blättern und Weiterspringen in der Reihenfolge, in der die Liste die Personen zeigt
  const inListOrder = groupedBy(ordered, groupKey).flatMap((bucket) => bucket.rows);
  const limited = inListOrder.slice(0, limit);
  const buckets = groupedBy(limited, groupKey);
  const matchingIds = inListOrder.map((person) => person.oid);
  const shownIds = limited.map((person) => person.oid);
  const selection = useSelection<string>(canManage ? shownIds : [], matchingIds);
  const review = useReviewSelection(inListOrder, (person) => person.oid);
  const count = (status: Filter) => items.filter((person) => person.status === status).length;
  const filtered = filter !== "alle" || query !== "";
  const showAll = () => {
    setFilter("alle");
    setQuery("");
    setLimit(PAGE);
  };

  const exportRows = (oids?: string[]) =>
    void exportPersons(
      softwareId,
      quota.id,
      oids ?? (matching.length === items.length ? undefined : matchingIds),
    ).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const bulkProps = {
    preview: (body: PersonBulk) => previewPersons(softwareId, quota.id, body),
    apply: (body: PersonBulk) => applyPersons(softwareId, quota.id, body),
    noun,
    onMessage: setMessage,
    onDone: () => {
      setDialog(null);
      selection.clear();
      onChanged();
    },
    onExport: () => exportRows(selection.ids),
    failText: "Die Personen ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<PersonBulk>({ ...bulkProps, ask });
  const runBulk = (action: BulkAction) => {
    const text = BULK[action];
    bulk.run(
      { ids: selection.ids, action },
      {
        title: `${noun(selection.count)} ${text.title}`,
        action: text.action,
        verb: text.verb,
        danger: action === "aus_liste",
      },
    );
  };
  const startBulk = (action: BulkAction) => {
    setPhoneAction("");
    if (action === "verschieben" || action === "bewusst") {
      setDialog(action);
    } else {
      runBulk(action);
    }
  };
  const bulkActions = (Object.keys(BULK) as BulkAction[]).filter((action) =>
    action === "bestaetigen"
      ? items.some((person) => person.actions.some((entry) => entry.key === action))
      : action === "bewusst"
        ? !follows || items.some((person) => person.actions.some((entry) => entry.key === action))
        : !follows && (action !== "verschieben" || otherQuotas.length > 0),
  );

  const decided = (person: QuotaPerson, action: PersonActionKey) => {
    setMessage({ kind: "status", text: `${titleOf(person)} ${DONE[action]}` });
    if (action !== "wieder_oeffnen") {
      const at = inListOrder.findIndex((entry) => entry.oid === person.oid);
      const next = [...inListOrder.slice(at + 1), ...inListOrder.slice(0, Math.max(at, 0))].find(
        (entry) => entry.status === "offen",
      );
      if (person.status === "offen" && next) {
        review.open(next.oid);
      } else {
        review.close();
      }
    }
    onChanged();
  };

  return (
    <section className="panel sw-persons" aria-labelledby="sw-personen">
      <div className="panel-head">
        <div className="sw-head">
          <h2 id="sw-personen">Personen</h2>
          <InfoTip term="software.nutzerliste" />
        </div>
        <div className="project-actions">
          {items.length > 0 && (
            <button type="button" className="button button-secondary" onClick={() => exportRows()}>
              Excel-Export
            </button>
          )}
          {canManage && !follows && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => setDialog("neu")}
            >
              Person hinzufügen
            </button>
          )}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="panel-empty">
          {follows ? "In der Lizenzgruppe ist niemand." : "Noch keine Personen eingetragen."}
          {canManage && !follows && " Füge sie über „Person hinzufügen“ hinzu."}
        </p>
      ) : (
        <div className="sw-persons-body">
          <FilterBar<Filter>
            plain
            search={{
              label: "In der Liste suchen",
              value: query,
              placeholder: "Name, Stelle, Abteilung, Notiz",
              onChange: (value) => {
                setQuery(value);
                setLimit(PAGE);
              },
            }}
            status={{
              label: "Zeigen",
              value: filter,
              onChange: (value) => {
                setFilter(value);
                setLimit(PAGE);
              },
              options: [
                { value: "alle", label: "Alle", count: items.length },
                { value: "offen", label: "Zu klären", count: count("offen") },
                { value: "bewusst", label: "Bewusst so gelassen", count: count("bewusst") },
              ],
            }}
            extra={<SortGroupFields state={sortGroup} />}
            onReset={
              filtered || sortGroup.changed
                ? () => {
                    showAll();
                    sortGroup.reset();
                  }
                : undefined
            }
          />
          <div className="list-head">
            <p className="small" role="status">
              {matching.length === items.length
                ? noun(items.length)
                : `${matching.length} von ${noun(items.length)}`}
            </p>
            {canManage && shownIds.length > 0 && (
              <span className="list-head-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => selection.toggleVisible(!selection.allVisible)}
                >
                  {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
                </button>
              </span>
            )}
          </div>
          {matching.length === 0 && (
            <div className="panel-empty">
              <p>
                {query
                  ? `Nichts gefunden für „${query.trim()}“.`
                  : filter === "bewusst"
                    ? "Nichts bewusst so gelassen."
                    : data.compare === "abgeglichen"
                      ? "Alles geklärt: Liste und Gruppe passen zusammen."
                      : "Kein deaktiviertes Konto und kein Gast in der Liste. Mit einer Gruppe ist gerade nichts abgeglichen."}
              </p>
              <button type="button" className="button button-ghost" onClick={showAll}>
                Alle anzeigen
              </button>
            </div>
          )}
          {limited.length > 0 && (
            <div
              className="table-wrap card-wrap table-sticky table-dept"
              tabIndex={0}
              role="region"
              aria-label="Personen des Kontingents"
            >
              <table className="table-cards">
                <thead>
                  <tr>
                    {canManage && (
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
                    <SortHeader state={sortGroup} sortKey="name">
                      Person
                    </SortHeader>
                    <th scope="col">Stelle</th>
                    {!byDepartment && <th scope="col">Abteilung</th>}
                    <SortHeader state={sortGroup} sortKey="seit">
                      Seit
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="stand">
                      Status
                    </SortHeader>
                  </tr>
                </thead>
                {buckets.map((bucket) => {
                  const first = bucket.rows[0];
                  const open = closed.isOpen(bucket.key);
                  return (
                    <tbody key={bucket.key || "alle"}>
                      {bucket.key && first && (
                        <GroupHead
                          colSpan={(canManage ? 5 : 4) + (byDepartment ? 0 : 1)}
                          title={
                            sortGroup.group === "stand" ? (
                              STATUS[first.status].label
                            ) : first.department_ref ? (
                              <DeptTag department={first.department_ref} />
                            ) : (
                              bucket.key
                            )
                          }
                          meta={noun(
                            inListOrder.filter((person) => groupKey?.(person) === bucket.key)
                              .length,
                          )}
                          open={open}
                          onToggle={() => closed.toggle(bucket.key)}
                        />
                      )}
                      {(bucket.key && !open ? [] : bucket.rows).map((person) => (
                        <tr
                          key={person.oid}
                          {...rowLink({
                            onOpen: () => review.open(person.oid),
                            selected: review.key === person.oid,
                          })}
                        >
                          {canManage && (
                            <td data-label="Auswahl">
                              <input
                                type="checkbox"
                                className="check"
                                aria-label={`${titleOf(person)} wählen`}
                                checked={selection.has(person.oid)}
                                onChange={(event) =>
                                  selection.toggle(person.oid, event.target.checked)
                                }
                              />
                            </td>
                          )}
                          <th scope="row">
                            <button
                              type="button"
                              className="button-link link-title"
                              onClick={() => review.open(person.oid)}
                            >
                              <PersonName
                                oid={person.oid}
                                name={titleOf(person)}
                                size="small"
                                link={false}
                              />
                            </button>
                            {person.upn && <span className="fg-sub">{person.upn}</span>}
                          </th>
                          <td data-label="Stelle">
                            {person.position || <span className="small">ohne Stelle</span>}
                          </td>
                          {!byDepartment && (
                            <td data-label="Abteilung">
                              {person.department_ref ? (
                                <DeptTag department={person.department_ref} />
                              ) : (
                                "–"
                              )}
                            </td>
                          )}
                          <td data-label="Seit" className="nowrap">
                            {person.since ? formatDay(person.since) : "–"}
                          </td>
                          <td data-label="Status">
                            <StatusPills person={person} />
                            {person.note && <span className="fg-sub">{person.note}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
          {inListOrder.length > limit && (
            <p>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setLimit(limit + PAGE)}
              >
                Weitere {Math.min(PAGE, inListOrder.length - limit)} anzeigen
              </button>
            </p>
          )}
          {canManage && (
            <SelectionBar
              selection={selection}
              total={matchingIds.length}
              noun={["Person", "Personen"]}
            >
              {phone ? (
                <>
                  <label className="filter-field">
                    Aktion
                    <select
                      value={phoneAction}
                      onChange={(event) => setPhoneAction(event.target.value as typeof phoneAction)}
                    >
                      <option value="">bitte wählen</option>
                      {bulkActions.map((action) => (
                        <option key={action} value={action}>
                          {BULK[action].label}
                        </option>
                      ))}
                      <option value="exportieren">Auswahl exportieren</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={bulk.busy || !phoneAction}
                    onClick={() => {
                      if (phoneAction === "exportieren") {
                        exportRows(selection.ids);
                      } else if (phoneAction) {
                        startBulk(phoneAction);
                      }
                    }}
                  >
                    Weiter
                  </button>
                </>
              ) : (
                <>
                  {bulkActions.map((action) => (
                    <button
                      key={action}
                      type="button"
                      className="button button-secondary"
                      disabled={bulk.busy}
                      onClick={() => startBulk(action)}
                    >
                      {BULK[action].label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => exportRows(selection.ids)}
                  >
                    Auswahl exportieren
                  </button>
                </>
              )}
            </SelectionBar>
          )}
        </div>
      )}
      {confirmDialog}
      {dialog === "neu" && (
        <AddPersonsDialog
          softwareId={softwareId}
          quota={quota}
          assigned={items.filter((person) => person.in_list).length}
          exclude={items.filter((person) => person.in_list).map((person) => person.oid)}
          onClose={() => setDialog(null)}
          onSaved={(added) => {
            setDialog(null);
            setMessage({
              kind: "status",
              text: `${noun(added)} ${added === 1 ? "steht" : "stehen"} jetzt in der Liste.`,
            });
            onChanged();
          }}
        />
      )}
      {(dialog === "verschieben" || dialog === "bewusst") && (
        <BulkInputDialog
          key={dialog}
          {...bulkProps}
          kind={dialog}
          ids={selection.ids}
          otherQuotas={otherQuotas}
          onClose={() => setDialog(null)}
        />
      )}
      {review.current && (
        <PersonSheet
          key={review.current.oid}
          softwareId={softwareId}
          quota={quota}
          otherQuotas={otherQuotas}
          person={review.current}
          data={data}
          canManage={canManage}
          review={review}
          onDecided={decided}
          onSaved={() => {
            setMessage({ kind: "status", text: "Die Angaben sind gespeichert." });
            onChanged();
          }}
          onFail={(problem, text) => setMessage({ kind: "alert", text: errorText(problem, text) })}
        />
      )}
    </section>
  );
}

/** Mehrere Personen aus Entra auf einmal in die Liste aufnehmen. */
function AddPersonsDialog({
  softwareId,
  quota,
  assigned,
  exclude,
  onClose,
  onSaved,
}: {
  softwareId: number;
  quota: Quota;
  assigned: number;
  exclude: string[];
  onClose: () => void;
  onSaved: (added: number) => void;
}) {
  const [people, setPeople] = useState<PersonHit[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const after = assigned + people.length;
  const over = quota.quantity === null ? 0 : after - quota.quantity;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (people.length === 0) {
      setError("Bitte wähle mindestens eine Person.");
      return;
    }
    setBusy(true);
    setError(null);
    addPersons(softwareId, quota.id, {
      people: people.map(({ oid, name, upn }) => ({ oid, name, upn })),
      note: note.trim(),
    })
      .then((done) => onSaved(done.affected))
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Personen konnten nicht hinzugefügt werden."));
        setBusy(false);
      });
  };
  return (
    <Dialog id="person-titel" title="Person hinzufügen" onClose={onClose}>
      <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
        {people.length < ADD_MAX && (
          <ProjectPeoplePicker
            label="Person suchen"
            exclude={[...exclude, ...people.map((person) => person.oid)]}
            onPick={(person) => {
              setPeople((current) => [...current, person]);
              setError(null);
            }}
            searchPeople={searchSoftwarePeople}
          />
        )}
        {people.length > 0 && (
          <ul className="sw-picked" aria-label="Gewählte Personen">
            {people.map((person) => (
              <li key={person.oid}>
                <PersonName oid={person.oid} name={person.name} size="small" link={false} />
                <button
                  type="button"
                  className="button button-ghost button-dense"
                  aria-label={`${person.name} nicht hinzufügen`}
                  onClick={() =>
                    setPeople((current) => current.filter((entry) => entry.oid !== person.oid))
                  }
                >
                  Entfernen
                </button>
              </li>
            ))}
          </ul>
        )}
        <Field label="Notiz" hint="Freiwillig, gilt für alle gewählten Personen.">
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={300}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
        {people.length > 0 && over > 0 && (
          <p className="hint-box">
            Danach sind {after} von {quota.quantity} vergeben, also {over} mehr, als das Kontingent
            hat.
          </p>
        )}
        <p className="small">
          In Entra ändert die Werkbank nichts. Nimm die Personen dort auch in die Lizenzgruppe auf.
        </p>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {people.length > 1 ? `${people.length} Personen hinzufügen` : "Hinzufügen"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function QuotaSelect({
  quotas,
  value,
  onChange,
}: {
  quotas: readonly Quota[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="Neues Kontingent">
      {(control) => (
        <select {...control} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">bitte wählen</option>
          {quotas.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Kontingent oder Grund für mehrere Personen, mit der Vorschau im selben Fenster. */
function BulkInputDialog({
  kind,
  ids,
  otherQuotas,
  ...actions
}: {
  kind: "verschieben" | "bewusst";
  ids: string[];
  otherQuotas: readonly Quota[];
} & Pick<
  ComponentProps<typeof BulkDialog<PersonBulk>>,
  "preview" | "apply" | "noun" | "onMessage" | "onDone" | "onExport" | "failText" | "onClose"
>) {
  const first = otherQuotas.length === 1 ? String(otherQuotas[0]?.id ?? "") : "";
  const [target, setTarget] = useState(first);
  const [reason, setReason] = useState("");
  const moving = kind === "verschieben";
  const move: PersonBulk | null =
    target === "" ? null : { ids, action: "verschieben", target_quota_id: Number(target) };
  const keep: PersonBulk | null =
    reason.trim() === "" ? null : { ids, action: "bewusst", reason: reason.trim() };
  return (
    <BulkDialog<PersonBulk>
      {...actions}
      title={`${actions.noun(ids.length)} ${moving ? "verschieben" : "bewusst so lassen"}`}
      dirty={moving ? target !== first : reason !== ""}
      body={moving ? move : keep}
      // Der Grund ändert die Vorschau nicht, sie steht deshalb sofort da
      previewBody={moving ? move : { ids, action: "bewusst", reason: "Vorschau" }}
      action={BULK[kind].action}
      verb={BULK[kind].verb}
    >
      {moving ? (
        <QuotaSelect quotas={otherQuotas} value={target} onChange={setTarget} />
      ) : (
        <Field label="Grund" hint="Zum Beispiel: Vertretung, Testkonto, Lizenz läuft bald aus.">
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
      )}
    </BulkDialog>
  );
}

/** Prüfblatt einer Person: was nicht passt, Liste gegen Gruppe, Entscheidungen und Angaben. */
function PersonSheet({
  softwareId,
  quota,
  otherQuotas,
  person,
  data,
  canManage,
  review,
  onDecided,
  onSaved,
  onFail,
}: {
  softwareId: number;
  quota: Quota;
  otherQuotas: readonly Quota[];
  person: QuotaPerson;
  data: QuotaPersons;
  canManage: boolean;
  review: ReviewSelection<QuotaPerson>;
  onDecided: (person: QuotaPerson, action: PersonActionKey) => void;
  onSaved: () => void;
  onFail: (problem: unknown, text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("");
  const [since, setSince] = useState(person.since ?? "");
  const [note, setNote] = useState(person.note);
  const run = (decision: PersonDecision) => {
    setBusy(true);
    decidePerson(softwareId, quota.id, person.oid, decision)
      .then(() => onDecided(person, decision.action))
      .catch((problem: unknown) => onFail(problem, "Die Entscheidung ließ sich nicht speichern."))
      .finally(() => setBusy(false));
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    updatePerson(softwareId, quota.id, person.oid, { since: since || null, note: note.trim() })
      .then(onSaved)
      .catch((problem: unknown) => onFail(problem, "Die Angaben ließen sich nicht speichern."))
      .finally(() => setBusy(false));
  };
  const has = (kind: string) => person.issues.some((issue) => issue.kind === kind);
  const action = (key: PersonActionKey) => person.actions.find((entry) => entry.key === key);
  const addTo = action("in_liste");
  const takeOut = action("aus_liste");
  const move = action("verschieben");
  // „Bewusst so lassen“ gilt nur für Abweichungen; Zu- und Abgänge bestätigt man
  const keepable = person.status === "bewusst" || action("bewusst") !== undefined;
  const confirmChange = action("bestaetigen");
  const groupNames = data.groups.join(", ");
  const targetName = otherQuotas.find((entry) => String(entry.id) === target)?.name;
  return (
    <ReviewSheet
      label={`Person: ${titleOf(person)}`}
      badges={<StatusPills person={person} />}
      title={<PersonName oid={person.oid} name={titleOf(person)} />}
      summary={
        person.issues.length > 0
          ? person.issues.map((issue) => (
              <span key={issue.kind} className="sw-sentence">
                {SENTENCES[issue.kind]}
              </span>
            ))
          : person.status === "passt"
            ? "Steht in der Liste und ist in der Lizenzgruppe."
            : undefined
      }
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      compare={{
        left: {
          title: "Liste in der Werkbank",
          body: person.in_list
            ? person.since
              ? `steht drin seit ${formatDay(person.since)}`
              : "steht drin"
            : "steht nicht drin",
        },
        right: {
          title: "Gruppe in Entra",
          body:
            person.in_group === null
              ? data.compare === "fehler"
                ? "gerade nicht lesbar"
                : "keine Lizenzgruppe eingetragen"
              : person.in_group
                ? `Mitglied in ${person.groups.join(", ")}`
                : `kein Mitglied in ${groupNames}`,
        },
      }}
      facts={
        <>
          <div>
            <dt>Anmeldename</dt>
            <dd>{person.upn || "–"}</dd>
          </div>
          <div>
            <dt>Stelle</dt>
            <dd>
              <span className="dept-line">
                {person.position || "ohne Stelle"}
                {person.department_ref && <DeptTag department={person.department_ref} small />}
              </span>
            </dd>
          </div>
        </>
      }
      actions={
        canManage && (confirmChange || addTo || takeOut) ? (
          <div className="sw-todo">
            {confirmChange && (
              <p className="small">
                Wer das in Entra geändert hat, weiß die Werkbank nicht. War es ein Versehen, ändere
                es in Entra; der nächste Abgleich übernimmt es.
              </p>
            )}
            {has("nur_liste") && !has("deaktiviert") && (
              <p className="small">
                Soll die Person die Lizenz behalten, nimm sie in Entra in {groupNames} auf. Beim
                nächsten Abgleich passt es dann.
              </p>
            )}
            {has("nur_gruppe") && (
              <p className="small">
                Gehört die Person nicht dazu, nimm sie in Entra aus {person.groups.join(", ")}. Die
                Werkbank ändert in Entra nichts.
              </p>
            )}
            <div className="actions">
              {confirmChange && (
                <ConfirmButton
                  className="button button-primary"
                  disabled={busy}
                  confirm={{
                    title: `${has("zugang") ? "Zugang" : "Abgang"} von ${titleOf(person)} bestätigen?`,
                    text: confirmChange.result,
                    action: confirmChange.label,
                  }}
                  onConfirm={() => run({ action: "bestaetigen" })}
                >
                  {confirmChange.label}
                </ConfirmButton>
              )}
              {addTo && (
                <ConfirmButton
                  className="button button-primary"
                  disabled={busy}
                  confirm={{
                    title: `${titleOf(person)} aufnehmen?`,
                    text: addTo.result,
                    action: addTo.label,
                  }}
                  onConfirm={() => run({ action: "in_liste" })}
                >
                  {addTo.label}
                </ConfirmButton>
              )}
              {takeOut && (
                <ConfirmButton
                  className={
                    has("deaktiviert") || has("gast")
                      ? "button button-primary"
                      : "button button-secondary"
                  }
                  disabled={busy}
                  confirm={{
                    title: `${titleOf(person)} aus der Liste nehmen?`,
                    text: takeOut.result,
                    action: takeOut.label,
                  }}
                  onConfirm={() => run({ action: "aus_liste" })}
                >
                  {takeOut.label}
                </ConfirmButton>
              )}
            </div>
            {move && otherQuotas.length > 0 && (
              <div className="sw-move">
                <QuotaSelect quotas={otherQuotas} value={target} onChange={setTarget} />
                <ConfirmButton
                  className="button button-secondary"
                  disabled={busy || !target}
                  confirm={{
                    title: `${titleOf(person)} verschieben?`,
                    text: `${titleOf(person)} belegt danach eine Lizenz von „${targetName ?? ""}“ statt von „${quota.name}“. „Seit“ und Notiz bleiben. In Entra ändert die Werkbank nichts.`,
                    action: "Verschieben",
                  }}
                  onConfirm={() => run({ action: "verschieben", target_quota_id: Number(target) })}
                >
                  Verschieben
                </ConfirmButton>
              </div>
            )}
          </div>
        ) : undefined
      }
      keep={
        keepable
          ? {
              accepted: person.status === "bewusst",
              reason: person.reason,
              by: person.decided_by_name ? (
                <PersonName oid={person.decided_by_oid || null} name={person.decided_by_name} />
              ) : (
                ""
              ),
              at: person.decided_at ? formatDateTime(person.decided_at) : "",
              canEdit: canManage,
              busy,
              hint: "Zum Beispiel: Vertretung, Testkonto, Lizenz läuft bald aus.",
              effect:
                "Die Person zählt nicht mehr als „Zu klären“ und meldet sich nicht in der Glocke, bis sich etwas ändert.",
              onAccept: (reason) => run({ action: "bewusst", reason }),
              onReopen: () => run({ action: "wieder_oeffnen" }),
            }
          : undefined
      }
      details={
        !person.in_list ? undefined : canManage ? (
          <form className="settings-form sw-details" onSubmit={save}>
            <Field label="Seit">
              {(control) => (
                <input
                  {...control}
                  type="date"
                  min="1990-01-01"
                  value={since}
                  onChange={(event) => setSince(event.target.value)}
                />
              )}
            </Field>
            <Field label="Notiz">
              {(control) => (
                <input
                  {...control}
                  type="text"
                  maxLength={300}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              )}
            </Field>
            <div className="actions">
              <button
                type="submit"
                className="button button-secondary"
                disabled={busy || (since === (person.since ?? "") && note === person.note)}
              >
                Speichern
              </button>
            </div>
          </form>
        ) : person.note ? (
          <p>{person.note}</p>
        ) : undefined
      }
      history={
        <ChangeHistory softwareId={softwareId} quotaId={quota.id} oid={person.oid} round={data} />
      }
    />
  );
}
