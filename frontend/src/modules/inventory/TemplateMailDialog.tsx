import { useEffect, useMemo, useState } from "react";
import { errorText } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { ErrorSummary, Field, problemFor, Segmented } from "../../components/Field";
import type { Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { useDirty } from "../../components/useDirty";
import { ENTRY_MAILS_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import { pagePath } from "../doku/api";
import {
  fetchTemplateMail,
  PAGE_STATES,
  previewMail,
  saveTemplateMail,
  type MailForm,
  type MailPage,
  type MailPart,
  type MailPlan,
  type MailPreview,
  type TemplateMail,
} from "./entryMailsApi";
import { MailView } from "./MailView";

/** Wartezeit nach der letzten Eingabe, bevor die Vorschau neu entsteht */
const PREVIEW_DELAY = 500;
const PARTS_MAX = 30;
/** So viele Treffer zeigt „Seite aufnehmen“ auf einmal; der Rest über die Suche. */
const PAGES_SHOWN = 20;

const FORMS = [
  { value: "text", label: "Im Text" },
  { value: "pdf", label: "Als PDF im Anhang" },
] as const satisfies readonly { value: MailForm; label: string }[];

type Sample = "alle" | "konto";
const SAMPLES = [
  { value: "alle", label: "Mit allen Aufgaben" },
  { value: "konto", label: "Nur mit Konto" },
] as const satisfies readonly { value: Sample; label: string }[];

/** Ein Teil in der Maske; die Kennung hält Felder und Vorschau beim Umsortieren zusammen. */
type DraftPart = MailPart & { key: number };

const NEW_MAIL: MailPlan = {
  subject: "Deine IT zum Start",
  parts: [
    {
      page_id: null,
      text: "Hallo {Vorname},\n\nherzlich willkommen! Hier steht das Wichtigste, damit du gleich arbeiten kannst.",
      form: "text",
      step: "",
    },
  ],
};

const keyed = (parts: readonly MailPart[]): DraftPart[] =>
  parts.map((part, key) => ({ ...part, key }));

const plainPart = ({ page_id, text, form, step }: DraftPart): MailPart => ({
  page_id,
  text: text.trim(),
  form,
  step,
});

/** Vorschau zur jeweils letzten Eingabe; ältere Antworten zählen nicht mehr. */
function usePreview(plan: MailPlan | null, steps: readonly string[]) {
  const [mail, setMail] = useState<MailPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(plan && { plan, steps });
  useEffect(() => {
    const wanted = JSON.parse(key) as { plan: MailPlan; steps: string[] } | null;
    if (!wanted) {
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      previewMail(wanted.plan, wanted.steps).then(
        (result) => {
          if (active) {
            setMail(result);
            setError(null);
          }
        },
        (problem: unknown) =>
          active && setError(errorText(problem, "Die Vorschau ließ sich nicht erzeugen.")),
      );
    }, PREVIEW_DELAY);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key]);
  return { mail, error };
}

/** Lädt die Mail einer Vorlage und öffnet erst dann die Maske. */
export function TemplateMailDialog({
  template,
  onSaved,
  onClose,
  onFail,
}: {
  template: { id: number; name: string };
  onSaved: (text: string) => void;
  onClose: () => void;
  onFail: (text: string) => void;
}) {
  const [data, setData] = useState<TemplateMail | null>(null);
  useEffect(() => {
    let active = true;
    fetchTemplateMail(template.id).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && onFail(errorText(problem, "Die Mail konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
    // onFail schließt nur das Fenster und ändert sich bei jedem Rendern der Seite
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id]);
  return data ? (
    <MailForm data={data} id={template.id} onSaved={onSaved} onClose={onClose} />
  ) : null;
}

function draftProblems(subject: string, parts: readonly DraftPart[]): Problem[] {
  const problems: Problem[] = [];
  if (!subject.trim()) {
    problems.push({ id: "mail-betreff", label: "Betreff", text: "Gib der Mail einen Betreff." });
  }
  if (parts.length === 0) {
    problems.push({
      id: "mail-seite",
      label: "Inhalt",
      text: "Nimm mindestens eine Seite oder einen Text auf.",
    });
  }
  for (const part of parts) {
    if (part.page_id === null && !part.text.trim()) {
      problems.push({
        id: `mail-text-${part.key}`,
        label: "Text",
        text: "Schreib etwas oder entferne den Text.",
      });
    }
  }
  return problems;
}

function MailForm({
  data,
  id,
  onSaved,
  onClose,
}: {
  data: TemplateMail;
  id: number;
  onSaved: (text: string) => void;
  onClose: () => void;
}) {
  const first = data.mail ?? NEW_MAIL;
  const [active, setActive] = useState(data.mail !== null);
  const [subject, setSubject] = useState(first.subject);
  const [parts, setParts] = useState<DraftPart[]>(keyed(first.parts));
  const [sample, setSample] = useState<Sample>("alle");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const all = active ? draftProblems(subject, parts) : [];
  const problems = tried ? all : [];
  const pages = useMemo(() => new Map(data.pages.map((page) => [page.id, page])), [data.pages]);
  const plan: MailPlan = { subject: subject.trim(), parts: parts.map(plainPart) };
  const preview = usePreview(
    active && all.length === 0 ? plan : null,
    sample === "alle" ? data.steps.map((step) => step.id) : [],
  );

  const update = (key: number, change: Partial<MailPart>) =>
    setParts(parts.map((part) => (part.key === key ? { ...part, ...change } : part)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...parts];
    const [part] = next.splice(index, 1);
    if (part) {
      next.splice(index + by, 0, part);
      setParts(next);
    }
  };
  const add = (part: Partial<MailPart>) =>
    setParts([
      ...parts,
      {
        page_id: null,
        text: "",
        form: "text",
        step: "",
        ...part,
        key: Math.max(-1, ...parts.map((row) => row.key)) + 1,
      },
    ]);
  const save = () => {
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    saveTemplateMail(id, active ? plan : null).then(
      () => {
        setLeaveGuard(null);
        onSaved(
          active
            ? "Mail gespeichert. Sie gilt für neue Eintritte."
            : "Neue Eintritte mit dieser Vorlage bekommen keine Mail.",
        );
      },
      (problem: unknown) => {
        setError(errorText(problem, "Die Mail konnte nicht gespeichert werden."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={`Mail am ersten Tag: ${data.template}`}
      sub="Geht am ersten Tag ab 7 Uhr von selbst an das neue Postfach, wenn das Konto bestätigt ist."
      wide
      dirty={useDirty([active, subject, parts])}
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
      <label className="check-label">
        <input
          type="checkbox"
          className="check"
          checked={active}
          onChange={(event) => setActive(event.target.checked)}
        />
        <span>Neue Personen mit dieser Vorlage bekommen eine Mail</span>
      </label>
      {active && (
        <div className="mail-editor">
          <div className="mail-editor-form">
            <ErrorSummary problems={problems} />
            <Field
              label="Betreff"
              id="mail-betreff"
              required
              error={problemFor(problems, "mail-betreff")}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  maxLength={150}
                  autoComplete="off"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                />
              )}
            </Field>
            <h3 id="mail-inhalt">
              Inhalt <InfoTip term="bestand.mail-inhalt" />
            </h3>
            <ol className="entry-steps" aria-labelledby="mail-inhalt">
              {parts.map((part, index) => (
                <PartRow
                  key={part.key}
                  part={part}
                  page={part.page_id ? (pages.get(part.page_id) ?? null) : null}
                  steps={data.steps}
                  error={problemFor(problems, `mail-text-${part.key}`)}
                  onChange={(change) => update(part.key, change)}
                  onUp={index > 0 ? () => move(index, -1) : null}
                  onDown={index < parts.length - 1 ? () => move(index, 1) : null}
                  onRemove={() => setParts(parts.filter((row) => row.key !== part.key))}
                />
              ))}
            </ol>
            {parts.length < PARTS_MAX && (
              <>
                <PageAdd
                  space={data.space}
                  pages={data.pages.filter(
                    (page) => !parts.some((part) => part.page_id === page.id),
                  )}
                  error={problemFor(problems, "mail-seite")}
                  onAdd={(page) => add({ page_id: page.id })}
                />
                <div className="actions">
                  <button type="button" className="button button-secondary" onClick={() => add({})}>
                    Freier Text
                  </button>
                </div>
              </>
            )}
            <p className="small">
              Platzhalter: {data.placeholders.map((name) => `{${name}}`).join(", ")}. Zugangsdaten
              gehören in keine Mail.
            </p>
          </div>
          <div className="mail-editor-form">
            <Segmented
              label="Vorschau für eine Person"
              value={sample}
              options={SAMPLES}
              onChange={setSample}
            />
            {preview.error && (
              <p role="alert" className="hint-box hint-bad">
                {preview.error}
              </p>
            )}
            {preview.mail ? (
              <MailView mail={preview.mail} title="Vorschau der Mail am ersten Tag" />
            ) : (
              !preview.error && <p role="status">Die Vorschau entsteht …</p>
            )}
          </div>
        </div>
      )}
    </FormDialog>
  );
}

/** Auswahl mit Suche unter den freigegebenen Seiten; die Wahl steht gleich unten in der Mail. */
function PageAdd({
  space,
  pages,
  error,
  onAdd,
}: {
  space: string;
  pages: readonly MailPage[];
  error: string | null;
  onAdd: (page: MailPage) => void;
}) {
  const ready = pages.filter((page) => page.state !== "offen");
  const open = pages.length - ready.length;
  if (!space) {
    return (
      <p className="hint-box" id="mail-seite" tabIndex={-1}>
        Texte kommen aus der Dokumentation. Wähl zuerst unter{" "}
        <Link to={ENTRY_MAILS_PATH}>Mails für Eintritte</Link> den Arbeitsbereich.
      </p>
    );
  }
  const search = (query: string) => {
    const needle = query.trim().toLocaleLowerCase("de");
    const found = ready.filter((page) => page.title.toLocaleLowerCase("de").includes(needle));
    return Promise.resolve({
      items: found
        .slice(0, PAGES_SHOWN)
        .map((page) => ({ id: page.id, label: page.title, detail: "" })),
      total: found.length,
    });
  };
  return (
    <ComboField<ComboItem>
      label="Seite aufnehmen"
      id="mail-seite"
      hint={
        open > 0
          ? `Freigegebene Seiten aus „${space}“. ${open === 1 ? "Eine weitere ist" : `${open} weitere sind`} noch nicht freigegeben.`
          : `Freigegebene Seiten aus „${space}“.`
      }
      error={error}
      placeholder="Titel der Seite"
      value={null}
      search={search}
      nothingFound={() => "Keine weitere freigegebene Seite gefunden."}
      onChange={(item) => {
        const page = ready.find((row) => row.id === item?.id);
        if (page) {
          onAdd(page);
        }
      }}
    />
  );
}

function PartRow({
  part,
  page,
  steps,
  error,
  onChange,
  onUp,
  onDown,
  onRemove,
}: {
  part: DraftPart;
  /** Seite dazu; null auch, wenn es sie nicht mehr gibt */
  page: MailPage | null;
  steps: TemplateMail["steps"];
  error: string | null;
  onChange: (change: Partial<MailPart>) => void;
  onUp: (() => void) | null;
  onDown: (() => void) | null;
  onRemove: () => void;
}) {
  const label = part.page_id ? (page?.title ?? "Unbekannte Seite") : "Freier Text";
  const lost = part.step !== "" && !steps.some((step) => step.id === part.step);
  return (
    <li className="mail-part">
      <div className="mail-part-head">
        {part.page_id ? (
          <p>
            <strong>{page?.readable ? <Link to={pagePath(page.id)}>{label}</Link> : label}</strong>{" "}
            {page && (
              <span className={`pill ${PAGE_STATES[page.state].pill}`}>
                {PAGE_STATES[page.state].label}
              </span>
            )}
          </p>
        ) : (
          <p>
            <strong>{label}</strong>
          </p>
        )}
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
          <IconButton icon="loeschen" small label={`${label} entfernen`} onClick={onRemove} />
        </div>
      </div>
      {part.page_id && !page && (
        <p className="hint-box hint-warn">
          Diese Seite ist nicht freigegeben oder steht nicht mehr im Arbeitsbereich. Sie fehlt in
          der Mail.
        </p>
      )}
      {part.page_id ? (
        <Segmented
          label="So kommt die Seite an"
          value={part.form}
          options={FORMS}
          onChange={(form) => onChange({ form })}
        />
      ) : (
        <Field label="Text" id={`mail-text-${part.key}`} required error={error}>
          {(control) => (
            <textarea
              {...control}
              rows={4}
              maxLength={4000}
              value={part.text}
              onChange={(event) => onChange({ text: event.target.value })}
            />
          )}
        </Field>
      )}
      {(steps.length > 0 || lost) && (
        <Field
          label="Kommt mit"
          error={
            lost ? "Diese Aufgabe gibt es in der Vorlage nicht mehr, der Teil fehlt immer." : null
          }
        >
          {(control) => (
            <select
              {...control}
              value={part.step}
              onChange={(event) => onChange({ step: event.target.value })}
            >
              <option value="">Immer</option>
              {lost && <option value={part.step}>Nur mit einer entfernten Aufgabe</option>}
              {steps.map((step) => (
                <option key={step.id} value={step.id}>
                  Nur mit Aufgabe „{step.title}“
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </li>
  );
}
