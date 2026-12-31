import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { ErrorSummary, Field, problemFor, RequiredNote } from "../../components/Field";
import type { Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { rowLink } from "../../components/rowLink";
import { useDirty } from "../../components/useDirty";
import { ENTRIES_PATH, ENTRY_MAILS_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import {
  daysText,
  deleteEntryTemplate,
  ENTRY_AREAS,
  fetchEntryTemplates,
  fetchSoftwareChoices,
  FIXED_STEPS,
  mustStep,
  saveEntryTemplate,
  tooEarly,
  type EntryArea,
  type EntryStep,
  type EntryTemplate,
  type FixedKind,
} from "./entriesApi";
import { TemplateMailDialog } from "./TemplateMailDialog";

/** Höchstens so früh vor dem ersten Tag (wie auf dem Server). */
const DAYS_MAX = 60;
/** So viele Treffer zeigt „Software aufnehmen“ auf einmal; der Rest über die Suche. */
const SOFTWARE_SHOWN = 20;
type Draft = {
  id: number | null;
  name: string;
  steps: EntryStep[];
  /** Bei einer Kopie: Von dieser Vorlage kommt auch die Mail */
  mailFrom?: number;
};

function fixedStep(kind: FixedKind): EntryStep {
  const { title, area, days, needsAccount } = FIXED_STEPS[kind];
  return { id: kind, kind, title, area, days, needs_account: needsAccount };
}

/** Kennung für eine Aufgabe, die es in der Vorlage noch nicht gibt. */
function freeId(steps: readonly EntryStep[], prefix = "eigen"): string {
  let number = steps.length + 1;
  while (steps.some((step) => step.id === `${prefix}-${number}`)) {
    number += 1;
  }
  return `${prefix}-${number}`;
}

/** Ein freier Name für eine Kopie, z. B. „Büroarbeitsplatz (Kopie 2)“. */
function copyName(name: string, templates: readonly EntryTemplate[]): string {
  const taken = new Set(templates.map((row) => row.name.toLocaleLowerCase("de")));
  const base = name.slice(0, 65);
  let result = `${base} (Kopie)`;
  for (let number = 2; taken.has(result.toLocaleLowerCase("de")); number += 1) {
    result = `${base} (Kopie ${number})`;
  }
  return result;
}

/** IT-Bestand › Verwaltung › Vorlagen für Eintritte. */
export function EntryTemplatesPage() {
  const [templates, setTemplates] = useState<EntryTemplate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mailOf, setMailOf] = useState<EntryTemplate | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const load = () =>
    fetchEntryTemplates().then(
      (result) => {
        setTemplates(result.templates);
        setFailed(false);
      },
      () => setFailed(true),
    );
  useEffect(() => {
    void load();
  }, []);
  const rows = templates ?? [];
  const remove = (row: EntryTemplate) =>
    ask(
      {
        title: "Vorlage löschen?",
        text: `„${row.name}“ steht danach nicht mehr zur Auswahl. Laufende Eintritte bleiben, wie sie sind.`,
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteEntryTemplate(row.id).then(
          () => {
            setMessage({ kind: "status", text: "Vorlage gelöscht." });
            return load();
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Die Vorlage konnte nicht gelöscht werden."),
            }),
        ),
    );

  return (
    <div className="page page-wide">
      <BackLink to={ENTRIES_PATH}>Eintritte</BackLink>
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Vorlagen für Eintritte</h1>
          <p className="page-sub">
            Welche Aufgaben ein neuer Eintritt bekommt, welcher Bereich sie erledigt und bis wann.
            Änderungen gelten für neue Eintritte, laufende bleiben, wie sie sind.
          </p>
        </div>
        <div className="actions">
          <button
            type="button"
            className="button button-primary"
            onClick={() =>
              setDraft({ id: null, name: "", steps: [fixedStep("konto"), fixedStep("stelle")] })
            }
          >
            Neue Vorlage
          </button>
          <Link to={ENTRY_MAILS_PATH} className="button button-secondary">
            Quelle und Absender der Mails
          </Link>
        </div>
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Vorlagen konnten nicht geladen werden.
        </p>
      )}
      {!failed && !templates && <Loading page />}
      {rows.length > 0 && (
        <>
          <p className="small" role="status">
            {rows.length} {rows.length === 1 ? "Vorlage" : "Vorlagen"}
          </p>
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Vorlagen"
            tabIndex={0}
          >
            <table className="table-cards fg-table" aria-label="Vorlagen">
              <thead>
                <tr>
                  <th scope="col">Vorlage</th>
                  <th scope="col">Aufgaben</th>
                  <th scope="col">Mail am ersten Tag</th>
                  <th scope="col">
                    <span className="visually-hidden">Aktionen</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <TemplateRow
                    key={row.id}
                    row={row}
                    last={rows.length === 1}
                    onEdit={() => setDraft(row)}
                    onMail={() => setMailOf(row)}
                    onCopy={() =>
                      setDraft({
                        id: null,
                        name: copyName(row.name, rows),
                        steps: row.steps,
                        mailFrom: row.id,
                      })
                    }
                    onRemove={() => remove(row)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {draft && (
        <TemplateDialog
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            setMessage({
              kind: "status",
              text: "Vorlage gespeichert. Sie gilt für neue Eintritte.",
            });
            void load();
          }}
        />
      )}
      {mailOf && (
        <TemplateMailDialog
          key={mailOf.id}
          template={mailOf}
          onClose={() => setMailOf(null)}
          onFail={(text) => {
            setMailOf(null);
            setMessage({ kind: "alert", text });
          }}
          onSaved={(text) => {
            setMailOf(null);
            setMessage({ kind: "status", text });
            void load();
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function TemplateRow({
  row,
  last,
  onEdit,
  onMail,
  onCopy,
  onRemove,
}: {
  row: EntryTemplate;
  /** Die letzte Vorlage bleibt, sonst ginge kein Eintritt mehr */
  last: boolean;
  onEdit: () => void;
  onMail: () => void;
  onCopy: () => void;
  onRemove: () => void;
}) {
  return (
    <tr {...rowLink({ onOpen: onEdit })}>
      <th scope="row">
        <button type="button" className="button-link link-title row-title" onClick={onEdit}>
          {row.name}
        </button>
        <span className="fg-sub">
          {row.steps.length} {row.steps.length === 1 ? "Aufgabe" : "Aufgaben"}
        </span>
      </th>
      <td data-label="Aufgaben">{row.steps.map((step) => step.title).join(", ")}</td>
      <td data-label="Mail am ersten Tag">
        <button
          type="button"
          className="button button-secondary button-dense"
          aria-label={`${row.has_mail ? "Mail bearbeiten" : "Mail einrichten"}: ${row.name}`}
          onClick={onMail}
        >
          {row.has_mail ? "Mail bearbeiten" : "Mail einrichten"}
        </button>
      </td>
      <td data-label="Aktionen">
        <div className="row-actions">
          <button
            type="button"
            className="button button-secondary button-dense"
            aria-label={`Kopieren: ${row.name}`}
            onClick={onCopy}
          >
            Kopieren
          </button>
          {!last && (
            <button
              type="button"
              className="button button-secondary button-danger button-dense"
              aria-label={`Löschen: ${row.name}`}
              onClick={onRemove}
            >
              Löschen
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function draftProblems(name: string, steps: readonly EntryStep[]): Problem[] {
  const problems: Problem[] = [];
  if (!name.trim()) {
    problems.push({ id: "vorlage-name", label: "Name", text: "Gib der Vorlage einen Namen." });
  }
  for (const step of steps) {
    if (!step.title.trim()) {
      problems.push({
        id: `aufgabe-${step.id}`,
        label: "Aufgabe",
        text: "Trag ein, was zu tun ist, oder entferne sie.",
      });
    }
  }
  for (const step of tooEarly(steps)) {
    problems.push({
      id: `frist-${step.id}`,
      label: step.title || "Aufgabe",
      text: "Sie braucht das Konto, wäre aber vor ihm fällig.",
    });
  }
  return problems;
}

type SoftwareChoice = { id: number; title: string };

/** Software mit Nutzerliste; ohne Antwort fehlt nur diese Auswahl. */
function useSoftwareChoices(): SoftwareChoice[] {
  const [choices, setChoices] = useState<SoftwareChoice[]>([]);
  useEffect(() => {
    let active = true;
    fetchSoftwareChoices().then(
      (rows) => active && setChoices(Array.isArray(rows) ? rows : []),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);
  return choices;
}

/** Auswahl mit Suche: Was gewählt ist, wird gleich zur Aufgabe, das Feld ist wieder leer. */
function SoftwareAdd({
  choices,
  onAdd,
}: {
  choices: readonly SoftwareChoice[];
  onAdd: (row: SoftwareChoice) => void;
}) {
  const search = (query: string) => {
    const needle = query.trim().toLocaleLowerCase("de");
    const found = choices.filter((row) => row.title.toLocaleLowerCase("de").includes(needle));
    return Promise.resolve({
      items: found
        .slice(0, SOFTWARE_SHOWN)
        .map((row) => ({ id: row.id, label: row.title, detail: "" })),
      total: found.length,
    });
  };
  return (
    <ComboField<ComboItem>
      label="Software aufnehmen"
      id="vorlage-software"
      hint="Die Aufgabe hakt sich ab, sobald die Person auf der Nutzerliste steht."
      placeholder="Name der Software"
      value={null}
      search={search}
      nothingFound={() => "Keine weitere Software mit Nutzerliste gefunden."}
      onChange={(item) => {
        const row = choices.find((choice) => choice.id === item?.id);
        if (row) {
          onAdd(row);
        }
      }}
    />
  );
}

/** Vorlage bearbeiten: Aufgaben, Reihenfolge, Bereich und Frist. */
function TemplateDialog({
  draft,
  onSaved,
  onClose,
}: {
  draft: Draft;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(draft.name);
  const [steps, setSteps] = useState<EntryStep[]>(draft.steps);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const all = draftProblems(name, steps);
  const problems = tried ? all : [];
  const update = (id: string, change: Partial<EntryStep>) =>
    setSteps(steps.map((step) => (step.id === id ? { ...step, ...change } : step)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...steps];
    const [step] = next.splice(index, 1);
    if (step) {
      next.splice(index + by, 0, step);
      setSteps(next);
    }
  };
  const add = (step: EntryStep) => {
    setSteps([...steps, step]);
    // Der neue Eintrag steht unten: hinscrollen und das erste Feld wählen
    window.setTimeout(() =>
      list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus(),
    );
  };
  const software = useSoftwareChoices();
  const missing = (Object.keys(FIXED_STEPS) as (keyof typeof FIXED_STEPS)[]).filter(
    (kind) => !steps.some((step) => step.kind === kind),
  );
  const save = () => {
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    saveEntryTemplate(draft.id, {
      name: name.trim(),
      steps: steps.map((step) => ({ ...step, title: step.title.trim() })),
      mail_from: draft.mailFrom,
    }).then(
      () => {
        setLeaveGuard(null);
        onSaved();
      },
      (problem: unknown) => {
        setError(errorText(problem, "Die Vorlage konnte nicht gespeichert werden."));
        setBusy(false);
      },
    );
  };
  return (
    <FormDialog
      title={draft.id === null ? "Neue Vorlage" : "Vorlage bearbeiten"}
      sub="Frist in Arbeitstagen vor dem ersten Tag, Montag bis Freitag. Feiertage zählen nicht extra."
      wide
      dirty={useDirty([name, steps]) || (draft.id === null && draft.name !== "")}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Speichern
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field label="Name" id="vorlage-name" required error={problemFor(problems, "vorlage-name")}>
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={80}
            autoComplete="off"
            placeholder="z. B. Büroarbeitsplatz"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <h3 id="vorlage-aufgaben">
        Aufgaben <InfoTip term="bestand.eintritt-frist" />
      </h3>
      <ol className="entry-steps" aria-labelledby="vorlage-aufgaben" ref={list}>
        {steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            problems={problems}
            onChange={(change) => update(step.id, change)}
            onUp={index > 0 ? () => move(index, -1) : null}
            onDown={index < steps.length - 1 ? () => move(index, 1) : null}
            onRemove={() => setSteps(steps.filter((row) => row.id !== step.id))}
          />
        ))}
      </ol>
      <div className="actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={() =>
            add({
              id: freeId(steps),
              kind: "eigen",
              title: "",
              area: "bestand",
              days: 0,
              needs_account: false,
            })
          }
        >
          Eigene Aufgabe
        </button>
        {missing.map((kind) => (
          <button
            key={kind}
            type="button"
            className="button button-secondary"
            onClick={() => add(fixedStep(kind))}
          >
            {FIXED_STEPS[kind].title}
          </button>
        ))}
      </div>
      {software.length > 0 && (
        <SoftwareAdd
          choices={software.filter((row) => !steps.some((step) => step.quota_id === row.id))}
          onAdd={(row) =>
            add({
              id: freeId(steps, "software"),
              kind: "software",
              title: row.title,
              area: "software",
              days: 0,
              needs_account: true,
              quota_id: row.id,
            })
          }
        />
      )}
    </FormDialog>
  );
}

function StepRow({
  step,
  problems,
  onChange,
  onUp,
  onDown,
  onRemove,
}: {
  step: EntryStep;
  problems: readonly Problem[];
  onChange: (change: Partial<EntryStep>) => void;
  onUp: (() => void) | null;
  onDown: (() => void) | null;
  onRemove: () => void;
}) {
  const label = step.title || "Eigene Aufgabe";
  return (
    <li className="entry-step">
      <div className="entry-step-what">
        {step.kind === "eigen" ? (
          <>
            <Field
              label="Aufgabe"
              id={`aufgabe-${step.id}`}
              required
              error={problemFor(problems, `aufgabe-${step.id}`)}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  maxLength={120}
                  autoComplete="off"
                  placeholder="Was ist zu tun?"
                  value={step.title}
                  onChange={(event) => onChange({ title: event.target.value })}
                />
              )}
            </Field>
            <Field label="Bereich">
              {(control) => (
                <select
                  {...control}
                  value={step.area}
                  onChange={(event) => onChange({ area: event.target.value as EntryArea })}
                >
                  {(Object.keys(ENTRY_AREAS) as EntryArea[]).map((area) => (
                    <option key={area} value={area}>
                      {ENTRY_AREAS[area]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={step.needs_account}
                onChange={(event) => onChange({ needs_account: event.target.checked })}
              />
              <span>Geht erst, wenn es das Konto gibt</span>
            </label>
          </>
        ) : (
          <p>
            <strong>{step.title}</strong>
            <span className="fg-sub">
              {ENTRY_AREAS[step.area]}
              {mustStep(step.kind) && ", gehört in jede Vorlage"}
            </span>
          </p>
        )}
      </div>
      <Field
        label="Arbeitstage vorher"
        id={`frist-${step.id}`}
        hint={step.days === 0 ? daysText(0) : undefined}
        error={problemFor(problems, `frist-${step.id}`)}
      >
        {(control) => (
          <input
            {...control}
            type="number"
            min={0}
            max={DAYS_MAX}
            value={step.days}
            onChange={(event) =>
              onChange({
                days: Math.min(DAYS_MAX, Math.max(0, Math.trunc(Number(event.target.value) || 0))),
              })
            }
          />
        )}
      </Field>
      <div className="row-actions">
        <IconButton
          icon="pfeil-hoch"
          small
          label={`${label} nach oben`}
          disabled={!onUp}
          onClick={() => onUp?.()}
        />
        <IconButton
          icon="pfeil-runter"
          small
          label={`${label} nach unten`}
          disabled={!onDown}
          onClick={() => onDown?.()}
        />
        {!mustStep(step.kind) && (
          <IconButton icon="loeschen" small label={`${label} entfernen`} onClick={onRemove} />
        )}
      </div>
    </li>
  );
}
