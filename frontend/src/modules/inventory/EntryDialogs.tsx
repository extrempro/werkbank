import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "../../api";
import { DepartmentChoice } from "../../components/DepartmentChoice";
import { CARDS_MAX, ListChoice } from "../../components/ListChoice";
import { ChoiceCards, ErrorSummary, Field, problemFor, RequiredNote } from "../../components/Field";
import type { Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { useDirty } from "../../components/useDirty";
import { formatDate, today, type Person } from "./api";
import {
  addEntryTask,
  changeEntry,
  confirmAccount,
  createEntry,
  daysText,
  ENTRY_AREAS,
  fetchEntryOptions,
  mustStep,
  searchEntryPeople,
  splitName,
  workdaysBefore,
  type AccountHint,
  type Entry,
  type EntryArea,
  type EntryOptions,
  type EntrySummary,
  type EntryTemplate,
  type FreePosition,
} from "./entriesApi";
import { PersonPicker } from "./PersonPicker";
import { LeaveField, OccupiedFields } from "./EntrySuccession";
import { TicketPicker, useTicketPrefill } from "./ProcessTickets";
import { useSave } from "./useSave";

/** So lange darf der erste Tag her sein, wenn der Bescheid zu spät kam (wie auf dem Server). */
const PAST_DAYS = 31;
/** So weit voraus lässt sich ein Eintritt anlegen (wie auf dem Server). */
const FUTURE_DAYS = 730;
/** Daran erkennt die Maske die Nachfrage des Servers zu einem doppelten Namen. */
const TWICE = "schon einen offenen Eintritt";

function daysAgo(day: string): number {
  return Math.round((Date.parse(today()) - Date.parse(day)) / 86_400_000);
}

interface BaseValues {
  first: string;
  last: string;
  day: string;
  lead: Person | null;
}

/** Vorname, Nachname, erster Tag: Was daran noch nicht stimmt. */
function baseProblems({ first, last, day }: BaseValues): Problem[] {
  const problems: Problem[] = [];
  if (!first.trim()) {
    problems.push({ id: "eintritt-vorname", label: "Vorname", text: "Trag den Vornamen ein." });
  }
  if (!last.trim()) {
    problems.push({ id: "eintritt-nachname", label: "Nachname", text: "Trag den Nachnamen ein." });
  }
  if (!day) {
    problems.push({ id: "eintritt-tag", label: "Erster Tag", text: "Wähl den ersten Tag." });
  } else if (daysAgo(day) > PAST_DAYS) {
    problems.push({
      id: "eintritt-tag",
      label: "Erster Tag",
      text: "Der Tag liegt mehr als einen Monat zurück.",
    });
  } else if (daysAgo(day) < -FUTURE_DAYS) {
    problems.push({
      id: "eintritt-tag",
      label: "Erster Tag",
      text: "Der Tag liegt mehr als zwei Jahre voraus.",
    });
  }
  return problems;
}

function baseBody({ first, last, day, lead }: BaseValues) {
  return {
    first_name: first.trim(),
    last_name: last.trim(),
    first_day: day,
    lead: lead && { oid: lead.oid, name: lead.name, upn: lead.upn },
  };
}

function BaseFields({
  value,
  onChange,
  problems,
  fixedName = false,
  dayHint,
}: {
  value: BaseValues;
  onChange: (next: BaseValues) => void;
  problems: readonly Problem[];
  /** Mit bestätigtem Konto steht der Name fest */
  fixedName?: boolean;
  dayHint?: string;
}) {
  const name = (key: "first" | "last", id: string, label: string, maxLength: number) => (
    <Field label={label} id={id} required error={problemFor(problems, id)}>
      {(control) => (
        <input
          {...control}
          type="text"
          value={value[key]}
          maxLength={maxLength}
          autoComplete="off"
          onChange={(event) => onChange({ ...value, [key]: event.target.value })}
        />
      )}
    </Field>
  );
  return (
    <>
      {!fixedName && name("first", "eintritt-vorname", "Vorname", 80)}
      {!fixedName && name("last", "eintritt-nachname", "Nachname", 110)}
      <Field
        label="Erster Tag"
        id="eintritt-tag"
        required
        hint={dayHint}
        error={problemFor(problems, "eintritt-tag")}
      >
        {(control) => (
          <input
            {...control}
            type="date"
            value={value.day}
            onChange={(event) => onChange({ ...value, day: event.target.value })}
          />
        )}
      </Field>
      <div className="field-wide">
        <PersonPicker
          label="Führungskraft"
          hint="freiwillig, Person aus Entra"
          value={value.lead}
          onChange={(lead) => onChange({ ...value, lead })}
          find={searchEntryPeople}
        />
      </div>
    </>
  );
}

const positionOption = (row: FreePosition) => ({
  id: row.id,
  label: `${row.number} ${row.name}`,
  detail: [row.department, row.person_text && `dort steht schon: ${row.person_text}`]
    .filter(Boolean)
    .join(" · "),
});

/** Welche Aufgaben entstehen und bis wann; einzelne lassen sich weglassen. */
function StepPlan({
  template,
  day,
  skip,
  onSkip,
}: {
  template: EntryTemplate;
  day: string;
  skip: readonly string[];
  onSkip: (next: string[]) => void;
}) {
  const now = today();
  const late = day
    ? template.steps.filter(
        (step) => !skip.includes(step.id) && workdaysBefore(day, step.days) < now,
      ).length
    : 0;
  return (
    <fieldset className="field-wide entry-plan">
      <legend className="field-label">Diese Aufgaben entstehen</legend>
      <ul className="exit-list">
        {template.steps.map((step) => {
          const due = day ? workdaysBefore(day, step.days) : "";
          return (
            <li key={step.id} className="exit-device">
              <label className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={!skip.includes(step.id)}
                  disabled={mustStep(step.kind)}
                  onChange={() =>
                    onSkip(
                      skip.includes(step.id)
                        ? skip.filter((id) => id !== step.id)
                        : [...skip, step.id],
                    )
                  }
                />
                <span>
                  {step.title}
                  <span className="fg-sub">{ENTRY_AREAS[step.area]}</span>
                </span>
              </label>
              <span className="small">
                {!due
                  ? daysText(step.days)
                  : due <= now
                    ? "heute fällig"
                    : `bis ${formatDate(due)}`}
              </span>
            </li>
          );
        })}
      </ul>
      {late > 0 && (
        <p className="hint-box hint-warn" role="status">
          {daysAgo(day) > 0 ? "Der erste Tag ist schon vorbei" : "Der Bescheid kommt spät"}: {late}{" "}
          {late === 1 ? "Aufgabe ist" : "Aufgaben sind"} sofort fällig.
        </p>
      )}
    </fieldset>
  );
}

/** Lädt die Auswahl und zeigt bis dahin, was los ist. */
export function WithEntryOptions({
  onFail,
  children,
}: {
  onFail: (text: string) => void;
  children: (options: EntryOptions) => ReactNode;
}) {
  const [options, setOptions] = useState<EntryOptions | null>(null);
  useEffect(() => {
    let active = true;
    fetchEntryOptions().then(
      (result) => active && setOptions(result),
      (problem: unknown) =>
        active && onFail(errorText(problem, "Vorlagen und Stellen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
    // Nur einmal beim Öffnen laden, nicht bei jedem Rendern der Seite dahinter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return options ? children(options) : null;
}

type Mode = "frei" | "nachfolge" | "neu";

/** Letzter Tag der bisherigen Person: Was daran noch nicht stimmt. */
function leaveProblems(leave: string): Problem[] {
  const label = "Letzter Tag";
  const id = "eintritt-letzter-tag";
  if (!leave) {
    return [{ id, label, text: "Wähl den letzten Tag der bisherigen Person." }];
  }
  const ago = daysAgo(leave);
  return ago > PAST_DAYS || ago < -FUTURE_DAYS
    ? [{ id, label, text: "Der letzte Tag liegt zu weit weg." }]
    : [];
}

/** Alle Angaben beim Anlegen an einer Stelle, damit Prüfen und Senden dasselbe sehen. */
function useCreateForm(options: EntryOptions, start: number | null, from: number | undefined) {
  const given = options.positions.find((row) => row.id === start);
  const [base, setBase] = useState<BaseValues>(() => ({
    ...splitName(given?.person_text ?? ""),
    day: "",
    lead: null,
  }));
  const [mode, setMode] = useState<Mode>(options.positions.length > 0 ? "frei" : "neu");
  const [positionId, setPositionId] = useState(given ? String(given.id) : "");
  const [leave, setLeave] = useState("");
  const { ticket, setTicket } = useTicketPrefill(from);
  const [title, setTitle] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [templateId, setTemplateId] = useState(String(options.templates[0]?.id ?? ""));
  const [skip, setSkip] = useState<string[]>([]);
  const template = options.templates.find((row) => String(row.id) === templateId) ?? null;

  const problems = baseProblems(base);
  if (mode === "frei" && !positionId) {
    problems.push({ id: "eintritt-stelle", label: "Freie Stelle", text: "Wähl eine Stelle." });
  }
  if (mode === "nachfolge") {
    problems.push(
      ...(positionId
        ? leaveProblems(leave)
        : [{ id: "eintritt-stelle", label: "Besetzte Stelle", text: "Wähl eine Stelle." }]),
    );
  }
  if (mode === "neu" && !title.trim()) {
    problems.push({
      id: "eintritt-bezeichnung",
      label: "Bezeichnung der Stelle",
      text: "Trag eine Bezeichnung ein.",
    });
  }
  if (!template) {
    problems.push({ id: "eintritt-vorlage", label: "Vorlage", text: "Wähl eine Vorlage." });
  }
  return {
    base,
    setBase,
    mode,
    chooseMode: (next: Mode) => {
      setMode(next);
      setPositionId("");
      setLeave("");
    },
    leave,
    setLeave,
    positionId,
    /** Steht an der Stelle schon ein Name, füllt er die leeren Felder als Vorschlag. */
    choosePosition: (value: string) => {
      setPositionId(value);
      const known = options.positions.find((row) => String(row.id) === value)?.person_text;
      if (known && !base.first && !base.last) {
        const { first, last } = splitName(known);
        setBase({ ...base, first, last });
      }
    },
    title,
    setTitle,
    departmentId,
    setDepartmentId,
    templateId,
    chooseTemplate: (value: string) => {
      setTemplateId(value);
      setSkip([]);
    },
    skip,
    setSkip,
    ticket,
    setTicket,
    template,
    problems,
    dirty: useDirty([base, mode, positionId, leave, title, departmentId, templateId, skip]),
    body: (confirmDuplicate: boolean) => ({
      ...baseBody(base),
      template_id: Number(templateId),
      skip,
      position_id: mode === "neu" ? null : Number(positionId),
      leave_on: mode === "nachfolge" ? leave : null,
      new_position:
        mode === "neu"
          ? { name: title.trim(), department_id: departmentId ? Number(departmentId) : null }
          : null,
      confirm_duplicate: confirmDuplicate,
      ticket_number: ticket?.ticket.number ?? null,
    }),
  };
}

function PositionFields({
  form,
  options,
  problems,
}: {
  form: ReturnType<typeof useCreateForm>;
  options: EntryOptions;
  problems: readonly Problem[];
}) {
  return (
    <>
      <ChoiceCards<Mode>
        legend="Stelle"
        value={form.mode}
        onChange={form.chooseMode}
        options={[
          { value: "frei", label: "Freie Stelle", hint: "Die Person kommt direkt darauf" },
          {
            value: "nachfolge",
            label: "Besetzte Stelle übernehmen",
            hint: "Mit Übergabezeit zu zweit",
          },
          { value: "neu", label: "Neue Stelle", hint: "Wird gleich mit angelegt" },
        ]}
      />
      {form.mode === "nachfolge" && (
        <OccupiedFields
          positions={options.occupied}
          positionId={form.positionId}
          onPosition={form.choosePosition}
          leave={form.leave}
          onLeave={form.setLeave}
          firstDay={form.base.day}
          problems={problems}
        />
      )}
      {form.mode === "frei" &&
        (options.positions.length > 0 ? (
          <ListChoice
            label="Freie Stelle"
            id="eintritt-stelle"
            required
            unit="Stellen"
            placeholder="Nummer, Bezeichnung oder Abteilung"
            error={problemFor(problems, "eintritt-stelle")}
            options={options.positions.map(positionOption)}
            value={form.positionId}
            onChange={form.choosePosition}
          />
        ) : (
          <p className="field-wide hint-box">Gerade ist keine Stelle frei.</p>
        ))}
      {form.mode === "neu" && (
        <>
          <Field
            label="Bezeichnung der Stelle"
            id="eintritt-bezeichnung"
            required
            wide
            error={problemFor(problems, "eintritt-bezeichnung")}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={120}
                autoComplete="off"
                placeholder="z. B. Sachbearbeitung Einkauf"
                value={form.title}
                onChange={(event) => form.setTitle(event.target.value)}
              />
            )}
          </Field>
          <DepartmentChoice
            label="Abteilung"
            none="Keine Abteilung"
            hint="freiwillig. Ein Lizenzpaket planst du danach in der Lizenzverwaltung."
            departments={options.departments}
            value={form.departmentId}
            onChange={form.setDepartmentId}
          />
        </>
      )}
    </>
  );
}

/** Eintritt anlegen: Person, Stelle, Vorlage und welche Aufgaben entstehen. */
export function EntryCreateDialog({
  options,
  open,
  positionId = null,
  ticket,
  onSaved,
  onClose,
}: {
  options: EntryOptions;
  /** Ticket, über dem das Fenster offen ist; sonst zählt die Adresse */
  ticket?: number;
  /** Stelle aus der Personalliste, schon gewählt */
  positionId?: number | null;
  /** Offene Eintritte, um doppelte Namen vor dem Speichern zu zeigen */
  open: readonly EntrySummary[];
  onSaved: (entry: Entry) => void;
  onClose: () => void;
}) {
  const form = useCreateForm(options, positionId, ticket);
  const [tried, setTried] = useState(false);
  const [warned, setWarned] = useState("");
  const { busy, error, save } = useSave(onSaved, "Der Eintritt konnte nicht angelegt werden.");
  const problems = tried ? form.problems : [];
  const name = `${form.base.first.trim()} ${form.base.last.trim()}`.toLocaleLowerCase("de");
  const double = open.some((row) => row.name.toLocaleLowerCase("de") === name);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (form.problems.length > 0) {
      return;
    }
    if (double && warned !== name) {
      setWarned(name);
      return;
    }
    // Der Server erkennt den Namen auch in anderer Reihenfolge und fragt dann selbst einmal nach
    save(createEntry(form.body(double || (error?.includes(TWICE) ?? false))));
  };
  return (
    <FormDialog
      title="Eintritt anlegen"
      sub="Jeder Bereich bekommt danach seine Aufgaben mit Frist."
      dirty={form.dirty}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Anlegen
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      {warned === name && double && (
        <p role="alert" className="hint-box hint-warn">
          Für diesen Namen gibt es schon einen offenen Eintritt. Ist es wirklich eine andere Person,
          klick noch einmal auf „Anlegen“.
        </p>
      )}
      <div className="form-grid">
        <BaseFields value={form.base} onChange={form.setBase} problems={problems} />
        <PositionFields form={form} options={options} problems={problems} />
        <ListChoice
          label="Vorlage"
          id="eintritt-vorlage"
          required
          unit="Vorlagen"
          error={problemFor(problems, "eintritt-vorlage")}
          options={options.templates.map((row) => ({ id: row.id, label: row.name }))}
          value={form.templateId}
          onChange={form.chooseTemplate}
        />
        <div className="field-wide">
          <TicketPicker
            value={form.ticket}
            onChange={form.setTicket}
            mail=""
            hint="Freiwillig, zum Beispiel die Meldung der neuen Person. Das Ticket nennt den Eintritt ohne Namen."
          />
        </div>
        {form.template && (
          <StepPlan
            template={form.template}
            day={form.base.day}
            skip={form.skip}
            onSkip={form.setSkip}
          />
        )}
      </div>
    </FormDialog>
  );
}

/** Angaben ändern; Name und Stelle nur, solange kein Konto bestätigt ist. */
export function EntryChangeDialog({
  entry,
  options,
  onSaved,
  onClose,
}: {
  entry: Entry;
  options: EntryOptions;
  onSaved: (entry: Entry) => void;
  onClose: () => void;
}) {
  const fixed = entry.person_oid !== null;
  const [base, setBase] = useState<BaseValues>({
    first: entry.first_name,
    last: entry.last_name,
    day: entry.first_day,
    lead: entry.lead_oid ? { oid: entry.lead_oid, name: entry.lead_name, upn: "" } : null,
  });
  const [positionId, setPositionId] = useState(String(entry.position?.id ?? ""));
  const succession = entry.succession?.taken_over === false ? entry.succession : null;
  const [leave, setLeave] = useState(succession?.leave_on ?? "");
  const [tried, setTried] = useState(false);
  const { busy, error, save } = useSave(onSaved, "Die Angaben konnten nicht gespeichert werden.");
  const positions = useMemo(
    () => [
      ...(entry.position ? [{ ...entry.position, person_text: "" }] : []),
      ...options.positions,
    ],
    [entry.position, options.positions],
  );
  // Ein längst vergangener erster Tag bleibt erlaubt, solange ihn niemand ändert
  const all = baseProblems(base.day === entry.first_day ? { ...base, day: today() } : base);
  if (!positionId) {
    all.push({ id: "eintritt-stelle", label: "Stelle", text: "Wähl eine Stelle." });
  }
  if (succession && leave !== succession.leave_on) {
    all.push(...leaveProblems(leave));
  }
  const problems = tried ? all : [];
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length === 0) {
      save(
        changeEntry(entry.id, {
          ...baseBody(base),
          position_id: Number(positionId),
          leave_on: succession ? leave : null,
        }),
      );
    }
  };
  return (
    <FormDialog
      title="Angaben ändern"
      sub={entry.name}
      narrow={positions.length > CARDS_MAX}
      dirty={useDirty([base, positionId, leave])}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Speichern
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <BaseFields
          value={base}
          onChange={setBase}
          problems={problems}
          fixedName={fixed}
          dayHint="Offene Fristen aus der Vorlage rücken mit."
        />
        {succession && (
          <LeaveField
            holder={succession.replaces}
            value={leave}
            firstDay={base.day}
            onChange={setLeave}
            error={problemFor(problems, "eintritt-letzter-tag")}
          />
        )}
        {!fixed && !entry.succession && (
          <ListChoice
            label="Stelle"
            id="eintritt-stelle"
            required
            unit="Stellen"
            hint="Änderbar, bis das Konto bestätigt ist."
            error={problemFor(problems, "eintritt-stelle")}
            options={positions.map(positionOption)}
            value={positionId}
            onChange={setPositionId}
          />
        )}
      </div>
    </FormDialog>
  );
}

/** Eine Aufgabe nur für diese Person. */
export function EntryTaskDialog({
  entry,
  onSaved,
  onClose,
}: {
  entry: Entry;
  onSaved: (entry: Entry) => void;
  onClose: () => void;
}) {
  const now = today();
  const [title, setTitle] = useState("");
  const [area, setArea] = useState<EntryArea>("bestand");
  const [due, setDue] = useState(entry.first_day < now ? now : entry.first_day);
  const [tried, setTried] = useState(false);
  const { busy, error, save } = useSave(onSaved, "Die Aufgabe konnte nicht ergänzt werden.");
  const all: Problem[] = [];
  if (!title.trim()) {
    all.push({ id: "aufgabe-titel", label: "Aufgabe", text: "Trag ein, was zu tun ist." });
  }
  if (!due || due < now) {
    all.push({ id: "aufgabe-frist", label: "Fällig am", text: "Wähl heute oder später." });
  }
  const problems = tried ? all : [];
  return (
    <FormDialog
      title="Aufgabe ergänzen"
      sub={`Nur für ${entry.name}. Die Vorlage ändert sich nicht.`}
      narrow
      dirty={useDirty([title, area, due])}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (all.length === 0) {
          save(addEntryTask(entry.id, { title: title.trim(), area, due_on: due }));
        }
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Hinzufügen
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field
        label="Aufgabe"
        id="aufgabe-titel"
        required
        error={problemFor(problems, "aufgabe-titel")}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={120}
            autoComplete="off"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        )}
      </Field>
      <ChoiceCards<EntryArea>
        legend="Wer erledigt sie?"
        value={area}
        onChange={setArea}
        options={(Object.keys(ENTRY_AREAS) as EntryArea[]).map((value) => ({
          value,
          label: ENTRY_AREAS[value],
        }))}
      />
      <Field
        label="Fällig am"
        id="aufgabe-frist"
        required
        error={problemFor(problems, "aufgabe-frist")}
      >
        {(control) => (
          <input
            {...control}
            type="date"
            min={now}
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
        )}
      </Field>
    </FormDialog>
  );
}

/** Konten mit diesem Namen aus dem letzten Abgleich; bestätigen muss trotzdem ein Mensch. */
function AccountHints({
  hints,
  onPick,
}: {
  hints: readonly AccountHint[];
  onPick: (person: Person) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Abteilung und Stand kommen frisch aus Entra, damit die Angaben zum Prüfen stimmen
  const pick = (hint: AccountHint) => {
    setBusy(true);
    setError(null);
    searchEntryPeople(hint.upn)
      .then(
        (people) => {
          const found = people.find((row) => row.oid === hint.oid);
          if (found) {
            onPick(found);
          } else {
            setError("Dieses Konto ist in Entra gerade nicht zu finden. Such es unten von Hand.");
          }
        },
        (problem: unknown) => setError(errorText(problem, "Entra antwortet gerade nicht.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <section aria-labelledby="konto-vorschlag">
      <h3 id="konto-vorschlag">Gleicher Name in Entra</h3>
      <ul className="exit-list">
        {hints.map((hint) => (
          <li key={hint.oid} className="exit-device">
            <span>
              {hint.name}
              <span className="fg-sub">{hint.upn}</span>
            </span>
            <button
              type="button"
              className="button button-secondary button-dense"
              aria-label={`Ansehen: ${hint.upn}`}
              disabled={busy}
              onClick={() => pick(hint)}
            >
              Ansehen
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="hint-box hint-warn">
          {error}
        </p>
      )}
    </section>
  );
}

/** Das Konto aus Entra wählen und bestätigen, dass es die richtige Person ist. */
export function EntryAccountDialog({
  entry,
  onSaved,
  onClose,
}: {
  entry: Entry;
  onSaved: (entry: Entry) => void;
  onClose: () => void;
}) {
  const [person, setPerson] = useState<Person | null>(null);
  const [tried, setTried] = useState(false);
  const { busy, error, save } = useSave(onSaved, "Das Konto konnte nicht übernommen werden.");
  const place = entry.position ? `${entry.position.number} ${entry.position.name}` : "der Stelle";
  const next = entry.succession?.taken_over === false;
  return (
    <FormDialog
      title="Konto bestätigen"
      sub={`${entry.name}, erster Tag ${formatDate(entry.first_day)}`}
      narrow
      dirty={person !== null}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (person) {
          save(confirmAccount(entry.id, person.oid));
        }
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Ja, das ist die Person
        </button>
      }
    >
      {!person && entry.account_hints.length > 0 && (
        <AccountHints hints={entry.account_hints} onPick={setPerson} />
      )}
      <PersonPicker
        label="Konto in Entra"
        hint="Leg es zuerst in Entra an. Neue Konten findet die Suche nach ein paar Minuten."
        required
        id="eintritt-konto"
        error={tried && !person ? "Such das Konto und wähl es aus." : null}
        value={person}
        onChange={setPerson}
        find={searchEntryPeople}
      />
      {person && (
        <dl className="facts">
          <div>
            <dt>Name</dt>
            <dd>{person.name}</dd>
          </div>
          <div>
            <dt>Anmeldename</dt>
            <dd className="mono">{person.upn}</dd>
          </div>
          <div>
            <dt>Abteilung</dt>
            <dd>{person.department || "keine eingetragen"}</dd>
          </div>
          <div>
            <dt>Konto</dt>
            <dd>{person.enabled === false ? "deaktiviert" : "aktiv"}</dd>
          </div>
        </dl>
      )}
      <p className="form-effect">
        <strong>Wirkt auf:</strong> {place}.{" "}
        {next
          ? "Dort steht das Konto danach als Nachfolge, die bisherige Person bleibt bis zur Übergabe."
          : "Dort steht danach das Konto statt nur des Namens."}{" "}
        Die Werkbank übernimmt Treffer nie von selbst, weil es Namen doppelt geben kann{" "}
        <InfoTip term="bestand.eintritt-konto" />
      </p>
    </FormDialog>
  );
}
